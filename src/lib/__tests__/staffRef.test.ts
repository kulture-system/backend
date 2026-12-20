import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staffRef, resolveStaffRef } from '../staffRef.ts';

const SECRET = 'test-secret-one';

test('a reference opens back to the staff ID it was made from', () => {
    for (const id of ['1', '7', '42', '100045', 'ST-000123']) {
        assert.equal(resolveStaffRef(staffRef(id, SECRET), SECRET), id);
    }
    assert.equal(resolveStaffRef(staffRef(12, SECRET), SECRET), '12');
});

test('the same person always gets the same reference, and neighbours look unrelated', () => {
    assert.equal(staffRef('7', SECRET), staffRef('7', SECRET));
    const seven = staffRef('7', SECRET);
    const eight = staffRef('8', SECRET);
    assert.notEqual(seven, eight);
    // Nothing of the ID shows, and the next ID is not a small change away.
    assert.match(seven, /^[A-Za-z0-9_-]{38,}$/);
    const same = [...seven].filter((ch, i) => ch === eight[i]).length;
    assert.ok(same < seven.length / 2, `references for 7 and 8 share ${same} of ${seven.length} characters`);
});

test('bare IDs, guesses and altered references open nothing', () => {
    for (const guess of ['1', '7', '999999', '', 'abc', '../1', 'A'.repeat(40), 'A'.repeat(200), null, undefined, 7, {}]) {
        assert.equal(resolveStaffRef(guess, SECRET), null);
    }
    const ref = staffRef('7', SECRET);
    for (let i = 0; i < ref.length; i++) {
        const swapped = ref.slice(0, i) + (ref[i] === 'A' ? 'B' : 'A') + ref.slice(i + 1);
        assert.equal(resolveStaffRef(swapped, SECRET), null, `altered at ${i}`);
    }
    assert.equal(resolveStaffRef(ref.slice(0, -1), SECRET), null);
    assert.equal(resolveStaffRef(`${ref}A`, SECRET), null);
});

test('a reference made with another secret opens nothing', () => {
    assert.equal(resolveStaffRef(staffRef('7', 'another-secret'), SECRET), null);
});
