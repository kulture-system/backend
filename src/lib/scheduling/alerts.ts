/**
 * Shifts that need someone's attention right now. Pure.
 *
 *   not_clocked_in   assigned, started more than the grace period ago, nobody clocked in
 *   not_clocked_out  a timer is still running well past the scheduled end
 *   missed           ended (recently) and nobody ever clocked in
 *   unassigned       starts soon, or is under way, with no caregiver
 */
import { LATE_GRACE_MINUTES, isOverdueClockIn, type StatusFacts } from './status.ts';

export type AlertKind = 'not_clocked_in' | 'not_clocked_out' | 'missed' | 'unassigned';

/** Most urgent first. */
export const ALERT_ORDER: AlertKind[] = ['not_clocked_in', 'not_clocked_out', 'unassigned', 'missed'];

export const ALERT_LABEL: Record<AlertKind, string> = {
    not_clocked_in: 'Not clocked in',
    not_clocked_out: 'Not clocked out',
    missed: 'Missed',
    unassigned: 'Unassigned',
};

export interface AlertOptions {
    graceMinutes?: number;
    /** How long a missed shift stays on the list after it ended. */
    missedLookbackHours?: number;
    /** How far ahead an unassigned shift starts to show. */
    unassignedAheadHours?: number;
    /** How long past the scheduled end a running timer is left alone. */
    clockOutGraceMinutes?: number;
}

export interface ShiftAlert {
    kind: AlertKind;
    /**
     * not_clocked_in: minutes since the scheduled start.
     * not_clocked_out / missed: minutes since the scheduled end.
     * unassigned: minutes until the start (negative once it has started).
     */
    minutes: number;
}

const MIN = 60_000;

export function shiftAlert(f: StatusFacts, now: Date = new Date(), o: AlertOptions = {}): ShiftAlert | null {
    const grace = o.graceMinutes ?? LATE_GRACE_MINUTES;
    const lookback = (o.missedLookbackHours ?? 24) * 60;
    const ahead = (o.unassignedAheadHours ?? 24) * 60;
    const outGrace = o.clockOutGraceMinutes ?? 30;
    if (f.cancelledAt || !f.shiftStart || !f.shiftEnd) return null;
    const t = now.getTime();
    const sinceStart = Math.floor((t - f.shiftStart.getTime()) / MIN);
    const sinceEnd = Math.floor((t - f.shiftEnd.getTime()) / MIN);

    if (f.hasOpenTimer) return sinceEnd > outGrace ? { kind: 'not_clocked_out', minutes: sinceEnd } : null;
    if (f.clockedInAt || f.clockedOutAt || f.verifiedAt) return null;
    if (isOverdueClockIn(f, now, grace)) return { kind: 'not_clocked_in', minutes: sinceStart };
    if (sinceEnd > 0) return sinceEnd <= lookback ? { kind: 'missed', minutes: sinceEnd } : null;
    if (f.caregiverCount === 0 && -sinceStart <= ahead) return { kind: 'unassigned', minutes: -sinceStart };
    return null;
}

/** "12 min", "2 h 5 min", "1 d 3 h". */
export function span(minutes: number): string {
    const m = Math.abs(Math.round(minutes));
    if (m < 60) return `${m} min`;
    if (m < 24 * 60) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
    return `${Math.floor(m / 1440)} d${Math.floor((m % 1440) / 60) ? ` ${Math.floor((m % 1440) / 60)} h` : ''}`;
}

/** One line saying what is wrong and for how long. */
export function alertText(a: ShiftAlert): string {
    switch (a.kind) {
        case 'not_clocked_in': return `Should have started ${span(a.minutes)} ago; nobody has clocked in.`;
        case 'not_clocked_out': return `Still clocked in ${span(a.minutes)} after the scheduled end.`;
        case 'missed': return `Ended ${span(a.minutes)} ago and nobody clocked in.`;
        case 'unassigned': return a.minutes >= 0 ? `Starts in ${span(a.minutes)} with no caregiver.` : `Started ${span(a.minutes)} ago with no caregiver.`;
    }
}
