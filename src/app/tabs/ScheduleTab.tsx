"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
    AlertTriangle, Building2, CalendarDays, CircleAlert, HeartHandshake, Inbox, LayoutGrid, List, ListChecks, Loader2, MapPin, Phone, Plus, Repeat, Search, StickyNote, Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog } from "@/components/crm/Dialog";
import { ChecklistEditor, ChecklistMark } from "@/components/crm/ChecklistEditor";
import { withKinds, type ChecklistEntry, type ChecklistKind } from "@/lib/scheduling/checklist";
import { HoverCard, useHoverCard } from "@/components/crm/HoverCard";
import { MultiSelect, Select } from "@/components/crm/Select";
import { Stat } from "@/components/crm/Stat";
import { Pagination, usePaged } from "@/components/crm/Pagination";
import { MonthCalendar } from "@/components/crm/MonthCalendar";
import { MonthNav, WeekNav, dayLabel, monthLabel } from "@/components/crm/WeekNav";
import { fullAddress, shortAddress } from "@/lib/address";
import { addDays, monthGridDays, monthOf, toZonedParts, weekdayOf, weekStartOf, zonedDateKey } from "@/lib/scheduling/time";
import { parseShiftSource, showsApp } from "@/lib/scheduling/shiftSource";
import type { Linkable, OpenRecord, RecordKind } from "@/lib/dashboardNav";
import { RecordLink } from "@/components/crm/RecordView";
import { STATUS, clock, type Status } from "@/app/tabs/schedule/shiftStatus";

/**
 * The app's own shifts (SH-… records), by week or by month. A week shows three
 * ways: a grid with one row per caregiver (and a last row for shifts nobody is
 * assigned to yet), a grid with one row per task (and a last row for
 * standalone shifts), and a list by day. A month shows as a calendar; a day
 * with more shifts than fit opens as a panel. Create one-off or
 * weekly recurring shifts, reassign, cancel and verify. Overtime (over 40
 * scheduled hours in a week) and double-booking are refused by the server
 * until the scheduler confirms, so the warning is shown here first.
 */

interface Shift {
    shiftId: string; clientId: string; seriesId: string | null; taskId: string | null; date: string; shiftStart: string; shiftEnd: string; hours: number;
    caregiverIds: string[]; followerIds: string[]; title: string; notes: string;
    checklist: Array<{ id: string; description: string; done: boolean; kind?: ChecklistKind; answer?: string }>;
    billRateCents: number | null; payRateCents: number | null; overtimeAllowed?: boolean;
    status: Status; statusLabel: string; lateIn?: boolean; lateOut?: boolean; overdueClockIn: boolean;
    clockedInAt: string | null; clockedOutAt: string | null; cancelReason: string | null; locked: boolean;
}
interface ClientRow {
    clientId: string; name: string; status: string; contractId?: string;
    phone?: string; address?: string; city?: string; state?: string; zip?: string;
    schedule?: string; preferredCaregiver?: string; authorizedHours?: number | null; careNotes?: string;
}
interface TaskRow {
    taskId: string; title: string; clientId: string | null; contractId?: string | null; checklist: string[]; textItems?: string[]; description?: string; instructions?: string;
    billRateCents: number | null; payRateCents: number | null; overtimeAllowed?: boolean; active: boolean;
}
interface StaffRow { staffid: string; firstname?: string; lastname?: string; active?: string | number | boolean; shiftSource?: string }
interface Issues {
    overtime: Array<{ caregiverId: string; week: string; existingHours: number; projectedHours: number; limit: number }>;
    doubleBooked: Array<{ caregiverId: string; shiftId: string; otherShiftId: string; date: string }>;
}

interface Form {
    clientId: string; taskId: string; date: string; startTime: string; endTime: string;
    caregiverIds: string[]; followerIds: string[];
    title: string; notes: string; checklist: ChecklistEntry[]; billRate: string; payRate: string;
    /** This shift (or every shift of the pattern) may take a caregiver past 40 scheduled hours in a week. */
    overtimeAllowed: boolean;
    repeat: boolean; weekdays: number[]; intervalWeeks: string; endDate: string;
    scope: "one" | "following";
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKLY_LIMIT = 40;
/** Above this many active staff the week grid opens on scheduled caregivers only. */
const LARGE_TEAM = 30;
/** Shifts drawn in one day of the month calendar before "+N more". */
const MONTH_CELL_MAX = 3;

const LEGEND: Status[] = ["scheduled", "in_progress", "complete", "missed", "unassigned"];

const pad = (n: number) => String(n).padStart(2, "0");
const dollars = (cents: number | null) => (cents ? (cents / 100).toFixed(2) : "");
const toCents = (v: string) => (v.trim() === "" ? null : Math.round(parseFloat(v) * 100));
const isActive = (s: StaffRow) => s.active === undefined || s.active === true || String(s.active) === "1";
const initialsOf = (name: string) => name.replace(/[^\p{L}\s]/gu, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";

/**
 * Which stretch of time and which layout the scheduler was looking at, kept for
 * the browser session: following a link to a client and coming back lands on
 * the same week, not on today.
 */
const VIEW_KEY = "schedule:view";
interface SavedView { period: "week" | "month"; weekStart: string; month: string; view: "grid" | "tasks" | "list" }
function savedView(): Partial<SavedView> {
    try {
        const v = JSON.parse(sessionStorage.getItem(VIEW_KEY) || "{}") as Partial<SavedView>;
        return {
            period: v.period === "month" ? "month" : v.period === "week" ? "week" : undefined,
            weekStart: /^\d{4}-\d{2}-\d{2}$/.test(v.weekStart ?? "") ? v.weekStart : undefined,
            month: /^\d{4}-\d{2}$/.test(v.month ?? "") ? v.month : undefined,
            view: v.view === "tasks" || v.view === "list" || v.view === "grid" ? v.view : undefined,
        };
    } catch {
        return {}; // no storage (private mode, or the server render): start on this week
    }
}

/** Index a list under one or more keys each, keeping the list's order. */
function groupBy<T>(list: T[], keysOf: (item: T) => string[]): Map<string, T[]> {
    const map = new Map<string, T[]>();
    for (const item of list) {
        for (const key of keysOf(item)) {
            const bucket = map.get(key);
            if (bucket) bucket.push(item); else map.set(key, [item]);
        }
    }
    return map;
}

function clock24(iso: string, tz: string) {
    const p = toZonedParts(new Date(iso), tz);
    return `${pad(p.hour)}:${pad(p.minute)}`;
}

export function ScheduleTab({ onOpen, linkable }: { onOpen?: OpenRecord; linkable?: Linkable } = {}) {
    const [tz, setTz] = useState("America/Los_Angeles");
    const [weekStart, setWeekStart] = useState(() => savedView().weekStart ?? weekStartOf(zonedDateKey(new Date())));
    const [shifts, setShifts] = useState<Shift[]>([]);
    const [clients, setClients] = useState<ClientRow[]>([]);
    const [staff, setStaff] = useState<StaffRow[]>([]);
    const [tasks, setTasks] = useState<TaskRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [clientFilter, setClientFilter] = useState("");
    const [search, setSearch] = useState("");
    const [contracts, setContracts] = useState<Array<{ contractId: string; name: string }>>([]);
    const [view, setView] = useState<"grid" | "tasks" | "list">(() => savedView().view ?? "grid");
    const [period, setPeriod] = useState<"week" | "month">(() => savedView().period ?? "week");
    const [month, setMonth] = useState(() => savedView().month ?? monthOf(zonedDateKey(new Date())));
    useEffect(() => {
        try { sessionStorage.setItem(VIEW_KEY, JSON.stringify({ period, weekStart, month, view })); } catch { /* no storage: nothing to remember */ }
    }, [period, weekStart, month, view]);
    /** The details panel beside the shift the pointer is resting on. */
    const hover = useHoverCard<Shift>();
    /** Which caregivers the week grid lists; null follows the size of the team. */
    const [staffScope, setStaffScope] = useState<"all" | "scheduled" | null>(null);
    /** The day whose shifts are listed in a panel (month view). */
    const [dayOpen, setDayOpen] = useState<string | null>(null);

    const [editing, setEditing] = useState<Shift | "new" | null>(null);
    const [form, setForm] = useState<Form | null>(null);
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const [issues, setIssues] = useState<Issues | null>(null);
    /** The business does not allow overtime: the conflict cannot be overridden. */
    const [overtimeOff, setOvertimeOff] = useState(false);

    const byMonth = period === "month";
    const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
    const monthDays = useMemo(() => monthGridDays(month), [month]);
    // What is loaded: the week, or the whole weeks the month calendar shows.
    const rangeFrom = byMonth ? monthDays[0] : weekStart;
    const rangeTo = byMonth ? monthDays[monthDays.length - 1] : addDays(weekStart, 6);
    const today = zonedDateKey(new Date(), tz);
    const q = search.trim().toLowerCase();

    const [fetching, setFetching] = useState(false);
    const requestSeq = useRef(0);
    const loadShifts = useCallback(async () => {
        // Only the latest request may update the screen: a slow month must not
        // overwrite the week that was asked for after it.
        const seq = ++requestSeq.current;
        setError(null); setFetching(true);
        try {
            const res = await fetch(`/api/admin/shifts?from=${rangeFrom}&to=${rangeTo}`, { cache: "no-store" });
            const data = await res.json();
            if (seq !== requestSeq.current) return;
            if (!res.ok) throw new Error(data.error || "Could not load shifts.");
            setShifts(data.shifts || []);
            if (data.timezone) setTz(data.timezone);
        } catch (err) {
            if (seq === requestSeq.current) setError(err instanceof Error ? err.message : "Could not load shifts.");
        } finally {
            if (seq === requestSeq.current) { setLoading(false); setFetching(false); }
        }
    }, [rangeFrom, rangeTo]);

    useEffect(() => { loadShifts(); }, [loadShifts]);
    useEffect(() => {
        fetch("/api/admin/clients", { cache: "no-store" }).then((r) => r.json()).then((d) => setClients(d.clients || [])).catch(() => {});
        fetch("/api/admin/care-tasks", { cache: "no-store" }).then((r) => r.json()).then((d) => setTasks(d.tasks || [])).catch(() => {});
        fetch("/api/staff", { cache: "no-store" }).then((r) => r.json()).then((d) => setStaff(Array.isArray(d) ? d : d.staff || [])).catch(() => {});
        // Only for the names shown beside a client; the Schedule works without them.
        fetch("/api/admin/contracts", { cache: "no-store" }).then((r) => r.json()).then((d) => setContracts(d.contracts || [])).catch(() => {});
    }, []);

    const clientName = useMemo(() => new Map(clients.map((c) => [c.clientId, c.name])), [clients]);
    const clientById = useMemo(() => new Map(clients.map((c) => [c.clientId, c])), [clients]);
    const contractName = useMemo(() => new Map(contracts.map((c) => [c.contractId, c.name])), [contracts]);
    const taskById = useMemo(() => new Map(tasks.map((t) => [t.taskId, t])), [tasks]);
    const staffName = useMemo(
        () => new Map(staff.map((s) => [String(s.staffid), `${s.firstname ?? ""} ${s.lastname ?? ""}`.trim() || `Staff ${s.staffid}`])),
        [staff],
    );
    const activeStaff = useMemo(() => staff.filter(isActive), [staff]);
    const nameOf = useCallback((id: string) => staffName.get(String(id)) || `Staff ${id}`, [staffName]);

    // Shifts of the range on screen. While another range loads, the previous one is still in memory.
    const ranged = useMemo(() => shifts.filter((s) => s.date >= rangeFrom && s.date <= rangeTo), [shifts, rangeFrom, rangeTo]);
    // Totals are for the week, or for the month itself — not the neighbouring days the calendar shows.
    const live = useMemo(() => ranged.filter((s) => s.status !== "cancelled" && (!byMonth || monthOf(s.date) === month)), [ranged, byMonth, month]);
    const visible = useMemo(() => ranged.filter((s) => !clientFilter || s.clientId === clientFilter), [ranged, clientFilter]);

    // Looked up once per change rather than once per row or cell, so the grid stays quick with a large team.
    const byCaregiver = useMemo(() => groupBy(visible, (s) => s.caregiverIds.map(String)), [visible]);
    const byTaskId = useMemo(() => groupBy(visible, (s) => [s.taskId || ""]), [visible]);
    // Per day, for the list, the month calendar and the day panel; the staff search applies here.
    const byDate = useMemo(
        () => groupBy(visible.filter((s) => !q || s.caregiverIds.some((id) => nameOf(id).toLowerCase().includes(q))), (s) => [s.date]),
        [visible, q, nameOf],
    );

    const scope = staffScope ?? (activeStaff.length > LARGE_TEAM ? "scheduled" : "all");
    // Rows of the caregiver grid: everyone with a shift on screen, plus every
    // active caregiver when listing all staff. A search looks through everyone,
    // so someone with nothing scheduled can still be found.
    const rows = useMemo(() => {
        const ids = new Set(byCaregiver.keys());
        if (scope === "all" || q) for (const s of activeStaff) ids.add(String(s.staffid));
        return Array.from(ids)
            .map((id) => ({ id, name: nameOf(id) }))
            .filter((r) => !q || r.name.toLowerCase().includes(q))
            .sort((x, y) => x.name.localeCompare(y.name));
    }, [activeStaff, byCaregiver, scope, q, nameOf]);

    // Totals come from every shift in the period, not the filtered view:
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
            title: "", notes: "", checklist: [], billRate: "", payRate: "", overtimeAllowed: false,
            repeat: false, weekdays: [new Date(`${date}T12:00:00Z`).getUTCDay()], intervalWeeks: "1", endDate: "", scope: "one",
        });
        setEditing("new");
    };
    const openEdit = (s: Shift) => {
        hover.close();
        setIssues(null); setFormError(null);
        setForm({
            clientId: s.clientId, taskId: s.taskId || "", date: s.date, startTime: clock24(s.shiftStart, tz), endTime: clock24(s.shiftEnd, tz),
            caregiverIds: s.caregiverIds, followerIds: s.followerIds,
            title: s.title, notes: s.notes, checklist: withKinds(s.checklist),
            billRate: dollars(s.billRateCents), payRate: dollars(s.payRateCents), overtimeAllowed: s.overtimeAllowed === true,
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
        const lines = withKinds(form.checklist);
        // A recurring pattern keeps wordings, with the written ones named beside them.
        const pattern = { checklist: lines.map((c) => c.description), textItems: lines.filter((c) => c.kind === "text").map((c) => c.description) };
        // With a task attached, goals, notes and rates are the task's; they are only sent for a standalone shift.
        const own = form.taskId ? {} : { notes: form.notes, billRateCents: toCents(form.billRate), payRateCents: toCents(form.payRate) };
        const shared = {
            clientId: form.clientId, taskId: form.taskId || null, caregiverIds: form.caregiverIds, followerIds: form.followerIds,
            title: form.title, overtimeAllowed: form.overtimeAllowed, ...own,
            ...(confirmed ? { allowOvertime: true, allowDoubleBooking: true } : {}),
        };
        const goals = <T extends object>(value: T) => (form.taskId ? {} : value);
        if (editing === "new") {
            if (form.repeat) {
                return send("/api/admin/shift-series", "POST", {
                    ...shared, ...goals(pattern), weekdays: form.weekdays, startTime: form.startTime, endTime: form.endTime,
                    intervalWeeks: Number(form.intervalWeeks) || 1, startDate: form.date, endDate: form.endDate || null,
                });
            }
            return send("/api/admin/shifts", "POST", { ...shared, ...goals({ checklist: lines }), date: form.date, startTime: form.startTime, endTime: form.endTime });
        }
        if (editing.seriesId && form.scope === "following") {
            return send(`/api/admin/shift-series/${editing.seriesId}`, "PATCH", {
                ...shared, ...goals(pattern), startTime: form.startTime, endTime: form.endTime, effectiveFrom: editing.date,
            });
        }
        // Keep ticks on checklist items whose wording did not change.
        const done = new Map(editing.checklist.map((c) => [c.description, c.done]));
        const timeChanged = form.date !== editing.date || form.startTime !== clock24(editing.shiftStart, tz) || form.endTime !== clock24(editing.shiftEnd, tz);
        return send(`/api/admin/shifts/${editing.shiftId}`, "PATCH", {
            ...shared,
            ...goals({ checklist: lines.map((c) => ({ ...c, done: done.get(c.description) === true })) }),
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
    // In the form, a task that belongs to a contract lists that contract's clients first.
    const formTaskContract = tasks.find((t) => t.taskId === form?.taskId)?.contractId || null;
    const formClientOptions = useMemo(() => {
        if (!formTaskContract) return clientOptions;
        const inContract = new Set(clients.filter((c) => c.contractId === formTaskContract).map((c) => c.clientId));
        return [...clientOptions.filter((o) => inContract.has(o.value)), ...clientOptions.filter((o) => !inContract.has(o.value))];
    }, [clientOptions, clients, formTaskContract]);
    // Caregivers on this shift whose phones list Perfex tasks only: the shift would be invisible to them.
    const notOnAppShifts = useMemo(() => {
        const source = new Map(staff.map((s) => [String(s.staffid), parseShiftSource(s.shiftSource)]));
        return (form?.caregiverIds ?? []).filter((id) => !showsApp(source.get(String(id)) ?? "perfex"));
    }, [staff, form?.caregiverIds]);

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
    const taskOptions = useMemo(() => {
        const fits = (t: TaskRow) => !form?.clientId || taskFits(t, form.clientId);
        const owner = (t: TaskRow) => (t.clientId ? clientName.get(t.clientId) || t.clientId : t.contractId ? `Contract ${t.contractId}` : "Any client");
        return [
            { value: "", label: "No task — standalone shift" },
            ...tasks
                .filter((t) => t.taskId === form?.taskId || t.active)
                // Tasks for the chosen client first; the others bring their own client with them.
                .sort((x, y) => Number(fits(y)) - Number(fits(x)))
                .map((t) => ({ value: t.taskId, label: t.title, hint: `${owner(t)} · ${t.taskId}` })),
        ];
    }, [tasks, form?.taskId, form?.clientId, taskFits, clientName]);
    /** Choosing a task brings its client along: the task's own client, or the only client of its contract. */
    const pickTask = (taskId: string) => {
        const t = tasks.find((x) => x.taskId === taskId);
        if (!t || !form || taskFits(t, form.clientId)) return patch({ taskId });
        const inContract = t.contractId ? clients.filter((c) => c.contractId === t.contractId) : [];
        patch({ taskId, clientId: t.clientId || (inContract.length === 1 ? inContract[0].clientId : "") });
    };
    const formClient = form ? clientById.get(form.clientId) || null : null;
    const task = tasks.find((t) => t.taskId === form?.taskId) || null;
    const rate = (c: number | null) => (c ? `$${(c / 100).toFixed(2)}/hr` : null);

    const noClients = clients.length === 0;
    const openShifts = visible.filter((s) => s.caregiverIds.length === 0);

    const who = (s: Shift) => (s.caregiverIds.length ? s.caregiverIds.map(nameOf).join(", ") : "No caregiver yet");
    /** Everything about a shift on one line: what a screen reader hears for the one-line chips. */
    const describe = (s: Shift) => [
        `${clock(s.shiftStart, tz)}–${clock(s.shiftEnd, tz)}`, clientName.get(s.clientId) || s.clientId, who(s), fullAddress(clientById.get(s.clientId)), s.statusLabel,
    ].filter(Boolean).join(" · ");

    /**
     * A record's name as a link to its page, for roles that may open it;
     * plain text otherwise, so nothing leads to a refusal.
     */
    const recordLink = (kind: RecordKind, id: string, label: string) => (
        <RecordLink target={{ kind, id }} onOpen={onOpen} linkable={linkable} onFollow={hover.close}>{label}</RecordLink>
    );

    /** What the hover panel says about a shift: when, who for, where, who works it, and what is wrong. */
    const shiftDetails = (s: Shift) => {
        const client = clientById.get(s.clientId);
        const shiftTask = s.taskId ? taskById.get(s.taskId) : undefined;
        const address = fullAddress(client);
        const flags = [
            s.overdueClockIn && "Not clocked in yet",
            s.lateIn && "Clocked in late",
            s.lateOut && "Clocked out late",
        ].filter(Boolean) as string[];
        const done = s.checklist.filter((c) => c.done).length;
        const row = (icon: ReactNode, term: string, value: ReactNode) => (
            <div className="flex items-start gap-2.5">
                <span aria-hidden="true" className="mt-0.5 shrink-0 text-text-muted">{icon}</span>
                <div className="min-w-0 flex-1">
                    <dt className="text-xs text-text-muted">{term}</dt>
                    <dd className="break-words text-text-primary">{value}</dd>
                </div>
            </div>
        );
        return (
            <>
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <p className="text-[15px] font-bold tabular-nums text-text-primary">
                            {clock(s.shiftStart, tz)}–{clock(s.shiftEnd, tz)}
                            <span className="ml-1.5 font-normal text-text-muted">{s.hours.toFixed(1)} h</span>
                        </p>
                        <p className="text-text-secondary">
                            {DAY_LONG[weekdayOf(s.date)]}, {dayLabel(s.date)}
                            {s.seriesId && <span className="ml-1.5 inline-flex items-center gap-1 text-text-muted"><Repeat className="h-3 w-3" aria-hidden="true" />Repeats</span>}
                        </p>
                    </div>
                    <span className={cn("crm-pill shrink-0", STATUS[s.status].pill)}>{s.statusLabel || STATUS[s.status].label}</span>
                </div>
                {s.title && <p className="mt-2 font-semibold text-text-primary">{s.title}</p>}
                {flags.length > 0 && (
                    <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-[var(--crm-red-soft)] px-2.5 py-1.5 font-semibold text-[var(--crm-red)]">
                        <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{flags.join(" · ")}
                    </p>
                )}
                <dl className="mt-3 space-y-2.5 border-t border-[var(--crm-border)] pt-3">
                    {row(<HeartHandshake className="h-4 w-4" />, "Client", recordLink("client", s.clientId, client?.name || s.clientId))}
                    {client?.contractId && row(<Building2 className="h-4 w-4" />, "Contract", recordLink("contract", client.contractId, contractName.get(client.contractId) || client.contractId))}
                    {s.taskId && row(<ListChecks className="h-4 w-4" />, "Task", recordLink("task", s.taskId, shiftTask?.title || s.taskId))}
                    {row(<MapPin className="h-4 w-4" />, "Address", address || <span className="text-[var(--crm-amber)]">No address on file</span>)}
                    {client?.phone && row(<Phone className="h-4 w-4" />, "Phone", <a href={`tel:${client.phone}`} className="crm-focus rounded underline-offset-2 hover:underline">{client.phone}</a>)}
                    {row(<Users className="h-4 w-4" />, s.caregiverIds.length > 1 ? "Caregivers" : "Caregiver", s.caregiverIds.length ? who(s) : <span className="text-[var(--crm-amber)]">No caregiver yet</span>)}
                    {s.checklist.length > 0 && row(<ListChecks className="h-4 w-4" />, "Checklist", s.clockedInAt ? `${done} of ${s.checklist.length} done` : `${s.checklist.length} item${s.checklist.length === 1 ? "" : "s"}`)}
                    {s.notes && row(<StickyNote className="h-4 w-4" />, s.taskId ? "Instructions" : "Notes", <span className="line-clamp-3 whitespace-pre-wrap">{s.notes}</span>)}
                    {s.status === "cancelled" && s.cancelReason && row(<CircleAlert className="h-4 w-4" />, "Cancelled because", s.cancelReason)}
                </dl>
                <p className="mt-3 border-t border-[var(--crm-border)] pt-2.5 text-xs text-text-muted">{s.shiftId} · Click the shift to {s.locked ? "open" : "edit"} it.</p>
            </>
        );
    };

    /** One shift as a coloured block; `showWho` adds the caregivers (list view). */
    const chip = (s: Shift, showWho = false) => {
        const st = STATUS[s.status];
        const flag = s.overdueClockIn ? "Not clocked in" : (s.lateIn || s.lateOut) ? "Late" : s.status !== "scheduled" ? st.label : "";
        const place = shortAddress(clientById.get(s.clientId));
        return (
            <button
                key={s.shiftId}
                type="button"
                onClick={() => openEdit(s)}
                {...hover.triggerProps(s)}
                className={cn("crm-focus block w-full rounded-lg px-2.5 py-2 text-left transition-[filter] hover:brightness-[0.97] dark:hover:brightness-110", st.chip)}
            >
                <span className="flex items-center gap-1 text-sm font-bold tabular-nums">
                    {clock(s.shiftStart, tz)}–{clock(s.shiftEnd, tz)}
                    {s.seriesId && <Repeat className="h-3 w-3 shrink-0 opacity-70" aria-label="Recurring" />}
                </span>
                <span className="block truncate text-sm">{clientName.get(s.clientId) || s.clientId}</span>
                {place && (
                    <span className="flex items-center gap-1 text-xs opacity-80">
                        <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">{place}</span>
                    </span>
                )}
                {showWho && <span className="block truncate text-xs opacity-80">{who(s)}</span>}
                {flag && <span className="mt-0.5 block text-xs font-semibold">{flag}</span>}
            </button>
        );
    };

    /** One shift on one line, for a day of the month calendar: start, client, who. */
    const miniChip = (s: Shift) => (
        <button
            key={s.shiftId}
            type="button"
            onClick={() => openEdit(s)}
            {...hover.triggerProps(s)}
            aria-label={describe(s)}
            className={cn("crm-focus flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs transition-[filter] hover:brightness-[0.97] dark:hover:brightness-110", STATUS[s.status].chip)}
        >
            <span className="shrink-0 font-bold tabular-nums">{clock(s.shiftStart, tz)}</span>
            <span className="min-w-0 flex-1 truncate">{clientName.get(s.clientId) || s.clientId}</span>
            {s.caregiverIds.length > 0 && (
                <span className="shrink-0 font-semibold opacity-75">
                    {initialsOf(nameOf(s.caregiverIds[0]))}{s.caregiverIds.length > 1 ? `+${s.caregiverIds.length - 1}` : ""}
                </span>
            )}
        </button>
    );

    /** Open, missed and late shifts: what a scheduler has to act on. */
    const needsAttention = (s: Shift) => s.status === "unassigned" || s.status === "missed" || s.overdueClockIn || !!s.lateIn || !!s.lateOut;
    /** A day's shifts (client filter and staff search applied), cancelled ones last. */
    const dayShifts = (d: string) => {
        const list = byDate.get(d) ?? [];
        return [...list.filter((s) => s.status !== "cancelled"), ...list.filter((s) => s.status === "cancelled")];
    };

    // Rows of whichever grid is showing. Both grids share one table: only who
    // (or what) each row stands for differs.
    interface GridRow { key: string; name: string; /** The record the row stands for, when it has a page. */ record?: { kind: RecordKind; id: string }; sub: string; alert?: boolean; /** An active task nobody is scheduled on this week. */ idle?: boolean; avatar: ReactNode; shifts: Shift[]; add?: (date: string) => void; subtle?: boolean }
    const hoursOf = (list: Shift[]) => list.filter((s) => s.status !== "cancelled").reduce((t, s) => t + s.hours, 0);
    const countLine = (list: Shift[]) => `${list.length} shift${list.length === 1 ? "" : "s"} · ${hoursOf(list).toFixed(1)} h`;
    const circle = "flex h-10 w-10 shrink-0 items-center justify-center rounded-full";

    const caregiverRows: GridRow[] = [
        ...rows.map((r): GridRow => {
            const hours = stats.perCaregiver.get(r.id) || 0;
            return {
                key: r.id, name: r.name, sub: `${hours.toFixed(1)} h${hours > WEEKLY_LIMIT ? " · over 40" : ""}`, alert: hours > WEEKLY_LIMIT,
                avatar: <span aria-hidden="true" className={cn(circle, "bg-[var(--crm-gray-soft)] text-sm font-bold text-text-secondary")}>{initialsOf(r.name)}</span>,
                shifts: byCaregiver.get(r.id) ?? [],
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
    const taskIdsInWeek = new Set(Array.from(byTaskId.keys()).filter(Boolean));
    const taskRows: GridRow[] = [
        ...[
            ...tasks.filter((t) => taskIdsInWeek.has(t.taskId) || (t.active && (!clientFilter || taskFits(t, clientFilter)))),
            // A shift whose task is not in the list (not loaded yet) still gets its row.
            ...Array.from(taskIdsInWeek).filter((id) => !tasks.some((t) => t.taskId === id)).map((id) => ({ taskId: id, title: id, clientId: null as string | null })),
        ]
            .filter((t) => !q || t.title.toLowerCase().includes(q))
            .map((t): GridRow => {
                const list = byTaskId.get(t.taskId) ?? [];
                const owner = t.clientId ? ` · ${clientName.get(t.clientId) || t.clientId}` : "";
                const idle = list.filter((s) => s.status !== "cancelled").length === 0;
                return {
                    key: t.taskId, name: t.title, record: { kind: "task", id: t.taskId }, idle, sub: idle ? `No shifts this week${owner}` : `${countLine(list)}${owner}`, shifts: list,
                    avatar: <span aria-hidden="true" className={cn(circle, idle ? "bg-[var(--crm-amber-soft)] text-[var(--crm-amber)]" : "bg-[var(--crm-primary-soft)] text-[var(--crm-accent-text)]")}><ListChecks className="h-[18px] w-[18px]" /></span>,
                    add: (d) => openNew(d, undefined, t.taskId),
                };
            })
            // Tasks nobody is scheduled on come first, so they cannot be missed.
            .sort((x, y) => Number(!!y.idle) - Number(!!x.idle) || x.name.localeCompare(y.name)),
        (() => {
            const list = byTaskId.get("") ?? [];
            return {
                key: "standalone", name: "Standalone shifts", sub: `Not attached to a task · ${countLine(list)}`, subtle: true, shifts: list,
                avatar: <span aria-hidden="true" className={cn(circle, "bg-[var(--crm-gray-soft)] text-text-secondary")}><CalendarDays className="h-[18px] w-[18px]" /></span>,
                add: (d: string) => openNew(d),
            };
        })(),
    ];
    const idleTasks = taskRows.filter((r) => r.idle).length;
    const byTask = !byMonth && view === "tasks";
    const gridRows = byTask ? taskRows : caregiverRows;
    // The grid shows a page of rows at a time. Its last row (open shifts, or shifts
    // with no task) is not a caregiver or a task, so it stays on every page.
    const gridPages = usePaged(gridRows.slice(0, -1), `${byTask}|${q}|${scope}|${clientFilter}`);
    const pageRows = [...gridPages.rows, gridRows[gridRows.length - 1]];

    const switchPeriod = (p: "week" | "month") => {
        if (p === period) return;
        // Keep looking at the same stretch of time: the month most of the week
        // falls in, or the week of today (else the first week) of the month.
        if (p === "month") setMonth(days.includes(today) ? monthOf(today) : monthOf(addDays(weekStart, 3)));
        else setWeekStart(weekStartOf(monthOf(today) === month ? today : `${month}-01`));
        setPeriod(p);
    };
    const openWeekOf = (d: string) => { setWeekStart(weekStartOf(d)); setPeriod("week"); setDayOpen(null); };
    /** The date a new shift starts on when none was picked: today if it is on screen. */
    const defaultDate = byMonth ? (monthOf(today) === month ? today : `${month}-01`) : days.includes(today) ? today : days[0];
    // The list shows every day of a week, but only the days of a month that have something on them.
    const listDays = byMonth ? monthDays.filter((d) => monthOf(d) === month && (byDate.has(d) || d === today)) : days;
    const searchLabel = byTask ? "Search tasks" : "Search staff";
    // Sticky cells need an opaque colour of their own, or the rows scrolling under them show through.
    const stickyHead = "sticky top-0 border-b border-[var(--crm-border)] bg-[var(--crm-subtle)]";
    const dayList = dayOpen ? dayShifts(dayOpen) : [];

    return (
        <div className="space-y-6">
            {/* The period at a glance */}
            <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
                <Stat icon={CalendarDays} tone="amber" label="Scheduled shifts" value={String(live.length)} sub={`${stats.hours.toFixed(1)} hours this ${period}`} />
                <Stat icon={Users} tone="violet" label="Caregivers scheduled" value={String(stats.perCaregiver.size)} sub={`Of ${activeStaff.length} active staff`} />
                <Stat icon={Inbox} tone="blue" label="Open shifts" value={String(stats.unassigned)} sub={stats.unassigned ? "Waiting for a caregiver" : "Everything is covered"} />
                <Stat icon={CircleAlert} tone="red" label="Needs attention" value={String(stats.attention.length)} sub="Missed, late or not clocked in" />
            </div>

            <div className="crm-card overflow-hidden">
                {/* Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-3 p-4 md:p-5">
                    <div className="flex flex-wrap items-center gap-2">
                        {byMonth
                            ? <MonthNav month={month} today={today} onChange={setMonth} />
                            : <WeekNav weekStart={weekStart} today={today} onChange={setWeekStart} />}
                        <div role="group" aria-label="Period" className="inline-flex overflow-hidden rounded-xl border border-[var(--crm-border-strong)]">
                            {(["week", "month"] as const).map((p) => (
                                <button key={p} type="button" aria-pressed={period === p} onClick={() => switchPeriod(p)}
                                    className={cn("crm-focus h-10 px-3.5 text-sm font-semibold capitalize", period === p ? "bg-[var(--crm-primary-soft)] text-[var(--crm-accent-text)]" : "bg-surface-card text-text-secondary hover:bg-[var(--crm-hover)]")}>
                                    {p}
                                </button>
                            ))}
                        </div>
                        {fetching && !loading && <Loader2 className="h-4 w-4 animate-spin text-text-muted" role="status" aria-label="Loading shifts" />}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="relative w-full sm:w-52">
                            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" aria-hidden="true" />
                            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={searchLabel} aria-label={searchLabel} className="crm-input min-h-10 py-1.5 pl-9" />
                        </div>
                        <Select
                            ariaLabel="Filter by client"
                            className="min-h-10 w-full py-1.5 sm:w-52"
                            value={clientFilter}
                            onChange={setClientFilter}
                            options={[{ value: "", label: "All clients" }, ...clientOptions]}
                        />
                        {!byMonth && view === "grid" && (
                            <div className="hidden md:block">
                                <Select
                                    ariaLabel="Which staff to list"
                                    className="min-h-10 w-48 py-1.5"
                                    value={scope}
                                    onChange={(v) => setStaffScope(v === "scheduled" ? "scheduled" : "all")}
                                    options={[{ value: "all", label: `All staff (${activeStaff.length})` }, { value: "scheduled", label: `Scheduled (${byCaregiver.size})` }]}
                                />
                            </div>
                        )}
                        {!byMonth && (
                            <div role="group" aria-label="View" className="hidden overflow-hidden rounded-xl border border-[var(--crm-border-strong)] md:inline-flex">
                                {([["grid", LayoutGrid, "Week by caregiver"], ["tasks", ListChecks, "Week by task"], ["list", List, "List by day"]] as const).map(([v, Icon, label]) => (
                                    <button key={v} type="button" aria-label={v === "tasks" && idleTasks > 0 ? `${label} (${idleTasks} with no shift this week)` : label} title={label} aria-pressed={view === v} onClick={() => setView(v)}
                                        className={cn("crm-focus relative flex h-10 w-11 items-center justify-center", view === v ? "bg-[var(--crm-primary-soft)] text-[var(--crm-accent-text)]" : "bg-surface-card text-text-secondary hover:bg-[var(--crm-hover)]")}>
                                        <Icon className="h-4 w-4" />
                                        {v === "tasks" && idleTasks > 0 && <span aria-hidden="true" className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[var(--crm-amber)]" />}
                                    </button>
                                ))}
                            </div>
                        )}
                        <button
                            type="button"
                            className="crm-btn crm-btn-primary"
                            disabled={noClients}
                            title={noClients ? "Add or import a client first (Clients)" : undefined}
                            onClick={() => openNew(defaultDate)}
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

                {/* Week grid: caregivers (or tasks) down, days across. Wide screens only; phones get the list.
                    It scrolls inside its own frame once it is taller than the screen, with the day
                    headings and the name column pinned, so a long team list stays readable. */}
                {!loading && !byMonth && (
                    <div className={cn("max-h-[75vh] overflow-auto border-t border-[var(--crm-border)]", view !== "list" ? "hidden md:block" : "hidden")}>
                        <table className="w-full min-w-[1020px] table-fixed border-separate border-spacing-0">
                            <thead>
                                <tr>
                                    <th scope="col" className={cn(stickyHead, "left-0 z-30 px-5 py-3 text-left !text-sm !font-semibold !normal-case !tracking-normal !text-text-primary", byTask ? "w-72" : "w-56")}>{byTask ? "Task" : "Team member"}</th>
                                    {days.map((d, i) => (
                                        <th key={d} scope="col" className={cn(stickyHead, "z-20 border-l px-2 py-2.5 text-center !normal-case !tracking-normal", d === today && "crm-tint-primary")}>
                                            <span className="block text-sm font-medium text-text-muted">{DAY_NAMES[i]}</span>
                                            <span className={cn("mx-auto mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold text-text-primary", d === today && "bg-[var(--crm-primary)] text-[var(--crm-on-primary)]")}>
                                                {Number(d.slice(8))}
                                            </span>
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody className="[&>tr:last-child>*]:border-b-0">
                                {pageRows.map((r) => (
                                    <tr key={r.key} className={cn(r.subtle && "bg-[var(--crm-subtle)]", r.idle && "crm-tint-amber")}>
                                        <th scope="row" className={cn("sticky left-0 z-10 border-b border-[var(--crm-border)] px-5 py-3 text-left align-middle !normal-case !tracking-normal", r.subtle ? "bg-[var(--crm-subtle)]" : "bg-surface-card", r.idle && "crm-tint-amber")}>
                                            <span className="flex items-center gap-3">
                                                {r.avatar}
                                                <span className="min-w-0">
                                                    {r.record && onOpen && linkable?.[r.record.kind]
                                                        ? (
                                                            <button type="button" title={`Open ${r.name}`} onClick={() => onOpen(r.record!)}
                                                                className={cn("crm-focus block w-full rounded text-left text-[15px] font-semibold text-text-primary underline-offset-2 hover:text-[var(--crm-accent-text)] hover:underline", byTask ? "line-clamp-2" : "truncate")}>
                                                                {r.name}
                                                            </button>
                                                        )
                                                        : <span className={cn("block text-[15px] font-semibold text-text-primary", byTask ? "line-clamp-2" : "truncate")} title={r.name}>{r.name}</span>}
                                                    <span className={cn("block truncate text-sm font-normal", r.alert ? "font-semibold text-[var(--crm-red)]" : r.idle ? "font-semibold text-[var(--crm-amber)]" : "text-text-muted")} title={r.sub}>{r.sub}</span>
                                                </span>
                                            </span>
                                        </th>
                                        {days.map((d, i) => {
                                            const cell = r.shifts.filter((s) => s.date === d).sort((x, y) => x.shiftStart.localeCompare(y.shiftStart));
                                            const add = r.add;
                                            return (
                                                <td key={d} className={cn("group border-b border-l border-[var(--crm-border)] p-1.5 align-top", d === today && !r.subtle && "bg-[color-mix(in_oklab,var(--crm-primary-soft)_45%,transparent)]")}>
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
                                    <tr><td colSpan={8} className="px-5 py-8 text-center text-sm text-text-muted">No {byTask ? "tasks" : "staff"} match “{search}”.</td></tr>
                                )}
                                {gridRows.length === 1 && !q && !byTask && scope === "scheduled" && (
                                    <tr><td colSpan={8} className="px-5 py-8 text-center text-sm text-text-muted">
                                        No caregivers are scheduled this week{clientFilter ? " for this client" : ""}. Choose “All staff” to add shifts from the grid.
                                    </td></tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                )}
                {!loading && !byMonth && (
                    <div className={view !== "list" ? "hidden md:block" : "hidden"}>
                        <Pagination paged={gridPages} noun={byTask ? "tasks" : "caregivers"} className="border-t border-[var(--crm-border)] px-4 py-3 md:px-5" />
                    </div>
                )}

                {/* Month calendar. Wide screens only; phones get the list of the month's days. */}
                {!loading && byMonth && (
                    <div className="hidden overflow-x-auto border-t border-[var(--crm-border)] md:block">
                        <MonthCalendar month={month} days={monthDays} today={today} onOpenDay={setDayOpen} onAdd={noClients ? undefined : (d) => openNew(d)}>
                            {(d) => {
                                // A crowded day leads with the shifts that need attention, so they are never the ones hidden.
                                const all = dayShifts(d);
                                const list = [...all.filter(needsAttention), ...all.filter((s) => !needsAttention(s))];
                                // One over the limit is drawn rather than hidden behind a "+1 more" of the same height.
                                const shown = list.length <= MONTH_CELL_MAX + 1 ? list : list.slice(0, MONTH_CELL_MAX);
                                const more = list.length - shown.length;
                                return (
                                    <>
                                        {shown.map(miniChip)}
                                        {more > 0 && (
                                            <button type="button" onClick={() => setDayOpen(d)} className="crm-focus rounded-md px-1.5 py-0.5 text-left text-xs font-semibold text-[var(--crm-accent-text)] hover:bg-[var(--crm-hover)]">
                                                +{more} more
                                            </button>
                                        )}
                                    </>
                                );
                            }}
                        </MonthCalendar>
                    </div>
                )}

                {/* List by day */}
                {!loading && (
                    <div className={cn("border-t border-[var(--crm-border)]", (byMonth || view !== "list") && "md:hidden")}>
                        {listDays.length === 0 && <p className="p-5 text-sm text-text-muted">No shifts in {monthLabel(month)}{q || clientFilter ? " match the filters" : ""}.</p>}
                        {listDays.map((d) => {
                            const list = dayShifts(d);
                            const dayName = DAY_LONG[weekdayOf(d)];
                            return (
                                <section key={d} aria-label={`${dayName}, ${dayLabel(d)}`} className="border-b border-[var(--crm-border)] p-4 last:border-b-0 md:p-5">
                                    <div className="mb-3 flex items-center justify-between gap-3">
                                        <h3 className="text-[15px] font-semibold text-text-primary">
                                            {dayName}, {dayLabel(d)}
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

            {/* One day of the month: every shift, however many there are. Hidden while a shift is open, back when it closes. */}
            {dayOpen && !editing && (
                <Dialog
                    open
                    size="lg"
                    onClose={() => setDayOpen(null)}
                    title={`${DAY_LONG[weekdayOf(dayOpen)]}, ${dayLabel(dayOpen)}`}
                    description={dayList.length ? countLine(dayList) : undefined}
                    footer={(
                        <>
                            <button type="button" className="crm-btn crm-btn-secondary mr-auto" onClick={() => openWeekOf(dayOpen)}>Open this week</button>
                            <button type="button" className="crm-btn crm-btn-secondary" onClick={() => setDayOpen(null)}>Close</button>
                            <button type="button" className="crm-btn crm-btn-primary" disabled={noClients} onClick={() => openNew(dayOpen)}>
                                <Plus className="h-4 w-4" /> Add shift
                            </button>
                        </>
                    )}
                >
                    {dayList.length === 0
                        ? <p className="text-sm text-text-muted">No shifts{q || clientFilter ? " match the filters" : ""} on this day.</p>
                        : <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{dayList.map((s) => chip(s, true))}</div>}
                </Dialog>
            )}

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
                                options={formClientOptions}
                                placeholder="Choose a client"
                                disabled={readOnly || saving}
                            />
                            {!form.clientId && formTaskContract && (
                                <p className="crm-hint">This task covers every client of contract {formTaskContract}. Choose which one this shift is for; they are listed first.</p>
                            )}
                            {formClient && (
                                <dl aria-label="Client details" className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2.5 rounded-xl border border-[var(--crm-border)] bg-[var(--crm-subtle)] px-4 py-3 text-sm sm:grid-cols-2">
                                    {onOpen && (linkable?.client || linkable?.contract) && (
                                        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 sm:col-span-2">
                                            <dt className="sr-only">Open</dt>
                                            {linkable?.client && <dd>{recordLink("client", formClient.clientId, "Client details")}</dd>}
                                            {linkable?.contract && formClient.contractId && (
                                                <dd className="flex min-w-0 items-center gap-1.5"><span className="shrink-0 text-text-muted">Contract</span>{recordLink("contract", formClient.contractId, contractName.get(formClient.contractId) || formClient.contractId)}</dd>
                                            )}
                                        </div>
                                    )}
                                    <div className="flex items-start gap-2 sm:col-span-2">
                                        <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
                                        <div className="min-w-0">
                                            <dt className="sr-only">Address</dt>
                                            <dd className={fullAddress(formClient) ? "text-text-primary" : "text-[var(--crm-amber)]"}>
                                                {fullAddress(formClient) || "No address on file. Add one on the Clients page so caregivers know where to go."}
                                            </dd>
                                        </div>
                                    </div>
                                    {formClient.phone && (
                                        <div className="flex items-start gap-2">
                                            <Phone className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
                                            <div><dt className="sr-only">Phone</dt><dd className="text-text-primary">{formClient.phone}</dd></div>
                                        </div>
                                    )}
                                    {formClient.preferredCaregiver && <div><dt className="text-text-muted">Preferred caregiver</dt><dd className="text-text-primary">{formClient.preferredCaregiver}</dd></div>}
                                    {formClient.schedule && <div><dt className="text-text-muted">Usual schedule</dt><dd className="text-text-primary">{formClient.schedule}</dd></div>}
                                    {formClient.authorizedHours != null && <div><dt className="text-text-muted">Authorized hours</dt><dd className="text-text-primary">{formClient.authorizedHours}</dd></div>}
                                    {formClient.careNotes && <div className="sm:col-span-2"><dt className="text-text-muted">Care notes</dt><dd className="line-clamp-4 whitespace-pre-wrap text-text-primary">{formClient.careNotes}</dd></div>}
                                </dl>
                            )}
                        </div>
                        <div className="sm:col-span-2">
                            <label htmlFor="sf-task" className="crm-label">Task</label>
                            <Select id="sf-task" value={form.taskId} onChange={pickTask} options={taskOptions} disabled={readOnly || saving} />
                            {!form.taskId && <p className="crm-hint">Standalone: set this shift&apos;s own checklist, notes and rates below. Attach a task to reuse them across shifts.</p>}
                        </div>
                        <div>
                            <label htmlFor="sf-caregivers" className="crm-label">Caregivers</label>
                            <MultiSelect id="sf-caregivers" value={form.caregiverIds} onChange={(v) => patch({ caregiverIds: v })} options={staffOptions} placeholder="Leave open" disabled={readOnly || saving} />
                            {form.caregiverIds.length === 0 && <p className="crm-hint">Saved as an open shift until someone is assigned.</p>}
                            {notOnAppShifts.length > 0 && (
                                <p className="crm-hint flex items-start gap-1.5 !text-[var(--crm-amber)]" role="status">
                                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                    <span>
                                        {notOnAppShifts.map(nameOf).join(", ")} will not see this shift on {notOnAppShifts.length === 1 ? "their phone, which is" : "their phones, which are"} set to Perfex only. Change “Mobile shifts” on the Staff page to App only or Both.
                                    </span>
                                </p>
                            )}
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
                                                ? (
                                                    <ul className="space-y-1.5">
                                                        {withKinds(task.checklist, task.textItems).map((g, i) => (
                                                            <li key={`${i}-${g.description}`} className="flex items-start gap-2">
                                                                <ChecklistMark kind={g.kind} className="mt-0.5 !h-4 !w-4" />
                                                                <span className="min-w-0 [overflow-wrap:anywhere]">{g.description}{g.kind === "text" && <span className="text-text-muted"> (text answer)</span>}</span>
                                                            </li>
                                                        ))}
                                                    </ul>
                                                )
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
                            <div className="sm:col-span-2">
                                <label htmlFor="sf-check" className="crm-label">Checklist</label>
                                <ChecklistEditor id="sf-check" items={form.checklist} onChange={(checklist) => patch({ checklist })} disabled={readOnly || saving} emptyText="No checklist items. Add what the caregiver should do on this shift, or attach a task to use its list." />
                                {!readOnly && <p className="crm-hint">Tick: the caregiver ticks the item off. Text: the caregiver types an answer, such as a reading.</p>}
                                {editing !== "new" && editing.checklist.some((c) => c.kind === "text" && c.answer) && (
                                    <dl aria-label="Answers written by the caregiver" className="mt-3 space-y-2 rounded-xl border border-[var(--crm-border)] bg-[var(--crm-subtle)] px-4 py-3 text-sm">
                                        {editing.checklist.filter((c) => c.kind === "text" && c.answer).map((c) => (
                                            <div key={c.id}>
                                                <dt className="text-text-muted">{c.description}</dt>
                                                <dd className="whitespace-pre-wrap text-text-primary [overflow-wrap:anywhere]">{c.answer}</dd>
                                            </div>
                                        ))}
                                    </dl>
                                )}
                            </div>
                            <div className="sm:col-span-2">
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

                    {/* Overtime is allowed shift by shift, or by the task the shift is attached to. */}
                    {(!readOnly || form.overtimeAllowed || task?.overtimeAllowed) && (
                        <label className={cn("mt-5 flex items-start gap-3 rounded-xl border border-[var(--crm-border)] px-4 py-3", readOnly || task?.overtimeAllowed ? "bg-[var(--crm-subtle)]" : "cursor-pointer")}>
                            <input
                                type="checkbox"
                                id="sf-overtime"
                                className="mt-1 h-4 w-4 accent-[var(--crm-primary-hover)]"
                                checked={form.overtimeAllowed || task?.overtimeAllowed === true}
                                disabled={readOnly || saving || task?.overtimeAllowed === true}
                                onChange={(e) => patch({ overtimeAllowed: e.target.checked })}
                                aria-describedby="sf-overtime-hint"
                            />
                            <span>
                                <span className="block text-sm font-semibold text-text-primary">Allow overtime {form.repeat ? "on these shifts" : "on this shift"}</span>
                                <span id="sf-overtime-hint" className="block text-sm text-text-muted">
                                    {task?.overtimeAllowed
                                        ? `Allowed by the task “${task.title}”. You still see the hours and confirm before it is saved.`
                                        : `Lets ${form.repeat ? "them" : "it"} take a caregiver past ${WEEKLY_LIMIT} scheduled hours in a week. You still see the hours and confirm. Left off, a shift that would pass ${WEEKLY_LIMIT} hours is refused.`}
                                </span>
                            </span>
                        </label>
                    )}

                    {issues && (
                        <div role="alert" className="mt-5 rounded-xl border border-[color-mix(in_oklab,var(--crm-amber)_35%,transparent)] bg-[var(--crm-amber-soft)] p-4 text-sm">
                            <p className="flex items-center gap-2 font-semibold text-[var(--crm-amber)]"><AlertTriangle className="h-4 w-4" /> {overtimeOff ? "Overtime is not allowed on this shift" : "Check before scheduling"}</p>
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
                            <p className="mt-2 text-text-secondary">{overtimeOff ? "Shorten the shift, choose another caregiver, or tick “Allow overtime” above and save again." : "Change the shift, or choose “Schedule anyway”."}</p>
                        </div>
                    )}
                    {formError && <p role="alert" className="mt-5 rounded-xl bg-[var(--crm-red-soft)] px-3.5 py-2.5 text-sm text-[var(--crm-red)]">{formError}</p>}
                </Dialog>
            )}

            {hover.shown && (
                <HoverCard rect={hover.shown.rect} label="Shift details" {...hover.cardProps}>
                    {shiftDetails(hover.shown.item)}
                </HoverCard>
            )}
        </div>
    );
}
