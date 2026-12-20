/**
 * What state a shift is in, and whether its punches were late. Pure.
 *
 * Stored facts (assignment, cancellation, clock-in/out, verification) decide
 * the status; "missed" is the only one that depends on the current time.
 */

export type ShiftStatus =
    | 'unassigned'
    | 'scheduled'
    | 'in_progress'
    | 'missed'
    | 'complete'
    | 'verified'
    | 'cancelled';

export const SHIFT_STATUS_LABEL: Record<ShiftStatus, string> = {
    unassigned: 'Unassigned',
    scheduled: 'Scheduled',
    in_progress: 'In Progress',
    missed: 'Missed',
    complete: 'Complete',
    verified: 'Verified',
    cancelled: 'Cancelled',
};

/** Minutes after the scheduled time before a punch counts as late. */
export const LATE_GRACE_MINUTES = 5;

/** Minutes before the scheduled start from which a clock-in is accepted. */
export const EARLY_CLOCK_IN_MINUTES = 5;

/** The first moment a caregiver may clock in to a shift that starts at `shiftStart`. */
export function clockInOpensAt(shiftStart: Date, earlyMinutes: number = EARLY_CLOCK_IN_MINUTES): Date {
    return new Date(shiftStart.getTime() - earlyMinutes * 60_000);
}

/** True while `now` is before the moment clock-in opens. A shift with no start time is never too early. */
export function isTooEarlyToClockIn(
    shiftStart: Date | null | undefined,
    now: Date = new Date(),
    earlyMinutes: number = EARLY_CLOCK_IN_MINUTES,
): boolean {
    return !!shiftStart && now.getTime() < clockInOpensAt(shiftStart, earlyMinutes).getTime();
}

export interface StatusFacts {
    shiftStart?: Date | null;
    shiftEnd?: Date | null;
    caregiverCount: number;
    cancelledAt?: Date | null;
    verifiedAt?: Date | null;
    /** First clock-in, if any. */
    clockedInAt?: Date | null;
    /** Last clock-out, if the shift was closed. */
    clockedOutAt?: Date | null;
    /** True while a timer is running. */
    hasOpenTimer?: boolean;
}

export function deriveStatus(f: StatusFacts, now: Date = new Date()): ShiftStatus {
    if (f.cancelledAt) return 'cancelled';
    if (f.verifiedAt) return 'verified';
    if (f.hasOpenTimer) return 'in_progress';
    if (f.clockedOutAt) return 'complete';
    if (f.clockedInAt) return 'in_progress';
    // Nobody clocked in. Once the shift has ended, it was missed.
    if (f.shiftEnd && now.getTime() > f.shiftEnd.getTime()) return 'missed';
    if (f.caregiverCount === 0) return 'unassigned';
    return 'scheduled';
}

export interface Lateness {
    lateIn: boolean;
    lateOut: boolean;
    /** Whole minutes past the scheduled start (0 when on time or unknown). */
    minutesLateIn: number;
    /** Whole minutes past the scheduled end (0 when on time or unknown). */
    minutesLateOut: number;
}

export function lateness(
    f: Pick<StatusFacts, 'shiftStart' | 'shiftEnd' | 'clockedInAt' | 'clockedOutAt'>,
    graceMinutes: number = LATE_GRACE_MINUTES,
): Lateness {
    const over = (actual?: Date | null, planned?: Date | null) =>
        actual && planned ? Math.max(0, Math.floor((actual.getTime() - planned.getTime()) / 60_000)) : 0;
    const minutesLateIn = over(f.clockedInAt, f.shiftStart);
    const minutesLateOut = over(f.clockedOutAt, f.shiftEnd);
    return {
        lateIn: minutesLateIn > graceMinutes,
        lateOut: minutesLateOut > graceMinutes,
        minutesLateIn,
        minutesLateOut,
    };
}

/**
 * A caregiver has not clocked in and the shift should have started:
 * the "hasn't clocked in" alert. False once the shift is over (that is Missed).
 */
export function isOverdueClockIn(f: StatusFacts, now: Date = new Date(), graceMinutes: number = LATE_GRACE_MINUTES): boolean {
    if (f.cancelledAt || f.clockedInAt || f.hasOpenTimer || f.caregiverCount === 0) return false;
    if (!f.shiftStart || !f.shiftEnd) return false;
    const t = now.getTime();
    return t > f.shiftStart.getTime() + graceMinutes * 60_000 && t <= f.shiftEnd.getTime();
}
