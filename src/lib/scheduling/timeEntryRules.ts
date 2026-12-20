/**
 * Rules for reviewing recorded time. Pure, no database.
 *
 * A time entry is one caregiver's clock-in and clock-out on one shift. The
 * office approves entries; approved hours are what invoices and payroll use.
 */

export interface EntryFacts {
    startAt: Date;
    endAt?: Date | null;
    approvedAt?: Date | null;
    payrollRunId?: string | null;
}

export const MAX_ENTRY_HOURS = 24;

/** Billed or paid time cannot be changed; null when the entry is still open to change. */
export function lockReason(entry: Pick<EntryFacts, 'payrollRunId'>, shiftInvoiceId?: string | null): string | null {
    if (shiftInvoiceId) return 'This time is on an invoice and can no longer be changed.';
    if (entry.payrollRunId) return 'This time is in a payroll run and can no longer be changed.';
    return null;
}

/** Why an entry cannot be approved, or null. */
export function approveProblem(entry: EntryFacts): string | null {
    if (!entry.endAt) return 'The caregiver is still clocked in. Set the clock-out time first.';
    if (entry.approvedAt) return 'Already approved.';
    return null;
}

/** Why corrected times are not acceptable, or null. `now` guards against future times. */
export function timesProblem(startAt: Date | null, endAt: Date | null, now: Date = new Date()): string | null {
    if (!startAt) return 'Enter the clock-in time.';
    if (!endAt) return 'Enter the clock-out time.';
    if (endAt.getTime() <= startAt.getTime()) return 'Clock-out must be after clock-in.';
    if (endAt.getTime() > now.getTime() + 60_000) return 'Clock-out cannot be in the future.';
    if (endAt.getTime() - startAt.getTime() > MAX_ENTRY_HOURS * 3_600_000) return `One entry cannot be longer than ${MAX_ENTRY_HOURS} hours.`;
    return null;
}

/**
 * What a shift's entries say about the shift itself:
 * first clock-in, last clock-out (only once nobody is still clocked in), and
 * verified = it has time recorded, none of it running, all of it approved.
 */
export function shiftFromEntries(entries: EntryFacts[]): { clockedInAt: Date | null; clockedOutAt: Date | null; hasOpen: boolean; verified: boolean } {
    if (entries.length === 0) return { clockedInAt: null, clockedOutAt: null, hasOpen: false, verified: false };
    const hasOpen = entries.some((e) => !e.endAt);
    const clockedInAt = new Date(Math.min(...entries.map((e) => e.startAt.getTime())));
    const clockedOutAt = hasOpen ? null : new Date(Math.max(...entries.map((e) => (e.endAt as Date).getTime())));
    return { clockedInAt, clockedOutAt, hasOpen, verified: !hasOpen && entries.every((e) => !!e.approvedAt) };
}
