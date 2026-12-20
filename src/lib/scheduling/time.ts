/**
 * Calendar and clock maths in the business's timezone.
 *
 * Shifts are stored as UTC instants. People schedule them as wall-clock times
 * ("Mon 21:00–07:00"), so everything that turns one into the other lives here
 * and takes the timezone explicitly. Pure: no database, no framework.
 */

export const DEFAULT_TIMEZONE = 'America/Los_Angeles';

export interface ZonedParts {
    year: number;
    month: number; // 1–12
    day: number;
    hour: number;
    minute: number;
    second: number;
    /** 0 = Sunday … 6 = Saturday */
    weekday: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
    let f = formatters.get(tz);
    if (!f) {
        f = new Intl.DateTimeFormat('en-US', {
            timeZone: tz,
            hourCycle: 'h23',
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit',
        });
        formatters.set(tz, f);
    }
    return f;
}

/** The wall-clock reading of an instant in `tz`. */
export function toZonedParts(date: Date, tz: string = DEFAULT_TIMEZONE): ZonedParts {
    const p: Record<string, number> = {};
    for (const part of formatter(tz).formatToParts(date)) {
        if (part.type !== 'literal') p[part.type] = parseInt(part.value, 10);
    }
    const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
    return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute, second: p.second, weekday };
}

/**
 * The instant at which clocks in `tz` read the given wall time.
 * In a spring-forward gap (a time that does not exist) the result is the
 * instant one hour later; in a fall-back overlap, the first occurrence.
 */
export function zonedTimeToUtc(
    year: number, month: number, day: number,
    hour = 0, minute = 0, second = 0,
    tz: string = DEFAULT_TIMEZONE,
): Date {
    const wanted = Date.UTC(year, month - 1, day, hour, minute, second);
    const offsetAt = (instant: number) => {
        const z = toZonedParts(new Date(instant), tz);
        return Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute, z.second) - instant;
    };
    // Guess with the offset at the naive instant, then correct once.
    const first = wanted - offsetAt(wanted);
    const second_ = wanted - offsetAt(first);
    if (second_ === first) return new Date(first);
    // The two guesses straddle a transition. Whichever reads back correctly is
    // right; if neither does we are in a gap — take the later instant.
    const reads = (instant: number) => instant + offsetAt(instant) === wanted;
    if (reads(Math.min(first, second_))) return new Date(Math.min(first, second_));
    if (reads(Math.max(first, second_))) return new Date(Math.max(first, second_));
    return new Date(Math.max(first, second_));
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' for the calendar day an instant falls on in `tz`. */
export function zonedDateKey(date: Date, tz: string = DEFAULT_TIMEZONE): string {
    const z = toZonedParts(date, tz);
    return `${z.year}-${pad(z.month)}-${pad(z.day)}`;
}

export function isDateKey(v: unknown): v is string {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const [y, m, d] = v.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** 'HH:mm' (24-hour) → minutes since midnight, or null if malformed. */
export function parseClock(v: unknown): number | null {
    if (typeof v !== 'string') return null;
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(v.trim());
    return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
}

/** Add whole days to a 'YYYY-MM-DD' key (calendar arithmetic, no timezone). */
export function addDays(dateKey: string, days: number): string {
    const [y, m, d] = dateKey.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + days));
    return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** 0 = Sunday … 6 = Saturday for a 'YYYY-MM-DD' key. */
export function weekdayOf(dateKey: string): number {
    const [y, m, d] = dateKey.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Whole days from `a` to `b` (positive when b is later). */
export function daysBetween(a: string, b: string): number {
    const t = (k: string) => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d); };
    return Math.round((t(b) - t(a)) / 86_400_000);
}

/** The first day of the week containing `dateKey`. */
export function weekStartOf(dateKey: string, weekStartsOn = 0): string {
    return addDays(dateKey, -((weekdayOf(dateKey) - weekStartsOn + 7) % 7));
}

/** 'YYYY-MM' for the month a 'YYYY-MM-DD' key falls in. */
export function monthOf(dateKey: string): string {
    return dateKey.slice(0, 7);
}

/** Add whole months to a 'YYYY-MM' key. */
export function addMonths(monthKey: string, months: number): string {
    const [y, m] = monthKey.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1 + months, 1));
    return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}`;
}

/** First and last day of a 'YYYY-MM' month. */
export function monthRange(monthKey: string): { first: string; last: string } {
    const first = `${monthKey}-01`;
    return { first, last: addDays(`${addMonths(monthKey, 1)}-01`, -1) };
}

/**
 * The days a month calendar shows: whole weeks, from the week holding the 1st
 * to the week holding the last day (28, 35 or 42 days).
 */
export function monthGridDays(monthKey: string, weekStartsOn = 0): string[] {
    const { first, last } = monthRange(monthKey);
    const start = weekStartOf(first, weekStartsOn);
    const end = addDays(weekStartOf(last, weekStartsOn), 6);
    return Array.from({ length: daysBetween(start, end) + 1 }, (_, i) => addDays(start, i));
}

/** The instant a wall-clock time on a calendar day occurs in `tz`. */
export function atLocalTime(dateKey: string, minutesFromMidnight: number, tz: string = DEFAULT_TIMEZONE): Date {
    const [y, m, d] = dateKey.split('-').map(Number);
    return zonedTimeToUtc(y, m, d, Math.floor(minutesFromMidnight / 60), minutesFromMidnight % 60, 0, tz);
}

/**
 * Parse Perfex's 'YYYY-MM-DD HH:mm[:ss]' wall-clock text (as stored in the
 * Shift Start / Shift End custom fields) as a time in `tz`. Null if unusable.
 */
export function parseLocalDateTime(v: unknown, tz: string = DEFAULT_TIMEZONE): Date | null {
    if (typeof v !== 'string') return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(v.trim());
    if (!m) return null;
    const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map((x) => parseInt(x, 10));
    if (!isDateKey(`${m[1]}-${m[2]}-${m[3]}`) || h > 23 || mi > 59 || s > 59) return null;
    return zonedTimeToUtc(y, mo, d, h, mi, s, tz);
}
