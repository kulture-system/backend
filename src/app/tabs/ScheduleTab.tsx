"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
    AlertTriangle, CalendarDays, CircleAlert, Inbox, LayoutGrid, List, ListChecks, Loader2, Plus, Repeat, Search, Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog } from "@/components/crm/Dialog";
import { MultiSelect, Select } from "@/components/crm/Select";
import { Stat } from "@/components/crm/Stat";
import { WeekNav, dayLabel } from "@/components/crm/WeekNav";
import { addDays, toZonedParts, weekStartOf, zonedDateKey } from "@/lib/scheduling/time";

/**
 * The week's shifts (the app's own SH-… records), three ways: a grid with one
 * row per caregiver (and a last row for shifts nobody is assigned to yet), a
 * grid with one row per task (and a last row for standalone shifts), and a
 * list by day. Create one-off or
 * weekly recurring shifts, reassign, cancel and verify. Overtime (over 40
 * scheduled hours in a week) and double-booking are refused by the server
 * until the scheduler confirms, so the warning is shown here first.
 */

type Status = "unassigned" | "scheduled" | "in_progress" | "missed" | "complete" | "verified" | "cancelled";

interface Shift {
    shiftId: string; clientId: string; seriesId: string | null; taskId: string | null; date: string; shiftStart: string; shiftEnd: string; hours: number;
    caregiverIds: string[]; followerIds: string[]; title: string; notes: string;
    checklist: Array<{ id: string; description: string; done: boolean }>;
    billRateCents: number | null; payRateCents: number | null;
    status: Status; statusLabel: string; lateIn?: boolean; lateOut?: boolean; overdueClockIn: boolean;
    clockedInAt: string | null; clockedOutAt: string | null; cancelReason: string | null; locked: boolean;
}
interface ClientRow { clientId: string; name: string; status: string; contractId?: string }
interface TaskRow {
    taskId: string; title: string; clientId: string | null; contractId?: string | null; checklist: string[]; description?: string; instructions?: string;
    billRateCents: number | null; payRateCents: number | null; active: boolean;
}
interface StaffRow { staffid: string; firstname?: string; lastname?: string; active?: string | number | boolean }
interface Issues {
    overtime: Array<{ caregiverId: string; week: string; existingHours: number; projectedHours: number; limit: number }>;
    doubleBooked: Array<{ caregiverId: string; shiftId: string; otherShiftId: string; date: string }>;
}

interface Form {
    clientId: string; taskId: string; date: string; startTime: string; endTime: string;
    caregiverIds: string[]; followerIds: string[];
    title: string; notes: string; checklist: string; billRate: string; payRate: string;
    repeat: boolean; weekdays: number[]; intervalWeeks: string; endDate: string;
    scope: "one" | "following";
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKLY_LIMIT = 40;

// One colour pair per status, used by the shift chips, the badges and the
// legend. Colour never stands alone: any status other than plain "Scheduled"
// is also written on the chip.
const STATUS: Record<Status, { label: string; chip: string; pill: string; dot: string }> = {
    scheduled:   { label: "Scheduled",   chip: "bg-[var(--crm-blue-soft)] text-[var(--crm-blue)]",     pill: "crm-pill--blue",   dot: "bg-[var(--crm-blue)]" },
    in_progress: { label: "In progress", chip: "bg-[var(--crm-violet-soft)] text-[var(--crm-violet)]", pill: "crm-pill--violet", dot: "bg-[var(--crm-violet)]" },
    complete:    { label: "Complete",    chip: "bg-[var(--crm-green-soft)] text-[var(--crm-green)]",   pill: "crm-pill--green",  dot: "bg-[var(--crm-green)]" },
    verified:    { label: "Verified",    chip: "bg-[var(--crm-green-soft)] text-[var(--crm-green)]",   pill: "crm-pill--green",  dot: "bg-[var(--crm-green)]" },
    missed:      { label: "Missed",      chip: "bg-[var(--crm-red-soft)] text-[var(--crm-red)]",       pill: "crm-pill--red",    dot: "bg-[var(--crm-red)]" },
    unassigned:  { label: "Open",        chip: "border border-dashed border-[color-mix(in_oklab,var(--crm-amber)_55%,transparent)] bg-[var(--crm-amber-soft)] text-[var(--crm-amber)]", pill: "crm-pill--amber", dot: "bg-[var(--crm-amber)]" },
    cancelled:   { label: "Cancelled",   chip: "bg-[var(--crm-gray-soft)] text-text-muted line-through", pill: "",               dot: "bg-[var(--text-muted)]" },
};
const LEGEND: Status[] = ["scheduled", "in_progress", "complete", "missed", "unassigned"];

const pad = (n: number) => String(n).padStart(2, "0");
const dollars = (cents: number | null) => (cents ? (cents / 100).toFixed(2) : "");
const toCents = (v: string) => (v.trim() === "" ? null : Math.round(parseFloat(v) * 100));
const isActive = (s: StaffRow) => s.active === undefined || s.active === true || String(s.active) === "1";
const initialsOf = (name: string) => name.replace(/[^\p{L}\s]/gu, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";

/** "7a", "1:30p" — short enough for a grid cell. */
function clock(iso: string, tz: string) {
    const p = toZonedParts(new Date(iso), tz);
    const h = p.hour % 12 || 12;
    return `${h}${p.minute ? `:${pad(p.minute)}` : ""}${p.hour < 12 ? "a" : "p"}`;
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
    const [tasks, setTasks] = useState<TaskRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [clientFilter, setClientFilter] = useState("");
    const [search, setSearch] = useState("");
    const [view, setView] = useState<"grid" | "tasks" | "list">("grid");

    const [editing, setEditing] = useState<Shift | "new" | null>(null);
    const [form, setForm] = useState<Form | null>(null);
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const [issues, setIssues] = useState<Issues | null>(null);
    /** The business does not allow overtime: the conflict cannot be overridden. */
    const [overtimeOff, setOvertimeOff] = useState(false);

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
        fetch("/api/admin/care-tasks", { cache: "no-store" }).then((r) => r.json()).then((d) => setTasks(d.tasks || [])).catch(() => {});
        fetch("/api/staff", { cache: "no-store" }).then((r) => r.json()).then((d) => setStaff(Array.isArray(d) ? d : d.staff || [])).catch(() => {});
    }, []);

    const clientName = useMemo(() => new Map(clients.map((c) => [c.clientId, c.name])), [clients]);
    const staffName = useMemo(
        () => new Map(staff.map((s) => [String(s.staffid), `${s.firstname ?? ""} ${s.lastname ?? ""}`.trim() || `Staff ${s.staffid}`])),
        [staff],
    );
    const activeStaff = useMemo(() => staff.filter(isActive), [staff]);
    const nameOf = useCallback((id: string) => staffName.get(String(id)) || `Staff ${id}`, [staffName]);

    const live = useMemo(() => shifts.filter((s) => s.status !== "cancelled"), [shifts]);
    const visible = useMemo(() => shifts.filter((s) => !clientFilter || s.clientId === clientFilter), [shifts, clientFilter]);

    // Rows of the grid: every active caregiver, plus anyone already on a shift this week.
    const rows = useMemo(() => {
        const ids = new Set(activeStaff.map((s) => String(s.staffid)));
        for (const s of shifts) for (const id of s.caregiverIds) ids.add(String(id));
        const q = search.trim().toLowerCase();
        return Array.from(ids)
            .map((id) => ({ id, name: nameOf(id) }))
            .filter((r) => !q || r.name.toLowerCase().includes(q))
            .sort((x, y) => x.name.localeCompare(y.name));
    }, [activeStaff, shifts, search, nameOf]);

    // Week totals come from every shift in the week, not the filtered view:
    // overtime is a fact about the caregiver, whatever is on screen.
    const stats = useMemo(() => {
        const perCaregiver = new Map<string, number>();
        for (const s of live) for (const id of s.caregiverIds) perCaregiver.set(id, (perCaregiver.get(id) || 0) + s.hours);
        return {
            hours: live.reduce((t, s) => t + s.hours, 0),
            unassigned: live.filter((s) => s.status === "unassigned").length,
            attention: live.filter((s) => s.status === "missed" || s.overdueClockIn || s.lateIn || s.lateOut),
            perCaregiver,
        };
    }, [live]);

    // ── Dialog ──────────────────────────────────────────────────────────
    const openNew = (date: string, caregiverId?: string, taskId = "") => {
        setIssues(null); setFormError(null);
        // A task that belongs to one client brings that client with it.
        const taskClient = tasks.find((t) => t.taskId === taskId)?.clientId;
        setForm({
            clientId: taskClient || clientFilter || (clients.find((c) => c.status === "active") || clients[0])?.clientId || "", taskId, date, startTime: "09:00", endTime: "17:00",
            caregiverIds: caregiverId ? [caregiverId] : [], followerIds: [],
            title: "", notes: "", checklist: "", billRate: "", payRate: "",
            repeat: false, weekdays: [new Date(`${date}T12:00:00Z`).getUTCDay()], intervalWeeks: "1", endDate: "", scope: "one",
        });
        setEditing("new");
    };
    const openEdit = (s: Shift) => {
        setIssues(null); setFormError(null);
        setForm({
            clientId: s.clientId, taskId: s.taskId || "", date: s.date, startTime: clock24(s.shiftStart, tz), endTime: clock24(s.shiftEnd, tz),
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
            if (res.status === 409 && (data.code === "overtime" || data.code === "overtime_not_allowed" || data.code === "double_booked") && data.details) {
                setOvertimeOff(data.code === "overtime_not_allowed");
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
        // With a task attached, goals, notes and rates are the task's; they are only sent for a standalone shift.
        const own = form.taskId ? {} : { notes: form.notes, billRateCents: toCents(form.billRate), payRateCents: toCents(form.payRate) };
        const shared = {
            clientId: form.clientId, taskId: form.taskId || null, caregiverIds: form.caregiverIds, followerIds: form.followerIds,
            title: form.title, ...own,
            ...(confirmed ? { allowOvertime: true, allowDoubleBooking: true } : {}),
        };
        const goals = <T,>(value: T) => (form.taskId ? {} : { checklist: value });
        if (editing === "new") {
            if (form.repeat) {
                return send("/api/admin/shift-series", "POST", {
                    ...shared, ...goals(lines), weekdays: form.weekdays, startTime: form.startTime, endTime: form.endTime,
                    intervalWeeks: Number(form.intervalWeeks) || 1, startDate: form.date, endDate: form.endDate || null,
                });
            }
            return send("/api/admin/shifts", "POST", { ...shared, ...goals(lines), date: form.date, startTime: form.startTime, endTime: form.endTime });
        }
        if (editing.seriesId && form.scope === "following") {
            return send(`/api/admin/shift-series/${editing.seriesId}`, "PATCH", {
                ...shared, ...goals(lines), startTime: form.startTime, endTime: form.endTime, effectiveFrom: editing.date,
            });
        }
        // Keep ticks on checklist items whose wording did not change.
        const done = new Map(editing.checklist.map((c) => [c.description, c.done]));
        const timeChanged = form.date !== editing.date || form.startTime !== clock24(editing.shiftStart, tz) || form.endTime !== clock24(editing.shiftEnd, tz);
        return send(`/api/admin/shifts/${editing.shiftId}`, "PATCH", {
            ...shared,
            ...goals(lines.map((description) => ({ description, done: done.get(description) === true }))),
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


    const clientOptions = useMemo(() => clients.map((c) => ({ value: c.clientId, label: c.name, hint: c.clientId })), [clients]);
    const staffOptions = useMemo(() => {
        // Someone already on the shift stays selectable even if deactivated since.
        const ids = new Set([...activeStaff.map((s) => String(s.staffid)), ...(form?.caregiverIds ?? []), ...(form?.followerIds ?? [])]);
        return Array.from(ids).map((id) => ({ value: id, label: nameOf(id) })).sort((x, y) => x.label.localeCompare(y.label));
    }, [activeStaff, form?.caregiverIds, form?.followerIds, nameOf]);

    // A task fits a client when it is that client's, its contract's, or a general one.
    const taskFits = useCallback((t: TaskRow, clientId: string) => {
        if (t.clientId) return t.clientId === clientId;
        if (t.contractId) return clients.find((c) => c.clientId === clientId)?.contractId === t.contractId;
        return true;
    }, [clients]);
    const taskOptions = useMemo(() => [
        { value: "", label: "No task — standalone shift" },
        ...tasks
            .filter((t) => t.taskId === form?.taskId || (t.active && taskFits(t, form?.clientId || "")))
            .map((t) => ({ value: t.taskId, label: t.title, hint: t.taskId })),
    ], [tasks, form?.taskId, form?.clientId, taskFits]);
    const task = tasks.find((t) => t.taskId === form?.taskId) || null;
    const rate = (c: number | null) => (c ? `$${(c / 100).toFixed(2)}/hr` : null);

    const noClients = clients.length === 0;
    const openShifts = visible.filter((s) => s.caregiverIds.length === 0);

    /** One shift as a coloured block; `showWho` adds the caregivers (list view). */
    const chip = (s: Shift, showWho = false) => {
        const st = STATUS[s.status];
        const flag = s.overdueClockIn ? "Not clocked in" : (s.lateIn || s.lateOut) ? "Late" : s.status !== "scheduled" ? st.label : "";
        return (
            <button
                key={s.shiftId}
                type="button"
                onClick={() => openEdit(s)}
                title={`${clock(s.shiftStart, tz)}–${clock(s.shiftEnd, tz)} · ${clientName.get(s.clientId) || s.clientId} · ${s.statusLabel}`}
                className={cn("crm-focus block w-full rounded-lg px-2.5 py-2 text-left transition-[filter] hover:brightness-[0.97] dark:hover:brightness-110", st.chip)}
            >
                <span className="flex items-center gap-1 text-sm font-bold tabular-nums">
                    {clock(s.shiftStart, tz)}–{clock(s.shiftEnd, tz)}
                    {s.seriesId && <Repeat className="h-3 w-3 shrink-0 opacity-70" aria-label="Recurring" />}
                </span>
                <span className="block truncate text-sm">{clientName.get(s.clientId) || s.clientId}</span>
                {showWho && <span className="block truncate text-xs opacity-80">{s.caregiverIds.length ? s.caregiverIds.map(nameOf).join(", ") : "No caregiver yet"}</span>}
                {flag && <span className="mt-0.5 block text-xs font-semibold">{flag}</span>}
            </button>
        );
    };

    // Rows of whichever grid is showing. Both grids share one table: only who
    // (or what) each row stands for differs.
    interface GridRow { key: string; name: string; sub: string; alert?: boolean; /** An active task nobody is scheduled on this week. */ idle?: boolean; avatar: ReactNode; shifts: Shift[]; add?: (date: string) => void; subtle?: boolean }
    const hoursOf = (list: Shift[]) => list.filter((s) => s.status !== "cancelled").reduce((t, s) => t + s.hours, 0);
    const countLine = (list: Shift[]) => `${list.length} shift${list.length === 1 ? "" : "s"} · ${hoursOf(list).toFixed(1)} h`;
    const circle = "flex h-10 w-10 shrink-0 items-center justify-center rounded-full";
    const q = search.trim().toLowerCase();

    const caregiverRows: GridRow[] = [
        ...rows.map((r): GridRow => {
            const hours = stats.perCaregiver.get(r.id) || 0;
            return {
                key: r.id, name: r.name, sub: `${hours.toFixed(1)} h${hours > WEEKLY_LIMIT ? " · over 40" : ""}`, alert: hours > WEEKLY_LIMIT,
                avatar: <span aria-hidden="true" className={cn(circle, "bg-[var(--crm-gray-soft)] text-sm font-bold text-text-secondary")}>{initialsOf(r.name)}</span>,
                shifts: visible.filter((s) => s.caregiverIds.includes(r.id)),
                add: (d) => openNew(d, r.id),
            };
        }),
        {
            key: "open", name: "Open shifts", sub: "Unassigned", subtle: true, shifts: openShifts,
            avatar: <span aria-hidden="true" className={cn(circle, "bg-[var(--crm-amber-soft)] text-[var(--crm-amber)]")}><Inbox className="h-[18px] w-[18px]" /></span>,
        },
    ];

    // By task: every task with a shift this week, then the tasks that could be used
    // (for the filtered client, if one is chosen), then the shifts with no task.
    const taskIdsInWeek = new Set(visible.map((s) => s.taskId).filter((id): id is string => !!id));
    const taskRows: GridRow[] = [
        ...[
            ...tasks.filter((t) => taskIdsInWeek.has(t.taskId) || (t.active && (!clientFilter || taskFits(t, clientFilter)))),
            // A shift whose task is not in the list (not loaded yet) still gets its row.
            ...Array.from(taskIdsInWeek).filter((id) => !tasks.some((t) => t.taskId === id)).map((id) => ({ taskId: id, title: id, clientId: null as string | null })),
        ]
            .filter((t) => !q || t.title.toLowerCase().includes(q))
            .map((t): GridRow => {
                const list = visible.filter((s) => s.taskId === t.taskId);
                const owner = t.clientId ? ` · ${clientName.get(t.clientId) || t.clientId}` : "";
                const idle = list.filter((s) => s.status !== "cancelled").length === 0;
                return {
                    key: t.taskId, name: t.title, idle, sub: idle ? `No shifts this week${owner}` : `${countLine(list)}${owner}`, shifts: list,
                    avatar: <span aria-hidden="true" className={cn(circle, idle ? "bg-[var(--crm-amber-soft)] text-[var(--crm-amber)]" : "bg-[var(--crm-primary-soft)] text-[var(--crm-accent-text)]")}><ListChecks className="h-[18px] w-[18px]" /></span>,
                    add: (d) => openNew(d, undefined, t.taskId),
                };
            })
            // Tasks nobody is scheduled on come first, so they cannot be missed.
            .sort((x, y) => Number(!!y.idle) - Number(!!x.idle) || x.name.localeCompare(y.name)),
        (() => {
            const list = visible.filter((s) => !s.taskId);
            return {
                key: "standalone", name: "Standalone shifts", sub: `Not attached to a task · ${countLine(list)}`, subtle: true, shifts: list,
                avatar: <span aria-hidden="true" className={cn(circle, "bg-[var(--crm-gray-soft)] text-text-secondary")}><CalendarDays className="h-[18px] w-[18px]" /></span>,
                add: (d: string) => openNew(d),
            };
        })(),
    ];
    const idleTasks = taskRows.filter((r) => r.idle).length;
    const byTask = view === "tasks";
    const gridRows = byTask ? taskRows : caregiverRows;

    return (
        <div className="space-y-6">
            {/* Week at a glance */}
            <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
                <Stat icon={CalendarDays} tone="amber" label="Scheduled shifts" value={String(live.length)} sub={`${stats.hours.toFixed(1)} hours this week`} />
                <Stat icon={Users} tone="violet" label="Caregivers scheduled" value={String(stats.perCaregiver.size)} sub={`Of ${activeStaff.length} active staff`} />
                <Stat icon={Inbox} tone="blue" label="Open shifts" value={String(stats.unassigned)} sub={stats.unassigned ? "Waiting for a caregiver" : "Everything is covered"} />
                <Stat icon={CircleAlert} tone="red" label="Needs attention" value={String(stats.attention.length)} sub="Missed, late or not clocked in" />
            </div>

            <div className="crm-card overflow-hidden">
                {/* Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-3 p-4 md:p-5">
                    <WeekNav weekStart={weekStart} today={today} onChange={setWeekStart} />
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="relative w-full sm:w-52">
                            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" aria-hidden="true" />
                            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={byTask ? "Search tasks" : "Search staff"} aria-label={byTask ? "Search tasks" : "Search staff"} className="crm-input min-h-10 py-1.5 pl-9" />
                        </div>
                        <Select
                            ariaLabel="Filter by client"
                            className="min-h-10 w-full py-1.5 sm:w-52"
                            value={clientFilter}
                            onChange={setClientFilter}
                            options={[{ value: "", label: "All clients" }, ...clientOptions]}
                        />
                        <div role="group" aria-label="View" className="hidden overflow-hidden rounded-xl border border-[var(--crm-border-strong)] md:inline-flex">
                            {([["grid", LayoutGrid, "Week by caregiver"], ["tasks", ListChecks, "Week by task"], ["list", List, "List by day"]] as const).map(([v, Icon, label]) => (
                                <button key={v} type="button" aria-label={v === "tasks" && idleTasks > 0 ? `${label} (${idleTasks} with no shift this week)` : label} title={label} aria-pressed={view === v} onClick={() => setView(v)}
                                    className={cn("crm-focus relative flex h-10 w-11 items-center justify-center", view === v ? "bg-[var(--crm-primary-soft)] text-[var(--crm-accent-text)]" : "bg-surface-card text-text-secondary hover:bg-[var(--crm-hover)]")}>
                                    <Icon className="h-4 w-4" />
                                    {v === "tasks" && idleTasks > 0 && <span aria-hidden="true" className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[var(--crm-amber)]" />}
                                </button>
                            ))}
                        </div>
                        <button
                            type="button"
                            className="crm-btn crm-btn-primary"
                            disabled={noClients}
                            title={noClients ? "Add or import a client first (Clients)" : undefined}
                            onClick={() => openNew(days.includes(today) ? today : days[0])}
                        >
                            <Plus className="h-4 w-4" /> Add shift
                        </button>
                    </div>
                </div>

                {error && <p role="alert" className="border-t border-[var(--crm-border)] p-5 text-sm text-[var(--crm-red)]">{error}</p>}
                {loading && <div className="flex justify-center border-t border-[var(--crm-border)] py-20"><Loader2 className="h-7 w-7 animate-spin text-[var(--crm-accent-text)]" /></div>}

                {!loading && byTask && idleTasks > 0 && (
                    <p role="status" className="hidden items-center gap-2 border-t border-[var(--crm-border)] bg-[var(--crm-amber-soft)] px-5 py-2.5 text-sm font-medium text-[var(--crm-amber)] md:flex">
                        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {idleTasks === 1 ? "1 active task has" : `${idleTasks} active tasks have`} no shift this week{clientFilter ? " for this client" : ""}. {idleTasks === 1 ? "It is" : "They are"} listed first.
                    </p>
                )}

                {/* Week grid: caregivers (or tasks) down, days across. Wide screens only; phones get the list. */}
                {!loading && (
                    <div className={cn("overflow-x-auto border-t border-[var(--crm-border)]", view !== "list" ? "hidden md:block" : "hidden")}>
                        <table className="w-full min-w-[1020px] table-fixed border-collapse">
                            <thead>
                                <tr>
                                    <th scope="col" className={cn("px-5 py-3 text-left !text-sm !font-semibold !normal-case !tracking-normal !text-text-primary", byTask ? "w-72" : "w-56")}>{byTask ? "Task" : "Team member"}</th>
                                    {days.map((d, i) => (
                                        <th key={d} scope="col" className={cn("border-l border-[var(--crm-border)] px-2 py-2.5 text-center !normal-case !tracking-normal", d === today && "bg-[var(--crm-primary-soft)]")}>
                                            <span className="block text-sm font-medium text-text-muted">{DAY_NAMES[i]}</span>
                                            <span className={cn("mx-auto mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold text-text-primary", d === today && "bg-[var(--crm-primary)] text-[var(--crm-on-primary)]")}>
                                                {Number(d.slice(8))}
                                            </span>
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {gridRows.map((r) => (
                                    <tr key={r.key} className={cn("border-t border-[var(--crm-border)]", r.subtle && "bg-[var(--crm-subtle)]", r.idle && "bg-[color-mix(in_oklab,var(--crm-amber-soft)_55%,transparent)]")}>
                                        <th scope="row" className="px-5 py-3 text-left align-middle !normal-case !tracking-normal">
                                            <span className="flex items-center gap-3">
                                                {r.avatar}
                                                <span className="min-w-0">
                                                    <span className={cn("block text-[15px] font-semibold text-text-primary", byTask ? "line-clamp-2" : "truncate")} title={r.name}>{r.name}</span>
                                                    <span className={cn("block truncate text-sm font-normal", r.alert ? "font-semibold text-[var(--crm-red)]" : r.idle ? "font-semibold text-[var(--crm-amber)]" : "text-text-muted")} title={r.sub}>{r.sub}</span>
                                                </span>
                                            </span>
                                        </th>
                                        {days.map((d, i) => {
                                            const cell = r.shifts.filter((s) => s.date === d).sort((x, y) => x.shiftStart.localeCompare(y.shiftStart));
                                            const add = r.add;
                                            return (
                                                <td key={d} className={cn("group border-l border-[var(--crm-border)] p-1.5 align-top", d === today && !r.subtle && "bg-[color-mix(in_oklab,var(--crm-primary-soft)_45%,transparent)]")}>
                                                    <div className="flex h-full min-h-[3.75rem] flex-col gap-1.5">
                                                        {cell.map((s) => chip(s, byTask))}
                                                        {add && (
                                                            <button
                                                                type="button"
                                                                disabled={noClients}
                                                                onClick={() => add(d)}
                                                                aria-label={`Add shift for ${r.name} on ${DAY_LONG[i]} ${dayLabel(d)}`}
                                                                className={cn(
                                                                    "crm-focus flex flex-1 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-[var(--crm-hover)] hover:text-text-primary focus-visible:bg-[var(--crm-hover)]",
                                                                    cell.length ? "min-h-6 opacity-0 focus-visible:opacity-100 group-hover:opacity-100" : "min-h-[3.75rem]",
                                                                )}
                                                            >
                                                                <span aria-hidden="true" className={cn(cell.length === 0 && "group-hover:hidden")}>{cell.length ? "" : "–"}</span>
                                                                <Plus className={cn("h-4 w-4", cell.length === 0 && "hidden group-hover:block")} aria-hidden="true" />
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            );
                                        })}
                                    </tr>
                                ))}
                                {gridRows.length === 1 && q && (
                                    <tr className="border-t border-[var(--crm-border)]"><td colSpan={8} className="px-5 py-8 text-center text-sm text-text-muted">No {byTask ? "tasks" : "staff"} match “{search}”.</td></tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                )}

                {/* List by day */}
                {!loading && (
                    <div className={cn("border-t border-[var(--crm-border)]", view !== "list" && "md:hidden")}>
                        {days.map((d, i) => {
                            const q = search.trim().toLowerCase();
                            const list = visible
                                .filter((s) => s.date === d && (!q || s.caregiverIds.some((id) => nameOf(id).toLowerCase().includes(q))))
                                .sort((x, y) => x.shiftStart.localeCompare(y.shiftStart));
                            return (
                                <section key={d} aria-label={`${DAY_LONG[i]}, ${dayLabel(d)}`} className="border-b border-[var(--crm-border)] p-4 last:border-b-0 md:p-5">
                                    <div className="mb-3 flex items-center justify-between gap-3">
                                        <h3 className="text-[15px] font-semibold text-text-primary">
                                            {DAY_LONG[i]}, {dayLabel(d)}
                                            {d === today && <span className="crm-pill crm-pill--amber ml-2 align-middle">Today</span>}
                                        </h3>
                                        <button type="button" disabled={noClients} onClick={() => openNew(d)} className="crm-btn crm-btn-ghost min-h-8 px-2.5 py-1">
                                            <Plus className="h-4 w-4" /> Add
                                        </button>
                                    </div>
                                    {list.length === 0
                                        ? <p className="text-sm text-text-muted">No shifts.</p>
                                        : <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">{list.map((s) => chip(s, true))}</div>}
                                </section>
                            );
                        })}
                    </div>
                )}

                {/* Legend */}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[var(--crm-border)] px-5 py-3.5 text-sm text-text-secondary">
                    {LEGEND.map((k) => (
                        <span key={k} className="inline-flex items-center gap-2"><span aria-hidden="true" className={cn("h-2.5 w-2.5 rounded-full", STATUS[k].dot)} />{STATUS[k].label}</span>
                    ))}
                    <span className="ml-auto text-text-muted">Times in {tz.replace(/_/g, " ")}</span>
                </div>
            </div>

            {/* Create / edit */}
            {form && editing && (
                <Dialog
                    open
                    size="lg"
                    busy={saving}
                    onClose={close}
                    title={current ? "Edit shift" : "Add shift"}
                    description={current
                        ? `${current.shiftId} · ${current.statusLabel}${current.taskId ? "" : " · Standalone"}${current.seriesId ? " · part of a recurring shift" : ""}`
                        : "Assign caregivers now, or leave the shift open to fill later."}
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
                            <button type="button" className="crm-btn crm-btn-secondary" onClick={close} disabled={saving}>Close</button>
                            {!readOnly && (issues && !overtimeOff ? (
                                <button type="button" className="crm-btn crm-btn-primary" disabled={saving} onClick={() => save(true)}>
                                    {saving && <Loader2 className="h-4 w-4 animate-spin" />} Schedule anyway
                                </button>
                            ) : (
                                <button type="button" className="crm-btn crm-btn-primary" disabled={saving || !canSave || !!issues} onClick={() => save()}>
                                    {saving && <Loader2 className="h-4 w-4 animate-spin" />} {current ? "Save shift" : form.repeat ? "Create recurring shift" : "Create shift"}
                                </button>
                            ))}
                        </>
                    )}
                >
                    <fieldset disabled={readOnly || saving} className="grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2">
                        {current?.locked && <p className="rounded-xl bg-[var(--crm-gray-soft)] px-3.5 py-2.5 text-sm text-text-secondary sm:col-span-2">This shift has been invoiced and can no longer be changed.</p>}
                        {current?.status === "cancelled" && <p className="rounded-xl bg-[var(--crm-gray-soft)] px-3.5 py-2.5 text-sm text-text-secondary sm:col-span-2">Cancelled{current.cancelReason ? `: ${current.cancelReason}` : ""}. Restore it to make changes.</p>}

                        {current?.seriesId && !readOnly && (
                            <div className="sm:col-span-2">
                                <span className="crm-label" id="sf-scope">Apply changes to</span>
                                <div role="radiogroup" aria-labelledby="sf-scope" className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--crm-gray-soft)] p-1">
                                    {([["one", "This shift only"], ["following", "This and following"]] as const).map(([v, label]) => (
                                        <button key={v} type="button" role="radio" aria-checked={form.scope === v} onClick={() => patch({ scope: v })}
                                            className={cn("crm-focus rounded-lg px-3 py-2 text-sm font-semibold transition-colors", form.scope === v ? "bg-surface-card text-text-primary shadow-[var(--crm-shadow-sm)]" : "text-text-secondary hover:text-text-primary")}>{label}</button>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div className="sm:col-span-2">
                            <label htmlFor="sf-client" className="crm-label">Client</label>
                            <Select
                                id="sf-client"
                                value={form.clientId}
                                // A task tied to another client cannot follow the shift to this one.
                                onChange={(v) => patch({ clientId: v, taskId: task && !taskFits(task, v) ? "" : form.taskId })}
                                options={clientOptions}
                                placeholder="Choose a client"
                                disabled={readOnly || saving}
                            />
                        </div>
                        <div className="sm:col-span-2">
                            <label htmlFor="sf-task" className="crm-label">Task</label>
                            <Select id="sf-task" value={form.taskId} onChange={(v) => patch({ taskId: v })} options={taskOptions} disabled={readOnly || saving} />
                            {!form.taskId && <p className="crm-hint">Standalone: set this shift&apos;s own goals, notes and rates below. Attach a task to reuse them across shifts.</p>}
                        </div>
                        <div>
                            <label htmlFor="sf-caregivers" className="crm-label">Caregivers</label>
                            <MultiSelect id="sf-caregivers" value={form.caregiverIds} onChange={(v) => patch({ caregiverIds: v })} options={staffOptions} placeholder="Leave open" disabled={readOnly || saving} />
                            {form.caregiverIds.length === 0 && <p className="crm-hint">Saved as an open shift until someone is assigned.</p>}
                        </div>
                        <div>
                            <label htmlFor="sf-followers" className="crm-label">Followers</label>
                            <MultiSelect id="sf-followers" value={form.followerIds} onChange={(v) => patch({ followerIds: v })} options={staffOptions} placeholder="None" disabled={readOnly || saving} />
                            <p className="crm-hint">Kept informed, not scheduled.</p>
                        </div>

                        <div>
                            <label htmlFor="sf-date" className="crm-label">{form.repeat ? "Starts on" : "Date"}</label>
                            <input id="sf-date" type="date" className="crm-input" value={form.date} disabled={started || form.scope === "following"} onChange={(e) => patch({ date: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="sf-title" className="crm-label">Shift label</label>
                            <input id="sf-title" className="crm-input" placeholder="e.g. Morning care" value={form.title} onChange={(e) => patch({ title: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="sf-start" className="crm-label">Start time</label>
                            <input id="sf-start" type="time" className="crm-input" value={form.startTime} disabled={started} onChange={(e) => patch({ startTime: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="sf-end" className="crm-label">End time</label>
                            <input id="sf-end" type="time" className="crm-input" value={form.endTime} disabled={started} onChange={(e) => patch({ endTime: e.target.value })} />
                            {form.endTime && form.startTime && form.endTime <= form.startTime && <p className="crm-hint">Ends the next day.</p>}
                        </div>

                        {editing === "new" && (
                            <div className="rounded-xl border border-[var(--crm-border)] sm:col-span-2">
                                <label className="flex cursor-pointer items-center gap-3 px-4 py-3">
                                    <input type="checkbox" className="h-4 w-4 accent-[var(--crm-primary-hover)]" checked={form.repeat} onChange={(e) => patch({ repeat: e.target.checked })} />
                                    <span className="flex-1">
                                        <span className="block text-sm font-semibold text-text-primary">Repeat weekly</span>
                                        <span className="block text-sm text-text-muted">Creates this shift on the days you pick, six weeks ahead.</span>
                                    </span>
                                    <Repeat className="h-4 w-4 text-text-muted" aria-hidden="true" />
                                </label>
                                {form.repeat && (
                                    <div className="grid grid-cols-1 gap-x-4 gap-y-4 border-t border-[var(--crm-border)] bg-[var(--crm-subtle)] p-4 sm:grid-cols-2">
                                        <div className="sm:col-span-2">
                                            <span className="crm-label" id="sf-days">On these days</span>
                                            <div role="group" aria-labelledby="sf-days" className="grid grid-cols-7 gap-1.5">
                                                {DAY_NAMES.map((n, i) => {
                                                    const on = form.weekdays.includes(i);
                                                    return (
                                                        <button key={n} type="button" aria-pressed={on} aria-label={DAY_LONG[i]}
                                                            onClick={() => patch({ weekdays: on ? form.weekdays.filter((x) => x !== i) : [...form.weekdays, i].sort() })}
                                                            className={cn("crm-focus rounded-lg border py-2 text-sm font-semibold transition-colors",
                                                                on ? "border-transparent bg-[var(--crm-primary)] text-[var(--crm-on-primary)]" : "border-[var(--crm-border-strong)] bg-surface-card text-text-secondary hover:bg-[var(--crm-hover)]")}>{n}</button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                        <div>
                                            <label htmlFor="sf-interval" className="crm-label">Every</label>
                                            <Select id="sf-interval" value={form.intervalWeeks} onChange={(v) => patch({ intervalWeeks: v })}
                                                options={[{ value: "1", label: "Week" }, { value: "2", label: "2 weeks" }, { value: "3", label: "3 weeks" }, { value: "4", label: "4 weeks" }]} />
                                        </div>
                                        <div>
                                            <label htmlFor="sf-until" className="crm-label">Until <span className="font-normal text-text-muted">(optional)</span></label>
                                            <input id="sf-until" type="date" className="crm-input" value={form.endDate} min={form.date} onChange={(e) => patch({ endDate: e.target.value })} />
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        {task ? (
                            <div className="rounded-xl border border-[var(--crm-border)] bg-[var(--crm-subtle)] p-4 text-sm sm:col-span-2">
                                <p className="font-semibold text-text-primary">From the task “{task.title}”</p>
                                {task.description && <p className="mt-1 text-text-secondary">{task.description}</p>}
                                <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
                                    <div>
                                        <dt className="text-text-muted">Checklist</dt>
                                        <dd className="mt-1 text-text-primary">
                                            {task.checklist.length
                                                ? <ul className="list-disc space-y-0.5 pl-5">{task.checklist.map((g) => <li key={g}>{g}</li>)}</ul>
                                                : "None"}
                                        </dd>
                                    </div>
                                    <div className="space-y-3">
                                        <div><dt className="text-text-muted">Bill rate</dt><dd className="mt-1 text-text-primary">{rate(task.billRateCents) ?? "Client's rate"}</dd></div>
                                        <div><dt className="text-text-muted">Pay rate</dt><dd className="mt-1 text-text-primary">{rate(task.payRateCents) ?? "Caregiver's rate"}</dd></div>
                                    </div>
                                    {task.instructions && <div className="sm:col-span-2"><dt className="text-text-muted">Instructions</dt><dd className="mt-1 whitespace-pre-wrap text-text-primary">{task.instructions}</dd></div>}
                                </dl>
                                <p className="mt-3 text-text-muted">Edit these on the Tasks screen; every shift that has not started picks up the change.</p>
                            </div>
                        ) : (
                            <>
                            <div>
                                <label htmlFor="sf-check" className="crm-label">Daily goals</label>
                                <textarea id="sf-check" rows={4} className="crm-input" placeholder="One task per line" value={form.checklist} onChange={(e) => patch({ checklist: e.target.value })} />
                            </div>
                            <div>
                                <label htmlFor="sf-notes" className="crm-label">Notes</label>
                                <textarea id="sf-notes" rows={4} className="crm-input" value={form.notes} onChange={(e) => patch({ notes: e.target.value })} />
                            </div>
                            <div>
                                <label htmlFor="sf-bill" className="crm-label">Bill rate <span className="font-normal text-text-muted">($ per hour)</span></label>
                                <input id="sf-bill" type="number" min="0" step="0.01" inputMode="decimal" className="crm-input" placeholder="Client's rate" value={form.billRate} onChange={(e) => patch({ billRate: e.target.value })} />
                            </div>
                            <div>
                                <label htmlFor="sf-pay" className="crm-label">Pay rate <span className="font-normal text-text-muted">($ per hour)</span></label>
                                <input id="sf-pay" type="number" min="0" step="0.01" inputMode="decimal" className="crm-input" placeholder="Caregiver's rate" value={form.payRate} onChange={(e) => patch({ payRate: e.target.value })} />
                            </div>
                            </>
                        )}
                    </fieldset>

                    {issues && (
                        <div role="alert" className="mt-5 rounded-xl border border-[color-mix(in_oklab,var(--crm-amber)_35%,transparent)] bg-[var(--crm-amber-soft)] p-4 text-sm">
                            <p className="flex items-center gap-2 font-semibold text-[var(--crm-amber)]"><AlertTriangle className="h-4 w-4" /> {overtimeOff ? "Overtime is not allowed" : "Check before scheduling"}</p>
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
                            <p className="mt-2 text-text-secondary">{overtimeOff ? "Shorten the shift or choose another caregiver. Overtime can be allowed in Settings." : "Change the shift, or choose “Schedule anyway”."}</p>
                        </div>
                    )}
                    {formError && <p role="alert" className="mt-5 rounded-xl bg-[var(--crm-red-soft)] px-3.5 py-2.5 text-sm text-[var(--crm-red)]">{formError}</p>}
                </Dialog>
            )}
        </div>
    );
}
