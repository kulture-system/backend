/**
 * Recorded time for the office: list it, correct it, approve it.
 *
 * Approved entries are what invoices and payroll read. A shift becomes
 * Verified when all of its recorded time is approved.
 */
import TimeEntry, { type TimeEntryDocument } from '@/models/TimeEntry';
import Shift from '@/models/Shift';
import Client from '@/models/Client';
import Staff from '@/models/Staff';
import ServiceReport from '@/models/ServiceReport';
import { RecordError } from '@/lib/clientService';
import { getBusinessTimezone } from '@/lib/scheduling/shiftService';
import { addDays, atLocalTime, isDateKey, parseLocalDateTime, toZonedParts } from '@/lib/scheduling/time';
import { round2, shiftHours } from '@/lib/scheduling/hours';
import { lateness } from '@/lib/scheduling/status';
import { approveProblem, lockReason, shiftFromEntries, timesProblem } from '@/lib/scheduling/timeEntryRules';
import { distanceFromSite, geofenceRadius, hasSiteLocation } from '@/lib/scheduling/mobileShape';

type Obj = Record<string, unknown>;
const bad = (message: string) => new RecordError(400, 'bad_input', message);
const pad = (n: number) => String(n).padStart(2, '0');

/** 'YYYY-MM-DDTHH:mm' as clocks read in the business timezone (what a datetime-local input takes). */
function localInput(date: Date | null | undefined, tz: string): string | null {
    if (!date) return null;
    const p = toZonedParts(date, tz);
    return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

export type EntryStatusFilter = 'pending' | 'approved' | 'all';

/** The most entries one list request returns (newest first). */
const LIST_MAX = 1000;

export async function listTimeEntries(f: { from?: string; to?: string; staffId?: string; clientId?: string; status?: EntryStatusFilter }) {
    const tz = await getBusinessTimezone();
    const query: Obj = {};
    if (f.from || f.to) {
        if ((f.from && !isDateKey(f.from)) || (f.to && !isDateKey(f.to))) throw bad('from and to must be dates (YYYY-MM-DD).');
        query.startAt = {
            ...(f.from ? { $gte: atLocalTime(f.from, 0, tz) } : {}),
            ...(f.to ? { $lt: atLocalTime(addDays(f.to, 1), 0, tz) } : {}),
        };
    }
    if (f.staffId) query.staffId = f.staffId;
    if (f.clientId) query.clientId = f.clientId;
    if (f.status === 'approved') query.approvedAt = { $ne: null };
    if (f.status === 'pending') query.approvedAt = null;

    // One more than the limit is read, so a list that was cut short can say so.
    const found = (await TimeEntry.find(query).sort({ startAt: -1 }).limit(LIST_MAX + 1).lean()) as unknown as Array<TimeEntryDocument & Obj>;
    const truncated = found.length > LIST_MAX;
    const entries = truncated ? found.slice(0, LIST_MAX) : found;
    if (entries.length === 0) return { timezone: tz, truncated, entries: [] };
    const [shifts, clients, staff, reports] = await Promise.all([
        Shift.find({ shiftId: { $in: [...new Set(entries.map((e) => e.shiftId))] } }).select('shiftId title date shiftStart shiftEnd invoiceId').lean() as unknown as Promise<Obj[]>,
        Client.find({ clientId: { $in: [...new Set(entries.map((e) => e.clientId))] } }).select('clientId name lat lng geofenceRadiusM').lean() as unknown as Promise<Obj[]>,
        Staff.find({ staffid: { $in: [...new Set(entries.map((e) => e.staffId))] } }).select('staffid firstname lastname').lean() as unknown as Promise<Obj[]>,
        ServiceReport.find({ timesheet_id: { $in: entries.map((e) => e.timeEntryId) } }).select('timesheet_id').lean() as unknown as Promise<Obj[]>,
    ]);
    const clientById = new Map(clients.map((c) => [String(c.clientId), c as SiteClient]));
    const hasReport = new Set(reports.map((r) => String(r.timesheet_id)));
    const shiftById = new Map(shifts.map((s) => [String(s.shiftId), s]));
    const clientName = new Map(clients.map((c) => [String(c.clientId), String(c.name)]));
    const staffName = new Map(staff.map((s) => [String(s.staffid), `${s.firstname ?? ''} ${s.lastname ?? ''}`.trim()]));

    return {
        timezone: tz,
        truncated,
        entries: entries.map((e) => {
            const shift = shiftById.get(e.shiftId);
            const late = lateness({
                shiftStart: shift?.shiftStart as Date | undefined, shiftEnd: shift?.shiftEnd as Date | undefined,
                clockedInAt: e.startAt, clockedOutAt: e.endAt ?? null,
            });
            return {
                timeEntryId: e.timeEntryId,
                shiftId: e.shiftId,
                shiftTitle: (shift?.title as string | undefined) ?? '',
                date: (shift?.date as string | undefined) ?? localInput(e.startAt, tz)!.slice(0, 10),
                scheduledStart: localInput(shift?.shiftStart as Date | undefined, tz),
                scheduledEnd: localInput(shift?.shiftEnd as Date | undefined, tz),
                scheduledHours: round2(shiftHours(shift?.shiftStart as Date | undefined, shift?.shiftEnd as Date | undefined)),
                clientId: e.clientId,
                clientName: clientName.get(e.clientId) ?? e.clientId,
                staffId: e.staffId,
                staffName: staffName.get(e.staffId) || `Staff ${e.staffId}`,
                startAt: localInput(e.startAt, tz),
                endAt: localInput(e.endAt, tz),
                running: !e.endAt,
                hours: e.endAt ? round2(shiftHours(e.startAt, e.endAt)) : round2((Date.now() - e.startAt.getTime()) / 3_600_000),
                lateIn: late.lateIn,
                lateOut: late.lateOut,
                minutesLateIn: late.minutesLateIn,
                minutesLateOut: late.minutesLateOut,
                note: e.note ?? '',
                location: clockInLocation(clientById.get(e.clientId) ?? null, e),
                offSiteOut: OFF_SITE_OUT.test(e.note ?? ''),
                hasReport: hasReport.has(e.timeEntryId),
                edited: !!e.editedBy,
                editedBy: e.editedBy ?? null,
                editReason: e.editReason ?? null,
                approved: !!e.approvedAt,
                approvedBy: e.approvedBy ?? null,
                locked: lockReason(e, shift?.invoiceId as string | null | undefined),
            };
        }),
    };
}

type SiteClient = { lat?: number | null; lng?: number | null; geofenceRadiusM?: number | null };
/** The mobile app starts the note this way when a caregiver clocks out away from the site. */
const OFF_SITE_OUT = /\[OFF-SITE CLOCK-OUT\]/;

/**
 * Where the caregiver was at clock-in, against the client's location.
 * `none`: the client has no location to check. `unknown`: it has one but the
 * entry carries no position (clocked in before the check, or corrected by the office).
 */
function clockInLocation(client: SiteClient | null, e: { startLat?: number | null; startLng?: number | null }) {
    if (!hasSiteLocation(client)) return { state: 'none' as const, distanceM: null, radiusM: null };
    const radiusM = geofenceRadius(client);
    const distanceM = distanceFromSite(client, e.startLat, e.startLng);
    if (distanceM === null) return { state: 'unknown' as const, distanceM, radiusM };
    return { state: distanceM <= radiusM ? ('on_site' as const) : ('off_site' as const), distanceM, radiusM };
}

/** The care report the caregiver filed when clocking out of this entry. */
export async function getCareReport(timeEntryId: string) {
    const entry = (await TimeEntry.findOne({ timeEntryId }).lean()) as unknown as (TimeEntryDocument & Obj) | null;
    if (!entry) throw new RecordError(404, 'time_entry_not_found', `No time entry with ID ${timeEntryId}.`);
    const [report, shift, client, staff, tz] = await Promise.all([
        ServiceReport.findOne({ timesheet_id: timeEntryId }).sort({ time_taken: -1 }).lean() as unknown as Promise<Obj | null>,
        Shift.findOne({ shiftId: entry.shiftId }).select('shiftId title date').lean() as unknown as Promise<Obj | null>,
        Client.findOne({ clientId: entry.clientId }).select('clientId name contractId lat lng geofenceRadiusM').lean() as unknown as Promise<(Obj & SiteClient) | null>,
        Staff.findOne({ staffid: entry.staffId }).select('firstname lastname').lean() as unknown as Promise<Obj | null>,
        getBusinessTimezone(),
    ]);
    if (!report) throw new RecordError(404, 'no_care_report', 'No care report was filed for this entry.');
    const media = (m: unknown) => (m && typeof m === 'object' && (m as Obj).url ? { url: String((m as Obj).url) } : null);
    return {
        timezone: tz,
        report: {
            _id: String(report._id),
            task_id: entry.shiftId,
            staff_id: entry.staffId,
            staff_name: `${staff?.firstname ?? ''} ${staff?.lastname ?? ''}`.trim() || `Staff ${entry.staffId}`,
            time_taken: report.time_taken,
            note: String(report.note ?? ''),
            questionnaire: Array.isArray(report.questionnaire) ? report.questionnaire : [],
            checklist_items: Array.isArray(report.checklist_items) ? report.checklist_items : [],
            customer_signature: media(report.customer_signature),
            staff_signature: media(report.staff_signature),
        },
        shift: { shiftId: entry.shiftId, title: String(shift?.title ?? ''), date: String(shift?.date ?? '') },
        client: { clientId: entry.clientId, name: String(client?.name ?? entry.clientId) },
        clockedIn: localInput(entry.startAt, tz),
        clockedOut: localInput(entry.endAt, tz),
        location: clockInLocation(client, entry),
    };
}

/** Bring a shift's clock times and Verified state in line with its time entries. */
async function syncShift(shiftId: string, by: string) {
    const entries = (await TimeEntry.find({ shiftId }).select('timeEntryId startAt endAt approvedAt').lean()) as unknown as Array<{ timeEntryId: string; startAt: Date; endAt?: Date | null; approvedAt?: Date | null }>;
    const shift = await Shift.findOne({ shiftId });
    if (!shift) return;
    const state = shiftFromEntries(entries);
    shift.clockedInAt = state.clockedInAt;
    shift.clockedOutAt = state.clockedOutAt;
    shift.openTimeEntryId = entries.find((e) => !e.endAt)?.timeEntryId ?? null;
    if (state.verified && !shift.verifiedAt) {
        shift.verifiedAt = new Date();
        shift.verifiedBy = by;
    } else if (!state.verified && shift.verifiedAt) {
        shift.verifiedAt = null;
        shift.verifiedBy = null;
    }
    await shift.save();
}

async function requireEntry(timeEntryId: string) {
    const entry = await TimeEntry.findOne({ timeEntryId });
    if (!entry) throw new RecordError(404, 'time_entry_not_found', `No time entry with ID ${timeEntryId}.`);
    return entry;
}

async function requireUnlocked(entry: TimeEntryDocument) {
    const shift = (await Shift.findOne({ shiftId: entry.shiftId }).select('invoiceId').lean()) as { invoiceId?: string | null } | null;
    const locked = lockReason(entry, shift?.invoiceId);
    if (locked) throw new RecordError(409, 'locked', locked);
}

/** Approve several entries. Each succeeds or is skipped with its reason. */
export async function approveTimeEntries(ids: unknown, by: string) {
    if (!Array.isArray(ids) || ids.length === 0) throw bad('ids must be a list of time entry IDs.');
    const entries = await TimeEntry.find({ timeEntryId: { $in: ids.map(String) } });
    const approved: string[] = [];
    const skipped: Array<{ timeEntryId: string; reason: string }> = [];
    const now = new Date();
    for (const entry of entries) {
        const problem = approveProblem(entry);
        if (problem) { skipped.push({ timeEntryId: entry.timeEntryId, reason: problem }); continue; }
        entry.approvedAt = now;
        entry.approvedBy = by;
        await entry.save();
        approved.push(entry.timeEntryId);
    }
    for (const shiftId of new Set(entries.filter((e) => approved.includes(e.timeEntryId)).map((e) => e.shiftId))) await syncShift(shiftId, by);
    return { approved, skipped };
}

/** Take back an approval, so the entry can be corrected. */
export async function unapproveTimeEntry(timeEntryId: string, by: string) {
    const entry = await requireEntry(timeEntryId);
    await requireUnlocked(entry);
    entry.approvedAt = null;
    entry.approvedBy = null;
    await entry.save();
    await syncShift(entry.shiftId, by);
    return { timeEntryId };
}

/**
 * Correct an entry's times (also how a forgotten clock-out is closed).
 * Times are wall-clock in the business timezone ('YYYY-MM-DDTHH:mm'); a
 * reason is required and kept with the entry.
 */
export async function editTimeEntry(timeEntryId: string, input: Obj, by: string) {
    const entry = await requireEntry(timeEntryId);
    await requireUnlocked(entry);
    if (entry.approvedAt) throw new RecordError(409, 'approved', 'This entry is approved. Take back the approval before changing its times.');

    const reason = String(input.reason ?? '').trim();
    if (!reason) throw bad('Say why the times are being changed.');
    const tz = await getBusinessTimezone();
    const startAt = parseLocalDateTime(input.startAt, tz);
    const endAt = parseLocalDateTime(input.endAt, tz);
    const problem = timesProblem(startAt, endAt);
    if (problem) throw bad(problem);

    const clash = await TimeEntry.findOne({
        staffId: entry.staffId,
        timeEntryId: { $ne: timeEntryId },
        startAt: { $lt: endAt },
        $or: [{ endAt: null }, { endAt: { $gt: startAt } }],
    }).select('timeEntryId shiftId').lean() as { timeEntryId?: string; shiftId?: string } | null;
    if (clash) throw new RecordError(409, 'overlap', `These times overlap this caregiver's other entry ${clash.timeEntryId} (shift ${clash.shiftId}).`);

    const shift = (await Shift.findOne({ shiftId: entry.shiftId }).select('shiftStart shiftEnd').lean()) as { shiftStart?: Date; shiftEnd?: Date } | null;
    const late = lateness({ shiftStart: shift?.shiftStart, shiftEnd: shift?.shiftEnd, clockedInAt: startAt, clockedOutAt: endAt });
    entry.startAt = startAt as Date;
    entry.endAt = endAt;
    entry.lateIn = late.lateIn;
    entry.lateOut = late.lateOut;
    entry.editedBy = by;
    entry.editReason = reason;
    await entry.save();
    await syncShift(entry.shiftId, by);
    return { timeEntryId };
}
