import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approveProblem, lockReason, shiftFromEntries, timesProblem } from '../scheduling/timeEntryRules.ts';

const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 21, h, m));
const now = at(23);

test('running time cannot be approved; closed time can, once', () => {
    assert.match(approveProblem({ startAt: at(9) }) ?? '', /still clocked in/);
    assert.equal(approveProblem({ startAt: at(9), endAt: at(13) }), null);
    assert.match(approveProblem({ startAt: at(9), endAt: at(13), approvedAt: at(14) }) ?? '', /Already approved/);
});

test('invoiced or paid time is locked', () => {
    assert.equal(lockReason({}, null), null);
    assert.match(lockReason({}, 'INV-000001') ?? '', /invoice/);
    assert.match(lockReason({ payrollRunId: 'PR-000001' }) ?? '', /payroll/);
});

test('corrected times must be in order, not in the future, and at most a day', () => {
    assert.equal(timesProblem(at(9), at(13), now), null);
    assert.match(timesProblem(null, at(13), now) ?? '', /clock-in/);
    assert.match(timesProblem(at(9), null, now) ?? '', /clock-out/);
    assert.match(timesProblem(at(13), at(9), now) ?? '', /after clock-in/);
    assert.match(timesProblem(at(9), at(13), at(12)) ?? '', /future/);
    assert.match(timesProblem(new Date(at(9).getTime() - 26 * 3_600_000), at(9), now) ?? '', /longer than 24 hours/);
});

test('a shift reflects its entries: first in, last out, verified when all approved', () => {
    assert.deepEqual(shiftFromEntries([]), { clockedInAt: null, clockedOutAt: null, hasOpen: false, verified: false });
    const a = { startAt: at(9, 2), endAt: at(13), approvedAt: at(15) };
    const b = { startAt: at(9, 10), endAt: at(13, 5), approvedAt: null };
    let s = shiftFromEntries([a, b]);
    assert.equal(s.clockedInAt?.getTime(), at(9, 2).getTime());
    assert.equal(s.clockedOutAt?.getTime(), at(13, 5).getTime());
    assert.equal(s.verified, false);
    s = shiftFromEntries([a, { ...b, approvedAt: at(16) }]);
    assert.equal(s.verified, true);
    // one caregiver still on the clock: the shift is not closed, so not verified
    s = shiftFromEntries([a, { startAt: at(9, 10), endAt: null }]);
    assert.equal(s.hasOpen, true);
    assert.equal(s.clockedOutAt, null);
    assert.equal(s.verified, false);
});
