"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, CalendarDays, Phone } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog } from "@/components/crm/Dialog";
import { dayLabel } from "@/components/crm/WeekNav";
import { ALERT_LABEL, ALERT_ORDER, type AlertKind } from "@/lib/scheduling/alerts";

interface Alert {
    kind: AlertKind; minutes: number; text: string; shiftId: string; title: string; date: string; time: string;
    clientName: string; clientPhone: string; caregivers: Array<{ name: string; phone: string }>;
}

const TONE: Record<AlertKind, string> = {
    not_clocked_in: "crm-pill--red",
    not_clocked_out: "crm-pill--amber",
    unassigned: "crm-pill--violet",
    missed: "crm-pill--red",
};

/** How often the list is refreshed while the dashboard is open. */
const REFRESH_MS = 60_000;

/**
 * The bell in the top bar: how many shifts need attention right now (nobody
 * clocked in, still clocked in, missed, unassigned), and the list behind the
 * number. It refreshes every minute and when the window gets focus again.
 */
export function ShiftAlertsBell({ onOpenSchedule }: { onOpenSchedule: () => void }) {
    const [alerts, setAlerts] = useState<Alert[]>([]);
    const [open, setOpen] = useState(false);

    const load = useCallback(async () => {
        try {
            const res = await fetch("/api/admin/alerts", { cache: "no-store" });
            if (res.ok) setAlerts((await res.json()).alerts ?? []);
        } catch {
            // Keep the last list; the next refresh tries again.
        }
    }, []);

    useEffect(() => {
        const first = setTimeout(load, 0);
        const timer = setInterval(load, REFRESH_MS);
        window.addEventListener("focus", load);
        return () => { clearTimeout(first); clearInterval(timer); window.removeEventListener("focus", load); };
    }, [load]);

    const count = alerts.length;
    return (
        <>
            <button
                type="button"
                onClick={() => { setOpen(true); load(); }}
                aria-label={count === 0 ? "Shift alerts: none" : `Shift alerts: ${count} need attention`}
                title="Shift alerts"
                className="crm-btn crm-btn-ghost crm-btn-icon relative"
            >
                <Bell className="h-4 w-4" />
                {count > 0 && (
                    <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--crm-red)] px-1 text-[11px] font-bold leading-none text-white">
                        {count > 99 ? "99+" : count}
                    </span>
                )}
            </button>

            <Dialog
                open={open}
                size="lg"
                onClose={() => setOpen(false)}
                title="Shift alerts"
                description={count === 0 ? "Checked just now." : "An alert clears by itself once the caregiver clocks in or out, or the shift is assigned or cancelled."}
                footer={(
                    <>
                        <button type="button" className="crm-btn crm-btn-secondary" onClick={() => setOpen(false)}>Close</button>
                        <button type="button" className="crm-btn crm-btn-primary" onClick={() => { setOpen(false); onOpenSchedule(); }}>
                            <CalendarDays className="h-4 w-4" /> Open schedule
                        </button>
                    </>
                )}
            >
                {count === 0 ? (
                    <p className="rounded-xl bg-[var(--crm-green-soft)] px-4 py-3 text-[15px] text-[var(--crm-green)]">Nothing needs attention. Every shift under way has someone clocked in.</p>
                ) : (
                    <div className="space-y-5">
                        {ALERT_ORDER.filter((kind) => alerts.some((a) => a.kind === kind)).map((kind) => (
                            <section key={kind} aria-label={ALERT_LABEL[kind]}>
                                <h3 className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                                    <span className={cn("crm-pill", TONE[kind])}>{ALERT_LABEL[kind]}</span>
                                    <span className="font-normal text-text-muted">{alerts.filter((a) => a.kind === kind).length}</span>
                                </h3>
                                <ul className="mt-2 divide-y divide-[var(--crm-border)] rounded-xl border border-[var(--crm-border-strong)]">
                                    {alerts.filter((a) => a.kind === kind).map((a) => (
                                        <li key={a.shiftId} className="p-3.5">
                                            <p className="font-semibold text-text-primary">{a.clientName}<span className="font-normal text-text-muted"> · {dayLabel(a.date)}, {a.time}</span></p>
                                            <p className="mt-0.5 text-sm text-text-secondary">{a.text}</p>
                                            <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-sm text-text-muted">
                                                {a.caregivers.map((c) => (
                                                    <span key={c.name} className="inline-flex items-center gap-1.5">
                                                        {c.name}
                                                        {c.phone && <a href={`tel:${c.phone}`} className="crm-focus inline-flex items-center gap-1 rounded font-semibold text-[var(--crm-accent-text)] hover:underline"><Phone className="h-3 w-3" aria-hidden="true" />{c.phone}</a>}
                                                    </span>
                                                ))}
                                                {a.clientPhone && <span className="inline-flex items-center gap-1.5">Client <a href={`tel:${a.clientPhone}`} className="crm-focus inline-flex items-center gap-1 rounded font-semibold text-[var(--crm-accent-text)] hover:underline"><Phone className="h-3 w-3" aria-hidden="true" />{a.clientPhone}</a></span>}
                                                <span>{a.shiftId}{a.title ? ` · ${a.title}` : ""}</span>
                                            </p>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        ))}
                    </div>
                )}
            </Dialog>
        </>
    );
}
