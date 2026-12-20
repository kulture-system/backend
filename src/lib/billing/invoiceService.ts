/**
 * Invoices: preview what a client's approved time would bill, generate the
 * invoice, record payments, send it, void it.
 *
 * Generating an invoice stamps its shifts with the invoice ID, which locks
 * them and their time entries. Voiding releases them so they can be billed
 * again. Nothing is deleted.
 */
import Invoice, { type InvoiceDocument, type InvoiceParty } from '@/models/Invoice';
import Shift from '@/models/Shift';
import Client from '@/models/Client';
import Contract from '@/models/Contract';
import CareTask from '@/models/CareTask';
import TimeEntry from '@/models/TimeEntry';
import Staff from '@/models/Staff';
import { nextEntityId } from '@/lib/entityIds';
import { RecordError } from '@/lib/clientService';
import { sendInvoiceEmail } from '@/lib/mailer';
import { buildInvoicePdf, type InvoicePdfData } from '@/lib/pdf/invoice';
import { getBusinessTimezone } from '@/lib/scheduling/shiftService';
import { addDays, isDateKey, toZonedParts, zonedDateKey } from '@/lib/scheduling/time';
import { round2, shiftHours } from '@/lib/scheduling/hours';
import {
    buildInvoice, invoiceSearchFilter, invoiceStatus, invoiceStatusFilter, invoiceSummaryGroup, isOverdue, paymentProblem, shortDate,
    INVOICE_BASES, INVOICE_GROUPINGS, INVOICE_LIST_STATUSES, INVOICE_PAGE_SIZE, INVOICE_PAGE_SIZE_MAX, INVOICE_STATUS_LABEL,
    formatCents, type BillableShift, type InvoiceBasis, type InvoiceDraft, type InvoiceGrouping, type InvoiceListStatus,
} from '@/lib/billing/invoice';

type Obj = Record<string, unknown>;
const bad = (message: string) => new RecordError(400, 'bad_input', message);
const text = (v: unknown) => (v === undefined || v === null ? '' : String(v).trim());

/** Days until an invoice is due, when the request does not say. */
export const DEFAULT_TERMS_DAYS = 30;

function clockLabel(date: Date, tz: string): string {
    const p = toZonedParts(date, tz);
    return `${p.hour % 12 || 12}:${String(p.minute).padStart(2, '0')} ${p.hour < 12 ? 'AM' : 'PM'}`;
}

export function periodLabel(from: string, to: string): string {
    return `${shortDate(from)} – ${shortDate(to)}, ${to.slice(0, 4)}`;
}

interface Scope {
    client: Obj;
    contract: Obj;
    from: string;
    to: string;
    basis: InvoiceBasis;
    grouping: InvoiceGrouping;
    includeNotes: boolean;
}

async function readScope(input: Obj): Promise<Scope> {
    const clientId = text(input.clientId);
    if (!clientId) throw bad('Choose a client.');
    const client = (await Client.findOne({ clientId }).lean()) as unknown as Obj | null;
    if (!client) throw new RecordError(404, 'client_not_found', `No client with ID ${clientId}.`);
    const contract = (await Contract.findOne({ contractId: String(client.contractId) }).lean()) as unknown as Obj | null;
    if (!contract) throw new RecordError(409, 'contract_missing', `Client ${clientId} has no contract to bill.`);
    const from = text(input.from);
    const to = text(input.to);
    if (!isDateKey(from) || !isDateKey(to)) throw bad('Choose the period to bill (from and to dates).');
    if (to < from) throw bad('The period must end on or after the day it starts.');
    const basis = (text(input.basis) || 'clocked') as InvoiceBasis;
    const grouping = (text(input.grouping) || 'single') as InvoiceGrouping;
    if (!INVOICE_BASES.includes(basis)) throw bad(`basis must be one of: ${INVOICE_BASES.join(', ')}.`);
    if (!INVOICE_GROUPINGS.includes(grouping)) throw bad(`grouping must be one of: ${INVOICE_GROUPINGS.join(', ')}.`);
    return { client, contract, from, to, basis, grouping, includeNotes: input.includeNotes === true };
}

/** The client's shifts in the period with their time, in the shape the invoice rules read. */
async function loadBillable(scope: Scope): Promise<BillableShift[]> {
    const tz = await getBusinessTimezone();
    const shifts = (await Shift.find({
        clientId: String(scope.client.clientId), cancelledAt: null, date: { $gte: scope.from, $lte: scope.to },
    }).lean()) as unknown as Obj[];
    if (shifts.length === 0) return [];
    const entries = (await TimeEntry.find({ shiftId: { $in: shifts.map((s) => String(s.shiftId)) } }).sort({ startAt: 1 }).lean()) as unknown as Obj[];
    const [staff, tasks] = await Promise.all([
        Staff.find({ staffid: { $in: [...new Set(entries.map((e) => String(e.staffId)))] } }).select('staffid firstname lastname').lean() as unknown as Promise<Obj[]>,
        CareTask.find({ taskId: { $in: shifts.map((s) => s.taskId).filter(Boolean).map(String) } }).select('taskId title').lean() as unknown as Promise<Obj[]>,
    ]);
    const staffName = new Map(staff.map((s) => [String(s.staffid), `${s.firstname ?? ''} ${s.lastname ?? ''}`.trim()]));
    const taskTitle = new Map(tasks.map((t) => [String(t.taskId), String(t.title)]));
    const clientRate = typeof scope.client.billRateCents === 'number' ? scope.client.billRateCents : null;

    return shifts.map((s) => ({
        shiftId: String(s.shiftId),
        date: String(s.date),
        title: text(s.title),
        taskId: s.taskId ? String(s.taskId) : null,
        taskTitle: s.taskId ? taskTitle.get(String(s.taskId)) ?? null : null,
        scheduledHours: round2(shiftHours(s.shiftStart as Date, s.shiftEnd as Date)),
        billable: s.billable !== false,
        invoiceId: s.invoiceId ? String(s.invoiceId) : null,
        rateCents: typeof s.billRateCents === 'number' ? s.billRateCents : clientRate,
        entries: entries.filter((e) => e.shiftId === s.shiftId).map((e) => ({
            timeEntryId: String(e.timeEntryId),
            staffId: String(e.staffId),
            staffName: staffName.get(String(e.staffId)) || `Staff ${e.staffId}`,
            hours: e.endAt ? round2(shiftHours(e.startAt as Date, e.endAt as Date)) : 0,
            timeLabel: e.endAt ? `${clockLabel(e.startAt as Date, tz)} – ${clockLabel(e.endAt as Date, tz)}` : '',
            note: text(e.note),
            approved: !!e.approvedAt,
            running: !e.endAt,
        })),
    }));
}

function draftFor(scope: Scope, shifts: BillableShift[]): InvoiceDraft {
    return buildInvoice(shifts, {
        basis: scope.basis, grouping: scope.grouping, includeNotes: scope.includeNotes,
        clientName: String(scope.client.name), periodLabel: periodLabel(scope.from, scope.to),
    });
}

const party = (id: unknown, o: Obj): InvoiceParty => ({
    id: String(id), name: text(o.name), email: text(o.email) || undefined, phone: text(o.phone) || undefined,
    address: text(o.address) || undefined, city: text(o.city) || undefined, state: text(o.state) || undefined, zip: text(o.zip) || undefined,
});

/** What an invoice for this client and period would contain, plus the values the form starts from. */
export async function previewInvoice(input: Obj) {
    const scope = await readScope(input);
    const draft = draftFor(scope, await loadBillable(scope));
    const today = zonedDateKey(new Date(), await getBusinessTimezone());
    return {
        ...draft,
        billTo: party(scope.contract.contractId, scope.contract),
        client: party(scope.client.clientId, scope.client),
        periodLabel: periodLabel(scope.from, scope.to),
        defaults: {
            issueDate: today,
            dueDate: addDays(today, DEFAULT_TERMS_DAYS),
            authorizationNumber: text(scope.client.authorizationNumber),
            clientNote: text(scope.contract.invoiceClientNote),
            adminNote: text(scope.contract.invoiceAdminNote),
            terms: text(scope.contract.invoiceTerms),
        },
    };
}

export async function createInvoice(input: Obj, by: string) {
    const scope = await readScope(input);
    const draft = draftFor(scope, await loadBillable(scope));
    if (draft.items.length === 0) {
        throw new RecordError(409, 'nothing_to_bill', 'There is no approved, billable time for this client in that period.');
    }
    const today = zonedDateKey(new Date(), await getBusinessTimezone());
    const issueDate = text(input.issueDate) || today;
    const dueDate = text(input.dueDate) || addDays(issueDate, DEFAULT_TERMS_DAYS);
    if (!isDateKey(issueDate) || !isDateKey(dueDate)) throw bad('Issue date and due date must be dates (YYYY-MM-DD).');
    if (dueDate < issueDate) throw bad('The due date cannot be before the issue date.');

    const invoiceId = await nextEntityId('invoice');
    // Claim the shifts first: only shifts not on another invoice are stamped.
    const claimed = await Shift.updateMany({ shiftId: { $in: draft.shiftIds }, invoiceId: null, cancelledAt: null }, { $set: { invoiceId, updatedBy: by } });
    if (claimed.modifiedCount !== draft.shiftIds.length) {
        await Shift.updateMany({ invoiceId }, { $set: { invoiceId: null } });
        throw new RecordError(409, 'shifts_changed', 'Some of these shifts were just invoiced or cancelled by someone else. Review the preview again.');
    }
    try {
        const doc = await Invoice.create({
            invoiceId,
            contractId: String(scope.contract.contractId),
            clientId: String(scope.client.clientId),
            billTo: party(scope.contract.contractId, scope.contract),
            client: party(scope.client.clientId, scope.client),
            periodFrom: scope.from,
            periodTo: scope.to,
            issueDate,
            dueDate,
            basis: scope.basis,
            grouping: scope.grouping,
            includeNotes: scope.includeNotes,
            lines: draft.lines,
            items: draft.items,
            shiftIds: draft.shiftIds,
            totalHours: draft.totalHours,
            totalCents: draft.subtotalCents,
            authorizationNumber: input.authorizationNumber === undefined ? text(scope.client.authorizationNumber) : text(input.authorizationNumber),
            saleAgent: text(input.saleAgent),
            clientNote: input.clientNote === undefined ? text(scope.contract.invoiceClientNote) : text(input.clientNote),
            terms: input.terms === undefined ? text(scope.contract.invoiceTerms) : text(input.terms),
            adminNote: input.adminNote === undefined ? text(scope.contract.invoiceAdminNote) : text(input.adminNote),
            createdBy: by,
            updatedBy: by,
        });
        return serialize(doc.toObject() as unknown as Obj, today);
    } catch (err) {
        await Shift.updateMany({ invoiceId }, { $set: { invoiceId: null } });
        throw err;
    }
}

function serialize(inv: Obj, today: string) {
    const facts = {
        totalCents: Number(inv.totalCents), paidCents: Number(inv.paidCents ?? 0),
        sentAt: inv.sentAt as Date | null, voidedAt: inv.voidedAt as Date | null, dueDate: inv.dueDate as string,
    };
    const status = invoiceStatus(facts);
    const { _id, __v, ...rest } = inv;
    void _id; void __v;
    return {
        ...rest,
        status,
        statusLabel: INVOICE_STATUS_LABEL[status],
        overdue: isOverdue(facts, today),
        balanceCents: status === 'void' ? 0 : facts.totalCents - facts.paidCents,
        periodLabel: periodLabel(String(inv.periodFrom), String(inv.periodTo)),
    };
}

export interface InvoiceListQuery {
    clientId?: string;
    contractId?: string;
    /** One status, or 'overdue'. Anything else lists every status. */
    status?: string;
    /** Looks in the invoice ID, the client's name and who is billed. */
    search?: string;
    page?: number;
    pageSize?: number;
}

/** The headline numbers over every invoice that is not void, whatever page or filter is on screen. */
async function invoiceSummary(scope: Obj, today: string) {
    const [row] = (await Invoice.aggregate([
        { $match: { ...scope, voidedAt: null } },
        { $group: invoiceSummaryGroup(today) },
    ] as never)) as Array<Record<string, number>>;
    return {
        outstandingCents: row?.outstandingCents ?? 0,
        owedCount: row?.owedCount ?? 0,
        overdueCents: row?.overdueCents ?? 0,
        overdueCount: row?.overdueCount ?? 0,
        drafts: row?.drafts ?? 0,
        paidCents: row?.paidCents ?? 0,
        /** Every invoice in scope, void ones included. */
        count: await Invoice.countDocuments(scope),
    };
}

/**
 * One page of invoices, newest first, without the per-entry items. `total`
 * counts what the filters match; `summary` covers every invoice in scope.
 */
export async function listInvoices(f: InvoiceListQuery = {}) {
    const scope: Obj = {};
    if (f.clientId) scope.clientId = f.clientId;
    if (f.contractId) scope.contractId = f.contractId;
    const today = zonedDateKey(new Date(), await getBusinessTimezone());

    const narrowed: Obj[] = [];
    if ((INVOICE_LIST_STATUSES as readonly string[]).includes(f.status ?? '')) narrowed.push(invoiceStatusFilter(f.status as InvoiceListStatus, today));
    const search = invoiceSearchFilter(f.search ?? '');
    if (search) narrowed.push(search);
    const query: Obj = narrowed.length > 0 ? { ...scope, $and: narrowed } : scope;

    const pageSize = Math.min(INVOICE_PAGE_SIZE_MAX, Math.max(1, Math.floor(Number(f.pageSize)) || INVOICE_PAGE_SIZE));
    const [total, summary] = await Promise.all([Invoice.countDocuments(query), invoiceSummary(scope, today)]);
    // A page past the end (the list shrank) falls back to the last one.
    const page = Math.min(Math.max(1, Math.floor(Number(f.page)) || 1), Math.max(1, Math.ceil(total / pageSize)));
    const rows = (await Invoice.find(query).select('-items').sort({ issueDate: -1, invoiceId: -1 })
        .skip((page - 1) * pageSize).limit(pageSize).lean()) as unknown as Obj[];
    return { invoices: rows.map((r) => serialize(r, today)), total, page, pageSize, summary };
}

async function requireInvoice(invoiceId: string): Promise<InvoiceDocument> {
    const inv = await Invoice.findOne({ invoiceId });
    if (!inv) throw new RecordError(404, 'invoice_not_found', `No invoice with ID ${invoiceId}.`);
    return inv;
}

export async function getInvoice(invoiceId: string) {
    const inv = await requireInvoice(invoiceId);
    return serialize(inv.toObject() as unknown as Obj, zonedDateKey(new Date(), await getBusinessTimezone()));
}

async function saved(inv: InvoiceDocument, by: string) {
    inv.updatedBy = by;
    await inv.save();
    return serialize(inv.toObject() as unknown as Obj, zonedDateKey(new Date(), await getBusinessTimezone()));
}

function requireLive(inv: InvoiceDocument) {
    if (inv.voidedAt) throw new RecordError(409, 'invoice_void', 'This invoice is void and can no longer be changed.');
}

/** Change the dates and wording. The billed lines never change; void and re-create instead. */
export async function updateInvoice(invoiceId: string, input: Obj, by: string) {
    const inv = await requireInvoice(invoiceId);
    requireLive(inv);
    if (input.dueDate !== undefined) {
        const dueDate = text(input.dueDate);
        if (!isDateKey(dueDate) || dueDate < inv.issueDate) throw bad('The due date must be a date on or after the issue date.');
        inv.dueDate = dueDate;
    }
    for (const k of ['authorizationNumber', 'saleAgent', 'clientNote', 'terms', 'adminNote'] as const) {
        if (input[k] !== undefined) inv[k] = text(input[k]);
    }
    return saved(inv, by);
}

/** Mark as sent (by email from here, or because it was delivered another way). */
export async function markInvoiceSent(invoiceId: string, by: string, sentTo?: string) {
    const inv = await requireInvoice(invoiceId);
    requireLive(inv);
    inv.sentAt = new Date();
    inv.sentTo = sentTo ?? inv.sentTo ?? null;
    return saved(inv, by);
}

export async function recordPayment(invoiceId: string, input: Obj, by: string) {
    const inv = await requireInvoice(invoiceId);
    const amountCents = Number(input.amountCents);
    const problem = paymentProblem({ totalCents: inv.totalCents, paidCents: inv.paidCents, voidedAt: inv.voidedAt }, amountCents);
    if (problem) throw bad(problem);
    const today = zonedDateKey(new Date(), await getBusinessTimezone());
    const date = text(input.date) || today;
    if (!isDateKey(date)) throw bad('The payment date must be a date (YYYY-MM-DD).');
    if (date > today) throw bad('The payment date cannot be in the future.');
    inv.payments.push({
        paymentId: `P${inv.payments.reduce((n, p) => Math.max(n, Number(p.paymentId.slice(1)) || 0), 0) + 1}`,
        date, amountCents, method: text(input.method) || undefined, reference: text(input.reference) || undefined, note: text(input.note) || undefined, by, at: new Date(),
    });
    inv.paidCents = inv.payments.reduce((n, p) => n + p.amountCents, 0);
    return saved(inv, by);
}

/** Take back a payment recorded by mistake. */
export async function removePayment(invoiceId: string, paymentId: unknown, by: string) {
    const inv = await requireInvoice(invoiceId);
    requireLive(inv);
    const before = inv.payments.length;
    inv.payments = inv.payments.filter((p) => p.paymentId !== String(paymentId));
    if (inv.payments.length === before) throw new RecordError(404, 'payment_not_found', `No payment ${paymentId} on this invoice.`);
    inv.paidCents = inv.payments.reduce((n, p) => n + p.amountCents, 0);
    return saved(inv, by);
}

/** Void: the invoice stays on file, and its shifts can be billed again. */
export async function voidInvoice(invoiceId: string, input: Obj, by: string) {
    const inv = await requireInvoice(invoiceId);
    requireLive(inv);
    if (inv.payments.length > 0) throw new RecordError(409, 'has_payments', 'This invoice has payments recorded. Remove them before voiding it.');
    const reason = text(input.reason);
    if (!reason) throw bad('Say why the invoice is being voided.');
    inv.voidedAt = new Date();
    inv.voidedBy = by;
    inv.voidReason = reason;
    const out = await saved(inv, by);
    await Shift.updateMany({ invoiceId }, { $set: { invoiceId: null, updatedBy: by } });
    return out;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Email the invoice as a PDF to the contract's billing address (or `to`), and mark it sent. */
export async function sendInvoice(invoiceId: string, input: Obj, by: string) {
    const inv = await requireInvoice(invoiceId);
    requireLive(inv);
    const to = text(input.to) || text(inv.billTo.email);
    if (!EMAIL.test(to)) throw bad('Enter the email address to send the invoice to.');
    const view = serialize(inv.toObject() as unknown as Obj, zonedDateKey(new Date(), await getBusinessTimezone())) as unknown as InvoicePdfData;
    await sendInvoiceEmail({
        to,
        invoiceId,
        billToName: inv.billTo.name,
        clientName: inv.client.name,
        periodLabel: periodLabel(inv.periodFrom, inv.periodTo),
        total: formatCents(inv.totalCents),
        balance: formatCents(inv.totalCents - inv.paidCents),
        dueDate: inv.dueDate,
        note: inv.clientNote,
        pdf: buildInvoicePdf(view).toBytes(),
    });
    return markInvoiceSent(invoiceId, by, to);
}
