import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildInvoice, formatCents, invoiceNote, invoiceSearchFilter, invoiceStatus, invoiceStatusFilter, isOverdue, paymentProblem, shiftExclusion,
    INVOICE_LIST_STATUSES,
    type BillableEntry, type BillableShift, type InvoiceOptions,
} from '../billing/invoice.ts';

const entry = (id: string, staff: string, hours: number, extra: Partial<BillableEntry> = {}): BillableEntry => ({
    timeEntryId: id, staffId: staff, staffName: `Staff ${staff}`, hours, timeLabel: '9:00 AM – 1:00 PM', approved: true, running: false, ...extra,
});
const shift = (id: string, date: string, entries: BillableEntry[], extra: Partial<BillableShift> = {}): BillableShift => ({
    shiftId: id, date, title: 'Morning care', taskId: 'TK-000001', taskTitle: 'Morning care', scheduledHours: 4,
    billable: true, invoiceId: null, rateCents: 4500, entries, ...extra,
});
const opts = (o: Partial<InvoiceOptions> = {}): InvoiceOptions => ({ basis: 'clocked', grouping: 'single', includeNotes: false, clientName: 'Client HC-003', periodLabel: 'Dec 13 – Dec 19, 2026', ...o });

const week = [
    shift('SH-1', '2026-12-14', [entry('TE-1', '7', 3.92, { note: 'All well' })]),
    shift('SH-2', '2026-12-15', [entry('TE-2', '7', 4.03), entry('TE-3', '9', 4)]),
    shift('SH-3', '2026-12-16', [entry('TE-4', '9', 2)], { title: 'Evening check', taskId: null, taskTitle: null, scheduledHours: 2, rateCents: 5000 }),
];

test('a shift is billed only when all its time is approved and it has a rate', () => {
    assert.equal(shiftExclusion(week[0]), null);
    assert.match(shiftExclusion(shift('S', '2026-12-14', [])) ?? '', /No time recorded/);
    assert.match(shiftExclusion(shift('S', '2026-12-14', [entry('E', '7', 1, { approved: false })])) ?? '', /not approved/);
    assert.match(shiftExclusion(shift('S', '2026-12-14', [entry('E', '7', 1), entry('F', '9', 0, { running: true, approved: false })])) ?? '', /on the clock/);
    assert.match(shiftExclusion(shift('S', '2026-12-14', [entry('E', '7', 1)], { rateCents: null })) ?? '', /No bill rate/);
    assert.match(shiftExclusion(shift('S', '2026-12-14', [entry('E', '7', 1)], { billable: false })) ?? '', /not billable/);
    assert.match(shiftExclusion(shift('S', '2026-12-14', [entry('E', '7', 1)], { invoiceId: 'INV-000001' })) ?? '', /INV-000001/);
});

test('the total is the same however the lines are grouped', () => {
    const totals = (['single', 'task', 'shift', 'entry'] as const).map((grouping) => {
        const d = buildInvoice(week, opts({ grouping }));
        assert.equal(d.lines.reduce((n, l) => n + l.amountCents, 0), d.subtotalCents);
        return d.subtotalCents;
    });
    // 3.92×45 + 4.03×45 + 4×45 + 2×50 = 176.40 + 181.35 + 180.00 + 100.00
    assert.deepEqual(totals, [63775, 63775, 63775, 63775]);
});

test('single line: one line per rate, with hours × rate visible', () => {
    const d = buildInvoice(week, opts());
    assert.deepEqual(d.lines.map((l) => [l.description, l.hours, l.rateCents, l.amountCents]), [
        ['Care services — Client HC-003', 11.95, 4500, 53775],
        ['Care services — Client HC-003', 2, 5000, 10000],
    ]);
    assert.equal(d.totalHours, 13.95);
    assert.deepEqual(d.shiftIds, ['SH-1', 'SH-2', 'SH-3']);
});

test('task per line: shifts of one task are summed; a standalone shift stands alone', () => {
    const d = buildInvoice(week, opts({ grouping: 'task' }));
    assert.deepEqual(d.lines.map((l) => [l.description, l.hours, l.detail]), [
        ['Morning care', 11.95, '2 visits · Dec 13 – Dec 19, 2026'],
        ['Evening check', 2, '1 visit · Dec 13 – Dec 19, 2026'],
    ]);
});

test('per shift: caregivers listed; per timesheet: one line each, note only when asked', () => {
    const byShift = buildInvoice(week, opts({ grouping: 'shift' }));
    assert.equal(byShift.lines.length, 3);
    assert.equal(byShift.lines[1].detail, 'Staff 7, Staff 9');
    assert.equal(byShift.lines[1].amountCents, 18135 + 18000);

    const plain = buildInvoice(week, opts({ grouping: 'entry' }));
    assert.equal(plain.lines.length, 4);
    assert.equal(plain.lines[0].description, 'Dec 14 · Staff 7 · Morning care');
    assert.equal(plain.lines[0].detail, '9:00 AM – 1:00 PM');
    const noted = buildInvoice(week, opts({ grouping: 'entry', includeNotes: true }));
    assert.equal(noted.lines[0].detail, '9:00 AM – 1:00 PM\nAll well');
});

test('scheduled basis bills the planned hours for each approved caregiver', () => {
    const d = buildInvoice(week, opts({ basis: 'scheduled' }));
    assert.deepEqual(d.items.map((i) => i.hours), [4, 4, 4, 2]);
    assert.equal(d.subtotalCents, 3 * 4 * 4500 + 2 * 5000);
});

test('shifts that cannot be billed are listed with the reason, not billed', () => {
    const d = buildInvoice([...week, shift('SH-4', '2026-12-17', [entry('TE-9', '7', 4, { approved: false })])], opts());
    assert.deepEqual(d.excluded, [{ shiftId: 'SH-4', date: '2026-12-17', title: 'Morning care', reason: 'Time not approved yet' }]);
    assert.equal(d.subtotalCents, 63775);
});

test('status follows what happened: sent, part paid, paid, void', () => {
    const f = { totalCents: 10000, paidCents: 0 };
    assert.equal(invoiceStatus(f), 'draft');
    assert.equal(invoiceStatus({ ...f, sentAt: new Date() }), 'sent');
    assert.equal(invoiceStatus({ ...f, paidCents: 4000 }), 'partial');
    assert.equal(invoiceStatus({ ...f, paidCents: 10000 }), 'paid');
    assert.equal(invoiceStatus({ ...f, paidCents: 10000, voidedAt: new Date() }), 'void');
    assert.equal(isOverdue({ ...f, sentAt: new Date(), dueDate: '2026-12-01' }, '2026-12-19'), true);
    assert.equal(isOverdue({ ...f, dueDate: '2026-12-01' }, '2026-12-19'), false); // a draft is not overdue
    assert.equal(isOverdue({ ...f, paidCents: 10000, sentAt: new Date(), dueDate: '2026-12-01' }, '2026-12-19'), false);
});

test('a payment must be positive and no more than the balance', () => {
    const f = { totalCents: 10000, paidCents: 4000 };
    assert.equal(paymentProblem(f, 6000), null);
    assert.match(paymentProblem(f, 6001) ?? '', /more than the balance due \(\$60\.00\)/);
    assert.match(paymentProblem(f, 0) ?? '', /greater than zero/);
    assert.match(paymentProblem(f, 12.5) ?? '', /greater than zero/);
    assert.match(paymentProblem({ ...f, voidedAt: new Date() }, 100) ?? '', /void/);
    assert.equal(formatCents(123456), '$1,234.56');
});

test('only the caregiver\'s own shift notes reach an invoice, never clinical answers or the checklist', () => {
    const saved = 'Shift Notes:\nBath and breakfast done\n\n--- CLINICAL Q&A ---\nQ: Mood?\nA: Low\n\nChecklist Items:\n[X] Bathing';
    assert.equal(invoiceNote(saved), 'Bath and breakfast done');
    assert.equal(invoiceNote('--- CLINICAL Q&A ---\nQ: Mood?\nA: Low'), '');
    assert.equal(invoiceNote('Checklist Items:\n[X] Bathing'), '');
    assert.equal(invoiceNote('Completed via Pristine Mobile App'), '');
    assert.equal(invoiceNote('Left early at client request'), 'Left early at client request');
    assert.equal(invoiceNote(undefined), '');
    const d = buildInvoice([shift('SH-1', '2026-12-14', [entry('TE-1', '7', 4, { note: saved })])], opts({ grouping: 'entry', includeNotes: true }));
    assert.equal(d.lines[0].detail, '9:00 AM – 1:00 PM\nBath and breakfast done');
});

test('the invoice list search is escaped and looks in the ID, the client and who is billed', () => {
    assert.equal(invoiceSearchFilter(''), null);
    assert.equal(invoiceSearchFilter('   '), null);
    const f = invoiceSearchFilter('  Rose (Hill).* ') as { $or: Array<Record<string, { $regex: string; $options: string }>> };
    assert.deepEqual(f.$or.map((x) => Object.keys(x)[0]), ['invoiceId', 'client.name', 'billTo.name']);
    assert.equal(f.$or[0].invoiceId.$regex, 'Rose \\(Hill\\)\\.\\*');
    assert.equal(f.$or[0].invoiceId.$options, 'i');
    // the escaped pattern matches the typed text literally, nothing else
    assert.equal(new RegExp(f.$or[0].invoiceId.$regex, 'i').test('rose (hill).* home'), true);
    assert.equal(new RegExp(f.$or[0].invoiceId.$regex, 'i').test('rose hill home'), false);
});

test('every list status has a database filter, and none of them lists void invoices but void', () => {
    for (const status of INVOICE_LIST_STATUSES) {
        const f = invoiceStatusFilter(status, '2026-12-20');
        if (status === 'void') assert.deepEqual(f, { voidedAt: { $ne: null } });
        else assert.equal(f.voidedAt, null);
    }
    assert.deepEqual((invoiceStatusFilter('overdue', '2026-12-20') as { dueDate: unknown }).dueDate, { $gt: '', $lt: '2026-12-20' });
});
