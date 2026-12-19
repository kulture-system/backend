/**
 * Shift length, weekly totals and the overtime check. Pure.
 *
 * A shift counts toward the week it STARTS in (an overnight Saturday shift
 * belongs to the week ending that Saturday). Weeks run Sunday–Saturday in the
 * business timezone unless told otherwise.
 */
import { DEFAULT_TIMEZONE, weekStartOf, zonedDateKey } from './time.ts';

export const WEEKLY_HOURS_LIMIT = 40;

export interface HoursShift {
    id?: string;
    shiftStart: Date;
    shiftEnd: Date;
    caregiverIds: string[];
    /** Cancelled shifts never count. */
    cancelled?: boolean;
}

/** Scheduled length in hours; 0 for a missing or inverted range. */
export function shiftHours(start: Date | null | undefined, end: Date | null | undefined): number {
    if (!start || !end) return 0;
    const ms = end.getTime() - start.getTime();
    return ms > 0 ? ms / 3_600_000 : 0;
}

/** Round to 2 decimals for display and totals. */
export function round2(n: number): number {
    return Math.round(n * 100) / 100;
}

export function weekKeyOf(date: Date, tz: string = DEFAULT_TIMEZONE, weekStartsOn = 0): string {
    return weekStartOf(zonedDateKey(date, tz), weekStartsOn);
}

/** caregiverId → weekStart → scheduled hours. */
export function weeklyHours(
    shifts: HoursShift[],
    tz: string = DEFAULT_TIMEZONE,
    weekStartsOn = 0,
): Map<string, Map<string, number>> {
    const out = new Map<string, Map<string, number>>();
    for (const s of shifts) {
        if (s.cancelled) continue;
        const h = shiftHours(s.shiftStart, s.shiftEnd);
        if (h === 0) continue;
        const week = weekKeyOf(s.shiftStart, tz, weekStartsOn);
        for (const cg of s.caregiverIds) {
            let weeks = out.get(cg);
            if (!weeks) out.set(cg, (weeks = new Map()));
            weeks.set(week, (weeks.get(week) || 0) + h);
        }
    }
    return out;
}

export interface OvertimeWarning {
    caregiverId: string;
    /** First day of the week, 'YYYY-MM-DD' */
    week: string;
    /** Hours already scheduled that week, excluding the shifts being saved. */
    existingHours: number;
    /** Total once the shifts being saved are included. */
    projectedHours: number;
    limit: number;
}

/**
 * Would saving `proposed` put any caregiver over the weekly limit?
 * `existing` is everything else on the schedule; any shift in it with the same
 * id as a proposed one is ignored (it is being replaced).
 */
export function overtimeWarnings(
    proposed: HoursShift[],
    existing: HoursShift[],
    limit: number = WEEKLY_HOURS_LIMIT,
    tz: string = DEFAULT_TIMEZONE,
    weekStartsOn = 0,
): OvertimeWarning[] {
    const replacing = new Set(proposed.map((s) => s.id).filter((id): id is string => !!id));
    const before = weeklyHours(existing.filter((s) => !s.id || !replacing.has(s.id)), tz, weekStartsOn);
    const added = weeklyHours(proposed, tz, weekStartsOn);

    const out: OvertimeWarning[] = [];
    for (const [caregiverId, weeks] of added) {
        for (const [week, hours] of weeks) {
            const existingHours = before.get(caregiverId)?.get(week) || 0;
            const projectedHours = existingHours + hours;
            if (projectedHours > limit + 1e-9) {
                out.push({ caregiverId, week, existingHours: round2(existingHours), projectedHours: round2(projectedHours), limit });
            }
        }
    }
    return out.sort((a, b) => (a.week + a.caregiverId).localeCompare(b.week + b.caregiverId));
}

/** Do two shifts overlap in time? Touching ends (one ends as the other starts) do not. */
export function overlaps(a: { shiftStart: Date; shiftEnd: Date }, b: { shiftStart: Date; shiftEnd: Date }): boolean {
    return a.shiftStart < b.shiftEnd && b.shiftStart < a.shiftEnd;
}
