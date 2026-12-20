import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ANSWER_MAX, cleanAnswer, recordVisit, textItemsFor, withKinds, wordings } from '../scheduling/checklist.ts';

test('wordings are trimmed and blanks dropped, in order', () => {
    assert.deepEqual(wordings([' Meds ', '', 'Walk', '   ', 7]), ['Meds', 'Walk', '7']);
    assert.deepEqual(wordings('Meds'), []);
    assert.deepEqual(wordings(undefined), []);
});

test('only wordings still on the checklist count as text items', () => {
    assert.deepEqual(textItemsFor(['Meds', 'Blood pressure', 'Walk'], ['Blood pressure', 'Removed item', ' Walk ', 'Walk']), ['Blood pressure', 'Walk']);
    assert.deepEqual(textItemsFor(['Meds'], undefined), []);
});

test('a plain wording is a tick box unless it is named as a text item', () => {
    assert.deepEqual(withKinds(['Meds', 'Blood pressure', ' '], ['Blood pressure']), [
        { description: 'Meds', kind: 'check' },
        { description: 'Blood pressure', kind: 'text' },
    ]);
    // tasks saved before text items existed: every item is a tick box
    assert.deepEqual(withKinds(['Meds', 'Walk']), [{ description: 'Meds', kind: 'check' }, { description: 'Walk', kind: 'check' }]);
    assert.deepEqual(withKinds(undefined), []);
});

test('an item that says its own kind keeps it, whatever the names say', () => {
    assert.deepEqual(withKinds([
        { description: 'Pulse', kind: 'text' },
        { description: 'Meds', kind: 'check' },
        { description: 'Walk', kind: 'nonsense' },
        { id: 'c9', description: 'Weight', done: true },
    ], ['Meds', 'Weight']), [
        { description: 'Pulse', kind: 'text' },
        { description: 'Meds', kind: 'check' },
        { description: 'Walk', kind: 'check' },
        { description: 'Weight', kind: 'text' },
    ]);
});

test('an answer is trimmed and capped', () => {
    assert.equal(cleanAnswer('  120/80 \n'), '120/80');
    assert.equal(cleanAnswer(12080), '');
    assert.equal(cleanAnswer('x'.repeat(ANSWER_MAX + 50)).length, ANSWER_MAX);
});

test('a visit ticks boxes and records answers; the shift decides which is which', () => {
    const checklist = [
        { id: 'c1', description: 'Meds', kind: 'check', done: false, answer: '' },
        { id: 'c2', description: 'Blood pressure', kind: 'text', done: false, answer: '' },
        { id: 'c3', description: 'Walk', done: false },
        { id: 'c4', description: 'Weight', kind: 'text', done: false, answer: '' },
    ];
    const report = recordVisit(checklist, [
        { id: 'c1', finished: '1' },
        // the phone claims a tick box is a text item and a text item is ticked: neither is believed
        { id: 'c3', type: 'text', answer: 'made up', finished: '0' },
        { id: 'c2', answer: ' 120/80 ' },
        { id: 'c4', finished: '1', answer: '   ' },
        null,
    ]);
    assert.deepEqual(report, [
        { id: 'c1', description: 'Meds', type: 'checkbox', finished: '1' },
        { id: 'c2', description: 'Blood pressure', type: 'text', finished: '1', answer: '120/80' },
        { id: 'c3', description: 'Walk', type: 'checkbox', finished: '0' },
        { id: 'c4', description: 'Weight', type: 'text', finished: '0', answer: '' },
    ]);
    assert.deepEqual(checklist.map((c) => [c.id, c.done, c.answer ?? '']), [['c1', true, ''], ['c2', true, '120/80'], ['c3', false, ''], ['c4', false, '']]);
});

test('a later visit cannot untick an item or erase an answer', () => {
    const checklist = [
        { id: 'c1', description: 'Meds', kind: 'check', done: true, answer: '' },
        { id: 'c2', description: 'Blood pressure', kind: 'text', done: true, answer: '120/80' },
    ];
    const report = recordVisit(checklist, [{ id: 'c1', finished: '0' }, { id: 'c2', answer: '' }]);
    // the second visit's own account says what that caregiver did...
    assert.deepEqual(report.map((r) => r.finished), ['0', '0']);
    // ...and the shift keeps what the first one recorded
    assert.deepEqual(checklist.map((c) => [c.done, c.answer]), [[true, ''], [true, '120/80']]);
    assert.deepEqual(recordVisit(checklist, 'not a list').map((r) => r.finished), ['0', '0']);
});
