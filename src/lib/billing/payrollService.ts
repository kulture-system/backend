/**
 * Payroll hours: preview a pay period, finalize it as a run, void a run.
 *
 * Only approved, closed time entries that no earlier run has paid are
 * included. Finalizing stamps them with the run ID, which locks them; voiding
 * the run releases them. Nothing is deleted, and no tax is calculated — the
 * export is what goes to the payroll provider.
 */
import PayrollRun from '@/models/PayrollRun';
import TimeEntry from '@/models/TimeEntry';
import Shift from '@/models/Shift';
import Client from '@/models/Client';
import Staff from '@/models/Staff';
import { nextEntityId } from '@/lib/entityIds';
import { RecordError } from '@/lib/clientService';
import { getBusinessTimezone } from '@/lib/scheduling/shiftService';
import { addDays, atLocalTime, isDateKey, weekStartOf, zonedDateKey } from '@/lib/scheduling/time';
import { round2, shiftHours } from '@/lib/scheduling/hours';
import { buildPayroll, type PayEntry } from '@/lib/billing/payroll';
import { getOvertimePolicy } from '@/lib/overtimePolicy';

type Obj = Record<string, unknown>;
const bad = (message: string) => new RecordError(400, 'bad_input', message);

/** The longest period one run may cover. */
const MAX_PERIOD_DAYS = 62;

function readPeriod(input: Obj) {
    const from = String(input.from ?? '').trim();
    const to = String(input.to ?? '').trim();
    if (!isDateKey(from) || !isDateKey(to)) throw bad('Choose the pay period (from and to dates).');
    if (to < from) throw bad('The pay period must end on or after the day it starts.');
    if (to > addDays(from, MAX_PERIOD_DAYS)) throw bad(`A pay period can cover at most ${MAX_PERIOD_DAYS} days.`);
    return { from, to };
}

/** A caregiver's default hourly pay in cents, from the staff record; null when none is set. */
function staffRateCents(staff: Obj | undefined): number | null {
    const dollars = Number(staff?.hourly_rate);
    return Number.isFinite(dollars) && dollars > 0 ? Math.round(dollars * 100) : null;
}

async function loadPeriod(from: string, to: string) {
    const [tz, overtime] = await Promise.all([getBusinessTimezone(), getOvertimePolicy()]);
    const start = atLocalTime(from, 0, tz);
    const end = atLocalTime(addDays(to, 1), 0, tz);
    const inPeriod = (await TimeEntry.find({ startAt: { $gte: start, $lt: end } }).sort({ startAt: 1 }).lean()) as unknown as Obj[];
    const payable = inPeriod.filter((e) => e.endAt && e.approvedAt && !e.payrollRunId);

    // Hours earlier runs paid in the weeks this period touches: they count toward the 40.
    const weeksStart = atLocalTime(weekStartOf(from), 0, tz);
    const weeksEnd = atLocalTime(addDays(weekStartOf(to), 7), 0, tz);
    const staffIds = [...new Set(payable.map((e) => String(e.staffId)))];
    const paidBefore = payable.length === 0 ? [] : (await TimeEntry.find({
        staffId: { $in: staffIds }, payrollRunId: { $ne: null }, endAt: { $ne: null }, startAt: { $gte: weeksStart, $lt: weeksEnd },
    }).select('staffId startAt endAt').lean()) as unknown as Obj[];

    const [shifts, clients, staff] = payable.length === 0 ? [[], [], []] : await Promise.all([
        Shift.find({ shiftId: { $in: [...new Set(payable.map((e) => String(e.shiftId)))] } }).select('shiftId payRateCents').lean() as unknown as Promise<Obj[]>,
        Client.find({ clientId: { $in: [...new Set(payable.map((e) => String(e.clientId)))] } }).select('clientId name').lean() as unknown as Promise<Obj[]>,
        Staff.find({ staffid: { $in: staffIds } }).lean() as unknown as Promise<Obj[]>,
    ]);
    const shiftRate = new Map(shifts.map((s) => [String(s.shiftId), typeof s.payRateCents === 'number' ? s.payRateCents : null]));
    const clientName = new Map(clients.map((c) => [String(c.clientId), String(c.name)]));
    const staffById = new Map(staff.map((s) => [String(s.staffid), s]));
    const hoursOf = (e: Obj) => round2(shiftHours(e.startAt as Date, e.endAt as Date));
    const weekOf = (e: Obj) => weekStartOf(zonedDateKey(e.startAt as Date, tz));

    const entries: PayEntry[] = payable.map((e) => {
        const person = staffById.get(String(e.staffId));
        return {
            timeEntryId: String(e.timeEntryId),
            staffId: String(e.staffId),
            staffName: `${person?.firstname ?? ''} ${person?.lastname ?? ''}`.trim() || `Staff ${e.staffId}`,
            shiftId: String(e.shiftId),
            clientName: clientName.get(String(e.clientId)) ?? String(e.clientId),
            date: zonedDateKey(e.startAt as Date, tz),
            week: weekOf(e),
            startMs: (e.startAt as Date).getTime(),
            hours: hoursOf(e),
            rateCents: shiftRate.get(String(e.shiftId)) ?? staffRateCents(person),
        };
    });
    const draft = buildPayroll(entries, paidBefore.map((e) => ({ staffId: String(e.staffId), week: weekOf(e), hours: hoursOf(e) })), overtime.multiplier);
    return {
        draft,
        overtime,
        /** Time in the period that this run leaves out, and why. */
        leftOut: {
            notApproved: inPeriod.filter((e) => e.endAt && !e.approvedAt).length,
            running: inPeriod.filter((e) => !e.endAt).length,
            alreadyPaid: inPeriod.filter((e) => e.payrollRunId).length,
        },
    };
}

/** What finalizing this pay period would pay, without changing anything. */
export async function previewPayroll(input: Obj) {
    const { from, to } = readPeriod(input);
    const { draft, leftOut, overtime } = await loadPeriod(from, to);
    return { from, to, ...draft, leftOut, overtime };
}

function serializeRun(run: Obj, full: boolean) {
    return {
        payrollRunId: String(run.payrollRunId),
        from: String(run.from),
        to: String(run.to),
        totals: run.totals,
        overtimeMultiplier: typeof run.overtimeMultiplier === 'number' ? run.overtimeMultiplier : 1.5,
        caregivers: Array.isArray(run.rows) ? run.rows.length : 0,
        createdBy: String(run.createdBy),
        createdAt: run.createdAt,
        voided: !!run.voidedAt,
        voidedBy: run.voidedBy ?? null,
        voidReason: run.voidReason ?? null,
        ...(full ? { rows: run.rows, items: run.items } : {}),
    };
}

/** Finalize the period: snapshot the totals and lock the time entries it pays. */
export async function createPayrollRun(input: Obj, by: string) {
    const { from, to } = readPeriod(input);
    const { draft, overtime } = await loadPeriod(from, to);
    const ids = draft.items.map((i) => i.timeEntryId);
    if (ids.length === 0) throw new RecordError(409, 'nothing_to_pay', 'There is no approved, unpaid time in this period.');

    const payrollRunId = await nextEntityId('payrollRun');
    // Claim the entries; anything approved-then-changed or paid meanwhile makes the count fall short.
    const claimed = await TimeEntry.updateMany(
        { timeEntryId: { $in: ids }, payrollRunId: null, approvedAt: { $ne: null }, endAt: { $ne: null } },
        { $set: { payrollRunId } },
    );
    try {
        if (claimed.modifiedCount !== ids.length) {
            throw new RecordError(409, 'entries_changed', 'Some of this time changed while the run was being finalized. Review the period again.');
        }
        const run = await PayrollRun.create({ payrollRunId, from, to, rows: draft.rows, items: draft.items, totals: draft.totals, overtimeMultiplier: overtime.multiplier, createdBy: by });
        return serializeRun(run.toObject() as unknown as Obj, true);
    } catch (err) {
        await TimeEntry.updateMany({ payrollRunId }, { $set: { payrollRunId: null } });
        throw err;
    }
}

export async function listPayrollRuns() {
    const runs = (await PayrollRun.find().select('-items').sort({ createdAt: -1 }).limit(200).lean()) as unknown as Obj[];
    return runs.map((r) => serializeRun(r, false));
}

async function requireRun(payrollRunId: string) {
    const run = await PayrollRun.findOne({ payrollRunId });
    if (!run) throw new RecordError(404, 'payroll_run_not_found', `No payroll run with ID ${payrollRunId}.`);
    return run;
}

export async function getPayrollRun(payrollRunId: string) {
    return serializeRun((await requireRun(payrollRunId)).toObject() as unknown as Obj, true);
}

/** Void a run made by mistake: its time entries can be corrected and paid again. */
export async function voidPayrollRun(payrollRunId: string, input: Obj, by: string) {
    const run = await requireRun(payrollRunId);
    if (run.voidedAt) throw new RecordError(409, 'already_void', 'This payroll run is already void.');
    const reason = String(input.reason ?? '').trim();
    if (!reason) throw bad('Say why the run is being voided.');
    run.voidedAt = new Date();
    run.voidedBy = by;
    run.voidReason = reason;
    await run.save();
    await TimeEntry.updateMany({ payrollRunId }, { $set: { payrollRunId: null } });
    return serializeRun(run.toObject() as unknown as Obj, true);
}
