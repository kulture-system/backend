/**
 * Where one caregiver's phone gets its shifts from during the move off Perfex.
 * Pure.
 *
 * Set per caregiver on their Staff row (`shiftSource`), so people can be moved
 * to the app's own shifts a few at a time and moved back by changing one value:
 *
 *   perfex  the Perfex tasks only, exactly as before the app had its own shifts
 *   app     the app's own shifts (SH-…) only
 *   both    both lists together
 *
 * Anything missing or unreadable means `perfex`, so nobody is moved by accident.
 *
 * The setting decides what is listed and what may be started. A shift that is
 * already running can always be ended, whichever way the setting points, so
 * changing it never leaves someone clocked in with no way out.
 */

export const SHIFT_SOURCES = ['perfex', 'app', 'both'] as const;
export type ShiftSource = (typeof SHIFT_SOURCES)[number];

export const DEFAULT_SHIFT_SOURCE: ShiftSource = 'perfex';

export const SHIFT_SOURCE_OPTIONS: Array<{ value: ShiftSource; label: string }> = [
    { value: 'perfex', label: 'Perfex only' },
    { value: 'app', label: 'App only' },
    { value: 'both', label: 'Both' },
];

export const isShiftSource = (v: unknown): v is ShiftSource => SHIFT_SOURCES.includes(v as ShiftSource);

export const parseShiftSource = (v: unknown): ShiftSource => (isShiftSource(v) ? v : DEFAULT_SHIFT_SOURCE);

/** The phone lists Perfex tasks and may start them. */
export const showsPerfex = (source: ShiftSource): boolean => source !== 'app';

/** The phone lists the app's own shifts and may start them. */
export const showsApp = (source: ShiftSource): boolean => source !== 'perfex';

export const SHIFT_SOURCE_REFUSAL =
    'This shift is no longer on your schedule in the app. Pull down on your shifts list to refresh it, or call the office.';

/**
 * Why this caregiver may not start this shift, or null when they may.
 * Only starting is ever refused: ending a running shift is always allowed.
 */
export function startRefusal(source: ShiftSource, isAppShift: boolean): string | null {
    return (isAppShift ? showsApp(source) : showsPerfex(source)) ? null : SHIFT_SOURCE_REFUSAL;
}
