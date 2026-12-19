import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDataOwner as parse, validateDataOwner as validate, isAppOwned as appOwned } from '../dataOwnerRules.ts';

test('missing or unreadable value means Perfex owns everything', () => {
    const all = { shifts: 'perfex', clients: 'perfex', staff: 'perfex' };
    assert.deepEqual(parse(undefined), all);
    assert.deepEqual(parse('not json'), all);
    assert.deepEqual(parse('{"shifts":"nonsense"}'), all);
});

test('partial value keeps the rest on Perfex', () => {
    assert.deepEqual(parse('{"shifts":"app"}'), { shifts: 'app', clients: 'perfex', staff: 'perfex' });
});

test('validation requires every group and rejects extras', () => {
    assert.deepEqual(validate('{"shifts":"app","clients":"perfex","staff":"perfex"}'),
        { shifts: 'app', clients: 'perfex', staff: 'perfex' });
    assert.equal(validate('{"shifts":"app"}'), null);
    assert.equal(validate('{"shifts":"app","clients":"perfex","staff":"perfex","x":"app"}'), null);
    assert.equal(validate('{"shifts":"yes","clients":"perfex","staff":"perfex"}'), null);
    assert.equal(validate('[]'), null);
    assert.equal(validate('oops'), null);
});

test('endpoints map to their group', () => {
    const owner = { shifts: 'app', clients: 'perfex', staff: 'perfex' } as const;
    assert.equal(appOwned(owner, 'tasks'), true);
    assert.equal(appOwned(owner, 'timesheets'), true);
    assert.equal(appOwned(owner, 'projects'), false);
    assert.equal(appOwned(owner, 'customers'), false);
    assert.equal(appOwned(owner, 'staffs'), false);
    assert.equal(appOwned(owner, 'unknown'), false);
});
