"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Banknote, Ban, Clock, Download, Loader2, Lock, TrendingUp, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog } from "@/components/crm/Dialog";
import { Pagination, usePaged } from "@/components/crm/Pagination";
import { Stat } from "@/components/crm/Stat";
import { dayLabel } from "@/components/crm/WeekNav";
import { addDays, weekStartOf, zonedDateKey } from "@/lib/scheduling/time";
import { formatCents } from "@/lib/billing/invoice";
import { OVERTIME_MULTIPLIER, WEEKLY_REGULAR_HOURS, payrollDetailCsv, payrollSummaryCsv, type PayItem, type PayRow, type PayrollDraft } from "@/lib/billing/payroll";

/**
 * Payroll: each caregiver's approved hours for a pay period, split into
 * regular and overtime, with gross pay. The office reviews it, exports it for
 * the payroll provider, and finalizes the period so the same time is never
 * paid twice. No tax is calculated here.
 */

interface Preview extends PayrollDraft {
    from: string; to: string;
    leftOut: { notApproved: number; running: number; alreadyPaid: number };
    overtime: { multiplier: number };
}
interface Run {
    payrollRunId: string; from: string; to: string; totals: PayrollDraft["totals"]; caregivers: number;
    createdBy: string; createdAt: string; voided: boolean; voidedBy: string | null; voidReason: string | null;
    rows?: PayRow[]; items?: PayItem[];
}

const hrs = (n: number) => n.toFixed(2);
const period = (from: string, to: string) => `${dayLabel(from)} – ${dayLabel(to)}, ${to.slice(0, 4)}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function download(name: string, csv: string) {
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { cache: "no-store", ...init, headers: init?.body ? { "Content-Type": "application/json" } : undefined });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Something went wrong.");
    return data as T;
}

export function PayrollTab() {
    const today = useMemo(() => zonedDateKey(new Date()), []);
    const presets = useMemo(() => {
        const thisWeek = weekStartOf(today);
        return [
            { label: "Last week", from: addDays(thisWeek, -7), to: addDays(thisWeek, -1) },
            { label: "Last 2 weeks", from: addDays(thisWeek, -14), to: addDays(thisWeek, -1) },
            { label: "This week", from: thisWeek, to: addDays(thisWeek, 6) },
        ];
    }, [today]);
    const [from, setFrom] = useState(presets[0].from);
    const [to, setTo] = useState(presets[0].to);
    const [preview, setPreview] = useState<Preview | null>(null);
    const [runs, setRuns] = useState<Run[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const [voiding, setVoiding] = useState<Run | null>(null);
    const [voidReason, setVoidReason] = useState("");
    const [dialogError, setDialogError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setError(null);
        if (!from || !to) { setPreview(null); setLoading(false); return; }
        try {
            const [p, r] = await Promise.all([
                api<Preview>(`/api/admin/payroll?from=${from}&to=${to}`),
                api<{ runs: Run[] }>("/api/admin/payroll/runs"),
            ]);
            setPreview(p);
            setRuns(r.runs);
        } catch (err) {
            setPreview(null);
            setError(err instanceof Error ? err.message : "Could not load payroll.");
        } finally {
            setLoading(false);
        }
    }, [from, to]);

    useEffect(() => { setLoading(true); load(); }, [load]);

    const finalize = async () => {
        setBusy(true);
        setDialogError(null);
        try {
            const { run } = await api<{ run: Run }>("/api/admin/payroll/runs", { method: "POST", body: JSON.stringify({ from, to }) });
            setConfirming(false);
            setNotice(`${run.payrollRunId} finalized: ${hrs(run.totals.totalHours)} hours, ${formatCents(run.totals.grossCents)} gross. Its time entries are now locked.`);
            await load();
        } catch (err) {
            setDialogError(err instanceof Error ? err.message : "Could not finalize the pay period.");
        } finally {
            setBusy(false);
        }
    };

    const voidRun = async () => {
        if (!voiding) return;
        setBusy(true);
        setDialogError(null);
        try {
            await api(`/api/admin/payroll/runs/${voiding.payrollRunId}`, { method: "PATCH", body: JSON.stringify({ action: "void", reason: voidReason }) });
            setNotice(`${voiding.payrollRunId} voided. Its time can be corrected and paid again.`);
            setVoiding(null);
            await load();
        } catch (err) {
            setDialogError(err instanceof Error ? err.message : "Could not void the run.");
        } finally {
            setBusy(false);
        }
    };

    const exportRun = async (run: Run, detail: boolean) => {
        setError(null);
        try {
            const { run: full } = await api<{ run: Run }>(`/api/admin/payroll/runs/${run.payrollRunId}`);
            const rows = full.rows ?? [];
            download(`payroll-${run.payrollRunId}${detail ? "-detail" : ""}.csv`, detail ? payrollDetailCsv(full.items ?? [], rows) : payrollSummaryCsv(rows, run.from, run.to));
        } catch (err) {
            setError(err instanceof Error ? err.message : "Could not export the run.");
        }
    };

    const t = preview?.totals;
    const rows = preview?.rows ?? [];
    const rowPages = usePaged(rows, `${from}|${to}`);
    const runPages = usePaged(runs);
    const left = preview?.leftOut;
    const th = "whitespace-nowrap px-4 py-3";
    const num = "whitespace-nowrap px-4 py-3.5 text-right tabular-nums";

    return (
        <div className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Stat icon={Banknote} tone="green" label="Gross pay" value={formatCents(t?.grossCents ?? 0)} sub="Before tax and deductions" />
                <Stat icon={Clock} tone="amber" label="Hours to pay" value={(t?.totalHours ?? 0).toFixed(1)} sub={`${(t?.regularHours ?? 0).toFixed(1)} regular`} />
                <Stat icon={TrendingUp} tone="red" label="Overtime hours" value={(t?.overtimeHours ?? 0).toFixed(1)} sub={`Over ${WEEKLY_REGULAR_HOURS} h in a week, paid at ${preview?.overtime.multiplier ?? OVERTIME_MULTIPLIER}×`} />
                <Stat icon={Users} tone="blue" label="Caregivers" value={String(rows.length)} sub="With approved, unpaid time" />
            </div>

            <section className="crm-card overflow-hidden" aria-labelledby="pay-period-heading">
                <div className="flex flex-wrap items-end justify-between gap-4 p-4 md:p-5">
                    <div className="flex flex-wrap items-end gap-3">
                        <h2 id="pay-period-heading" className="sr-only">Pay period</h2>
                        <div>
                            <label htmlFor="pay-from" className="crm-label">Period starts</label>
                            <input id="pay-from" type="date" className="crm-input" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
                        </div>
                        <div>
                            <label htmlFor="pay-to" className="crm-label">Period ends</label>
                            <input id="pay-to" type="date" className="crm-input" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
                        </div>
                        <div role="group" aria-label="Quick periods" className="flex flex-wrap gap-1">
                            {presets.map((p) => (
                                <button key={p.label} type="button" aria-pressed={from === p.from && to === p.to} onClick={() => { setFrom(p.from); setTo(p.to); }}
                                    className={cn("crm-btn", from === p.from && to === p.to ? "crm-btn-secondary" : "crm-btn-ghost")}>
                                    {p.label}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <button type="button" className="crm-btn crm-btn-secondary" disabled={rows.length === 0} onClick={() => preview && download(`payroll-${from}-to-${to}.csv`, payrollSummaryCsv(preview.rows, from, to))}>
                            <Download className="h-4 w-4" /> Export CSV
                        </button>
                        <button type="button" className="crm-btn crm-btn-secondary" disabled={rows.length === 0} onClick={() => preview && download(`payroll-${from}-to-${to}-detail.csv`, payrollDetailCsv(preview.items, preview.rows))}>
                            <Download className="h-4 w-4" /> Entry detail
                        </button>
                        <button type="button" className="crm-btn crm-btn-primary" disabled={rows.length === 0 || busy} onClick={() => { setDialogError(null); setConfirming(true); }}>
                            <Lock className="h-4 w-4" /> Finalize pay period
                        </button>
                    </div>
                </div>

                {notice && <p role="status" className="mx-4 mb-4 rounded-xl bg-[var(--crm-green-soft)] px-4 py-2.5 text-sm text-[var(--crm-green)] md:mx-5">{notice}</p>}
                {!loading && left && (left.notApproved > 0 || left.running > 0 || (t?.unratedHours ?? 0) > 0) && (
                    <ul className="mx-4 mb-4 space-y-1 rounded-xl bg-[var(--crm-amber-soft)] px-4 py-2.5 text-sm text-[var(--crm-amber)] md:mx-5">
                        {left.notApproved > 0 && <li>{plural(left.notApproved, "entry in this period is", "entries in this period are")} not approved yet and not included. Approve that time in Timesheets first.</li>}
                        {left.running > 0 && <li>{plural(left.running, "caregiver is", "caregivers are")} still clocked in; that time is not included.</li>}
                        {(t?.unratedHours ?? 0) > 0 && <li>{hrs(t!.unratedHours)} hours have no pay rate (none on the shift, its task or the caregiver), so they add nothing to gross pay.</li>}
                    </ul>
                )}
                {loading && <div className="flex justify-center border-t border-[var(--crm-border)] py-20"><Loader2 className="h-7 w-7 animate-spin text-[var(--crm-accent-text)]" /></div>}
                {error && <p role="alert" className="border-t border-[var(--crm-border)] p-5 text-sm text-[var(--crm-red)]">{error}</p>}

                {!loading && !error && (rows.length === 0 ? (
                    <div className="flex flex-col items-center border-t border-[var(--crm-border)] px-6 py-14 text-center">
                        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--crm-primary-soft)] text-[var(--crm-accent-text)]"><Banknote className="h-5 w-5" /></div>
                        <h3 className="mt-4 text-base font-semibold text-text-primary">Nothing to pay in this period</h3>
                        <p className="mt-1 max-w-md text-sm text-text-muted">
                            {left && left.alreadyPaid > 0
                                ? `${plural(left.alreadyPaid, "entry", "entries")} in this period ${left.alreadyPaid === 1 ? "is" : "are"} already in a payroll run.`
                                : "Approved time appears here once it is approved in Timesheets."}
                        </p>
                    </div>
                ) : (
                    <>
                    <div className="overflow-x-auto border-t border-[var(--crm-border)]">
                        <table className="crm-rows w-full min-w-[820px] text-left text-[15px]">
                            <caption className="sr-only">Hours and gross pay per caregiver, {period(from, to)}</caption>
                            <thead className="border-b border-[var(--crm-border)]">
                                <tr>
                                    <th scope="col" className="px-5 py-3">Caregiver</th>
                                    {["Entries", "Regular", "Overtime", "Total hours", "Hourly rate", "Gross pay"].map((h) => <th key={h} scope="col" className={cn(th, "text-right")}>{h}</th>)}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--crm-border)]">
                                {rowPages.rows.map((r) => (
                                    <tr key={r.staffId}>
                                        <th scope="row" className="px-5 py-3.5 font-semibold text-text-primary">
                                            {r.staffName}
                                            {r.unratedHours > 0 && <span className="crm-pill crm-pill--amber ml-2" title={`${hrs(r.unratedHours)} hours have no pay rate`}>No pay rate</span>}
                                        </th>
                                        <td className={cn(num, "text-text-secondary")}>{r.entries}</td>
                                        <td className={cn(num, "text-text-secondary")}>{hrs(r.regularHours)}</td>
                                        <td className={cn(num, r.overtimeHours > 0 ? "font-semibold text-[var(--crm-red)]" : "text-text-muted")}>{hrs(r.overtimeHours)}</td>
                                        <td className={cn(num, "font-semibold text-text-primary")}>{hrs(r.totalHours)}</td>
                                        <td className={cn(num, "text-text-secondary")}>{r.rateCents !== null ? formatCents(r.rateCents) : r.unratedHours === r.totalHours ? "—" : "Varies"}</td>
                                        <td className={cn(num, "font-semibold text-text-primary")}>{formatCents(r.grossCents)}</td>
                                    </tr>
                                ))}
                            </tbody>
                            <tfoot className="border-t border-[var(--crm-border-strong)] font-semibold text-text-primary">
                                <tr>
                                    <th scope="row" className="px-5 py-3.5">Total</th>
                                    <td className={num}>{preview!.items.length}</td>
                                    <td className={num}>{hrs(t!.regularHours)}</td>
                                    <td className={num}>{hrs(t!.overtimeHours)}</td>
                                    <td className={num}>{hrs(t!.totalHours)}</td>
                                    <td className={num} />
                                    <td className={num}>{formatCents(t!.grossCents)}</td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                    <Pagination paged={rowPages} noun="caregivers" className="border-t border-[var(--crm-border)] px-4 py-3 md:px-5" />
                    </>
                ))}
            </section>

            {runs.length > 0 && (
                <section className="crm-card overflow-hidden" aria-labelledby="runs-heading">
                    <h2 id="runs-heading" className="p-4 text-base font-semibold text-text-primary md:p-5">Finalized pay periods</h2>
                    <div className="overflow-x-auto border-t border-[var(--crm-border)]">
                        <table className="crm-rows w-full min-w-[860px] text-left text-[15px]">
                            <thead className="border-b border-[var(--crm-border)]">
                                <tr>
                                    <th scope="col" className="px-5 py-3">Run</th>
                                    <th scope="col" className={th}>Period</th>
                                    {["Caregivers", "Hours", "Overtime", "Gross pay"].map((h) => <th key={h} scope="col" className={cn(th, "text-right")}>{h}</th>)}
                                    <th scope="col" className={th}>Status</th>
                                    <th scope="col" className={th}><span className="sr-only">Actions</span></th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--crm-border)]">
                                {runPages.rows.map((r) => (
                                    <tr key={r.payrollRunId} className={r.voided ? "text-text-muted" : undefined}>
                                        <th scope="row" className="px-5 py-3.5 font-semibold text-text-primary">
                                            {r.payrollRunId}
                                            <p className="text-xs font-normal text-text-muted">{new Date(r.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} · {r.createdBy}</p>
                                        </th>
                                        <td className="whitespace-nowrap px-4 py-3.5 text-text-secondary">{period(r.from, r.to)}</td>
                                        <td className={cn(num, "text-text-secondary")}>{r.caregivers}</td>
                                        <td className={cn(num, "text-text-secondary")}>{hrs(r.totals.totalHours)}</td>
                                        <td className={cn(num, "text-text-secondary")}>{hrs(r.totals.overtimeHours)}</td>
                                        <td className={cn(num, "font-semibold text-text-primary")}>{formatCents(r.totals.grossCents)}</td>
                                        <td className="px-4 py-3.5">
                                            <span className={cn("crm-pill", r.voided ? "crm-pill--red" : "crm-pill--green")} title={r.voided ? `${r.voidedBy}: ${r.voidReason}` : undefined}>{r.voided ? "Void" : "Finalized"}</span>
                                        </td>
                                        <td className="whitespace-nowrap px-4 py-3.5 text-right">
                                            <div className="inline-flex gap-1">
                                                <button type="button" className="crm-btn crm-btn-ghost" onClick={() => exportRun(r, false)} aria-label={`Export ${r.payrollRunId} as CSV`}><Download className="h-3.5 w-3.5" /> CSV</button>
                                                <button type="button" className="crm-btn crm-btn-ghost" onClick={() => exportRun(r, true)} aria-label={`Export ${r.payrollRunId} entry detail as CSV`}><Download className="h-3.5 w-3.5" /> Detail</button>
                                                {!r.voided && (
                                                    <button type="button" className="crm-btn crm-btn-ghost" onClick={() => { setVoidReason(""); setDialogError(null); setVoiding(r); }} aria-label={`Void ${r.payrollRunId}`}><Ban className="h-3.5 w-3.5" /> Void</button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <Pagination paged={runPages} noun="pay periods" className="border-t border-[var(--crm-border)] px-4 py-3 md:px-5" />
                </section>
            )}

            <Dialog
                open={confirming}
                busy={busy}
                onClose={() => setConfirming(false)}
                title="Finalize this pay period?"
                description={`${period(from, to)} · ${plural(rows.length, "caregiver", "caregivers")} · ${hrs(t?.totalHours ?? 0)} hours · ${formatCents(t?.grossCents ?? 0)} gross`}
                footer={(
                    <>
                        <button type="button" className="crm-btn crm-btn-secondary" onClick={() => setConfirming(false)} disabled={busy}>Cancel</button>
                        <button type="button" className="crm-btn crm-btn-primary" onClick={finalize} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Finalize</button>
                    </>
                )}
            >
                <div className="space-y-3 text-[15px] text-text-secondary">
                    <p>The totals are saved as they are now and the time entries are locked, so they cannot be edited or paid again. A run made by mistake can be voided.</p>
                    {(t?.unratedHours ?? 0) > 0 && <p className="rounded-xl bg-[var(--crm-amber-soft)] px-3.5 py-2.5 text-sm text-[var(--crm-amber)]">{hrs(t!.unratedHours)} hours have no pay rate and will be finalized with no pay. Set the rate first if that is not intended.</p>}
                    {dialogError && <p role="alert" className="rounded-xl bg-[var(--crm-red-soft)] px-3.5 py-2.5 text-sm text-[var(--crm-red)]">{dialogError}</p>}
                </div>
            </Dialog>

            <Dialog
                open={!!voiding}
                busy={busy}
                onClose={() => setVoiding(null)}
                title={`Void ${voiding?.payrollRunId ?? "run"}?`}
                description={voiding ? `${period(voiding.from, voiding.to)} · ${formatCents(voiding.totals.grossCents)} gross` : undefined}
                footer={(
                    <>
                        <button type="button" className="crm-btn crm-btn-secondary" onClick={() => setVoiding(null)} disabled={busy}>Cancel</button>
                        <button type="button" className="crm-btn crm-btn-danger" onClick={voidRun} disabled={busy || !voidReason.trim()}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Void run</button>
                    </>
                )}
            >
                <div className="space-y-4">
                    <p className="text-[15px] text-text-secondary">Its time entries are released: they can be corrected and included in another run. The voided run stays on record.</p>
                    <div>
                        <label htmlFor="run-void-reason" className="crm-label">Reason</label>
                        <input id="run-void-reason" className="crm-input" value={voidReason} onChange={(e) => setVoidReason(e.target.value)} />
                    </div>
                    {dialogError && <p role="alert" className="rounded-xl bg-[var(--crm-red-soft)] px-3.5 py-2.5 text-sm text-[var(--crm-red)]">{dialogError}</p>}
                </div>
            </Dialog>
        </div>
    );
}
