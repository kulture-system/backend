/**
 * The business's overtime policy, kept in Settings.
 *
 *   overtime_allowed     'true' | 'false'  — may a caregiver be scheduled past
 *                        40 hours in a week? Off unless switched on.
 *   overtime_multiplier  e.g. '1.5'        — what hours past 40 are paid at.
 *
 * With overtime off the schedule refuses such a shift outright. Payroll still
 * counts and pays any hours past 40 that were actually worked (a caregiver who
 * clocks out late has still worked them) and points them out.
 */
import Settings from '@/models/Settings';
import { memo } from '@/lib/memo';

export const OVERTIME_ALLOWED_KEY = 'overtime_allowed';
export const OVERTIME_MULTIPLIER_KEY = 'overtime_multiplier';
export const DEFAULT_OVERTIME_MULTIPLIER = 1.5;

export interface OvertimePolicy {
    allowed: boolean;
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
    const docs = await Settings.find({ key: { $in: [OVERTIME_ALLOWED_KEY, OVERTIME_MULTIPLIER_KEY] } }).lean<Array<{ key: string; value?: string }>>();
    const value = (key: string) => docs.find((d) => d.key === key)?.value;
    return {
        allowed: value(OVERTIME_ALLOWED_KEY) === 'true',
        multiplier: parseMultiplier(value(OVERTIME_MULTIPLIER_KEY)) ?? DEFAULT_OVERTIME_MULTIPLIER,
    };
}
