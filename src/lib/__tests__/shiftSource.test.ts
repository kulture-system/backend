import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseShiftSource as parse, showsApp, showsPerfex, startRefusal, SHIFT_SOURCES, SHIFT_SOURCE_OPTIONS } from '../scheduling/shiftSource.ts';

test('a missing or unknown setting means Perfex, so nobody is moved by accident', () => {
    for (const v of [undefined, null, '', 'APP', 'yes', true, 1, {}, []]) assert.equal(parse(v), 'perfex');
});

test('the three settings are read as written', () => {
    for (const v of SHIFT_SOURCES) assert.equal(parse(v), v);
});

test('each setting lists the right shifts', () => {
    assert.deepEqual([showsPerfex('perfex'), showsApp('perfex')], [true, false]);
    assert.deepEqual([showsPerfex('app'), showsApp('app')], [false, true]);
    assert.deepEqual([showsPerfex('both'), showsApp('both')], [true, true]);
});

test('a shift can only be started from a list the caregiver is on', () => {
    // Perfex only: Perfex tasks start, app shifts do not.
    assert.equal(startRefusal('perfex', false), null);
    assert.ok(startRefusal('perfex', true));
    // App only: the other way round.
    assert.equal(startRefusal('app', true), null);
    assert.ok(startRefusal('app', false));
    // Both: either.
    assert.equal(startRefusal('both', true), null);
    assert.equal(startRefusal('both', false), null);
});

test('the dashboard offers exactly the settings the server accepts', () => {
    assert.deepEqual(SHIFT_SOURCE_OPTIONS.map((o) => o.value), [...SHIFT_SOURCES]);
});
