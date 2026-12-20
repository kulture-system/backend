import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTaskToInput, taskProblem, type TaskValues } from '../scheduling/taskRules.ts';

const task: TaskValues = {
    taskId: 'TK-000001', title: 'Morning care', clientId: 'CL-000001',
    checklist: ['Meds', 'Breakfast'], notes: 'Use the side door', billRateCents: 4300, payRateCents: 2200, billable: true, active: true,
};

test('attaching writes the task goals, notes and rates over the request', () => {
    const out = applyTaskToInput({ date: '2026-12-21', notes: 'mine', billRateCents: 1, checklist: ['x'] }, task, true);
    assert.deepEqual(out.checklist, ['Meds', 'Breakfast']);
    assert.equal(out.notes, 'Use the side door');
    assert.equal(out.billRateCents, 4300);
    assert.equal(out.payRateCents, 2200);
    assert.equal(out.billable, true);
    assert.equal(out.date, '2026-12-21');
});

test('attaching labels the shift with the task title unless one was typed', () => {
    assert.equal(applyTaskToInput({}, task, true).title, 'Morning care');
    assert.equal(applyTaskToInput({ title: '  ' }, task, true).title, 'Morning care');
    assert.equal(applyTaskToInput({ title: 'Cover for Ann' }, task, true).title, 'Cover for Ann');
    // attaching an existing shift keeps the title it already has
    assert.equal(applyTaskToInput({}, task, true, 'Solo visit').title, undefined);
    assert.equal(applyTaskToInput({ title: '' }, task, true, 'Solo visit').title, 'Morning care');
});

test('an already attached shift ignores task-owned fields in the request', () => {
    const out = applyTaskToInput({ notes: 'fork', payRateCents: 9, checklist: [], billable: false, caregiverIds: ['4'] }, task, false);
    assert.deepEqual(out, { caregiverIds: ['4'] });
});

test('a task with no rates leaves the client and caregiver defaults in force', () => {
    const out = applyTaskToInput({ billRateCents: 5000 }, { ...task, billRateCents: null, payRateCents: undefined }, true);
    assert.equal(out.billRateCents, null);
    assert.equal(out.payRateCents, null);
});

test('a task for one client cannot be used for another; a general task can', () => {
    assert.match(taskProblem(task, 'CL-000002', true) ?? '', /different client/);
    assert.equal(taskProblem(task, 'CL-000001', true), null);
    assert.equal(taskProblem({ ...task, clientId: null }, 'CL-000002', true), null);
    // a contract's task serves every client of that contract, and no other
    const forContract = { ...task, clientId: null, contractId: 'CN-000001' };
    assert.equal(taskProblem(forContract, 'CL-000002', true, 'CN-000001'), null);
    assert.match(taskProblem(forContract, 'CL-000009', true, 'CN-000002') ?? '', /different contract/);
});

test('an inactive task cannot be attached, but stays valid on shifts that already use it', () => {
    assert.match(taskProblem({ ...task, active: false }, 'CL-000001', true) ?? '', /inactive/);
    assert.equal(taskProblem({ ...task, active: false }, 'CL-000001', false), null);
});
