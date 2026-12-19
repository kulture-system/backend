import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffRecord, resolveChoices, summarize, normalizeKey } from '../perfexImport/reconcile.ts';

const byField = (d: ReturnType<typeof diffRecord>) => Object.fromEntries(d.map((x) => [x.field, x]));

test('identical records have nothing to reconcile', () => {
    const d = diffRecord({ company: 'Acme', city: 'Kent' }, { company: 'Acme', city: 'Kent', notes: 'app-only' }, null);
    assert.deepEqual(summarize(d), { different: 0, conflicts: 0, updates: 0, localEdits: 0 });
});

test('type differences that mean the same value are not differences', () => {
    const d = diffRecord({ active: '1', zip: '98032' }, { active: 1, zip: 98032 }, null);
    assert.equal(summarize(d).different, 0);
});

test('with a snapshot: only Perfex changed → suggested Perfex, no conflict', () => {
    const d = byField(diffRecord({ phone: '222' }, { phone: '111' }, { phone: '111' }));
    assert.equal(d.phone.state, 'perfex_changed');
    assert.equal(d.phone.suggested, 'perfex');
});

test('with a snapshot: only the app changed → suggested app value', () => {
    const d = byField(diffRecord({ phone: '111' }, { phone: '333' }, { phone: '111' }));
    assert.equal(d.phone.state, 'local_changed');
    assert.equal(d.phone.suggested, 'local');
});

test('with a snapshot: both changed differently → conflict with no suggestion', () => {
    const d = byField(diffRecord({ phone: '222' }, { phone: '333' }, { phone: '111' }));
    assert.equal(d.phone.state, 'conflict');
    assert.equal(d.phone.suggested, null);
});

test('with a snapshot: both changed to the same value → not a difference', () => {
    const d = byField(diffRecord({ phone: '222' }, { phone: '222' }, { phone: '111' }));
    assert.equal(d.phone.state, 'same');
});

test('without a snapshot every difference is a conflict the user must decide', () => {
    const d = diffRecord({ phone: '222', city: 'Kent' }, { phone: '111', city: 'Kent' }, null);
    assert.deepEqual(summarize(d), { different: 1, conflicts: 1, updates: 0, localEdits: 0 });
});

test('a field missing from the snapshot is treated as having no snapshot', () => {
    const d = byField(diffRecord({ fax: '9' }, { fax: '8' }, { phone: '111' }));
    assert.equal(d.fax.state, 'conflict');
});

test('ignored fields are never compared', () => {
    const d = diffRecord({ last_login: 'now', email: 'a@x.com' }, { last_login: 'then', email: 'a@x.com' }, null, ['last_login']);
    assert.deepEqual(d.map((x) => x.field), ['email']);
});

test('app-only fields are never listed or overwritten', () => {
    const d = diffRecord({ email: 'a@x.com' }, { email: 'a@x.com', passwordHash: 'secret' }, null);
    assert.deepEqual(d.map((x) => x.field), ['email']);
});

test('resolve: unanswered conflict blocks the apply', () => {
    const d = diffRecord({ phone: '222', city: 'Kent' }, { phone: '333', city: 'Renton' }, { phone: '111', city: 'Renton' });
    const r = resolveChoices(d, {});
    assert.deepEqual(r.unresolved, ['phone']);
    assert.deepEqual(r.set, { city: 'Kent' }); // suggestion applied for the non-conflict
});

test('resolve: explicit answers win over suggestions', () => {
    const d = diffRecord({ phone: '222', city: 'Kent' }, { phone: '333', city: 'Renton' }, { phone: '111', city: 'Renton' });
    const r = resolveChoices(d, { phone: 'perfex', city: 'local' });
    assert.deepEqual(r.unresolved, []);
    assert.deepEqual(r.set, { phone: '222' });
    assert.deepEqual(r.decisions, { phone: 'perfex', city: 'local' });
});

test('resolve: keeping the app value writes nothing', () => {
    const d = diffRecord({ phone: '222' }, { phone: '333' }, null);
    const r = resolveChoices(d, { phone: 'local' });
    assert.deepEqual(r.set, {});
    assert.deepEqual(r.unresolved, []);
});

test('resolve: a nonsense answer does not count as a choice', () => {
    const d = diffRecord({ phone: '222' }, { phone: '333' }, null);
    assert.deepEqual(resolveChoices(d, { phone: 'whatever' }).unresolved, ['phone']);
});

test('nested values compare by content, not key order', () => {
    const d = diffRecord({ cf: [{ a: 1, b: 2 }] }, { cf: [{ b: 2, a: 1 }] }, null);
    assert.equal(summarize(d).different, 0);
});

test('normalizeKey', () => {
    assert.equal(normalizeKey('  Acme   Home  CARE '), 'acme home care');
    assert.equal(normalizeKey(null), '');
});

test('without a snapshot: a blank in the app is filled from Perfex by default, not a conflict', () => {
    const d = byField(diffRecord({ state: 'WA', fax: '5' }, { state: null, fax: '' }, null));
    assert.equal(d.state.state, 'perfex_changed');
    assert.equal(d.state.suggested, 'perfex');
    assert.equal(d.fax.suggested, 'perfex');
});

test('without a snapshot: a blank in Perfex does not wipe an app value by default', () => {
    const d = byField(diffRecord({ notes: '' }, { notes: 'call first' }, null));
    assert.equal(d.notes.state, 'local_changed');
    assert.deepEqual(resolveChoices([d.notes], {}).set, {});
});
