/**
 * App shifts for the mobile app: list them, and clock in and out of them.
 *
 * Clocking in to an app shift (`SH-…`) writes a TimeEntry in this database
 * and never calls Perfex. Perfex tasks keep going through the Perfex path in
 * the route until they are retired.
 */
import Shift from '@/models/Shift';
import Client from '@/models/Client';
import Contract from '@/models/Contract';
import TimeEntry from '@/models/TimeEntry';
import Task from '@/models/perfex/Task';
import ServiceReport from '@/models/ServiceReport';
import { nextEntityId } from '@/lib/entityIds';
import { uploadBase64Image } from '@/lib/cloudinary';
import { getBusinessTimezone } from '@/lib/scheduling/shiftService';
import { lateness } from '@/lib/scheduling/status';
import {
    compileShiftNote, entryAsMobileTimesheet, geofenceProblem, shiftAsMobileTask,
    type MobileClient, type MobileEntry, type MobileShift,
} from '@/lib/scheduling/mobileShape';

type Obj = Record<string, unknown>;

export class MobileShiftError extends Error {
    status: number;
    /** Extra fields for the response body, e.g. `active_task_id`. */
    extra?: Obj;
    constructor(status: number, message: string, extra?: Obj) {
        super(message);
        this.status = status;
        this.extra = extra;
    }
}

/** How far back and ahead a caregiver's list reaches. */
const WINDOW_DAYS_BACK = 30;
const WINDOW_DAYS_AHEAD = 45;
const DAY_MS = 86_400_000;

async function shape(shifts: MobileShift[], staffId: string) {
    if (shifts.length === 0) return [];
    const clientIds = [...new Set(shifts.map((s) => s.clientId))];
    const [tz, clients, entries] = await Promise.all([
        getBusinessTimezone(),
        Client.find({ clientId: { $in: clientIds } }).lean() as unknown as Promise<Array<MobileClient & { contractId?: string }>>,
        TimeEntry.find({ shiftId: { $in: shifts.map((s) => s.shiftId) }, staffId }).sort({ startAt: 1 }).lean() as unknown as Promise<MobileEntry[]>,
    ]);
    const contracts = (await Contract.find({ contractId: { $in: clients.map((c) => String(c.contractId ?? '')) } }).select('contractId name').lean()) as unknown as Array<{ contractId: string; name: string }>;
    const contractName = new Map(contracts.map((c) => [c.contractId, c.name]));
    const clientById = new Map(clients.map((c) => [c.clientId, c]));
    return shifts.map((s) => {
        const client = clientById.get(s.clientId) ?? null;
        return shiftAsMobileTask(s, client, entries.filter((e) => e.shiftId === s.shiftId), staffId, tz, client?.contractId ? contractName.get(client.contractId) ?? '' : '');
    });
}

/** This caregiver's app shifts, soonest first, in the shape of Perfex tasks. */
export async function listMobileShifts(staffId: string) {
    const now = Date.now();
    const shifts = (await Shift.find({
        caregiverIds: staffId,
        cancelledAt: null,
        shiftStart: { $gte: new Date(now - WINDOW_DAYS_BACK * DAY_MS), $lte: new Date(now + WINDOW_DAYS_AHEAD * DAY_MS) },
    }).sort({ shiftStart: 1 }).limit(300).lean()) as unknown as MobileShift[];
    return shape(shifts, staffId);
}

/** One app shift for the caregiver assigned to it. */
export async function getMobileShift(shiftId: string, staffId: string) {
    const shift = (await Shift.findOne({ shiftId }).lean()) as unknown as (MobileShift & { cancelledAt?: Date | null }) | null;
    if (!shift || shift.cancelledAt) throw new MobileShiftError(404, 'Task not found');
    if (!(shift.caregiverIds ?? []).includes(staffId)) throw new MobileShiftError(403, 'Forbidden: Task not assigned to you');
    return (await shape([shift], staffId))[0];
}

/** The app shift this caregiver is clocked in to right now, if any. */
export async function openAppShiftId(staffId: string): Promise<string | null> {
    const open = (await TimeEntry.findOne({ staffId, endAt: null }).select('shiftId').lean()) as { shiftId?: string } | null;
    return open?.shiftId ?? null;
}

/** The Perfex task this caregiver has a running timer on, if any (same test the Perfex path uses). */
async function openPerfexTaskId(staffId: string): Promise<string | null> {
    const active = (await Task.findOne({
        $and: [
            { $or: [{ 'assignees.assigneeid': staffId }, { assignees: staffId }] },
            {
                $or: [
                    { status: '4' },
                    { timesheets: { $elemMatch: { staff_id: staffId, $or: [{ end_time: '0' }, { end_time: null }, { end_time: '' }] } } },
                ],
            },
        ],
    }).select('id').lean()) as { id?: string } | null;
    return active?.id ? String(active.id) : null;
}

const ALREADY_ACTIVE = 'You already have a shift in progress. Please end that shift before starting a new one.';
const coord = (v: unknown): number | null => {
    const n = Number(v);
    return v === undefined || v === null || v === '' || !Number.isFinite(n) ? null : n;
};

/** Clock in. Returns the unix second the timer started. */
export async function clockIn(shiftId: string, staffId: string, input: { note?: unknown; lat?: unknown; lng?: unknown }) {
    const shift = await Shift.findOne({ shiftId });
    if (!shift) throw new MobileShiftError(404, 'Shift not found.');
    if (shift.cancelledAt) throw new MobileShiftError(409, 'This shift was cancelled.');
    if (!shift.caregiverIds.includes(staffId)) throw new MobileShiftError(403, 'This shift is not assigned to you.');
    if (await TimeEntry.exists({ shiftId, staffId, endAt: { $ne: null } })) {
        throw new MobileShiftError(409, 'You have already completed this shift.');
    }

    const activeId = (await openAppShiftId(staffId)) ?? (await openPerfexTaskId(staffId));
    if (activeId) throw new MobileShiftError(409, ALREADY_ACTIVE, { active_task_id: activeId });

    const client = (await Client.findOne({ clientId: shift.clientId }).lean()) as unknown as MobileClient | null;
    const out = geofenceProblem(client, input.lat, input.lng);
    if (out) throw new MobileShiftError(403, out);

    const now = new Date();
    const timeEntryId = await nextEntityId('timeEntry');
    try {
        await TimeEntry.create({
            timeEntryId,
            shiftId,
            clientId: shift.clientId,
            staffId,
            startAt: now,
            note: typeof input.note === 'string' && input.note.trim() ? input.note : 'Shift started via Mobile App',
            startLat: coord(input.lat),
            startLng: coord(input.lng),
            lateIn: lateness({ shiftStart: shift.shiftStart, clockedInAt: now }).lateIn,
        });
    } catch (err) {
        // Two taps at once: the one-running-timer index lets only one through.
        if ((err as { code?: number }).code === 11000) {
            throw new MobileShiftError(409, ALREADY_ACTIVE, { active_task_id: (await openAppShiftId(staffId)) ?? shiftId });
        }
        throw err;
    }

    await Shift.updateOne(
        { shiftId },
        { $set: { clockedInAt: shift.clockedInAt ?? now, clockedOutAt: null, openTimeEntryId: timeEntryId } },
    );
    return { start_time: Math.floor(now.getTime() / 1000), timeEntryId };
}

export interface ClockOutInput {
    note?: unknown;
    checklist_items?: unknown;
    questionnaire?: unknown;
    customer_signature?: unknown;
    staff_signature?: unknown;
    lat?: unknown;
    lng?: unknown;
}

async function signature(v: unknown) {
    if (typeof v !== 'string' || !v.startsWith('data:image')) return null;
    const up = await uploadBase64Image(v, 'pristine/signatures');
    return up ? { url: up.url, public_id: up.public_id, provider: up.provider } : null;
}

/** Clock out: close the caregiver's time entry, tick the goals, file the care report. */
export async function clockOut(shiftId: string, staffId: string, input: ClockOutInput) {
    const entry = await TimeEntry.findOne({ shiftId, staffId, endAt: null });
    if (!entry) throw new MobileShiftError(400, 'No active timer found for this shift to stop.');
    const shift = await Shift.findOne({ shiftId });
    if (!shift) throw new MobileShiftError(404, 'Shift not found.');

    const now = new Date();
    entry.endAt = now;
    entry.note = compileShiftNote(input.note, input.questionnaire, input.checklist_items);
    entry.endLat = coord(input.lat);
    entry.endLng = coord(input.lng);
    entry.lateOut = lateness({ shiftEnd: shift.shiftEnd, clockedOutAt: now }).lateOut;
    await entry.save();

    // Goals the caregiver ticked stay ticked (another caregiver's visit cannot untick them).
    const items = Array.isArray(input.checklist_items) ? (input.checklist_items as Array<{ id?: unknown; finished?: unknown }>) : [];
    const done = new Set(items.filter((i) => String(i.finished) === '1').map((i) => String(i.id)));
    for (const c of shift.checklist) if (done.has(c.id)) c.done = true;

    // The shift is closed once nobody is still clocked in to it.
    const stillOpen = (await TimeEntry.findOne({ shiftId, endAt: null }).select('timeEntryId').lean()) as { timeEntryId?: string } | null;
    shift.openTimeEntryId = stillOpen?.timeEntryId ?? null;
    shift.clockedOutAt = stillOpen ? null : now;
    await shift.save();

    // The care report is kept even if a signature upload fails; the time is already recorded.
    try {
        const [customer, staff] = await Promise.all([signature(input.customer_signature), signature(input.staff_signature)]);
        await ServiceReport.create({
            task_id: shiftId,
            timesheet_id: entry.timeEntryId,
            staff_id: staffId,
            time_taken: now,
            note: typeof input.note === 'string' ? input.note : undefined,
            questionnaire: Array.isArray(input.questionnaire) ? input.questionnaire : [],
            checklist_items: items,
            customer_signature: customer,
            staff_signature: staff,
        });
    } catch (err) {
        console.error(`[Mobile] Could not save the care report for ${shiftId}:`, err);
    }
    return { timeEntryId: entry.timeEntryId, end_time: Math.floor(now.getTime() / 1000) };
}

/** This caregiver's finished time entries, as Perfex-shaped timesheet rows. */
export async function listMobileTimeEntries(staffId: string) {
    const entries = (await TimeEntry.find({ staffId, endAt: { $ne: null } }).sort({ endAt: -1 }).limit(500).lean()) as unknown as MobileEntry[];
    if (entries.length === 0) return [];
    const shifts = (await Shift.find({ shiftId: { $in: [...new Set(entries.map((e) => e.shiftId))] } }).select('shiftId title clientId').lean()) as unknown as Array<{ shiftId: string; title?: string; clientId: string }>;
    const clients = (await Client.find({ clientId: { $in: shifts.map((s) => s.clientId) } }).select('clientId name').lean()) as unknown as Array<{ clientId: string; name: string }>;
    const clientName = new Map(clients.map((c) => [c.clientId, c.name]));
    const name = new Map(shifts.map((s) => [s.shiftId, s.title?.trim() || (clientName.has(s.clientId) ? `Visit — ${clientName.get(s.clientId)}` : 'Shift')]));
    return entries.map((e) => entryAsMobileTimesheet(e, name.get(e.shiftId) ?? 'Shift'));
}

/** One of this caregiver's time entries with the shift it belongs to. */
export async function getMobileTimeEntry(timeEntryId: string, staffId: string) {
    const entry = (await TimeEntry.findOne({ timeEntryId }).lean()) as unknown as MobileEntry | null;
    if (!entry || entry.staffId !== staffId) throw new MobileShiftError(404, 'Timesheet not found');
    const shift = (await Shift.findOne({ shiftId: entry.shiftId }).lean()) as unknown as MobileShift | null;
    if (!shift) throw new MobileShiftError(404, 'Timesheet not found');
    const task = (await shape([shift], staffId))[0];
    return { timesheet: entryAsMobileTimesheet(entry), task };
}
