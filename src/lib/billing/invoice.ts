/**
 * Invoice rules. Pure, no database.
 *
 * An invoice bills a Contract for the approved time worked for one Client in
 * a period. What is billed is always the same set of time entries; `grouping`
 * only changes how they are presented as lines, so the total never depends on
 * it. Money is whole cents throughout.
 */

export type InvoiceBasis = 'clocked' | 'scheduled';
export type InvoiceGrouping = 'single' | 'task' | 'shift' | 'entry';

export const INVOICE_BASES: InvoiceBasis[] = ['clocked', 'scheduled'];
export const INVOICE_GROUPINGS: InvoiceGrouping[] = ['single', 'task', 'shift', 'entry'];

/** One caregiver's recorded time on a shift. */
export interface BillableEntry {
    timeEntryId: string;
    staffId: string;
    staffName: string;
    /** Clocked hours; meaningless while `running`. */
    hours: number;
    /** 'h:mm AM – h:mm PM' as clocked, for per-timesheet lines. */
    timeLabel: string;
    note?: string;
    approved: boolean;
    running: boolean;
}

export interface BillableShift {
    shiftId: string;
    date: string; // YYYY-MM-DD
    title: string;
    taskId: string | null;
    taskTitle: string | null;
    scheduledHours: number;
    billable: boolean;
    /** The invoice this shift is already on, if any. */
    invoiceId: string | null;
    /** The shift's own rate, else the client's default; null when neither is set. */
    rateCents: number | null;
    entries: BillableEntry[];
}

/** What exactly is billed: one row per time entry. Kept on the invoice for audit. */
export interface InvoiceItem {
    timeEntryId: string;
    shiftId: string;
    staffId: string;
    date: string;
    hours: number;
    rateCents: number;
    amountCents: number;
}

export interface InvoiceLine {
    description: string;
    /** Second line under the description (a timesheet note, a date range). */
    detail?: string;
    hours: number;
    /** Hourly rate when every item on the line shares one; null for a mixed line. */
    rateCents: number | null;
    amountCents: number;
}

export interface InvoiceOptions {
    basis: InvoiceBasis;
    grouping: InvoiceGrouping;
    /** `entry` grouping only: put each timesheet's note under its line. */
    includeNotes: boolean;
    clientName: string;
    /** e.g. "Dec 13 – Dec 19, 2026" */
    periodLabel: string;
}

export interface InvoiceDraft {
    items: InvoiceItem[];
    lines: InvoiceLine[];
    shiftIds: string[];
    excluded: Array<{ shiftId: string; date: string; title: string; reason: string }>;
    totalHours: number;
    subtotalCents: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Why a shift cannot go on an invoice yet, or null when it can. */
export function shiftExclusion(s: BillableShift): string | null {
    if (s.invoiceId) return `Already on invoice ${s.invoiceId}`;
    if (!s.billable) return 'Marked not billable';
    if (s.entries.length === 0) return 'No time recorded';
    if (s.entries.some((e) => e.running)) return 'A caregiver is still on the clock';
    if (s.entries.some((e) => !e.approved)) return 'Time not approved yet';
    if (s.rateCents === null) return 'No bill rate on the shift, its task or the client';
    return null;
}

/**
 * The part of a time entry's note that may be printed on an invoice: only what
 * the caregiver typed as shift notes. The clinical answers and the checklist
 * saved with the entry are care records and never go to the payer.
 */
export function invoiceNote(note: string | undefined | null): string {
    const text = (note ?? '').trim();
    if (!text || text === 'Completed via Pristine Mobile App' || text === 'Shift started via Mobile App') return '';
    const cut = text.split(/\n?--- CLINICAL Q&A ---|\n?Checklist Items:/)[0];
    return cut.replace(/^Shift Notes:\s*/, '').trim();
}

/** "Dec 21" from YYYY-MM-DD. */
export function shortDate(dateKey: string): string {
    const [y, m, d] = dateKey.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function lineOf(description: string, items: InvoiceItem[], detail?: string): InvoiceLine {
    const rates = new Set(items.map((i) => i.rateCents));
    return {
        description,
        ...(detail ? { detail } : {}),
        hours: round2(items.reduce((n, i) => n + i.hours, 0)),
        rateCents: rates.size === 1 ? items[0].rateCents : null,
        amountCents: items.reduce((n, i) => n + i.amountCents, 0),
    };
}

/** Group while keeping first-seen order. */
function groupBy<T>(rows: T[], key: (row: T) => string): Array<[string, T[]]> {
    const groups = new Map<string, T[]>();
    for (const row of rows) {
        const k = key(row);
        const g = groups.get(k);
        if (g) g.push(row); else groups.set(k, [row]);
    }
    return [...groups.entries()];
}

/** Turn a client's shifts for a period into what would be billed and how it reads. */
export function buildInvoice(shifts: BillableShift[], o: InvoiceOptions): InvoiceDraft {
    const ordered = [...shifts].sort((a, b) => a.date.localeCompare(b.date) || a.shiftId.localeCompare(b.shiftId));
    const excluded: InvoiceDraft['excluded'] = [];
    const billed: Array<{ shift: BillableShift; entry: BillableEntry; item: InvoiceItem }> = [];

    for (const shift of ordered) {
        const reason = shiftExclusion(shift);
        if (reason) { excluded.push({ shiftId: shift.shiftId, date: shift.date, title: shift.title, reason }); continue; }
        const rateCents = shift.rateCents as number;
        for (const entry of shift.entries) {
            const hours = round2(o.basis === 'scheduled' ? shift.scheduledHours : entry.hours);
            billed.push({
                shift, entry,
                item: { timeEntryId: entry.timeEntryId, shiftId: shift.shiftId, staffId: entry.staffId, date: shift.date, hours, rateCents, amountCents: Math.round(hours * rateCents) },
            });
        }
    }

    let lines: InvoiceLine[];
    if (o.grouping === 'entry') {
        lines = billed.map(({ shift, entry, item }) => lineOf(
            `${shortDate(shift.date)} · ${entry.staffName}${shift.title ? ` · ${shift.title}` : ''}`,
            [item],
            [o.basis === 'clocked' ? entry.timeLabel : '', o.includeNotes ? invoiceNote(entry.note) : ''].filter(Boolean).join('\n') || undefined,
        ));
    } else if (o.grouping === 'shift') {
        lines = groupBy(billed, (b) => b.shift.shiftId).map(([, rows]) => {
            const { shift } = rows[0];
            return lineOf(`${shortDate(shift.date)} · ${shift.title || 'Care visit'}`, rows.map((r) => r.item), [...new Set(rows.map((r) => r.entry.staffName))].join(', '));
        });
    } else if (o.grouping === 'task') {
        // One line per task and rate; shifts with no task are grouped by their own label.
        lines = groupBy(billed, (b) => `${b.shift.taskId ?? `standalone:${b.shift.title}`}|${b.item.rateCents}`).map(([, rows]) => {
            const { shift } = rows[0];
            const visits = new Set(rows.map((r) => r.shift.shiftId)).size;
            return lineOf(shift.taskTitle || shift.title || 'Care visit', rows.map((r) => r.item), `${visits} visit${visits === 1 ? '' : 's'} · ${o.periodLabel}`);
        });
    } else {
        // One line for everything — or one per rate, so each line still shows hours × rate.
        lines = groupBy(billed, (b) => String(b.item.rateCents)).map(([, rows]) => lineOf(`Care services — ${o.clientName}`, rows.map((r) => r.item), o.periodLabel));
    }

    const items = billed.map((b) => b.item);
    return {
        items,
        lines,
        shiftIds: [...new Set(items.map((i) => i.shiftId))],
        excluded,
        totalHours: round2(items.reduce((n, i) => n + i.hours, 0)),
        subtotalCents: items.reduce((n, i) => n + i.amountCents, 0),
    };
}

// ── Status and payments ────────────────────────────────────────────────────

export type InvoiceStatus = 'draft' | 'sent' | 'partial' | 'paid' | 'void';

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
    draft: 'Draft', sent: 'Sent', partial: 'Partially paid', paid: 'Paid', void: 'Void',
};

export interface InvoiceFacts {
    totalCents: number;
    paidCents: number;
    sentAt?: Date | null;
    voidedAt?: Date | null;
    dueDate?: string | null;
}

/** Status is derived from what happened to the invoice, never stored. */
export function invoiceStatus(f: InvoiceFacts): InvoiceStatus {
    if (f.voidedAt) return 'void';
    if (f.totalCents > 0 && f.paidCents >= f.totalCents) return 'paid';
    if (f.paidCents > 0) return 'partial';
    return f.sentAt ? 'sent' : 'draft';
}

/** Past due and still owed. `today` is YYYY-MM-DD in the business timezone. */
export function isOverdue(f: InvoiceFacts, today: string): boolean {
    const status = invoiceStatus(f);
    return (status === 'sent' || status === 'partial') && !!f.dueDate && f.dueDate < today;
}

/** Why a payment cannot be recorded, or null. */
export function paymentProblem(f: InvoiceFacts, amountCents: unknown): string | null {
    if (f.voidedAt) return 'A void invoice cannot take payments.';
    if (typeof amountCents !== 'number' || !Number.isInteger(amountCents) || amountCents <= 0) return 'Enter an amount greater than zero.';
    const balance = f.totalCents - f.paidCents;
    if (amountCents > balance) return `That is more than the balance due (${formatCents(balance)}).`;
    return null;
}

/** 123456 → "$1,234.56" */
export function formatCents(cents: number): string {
    return `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
