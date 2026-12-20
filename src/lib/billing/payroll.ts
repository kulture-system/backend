/**
 * Payroll hours. Pure, no database, no tax maths.
 *
 * For a pay period: each caregiver's approved hours split into regular and
 * overtime, and gross pay from the hourly rate. Overtime is hours past 40 in
 * a Sunday-to-Saturday week. Hours already paid in that week (an earlier
 * run) use up the 40 first; the hours in this run follow in the order they
 * were worked. So a week split across two pay periods, or an entry approved
 * after its week was paid, still adds up to at most 40 regular hours.
 */

export const WEEKLY_REGULAR_HOURS = 40;
/** What overtime hours are paid at unless the business setting says otherwise. */
export const OVERTIME_MULTIPLIER = 1.5;

export interface PayEntry {
    timeEntryId: string;
    staffId: string;
    staffName: string;
    shiftId: string;
    clientName: string;
    /** The day the entry started, business timezone: YYYY-MM-DD. */
    date: string;
    /** First day (Sunday) of the week the entry started in. */
    week: string;
    /** Clock-in instant in ms, for ordering within the week. */
    startMs: number;
    hours: number;
    /** The shift's pay rate, else the caregiver's default; null when neither is set. */
    rateCents: number | null;
}

export interface PayItem {
    timeEntryId: string;
    staffId: string;
    shiftId: string;
    clientName: string;
    date: string;
    regularHours: number;
    overtimeHours: number;
    rateCents: number | null;
    grossCents: number;
}

export interface PayRow {
    staffId: string;
    staffName: string;
    entries: number;
    regularHours: number;
    overtimeHours: number;
    totalHours: number;
    /** The hourly rate when all of the caregiver's entries share one; null when mixed or missing. */
    rateCents: number | null;
    grossCents: number;
    /** Hours with no pay rate; they are in the totals but add nothing to gross pay. */
    unratedHours: number;
}

export interface PayrollDraft {
    rows: PayRow[];
    items: PayItem[];
    totals: { regularHours: number; overtimeHours: number; totalHours: number; grossCents: number; unratedHours: number };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * `entries` are what this run pays. `alreadyPaid` are entries in the same
 * weeks that an earlier run paid: they are not paid again but use up the
 * week's 40 regular hours.
 */
export function buildPayroll(entries: PayEntry[], alreadyPaid: Array<Pick<PayEntry, 'staffId' | 'week' | 'hours'>> = [], overtimeMultiplier: number = OVERTIME_MULTIPLIER): PayrollDraft {
    const worked = new Map<string, number>(); // staff|week → hours so far
    for (const e of alreadyPaid) {
        const key = `${e.staffId}|${e.week}`;
        worked.set(key, (worked.get(key) ?? 0) + e.hours);
    }
    const items: PayItem[] = [];
    for (const e of [...entries].sort((a, b) => a.startMs - b.startMs)) {
        const key = `${e.staffId}|${e.week}`;
        const before = worked.get(key) ?? 0;
        worked.set(key, before + e.hours);
        const regularHours = round2(Math.max(0, Math.min(e.hours, WEEKLY_REGULAR_HOURS - before)));
        const overtimeHours = round2(e.hours - regularHours);
        items.push({
            timeEntryId: e.timeEntryId, staffId: e.staffId, shiftId: e.shiftId, clientName: e.clientName, date: e.date,
            regularHours, overtimeHours, rateCents: e.rateCents,
            grossCents: e.rateCents === null ? 0 : Math.round(regularHours * e.rateCents + overtimeHours * e.rateCents * overtimeMultiplier),
        });
    }

    const names = new Map(entries.map((e) => [e.staffId, e.staffName]));
    const byStaff = new Map<string, PayItem[]>();
    for (const i of items) {
        const list = byStaff.get(i.staffId);
        if (list) list.push(i); else byStaff.set(i.staffId, [i]);
    }
    const sum = (list: PayItem[], f: (i: PayItem) => number) => round2(list.reduce((n, i) => n + f(i), 0));
    const rows: PayRow[] = [...byStaff.entries()].map(([staffId, list]) => {
        const rates = new Set(list.map((i) => i.rateCents));
        const regularHours = sum(list, (i) => i.regularHours);
        const overtimeHours = sum(list, (i) => i.overtimeHours);
        return {
            staffId,
            staffName: names.get(staffId) ?? `Staff ${staffId}`,
            entries: list.length,
            regularHours,
            overtimeHours,
            totalHours: round2(regularHours + overtimeHours),
            rateCents: rates.size === 1 ? list[0].rateCents : null,
            grossCents: list.reduce((n, i) => n + i.grossCents, 0),
            unratedHours: sum(list.filter((i) => i.rateCents === null), (i) => i.regularHours + i.overtimeHours),
        };
    }).sort((a, b) => a.staffName.localeCompare(b.staffName));

    return {
        rows,
        items: items.sort((a, b) => a.staffId.localeCompare(b.staffId) || a.date.localeCompare(b.date)),
        totals: {
            regularHours: round2(rows.reduce((n, r) => n + r.regularHours, 0)),
            overtimeHours: round2(rows.reduce((n, r) => n + r.overtimeHours, 0)),
            totalHours: round2(rows.reduce((n, r) => n + r.totalHours, 0)),
            grossCents: rows.reduce((n, r) => n + r.grossCents, 0),
            unratedHours: round2(rows.reduce((n, r) => n + r.unratedHours, 0)),
        },
    };
}

// ── CSV ────────────────────────────────────────────────────────────────────

/** One CSV cell: quoted when it holds a comma, quote or line break; a leading = + - @ is defused. */
export function csvCell(v: unknown): string {
    let s = v === null || v === undefined ? '' : String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const csv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
const money = (cents: number | null) => (cents === null ? '' : (cents / 100).toFixed(2));

/** One row per caregiver: what a payroll provider needs to key in. */
export function payrollSummaryCsv(rows: PayRow[], from: string, to: string): string {
    return csv([
        ['Staff ID', 'Caregiver', 'Period start', 'Period end', 'Regular hours', 'Overtime hours', 'Total hours', 'Hourly rate', 'Gross pay', 'Hours without a pay rate'],
        ...rows.map((r) => [r.staffId, r.staffName, from, to, r.regularHours.toFixed(2), r.overtimeHours.toFixed(2), r.totalHours.toFixed(2), money(r.rateCents), money(r.grossCents), r.unratedHours ? r.unratedHours.toFixed(2) : '']),
    ]);
}

/** One row per time entry: the detail behind each caregiver's totals. */
export function payrollDetailCsv(items: PayItem[], rows: PayRow[]): string {
    const name = new Map(rows.map((r) => [r.staffId, r.staffName]));
    return csv([
        ['Staff ID', 'Caregiver', 'Date', 'Client', 'Shift', 'Time entry', 'Regular hours', 'Overtime hours', 'Hourly rate', 'Gross pay'],
        ...items.map((i) => [i.staffId, name.get(i.staffId) ?? '', i.date, i.clientName, i.shiftId, i.timeEntryId, i.regularHours.toFixed(2), i.overtimeHours.toFixed(2), money(i.rateCents), money(i.grossCents)]),
    ]);
}
