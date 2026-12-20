import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPayroll, csvCell, payrollDetailCsv, payrollSummaryCsv, type PayEntry } from '../billing/payroll.ts';

let n = 0;
const entry = (staffId: string, date: string, hours: number, extra: Partial<PayEntry> = {}): PayEntry => {
    const [y, m, d] = date.split('-').map(Number);
    const day = new Date(Date.UTC(y, m - 1, d));
    const sunday = new Date(day.getTime() - day.getUTCDay() * 86_400_000).toISOString().slice(0, 10);
    return {
        timeEntryId: `TE-${++n}`, staffId, staffName: staffId === '7' ? 'Ann Lee' : 'Bo Diaz', shiftId: `SH-${n}`, clientName: 'Client HC-003',
        date, week: sunday, startMs: day.getTime() + 9 * 3_600_000, hours, rateCents: 2000, ...extra,
    };
};

test('under 40 hours in a week is all regular', () => {
    const d = buildPayroll([entry('7', '2026-12-14', 8), entry('7', '2026-12-15', 8)]);
    assert.deepEqual(d.rows.map((r) => [r.staffName, r.regularHours, r.overtimeHours, r.grossCents, r.rateCents]), [['Ann Lee', 16, 0, 32000, 2000]]);
});

test('hours past 40 in a Sunday–Saturday week are overtime at time and a half', () => {
    // Mon–Fri 9 h each = 45 h → 40 regular + 5 overtime
    const days = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'].map((d) => entry('7', d, 9));
    const d = buildPayroll(days);
    assert.equal(d.rows[0].regularHours, 40);
    assert.equal(d.rows[0].overtimeHours, 5);
    assert.equal(d.rows[0].grossCents, 40 * 2000 + 5 * 3000);
    // the entry that crosses 40 is split: 4 regular + 5 overtime on Friday
    const fri = d.items.find((i) => i.date === '2026-12-18')!;
    assert.deepEqual([fri.regularHours, fri.overtimeHours], [4, 5]);
});

test('the overtime rate follows the setting', () => {
    const d = buildPayroll([entry('7', '2026-12-14', 42)], [], 2);
    assert.equal(d.rows[0].grossCents, 40 * 2000 + 2 * 4000);
});

test('overtime is per week, not per pay period', () => {
    // 30 h in each of two weeks = 60 h in the period, no overtime
    const d = buildPayroll([entry('7', '2026-12-08', 30), entry('7', '2026-12-15', 30)]);
    assert.deepEqual([d.rows[0].regularHours, d.rows[0].overtimeHours], [60, 0]);
});

test('hours already paid earlier in the same week count toward the 40', () => {
    // Period starts Wednesday; Mon–Tue (already paid) were 30 h. Wed 12 h → 10 regular + 2 overtime.
    const earlier = [entry('7', '2026-12-14', 15), entry('7', '2026-12-15', 15)];
    const d = buildPayroll([entry('7', '2026-12-16', 12)], earlier);
    assert.deepEqual([d.rows[0].regularHours, d.rows[0].overtimeHours, d.rows[0].entries], [10, 2, 1]);
    assert.equal(d.items.length, 1);
});

test('an entry paid late still lands on overtime when its week is already at 40', () => {
    // Tue–Fri (40 h) were paid; Monday's 6 h was approved afterwards.
    const paid = ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'].map((d) => entry('7', d, 10));
    const d = buildPayroll([entry('7', '2026-12-14', 6)], paid);
    assert.deepEqual([d.rows[0].regularHours, d.rows[0].overtimeHours], [0, 6]);
});

test('each caregiver is counted separately; totals add up', () => {
    const d = buildPayroll([entry('7', '2026-12-14', 42), entry('9', '2026-12-14', 10, { rateCents: 2500 })]);
    assert.deepEqual(d.rows.map((r) => [r.staffName, r.totalHours, r.overtimeHours]), [['Ann Lee', 42, 2], ['Bo Diaz', 10, 0]]);
    assert.deepEqual(d.totals, { regularHours: 50, overtimeHours: 2, totalHours: 52, grossCents: 40 * 2000 + 2 * 3000 + 10 * 2500, unratedHours: 0 });
});

test('a missing pay rate is flagged, not guessed; mixed rates show no single rate', () => {
    const d = buildPayroll([entry('7', '2026-12-14', 4, { rateCents: null }), entry('7', '2026-12-15', 4), entry('9', '2026-12-14', 4), entry('9', '2026-12-15', 4, { rateCents: 2600 })]);
    const ann = d.rows[0];
    assert.deepEqual([ann.unratedHours, ann.grossCents, ann.rateCents], [4, 8000, null]);
    assert.deepEqual([d.rows[1].rateCents, d.rows[1].grossCents], [null, 8000 + 10400]);
});

test('CSV cells are quoted when needed and formulas are defused', () => {
    assert.equal(csvCell('Lee, Ann'), '"Lee, Ann"');
    assert.equal(csvCell('5" tall'), '"5"" tall"');
    assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
    assert.equal(csvCell(-5), '-5'); // numbers are left alone
    assert.equal(csvCell(null), '');
});

test('summary and detail exports', () => {
    const d = buildPayroll([entry('7', '2026-12-14', 42, { timeEntryId: 'TE-A', shiftId: 'SH-A' })]);
    assert.equal(payrollSummaryCsv(d.rows, '2026-12-13', '2026-12-19'),
        'Staff ID,Caregiver,Period start,Period end,Regular hours,Overtime hours,Total hours,Hourly rate,Gross pay,Hours without a pay rate\r\n'
        + '7,Ann Lee,2026-12-13,2026-12-19,40.00,2.00,42.00,20.00,860.00,\r\n');
    assert.equal(payrollDetailCsv(d.items, d.rows).split('\r\n')[1], '7,Ann Lee,2026-12-14,Client HC-003,SH-A,TE-A,40.00,2.00,20.00,860.00');
});
