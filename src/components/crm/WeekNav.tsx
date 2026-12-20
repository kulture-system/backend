"use client";

import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { addDays, addMonths, monthOf, weekStartOf } from "@/lib/scheduling/time";

/** "Dec 21" from a YYYY-MM-DD key, without any timezone shift. */
export function dayLabel(dateKey: string) {
    const [y, m, d] = dateKey.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** "December 2026" from a YYYY-MM key. */
export function monthLabel(monthKey: string) {
    const [y, m] = monthKey.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** Previous / next around a period label, plus a jump back to today. Shared by the week and month pickers. */
function PeriodNav({ label, unit, onPrev, onNext, onToday }: { label: string; unit: "week" | "month"; onPrev: () => void; onNext: () => void; onToday: () => void }) {
    return (
        <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-stretch overflow-hidden rounded-xl border border-[var(--crm-border-strong)] bg-surface-card">
                <button type="button" className="crm-focus px-3 text-text-secondary hover:bg-[var(--crm-hover)]" aria-label={`Previous ${unit}`} onClick={onPrev}>
                    <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="flex min-h-10 items-center gap-2 border-x border-[var(--crm-border-strong)] px-3.5 text-sm font-semibold text-text-primary" aria-live="polite">
                    <CalendarDays className="h-4 w-4 text-text-muted" aria-hidden="true" />
                    {label}
                </span>
                <button type="button" className="crm-focus px-3 text-text-secondary hover:bg-[var(--crm-hover)]" aria-label={`Next ${unit}`} onClick={onNext}>
                    <ChevronRight className="h-4 w-4" />
                </button>
            </div>
            <button type="button" className="crm-btn crm-btn-secondary" onClick={onToday}>Today</button>
        </div>
    );
}

/** Previous / next week around a Sunday-start week, plus a jump back to today. */
export function WeekNav({ weekStart, today, onChange }: { weekStart: string; today: string; onChange: (weekStart: string) => void }) {
    const end = addDays(weekStart, 6);
    return (
        <PeriodNav
            unit="week"
            label={`${dayLabel(weekStart)} – ${dayLabel(end)}, ${end.slice(0, 4)}`}
            onPrev={() => onChange(addDays(weekStart, -7))}
            onNext={() => onChange(addDays(weekStart, 7))}
            onToday={() => onChange(weekStartOf(today))}
        />
    );
}

/** Previous / next month around a YYYY-MM key, plus a jump back to this month. */
export function MonthNav({ month, today, onChange }: { month: string; today: string; onChange: (month: string) => void }) {
    return (
        <PeriodNav
            unit="month"
            label={monthLabel(month)}
            onPrev={() => onChange(addMonths(month, -1))}
            onNext={() => onChange(addMonths(month, 1))}
            onToday={() => onChange(monthOf(today))}
        />
    );
}
