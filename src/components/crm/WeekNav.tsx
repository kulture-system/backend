"use client";

import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { addDays, weekStartOf } from "@/lib/scheduling/time";

/** "Dec 21" from a YYYY-MM-DD key, without any timezone shift. */
export function dayLabel(dateKey: string) {
    const [y, m, d] = dateKey.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** Previous / next week around a Sunday-start week, plus a jump back to today. */
export function WeekNav({ weekStart, today, onChange }: { weekStart: string; today: string; onChange: (weekStart: string) => void }) {
    const end = addDays(weekStart, 6);
    return (
        <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-stretch overflow-hidden rounded-xl border border-[var(--crm-border-strong)] bg-surface-card">
                <button type="button" className="crm-focus px-3 text-text-secondary hover:bg-[var(--crm-hover)]" aria-label="Previous week" onClick={() => onChange(addDays(weekStart, -7))}>
                    <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="flex min-h-10 items-center gap-2 border-x border-[var(--crm-border-strong)] px-3.5 text-sm font-semibold text-text-primary" aria-live="polite">
                    <CalendarDays className="h-4 w-4 text-text-muted" aria-hidden="true" />
                    {dayLabel(weekStart)} – {dayLabel(end)}, {end.slice(0, 4)}
                </span>
                <button type="button" className="crm-focus px-3 text-text-secondary hover:bg-[var(--crm-hover)]" aria-label="Next week" onClick={() => onChange(addDays(weekStart, 7))}>
                    <ChevronRight className="h-4 w-4" />
                </button>
            </div>
            <button type="button" className="crm-btn crm-btn-secondary" onClick={() => onChange(weekStartOf(today))}>Today</button>
        </div>
    );
}
