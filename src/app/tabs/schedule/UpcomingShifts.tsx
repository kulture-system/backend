"use client";

import { useEffect, useState } from "react";
import { Loader2, Repeat } from "lucide-react";
import { cn } from "@/lib/utils";
import { DetailCard, RecordLink } from "@/components/crm/RecordView";
import { Pagination, usePaged } from "@/components/crm/Pagination";
import { dayLabel } from "@/components/crm/WeekNav";
import { addDays, weekdayOf, zonedDateKey } from "@/lib/scheduling/time";
import type { Linkable, OpenRecord } from "@/lib/dashboardNav";
import { STATUS, clock, type Status } from "./shiftStatus";

/** How far ahead the list looks, today included. */
const DAYS_AHEAD = 14;
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

interface ShiftRow {
    shiftId: string; clientId: string; seriesId: string | null; taskId: string | null; date: string; shiftStart: string; shiftEnd: string; hours: number;
    caregiverIds: string[]; title: string; status: Status; statusLabel: string;
}
interface StaffRow { staffid: string; firstname?: string; lastname?: string }
type Loaded = { state: "loading" } | { state: "hidden" } | { state: "failed" } | { state: "ready"; shifts: ShiftRow[]; tz: string; staff: Map<string, string> };

/**
 * The shifts of one client, or the shifts using one task, from today through
 * the next two weeks. Shown only to roles that may see the Schedule: for the
 * others the card is left out rather than shown refused.
 */
export function UpcomingShifts({ clientId, taskId, clientNames, onOpen, linkable }: {
    /** Only this client's shifts. */
    clientId?: string;
    /** Only shifts attached to this task. */
    taskId?: string;
    /** Names for the Client column, which shows when the list is not for one client. */
    clientNames?: Map<string, string>;
    onOpen?: OpenRecord; linkable?: Linkable;
}) {
    const [data, setData] = useState<Loaded>({ state: "loading" });

    useEffect(() => {
        let stale = false;
        const from = zonedDateKey(new Date());
        const to = addDays(from, DAYS_AHEAD - 1);
        (async () => {
            try {
                const res = await fetch(`/api/admin/shifts?from=${from}&to=${to}${clientId ? `&clientId=${encodeURIComponent(clientId)}` : ""}`, { cache: "no-store" });
                if (res.status === 401 || res.status === 403) { if (!stale) setData({ state: "hidden" }); return; }
                const body = await res.json();
                if (!res.ok) throw new Error(body.error);
                // Names are a nicety: without them the list still shows, by staff number.
                const staffRows: StaffRow[] = await fetch("/api/staff", { cache: "no-store" })
                    .then((r) => (r.ok ? r.json() : []))
                    .then((d) => (Array.isArray(d) ? d : d.staff || []))
                    .catch(() => []);
                const shifts = ((body.shifts || []) as ShiftRow[]).filter((s) => !taskId || s.taskId === taskId);
                if (!stale) {
                    setData({
                        state: "ready", shifts, tz: body.timezone || "America/Los_Angeles",
                        staff: new Map(staffRows.map((s) => [String(s.staffid), [s.firstname, s.lastname].filter(Boolean).join(" ")])),
                    });
                }
            } catch {
                if (!stale) setData({ state: "failed" });
            }
        })();
        return () => { stale = true; };
    }, [clientId, taskId]);

    const pages = usePaged(data.state === "ready" ? data.shifts : [], `${clientId}|${taskId}`, 10);
    if (data.state === "hidden") return null;
    const showClient = !clientId;
    const hours = data.state === "ready" ? data.shifts.filter((s) => s.status !== "cancelled").reduce((sum, s) => sum + s.hours, 0) : 0;

    return (
        <DetailCard
            title="Upcoming shifts"
            description={`Today through the next ${DAYS_AHEAD} days.`}
            aside={data.state === "ready" && data.shifts.length > 0 && (
                <span className="crm-pill">{data.shifts.length} shift{data.shifts.length === 1 ? "" : "s"} · {hours.toFixed(1)} h</span>
            )}
        >
            {data.state === "loading" && <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-[var(--crm-accent-text)]" aria-label="Loading shifts" /></div>}
            {data.state === "failed" && <p role="alert" className="text-sm text-[var(--crm-red)]">The shifts could not be loaded. Reload the page to try again.</p>}
            {data.state === "ready" && data.shifts.length === 0 && (
                <p className="text-sm text-text-muted">Nothing scheduled in the next {DAYS_AHEAD} days. Add a shift from the Schedule.</p>
            )}
            {data.state === "ready" && data.shifts.length > 0 && (
                <>
                <ul className="-mx-2 divide-y divide-[var(--crm-border)]">
                    {pages.rows.map((s) => {
                        const names = s.caregiverIds.map((id) => data.staff.get(id) || `Staff ${id}`).join(", ");
                        return (
                            <li key={s.shiftId} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-2 py-2.5 text-[15px]">
                                <p className="w-full shrink-0 font-semibold tabular-nums text-text-primary sm:w-56">
                                    {DAY_NAMES[weekdayOf(s.date)]}, {dayLabel(s.date)}
                                    <span className="ml-2 font-normal text-text-secondary">{clock(s.shiftStart, data.tz)}–{clock(s.shiftEnd, data.tz)}</span>
                                    {s.seriesId && <Repeat className="ml-1.5 inline h-3 w-3 text-text-muted" aria-label="Repeats" />}
                                </p>
                                <p className="min-w-0 flex-1 truncate text-text-secondary">
                                    {showClient && (
                                        <>
                                            <RecordLink target={{ kind: "client", id: s.clientId }} onOpen={onOpen} linkable={linkable} className="align-bottom">
                                                {clientNames?.get(s.clientId) || s.clientId}
                                            </RecordLink>
                                            <span aria-hidden="true" className="mx-1.5 text-text-muted">·</span>
                                        </>
                                    )}
                                    {names || <span className="text-[var(--crm-amber)]">No caregiver yet</span>}
                                </p>
                                <span className={cn("crm-pill shrink-0", STATUS[s.status]?.pill)}>{s.statusLabel || STATUS[s.status]?.label || s.status}</span>
                            </li>
                        );
                    })}
                </ul>
                <Pagination paged={pages} noun="shifts" className="mt-3" />
                </>
            )}
        </DetailCard>
    );
}
