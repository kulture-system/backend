"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarPlus, ChevronLeft, ChevronRight, Loader2, Repeat } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog } from "@/components/crm/Dialog";
import { addDays, toZonedParts, weekStartOf, zonedDateKey } from "@/lib/scheduling/time";

/**
 * Week view of the app's own shifts (SH-…): who is where, and when. Create
 * one-off or weekly recurring shifts, reassign, cancel and verify. Overtime
 * (over 40 scheduled hours in a week) and double-booking are refused by the
 * server until the scheduler confirms, so the warning is shown here first.
 */

type Status = "unassigned" | "scheduled" | "in_progress" | "missed" | "complete" | "verified" | "cancelled";

interface Shift {
    shiftId: string; clientId: string; seriesId: string | null; date: string; shiftStart: string; shiftEnd: string; hours: number;
    caregiverIds: string[]; followerIds: string[]; title: string; notes: string;
    checklist: Array<{ id: string; description: string; done: boolean }>;
    billRateCents: number | null; payRateCents: number | null;
    status: Status; statusLabel: string; lateIn?: boolean; lateOut?: boolean; overdueClockIn: boolean;
    clockedInAt: string | null; clockedOutAt: string | null; cancelReason: string | null; locked: boolean;
}
interface ClientRow { clientId: string; name: string; status: string }
interface StaffRow { staffid: string; firstname?: string; lastname?: string; active?: string | number | boolean }
interface Issues {
    overtime: Array<{ caregiverId: string; week: string; existingHours: number; projectedHours: number; limit: number }>;
    doubleBooked: Array<{ caregiverId: string; shiftId: string; otherShiftId: string; date: string }>;
}

interface Form {
    clientId: string; date: string; startTime: string; endTime: string;
    caregiverIds: string[]; followerIds: string[];
    title: string; notes: string; checklist: string; billRate: string; payRate: string;
    repeat: boolean; weekdays: number[]; intervalWeeks: string; endDate: string;
    scope: "one" | "following";
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKLY_LIMIT = 40;

// Status is never colour alone: every pill carries its text label.
const STATUS_STYLE: Record<Status, string> = {
    unassigned: "crm-pill--amber",
    scheduled: "crm-pill--blue",
    in_progress: "crm-pill--blue",
    missed: "crm-pill--red",
    complete: "crm-pill--green",
    verified: "crm-pill--green",
    cancelled: "line-through opacity-60",
};

// A coloured left edge lets a week be scanned by status; the pill names it.
const STATUS_EDGE: Record<Status, string> = {
    unassigned: "border-l-[var(--crm-amber)]",
    scheduled: "border-l-[var(--crm-primary)]",
    in_progress: "border-l-[var(--crm-primary)]",
    missed: "border-l-[var(--crm-red)]",
    complete: "border-l-[var(--crm-green)]",
    verified: "border-l-[var(--crm-green)]",
    cancelled: "border-l-[var(--crm-border-strong)]",
};

const pad = (n: number) => String(n).padStart(2, "0");
const dollars = (cents: number | null) => (cents ? (cents / 100).toFixed(2) : "");
const toCents = (v: string) => (v.trim() === "" ? null : Math.round(parseFloat(v) * 100));
const isActive = (s: StaffRow) => s.active === undefined || s.active === true || String(s.active) === "1";

function dayLabel(dateKey: string) {
    const [y, m, d] = dateKey.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}
function clock(iso: string, tz: string) {
    return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).replace(":00", "").replace(" ", "").toLowerCase();
}
function clock24(iso: string, tz: string) {
    const p = toZonedParts(new Date(iso), tz);
    return `${pad(p.hour)}:${pad(p.minute)}`;
}

export function ScheduleTab() {
    const [tz, setTz] = useState("America/Los_Angeles");
    const [weekStart, setWeekStart] = useState(() => weekStartOf(zonedDateKey(new Date())));
    const [shifts, setShifts] = useState<Shift[]>([]);
    const [clients, setClients] = useState<ClientRow[]>([]);
    const [staff, setStaff] = useState<StaffRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [clientFilter, setClientFilter] = useState("");
    const [caregiverFilter, setCaregiverFilter] = useState("");

    const [editing, setEditing] = useState<Shift | "new" | null>(null);
    const [form, setForm] = useState<Form | null>(null);
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const [issues, setIssues] = useState<Issues | null>(null);

    const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
    const today = zonedDateKey(new Date(), tz);

    const loadShifts = useCallback(async () => {
        setError(null);
        try {
            const res = await fetch(`/api/admin/shifts?from=${weekStart}&to=${addDays(weekStart, 6)}`, { cache: "no-store" });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Could not load shifts.");
            setShifts(data.shifts || []);
            if (data.timezone) setTz(data.timezone);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Could not load shifts.");
        } finally {
            setLoading(false);
        }
    }, [weekStart]);

    useEffect(() => { loadShifts(); }, [loadShifts]);
    useEffect(() => {
        fetch("/api/admin/clients", { cache: "no-store" }).then((r) => r.json()).then((d) => setClients(d.clients || [])).catch(() => {});
        fetch("/api/staff", { cache: "no-store" }).then((r) => r.json()).then((d) => setStaff(Array.isArray(d) ? d : d.staff || [])).catch(() => {});
    }, []);

    const clientName = useMemo(() => new Map(clients.map((c) => [c.clientId, c.name])), [clients]);
    const staffName = useMemo(
        () => new Map(staff.map((s) => [String(s.staffid), `${s.firstname ?? ""} ${s.lastname ?? ""}`.trim() || `Staff ${s.staffid}`])),
        [staff],
    );
    const activeStaff = useMemo(() => staff.filter(isActive), [staff]);
    const nameOf = useCallback((id: string) => staffName.get(String(id)) || `Staff ${id}`, [staffName]);

    const visible = shifts.filter((s) =>
        (!clientFilter || s.clientId === clientFilter) && (!caregiverFilter || s.caregiverIds.includes(caregiverFilter)));
    const live = shifts.filter((s) => s.status !== "cancelled");

    // Week totals come from every shift in the week, not the filtered view:
    // overtime is a fact about the caregiver, whatever is on screen.
    const stats = useMemo(() => {
        const perCaregiver = new Map<string, number>();
        for (const s of live) for (const id of s.caregiverIds) perCaregiver.set(id, (perCaregiver.get(id) || 0) + s.hours);
        return {
            hours: live.reduce((t, s) => t + s.hours, 0),
            unassigned: live.filter((s) => s.status === "unassigned").length,
            attention: live.filter((s) => s.status === "missed" || s.overdueClockIn || s.lateIn || s.lateOut),
            caregivers: Array.from(perCaregiver.entries()).sort((a, b) => b[1] - a[1]),
        };
    }, [live]);

    // ── Dialog ──────────────────────────────────────────────────────────
    const openNew = (date: string) => {
        setIssues(null); setFormError(null);
        setForm({
            clientId: clientFilter || (clients.find((c) => c.status === "active") || clients[0])?.clientId || "", date, startTime: "09:00", endTime: "17:00",
            caregiverIds: caregiverFilter ? [caregiverFilter] : [], followerIds: [],
            title: "", notes: "", checklist: "", billRate: "", payRate: "",
            repeat: false, weekdays: [new Date(`${date}T12:00:00Z`).getUTCDay()], intervalWeeks: "1", endDate: "", scope: "one",
        });
        setEditing("new");
    };
    const openEdit = (s: Shift) => {
        setIssues(null); setFormError(null);
        setForm({
            clientId: s.clientId, date: s.date, startTime: clock24(s.shiftStart, tz), endTime: clock24(s.shiftEnd, tz),
            caregiverIds: s.caregiverIds, followerIds: s.followerIds,
            title: s.title, notes: s.notes, checklist: s.checklist.map((c) => c.description).join("\n"),
            billRate: dollars(s.billRateCents), payRate: dollars(s.payRateCents),
            repeat: false, weekdays: [], intervalWeeks: "1", endDate: "", scope: "one",
        });
        setEditing(s);
    };
    const close = () => { setEditing(null); setForm(null); setIssues(null); };
    const patch = (p: Partial<Form>) => { setIssues(null); setForm((f) => (f ? { ...f, ...p } : f)); };

    const send = async (url: string, method: string, body: Record<string, unknown>) => {
        setSaving(true); setFormError(null);
        try {
            const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
            const data = await res.json().catch(() => ({}));
            if (res.status === 409 && (data.code === "overtime" || data.code === "double_booked") && data.details) {
                setIssues(data.details as Issues);
                return;
            }
            if (!res.ok) throw new Error(data.error || "Could not save the shift.");
            close();
            await loadShifts();
        } catch (err) {
            setFormError(err instanceof Error ? err.message : "Could not save the shift.");
        } finally {
            setSaving(false);
        }
    };

    const save = (confirmed = false) => {
        if (!form || !editing) return;
        const lines = form.checklist.split("\n").map((l) => l.trim()).filter(Boolean);
        const shared = {
            clientId: form.clientId, caregiverIds: form.caregiverIds, followerIds: form.followerIds,
            title: form.title, notes: form.notes, billRateCents: toCents(form.billRate), payRateCents: toCents(form.payRate),
            ...(confirmed ? { allowOvertime: true, allowDoubleBooking: true } : {}),
        };
        if (editing === "new") {
            if (form.repeat) {
                return send("/api/admin/shift-series", "POST", {
                    ...shared, checklist: lines, weekdays: form.weekdays, startTime: form.startTime, endTime: form.endTime,
                    intervalWeeks: Number(form.intervalWeeks) || 1, startDate: form.date, endDate: form.endDate || null,
                });
            }
            return send("/api/admin/shifts", "POST", { ...shared, checklist: lines, date: form.date, startTime: form.startTime, endTime: form.endTime });
        }
        if (editing.seriesId && form.scope === "following") {
            return send(`/api/admin/shift-series/${editing.seriesId}`, "PATCH", {
                ...shared, checklist: lines, startTime: form.startTime, endTime: form.endTime, effectiveFrom: editing.date,
            });
        }
        // Keep ticks on checklist items whose wording did not change.
        const done = new Map(editing.checklist.map((c) => [c.description, c.done]));
        const timeChanged = form.date !== editing.date || form.startTime !== clock24(editing.shiftStart, tz) || form.endTime !== clock24(editing.shiftEnd, tz);
        return send(`/api/admin/shifts/${editing.shiftId}`, "PATCH", {
            ...shared,
            checklist: lines.map((description) => ({ description, done: done.get(description) === true })),
            ...(timeChanged ? { date: form.date, startTime: form.startTime, endTime: form.endTime } : {}),
        });
    };

    const act = (action: "cancel" | "restore" | "verify" | "unverify") => {
        if (editing && editing !== "new") send(`/api/admin/shifts/${editing.shiftId}`, "PATCH", { action });
    };

    const current = editing && editing !== "new" ? editing : null;
    const started = !!current?.clockedInAt;
    const readOnly = !!current && (current.locked || current.status === "cancelled");
    const canSave = !!form && !!form.clientId && !!form.date && !!form.startTime && !!form.endTime && (!form.repeat || form.weekdays.length > 0);

    const toggleId = (key: "caregiverIds" | "followerIds", id: string) => {
        if (!form) return;
        patch({ [key]: form[key].includes(id) ? form[key].filter((x) => x !== id) : [...form[key], id] });
    };

    return (
        <div className="space-y-5">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <button type="button" className="crm-btn crm-btn-secondary px-2" aria-label="Previous week" onClick={() => setWeekStart(addDays(weekStart, -7))}>
                        <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button type="button" className="crm-btn crm-btn-secondary" onClick={() => setWeekStart(weekStartOf(today))}>This week</button>
                    <button type="button" className="crm-btn crm-btn-secondary px-2" aria-label="Next week" onClick={() => setWeekStart(addDays(weekStart, 7))}>
                        <ChevronRight className="h-4 w-4" />
                    </button>
                    <h2 className="ml-2 text-base font-semibold" aria-live="polite">
                        {dayLabel(days[0])} – {dayLabel(days[6])}, {days[6].slice(0, 4)}
                    </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <select aria-label="Filter by client" className="crm-input w-auto" value={clientFilter} onChange={(e) => setClientFilter(e.target.value)}>
                        <option value="">All clients</option>
                        {clients.map((c) => <option key={c.clientId} value={c.clientId}>{c.name}</option>)}
                    </select>
                    <select aria-label="Filter by caregiver" className="crm-input w-auto" value={caregiverFilter} onChange={(e) => setCaregiverFilter(e.target.value)}>
                        <option value="">All caregivers</option>
                        {activeStaff.map((s) => <option key={s.staffid} value={String(s.staffid)}>{nameOf(String(s.staffid))}</option>)}
                    </select>
                    <button
                        type="button"
                        className="crm-btn crm-btn-primary"
                        disabled={clients.length === 0}
                        title={clients.length === 0 ? "Add or import a client first (Clients tab)" : undefined}
                        onClick={() => openNew(days.includes(today) ? today : days[0])}
                    >
                        <CalendarPlus className="h-4 w-4" /> New shift
                    </button>
                </div>
            </div>

            {/* Week at a glance: one wide panel, three narrow ones */}
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
                <div className="crm-card col-span-2 p-5 lg:col-span-3">
                    <p className="crm-eyebrow">Caregiver hours this week</p>
                    {stats.caregivers.length === 0 ? (
                        <p className="mt-3 text-sm text-text-muted">No one is scheduled this week yet.</p>
                    ) : (
                        <ul className="mt-3 space-y-2">
                            {stats.caregivers.slice(0, 5).map(([id, h]) => (
                                <li key={id} className="flex items-center gap-3 text-sm">
                                    <span className="w-28 shrink-0 truncate text-text-secondary sm:w-36">{nameOf(id)}</span>
                                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--crm-hover)]" aria-hidden="true">
                                        <span
                                            className={cn("block h-full rounded-full", h > WEEKLY_LIMIT ? "bg-[var(--crm-red)]" : "bg-[var(--crm-primary)]")}
                                            style={{ width: `${Math.min(100, (h / WEEKLY_LIMIT) * 100)}%` }}
                                        />
                                    </span>
                                    <span className={cn("w-32 shrink-0 whitespace-nowrap text-right tabular-nums", h > WEEKLY_LIMIT ? "font-semibold text-[var(--crm-red)]" : "text-text-primary")}>
                                        {h.toFixed(1)} h{h > WEEKLY_LIMIT ? " · over 40" : ""}
                                    </span>
                                </li>
                            ))}
                            {stats.caregivers.length > 5 && <li className="text-xs text-text-muted">+ {stats.caregivers.length - 5} more</li>}
                        </ul>
                    )}
                </div>
                <Stat label="Scheduled hours" value={stats.hours.toFixed(1)} sub={`${live.length} shift${live.length === 1 ? "" : "s"}`} />
                <Stat label="Unassigned" value={String(stats.unassigned)} sub={stats.unassigned ? "need a caregiver" : "all covered"} warn={stats.unassigned > 0} />
                <Stat className="col-span-2 lg:col-span-1" label="Needs attention" value={String(stats.attention.length)} sub="missed, late or not clocked in" warn={stats.attention.length > 0} />
            </div>

            {error && <p role="alert" className="crm-card p-4 text-sm text-[var(--crm-red)]">{error}</p>}
            {loading ? (
                <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-brand-primary" /></div>
            ) : (
                <div className="crm-card overflow-hidden overflow-x-auto">
                    <div className="grid grid-cols-1 divide-y divide-[var(--crm-border)] md:min-w-[980px] md:grid-cols-7 md:divide-x md:divide-y-0">
                        {days.map((d, i) => {
                            const list = visible.filter((s) => s.date === d).sort((a, b) => a.shiftStart.localeCompare(b.shiftStart));
                            return (
                                <section key={d} aria-label={`${DAY_NAMES[i]} ${dayLabel(d)}`} className="flex flex-col md:min-h-[320px]">
                                    <header className={cn("flex items-baseline justify-between border-b border-[var(--crm-border)] px-3 py-2.5", d === today ? "bg-[var(--crm-primary-soft)]" : "bg-[var(--crm-subtle)]")}>
                                        <span className="crm-eyebrow">{DAY_NAMES[i]}{d === today ? " · today" : ""}</span>
                                        <span className={cn("text-sm font-semibold tabular-nums", d === today ? "text-brand-primary" : "text-text-primary")}>{Number(d.slice(8))}</span>
                                    </header>
                                    <div className="flex-1 space-y-2 p-2">
                                        {list.map((s) => (
                                            <button
                                                key={s.shiftId}
                                                type="button"
                                                onClick={() => openEdit(s)}
                                                className={cn(
                                                    "crm-focus block w-full rounded-lg p-2.5 text-left transition-[border-color,box-shadow] duration-150",
                                                    "border border-[var(--crm-border)] border-l-[3px] bg-surface-card shadow-[var(--crm-shadow-sm)] hover:border-[var(--crm-border-strong)] hover:shadow-[var(--crm-shadow-md)]", STATUS_EDGE[s.status],
                                                    s.status === "cancelled" && "opacity-60",
                                                )}
                                            >
                                                <span className="flex items-center justify-between gap-1 text-xs tabular-nums text-text-muted">
                                                    <span>{clock(s.shiftStart, tz)}–{clock(s.shiftEnd, tz)}</span>
                                                    {s.seriesId && <Repeat className="h-3 w-3 shrink-0" aria-label="Recurring" />}
                                                </span>
                                                <span className="mt-1 block truncate text-sm font-semibold text-text-primary">{clientName.get(s.clientId) || s.clientId}</span>
                                                <span className="block truncate text-xs text-text-secondary">
                                                    {s.caregiverIds.length ? s.caregiverIds.map(nameOf).join(", ") : "No caregiver"}
                                                </span>
                                                <span className="mt-2 flex flex-wrap gap-1">
                                                    <span className={cn("crm-pill", STATUS_STYLE[s.status])}>{s.statusLabel}</span>
                                                    {(s.lateIn || s.lateOut) && <span className="crm-pill crm-pill--amber">Late</span>}
                                                    {s.overdueClockIn && <span className="crm-pill crm-pill--red">Not clocked in</span>}
                                                </span>
                                            </button>
                                        ))}
                                        <button
                                            type="button"
                                            disabled={clients.length === 0}
                                            onClick={() => openNew(d)}
                                            aria-label={`Add shift on ${DAY_NAMES[i]} ${dayLabel(d)}`}
                                            className="crm-btn crm-btn-ghost w-full justify-center py-1.5 text-xs text-text-muted"
                                        >
                                            + Add
                                        </button>
                                    </div>
                                </section>
                            );
                        })}
                    </div>
                </div>
            )}
            <p className="text-xs text-text-muted">Times shown in {tz.replace(/_/g, " ")}.</p>

            {/* Create / edit */}
            {form && editing && (
                <Dialog
                    open
                    size="lg"
                    busy={saving}
                    onClose={close}
                    title={current ? (clientName.get(current.clientId) || "Shift") : "New shift"}
                    description={current ? `${current.shiftId} · ${current.statusLabel}${current.seriesId ? " · recurring" : ""}` : "One-off, or repeating weekly"}
                    footer={(
                        <>
                            {current && !current.locked && (
                                <div className="mr-auto flex flex-wrap gap-2">
                                    {current.status === "cancelled"
                                        ? <button type="button" className="crm-btn crm-btn-secondary" disabled={saving} onClick={() => act("restore")}>Restore shift</button>
                                        : !started && <button type="button" className="crm-btn crm-btn-danger" disabled={saving} onClick={() => act("cancel")}>Cancel shift</button>}
                                    {current.status === "complete" && <button type="button" className="crm-btn crm-btn-secondary" disabled={saving} onClick={() => act("verify")}>Mark verified</button>}
                                    {current.status === "verified" && <button type="button" className="crm-btn crm-btn-secondary" disabled={saving} onClick={() => act("unverify")}>Undo verified</button>}
                                </div>
                            )}
                            <button type="button" className="crm-btn crm-btn-ghost" onClick={close} disabled={saving}>Close</button>
                            {!readOnly && (issues ? (
                                <button type="button" className="crm-btn crm-btn-primary" disabled={saving} onClick={() => save(true)}>
                                    {saving && <Loader2 className="h-4 w-4 animate-spin" />} Schedule anyway
                                </button>
                            ) : (
                                <button type="button" className="crm-btn crm-btn-primary" disabled={saving || !canSave} onClick={() => save()}>
                                    {saving && <Loader2 className="h-4 w-4 animate-spin" />} {current ? "Save changes" : form.repeat ? "Create recurring shift" : "Create shift"}
                                </button>
                            ))}
                        </>
                    )}
                >
                    <fieldset disabled={readOnly || saving} className="grid grid-cols-1 gap-4 sm:grid-cols-6">
                        {current?.locked && <p className="text-sm text-text-muted sm:col-span-6">This shift has been invoiced and can no longer be changed.</p>}
                        {current?.status === "cancelled" && <p className="text-sm text-text-muted sm:col-span-6">Cancelled{current.cancelReason ? `: ${current.cancelReason}` : ""}. Restore it to make changes.</p>}

                        {current?.seriesId && !readOnly && (
                            <div className="sm:col-span-6">
                                <span className="crm-label">Apply changes to</span>
                                <div className="flex flex-wrap gap-2">
                                    {([["one", "This shift only"], ["following", "This and following shifts"]] as const).map(([v, label]) => (
                                        <button key={v} type="button" aria-pressed={form.scope === v} onClick={() => patch({ scope: v })}
                                            className={cn("crm-btn", form.scope === v ? "crm-btn-secondary border-[var(--crm-primary)] text-brand-primary" : "crm-btn-secondary")}>{label}</button>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div className="sm:col-span-6">
                            <label htmlFor="sf-client" className="crm-label">Client</label>
                            <select id="sf-client" className="crm-input" value={form.clientId} onChange={(e) => patch({ clientId: e.target.value })}>
                                {clients.map((c) => <option key={c.clientId} value={c.clientId}>{c.name}</option>)}
                            </select>
                        </div>
                        <div className="sm:col-span-2">
                            <label htmlFor="sf-date" className="crm-label">{form.repeat ? "Starts on" : "Date"}</label>
                            <input id="sf-date" type="date" className="crm-input" value={form.date} disabled={started || form.scope === "following"} onChange={(e) => patch({ date: e.target.value })} />
                        </div>
                        <div className="sm:col-span-2">
                            <label htmlFor="sf-start" className="crm-label">Start</label>
                            <input id="sf-start" type="time" className="crm-input" value={form.startTime} disabled={started} onChange={(e) => patch({ startTime: e.target.value })} />
                        </div>
                        <div className="sm:col-span-2">
                            <label htmlFor="sf-end" className="crm-label">End</label>
                            <input id="sf-end" type="time" className="crm-input" value={form.endTime} disabled={started} onChange={(e) => patch({ endTime: e.target.value })} />
                            {form.endTime && form.startTime && form.endTime <= form.startTime && <p className="mt-1 text-xs text-text-muted">Ends the next day.</p>}
                        </div>

                        {editing === "new" && (
                            <div className="sm:col-span-6">
                                <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-text-primary">
                                    <input type="checkbox" className="h-4 w-4 accent-[var(--crm-primary)]" checked={form.repeat} onChange={(e) => patch({ repeat: e.target.checked })} />
                                    <Repeat className="h-4 w-4 text-text-muted" aria-hidden="true" /> Repeat weekly
                                </label>
                                {form.repeat && (
                                    <div className="mt-3 grid grid-cols-1 gap-4 rounded-lg border border-[var(--crm-border)] bg-[var(--crm-subtle)] p-3 sm:grid-cols-6">
                                        <div className="sm:col-span-6">
                                            <span className="crm-label">On these days</span>
                                            <div className="flex flex-wrap gap-1.5">
                                                {DAY_NAMES.map((n, i) => {
                                                    const on = form.weekdays.includes(i);
                                                    return (
                                                        <button key={n} type="button" aria-pressed={on}
                                                            onClick={() => patch({ weekdays: on ? form.weekdays.filter((x) => x !== i) : [...form.weekdays, i].sort() })}
                                                            className={cn("crm-btn px-3 py-1.5", on ? "crm-btn-primary" : "crm-btn-secondary")}>{n}</button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                        <div className="sm:col-span-3">
                                            <label htmlFor="sf-interval" className="crm-label">Every</label>
                                            <select id="sf-interval" className="crm-input" value={form.intervalWeeks} onChange={(e) => patch({ intervalWeeks: e.target.value })}>
                                                <option value="1">Week</option><option value="2">2 weeks</option><option value="3">3 weeks</option><option value="4">4 weeks</option>
                                            </select>
                                        </div>
                                        <div className="sm:col-span-3">
                                            <label htmlFor="sf-until" className="crm-label">Until (optional)</label>
                                            <input id="sf-until" type="date" className="crm-input" value={form.endDate} min={form.date} onChange={(e) => patch({ endDate: e.target.value })} />
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        <StaffPicker label="Caregivers" staff={activeStaff} nameOf={nameOf} selected={form.caregiverIds} onToggle={(id) => toggleId("caregiverIds", id)} empty="Leave empty to save as Unassigned." />
                        <StaffPicker label="Followers (notified, not scheduled)" staff={activeStaff} nameOf={nameOf} selected={form.followerIds} onToggle={(id) => toggleId("followerIds", id)} />

                        <div className="sm:col-span-6">
                            <label htmlFor="sf-title" className="crm-label">Title (optional)</label>
                            <input id="sf-title" className="crm-input" value={form.title} onChange={(e) => patch({ title: e.target.value })} />
                        </div>
                        <div className="sm:col-span-3">
                            <label htmlFor="sf-check" className="crm-label">Daily goals / tasks, one per line</label>
                            <textarea id="sf-check" rows={4} className="crm-input" value={form.checklist} onChange={(e) => patch({ checklist: e.target.value })} />
                        </div>
                        <div className="sm:col-span-3">
                            <label htmlFor="sf-notes" className="crm-label">Notes</label>
                            <textarea id="sf-notes" rows={4} className="crm-input" value={form.notes} onChange={(e) => patch({ notes: e.target.value })} />
                        </div>
                        <div className="sm:col-span-3">
                            <label htmlFor="sf-bill" className="crm-label">Bill rate ($/h) — blank uses the client&apos;s rate</label>
                            <input id="sf-bill" type="number" min="0" step="0.01" className="crm-input" value={form.billRate} onChange={(e) => patch({ billRate: e.target.value })} />
                        </div>
                        <div className="sm:col-span-3">
                            <label htmlFor="sf-pay" className="crm-label">Pay rate ($/h) — blank uses the caregiver&apos;s rate</label>
                            <input id="sf-pay" type="number" min="0" step="0.01" className="crm-input" value={form.payRate} onChange={(e) => patch({ payRate: e.target.value })} />
                        </div>
                    </fieldset>

                    {issues && (
                        <div role="alert" className="mt-4 rounded-lg border border-[color-mix(in_oklab,var(--crm-amber)_35%,transparent)] bg-[var(--crm-amber-soft)] p-4 text-sm">
                            <p className="flex items-center gap-2 font-semibold text-[var(--crm-amber)]"><AlertTriangle className="h-4 w-4" /> Check before scheduling</p>
                            <ul className="mt-2 list-disc space-y-1 pl-5 text-text-secondary">
                                {issues.overtime.map((o) => (
                                    <li key={`o${o.caregiverId}${o.week}`}>
                                        {nameOf(o.caregiverId)} would be at {o.projectedHours} h in the week of {dayLabel(o.week)} (now {o.existingHours} h, limit {o.limit} h).
                                    </li>
                                ))}
                                {issues.doubleBooked.map((b) => (
                                    <li key={`d${b.caregiverId}${b.otherShiftId}${b.date}`}>
                                        {nameOf(b.caregiverId)} is already on another shift ({b.otherShiftId}) on {dayLabel(b.date)}.
                                    </li>
                                ))}
                            </ul>
                            <p className="mt-2 text-text-muted">Change the shift, or choose “Schedule anyway”.</p>
                        </div>
                    )}
                    {formError && <p role="alert" className="mt-4 text-sm text-[var(--crm-red)]">{formError}</p>}
                </Dialog>
            )}
        </div>
    );
}

function Stat({ label, value, sub, warn = false, className }: { label: string; value: string; sub: string; warn?: boolean; className?: string }) {
    return (
        <div className={cn("crm-card p-5", className)}>
            <p className="crm-eyebrow">{label}</p>
            <p className={cn("mt-2 text-2xl font-semibold tracking-tight tabular-nums", warn ? "text-[var(--crm-amber)]" : "text-text-primary")}>{value}</p>
            <p className="mt-1 text-xs text-text-muted">{sub}</p>
        </div>
    );
}

function StaffPicker({ label, staff, nameOf, selected, onToggle, empty }: {
    label: string; staff: StaffRow[]; nameOf: (id: string) => string; selected: string[]; onToggle: (id: string) => void; empty?: string;
}) {
    // Someone already on the shift stays listed even if they were deactivated since.
    const ids = Array.from(new Set([...staff.map((s) => String(s.staffid)), ...selected]));
    return (
        <div className="sm:col-span-3">
            <span className="crm-label">{label}</span>
            <div className="max-h-36 space-y-0.5 overflow-y-auto rounded-lg border border-[var(--border-input)] bg-bg-input p-1.5">
                {ids.length === 0 && <p className="px-2 py-1 text-xs text-text-muted">No active staff.</p>}
                {ids.map((id) => (
                    <label key={id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm text-text-primary hover:bg-[var(--crm-hover)]">
                        <input type="checkbox" className="h-4 w-4 accent-[var(--crm-primary)]" checked={selected.includes(id)} onChange={() => onToggle(id)} />
                        <span className="truncate">{nameOf(id)}</span>
                    </label>
                ))}
            </div>
            {empty && selected.length === 0 && <p className="mt-1 text-xs text-text-muted">{empty}</p>}
        </div>
    );
}
