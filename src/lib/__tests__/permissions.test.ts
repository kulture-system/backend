import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FULL_ACCESS, RESOURCES, can, canAny, cleanPermissions, isBuiltInRole, refusal, roleKeyFrom } from '../permissions.ts';

test('can: only what the role lists', () => {
    const p = { schedule: ['view', 'create'] };
    assert.equal(can(p, 'schedule', 'view'), true);
    assert.equal(can(p, 'schedule', 'edit'), false);
    assert.equal(can(p, 'invoices', 'view'), false);
    assert.equal(can(null, 'schedule', 'view'), false);
    assert.equal(canAny(p, [['invoices', 'view'], ['schedule', 'view']]), true);
    assert.equal(canAny(p, [['invoices', 'view'], ['payroll', 'view']]), false);
});

test('full access covers every action of every resource, and has no delete', () => {
    for (const r of RESOURCES) for (const a of r.actions) assert.equal(can(FULL_ACCESS, r.key, a.key), true);
    assert.equal(RESOURCES.some((r) => r.actions.some((a) => (a.key as string) === 'delete')), false);
});

test('cleanPermissions drops unknown resources and actions', () => {
    assert.deepEqual(cleanPermissions({ schedule: ['view', 'delete', 'edit'], nonsense: ['view'], invoices: 'view', tasks: [] }), { schedule: ['view', 'edit'] });
    assert.deepEqual(cleanPermissions(null), {});
    assert.deepEqual(cleanPermissions(['schedule']), {});
});

test('cleanPermissions adds view to anything that needs it', () => {
    assert.deepEqual(cleanPermissions({ invoices: ['void'], perfex: ['import'] }), { invoices: ['view', 'void'], perfex: ['import'] });
});

test('role keys and built-in roles', () => {
    assert.equal(roleKeyFrom('  Billing Clerk!  '), 'billing-clerk');
    assert.equal(roleKeyFrom('***'), '');
    assert.equal(isBuiltInRole('admin'), true);
    assert.equal(isBuiltInRole('superadmin'), true);
    assert.equal(isBuiltInRole('scheduler'), false);
});

test('a refusal names the role and what was missing', () => {
    assert.equal(refusal('Scheduler', 'invoices', 'void'), 'Your role (Scheduler) does not allow: Invoices — Void.');
});
