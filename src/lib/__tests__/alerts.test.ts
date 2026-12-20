import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertText, shiftAlert, span } from '../scheduling/alerts.ts';

const at = (hhmm: string, day = 15) => new Date(`2026-12-${day}T${hhmm}:00Z`);
const shift = (extra = {}) => ({ shiftStart: at('09:00'), shiftEnd: at('13:00'), caregiverCount: 1, ...extra });

test('on time, or within the grace period: no alert', () => {
    assert.equal(shiftAlert(shift(), at('08:30')), null);
    assert.equal(shiftAlert(shift(), at('09:05')), null);
});

test('not clocked in once the grace period has passed, until the shift ends', () => {
    assert.deepEqual(shiftAlert(shift(), at('09:06')), { kind: 'not_clocked_in', minutes: 6 });
    assert.deepEqual(shiftAlert(shift(), at('13:00')), { kind: 'not_clocked_in', minutes: 240 });
});

test('missed after the end, for a day', () => {
    assert.deepEqual(shiftAlert(shift(), at('13:01')), { kind: 'missed', minutes: 1 });
    assert.deepEqual(shiftAlert(shift(), at('13:00', 16)), { kind: 'missed', minutes: 1440 });
    assert.equal(shiftAlert(shift(), at('13:01', 16)), null);
});

test('clocked in or finished: nothing to chase', () => {
    assert.equal(shiftAlert(shift({ clockedInAt: at('09:20'), hasOpenTimer: true }), at('10:00')), null);
    assert.equal(shiftAlert(shift({ clockedInAt: at('09:00'), clockedOutAt: at('13:00') }), at('15:00')), null);
    assert.equal(shiftAlert(shift({ cancelledAt: at('08:00') }), at('10:00')), null);
});

test('a timer still running well past the end', () => {
    const running = shift({ clockedInAt: at('09:00'), hasOpenTimer: true });
    assert.equal(shiftAlert(running, at('13:30')), null);
    assert.deepEqual(shiftAlert(running, at('13:31')), { kind: 'not_clocked_out', minutes: 31 });
    assert.deepEqual(shiftAlert(running, at('13:00', 18)), { kind: 'not_clocked_out', minutes: 3 * 1440 }); // never drops off
});

test('unassigned: from a day ahead until it ends, then missed', () => {
    const open = shift({ caregiverCount: 0 });
    assert.equal(shiftAlert(open, at('08:59', 14)), null);
    assert.deepEqual(shiftAlert(open, at('09:00', 14)), { kind: 'unassigned', minutes: 1440 });
    assert.deepEqual(shiftAlert(open, at('10:00')), { kind: 'unassigned', minutes: -60 });
    assert.deepEqual(shiftAlert(open, at('14:00')), { kind: 'missed', minutes: 60 });
});

test('wording', () => {
    assert.equal(span(12), '12 min');
    assert.equal(span(125), '2 h 5 min');
    assert.equal(span(120), '2 h');
    assert.equal(span(1620), '1 d 3 h');
    assert.equal(alertText({ kind: 'not_clocked_in', minutes: 12 }), 'Should have started 12 min ago; nobody has clocked in.');
    assert.equal(alertText({ kind: 'unassigned', minutes: -10 }), 'Started 10 min ago with no caregiver.');
    assert.equal(alertText({ kind: 'unassigned', minutes: 180 }), 'Starts in 3 h with no caregiver.');
});
