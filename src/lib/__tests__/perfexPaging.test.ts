import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectAllPages, rowsFromBody, type PageResult, type PerfexRow } from '../perfexPaging.ts';

const rows = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ id: String(from + i) }));
const ok = (r: PerfexRow[]): PageResult => ({ ok: true, rows: r });

test('API that ignores start and length (the real CRM): one full list, then stop', async () => {
    const all = rows(769);
    let calls = 0;
    const res = await collectAllPages(async () => { calls++; return ok(all); }, 'id');
    assert.equal(res.rows.length, 769);
    assert.equal(res.fetchError, false);
    assert.equal(calls, 1);
});

test('API that ignores paging with exactly one page worth of rows does not loop', async () => {
    const all = rows(50);
    let calls = 0;
    const res = await collectAllPages(async () => { calls++; return ok(all); }, 'id');
    assert.equal(res.rows.length, 50);
    assert.equal(calls, 2); // second call adds nothing new → stop
    assert.equal(res.fetchError, false);
});

test('API that honours paging is read to the end', async () => {
    const all = rows(120);
    const starts: number[] = [];
    const res = await collectAllPages(async (start, length) => {
        starts.push(start);
        return ok(all.slice(start, start + length));
    }, 'id');
    assert.equal(res.rows.length, 120);
    assert.deepEqual(starts, [0, 50, 100]);
});

test('honoured paging with a total that is a multiple of the page size', async () => {
    const all = rows(100);
    const res = await collectAllPages(async (s, l) => ok(all.slice(s, s + l)), 'id');
    assert.equal(res.rows.length, 100);
    assert.equal(res.pagesFetched, 3); // third page is empty
});

test('a failed page marks the result incomplete and keeps earlier rows', async () => {
    const all = rows(120);
    const res = await collectAllPages(async (s, l) =>
        s === 50 ? { ok: false, status: 404, statusText: 'Not Found', rows: [] } : ok(all.slice(s, s + l)), 'id');
    assert.equal(res.fetchError, true);
    assert.equal(res.rows.length, 50);
    assert.match(res.errorMessage!, /404/);
});

test('a thrown network error is reported, not raised', async () => {
    const res = await collectAllPages(async () => { throw new Error('fetch failed'); }, 'id');
    assert.equal(res.fetchError, true);
    assert.equal(res.errorMessage, 'fetch failed');
});

test('empty list', async () => {
    const res = await collectAllPages(async () => ok([]), 'id');
    assert.deepEqual(res.rows, []);
    assert.equal(res.fetchError, false);
});

test('an endless stream of new rows hits the page cap and is flagged', async () => {
    let n = 0;
    const res = await collectAllPages(async (_s, l) => { const r = rows(l, n + 1); n += l; return ok(r); }, 'id', 50, 5);
    assert.equal(res.fetchError, true);
    assert.equal(res.pagesFetched, 5);
});

test('rowsFromBody accepts a bare array or { data }', () => {
    assert.deepEqual(rowsFromBody([1]), [1]);
    assert.deepEqual(rowsFromBody({ data: [2] }), [2]);
    assert.deepEqual(rowsFromBody({ status: false, message: null }), []);
});
