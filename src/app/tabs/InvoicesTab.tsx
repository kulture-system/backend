"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Ban, CircleAlert, CircleDollarSign, Download, FileText, Loader2, Mail, Plus, Search, Send, Trash2, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog } from "@/components/crm/Dialog";
import { Pagination } from "@/components/crm/Pagination";
import { Select } from "@/components/crm/Select";
import { Stat } from "@/components/crm/Stat";
import { formatCents, shortDate, type InvoiceBasis, type InvoiceGrouping, type InvoiceLine, type InvoiceStatus } from "@/lib/billing/invoice";
import { downloadInvoicePdf, type InvoicePdfData } from "@/lib/pdf/invoice";
import { addDays, weekStartOf, zonedDateKey } from "@/lib/scheduling/time";

/**
 * Invoices: bill a contract for a client's approved time. Pick the client and
 * period, see exactly which shifts will be billed and which will not (and
 * why), then generate. Billed shifts are locked until the invoice is voided.
 */

interface Party { id: string; name: string; email?: string; phone?: string; address?: string; city?: string; state?: string; zip?: string }
interface Payment { paymentId: string; date: string; amountCents: number; method?: string; reference?: string; note?: string; by: string }
interface Invoice {
    invoiceId: string; contractId: string; clientId: string; billTo: Party; client: Party;
    periodFrom: string; periodTo: string; periodLabel: string; issueDate: string; dueDate: string;
    lines: InvoiceLine[]; shiftIds: string[]; totalHours: number; totalCents: number; paidCents: number; balanceCents: number;
    payments: Payment[]; status: InvoiceStatus; statusLabel: string; overdue: boolean;
    authorizationNumber?: string; saleAgent?: string; clientNote?: string; terms?: string; adminNote?: string;
    sentAt?: string | null; sentTo?: string | null; voidReason?: string | null;
}
interface Preview {
    lines: InvoiceLine[]; shiftIds: string[]; totalHours: number; subtotalCents: number; periodLabel: string; billTo: Party; client: Party;
    excluded: Array<{ shiftId: string; date: string; title: string; reason: string }>;
    defaults: { issueDate: string; dueDate: string; authorizationNumber: string; clientNote: string; adminNote: string; terms: string };
}
interface ClientRow { clientId: string; name: string }
interface Draft {
    clientId: string; from: string; to: string; basis: InvoiceBasis; grouping: InvoiceGrouping; includeNotes: boolean;
    dueDate: string; authorizationNumber: string; saleAgent: string; clientNote: string; adminNote: string; terms: string;
}

const PILL: Record<InvoiceStatus, string> = { draft: "", sent: "crm-pill--blue", partial: "crm-pill--amber", paid: "crm-pill--green", void: "crm-pill--red" };
const GROUPINGS: Array<{ value: InvoiceGrouping; label: string; hint: string }> = [
    { value: "single", label: "Single line", hint: "One total line" },
    { value: "task", label: "One line per task", hint: "Visits summed by task" },
    { value: "shift", label: "One line per shift", hint: "Each visit" },
    { value: "entry", label: "Each timesheet", hint: "Every caregiver's time" },
];
const BASES: Array<{ value: InvoiceBasis; label: string; hint: string }> = [
    { value: "clocked", label: "Clocked time", hint: "Approved hours as recorded" },
    { value: "scheduled", label: "Scheduled hours", hint: "Planned length of each approved visit" },
];
const METHODS = ["Check", "ACH / bank transfer", "Card", "Cash", "Other"].map((m) => ({ value: m, label: m }));
const cityLine = (p: Party) => [[p.city, p.state].filter(Boolean).join(", "), p.zip].filter(Boolean).join(" ");
const fullDate = (key: string) => `${shortDate(key)}, ${key.slice(0, 4)}`;

function LinesTable({ lines, totalHours, totalCents }: { lines: InvoiceLine[]; totalHours: number; totalCents: number }) {
    return (
        <div className="overflow-x-auto rounded-xl border border-[var(--crm-border)]">
            <table className="crm-rows w-full min-w-[520px] text-left text-sm">
                <thead className="border-b border-[var(--crm-border)]">
                    <tr>
                        <th scope="col" className="px-4 py-2.5">Description</th>
                        <th scope="col" className="px-4 py-2.5 text-right">Hours</th>
                        <th scope="col" className="px-4 py-2.5 text-right">Rate</th>
                        <th scope="col" className="px-4 py-2.5 text-right">Amount</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-[var(--crm-border)]">
                    {lines.map((l, i) => (
                        <tr key={i}>
                            <td className="px-4 py-2.5">
                                <p className="text-text-primary">{l.description}</p>
                                {l.detail && <p className="whitespace-pre-line text-xs text-text-muted">{l.detail}</p>}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums text-text-secondary">{l.hours.toFixed(2)}</td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-text-secondary">{l.rateCents === null ? "—" : `${formatCents(l.rateCents)}/hr`}</td>
                            <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-text-primary">{formatCents(l.amountCents)}</td>
                        </tr>
                    ))}
                </tbody>
                <tfoot className="border-t border-[var(--crm-border-strong)]">
                    <tr>
                        <td className="px-4 py-3 font-semibold text-text-primary">Total</td>
                        <td className="px-4 py-3 text-right tabular-nums text-text-secondary">{totalHours.toFixed(2)}</td>
                        <td />
                        <td className="px-4 py-3 text-right text-base font-bold tabular-nums text-text-primary">{formatCents(totalCents)}</td>
                    </tr>
                </tfoot>
            </table>
        </div>
    );
}

/** The headline numbers, over every invoice rather than the page on screen. */
interface Summary { outstandingCents: number; owedCount: number; overdueCents: number; overdueCount: number; drafts: number; paidCents: number; count: number }
const NO_SUMMARY: Summary = { outstandingCents: 0, owedCount: 0, overdueCents: 0, overdueCount: 0, drafts: 0, paidCents: 0, count: 0 };

export function InvoicesTab() {
    const today = useMemo(() => zonedDateKey(new Date()), []);
    // One page of invoices: the server searches, filters and pages.
    const [invoices, setInvoices] = useState<Invoice[]>([]);
    const [list, setList] = useState({ total: 0, page: 1, pageSize: 25 });
    const [summary, setSummary] = useState<Summary>(NO_SUMMARY);
    const [page, setPage] = useState(1);
    /** The search as sent to the server: what was typed, once typing pauses. */
    const [query, setQuery] = useState("");
    const [fetching, setFetching] = useState(false);
    const latest = useRef(0);
    const [clients, setClients] = useState<ClientRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [search, setSearch] = useState("");
    const [statusFilter, setStatusFilter] = useState("");
    const [notice, setNotice] = useState<string | null>(null);

    const [draft, setDraft] = useState<Draft | null>(null);
    const [preview, setPreview] = useState<Preview | null>(null);
    const [previewError, setPreviewError] = useState<string | null>(null);
    const [previewing, setPreviewing] = useState(false);

    const [open, setOpen] = useState<Invoice | null>(null);
    const [panel, setPanel] = useState<"" | "payment" | "send" | "void">("");
    const [pay, setPay] = useState({ amount: "", date: today, method: "Check", reference: "" });
    const [sendTo, setSendTo] = useState("");
    const [voidReason, setVoidReason] = useState("");
    const [busy, setBusy] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);

    const load = useCallback(async () => {
        // Only the newest request may fill the list: an older, slower one is dropped.
        const mine = ++latest.current;
        setError(null);
        setFetching(true);
        try {
            const params = new URLSearchParams({ page: String(page) });
            if (query) params.set("q", query);
            if (statusFilter) params.set("status", statusFilter);
            const res = await fetch(`/api/admin/invoices?${params}`, { cache: "no-store" });
            const data = await res.json();
            if (mine !== latest.current) return;
            if (!res.ok || data.error) throw new Error(data.error || "Could not load invoices.");
            setInvoices(data.invoices || []);
            setList({ total: data.total ?? 0, page: data.page ?? 1, pageSize: data.pageSize ?? 25 });
            setSummary(data.summary ?? NO_SUMMARY);
        } catch (err) {
            if (mine === latest.current) setError(err instanceof Error ? err.message : "Could not load invoices.");
        } finally {
            if (mine === latest.current) { setLoading(false); setFetching(false); }
        }
    }, [page, query, statusFilter]);
    useEffect(() => { load(); }, [load]);

    // The clients a new invoice can be made for.
    useEffect(() => {
        fetch("/api/admin/clients", { cache: "no-store" })
            .then((r) => r.json())
            .then((c) => { if (c.error) throw new Error(c.error); setClients(c.clients || []); })
            .catch((err) => setError(err instanceof Error ? err.message : "Could not load clients."));
    }, []);

    // Search once typing pauses, from the first page.
    useEffect(() => {
        const t = setTimeout(() => { setQuery(search.trim()); setPage(1); }, 300);
        return () => clearTimeout(t);
    }, [search]);

    const clientOptions = useMemo(() => clients.map((c) => ({ value: c.clientId, label: c.name, hint: c.clientId })), [clients]);
    const filtering = !!query || !!statusFilter;
    const pages = {
        page: list.page,
        pageCount: Math.max(1, Math.ceil(list.total / list.pageSize)),
        total: list.total,
        from: list.total === 0 ? 0 : (list.page - 1) * list.pageSize + 1,
        to: Math.min(list.total, list.page * list.pageSize),
        setPage,
    };

    // ── New invoice ─────────────────────────────────────────────────────────
    const startDraft = () => {
        const lastWeek = addDays(weekStartOf(today), -7);
        setPreview(null);
        setPreviewError(null);
        setActionError(null);
        setDraft({
            clientId: clients[0]?.clientId || "", from: lastWeek, to: addDays(lastWeek, 6), basis: "clocked", grouping: "single", includeNotes: false,
            dueDate: "", authorizationNumber: "", saleAgent: "", clientNote: "", adminNote: "", terms: "",
        });
    };
    const patch = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d));
    const scope = draft ? [draft.clientId, draft.from, draft.to, draft.basis, draft.grouping, draft.includeNotes].join("|") : "";
    const prefillKey = draft ? `${draft.clientId}` : "";

    // The preview follows the client, period and layout; the notes are prefilled once per client.
    useEffect(() => {
        if (!scope) return;
        const [clientId, from, to, basis, grouping, includeNotes] = scope.split("|");
        if (!clientId || !from || !to) { setPreview(null); return; }
        let stale = false;
        setPreviewing(true);
        setPreviewError(null);
        fetch("/api/admin/invoices/preview", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ clientId, from, to, basis, grouping, includeNotes: includeNotes === "true" }),
        })
            .then(async (r) => ({ ok: r.ok, data: await r.json() }))
            .then(({ ok, data }) => {
                if (stale) return;
                if (!ok) { setPreview(null); setPreviewError(data.error || "Could not build the preview."); return; }
                setPreview(data);
            })
            .catch(() => { if (!stale) setPreviewError("Could not build the preview."); })
            .finally(() => { if (!stale) setPreviewing(false); });
        return () => { stale = true; };
    }, [scope]);

    const [prefilled, setPrefilled] = useState("");
    useEffect(() => {
        // Wait for the preview of the client now chosen, not the one before it.
        if (!preview || !prefillKey || prefilled === prefillKey || preview.client.id !== prefillKey) return;
        setPrefilled(prefillKey);
        setDraft((d) => (d ? { ...d, dueDate: preview.defaults.dueDate, authorizationNumber: preview.defaults.authorizationNumber, clientNote: preview.defaults.clientNote, adminNote: preview.defaults.adminNote, terms: preview.defaults.terms } : d));
    }, [preview, prefillKey, prefilled]);

    const create = async () => {
        if (!draft) return;
        setBusy(true);
        setActionError(null);
        try {
            const res = await fetch("/api/admin/invoices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Could not create the invoice.");
            setDraft(null);
            setPrefilled("");
            setNotice(`Created ${data.invoice.invoiceId} for ${formatCents(data.invoice.totalCents)}. Its ${data.invoice.shiftIds.length} shift${data.invoice.shiftIds.length === 1 ? " is" : "s are"} now locked.`);
            await load();
            setPanel("");
            setOpen(data.invoice);
        } catch (err) {
            setActionError(err instanceof Error ? err.message : "Could not create the invoice.");
        } finally {
            setBusy(false);
        }
    };

    // ── One invoice ─────────────────────────────────────────────────────────
    const view = async (v: Invoice) => {
        setPanel("");
        setActionError(null);
        setOpen(v);
        const res = await fetch(`/api/admin/invoices/${v.invoiceId}`, { cache: "no-store" });
        const data = await res.json();
        if (res.ok) setOpen(data.invoice);
    };

    const act = async (body: Record<string, unknown>, done: (v: Invoice) => string) => {
        if (!open) return;
        setBusy(true);
        setActionError(null);
        try {
            const res = await fetch(`/api/admin/invoices/${open.invoiceId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "That did not work.");
            setOpen(data.invoice);
            setPanel("");
            setNotice(done(data.invoice));
            await load();
        } catch (err) {
            setActionError(err instanceof Error ? err.message : "That did not work.");
        } finally {
            setBusy(false);
        }
    };

    const showPanel = (p: typeof panel) => {
        setActionError(null);
        if (open && p === "payment") setPay({ amount: (open.balanceCents / 100).toFixed(2), date: today, method: "Check", reference: "" });
        if (open && p === "send") setSendTo(open.sentTo || open.billTo.email || "");
        if (p === "void") setVoidReason("");
        setPanel(p);
    };

    return (
        <div className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Stat icon={Wallet} tone="amber" label="Outstanding" value={formatCents(summary.outstandingCents)} sub={`${summary.owedCount} sent, not fully paid`} />
                <Stat icon={CircleAlert} tone="red" label="Overdue" value={formatCents(summary.overdueCents)} sub={`${summary.overdueCount} past the due date`} />
                <Stat icon={FileText} tone="violet" label="Drafts" value={String(summary.drafts)} sub="Created, not sent yet" />
                <Stat icon={CircleDollarSign} tone="green" label="Collected" value={formatCents(summary.paidCents)} sub="Payments recorded" />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <div className="relative w-full sm:w-60">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" aria-hidden="true" />
                        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search invoices" aria-label="Search invoices" className="crm-input min-h-10 py-1.5 pl-9" />
                    </div>
                    <Select ariaLabel="Filter by status" className="min-h-10 w-full py-1.5 sm:w-48" value={statusFilter} onChange={(v) => { setStatusFilter(v); setPage(1); }}
                        options={[{ value: "", label: "All statuses" }, { value: "draft", label: "Draft" }, { value: "sent", label: "Sent" }, { value: "overdue", label: "Overdue" }, { value: "partial", label: "Partially paid" }, { value: "paid", label: "Paid" }, { value: "void", label: "Void" }]} />
                </div>
                <button type="button" className="crm-btn crm-btn-primary" onClick={startDraft} disabled={clients.length === 0}>
                    <Plus className="h-4 w-4" /> New invoice
                </button>
            </div>

            {notice && <p role="status" className="rounded-xl bg-[var(--crm-green-soft)] px-4 py-2.5 text-sm text-[var(--crm-green)]">{notice}</p>}
            {loading && <div className="flex justify-center py-20"><Loader2 className="h-7 w-7 animate-spin text-[var(--crm-accent-text)]" /></div>}
            {error && <p role="alert" className="crm-card p-4 text-sm text-[var(--crm-red)]">{error}</p>}

            {!loading && !error && (invoices.length === 0 ? (
                <div className="crm-card flex flex-col items-center px-6 py-14 text-center">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--crm-primary-soft)] text-[var(--crm-accent-text)]"><FileText className="h-5 w-5" /></div>
                    <h3 className="mt-4 text-base font-semibold text-text-primary">{!filtering && summary.count === 0 ? "No invoices yet" : "No invoices match"}</h3>
                    <p className="mt-1 max-w-md text-sm text-text-muted">
                        {!filtering && summary.count === 0 ? "An invoice is built from a client's approved time. Approve time in Timesheets, then create the invoice here." : "Try a different search or status."}
                    </p>
                </div>
            ) : (
                <>
                <div className={cn("crm-card overflow-hidden overflow-x-auto transition-opacity", fetching && "opacity-60")} aria-busy={fetching}>
                    <table className="crm-rows w-full min-w-[920px] text-left text-[15px]">
                        <thead className="border-b border-[var(--crm-border)]">
                            <tr>
                                {["Invoice", "Client", "Period", "Due", "Total", "Balance", "Status"].map((h) => (
                                    <th key={h} scope="col" className={cn("px-5 py-3", (h === "Total" || h === "Balance") && "text-right")}>{h}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--crm-border)]">
                            {invoices.map((v) => (
                                <tr key={v.invoiceId} className={cn(v.status === "void" && "opacity-60")}>
                                    <td className="px-5 py-3.5">
                                        <button type="button" className="crm-focus rounded font-semibold text-[var(--crm-accent-text)] hover:underline" onClick={() => view(v)}>{v.invoiceId}</button>
                                        <p className="text-xs text-text-muted">Issued {fullDate(v.issueDate)}</p>
                                    </td>
                                    <td className="px-5 py-3.5 text-text-secondary">
                                        <p className="text-text-primary">{v.client.name}</p>
                                        <p className="text-xs text-text-muted">Bill to {v.billTo.name}</p>
                                    </td>
                                    <td className="whitespace-nowrap px-5 py-3.5 text-text-secondary">{v.periodLabel}</td>
                                    <td className={cn("whitespace-nowrap px-5 py-3.5", v.overdue ? "font-semibold text-[var(--crm-red)]" : "text-text-secondary")}>{fullDate(v.dueDate)}</td>
                                    <td className="whitespace-nowrap px-5 py-3.5 text-right tabular-nums text-text-secondary">{formatCents(v.totalCents)}</td>
                                    <td className="whitespace-nowrap px-5 py-3.5 text-right font-semibold tabular-nums text-text-primary">{formatCents(v.balanceCents)}</td>
                                    <td className="px-5 py-3.5">
                                        <span className={cn("crm-pill", v.overdue ? "crm-pill--red" : PILL[v.status])}>{v.overdue ? "Overdue" : v.statusLabel}</span>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <Pagination paged={pages} noun="invoices" />
                </>
            ))}

            {/* New invoice */}
            <Dialog
                open={!!draft}
                size="lg"
                busy={busy}
                onClose={() => { setDraft(null); setPrefilled(""); }}
                title="New invoice"
                description="Built from approved time. Check what will be billed before you create it."
                footer={(
                    <>
                        <button type="button" className="crm-btn crm-btn-secondary" onClick={() => { setDraft(null); setPrefilled(""); }} disabled={busy}>Cancel</button>
                        <button type="button" className="crm-btn crm-btn-primary" onClick={create} disabled={busy || previewing || !preview || preview.lines.length === 0}>
                            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Create invoice{preview && preview.lines.length > 0 ? ` · ${formatCents(preview.subtotalCents)}` : ""}
                        </button>
                    </>
                )}
            >
                {draft && (
                    <div className="grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2">
                        <div className="sm:col-span-2">
                            <label htmlFor="iv-client" className="crm-label">Client</label>
                            <Select id="iv-client" value={draft.clientId} onChange={(v) => patch({ clientId: v })} options={clientOptions} />
                            {preview && preview.client.id === draft.clientId && <p className="crm-hint">Billed to {preview.billTo.name}.</p>}
                        </div>
                        <div>
                            <label htmlFor="iv-from" className="crm-label">Period from</label>
                            <input id="iv-from" type="date" className="crm-input" value={draft.from} onChange={(e) => patch({ from: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="iv-to" className="crm-label">Period to</label>
                            <input id="iv-to" type="date" className="crm-input" value={draft.to} onChange={(e) => patch({ to: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="iv-basis" className="crm-label">Bill for</label>
                            <Select id="iv-basis" value={draft.basis} onChange={(v) => patch({ basis: v as InvoiceBasis })} options={BASES} />
                        </div>
                        <div>
                            <label htmlFor="iv-group" className="crm-label">Show as</label>
                            <Select id="iv-group" value={draft.grouping} onChange={(v) => patch({ grouping: v as InvoiceGrouping })} options={GROUPINGS} />
                        </div>
                        {draft.grouping === "entry" && (
                            <label className="flex cursor-pointer items-center gap-3 sm:col-span-2">
                                <input type="checkbox" className="h-4 w-4 accent-[var(--crm-primary-hover)]" checked={draft.includeNotes} onChange={(e) => patch({ includeNotes: e.target.checked })} />
                                <span className="text-sm font-medium text-text-primary">Include each timesheet&apos;s note</span>
                            </label>
                        )}

                        <section aria-label="What will be billed" aria-busy={previewing} className="space-y-3 sm:col-span-2">
                            <div className="flex items-center justify-between gap-3">
                                <h3 className="text-sm font-semibold text-text-primary">What will be billed</h3>
                                {previewing && <Loader2 className="h-4 w-4 animate-spin text-text-muted" aria-label="Updating" />}
                            </div>
                            {previewError && <p role="alert" className="rounded-xl bg-[var(--crm-red-soft)] px-3.5 py-2.5 text-sm text-[var(--crm-red)]">{previewError}</p>}
                            {preview && preview.lines.length > 0 && (
                                <>
                                    <LinesTable lines={preview.lines} totalHours={preview.totalHours} totalCents={preview.subtotalCents} />
                                    <p className="text-sm text-text-muted">{preview.shiftIds.length} shift{preview.shiftIds.length === 1 ? "" : "s"} · {preview.periodLabel}. They are locked once the invoice is created.</p>
                                </>
                            )}
                            {preview && preview.lines.length === 0 && !previewError && (
                                <p className="rounded-xl border border-dashed border-[var(--crm-border-strong)] px-4 py-5 text-center text-sm text-text-muted">
                                    Nothing to bill for this client in that period{preview.excluded.length ? " yet — see below." : "."}
                                </p>
                            )}
                            {preview && preview.excluded.length > 0 && (
                                <div className="rounded-xl bg-[var(--crm-amber-soft)] px-4 py-3">
                                    <p className="text-sm font-semibold text-[var(--crm-amber)]">{preview.excluded.length} shift{preview.excluded.length === 1 ? "" : "s"} in this period will not be billed</p>
                                    <ul className="mt-1.5 space-y-0.5 text-sm text-text-secondary">
                                        {preview.excluded.slice(0, 8).map((x) => (
                                            <li key={x.shiftId}>{shortDate(x.date)} · {x.title || x.shiftId} — {x.reason}</li>
                                        ))}
                                        {preview.excluded.length > 8 && <li>…and {preview.excluded.length - 8} more</li>}
                                    </ul>
                                </div>
                            )}
                        </section>

                        <div>
                            <label htmlFor="iv-due" className="crm-label">Due date</label>
                            <input id="iv-due" type="date" className="crm-input" value={draft.dueDate} onChange={(e) => patch({ dueDate: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="iv-auth" className="crm-label">Authorization #</label>
                            <input id="iv-auth" className="crm-input" value={draft.authorizationNumber} onChange={(e) => patch({ authorizationNumber: e.target.value })} />
                        </div>
                        <div className="sm:col-span-2">
                            <label htmlFor="iv-agent" className="crm-label">Sale agent</label>
                            <input id="iv-agent" className="crm-input" value={draft.saleAgent} onChange={(e) => patch({ saleAgent: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="iv-cnote" className="crm-label">Client note <span className="font-normal text-text-muted">(printed)</span></label>
                            <textarea id="iv-cnote" rows={3} className="crm-input" value={draft.clientNote} onChange={(e) => patch({ clientNote: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="iv-anote" className="crm-label">Admin note <span className="font-normal text-text-muted">(office only)</span></label>
                            <textarea id="iv-anote" rows={3} className="crm-input" value={draft.adminNote} onChange={(e) => patch({ adminNote: e.target.value })} />
                        </div>
                        <div className="sm:col-span-2">
                            <label htmlFor="iv-terms" className="crm-label">Terms &amp; conditions <span className="font-normal text-text-muted">(printed)</span></label>
                            <textarea id="iv-terms" rows={3} className="crm-input" value={draft.terms} onChange={(e) => patch({ terms: e.target.value })} />
                        </div>
                        {actionError && <p role="alert" className="rounded-xl bg-[var(--crm-red-soft)] px-3.5 py-2.5 text-sm text-[var(--crm-red)] sm:col-span-2">{actionError}</p>}
                    </div>
                )}
            </Dialog>

            {/* One invoice */}
            <Dialog
                open={!!open}
                size="lg"
                busy={busy}
                onClose={() => setOpen(null)}
                title={open ? `Invoice ${open.invoiceId}` : "Invoice"}
                description={open ? `${open.client.name} · ${open.periodLabel}` : undefined}
                footer={open && (
                    <>
                        <button type="button" className="crm-btn crm-btn-secondary" onClick={() => downloadInvoicePdf(open as unknown as InvoicePdfData)}>
                            <Download className="h-4 w-4" /> PDF
                        </button>
                        {open.status !== "void" && (
                            <>
                                {open.payments.length === 0 && (
                                    <button type="button" className="crm-btn crm-btn-ghost" onClick={() => showPanel("void")} disabled={busy}><Ban className="h-4 w-4" /> Void</button>
                                )}
                                <button type="button" className="crm-btn crm-btn-secondary" onClick={() => showPanel("send")} disabled={busy}><Mail className="h-4 w-4" /> {open.sentAt ? "Send again" : "Send"}</button>
                                {open.balanceCents > 0 && (
                                    <button type="button" className="crm-btn crm-btn-primary" onClick={() => showPanel("payment")} disabled={busy}><CircleDollarSign className="h-4 w-4" /> Record payment</button>
                                )}
                            </>
                        )}
                    </>
                )}
            >
                {open && (
                    <div className="space-y-5">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className={cn("crm-pill", open.overdue ? "crm-pill--red" : PILL[open.status])}>{open.overdue ? "Overdue" : open.statusLabel}</span>
                            {open.sentAt && <span className="text-sm text-text-muted">Sent{open.sentTo ? ` to ${open.sentTo}` : ""}</span>}
                            {open.status === "void" && open.voidReason && <span className="text-sm text-text-muted">Voided: {open.voidReason}</span>}
                        </div>

                        <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-3">
                            <div>
                                <dt className="crm-eyebrow">Bill to</dt>
                                <dd className="mt-1 text-text-primary">{open.billTo.name}</dd>
                                <dd className="text-text-muted">{[open.billTo.address, cityLine(open.billTo)].filter(Boolean).join(", ") || "No address on the contract"}</dd>
                            </div>
                            <div>
                                <dt className="crm-eyebrow">Services for</dt>
                                <dd className="mt-1 text-text-primary">{open.client.name}</dd>
                                {open.authorizationNumber && <dd className="text-text-muted">Authorization # {open.authorizationNumber}</dd>}
                                {open.saleAgent && <dd className="text-text-muted">Sale agent: {open.saleAgent}</dd>}
                            </div>
                            <div>
                                <dt className="crm-eyebrow">Dates</dt>
                                <dd className="mt-1 text-text-primary">Issued {fullDate(open.issueDate)}</dd>
                                <dd className={open.overdue ? "font-semibold text-[var(--crm-red)]" : "text-text-muted"}>Due {fullDate(open.dueDate)}</dd>
                            </div>
                        </dl>

                        <LinesTable lines={open.lines} totalHours={open.totalHours} totalCents={open.totalCents} />

                        <div className="flex flex-col items-end gap-1 text-sm">
                            {open.paidCents > 0 && <p className="text-text-secondary">Paid <span className="ml-3 tabular-nums">−{formatCents(open.paidCents)}</span></p>}
                            {open.status !== "void" && <p className="text-base font-bold text-text-primary">Balance due <span className="ml-3 tabular-nums">{formatCents(open.balanceCents)}</span></p>}
                        </div>

                        {open.payments.length > 0 && (
                            <section aria-label="Payments">
                                <h3 className="text-sm font-semibold text-text-primary">Payments</h3>
                                <ul className="mt-2 divide-y divide-[var(--crm-border)] rounded-xl border border-[var(--crm-border)]">
                                    {open.payments.map((p) => (
                                        <li key={p.paymentId} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                                            <span className="text-text-secondary">{fullDate(p.date)} · {p.method || "Payment"}{p.reference ? ` · ${p.reference}` : ""}</span>
                                            <span className="flex items-center gap-2">
                                                <span className="font-semibold tabular-nums text-text-primary">{formatCents(p.amountCents)}</span>
                                                {open.status !== "void" && (
                                                    <button type="button" className="crm-btn crm-btn-ghost crm-btn-icon" disabled={busy} aria-label={`Remove the ${formatCents(p.amountCents)} payment of ${fullDate(p.date)}`}
                                                        onClick={() => act({ action: "remove_payment", paymentId: p.paymentId }, (v) => `Payment removed from ${v.invoiceId}.`)}>
                                                        <Trash2 className="h-3.5 w-3.5" />
                                                    </button>
                                                )}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        )}

                        {(open.clientNote || open.terms || open.adminNote) && (
                            <dl className="space-y-3 text-sm">
                                {open.clientNote && <div><dt className="crm-eyebrow">Client note</dt><dd className="mt-1 whitespace-pre-line text-text-secondary">{open.clientNote}</dd></div>}
                                {open.terms && <div><dt className="crm-eyebrow">Terms &amp; conditions</dt><dd className="mt-1 whitespace-pre-line text-text-secondary">{open.terms}</dd></div>}
                                {open.adminNote && <div><dt className="crm-eyebrow">Admin note · office only</dt><dd className="mt-1 whitespace-pre-line text-text-secondary">{open.adminNote}</dd></div>}
                            </dl>
                        )}

                        {panel === "payment" && (
                            <form className="grid grid-cols-1 gap-4 rounded-xl border border-[var(--crm-border-strong)] p-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); act({ action: "payment", amountCents: Math.round(parseFloat(pay.amount) * 100), date: pay.date, method: pay.method, reference: pay.reference }, (v) => `Payment recorded on ${v.invoiceId}. Balance ${formatCents(v.balanceCents)}.`); }}>
                                <h3 className="text-sm font-semibold text-text-primary sm:col-span-2">Record a payment</h3>
                                <div>
                                    <label htmlFor="pay-amount" className="crm-label">Amount ($)</label>
                                    <input id="pay-amount" type="number" min="0.01" step="0.01" inputMode="decimal" className="crm-input" value={pay.amount} onChange={(e) => setPay((p) => ({ ...p, amount: e.target.value }))} />
                                </div>
                                <div>
                                    <label htmlFor="pay-date" className="crm-label">Date received</label>
                                    <input id="pay-date" type="date" max={today} className="crm-input" value={pay.date} onChange={(e) => setPay((p) => ({ ...p, date: e.target.value }))} />
                                </div>
                                <div>
                                    <label htmlFor="pay-method" className="crm-label">Method</label>
                                    <Select id="pay-method" value={pay.method} onChange={(v) => setPay((p) => ({ ...p, method: v }))} options={METHODS} />
                                </div>
                                <div>
                                    <label htmlFor="pay-ref" className="crm-label">Reference</label>
                                    <input id="pay-ref" className="crm-input" placeholder="Check or transaction number" value={pay.reference} onChange={(e) => setPay((p) => ({ ...p, reference: e.target.value }))} />
                                </div>
                                <div className="flex justify-end gap-2 sm:col-span-2">
                                    <button type="button" className="crm-btn crm-btn-secondary" onClick={() => setPanel("")}>Cancel</button>
                                    <button type="submit" className="crm-btn crm-btn-primary" disabled={busy || !(parseFloat(pay.amount) > 0)}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Save payment</button>
                                </div>
                            </form>
                        )}
                        {panel === "send" && (
                            <form className="space-y-4 rounded-xl border border-[var(--crm-border-strong)] p-4" onSubmit={(e) => { e.preventDefault(); act({ action: "send", to: sendTo }, (v) => `${v.invoiceId} emailed to ${v.sentTo}.`); }}>
                                <h3 className="text-sm font-semibold text-text-primary">Email this invoice</h3>
                                <div>
                                    <label htmlFor="send-to" className="crm-label">Send to</label>
                                    <input id="send-to" type="email" className="crm-input" placeholder="billing@example.com" value={sendTo} onChange={(e) => setSendTo(e.target.value)} />
                                    <p className="crm-hint">The PDF is attached. Starts from the contract&apos;s email.</p>
                                </div>
                                <div className="flex flex-wrap justify-end gap-2">
                                    <button type="button" className="crm-btn crm-btn-secondary" onClick={() => setPanel("")}>Cancel</button>
                                    <button type="button" className="crm-btn crm-btn-secondary" disabled={busy} onClick={() => act({ action: "mark_sent" }, (v) => `${v.invoiceId} marked as sent.`)}>Mark as sent without emailing</button>
                                    <button type="submit" className="crm-btn crm-btn-primary" disabled={busy || !sendTo.trim()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send email</button>
                                </div>
                            </form>
                        )}
                        {panel === "void" && (
                            <form className="space-y-4 rounded-xl border border-[var(--crm-border-strong)] p-4" onSubmit={(e) => { e.preventDefault(); act({ action: "void", reason: voidReason }, (v) => `${v.invoiceId} voided. Its shifts can be billed again.`); }}>
                                <h3 className="text-sm font-semibold text-text-primary">Void this invoice</h3>
                                <p className="text-sm text-text-muted">The invoice stays on file as void, and its {open.shiftIds.length} shift{open.shiftIds.length === 1 ? "" : "s"} can be changed and billed again.</p>
                                <div>
                                    <label htmlFor="void-reason" className="crm-label">Reason</label>
                                    <input id="void-reason" className="crm-input" value={voidReason} onChange={(e) => setVoidReason(e.target.value)} />
                                </div>
                                <div className="flex justify-end gap-2">
                                    <button type="button" className="crm-btn crm-btn-secondary" onClick={() => setPanel("")}>Keep invoice</button>
                                    <button type="submit" className="crm-btn crm-btn-danger" disabled={busy || !voidReason.trim()}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Void invoice</button>
                                </div>
                            </form>
                        )}
                        {actionError && <p role="alert" className="rounded-xl bg-[var(--crm-red-soft)] px-3.5 py-2.5 text-sm text-[var(--crm-red)]">{actionError}</p>}
                    </div>
                )}
            </Dialog>
        </div>
    );
}
