/**
 * Creating, changing and listing Shifts and recurring ShiftSeries.
 *
 * The rules (timezone maths, recurrence, overtime, status) are the pure modules
 * beside this file; this one applies them to the database.
 */
import Shift, { type ShiftDocument } from '@/models/Shift';
import ShiftSeries, { type ShiftSeriesDocument } from '@/models/ShiftSeries';
import Client from '@/models/Client';
import Staff from '@/models/Staff';
import Settings from '@/models/Settings';
import { nextEntityId, nextEntityIds } from '@/lib/entityIds';
import CareTask from '@/models/CareTask';
import { applyTaskToInput, taskProblem, type TaskValues, readTask } from './taskRules';
import { textItemsFor, withKinds, wordings } from './checklist';
import { DEFAULT_TIMEZONE, addDays, atLocalTime, isDateKey, parseClock, zonedDateKey } from '@/lib/scheduling/time';
import { expandSeries, validatePattern, type SeriesPattern } from '@/lib/scheduling/recurrence';
import { forget, memo, recall, remember } from '@/lib/memo';
import { overlaps, overtimeWarnings, round2, shiftHours, type OvertimeWarning } from '@/lib/scheduling/hours';
import { deriveStatus, isOverdueClockIn, lateness, SHIFT_STATUS_LABEL } from '@/lib/scheduling/status';

/** How far ahead recurring shifts are created. */
export const GENERATE_AHEAD_DAYS = 42;
const MAX_AHEAD_DAYS = 184;

export class ShiftError extends Error {
    status: number;
    code: string;
    details?: unknown;
    constructor(status: number, code: string, message: string, details?: unknown) {
        super(message);
        this.status = status;
        this.code = code;
        this.details = details;
    }
}

type Obj = Record<string, unknown>;

/** The business timezone setting; read from the database at most once a minute. */
export function getBusinessTimezone(): Promise<string> {
    return memo('business_timezone', 60_000, loadBusinessTimezone);
}

async function loadBusinessTimezone(): Promise<string> {
    const doc = await Settings.findOne({ key: 'business_timezone' }).lean<{ value?: string }>();
    const tz = doc?.value?.trim();
    if (!tz) return DEFAULT_TIMEZONE;
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return tz;
    } catch {
        return DEFAULT_TIMEZONE;
    }
}

// ── Reading ────────────────────────────────────────────────────────────────

export function serializeShift(s: Obj, now: Date = new Date()) {
    const facts = {
        shiftStart: s.shiftStart as Date,
        shiftEnd: s.shiftEnd as Date,
        caregiverCount: ((s.caregiverIds as string[]) || []).length,
        cancelledAt: s.cancelledAt as Date | null,
        verifiedAt: s.verifiedAt as Date | null,
        clockedInAt: s.clockedInAt as Date | null,
        clockedOutAt: s.clockedOutAt as Date | null,
        hasOpenTimer: !!s.openTimeEntryId,
    };
    const status = deriveStatus(facts, now);
    return {
        shiftId: s.shiftId,
        clientId: s.clientId,
        seriesId: s.seriesId ?? null,
        taskId: s.taskId ?? null,
        /** No task: goals, notes and rates are this shift's own. */
        standalone: !s.taskId,
        date: s.date,
        shiftStart: s.shiftStart,
        shiftEnd: s.shiftEnd,
        hours: round2(shiftHours(facts.shiftStart, facts.shiftEnd)),
        caregiverIds: s.caregiverIds ?? [],
        followerIds: s.followerIds ?? [],
        title: s.title ?? '',
        notes: s.notes ?? '',
        // Shifts saved before items had a kind are all tick boxes.
        checklist: ((s.checklist as Obj[] | undefined) ?? []).map((c) => ({ id: c.id, description: c.description, kind: c.kind === 'text' ? 'text' : 'check', done: c.done === true, answer: String(c.answer ?? '') })),
        billRateCents: s.billRateCents ?? null,
        payRateCents: s.payRateCents ?? null,
        billable: s.billable !== false,
        overtimeAllowed: s.overtimeAllowed === true,
        status,
        statusLabel: SHIFT_STATUS_LABEL[status],
        ...lateness(facts),
        overdueClockIn: isOverdueClockIn(facts, now),
        clockedInAt: s.clockedInAt ?? null,
        clockedOutAt: s.clockedOutAt ?? null,
        verifiedAt: s.verifiedAt ?? null,
        cancelledAt: s.cancelledAt ?? null,
        cancelReason: s.cancelReason ?? null,
        invoiceId: s.invoiceId ?? null,
        locked: !!s.invoiceId,
    };
}

export interface ListFilter {
    from: string; // YYYY-MM-DD, inclusive
    to: string; // YYYY-MM-DD, inclusive
    clientId?: string;
    caregiverId?: string;
}

export async function listShifts(f: ListFilter) {
    if (!isDateKey(f.from) || !isDateKey(f.to) || f.to < f.from) {
        throw new ShiftError(400, 'bad_range', 'from and to must be YYYY-MM-DD dates, with to on or after from.');
    }
    const tz = await getBusinessTimezone();
    // Recurring shifts are created on demand when someone looks ahead.
    await generateAllSeries(f.to, tz);

    const query: Obj = { date: { $gte: f.from, $lte: f.to } };
    if (f.clientId) query.clientId = f.clientId;
    if (f.caregiverId) query.caregiverIds = f.caregiverId;
    const docs = (await Shift.find(query).sort({ shiftStart: 1 }).lean()) as unknown as Obj[];
    const now = new Date();
    return { timezone: tz, shifts: docs.map((d) => serializeShift(d, now)) };
}

// ── Checks shared by every write ───────────────────────────────────────────

function idList(v: unknown, field: string): string[] {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v)) throw new ShiftError(400, 'bad_input', `${field} must be a list of staff IDs.`);
    return Array.from(new Set(v.map((x) => String(x).trim()).filter(Boolean)));
}

function cents(v: unknown, field: string): number | null {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) throw new ShiftError(400, 'bad_input', `${field} must be a whole number of cents, 0 or more.`);
    return n;
}

async function requireClient(clientId: unknown) {
    const id = String(clientId ?? '').trim();
    if (!id) throw new ShiftError(400, 'bad_input', 'clientId is required.');
    const client = await Client.findOne({ clientId: id }).lean();
    if (!client) throw new ShiftError(404, 'client_not_found', `No client with ID ${id}.`);
    return client;
}

async function requireStaff(ids: string[]) {
    if (ids.length === 0) return;
    const found = (await Staff.find({ staffid: { $in: ids } }).select('staffid active').lean()) as unknown as Obj[];
    const have = new Set(found.map((s) => String(s.staffid)));
    const missing = ids.filter((id) => !have.has(id));
    if (missing.length) throw new ShiftError(400, 'staff_not_found', `Unknown staff ID(s): ${missing.join(', ')}.`);
    const inactive = found.filter((s) => String(s.active) === '0').map((s) => String(s.staffid));
    if (inactive.length) throw new ShiftError(400, 'staff_inactive', `Inactive staff cannot be scheduled: ${inactive.join(', ')}.`);
}

/** Wall-clock date + times in the business timezone → the shift's instants. */
function shiftTimes(date: unknown, startTime: unknown, endTime: unknown, tz: string) {
    if (!isDateKey(date)) throw new ShiftError(400, 'bad_input', 'date must be YYYY-MM-DD.');
    const start = parseClock(startTime);
    const end = parseClock(endTime);
    if (start === null || end === null) throw new ShiftError(400, 'bad_input', 'startTime and endTime must be HH:mm (24-hour).');
    const shiftStart = atLocalTime(date, start, tz);
    const shiftEnd = atLocalTime(end <= start ? addDays(date, 1) : date, end, tz);
    return { date, shiftStart, shiftEnd };
}

interface Proposed {
    id?: string;
    shiftStart: Date;
    shiftEnd: Date;
    caregiverIds: string[];
}

export interface ScheduleIssues {
    /** Caregivers who would pass 40 scheduled hours in a week. */
    overtime: OvertimeWarning[];
    /** Caregivers already on another shift at the same time. */
    doubleBooked: Array<{ caregiverId: string; shiftId: string; otherShiftId: string; date: string }>;
}

/**
 * What saving `proposed` would cause. The caller decides: by default these
 * block the save (409) and the person scheduling must confirm to go ahead.
 */
export async function scheduleIssues(proposed: Proposed[], tz: string): Promise<ScheduleIssues> {
    const withPeople = proposed.filter((p) => p.caregiverIds.length > 0);
    if (withPeople.length === 0) return { overtime: [], doubleBooked: [] };

    const caregivers = Array.from(new Set(withPeople.flatMap((p) => p.caregiverIds)));
    const min = new Date(Math.min(...withPeople.map((p) => p.shiftStart.getTime())) - 8 * 86_400_000);
    const max = new Date(Math.max(...withPeople.map((p) => p.shiftEnd.getTime())) + 8 * 86_400_000);
    const ownIds = new Set(proposed.map((p) => p.id).filter(Boolean) as string[]);

    const existing = ((await Shift.find({
        caregiverIds: { $in: caregivers },
        cancelledAt: null,
        shiftStart: { $lt: max },
        shiftEnd: { $gt: min },
    }).select('shiftId date shiftStart shiftEnd caregiverIds').lean()) as unknown as Obj[])
        .filter((s) => !ownIds.has(String(s.shiftId)))
        .map((s) => ({
            id: String(s.shiftId),
            date: String(s.date),
            shiftStart: s.shiftStart as Date,
            shiftEnd: s.shiftEnd as Date,
            caregiverIds: (s.caregiverIds as string[]) || [],
        }));

    const doubleBooked: ScheduleIssues['doubleBooked'] = [];
    const all = [...existing, ...withPeople.map((p, i) => ({ ...p, id: p.id ?? `new-${i}`, date: zonedDateKey(p.shiftStart, tz) }))];
    for (let i = 0; i < withPeople.length; i++) {
        const p = withPeople[i];
        const pid = p.id ?? `new-${i}`;
        for (const other of all) {
            if (other.id === pid || !overlaps(p, other)) continue;
            // Report each clash between two new shifts once.
            if (other.id.startsWith('new-') && other.id < pid) continue;
            for (const cg of p.caregiverIds) {
                if (other.caregiverIds.includes(cg)) {
                    doubleBooked.push({ caregiverId: cg, shiftId: pid, otherShiftId: other.id, date: zonedDateKey(p.shiftStart, tz) });
                }
            }
        }
    }
    return { overtime: overtimeWarnings(withPeople, existing, undefined, tz), doubleBooked };
}

/**
 * Refuse a save that causes `issues`, unless it is permitted and confirmed.
 * `overtimePermitted`: the shift itself, or the task it is attached to, allows
 * overtime. Without that there is no "schedule anyway" past 40 hours.
 */
async function assertAllowed(issues: ScheduleIssues, input: Obj, overtimePermitted: boolean) {
    if (issues.overtime.length > 0 && !overtimePermitted) {
        throw new ShiftError(409, 'overtime_not_allowed', 'This would put a caregiver over 40 scheduled hours in a week, and overtime is not allowed for this shift. Shorten it, choose another caregiver, or allow overtime on the shift or on its task.', issues);
    }
    if (issues.doubleBooked.length > 0 && input.allowDoubleBooking !== true) {
        throw new ShiftError(409, 'double_booked', 'A caregiver is already on another shift at that time. Confirm to schedule anyway.', issues);
    }
    if (issues.overtime.length > 0 && input.allowOvertime !== true) {
        throw new ShiftError(409, 'overtime', 'This would put a caregiver over 40 scheduled hours in a week. Confirm to schedule anyway.', issues);
    }
}

/**
 * A shift's checklist from a request: wordings or records, each a tick box
 * unless it says `kind: 'text'` or `textItems` names it. An item whose
 * wording and kind did not change keeps the answer already typed for it.
 */
function checklistFrom(v: unknown, textItems: unknown, previous: ShiftDocument['checklist'] = []) {
    if (!Array.isArray(v)) throw new ShiftError(400, 'bad_input', 'checklist must be a list.');
    const answered = new Map(previous.filter((c) => c.kind === 'text' && c.answer).map((c) => [c.description, c.answer]));
    const kinds = withKinds(v, textItems);
    let n = 0;
    return v
        .map((item, i) => {
            const o = typeof item === 'string' ? { description: item } : ((item || {}) as Obj);
            const description = String(o.description ?? '').trim();
            if (description === '') return null;
            const kind = kinds[n++].kind;
            const answer = kind === 'text' ? (answered.get(description) ?? '') : '';
            return { id: String(o.id ?? `c${i + 1}`), description, kind, done: kind === 'text' ? answer !== '' : o.done === true, answer };
        })
        .filter((c): c is NonNullable<typeof c> => c !== null);
}

/**
 * Resolve the task a shift or series will be attached to and fold its values
 * into the request (see taskRules). `input.taskId`: a task ID attaches,
 * null/'' detaches, undefined keeps `currentTaskId`.
 */
async function withTask(input: Obj, clientId: string, currentTaskId: string | null, currentTitle = ''): Promise<{ input: Obj; taskId: string | null; taskAllowsOvertime: boolean }> {
    const taskId = input.taskId === undefined ? currentTaskId : (input.taskId ? String(input.taskId) : null);
    if (!taskId) return { input, taskId: null, taskAllowsOvertime: false };
    const stored = (await CareTask.findOne({ taskId }).lean()) as unknown as Obj | null;
    const task = stored ? (readTask(stored) as unknown as TaskValues) : null;
    if (!task) throw new ShiftError(404, 'task_not_found', `No task with ID ${taskId}.`);
    const attaching = taskId !== currentTaskId;
    const contractId = task.contractId && !task.clientId
        ? ((await Client.findOne({ clientId }).select('contractId').lean()) as { contractId?: string } | null)?.contractId ?? null
        : null;
    const problem = taskProblem(task, clientId, attaching, contractId);
    if (problem) throw new ShiftError(400, 'task_not_usable', problem);
    return { input: applyTaskToInput(input, task, attaching, currentTitle), taskId, taskAllowsOvertime: stored?.overtimeAllowed === true };
}

// ── One-off shifts ─────────────────────────────────────────────────────────

export async function createShift(rawInput: Obj, by: string) {
    const tz = await getBusinessTimezone();
    const client = await requireClient(rawInput.clientId);
    const { input, taskId, taskAllowsOvertime } = await withTask(rawInput, String(client.clientId), null);
    const overtimeAllowed = input.overtimeAllowed === true;
    const times = shiftTimes(input.date, input.startTime, input.endTime, tz);
    const caregiverIds = idList(input.caregiverIds, 'caregiverIds');
    const followerIds = idList(input.followerIds, 'followerIds');
    await requireStaff([...caregiverIds, ...followerIds]);

    const issues = await scheduleIssues([{ ...times, caregiverIds }], tz);
    await assertAllowed(issues, input, overtimeAllowed || taskAllowsOvertime);

    const doc = await Shift.create({
        shiftId: await nextEntityId('shift'),
        clientId: client.clientId,
        taskId,
        ...times,
        caregiverIds,
        followerIds,
        title: String(input.title ?? '').trim() || undefined,
        notes: String(input.notes ?? '').trim() || undefined,
        checklist: checklistFrom(input.checklist ?? [], input.textItems),
        billRateCents: cents(input.billRateCents, 'billRateCents'),
        payRateCents: cents(input.payRateCents, 'payRateCents'),
        billable: input.billable !== false,
        overtimeAllowed,
        createdBy: by,
        updatedBy: by,
    });
    return { shift: serializeShift(doc.toObject() as unknown as Obj), issues };
}

export async function updateShift(shiftId: string, rawInput: Obj, by: string) {
    let input = rawInput;
    const tz = await getBusinessTimezone();
    const shift = await Shift.findOne({ shiftId });
    if (!shift) throw new ShiftError(404, 'shift_not_found', `No shift with ID ${shiftId}.`);
    if (shift.invoiceId) throw new ShiftError(409, 'shift_locked', 'This shift has been invoiced and can no longer be changed.');

    const now = new Date();
    const action = input.action;
    if (action === 'cancel') {
        if (shift.clockedInAt) throw new ShiftError(409, 'already_started', 'A shift that has been clocked in to cannot be cancelled.');
        shift.cancelledAt = now;
        shift.cancelledBy = by;
        shift.cancelReason = String(input.reason ?? '').trim() || null;
    } else if (action === 'restore') {
        shift.cancelledAt = null;
        shift.cancelledBy = null;
        shift.cancelReason = null;
    } else if (action === 'verify') {
        if (!shift.clockedOutAt) throw new ShiftError(409, 'not_complete', 'Only a completed shift can be verified.');
        shift.verifiedAt = now;
        shift.verifiedBy = by;
    } else if (action === 'unverify') {
        shift.verifiedAt = null;
        shift.verifiedBy = null;
    } else if (action !== undefined) {
        throw new ShiftError(400, 'bad_input', 'action must be cancel, restore, verify or unverify.');
    }

    let rescheduled = false;
    if (input.date !== undefined || input.startTime !== undefined || input.endTime !== undefined) {
        if (shift.clockedInAt) throw new ShiftError(409, 'already_started', 'The time of a shift that has been clocked in to cannot be changed.');
        if (input.date === undefined || input.startTime === undefined || input.endTime === undefined) {
            throw new ShiftError(400, 'bad_input', 'To change the time, send date, startTime and endTime together.');
        }
        Object.assign(shift, shiftTimes(input.date, input.startTime, input.endTime, tz));
        rescheduled = true;
    }
    if (input.clientId !== undefined) shift.clientId = String((await requireClient(input.clientId)).clientId);

    // Attach, detach or keep the task; from here `input` carries the task's
    // goals, notes and rates when it is newly attached, and none otherwise.
    const tasked = await withTask(input, String(shift.clientId), shift.taskId ?? null, shift.title ?? '');
    input = tasked.input;
    shift.taskId = tasked.taskId;

    let reassigned = false;
    if (input.caregiverIds !== undefined) {
        const next = idList(input.caregiverIds, 'caregiverIds');
        await requireStaff(next.filter((id) => !shift.caregiverIds.includes(id)));
        shift.caregiverIds = next;
        reassigned = true;
    }
    if (input.followerIds !== undefined) {
        const next = idList(input.followerIds, 'followerIds');
        await requireStaff(next.filter((id) => !shift.followerIds.includes(id)));
        shift.followerIds = next;
    }
    if (input.title !== undefined) shift.title = String(input.title).trim();
    if (input.notes !== undefined) shift.notes = String(input.notes).trim();
    if (input.checklist !== undefined) shift.checklist = checklistFrom(input.checklist, input.textItems, shift.checklist);
    if (input.billRateCents !== undefined) shift.billRateCents = cents(input.billRateCents, 'billRateCents');
    if (input.payRateCents !== undefined) shift.payRateCents = cents(input.payRateCents, 'payRateCents');
    if (input.billable !== undefined) shift.billable = input.billable !== false;
    if (input.overtimeAllowed !== undefined) shift.overtimeAllowed = input.overtimeAllowed === true;

    let issues: ScheduleIssues = { overtime: [], doubleBooked: [] };
    if ((rescheduled || reassigned || action === 'restore') && !shift.cancelledAt) {
        issues = await scheduleIssues(
            [{ id: shift.shiftId, shiftStart: shift.shiftStart, shiftEnd: shift.shiftEnd, caregiverIds: shift.caregiverIds }],
            tz,
        );
        await assertAllowed(issues, input, shift.overtimeAllowed === true || tasked.taskAllowsOvertime);
    }

    // A shift changed on its own no longer follows its series.
    if (shift.seriesId && (rescheduled || reassigned || action === 'cancel')) shift.detachedFromSeries = true;
    shift.updatedBy = by;
    await shift.save();
    return { shift: serializeShift(shift.toObject() as unknown as Obj), issues };
}

// ── Recurring series ───────────────────────────────────────────────────────

function patternOf(s: Obj): SeriesPattern {
    return {
        weekdays: s.weekdays as number[],
        startTime: String(s.startTime),
        endTime: String(s.endTime),
        intervalWeeks: Number(s.intervalWeeks ?? 1),
        startDate: String(s.startDate),
        endDate: (s.endDate as string | null) ?? null,
    };
}

function shiftsForSeries(series: Obj, from: string, to: string, tz: string) {
    return expandSeries(patternOf(series), from, to, tz).map((o) => ({
        seriesId: String(series.seriesId),
        clientId: String(series.clientId),
        taskId: (series.taskId as string | null) ?? null,
        date: o.date,
        shiftStart: o.shiftStart,
        shiftEnd: o.shiftEnd,
        caregiverIds: (series.caregiverIds as string[]) || [],
        followerIds: (series.followerIds as string[]) || [],
        title: series.title as string | undefined,
        notes: series.notes as string | undefined,
        checklist: withKinds(series.checklist, series.textItems).map((c, i) => ({ id: `c${i + 1}`, description: c.description, kind: c.kind, done: false, answer: '' })),
        billRateCents: (series.billRateCents as number | null) ?? null,
        payRateCents: (series.payRateCents as number | null) ?? null,
        billable: series.billable !== false,
        overtimeAllowed: series.overtimeAllowed === true,
    }));
}

/**
 * Create the series' shifts for every matching day up to `through`. Safe to
 * run repeatedly: days that already have a shift for this series are skipped
 * (a unique index on series + date backs that up).
 */
async function generateSeries(series: Obj, through: string, tz: string, by: string): Promise<number> {
    const done = series.generatedThrough as string | null | undefined;
    const from = done ? addDays(done, 1) : String(series.startDate);
    if (from > through) return 0;
    const wanted = shiftsForSeries(series, from, through, tz);
    const have = new Set(
        ((await Shift.find({ seriesId: String(series.seriesId), date: { $gte: from, $lte: through } }).select('date').lean()) as unknown as Obj[])
            .map((s) => String(s.date)),
    );
    const missing = wanted.filter((w) => !have.has(w.date));
    let created = 0;
    if (missing.length > 0) {
        // One round trip for the IDs and one for the shifts, however long the series.
        const ids = await nextEntityIds('shift', missing.length);
        const docs = missing.map((w, i) => ({ ...w, shiftId: ids[i], createdBy: by, updatedBy: by }));
        try {
            created = (await Shift.insertMany(docs, { ordered: false })).length;
        } catch (err) {
            // A day another request created first is refused by the unique
            // index (11000); the rest are still inserted. Anything else is real.
            const e = err as { code?: number; writeErrors?: Array<{ code?: number; err?: { code?: number } }>; insertedDocs?: unknown[] };
            const writeErrors = e.writeErrors ?? [];
            const onlyDuplicates = writeErrors.length > 0
                ? writeErrors.every((w) => (w.code ?? w.err?.code) === 11000)
                : e.code === 11000;
            if (!onlyDuplicates) throw err;
            created = e.insertedDocs?.length ?? missing.length - writeErrors.length;
        }
    }
    await ShiftSeries.updateOne({ seriesId: String(series.seriesId) }, { $set: { generatedThrough: through } });
    return created;
}

function horizon(tz: string, lookTo?: string): string {
    const today = zonedDateKey(new Date(), tz);
    const base = addDays(today, GENERATE_AHEAD_DAYS);
    const cap = addDays(today, MAX_AHEAD_DAYS);
    const want = lookTo && lookTo > base ? lookTo : base;
    return want > cap ? cap : want;
}

const SERIES_GENERATED_KEY = 'series_generated_through';

/** Top up every active series so shifts exist through the normal horizon (or `lookTo`). */
export async function generateAllSeries(lookTo?: string, tz?: string): Promise<number> {
    const zone = tz ?? (await getBusinessTimezone());
    const through = horizon(zone, lookTo);
    // Every series is already generated this far: nothing to ask the database.
    const done = recall<string>(SERIES_GENERATED_KEY, 10 * 60_000);
    if (done && done >= through) return 0;
    const due = (await ShiftSeries.find({
        active: true,
        $or: [{ generatedThrough: null }, { generatedThrough: { $lt: through } }],
    }).lean()) as unknown as Obj[];
    let created = 0;
    for (const s of due) created += await generateSeries(s, through, zone, 'system');
    remember(SERIES_GENERATED_KEY, through);
    return created;
}

function seriesFields(input: Obj, existing?: ShiftSeriesDocument) {
    const pattern: Partial<SeriesPattern> = {
        weekdays: (input.weekdays ?? existing?.weekdays) as number[],
        startTime: (input.startTime ?? existing?.startTime) as string,
        endTime: (input.endTime ?? existing?.endTime) as string,
        intervalWeeks: Number(input.intervalWeeks ?? existing?.intervalWeeks ?? 1),
        startDate: (input.startDate ?? existing?.startDate) as string,
        endDate: (input.endDate === undefined ? existing?.endDate : input.endDate) as string | null | undefined,
    };
    const errors = validatePattern(pattern);
    if (errors.length) throw new ShiftError(400, 'bad_pattern', errors.join(' '), errors);
    return {
        ...pattern,
        weekdays: Array.from(new Set(pattern.weekdays)).sort(),
        endDate: pattern.endDate || null,
    };
}

export async function createSeries(rawInput: Obj, by: string) {
    const tz = await getBusinessTimezone();
    const client = await requireClient(rawInput.clientId);
    const { input, taskId, taskAllowsOvertime } = await withTask(rawInput, String(client.clientId), null);
    const pattern = seriesFields(input);
    const caregiverIds = idList(input.caregiverIds, 'caregiverIds');
    const followerIds = idList(input.followerIds, 'followerIds');
    await requireStaff([...caregiverIds, ...followerIds]);

    const fields = {
        clientId: String(client.clientId),
        taskId,
        ...pattern,
        caregiverIds,
        followerIds,
        title: String(input.title ?? '').trim() || undefined,
        notes: String(input.notes ?? '').trim() || undefined,
        checklist: wordings(input.checklist),
        textItems: textItemsFor(wordings(input.checklist), input.textItems),
        billRateCents: cents(input.billRateCents, 'billRateCents'),
        payRateCents: cents(input.payRateCents, 'payRateCents'),
        billable: input.billable !== false,
        overtimeAllowed: input.overtimeAllowed === true,
    };

    // Check the first stretch of the pattern before creating anything.
    const through = horizon(tz);
    const preview = shiftsForSeries({ ...fields, seriesId: 'preview' }, String(pattern.startDate), through, tz);
    const issues = await scheduleIssues(preview, tz);
    await assertAllowed(issues, input, fields.overtimeAllowed || taskAllowsOvertime);

    forget(SERIES_GENERATED_KEY); // a new pattern has not been generated as far as the others
    const series = await ShiftSeries.create({ ...fields, seriesId: await nextEntityId('shiftSeries'), active: true, createdBy: by, updatedBy: by });
    const created = await generateSeries(series.toObject() as unknown as Obj, through, tz, by);
    return { series: (await ShiftSeries.findOne({ seriesId: series.seriesId }).lean())!, shiftsCreated: created, generatedThrough: through, issues };
}

/**
 * Change a series from `effectiveFrom` onward (default: today). Shifts from
 * that day on that have not started, are not invoiced and were not changed on
 * their own are replaced to match; everything earlier is left as it was.
 * `{ action: 'end' }` stops the series from that day instead.
 */
export async function updateSeries(seriesId: string, rawInput: Obj, by: string) {
    let input = rawInput;
    const tz = await getBusinessTimezone();
    const series = await ShiftSeries.findOne({ seriesId });
    if (!series) throw new ShiftError(404, 'series_not_found', `No recurring shift with ID ${seriesId}.`);

    const today = zonedDateKey(new Date(), tz);
    const from = input.effectiveFrom === undefined ? today : input.effectiveFrom;
    if (!isDateKey(from)) throw new ShiftError(400, 'bad_input', 'effectiveFrom must be YYYY-MM-DD.');

    const replaceable = {
        seriesId,
        date: { $gte: from },
        clockedInAt: null,
        invoiceId: null,
        detachedFromSeries: { $ne: true },
    };

    if (input.action === 'end') {
        const removed = await Shift.deleteMany(replaceable);
        series.endDate = addDays(from, -1);
        series.active = false;
        series.updatedBy = by;
        await series.save();
        return { series: series.toObject(), shiftsRemoved: removed.deletedCount, shiftsCreated: 0, issues: { overtime: [], doubleBooked: [] } };
    }

    const tasked = await withTask(input, String(series.clientId), series.taskId ?? null, String(series.title ?? ''));
    input = tasked.input;
    const taskId = tasked.taskId;

    const pattern = seriesFields(input, series);
    const caregiverIds = input.caregiverIds === undefined ? series.caregiverIds : idList(input.caregiverIds, 'caregiverIds');
    const followerIds = input.followerIds === undefined ? series.followerIds : idList(input.followerIds, 'followerIds');
    await requireStaff([...caregiverIds, ...followerIds].filter((id) => !series.caregiverIds.includes(id) && !series.followerIds.includes(id)));

    const next = {
        ...pattern,
        seriesId,
        clientId: series.clientId,
        taskId,
        caregiverIds,
        followerIds,
        title: input.title === undefined ? series.title : String(input.title).trim(),
        notes: input.notes === undefined ? series.notes : String(input.notes).trim(),
        checklist: input.checklist === undefined ? series.checklist : wordings(input.checklist),
        textItems: textItemsFor(
            input.checklist === undefined ? wordings(series.checklist) : wordings(input.checklist),
            input.textItems === undefined ? series.textItems : input.textItems,
        ),
        billRateCents: input.billRateCents === undefined ? series.billRateCents : cents(input.billRateCents, 'billRateCents'),
        payRateCents: input.payRateCents === undefined ? series.payRateCents : cents(input.payRateCents, 'payRateCents'),
        billable: input.billable === undefined ? series.billable : input.billable !== false,
        overtimeAllowed: input.overtimeAllowed === undefined ? series.overtimeAllowed === true : input.overtimeAllowed === true,
    };

    const through = horizon(tz);
    const start = from > String(pattern.startDate) ? from : String(pattern.startDate);
    // Days that keep their existing shift (started, invoiced or individually changed) are not regenerated.
    const kept = new Set(
        ((await Shift.find({ seriesId, date: { $gte: start }, $nor: [replaceable] }).select('date').lean()) as unknown as Obj[]).map((s) => String(s.date)),
    );
    const replacements = shiftsForSeries(next, start, through, tz).filter((s) => !kept.has(s.date));
    const outgoing = ((await Shift.find(replaceable).select('shiftId').lean()) as unknown as Obj[]).map((s) => String(s.shiftId));
    // The shifts being replaced must not count against their own replacements.
    const issues = await scheduleIssuesExcluding(replacements, outgoing, tz);
    await assertAllowed(issues, input, next.overtimeAllowed || tasked.taskAllowsOvertime);

    const removed = await Shift.deleteMany(replaceable);
    forget(SERIES_GENERATED_KEY);
    Object.assign(series, next, { active: true, generatedThrough: addDays(start, -1), updatedBy: by });
    await series.save();
    const created = await generateSeries(series.toObject() as unknown as Obj, through, tz, by);
    return { series: series.toObject(), shiftsRemoved: removed.deletedCount, shiftsCreated: created, issues };
}

/** `scheduleIssues`, ignoring some existing shifts (the ones about to be replaced). */
async function scheduleIssuesExcluding(proposed: Proposed[], excludeShiftIds: string[], tz: string): Promise<ScheduleIssues> {
    if (excludeShiftIds.length === 0) return scheduleIssues(proposed, tz);
    const exclude = new Set(excludeShiftIds);
    const issues = await scheduleIssues(proposed, tz);
    const doubleBooked = issues.doubleBooked.filter((d) => !exclude.has(d.otherShiftId));
    // Overtime totals are recomputed without the outgoing shifts.
    const caregivers = Array.from(new Set(proposed.flatMap((p) => p.caregiverIds)));
    if (caregivers.length === 0 || proposed.length === 0) return { overtime: [], doubleBooked };
    const min = new Date(Math.min(...proposed.map((p) => p.shiftStart.getTime())) - 8 * 86_400_000);
    const max = new Date(Math.max(...proposed.map((p) => p.shiftEnd.getTime())) + 8 * 86_400_000);
    const existing = ((await Shift.find({
        caregiverIds: { $in: caregivers }, cancelledAt: null, shiftStart: { $lt: max }, shiftEnd: { $gt: min },
    }).select('shiftId shiftStart shiftEnd caregiverIds').lean()) as unknown as Obj[])
        .filter((s) => !exclude.has(String(s.shiftId)))
        .map((s) => ({ id: String(s.shiftId), shiftStart: s.shiftStart as Date, shiftEnd: s.shiftEnd as Date, caregiverIds: (s.caregiverIds as string[]) || [] }));
    return { overtime: overtimeWarnings(proposed, existing, undefined, tz), doubleBooked };
}

export async function listSeries(clientId?: string) {
    const q: Obj = {};
    if (clientId) q.clientId = clientId;
    return ShiftSeries.find(q).sort({ createdAt: -1 }).lean();
}
