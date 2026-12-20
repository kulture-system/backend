"use client";

import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { monthOf, weekdayOf } from "@/lib/scheduling/time";
import { dayLabel } from "@/components/crm/WeekNav";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * A month as whole weeks: one cell per day, with the day number (opens the
 * day), an add button, and whatever the caller draws for that day. Days from
 * the neighbouring months are shown muted so every week is complete.
 */
export function MonthCalendar({ month, days, today, onOpenDay, onAdd, children }: {
    /** YYYY-MM */
    month: string;
    /** Whole weeks of YYYY-MM-DD keys, from `monthGridDays`. */
    days: string[];
    today: string;
    onOpenDay: (date: string) => void;
    /** Omit to hide the add buttons. */
    onAdd?: (date: string) => void;
    children: (date: string) => ReactNode;
}) {
    const weeks = Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7));
    return (
        <table className="w-full min-w-[860px] table-fixed border-separate border-spacing-0">
            <thead>
                <tr>
                    {days.slice(0, 7).map((d) => (
                        <th key={d} scope="col" className="border-l border-[var(--crm-border)] px-2 py-2.5 text-center first:border-l-0">
                            <abbr title={DAY_LONG[weekdayOf(d)]} className="no-underline">{DAY_NAMES[weekdayOf(d)]}</abbr>
                        </th>
                    ))}
                </tr>
            </thead>
            <tbody>
                {weeks.map((week) => (
                    <tr key={week[0]}>
                        {week.map((d) => {
                            const outside = monthOf(d) !== month;
                            const isToday = d === today;
                            const name = `${DAY_LONG[weekdayOf(d)]}, ${dayLabel(d)}`;
                            return (
                                <td
                                    key={d}
                                    className={cn(
                                        "group h-[8.25rem] border-l border-t border-[var(--crm-border)] p-1.5 align-top first:border-l-0",
                                        outside && "bg-[var(--crm-subtle)]",
                                        isToday && "bg-[color-mix(in_oklab,var(--crm-primary-soft)_55%,transparent)]",
                                    )}
                                >
                                    <div className="mb-1 flex items-center justify-between">
                                        <button
                                            type="button"
                                            onClick={() => onOpenDay(d)}
                                            aria-label={`Open ${name}`}
                                            aria-current={isToday ? "date" : undefined}
                                            className={cn(
                                                "crm-focus flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-sm font-bold tabular-nums hover:bg-[var(--crm-hover)]",
                                                isToday ? "bg-[var(--crm-primary)] text-[var(--crm-on-primary)] hover:bg-[var(--crm-primary)]" : outside ? "font-medium text-text-muted" : "text-text-primary",
                                            )}
                                        >
                                            {/* The 1st carries the month so the edges of the grid are unambiguous. */}
                                            {Number(d.slice(8)) === 1 || d === days[0] ? dayLabel(d) : Number(d.slice(8))}
                                        </button>
                                        {onAdd && (
                                            <button
                                                type="button"
                                                onClick={() => onAdd(d)}
                                                aria-label={`Add shift on ${name}`}
                                                className="crm-focus flex h-7 w-7 items-center justify-center rounded-lg text-text-muted opacity-0 transition-opacity hover:bg-[var(--crm-hover)] hover:text-text-primary focus-visible:opacity-100 group-hover:opacity-100"
                                            >
                                                <Plus className="h-4 w-4" aria-hidden="true" />
                                            </button>
                                        )}
                                    </div>
                                    <div className="flex flex-col gap-1">{children(d)}</div>
                                </td>
                            );
                        })}
                    </tr>
                ))}
            </tbody>
        </table>
    );
}
