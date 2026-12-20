import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zonedTimeToUtc, toZonedParts, zonedDateKey, parseLocalDateTime, weekStartOf, addDays, parseClock, isDateKey, monthOf, addMonths, monthRange, monthGridDays } from '../scheduling/time.ts';
import { shortAddress, fullAddress } from '../address.ts';
import { expandSeries, validatePattern } from '../scheduling/recurrence.ts';
import { shiftHours, weeklyHours, overtimeWarnings, overlaps } from '../scheduling/hours.ts';
import { deriveStatus, lateness, isOverdueClockIn } from '../scheduling/status.ts';

const LA = 'America/Los_Angeles';
const iso = (d: Date) => d.toISOString();

test('wall time → UTC in winter (PST) and summer (PDT)', () => {
    assert.equal(iso(zonedTimeToUtc(2026, 1, 15, 9, 0, 0, LA)), '2026-01-15T17:00:00.000Z');
    assert.equal(iso(zonedTimeToUtc(2026, 7, 15, 9, 0, 0, LA)), '2026-07-15T16:00:00.000Z');
});

test('round trip through the timezone', () => {
    const d = zonedTimeToUtc(2026, 11, 3, 21, 0, 0, LA);
    const z = toZonedParts(d, LA);
    assert.deepEqual([z.year, z.month, z.day, z.hour, z.minute, z.weekday], [2026, 11, 3, 21, 0, 2]);
    assert.equal(zonedDateKey(d, LA), '2026-11-03');
});

test('spring-forward gap (02:30 does not exist on 2026-03-08) resolves an hour later', () => {
    assert.equal(iso(zonedTimeToUtc(2026, 3, 8, 2, 30, 0, LA)), '2026-03-08T10:30:00.000Z'); // 03:30 PDT
});

test('fall-back overlap (01:30 happens twice on 2026-11-01) takes the first', () => {
    assert.equal(iso(zonedTimeToUtc(2026, 11, 1, 1, 30, 0, LA)), '2026-11-01T08:30:00.000Z'); // 01:30 PDT
});

test('Perfex custom-field datetime parses as business-local time', () => {
    assert.equal(iso(parseLocalDateTime('2026-11-03 21:00:00', LA)!), '2026-11-04T05:00:00.000Z');
    assert.equal(parseLocalDateTime('0000-00-00 00:00:00', LA), null);
    assert.equal(parseLocalDateTime('', LA), null);
    assert.equal(parseLocalDateTime('2026-13-01 10:00:00', LA), null);
});

test('small helpers', () => {
    assert.equal(weekStartOf('2026-11-04'), '2026-11-01'); // Wed → Sun
    assert.equal(weekStartOf('2026-11-04', 1), '2026-11-02'); // Monday weeks
    assert.equal(addDays('2026-02-28', 1), '2026-03-01');
    assert.equal(parseClock('07:30'), 450);
    assert.equal(parseClock('24:00'), null);
    assert.equal(isDateKey('2026-02-30'), false);
});

test('weekly series: right days, right local times', () => {
    const occ = expandSeries({ weekdays: [1, 3, 5], startTime: '10:00', endTime: '17:30', startDate: '2026-06-01' }, '2026-06-01', '2026-06-14', LA);
    assert.deepEqual(occ.map((o) => o.date), ['2026-06-01', '2026-06-03', '2026-06-05', '2026-06-08', '2026-06-10', '2026-06-12']);
    assert.equal(iso(occ[0].shiftStart), '2026-06-01T17:00:00.000Z');
    assert.equal(shiftHours(occ[0].shiftStart, occ[0].shiftEnd), 7.5);
});

test('overnight shift ends the next day', () => {
    const [o] = expandSeries({ weekdays: [2], startTime: '21:00', endTime: '07:00', startDate: '2026-11-03' }, '2026-11-03', '2026-11-03', LA);
    assert.equal(iso(o.shiftStart), '2026-11-04T05:00:00.000Z');
    assert.equal(iso(o.shiftEnd), '2026-11-04T15:00:00.000Z');
    assert.equal(shiftHours(o.shiftStart, o.shiftEnd), 10);
});

test('a 21:00 shift stays at 21:00 local across the DST change, and the fall-back night is an hour longer', () => {
    const occ = expandSeries({ weekdays: [6], startTime: '21:00', endTime: '07:00', startDate: '2026-10-24' }, '2026-10-24', '2026-11-07', LA);
    assert.deepEqual(occ.map((o) => toZonedParts(o.shiftStart, LA).hour), [21, 21, 21]);
    assert.deepEqual(occ.map((o) => shiftHours(o.shiftStart, o.shiftEnd)), [10, 11, 10]); // Oct 31 → Nov 1 spans fall-back
});

test('every other week is anchored to the start week', () => {
    const occ = expandSeries({ weekdays: [1], startTime: '09:00', endTime: '12:00', intervalWeeks: 2, startDate: '2026-06-03' }, '2026-06-01', '2026-07-06', LA);
    // Start date is a Wednesday, so the first Monday on/after it in an "on" week is two weeks into the pattern.
    assert.deepEqual(occ.map((o) => o.date), ['2026-06-15', '2026-06-29']);
});

test('series respects its start, its end, and the requested window', () => {
    const p = { weekdays: [0, 1, 2, 3, 4, 5, 6], startTime: '08:00', endTime: '09:00', startDate: '2026-06-10', endDate: '2026-06-12' };
    assert.deepEqual(expandSeries(p, '2026-06-01', '2026-06-30', LA).map((o) => o.date), ['2026-06-10', '2026-06-11', '2026-06-12']);
    assert.deepEqual(expandSeries(p, '2026-06-11', '2026-06-11', LA).map((o) => o.date), ['2026-06-11']);
    assert.deepEqual(expandSeries(p, '2026-07-01', '2026-07-30', LA), []);
});

test('pattern validation', () => {
    assert.deepEqual(validatePattern({ weekdays: [1], startTime: '09:00', endTime: '17:00', startDate: '2026-06-01' }), []);
    assert.equal(validatePattern({ weekdays: [], startTime: '9am', endTime: '17:00', startDate: 'soon', endDate: '2026-01-01' }).length, 3);
    assert.match(validatePattern({ weekdays: [1], startTime: '09:00', endTime: '17:00', startDate: '2026-06-10', endDate: '2026-06-01' })[0], /before/);
});

const shift = (id: string, startIso: string, hours: number, caregiverIds: string[], cancelled = false) => ({
    id, shiftStart: new Date(startIso), shiftEnd: new Date(new Date(startIso).getTime() + hours * 3_600_000), caregiverIds, cancelled,
});

test('weekly hours group by caregiver and Sunday-start week in local time', () => {
    const w = weeklyHours([
        shift('a', '2026-06-01T17:00:00Z', 8, ['5']), // Mon
        shift('b', '2026-06-07T06:00:00Z', 8, ['5']), // Sat 23:00 local → still the week of May 31
        shift('c', '2026-06-07T17:00:00Z', 8, ['5', '7']), // Sun → next week
        shift('d', '2026-06-02T17:00:00Z', 8, ['5'], true), // cancelled
    ], LA);
    assert.deepEqual([...w.get('5')!.entries()], [['2026-05-31', 16], ['2026-06-07', 8]]);
    assert.deepEqual([...w.get('7')!.entries()], [['2026-06-07', 8]]);
});

test('overtime: warns only when the total passes 40', () => {
    const existing = [1, 2, 3, 4].map((d) => shift(`e${d}`, `2026-06-0${d}T17:00:00Z`, 8, ['5'])); // 32h
    assert.deepEqual(overtimeWarnings([shift('n', '2026-06-05T17:00:00Z', 8, ['5'])], existing, 40, LA), []); // exactly 40
    const w = overtimeWarnings([shift('n', '2026-06-05T17:00:00Z', 8.5, ['5'])], existing, 40, LA);
    assert.deepEqual(w, [{ caregiverId: '5', week: '2026-05-31', existingHours: 32, projectedHours: 40.5, limit: 40 }]);
});

test('overtime: editing a shift does not count it twice', () => {
    const existing = [1, 2, 3, 4, 5].map((d) => shift(`e${d}`, `2026-06-0${d}T17:00:00Z`, 8, ['5'])); // 40h
    assert.deepEqual(overtimeWarnings([shift('e5', '2026-06-05T17:00:00Z', 8, ['5'])], existing, 40, LA), []);
    assert.equal(overtimeWarnings([shift('e5', '2026-06-05T17:00:00Z', 9, ['5'])], existing, 40, LA)[0].projectedHours, 41);
});

test('overlap', () => {
    const a = shift('a', '2026-06-01T17:00:00Z', 4, []);
    assert.equal(overlaps(a, shift('b', '2026-06-01T20:00:00Z', 4, [])), true);
    assert.equal(overlaps(a, shift('c', '2026-06-01T21:00:00Z', 4, [])), false); // back to back
});

const start = new Date('2026-06-01T17:00:00Z');
const end = new Date('2026-06-02T01:00:00Z');
const at = (isoStr: string) => new Date(isoStr);

test('status follows the facts', () => {
    const base = { shiftStart: start, shiftEnd: end, caregiverCount: 1 };
    assert.equal(deriveStatus(base, at('2026-06-01T10:00:00Z')), 'scheduled');
    assert.equal(deriveStatus({ ...base, caregiverCount: 0 }, at('2026-06-01T10:00:00Z')), 'unassigned');
    assert.equal(deriveStatus(base, at('2026-06-02T02:00:00Z')), 'missed');
    assert.equal(deriveStatus({ ...base, caregiverCount: 0 }, at('2026-06-02T02:00:00Z')), 'missed');
    assert.equal(deriveStatus({ ...base, clockedInAt: start, hasOpenTimer: true }, at('2026-06-02T02:00:00Z')), 'in_progress');
    assert.equal(deriveStatus({ ...base, clockedInAt: start, clockedOutAt: end }, at('2026-06-03T00:00:00Z')), 'complete');
    assert.equal(deriveStatus({ ...base, clockedInAt: start, clockedOutAt: end, verifiedAt: end }), 'verified');
    assert.equal(deriveStatus({ ...base, cancelledAt: start, verifiedAt: end }), 'cancelled');
});

test('lateness uses a grace period', () => {
    const l = lateness({ shiftStart: start, shiftEnd: end, clockedInAt: at('2026-06-01T17:04:59Z'), clockedOutAt: at('2026-06-02T01:20:00Z') });
    assert.deepEqual(l, { lateIn: false, lateOut: true, minutesLateIn: 4, minutesLateOut: 20 });
    assert.equal(lateness({ shiftStart: start, shiftEnd: end, clockedInAt: at('2026-06-01T17:06:00Z') }).lateIn, true);
    assert.equal(lateness({ shiftStart: start, shiftEnd: end, clockedInAt: at('2026-06-01T16:00:00Z') }).lateIn, false); // early
});

test('"has not clocked in" alert window', () => {
    const base = { shiftStart: start, shiftEnd: end, caregiverCount: 1 };
    assert.equal(isOverdueClockIn(base, at('2026-06-01T17:03:00Z')), false); // within grace
    assert.equal(isOverdueClockIn(base, at('2026-06-01T17:10:00Z')), true);
    assert.equal(isOverdueClockIn({ ...base, clockedInAt: start }, at('2026-06-01T17:10:00Z')), false);
    assert.equal(isOverdueClockIn(base, at('2026-06-02T02:00:00Z')), false); // over → Missed instead
    assert.equal(isOverdueClockIn({ ...base, caregiverCount: 0 }, at('2026-06-01T17:10:00Z')), false);
});

test('months: key, stepping across a year end, first and last day', () => {
    assert.equal(monthOf('2026-12-19'), '2026-12');
    assert.equal(addMonths('2026-12', 1), '2027-01');
    assert.equal(addMonths('2027-01', -1), '2026-12');
    assert.equal(addMonths('2026-03', -14), '2025-01');
    assert.deepEqual(monthRange('2026-12'), { first: '2026-12-01', last: '2026-12-31' });
    assert.deepEqual(monthRange('2028-02'), { first: '2028-02-01', last: '2028-02-29' }); // leap year
    assert.deepEqual(monthRange('2027-02'), { first: '2027-02-01', last: '2027-02-28' });
});

test('month calendar covers whole weeks around the month', () => {
    // December 2026: the 1st is a Tuesday, the 31st a Thursday → 5 weeks.
    const dec = monthGridDays('2026-12');
    assert.equal(dec.length, 35);
    assert.equal(dec[0], '2026-11-29');
    assert.equal(dec[34], '2027-01-02');
    // February 2026 starts on a Sunday and has 28 days → exactly 4 weeks.
    const feb = monthGridDays('2026-02');
    assert.equal(feb.length, 28);
    assert.equal(feb[0], '2026-02-01');
    assert.equal(feb[27], '2026-02-28');
    // August 2026: the 1st is a Saturday → 6 weeks.
    const aug = monthGridDays('2026-08');
    assert.equal(aug.length, 42);
    assert.equal(aug[0], '2026-07-26');
    assert.equal(aug[41], '2026-09-05');
    // Monday weeks.
    assert.equal(monthGridDays('2026-12', 1)[0], '2026-11-30');
    // Every day of the month is in the grid exactly once.
    assert.equal(dec.filter((d) => monthOf(d) === '2026-12').length, 31);
});

test('addresses: short form for tight spaces, full form for the record', () => {
    const a = { address: '4127 N Pearl St', city: 'Tacoma', state: 'WA', zip: '98407' };
    assert.equal(shortAddress(a), '4127 N Pearl St, Tacoma');
    assert.equal(fullAddress(a), '4127 N Pearl St, Tacoma, WA 98407');
    // Everything typed into the one address field.
    const oneField = { address: '4127 N Pearl St, Tacoma, WA 98407' };
    assert.equal(shortAddress(oneField), '4127 N Pearl St, Tacoma');
    assert.equal(fullAddress(oneField), '4127 N Pearl St, Tacoma, WA 98407');
    // City repeated in both places is not doubled.
    assert.equal(fullAddress({ address: '918 S Union Ave, Tacoma', city: 'Tacoma', state: 'WA' }), '918 S Union Ave, Tacoma, WA');
    // A state code inside another word is not mistaken for the state.
    assert.equal(fullAddress({ address: '12 Water St', city: 'Tacoma', state: 'WA' }), '12 Water St, Tacoma, WA');
    // Partial and empty records.
    assert.equal(shortAddress({ city: 'Tacoma', state: 'WA' }), 'Tacoma, WA');
    assert.equal(shortAddress({ address: '  ', city: null }), '');
    assert.equal(fullAddress({}), '');
    assert.equal(shortAddress(undefined), '');
});
