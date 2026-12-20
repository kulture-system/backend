/**
 * What overtime is paid at, kept in Settings.
 *
 *   overtime_multiplier  e.g. '1.5'  — what hours past 40 in a week are paid at.
 *
 * Whether a caregiver may be scheduled past 40 hours is not decided here: it
 * is allowed per task or per shift (`overtimeAllowed`, off unless switched
 * on), and the schedule refuses any other shift that would do it. Payroll
 * counts and pays any hours past 40 that were actually worked, allowed or not
 * (a caregiver who clocks out late has still worked them).
 */
import Settings from '@/models/Settings';
import { memo } from '@/lib/memo';

export const OVERTIME_MULTIPLIER_KEY = 'overtime_multiplier';
export const DEFAULT_OVERTIME_MULTIPLIER = 1.5;

export interface OvertimePolicy {
    multiplier: number;
}

/** A usable multiplier (1 to 3), or null. */
export function parseMultiplier(v: unknown): number | null {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    return Number.isFinite(n) && n >= 1 && n <= 3 ? Math.round(n * 100) / 100 : null;
}

/** The policy; read from the database at most once a minute (saving Settings clears it). */
export function getOvertimePolicy(): Promise<OvertimePolicy> {
    return memo('overtime_policy', 60_000, loadOvertimePolicy);
}

async function loadOvertimePolicy(): Promise<OvertimePolicy> {
    const doc = await Settings.findOne({ key: OVERTIME_MULTIPLIER_KEY }).lean<{ value?: string }>();
    return { multiplier: parseMultiplier(doc?.value) ?? DEFAULT_OVERTIME_MULTIPLIER };
}
