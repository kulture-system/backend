"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, CircleAlert, Clock, Download, FileText, Hourglass, Loader2, MapPin, Pencil, Timer, Undo2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog } from "@/components/crm/Dialog";
import { Pagination, usePaged } from "@/components/crm/Pagination";
import { Select } from "@/components/crm/Select";
import { Stat } from "@/components/crm/Stat";
import { WeekNav, dayLabel } from "@/components/crm/WeekNav";
import { addDays, toZonedParts, weekStartOf, zonedDateKey } from "@/lib/scheduling/time";
import { downloadServiceReportPdf, toServiceReportPdfData } from "@/lib/pdf/serviceReport";

/**
 * Timesheets: the time caregivers recorded on the app's shifts. The office
 * checks it against the schedule, corrects it when needed (with a reason) and
 * approves it. Approved time is what invoices and payroll use.
 */

interface Entry {
    timeEntryId: string; shiftId: string; shiftTitle: string; date: string;
    scheduledStart: string | null; scheduledEnd: string | null; scheduledHours: number;
    clientId: string; clientName: string; staffId: string; staffName: string;
    startAt: string; endAt: string | null; running: boolean; hours: number;
    lateIn: boolean; lateOut: boolean; minutesLateIn: number; minutesLateOut: number;
    note: string; edited: boolean; editedBy: string | null; editReason: string | null;
    approved: boolean; approvedBy: string | null; locked: string | null;
    location: SiteCheck; offSiteOut: boolean; hasReport: boolean;
}
/** Where the caregiver clocked in, against the client's location. */
interface SiteCheck { state: "none" | "unknown" | "on_site" | "off_site"; distanceM: number | null; radiusM: number | null }
interface CareReport {
    report: {
        _id: string; staff_name: string; time_taken: string | null; note: string;
        questionnaire: Array<{ question?: string; answer?: string }>;
        checklist_items: Array<{ id?: string; description?: string; finished?: unknown; type?: string; answer?: string }>;
        customer_signature: { url: string } | null; staff_signature: { url: string } | null;
    };
    shift: { shiftId: string; title: string; date: string };
    client: { clientId: string; name: string };
    clockedIn: string | null; clockedOut: string | null; location: SiteCheck;
}
const ticked = (v: unknown) => v === "1" || v === 1 || v === true;

/** Where the caregiver clocked in. Nothing is shown for a client with no location to check. */
function SitePill({ check }: { check: SiteCheck }) {
    if (check.state === "none") return null;
    if (check.state === "on_site") {
        return <span className="crm-pill crm-pill--green" title={`Clocked in ${check.distanceM} m from the client's location (allowed: ${check.radiusM} m)`}><MapPin className="h-3 w-3" aria-hidden="true" /> On site</span>;
    }
    if (check.state === "off_site") {
        return <span className="crm-pill crm-pill--red" title={`Clocked in ${check.distanceM} m from the client's location (allowed: ${check.radiusM} m)`}><MapPin className="h-3 w-3" aria-hidden="true" /> {check.distanceM} m away</span>;
    }
    return <span className="crm-pill" title="This client has a location, but no position was recorded at clock-in">No position</span>;
}
type View = "pending" | "approved" | "all";
const VIEWS: Array<{ id: View; label: string }> = [
    { id: "pending", label: "To approve" },
    { id: "approved", label: "Approved" },
    { id: "all", label: "All" },
];

/** "9:02 AM" from 'YYYY-MM-DDTHH:mm' (already in the business timezone). */
function clock(local: string | null) {
    if (!local) return "—";
    const [h, m] = local.slice(11, 16).split(":").map(Number);
    return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
const hrs = (n: number) => `${n.toFixed(2)} h`;
/** "7m", "1h 5m". */
const mins = (n: number) => (n < 60 ? `${n}m` : `${Math.floor(n / 60)}h${n % 60 ? ` ${n % 60}m` : ""}`);
/** The current wall-clock time in `tz`, as a datetime-local value. */
function nowIn(tz: string) {
    const p = toZonedParts(new Date(), tz || undefined);
    const two = (n: number) => String(n).padStart(2, "0");
    return `${p.year}-${two(p.month)}-${two(p.day)}T${two(p.hour)}:${two(p.minute)}`;
}

export function TimeEntriesTab() {
    const today = useMemo(() => zonedDateKey(new Date()), []);
    const [weekStart, setWeekStart] = useState(() => weekStartOf(today));
    const [view, setView] = useState<View>("pending");
    const [staffFilter, setStaffFilter] = useState("");
    /** True when the week holds more entries than the server sends at once. */
    const [truncated, setTruncated] = useState(false);
    const [entries, setEntries] = useState<Entry[]>([]);
    const [tz, setTz] = useState("");
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);

    const [editing, setEditing] = useState<Entry | null>(null);
    const [form, setForm] = useState({ startAt: "", endAt: "", reason: "" });
    const [formError, setFormError] = useState<string | null>(null);

    const [reportFor, setReportFor] = useState<Entry | null>(null);
    const [report, setReport] = useState<CareReport | null>(null);
    const [reportError, setReportError] = useState<string | null>(null);
    const [pdfBusy, setPdfBusy] = useState(false);

    const openReport = async (e: Entry) => {
        setReportFor(e);
        setReport(null);
        setReportError(null);
        try {
            const res = await fetch(`/api/admin/time-entries/${e.timeEntryId}`, { cache: "no-store" });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Could not load the care report.");
            setReport(data);
        } catch (err) {
            setReportError(err instanceof Error ? err.message : "Could not load the care report.");
        }
    };

    const downloadReport = async () => {
        if (!report) return;
        setPdfBusy(true);
        setReportError(null);
        try {
            await downloadServiceReportPdf(toServiceReportPdfData(report.report, {
                id: report.shift.shiftId,
                name: report.shift.title || `Visit — ${report.client.name}`,
                project_data: { name: report.client.name },
            }));
        } catch {
            setReportError("Could not create the PDF. Try again.");
        } finally {
            setPdfBusy(false);
        }
    };

    const load = useCallback(async () => {
        setError(null);
        try {
            const res = await fetch(`/api/admin/time-entries?from=${weekStart}&to=${addDays(weekStart, 6)}`, { cache: "no-store" });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Could not load timesheets.");
            setEntries(data.entries || []);
            setTz(data.timezone || "");
            setTruncated(!!data.truncated);
            setSelected(new Set());
        } catch (err) {
            setError(err instanceof Error ? err.message : "Could not load timesheets.");
        } finally {
            setLoading(false);
        }
    }, [weekStart]);

    useEffect(() => { setLoading(true); load(); }, [load]);

    const staffOptions = useMemo(() => {
        const names = new Map(entries.map((e) => [e.staffId, e.staffName]));
        return [{ value: "", label: "All caregivers" }, ...Array.from(names, ([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label))];
    }, [entries]);

    const shown = entries.filter((e) =>
        (!staffFilter || e.staffId === staffFilter)
        && (view === "all" || (view === "approved" ? e.approved : !e.approved)));
    const approvable = shown.filter((e) => !e.approved && !e.running);
    const allPicked = approvable.length > 0 && approvable.every((e) => selected.has(e.timeEntryId));
    const pages = usePaged(shown, `${weekStart}|${staffFilter}|${view}`);

    const stats = useMemo(() => {
        const closed = entries.filter((e) => !e.running);
        return {
            hours: closed.reduce((n, e) => n + e.hours, 0),
            approvedHours: closed.filter((e) => e.approved).reduce((n, e) => n + e.hours, 0),
            pending: closed.filter((e) => !e.approved).length,
            running: entries.length - closed.length,
            late: entries.filter((e) => e.lateIn || e.lateOut).length,
        };
    }, [entries]);

    const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

    const approve = async (ids: string[]) => {
        if (ids.length === 0) return;
        setBusy(true);
        setNotice(null);
        try {
            const res = await fetch("/api/admin/time-entries/approve", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Could not approve.");
            const done = data.approved?.length ?? 0;
            const skipped = data.skipped?.length ?? 0;
            setNotice({ tone: skipped ? "warn" : "ok", text: `Approved ${done} ${done === 1 ? "entry" : "entries"}.${skipped ? ` ${skipped} could not be approved: ${data.skipped[0].reason}` : ""}` });
            await load();
        } catch (err) {
            setNotice({ tone: "warn", text: err instanceof Error ? err.message : "Could not approve." });
        } finally {
            setBusy(false);
        }
    };

    const unapprove = async (e: Entry) => {
        setBusy(true);
        setNotice(null);
        try {
            const res = await fetch(`/api/admin/time-entries/${e.timeEntryId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "unapprove" }) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Could not take back the approval.");
            setNotice({ tone: "ok", text: `Approval taken back for ${e.staffName}, ${dayLabel(e.date)}.` });
            await load();
        } catch (err) {
            setNotice({ tone: "warn", text: err instanceof Error ? err.message : "Could not take back the approval." });
        } finally {
            setBusy(false);
        }
    };

    const openEdit = (e: Entry) => {
        setFormError(null);
        // A forgotten clock-out defaults to the scheduled end, or to now if the shift is not over yet.
        const now = nowIn(tz);
        const fallback = e.scheduledEnd && e.scheduledEnd < now ? e.scheduledEnd : now;
        setForm({ startAt: e.startAt, endAt: e.endAt || fallback, reason: "" });
        setEditing(e);
    };

    const saveEdit = async () => {
        if (!editing) return;
        setBusy(true);
        setFormError(null);
        try {
            const res = await fetch(`/api/admin/time-entries/${editing.timeEntryId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Could not save the times.");
            setEditing(null);
            setNotice({ tone: "ok", text: `Times updated for ${editing.staffName}, ${dayLabel(editing.date)}.` });
            await load();
        } catch (err) {
            setFormError(err instanceof Error ? err.message : "Could not save the times.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Stat icon={Clock} tone="amber" label="Hours recorded" value={stats.hours.toFixed(1)} sub={`${stats.approvedHours.toFixed(1)} approved`} />
                <Stat icon={Hourglass} tone="violet" label="Waiting for approval" value={String(stats.pending)} sub="Finished, not yet approved" />
                <Stat icon={Timer} tone="blue" label="On the clock now" value={String(stats.running)} sub="Clocked in, not out" />
                <Stat icon={CircleAlert} tone="red" label="Late" value={String(stats.late)} sub="Late in or late out" />
            </div>

            <div className="crm-card overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-3 p-4 md:p-5">
                    <WeekNav weekStart={weekStart} today={today} onChange={setWeekStart} />
                    <div className="flex flex-wrap items-center gap-2">
                        <Select ariaLabel="Filter by caregiver" className="min-h-10 w-full py-1.5 sm:w-52" value={staffFilter} onChange={setStaffFilter} options={staffOptions} />
                        <div role="group" aria-label="Show" className="inline-flex overflow-hidden rounded-xl border border-[var(--crm-border-strong)] bg-surface-card">
                            {VIEWS.map((v) => (
                                <button key={v.id} type="button" aria-pressed={view === v.id} onClick={() => setView(v.id)}
                                    className={cn("crm-focus min-h-10 px-3.5 text-sm font-semibold", view === v.id ? "bg-[var(--crm-primary-soft)] text-[var(--crm-accent-text)]" : "text-text-secondary hover:bg-[var(--crm-hover)]")}>
                                    {v.label}
                                </button>
                            ))}
                        </div>
                        <button type="button" className="crm-btn crm-btn-primary" disabled={busy || selected.size === 0} onClick={() => approve([...selected])}>
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Approve{selected.size > 0 ? ` ${selected.size}` : ""}
                        </button>
                    </div>
                </div>

                {notice && (
                    <p role="status" className={cn("mx-4 mb-4 rounded-xl px-4 py-2.5 text-sm md:mx-5", notice.tone === "ok" ? "bg-[var(--crm-green-soft)] text-[var(--crm-green)]" : "bg-[var(--crm-amber-soft)] text-[var(--crm-amber)]")}>
                        {notice.text}
                    </p>
                )}
                {loading && <div className="flex justify-center border-t border-[var(--crm-border)] py-20"><Loader2 className="h-7 w-7 animate-spin text-[var(--crm-accent-text)]" /></div>}
                {error && <p role="alert" className="border-t border-[var(--crm-border)] p-5 text-sm text-[var(--crm-red)]">{error}</p>}

                {truncated && !loading && !error && (
                    <p role="status" className="border-t border-[var(--crm-border)] bg-[var(--crm-amber-soft)] px-5 py-3 text-sm text-[var(--crm-amber)]">
                        This week has more than 1,000 entries. Only the 1,000 most recent are loaded, and the totals above cover those.
                    </p>
                )}
                {!loading && !error && (shown.length === 0 ? (
                    <div className="flex flex-col items-center border-t border-[var(--crm-border)] px-6 py-14 text-center">
                        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--crm-primary-soft)] text-[var(--crm-accent-text)]"><Clock className="h-5 w-5" /></div>
                        <h3 className="mt-4 text-base font-semibold text-text-primary">
                            {entries.length === 0 ? "No time recorded this week" : view === "pending" ? "Nothing waiting for approval" : "No entries match"}
                        </h3>
                        <p className="mt-1 max-w-md text-sm text-text-muted">
                            {entries.length === 0
                                ? "Time appears here when a caregiver clocks in to a shift from the mobile app."
                                : "Try another week, caregiver or view."}
                        </p>
                    </div>
                ) : (
                    <>
                    <div className="overflow-x-auto border-t border-[var(--crm-border)]">
                        <table className="crm-rows w-full min-w-[1040px] text-left text-[15px]">
                            <thead className="border-b border-[var(--crm-border)]">
                                <tr>
                                    <th scope="col" className="w-12 px-5 py-3">
                                        <input type="checkbox" aria-label={pages.pageCount > 1 ? `Select all ${approvable.length} that can be approved, on every page` : "Select all that can be approved"} className="h-4 w-4 accent-[var(--crm-primary-hover)]"
                                            checked={allPicked} disabled={approvable.length === 0}
                                            onChange={(e) => setSelected(e.target.checked ? new Set(approvable.map((x) => x.timeEntryId)) : new Set())} />
                                    </th>
                                    {["Caregiver", "Client", "Scheduled", "Clocked", "Hours", "Status", ""].map((h) => (
                                        <th key={h} scope="col" aria-label={h || "Actions"} className="px-4 py-3">{h}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--crm-border)]">
                                {pages.rows.map((e) => {
                                    const diff = e.running ? 0 : e.hours - e.scheduledHours;
                                    return (
                                        <tr key={e.timeEntryId}>
                                            <td className="px-5 py-3.5">
                                                {!e.approved && !e.running && (
                                                    <input type="checkbox" aria-label={`Select ${e.staffName}, ${dayLabel(e.date)}`} className="h-4 w-4 accent-[var(--crm-primary-hover)]"
                                                        checked={selected.has(e.timeEntryId)} onChange={() => toggle(e.timeEntryId)} />
                                                )}
                                            </td>
                                            <td className="px-4 py-3.5">
                                                <p className="font-semibold text-text-primary">{e.staffName}</p>
                                                <p className="text-xs text-text-muted">{e.timeEntryId}</p>
                                            </td>
                                            <td className="px-4 py-3.5 text-text-secondary">
                                                <p>{e.clientName}</p>
                                                <p className="text-xs text-text-muted">{e.shiftTitle || e.shiftId}</p>
                                            </td>
                                            <td className="whitespace-nowrap px-4 py-3.5 text-text-secondary">
                                                <p>{dayLabel(e.date)}</p>
                                                <p className="text-xs text-text-muted">{clock(e.scheduledStart)} – {clock(e.scheduledEnd)}</p>
                                            </td>
                                            <td className="whitespace-nowrap px-4 py-3.5 text-text-secondary">
                                                <p className="tabular-nums">{clock(e.startAt)} – {e.running ? "now" : clock(e.endAt)}</p>
                                                <div className="mt-1 flex flex-wrap gap-1">
                                                    {e.lateIn && <span className="crm-pill crm-pill--red" title={`Clocked in ${e.minutesLateIn} min after the start`}>Late in {mins(e.minutesLateIn)}</span>}
                                                    {e.lateOut && <span className="crm-pill crm-pill--amber" title={`Clocked out ${e.minutesLateOut} min after the end`}>Late out {mins(e.minutesLateOut)}</span>}
                                                    <SitePill check={e.location} />
                                                    {e.offSiteOut && <span className="crm-pill crm-pill--amber" title="The caregiver clocked out away from the client's location and gave a reason. Open the report to read it.">Off-site clock-out</span>}
                                                    {e.edited && <span className="crm-pill crm-pill--violet" title={`Changed by ${e.editedBy}: ${e.editReason}`}>Edited</span>}
                                                </div>
                                            </td>
                                            <td className="whitespace-nowrap px-4 py-3.5 tabular-nums">
                                                <p className="font-semibold text-text-primary">{hrs(e.hours)}</p>
                                                <p className={cn("text-xs", Math.abs(diff) >= 0.25 ? "text-[var(--crm-amber)]" : "text-text-muted")}>
                                                    {e.running ? "so far" : `${diff >= 0 ? "+" : "−"}${Math.abs(diff).toFixed(2)} vs ${e.scheduledHours.toFixed(2)}`}
                                                </p>
                                            </td>
                                            <td className="px-4 py-3.5">
                                                <span className={cn("crm-pill", e.running ? "crm-pill--blue" : e.approved ? "crm-pill--green" : "crm-pill--amber")}>
                                                    {e.running ? "On the clock" : e.approved ? "Approved" : "To approve"}
                                                </span>
                                            </td>
                                            <td className="whitespace-nowrap px-4 py-3.5 text-right">
                                                {e.hasReport && (
                                                    <button type="button" className="crm-btn crm-btn-ghost mr-1" onClick={() => openReport(e)} aria-label={`Care report from ${e.staffName}, ${dayLabel(e.date)}`}>
                                                        <FileText className="h-3.5 w-3.5" /> Report
                                                    </button>
                                                )}
                                                {e.locked ? (
                                                    <span className="text-xs text-text-muted" title={e.locked}>Locked</span>
                                                ) : e.approved ? (
                                                    <button type="button" className="crm-btn crm-btn-ghost" disabled={busy} onClick={() => unapprove(e)} aria-label={`Take back approval for ${e.staffName}, ${dayLabel(e.date)}`}>
                                                        <Undo2 className="h-3.5 w-3.5" /> Undo
                                                    </button>
                                                ) : (
                                                    <div className="inline-flex gap-1">
                                                        <button type="button" className="crm-btn crm-btn-ghost" onClick={() => openEdit(e)} aria-label={`${e.running ? "Set clock-out" : "Edit times"} for ${e.staffName}, ${dayLabel(e.date)}`}>
                                                            <Pencil className="h-3.5 w-3.5" /> {e.running ? "Clock out" : "Edit"}
                                                        </button>
                                                        {!e.running && (
                                                            <button type="button" className="crm-btn crm-btn-secondary" disabled={busy} onClick={() => approve([e.timeEntryId])} aria-label={`Approve ${e.staffName}, ${dayLabel(e.date)}`}>
                                                                <Check className="h-3.5 w-3.5" /> Approve
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    <Pagination paged={pages} noun="entries" className="border-t border-[var(--crm-border)] px-4 py-3 md:px-5" />
                    </>
                ))}
                {tz && !loading && <p className="border-t border-[var(--crm-border)] px-5 py-3 text-right text-xs text-text-muted">Times in {tz}</p>}
            </div>

            <Dialog
                open={!!editing}
                busy={busy}
                onClose={() => setEditing(null)}
                title={editing?.running ? "Set clock-out time" : "Edit recorded time"}
                description={editing ? `${editing.staffName} · ${editing.clientName} · scheduled ${dayLabel(editing.date)}, ${clock(editing.scheduledStart)} – ${clock(editing.scheduledEnd)}` : undefined}
                footer={(
                    <>
                        <button type="button" className="crm-btn crm-btn-secondary" onClick={() => setEditing(null)} disabled={busy}>Cancel</button>
                        <button type="button" className="crm-btn crm-btn-primary" onClick={saveEdit} disabled={busy || !form.startAt || !form.endAt || !form.reason.trim()}>
                            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save times
                        </button>
                    </>
                )}
            >
                <div className="grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2">
                    <div>
                        <label htmlFor="te-start" className="crm-label">Clocked in</label>
                        <input id="te-start" type="datetime-local" className="crm-input" value={form.startAt} onChange={(e) => setForm((f) => ({ ...f, startAt: e.target.value }))} />
                    </div>
                    <div>
                        <label htmlFor="te-end" className="crm-label">Clocked out</label>
                        <input id="te-end" type="datetime-local" className="crm-input" value={form.endAt} onChange={(e) => setForm((f) => ({ ...f, endAt: e.target.value }))} />
                    </div>
                    <div className="sm:col-span-2">
                        <label htmlFor="te-reason" className="crm-label">Reason for the change</label>
                        <textarea id="te-reason" rows={3} className="crm-input" placeholder="e.g. Forgot to clock out; client confirmed she left at 1:00 PM" value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} />
                        <p className="crm-hint">Kept with the entry, along with who changed it.</p>
                    </div>
                    {formError && <p role="alert" className="rounded-xl bg-[var(--crm-red-soft)] px-3.5 py-2.5 text-sm text-[var(--crm-red)] sm:col-span-2">{formError}</p>}
                </div>
            </Dialog>

            <Dialog
                open={!!reportFor}
                size="lg"
                busy={pdfBusy}
                onClose={() => setReportFor(null)}
                title="Care report"
                description={reportFor ? `${reportFor.staffName} · ${reportFor.clientName} · ${dayLabel(reportFor.date)}, ${clock(reportFor.startAt)} – ${clock(reportFor.endAt)}` : undefined}
                footer={(
                    <>
                        <button type="button" className="crm-btn crm-btn-secondary" onClick={() => setReportFor(null)} disabled={pdfBusy}>Close</button>
                        <button type="button" className="crm-btn crm-btn-primary" onClick={downloadReport} disabled={!report || pdfBusy}>
                            {pdfBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download PDF
                        </button>
                    </>
                )}
            >
                {reportError && <p role="alert" className="mb-4 rounded-xl bg-[var(--crm-red-soft)] px-3.5 py-2.5 text-sm text-[var(--crm-red)]">{reportError}</p>}
                {!report && !reportError && <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-[var(--crm-accent-text)]" /></div>}
                {report && (
                    <div className="space-y-6 text-[15px]">
                        <section aria-label="Clock-in location" className="flex flex-wrap items-center gap-2 text-sm text-text-secondary">
                            <SitePill check={report.location} />
                            <span>
                                {report.location.state === "none" && "This client has no location set, so clock-in was not checked against a place."}
                                {report.location.state === "unknown" && "No position was recorded at clock-in."}
                                {(report.location.state === "on_site" || report.location.state === "off_site")
                                    && `Clocked in ${report.location.distanceM} m from the client's location (allowed: ${report.location.radiusM} m).`}
                            </span>
                        </section>

                        {report.report.note.trim() && (
                            <section>
                                <h3 className="crm-label">Shift notes</h3>
                                <p className="whitespace-pre-wrap text-text-primary">{report.report.note}</p>
                            </section>
                        )}

                        {report.report.checklist_items.length > 0 && (
                            <section>
                                <h3 className="crm-label">Checklist</h3>
                                <ul className="space-y-1.5">
                                    {report.report.checklist_items.map((c, i) => (
                                        <li key={c.id ?? i} className="flex items-start gap-2">
                                            {c.type === "text" ? (
                                                // An item answered in writing: the answer is the record.
                                                <>
                                                    <span className={cn("crm-pill shrink-0", c.answer ? "crm-pill--green" : "crm-pill--amber")}>{c.answer ? "Answered" : "No answer"}</span>
                                                    <span className="min-w-0 text-text-primary">
                                                        {c.description}
                                                        {c.answer && <span className="mt-0.5 block whitespace-pre-wrap font-semibold [overflow-wrap:anywhere]">{c.answer}</span>}
                                                    </span>
                                                </>
                                            ) : (
                                                <>
                                                    <span className={cn("crm-pill shrink-0", ticked(c.finished) ? "crm-pill--green" : "crm-pill--amber")}>{ticked(c.finished) ? "Done" : "Not done"}</span>
                                                    <span className="text-text-primary">{c.description}</span>
                                                </>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        )}

                        {report.report.questionnaire.length > 0 && (
                            <section>
                                <h3 className="crm-label">Clinical questions</h3>
                                <dl className="divide-y divide-[var(--crm-border)]">
                                    {report.report.questionnaire.map((q, i) => (
                                        <div key={i} className="py-2.5">
                                            <dt className="text-sm text-text-muted">{q.question}</dt>
                                            <dd className="mt-0.5 whitespace-pre-wrap text-text-primary">{q.answer || "—"}</dd>
                                        </div>
                                    ))}
                                </dl>
                            </section>
                        )}

                        <section>
                            <h3 className="crm-label">Signatures</h3>
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                {([["Caregiver", report.report.staff_signature], ["Client", report.report.customer_signature]] as const).map(([who, sig]) => (
                                    <figure key={who} className="rounded-xl border border-[var(--crm-border)] p-3">
                                        <figcaption className="text-xs text-text-muted">{who}</figcaption>
                                        {sig
                                            // eslint-disable-next-line @next/next/no-img-element -- a signature image from the upload store, shown as filed
                                            ? <img src={sig.url} alt={`${who} signature`} className="mt-2 h-20 max-w-full rounded bg-white object-contain" />
                                            : <p className="mt-2 text-sm text-text-muted">Not signed</p>}
                                    </figure>
                                ))}
                            </div>
                        </section>
                    </div>
                )}
            </Dialog>
        </div>
    );
}
