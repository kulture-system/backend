"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, CheckCircle2, Download, Link2, Loader2, RefreshCw, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Pagination, usePaged } from "@/components/crm/Pagination";

/**
 * "Import from Perfex" — a live view of what Perfex has, compared with the
 * app's records. Nothing is written unless the user picks it, and where the two
 * sides disagree the user decides field by field (the server refuses an apply
 * with an unanswered conflict, so this screen cannot skip the question).
 *
 * Backed by /api/admin/perfex-import (list + apply) and …/detail (comparison).
 */

export type PerfexImportType = "customers" | "projects" | "tasks" | "staffs";

type ItemStatus = "new" | "possible_duplicate" | "conflict" | "update_available" | "in_sync";
type Choice = "perfex" | "local";
type FieldState = "same" | "perfex_changed" | "local_changed" | "conflict";

interface DiffSummary { different: number; conflicts: number; updates: number; localEdits: number }
interface Candidate { localId: string; title: string; subtitle: string }
interface ListItem {
    perfexId: string;
    title: string;
    subtitle: string;
    status: ItemStatus;
    localId?: string;
    neverReconciled?: boolean;
    summary?: DiffSummary;
    candidates?: Candidate[];
    missingCustomer?: { perfexId: string; title: string; needsReview: boolean };
    /** Why it cannot be imported yet (what it belongs to is not in the app). */
    blocked?: string;
}
interface FieldDiff { field: string; perfex: unknown; local: unknown; state: FieldState; suggested: Choice | null }
interface Detail {
    perfexId: string;
    title: string;
    mode: "new" | "existing";
    localId?: string;
    neverReconciled?: boolean;
    diffs: FieldDiff[];
    summary: DiffSummary;
}
interface ResultItem {
    type: PerfexImportType;
    perfexId: string;
    ok: boolean;
    outcome?: string;
    error?: { code: string; message: string };
}

const NOUN: Record<PerfexImportType, { one: string; many: string; perfex: string; lands: string }> = {
    customers: { one: "contract", many: "contracts", perfex: "customers", lands: "Each one you import becomes a Contract in this app; the Perfex customer is left as it is." },
    projects: { one: "client", many: "clients", perfex: "projects", lands: "Each one you import becomes a Client in this app; the Perfex project is left as it is." },
    tasks: { one: "task", many: "tasks", perfex: "tasks", lands: "Each one you import becomes a Task in this app with its name, instructions, checklist, status and rate; who works it and when is set on shifts. The Perfex task is left as it is." },
    staffs: { one: "staff member", many: "staff", perfex: "staff", lands: "Nothing changes in the app until you choose it." },
};

const STATUS_META: Record<ItemStatus, { label: string; className: string }> = {
    new: { label: "Not in app", className: "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20" },
    possible_duplicate: { label: "Possible duplicate", className: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/25" },
    conflict: { label: "Needs your choice", className: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25" },
    update_available: { label: "Update available", className: "bg-violet-500/10 text-violet-600 dark:text-violet-400 border-violet-500/20" },
    in_sync: { label: "Up to date", className: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20" },
};

const FILTERS: Array<{ id: "all" | ItemStatus; label: string }> = [
    { id: "all", label: "All" },
    { id: "new", label: "Not in app" },
    { id: "conflict", label: "Needs your choice" },
    { id: "update_available", label: "Updates" },
    { id: "possible_duplicate", label: "Possible duplicates" },
    { id: "in_sync", label: "Up to date" },
];

function fieldLabel(field: string): string {
    const text = field.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
    return text.charAt(0).toUpperCase() + text.slice(1);
}

function formatValue(v: unknown): string {
    if (v === null || v === undefined || v === "") return "—";
    if (typeof v === "object") {
        if (Array.isArray(v) && v.length === 0) return "—";
        return JSON.stringify(v);
    }
    return String(v);
}

interface Review {
    item: ListItem;
    /** Set when comparing against a look-alike app record to link to. */
    linkTo?: Candidate;
}

interface Props {
    type: PerfexImportType;
    open: boolean;
    onClose: () => void;
    /** Called after anything was written, so the parent list can refetch. */
    onChanged?: () => void;
}

export function PerfexImportModal({ type, open, onClose, onChanged }: Props) {
    const noun = NOUN[type];
    const [items, setItems] = useState<ListItem[]>([]);
    const [ownedByPerfex, setOwnedByPerfex] = useState(false);
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [search, setSearch] = useState("");
    const [filter, setFilter] = useState<"all" | ItemStatus>("all");
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string; lines?: string[] } | null>(null);

    const [review, setReview] = useState<Review | null>(null);
    const [detail, setDetail] = useState<Detail | null>(null);
    const [detailLoading, setDetailLoading] = useState(false);
    const [detailError, setDetailError] = useState<string | null>(null);
    const [choices, setChoices] = useState<Record<string, Choice>>({});

    const headingRef = useRef<HTMLHeadingElement>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const res = await fetch(`/api/admin/perfex-import?type=${type}`, { cache: "no-store" });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || "Could not load records from Perfex.");
            setItems(Array.isArray(data.items) ? data.items : []);
            setOwnedByPerfex(data.ownership?.owner === "perfex");
        } catch (err) {
            setItems([]);
            setLoadError(err instanceof Error ? err.message : "Could not load records from Perfex.");
        } finally {
            setLoading(false);
        }
    }, [type]);

    useEffect(() => {
        if (!open) return;
        setSelected(new Set());
        setNotice(null);
        setReview(null);
        setSearch("");
        setFilter("all");
        load();
        headingRef.current?.focus();
    }, [open, load]);

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || busy) return;
            if (review) setReview(null);
            else onClose();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [open, busy, review, onClose]);

    // Load the comparison whenever a record is opened for review.
    useEffect(() => {
        if (!review) {
            setDetail(null);
            setDetailError(null);
            return;
        }
        let cancelled = false;
        setDetail(null);
        setDetailError(null);
        setDetailLoading(true);
        const params = new URLSearchParams({ type, perfexId: review.item.perfexId });
        if (review.linkTo) params.set("linkTo", review.linkTo.localId);
        fetch(`/api/admin/perfex-import/detail?${params}`, { cache: "no-store" })
            .then(async (res) => {
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || "Could not load the comparison.");
                if (cancelled) return;
                const d = data as Detail;
                setDetail(d);
                // Pre-fill only where there is a clear suggestion; conflicts stay blank.
                const initial: Record<string, Choice> = {};
                for (const f of d.diffs) if (f.state !== "same" && f.suggested) initial[f.field] = f.suggested;
                setChoices(initial);
            })
            .catch((err) => {
                if (!cancelled) setDetailError(err instanceof Error ? err.message : "Could not load the comparison.");
            })
            .finally(() => {
                if (!cancelled) setDetailLoading(false);
            });
        return () => { cancelled = true; };
    }, [review, type]);

    const counts = useMemo(() => {
        const c: Record<string, number> = { all: items.length };
        for (const it of items) c[it.status] = (c[it.status] || 0) + 1;
        return c;
    }, [items]);

    const visible = useMemo(() => {
        const q = search.trim().toLowerCase();
        return items.filter((it) =>
            (filter === "all" || it.status === filter) &&
            (!q || `${it.title} ${it.subtitle} ${it.perfexId}`.toLowerCase().includes(q)));
    }, [items, filter, search]);

    /** A "not in app" record can be bulk-imported unless its contract needs a decision first. */
    const canBulkImport = (it: ListItem) => it.status === "new" && !it.missingCustomer?.needsReview && !it.blocked;
    const selectable = visible.filter(canBulkImport);
    const allVisibleSelected = selectable.length > 0 && selectable.every((it) => selected.has(it.perfexId));
    const pages = usePaged(visible, `${filter}|${search.trim().toLowerCase()}`, 50);

    const toggle = (id: string) => setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });

    const submit = async (payload: unknown[], successText: (n: number) => string) => {
        setBusy(true);
        setNotice(null);
        try {
            const res = await fetch("/api/admin/perfex-import", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ items: payload }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok && !Array.isArray(data.results)) throw new Error(data.error || "The import failed.");
            const results: ResultItem[] = data.results || [];
            const failed = results.filter((r) => !r.ok);
            const done = results.length - failed.length;
            if (done > 0) onChanged?.();
            if (failed.length === 0) {
                setNotice({ tone: "ok", text: successText(done) });
            } else {
                setNotice({
                    tone: "error",
                    text: done > 0 ? `${successText(done)} ${failed.length} could not be applied:` : "Nothing was applied:",
                    lines: failed.map((r) => `${r.perfexId}: ${r.error?.message || "Unknown error"}`),
                });
            }
            setSelected(new Set());
            await load();
            return failed.length === 0;
        } catch (err) {
            setNotice({ tone: "error", text: err instanceof Error ? err.message : "The import failed." });
            return false;
        } finally {
            setBusy(false);
        }
    };

    const importSelected = async () => {
        const chosen = items.filter((it) => selected.has(it.perfexId) && canBulkImport(it));
        if (chosen.length === 0) return;
        const payload: unknown[] = [];
        const contracts = new Set<string>();
        for (const it of chosen) {
            // A client's contract comes along when the app does not have it yet.
            if (it.missingCustomer && !contracts.has(it.missingCustomer.perfexId)) {
                contracts.add(it.missingCustomer.perfexId);
                payload.push({ type: "customers", perfexId: it.missingCustomer.perfexId, action: "import" });
            }
            payload.push({ type, perfexId: it.perfexId, action: "import" });
        }
        await submit(payload, (n) => `Imported ${n} record${n === 1 ? "" : "s"}.`);
    };

    const differing = detail ? detail.diffs.filter((d) => d.state !== "same") : [];
    const unanswered = differing.filter((d) => !choices[d.field]);
    const matching = detail ? detail.diffs.length - differing.length : 0;

    const applyReview = async () => {
        if (!review || !detail) return;
        let ok = false;
        if (detail.mode === "new") {
            const payload: unknown[] = [];
            if (review.item.missingCustomer) {
                payload.push({ type: "customers", perfexId: review.item.missingCustomer.perfexId, action: "import" });
            }
            payload.push({ type, perfexId: review.item.perfexId, action: "import" });
            ok = await submit(payload, () => `Imported "${detail.title}".`);
        } else {
            if (unanswered.length > 0) return;
            const taken = differing.filter((d) => choices[d.field] === "perfex").length;
            ok = await submit(
                [{
                    type,
                    perfexId: review.item.perfexId,
                    action: review.linkTo ? "link" : "reconcile",
                    linkTo: review.linkTo?.localId,
                    choices,
                }],
                () => review.linkTo
                    ? `Linked "${detail.title}" to the existing record.`
                    : taken > 0
                        ? `Updated ${taken} field${taken === 1 ? "" : "s"} on "${detail.title}".`
                        : `Kept the app's values for "${detail.title}".`,
            );
        }
        if (ok) setReview(null);
    };

    if (!open) return null;

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
            onClick={busy ? undefined : onClose}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="perfex-import-title"
                className="bg-surface-modal border border-border-modal rounded-2xl w-full max-w-4xl max-h-[88vh] flex flex-col shadow-2xl"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="flex items-start justify-between gap-4 p-5 border-b border-border-modal">
                    <div className="min-w-0">
                        <h2 id="perfex-import-title" ref={headingRef} tabIndex={-1} className="text-base font-black text-text-primary outline-none">
                            {review ? (review.linkTo ? "Link to existing record" : detail?.mode === "new" ? "Import from Perfex" : "Review differences") : `Import ${noun.many} from Perfex`}
                        </h2>
                        <p className="mt-1 text-xs text-text-secondary">
                            {review
                                ? review.item.title
                                : `Live list of Perfex ${noun.perfex}. ${noun.lands}`}
                        </p>
                    </div>
                    <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded-lg p-1.5 text-text-muted hover:text-text-primary disabled:opacity-50">
                        <X className="h-5 w-5" />
                    </button>
                </div>

                {/* Messages */}
                {(ownedByPerfex || notice) && (
                    <div className="px-5 pt-4 space-y-2">
                        {ownedByPerfex && (
                            <div className="flex gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                                <span>
                                    The scheduled sync still copies all {noun.perfex} from Perfex, so choices made here are overwritten at the next sync.
                                    To make them stick, switch this data to &ldquo;This app&rdquo; under Settings → Data Ownership.
                                </span>
                            </div>
                        )}
                        {notice && (
                            <div
                                role={notice.tone === "error" ? "alert" : "status"}
                                className={cn(
                                    "rounded-xl border p-3 text-xs",
                                    notice.tone === "ok"
                                        ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                                        : "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300",
                                )}
                            >
                                <span className="font-bold">{notice.text}</span>
                                {notice.lines && (
                                    <ul className="mt-1 list-disc pl-4 space-y-0.5">
                                        {notice.lines.map((l) => <li key={l}>{l}</li>)}
                                    </ul>
                                )}
                            </div>
                        )}
                    </div>
                )}

                {review ? (
                    /* ── Review one record ─────────────────────────────── */
                    <>
                        <div className="flex-1 overflow-y-auto p-5 space-y-4">
                            {detailLoading && <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-brand-primary" /></div>}
                            {detailError && <p role="alert" className="text-sm text-rose-500">{detailError}</p>}

                            {detail && detail.mode === "new" && (
                                <>
                                    {review.item.missingCustomer && (
                                        <p className="text-xs text-text-secondary">
                                            Its contract, <span className="font-bold text-text-primary">{review.item.missingCustomer.title}</span>, is not in the app yet and will be imported with it.
                                        </p>
                                    )}
                                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs">
                                        {detail.diffs.map((d) => (
                                            <div key={d.field} className="flex justify-between gap-3 border-b border-border-modal/60 py-1.5">
                                                <dt className="text-text-muted">{fieldLabel(d.field)}</dt>
                                                <dd className="text-text-primary text-right break-all max-w-[60%]">{formatValue(d.perfex)}</dd>
                                            </div>
                                        ))}
                                    </dl>
                                </>
                            )}

                            {detail && detail.mode === "existing" && (
                                <>
                                    <p className="text-xs text-text-secondary">
                                        {differing.length === 0
                                            ? "Perfex and the app hold the same values. Nothing to choose."
                                            : `${differing.length} field${differing.length === 1 ? " differs" : "s differ"}. Choose which value to keep for each; ${matching} other field${matching === 1 ? "" : "s"} already match.`}
                                        {detail.neverReconciled && differing.length > 0 && " This record has not been reviewed before, so the app cannot tell which side changed."}
                                    </p>

                                    {differing.length > 0 && (
                                        <>
                                            <div className="flex flex-wrap gap-2">
                                                <button type="button" onClick={() => setChoices(Object.fromEntries(differing.map((d) => [d.field, "local" as Choice])))} className="rounded-lg ui-card-soft px-3 py-1.5 text-xs font-bold text-text-secondary hover:text-text-primary">
                                                    Keep all app values
                                                </button>
                                                <button type="button" onClick={() => setChoices(Object.fromEntries(differing.map((d) => [d.field, "perfex" as Choice])))} className="rounded-lg ui-card-soft px-3 py-1.5 text-xs font-bold text-text-secondary hover:text-text-primary">
                                                    Use all Perfex values
                                                </button>
                                            </div>

                                            <div className="rounded-xl border border-border-modal overflow-hidden">
                                                <div className="grid grid-cols-[minmax(0,0.7fr)_minmax(0,1fr)_minmax(0,1fr)] gap-3 bg-black/[0.03] dark:bg-white/[0.03] px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-text-muted">
                                                    <span>Field</span><span>In this app</span><span>In Perfex</span>
                                                </div>
                                                {differing.map((d) => {
                                                    const picked = choices[d.field];
                                                    const needs = !picked;
                                                    return (
                                                        <fieldset key={d.field} className={cn("grid grid-cols-[minmax(0,0.7fr)_minmax(0,1fr)_minmax(0,1fr)] gap-3 px-4 py-3 border-t border-border-modal text-xs", needs && "bg-rose-500/[0.06]")}>
                                                            <legend className="sr-only">{fieldLabel(d.field)}</legend>
                                                            <div className="min-w-0">
                                                                <span className="font-bold text-text-primary block break-words">{fieldLabel(d.field)}</span>
                                                                <span className={cn("mt-0.5 block text-[10px]", needs ? "text-rose-500 font-bold" : "text-text-muted")}>
                                                                    {needs ? "Choose one" : d.state === "perfex_changed" ? "Changed in Perfex" : d.state === "local_changed" ? "Changed in this app" : "Changed on both sides"}
                                                                </span>
                                                            </div>
                                                            {(["local", "perfex"] as const).map((side) => (
                                                                <label key={side} className={cn("flex items-start gap-2 rounded-lg border p-2 cursor-pointer min-w-0", picked === side ? "border-brand-primary bg-brand-primary-muted" : "border-border-modal hover:border-text-muted")}>
                                                                    <input
                                                                        type="radio"
                                                                        name={`choice-${d.field}`}
                                                                        className="mt-0.5 accent-[var(--brand-primary)]"
                                                                        checked={picked === side}
                                                                        onChange={() => setChoices((prev) => ({ ...prev, [d.field]: side }))}
                                                                    />
                                                                    <span className="min-w-0">
                                                                        <span className="sr-only">{side === "local" ? "Keep the app value: " : "Use the Perfex value: "}</span>
                                                                        <span className="text-text-primary break-all">{formatValue(side === "local" ? d.local : d.perfex)}</span>
                                                                    </span>
                                                                </label>
                                                            ))}
                                                        </fieldset>
                                                    );
                                                })}
                                            </div>
                                        </>
                                    )}
                                </>
                            )}
                        </div>

                        <div className="flex items-center justify-between gap-3 p-5 border-t border-border-modal">
                            <button type="button" onClick={() => setReview(null)} disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl ui-card-soft px-4 py-2.5 text-sm font-bold text-text-secondary hover:text-text-primary disabled:opacity-60">
                                <ArrowLeft className="h-4 w-4" /> Back to list
                            </button>
                            <div className="flex items-center gap-3">
                                {detail?.mode === "existing" && unanswered.length > 0 && (
                                    <span className="text-xs text-rose-500 font-bold">{unanswered.length} still to choose</span>
                                )}
                                {detail && (detail.mode === "new" || differing.length > 0 || review.linkTo) && (
                                    <button
                                        type="button"
                                        onClick={applyReview}
                                        disabled={busy || (detail.mode === "existing" && unanswered.length > 0)}
                                        className="inline-flex items-center gap-2 rounded-xl bg-brand-primary hover:bg-brand-primary-dark px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                                    >
                                        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                                        {detail.mode === "new" ? "Import" : review.linkTo ? "Link and apply choices" : "Apply choices"}
                                    </button>
                                )}
                            </div>
                        </div>
                    </>
                ) : (
                    /* ── List ──────────────────────────────────────────── */
                    <>
                        <div className="px-5 pt-4 space-y-3">
                            <div className="flex flex-wrap items-center gap-2">
                                <div className="relative flex-1 min-w-[12rem]">
                                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-muted pointer-events-none" />
                                    <input
                                        type="search"
                                        value={search}
                                        onChange={(e) => setSearch(e.target.value)}
                                        placeholder={`Search Perfex ${noun.perfex}…`}
                                        aria-label={`Search Perfex ${noun.perfex}`}
                                        className="w-full pl-9 pr-3 py-2 rounded-xl border border-border-modal bg-bg-input text-sm text-text-primary placeholder:text-text-muted outline-none focus:border-brand-primary"
                                    />
                                </div>
                                <button type="button" onClick={load} disabled={loading || busy} className="inline-flex items-center gap-1.5 rounded-xl ui-card-soft px-3 py-2 text-xs font-bold text-text-secondary hover:text-text-primary disabled:opacity-60">
                                    <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} /> Reload
                                </button>
                            </div>
                            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
                                {FILTERS.filter((f) => f.id === "all" || counts[f.id]).map((f) => (
                                    <button
                                        key={f.id}
                                        type="button"
                                        aria-pressed={filter === f.id}
                                        onClick={() => setFilter(f.id)}
                                        className={cn(
                                            "rounded-full border px-3 py-1 text-[11px] font-bold",
                                            filter === f.id ? "border-brand-primary bg-brand-primary-muted text-brand-primary" : "border-border-modal text-text-secondary hover:text-text-primary",
                                        )}
                                    >
                                        {f.label} <span className="opacity-70">{counts[f.id] || 0}</span>
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="flex-1 overflow-y-auto px-5 py-3">
                            {loading && items.length === 0 && <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-brand-primary" /></div>}
                            {loadError && (
                                <div role="alert" className="rounded-xl border border-rose-500/25 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
                                    {loadError}
                                </div>
                            )}
                            {!loading && !loadError && visible.length === 0 && (
                                <p className="py-12 text-center text-sm text-text-muted">
                                    {items.length === 0 ? `Perfex returned no ${noun.perfex}.` : "No records match this search or filter."}
                                </p>
                            )}

                            {visible.length > 0 && (
                                <>
                                <ul className="divide-y divide-border-modal rounded-xl border border-border-modal">
                                    {selectable.length > 0 && (
                                        <li className="flex items-center gap-3 px-4 py-2 bg-black/[0.03] dark:bg-white/[0.03]">
                                            <input
                                                id="perfex-import-all"
                                                type="checkbox"
                                                className="accent-[var(--brand-primary)]"
                                                checked={allVisibleSelected}
                                                onChange={() => setSelected((prev) => {
                                                    const next = new Set(prev);
                                                    for (const it of selectable) {
                                                        if (allVisibleSelected) next.delete(it.perfexId); else next.add(it.perfexId);
                                                    }
                                                    return next;
                                                })}
                                            />
                                            <label htmlFor="perfex-import-all" className="text-[11px] font-bold text-text-secondary">
                                                Select all {selectable.length} not yet in the app
                                            </label>
                                        </li>
                                    )}
                                    {pages.rows.map((it) => {
                                        const meta = STATUS_META[it.status];
                                        const bulk = canBulkImport(it);
                                        return (
                                            <li key={it.perfexId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                                                <input
                                                    type="checkbox"
                                                    className="accent-[var(--brand-primary)] disabled:opacity-30"
                                                    aria-label={`Select ${it.title}`}
                                                    disabled={!bulk}
                                                    checked={bulk && selected.has(it.perfexId)}
                                                    onChange={() => toggle(it.perfexId)}
                                                />
                                                <div className="min-w-0 flex-1">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <span className="text-sm font-bold text-text-primary truncate">{it.title}</span>
                                                        <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-bold", meta.className)}>{meta.label}</span>
                                                    </div>
                                                    <p className="mt-0.5 text-[11px] text-text-muted">
                                                        Perfex ID {it.perfexId}
                                                        {it.subtitle && ` · ${it.subtitle}`}
                                                        {it.summary && it.summary.conflicts > 0 && ` · ${it.summary.conflicts} to choose`}
                                                        {it.summary && it.summary.updates > 0 && ` · ${it.summary.updates} newer in Perfex`}
                                                        {it.summary && it.summary.localEdits > 0 && ` · ${it.summary.localEdits} edited in app`}
                                                    </p>
                                                    {it.missingCustomer && (
                                                        <p className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-400">
                                                            {it.missingCustomer.needsReview
                                                                ? `Its contract "${it.missingCustomer.title}" may already exist in the app. Import or link that contract first, from the contracts list.`
                                                                : `Its contract "${it.missingCustomer.title}" will be imported with it.`}
                                                        </p>
                                                    )}
                                                    {it.blocked && (
                                                        <p className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-400">{it.blocked}</p>
                                                    )}
                                                    {it.status === "possible_duplicate" && it.candidates && (
                                                        <div className="mt-2 flex flex-wrap items-center gap-2">
                                                            <span className="text-[11px] text-text-secondary">Looks like:</span>
                                                            {it.candidates.map((c) => (
                                                                <button
                                                                    key={c.localId}
                                                                    type="button"
                                                                    onClick={() => setReview({ item: it, linkTo: c })}
                                                                    className="inline-flex items-center gap-1 rounded-lg border border-border-modal px-2 py-1 text-[11px] font-bold text-text-primary hover:border-brand-primary"
                                                                >
                                                                    <Link2 className="h-3 w-3" /> Compare with {c.title} (ID {c.localId})
                                                                </button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="shrink-0">
                                                    {it.status === "in_sync" && !it.summary?.localEdits ? (
                                                        <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-hidden="true" />
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            onClick={() => setReview({ item: it })}
                                                            disabled={!!it.blocked || (it.status === "new" && !!it.missingCustomer?.needsReview)}
                                                            className="rounded-lg ui-card-soft px-3 py-1.5 text-xs font-bold text-text-secondary hover:text-text-primary disabled:opacity-40"
                                                        >
                                                            {it.status === "new" ? "Preview" : it.status === "possible_duplicate" ? "Import as separate" : "Review"}
                                                        </button>
                                                    )}
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ul>
                                <Pagination paged={pages} noun={noun.perfex} className="mt-3" />
                                </>
                            )}
                        </div>

                        <div className="flex items-center justify-between gap-3 p-5 border-t border-border-modal">
                            <span className="text-xs text-text-muted">
                                {selected.size > 0 ? `${selected.size} selected` : "Imports only add records. Nothing is deleted."}
                            </span>
                            <div className="flex items-center gap-2">
                                <button type="button" onClick={onClose} disabled={busy} className="rounded-xl ui-card-soft px-4 py-2.5 text-sm font-bold text-text-secondary hover:text-text-primary disabled:opacity-60">
                                    Close
                                </button>
                                <button
                                    type="button"
                                    onClick={importSelected}
                                    disabled={busy || selected.size === 0}
                                    className="inline-flex items-center gap-2 rounded-xl bg-brand-primary hover:bg-brand-primary-dark px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                                >
                                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                                    Import selected
                                </button>
                            </div>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}

/** The button that opens the import view; drop it into a list header. */
export function PerfexImportButton({ type, onChanged }: { type: PerfexImportType; onChanged?: () => void }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                className="crm-btn crm-btn-secondary"
            >
                <Download className="h-4 w-4" /> Import from Perfex
            </button>
            <PerfexImportModal type={type} open={open} onClose={() => setOpen(false)} onChanged={onChanged} />
        </>
    );
}
