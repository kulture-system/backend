/**
 * Expanding a recurring shift pattern into dated shifts. Pure.
 *
 * A series says "these weekdays, this start and end time, every N weeks, from
 * this date (until that date)". Times are wall-clock in the business timezone,
 * so a 21:00 shift stays at 21:00 across daylight-saving changes. An end time
 * at or before the start time means the shift ends the next day.
 */
import {
    DEFAULT_TIMEZONE, addDays, atLocalTime, daysBetween, isDateKey, parseClock, weekStartOf, weekdayOf,
} from './time.ts';

export interface SeriesPattern {
    /** 0 = Sunday … 6 = Saturday */
    weekdays: number[];
    /** 'HH:mm' */
    startTime: string;
    /** 'HH:mm'; at or before startTime means next day */
    endTime: string;
    /** 1 = every week, 2 = every other week … */
    intervalWeeks?: number;
    /** First day the pattern applies, 'YYYY-MM-DD' */
    startDate: string;
    /** Last day a shift may START, inclusive; null/undefined = open-ended */
    endDate?: string | null;
}

export interface Occurrence {
    /** The calendar day the shift starts on. Unique within a series. */
    date: string;
    shiftStart: Date;
    shiftEnd: Date;
}

/** Problems that make a pattern unusable; empty when it is fine. */
export function validatePattern(p: Partial<SeriesPattern>): string[] {
    const errors: string[] = [];
    const days = Array.isArray(p.weekdays) ? p.weekdays : [];
    if (days.length === 0) errors.push('Choose at least one day of the week.');
    if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) errors.push('Days of the week must be 0 (Sunday) to 6 (Saturday).');
    if (parseClock(p.startTime) === null) errors.push('Start time must be HH:mm.');
    if (parseClock(p.endTime) === null) errors.push('End time must be HH:mm.');
    if (!isDateKey(p.startDate)) errors.push('Start date must be YYYY-MM-DD.');
    if (p.endDate !== null && p.endDate !== undefined && !isDateKey(p.endDate)) errors.push('End date must be YYYY-MM-DD.');
    if (isDateKey(p.startDate) && isDateKey(p.endDate) && p.endDate < p.startDate) errors.push('End date is before the start date.');
    const n = p.intervalWeeks ?? 1;
    if (!Number.isInteger(n) || n < 1 || n > 52) errors.push('Repeat interval must be 1 to 52 weeks.');
    return errors;
}

/**
 * Every shift the pattern produces that starts on a day in [from, to]
 * (inclusive 'YYYY-MM-DD' keys), oldest first. Assumes a valid pattern.
 */
export function expandSeries(
    p: SeriesPattern,
    from: string,
    to: string,
    tz: string = DEFAULT_TIMEZONE,
): Occurrence[] {
    const start = parseClock(p.startTime)!;
    const end = parseClock(p.endTime)!;
    const overnight = end <= start;
    const interval = p.intervalWeeks ?? 1;
    const days = new Set(p.weekdays);
    const anchorWeek = weekStartOf(p.startDate);

    const first = from > p.startDate ? from : p.startDate;
    const last = p.endDate && p.endDate < to ? p.endDate : to;

    const out: Occurrence[] = [];
    for (let date = first; date <= last; date = addDays(date, 1)) {
        if (!days.has(weekdayOf(date))) continue;
        const weeksIn = daysBetween(anchorWeek, weekStartOf(date)) / 7;
        if (weeksIn % interval !== 0) continue;
        out.push({
            date,
            shiftStart: atLocalTime(date, start, tz),
            shiftEnd: atLocalTime(overnight ? addDays(date, 1) : date, end, tz),
        });
    }
    return out;
}
