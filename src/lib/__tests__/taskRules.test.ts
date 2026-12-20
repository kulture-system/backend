import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTaskToInput, isTaskOpen, readTask, taskProblem, taskStatusFromPerfex, type TaskValues } from '../scheduling/taskRules.ts';

const task: TaskValues = {
    taskId: 'TK-000001', title: 'Morning care', clientId: 'CL-000001',
    checklist: ['Meds', 'Breakfast'], instructions: 'Use the side door', billRateCents: 4300, payRateCents: 2200, billable: true, status: 'active',
};

test('attaching writes the task goals, notes and rates over the request', () => {
    const out = applyTaskToInput({ date: '2026-12-21', notes: 'mine', billRateCents: 1, checklist: ['x'] }, task, true);
    assert.deepEqual(out.checklist, ['Meds', 'Breakfast']);
    assert.deepEqual(out.textItems, []);
    assert.equal(out.notes, 'Use the side door');
    assert.equal(out.billRateCents, 4300);
    assert.equal(out.payRateCents, 2200);
    assert.equal(out.billable, true);
    assert.equal(out.date, '2026-12-21');
});

test('attaching brings which items are answered in writing, and a request cannot set them', () => {
    const withText: TaskValues = { ...task, checklist: ['Meds', 'Blood pressure'], textItems: ['Blood pressure'] };
    assert.deepEqual(applyTaskToInput({ textItems: ['Meds'] }, withText, true).textItems, ['Blood pressure']);
    assert.equal('textItems' in applyTaskToInput({ textItems: ['Meds'] }, withText, false), false);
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

test('only an active task can be attached, but any task stays valid on shifts that already use it', () => {
    assert.match(taskProblem({ ...task, status: 'complete' }, 'CL-000001', true) ?? '', /is complete\. Set it to Active/);
    assert.equal(taskProblem({ ...task, status: 'complete' }, 'CL-000001', false), null);
    assert.equal(taskProblem({ ...task, status: 'active' }, 'CL-000001', true), null);
    for (const status of ['not_started', 'on_hold', 'complete', undefined]) {
        assert.notEqual(taskProblem({ ...task, status }, 'CL-000001', true), null);
        assert.equal(taskProblem({ ...task, status }, 'CL-000001', false), null);
    }
    assert.equal(isTaskOpen(undefined), false);
    assert.deepEqual(['1', '2', '3', '4', '5', ''].map(taskStatusFromPerfex), ['not_started', 'on_hold', 'on_hold', 'active', 'complete', 'not_started']);
});

test('a task saved before instructions and status existed is read from notes and active', () => {
    assert.deepEqual(readTask({ taskId: 'TK-1', notes: 'Side door', active: false }), { taskId: 'TK-1', notes: 'Side door', active: false, instructions: 'Side door', status: 'complete' });
    assert.equal(readTask({ notes: 'old', instructions: 'new', active: true }).instructions, 'new');
    assert.equal(readTask({ active: true }).status, 'active');
    assert.equal(readTask({ status: 'in_progress' }).status, 'active');
    assert.equal(readTask({}).status, 'not_started');
    assert.equal(readTask({ status: 'on_hold', active: false }).status, 'on_hold');
});
