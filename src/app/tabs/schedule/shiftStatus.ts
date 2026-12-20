import { toZonedParts } from "@/lib/scheduling/time";

/**
 * What every screen that draws a shift agrees on: the name and colours of each
 * status, and how a time is written. Used by the Schedule and by the lists of
 * upcoming shifts on a client's and a task's details.
 */

export type Status = "unassigned" | "scheduled" | "in_progress" | "missed" | "complete" | "verified" | "cancelled";

// One colour pair per status, used by the shift chips, the badges and the
// legend. Colour never stands alone: any status other than plain "Scheduled"
// is also written on the chip.
export const STATUS: Record<Status, { label: string; chip: string; pill: string; dot: string }> = {
    scheduled:   { label: "Scheduled",   chip: "bg-[var(--crm-blue-soft)] text-[var(--crm-blue)]",     pill: "crm-pill--blue",   dot: "bg-[var(--crm-blue)]" },
    in_progress: { label: "In progress", chip: "bg-[var(--crm-violet-soft)] text-[var(--crm-violet)]", pill: "crm-pill--violet", dot: "bg-[var(--crm-violet)]" },
    complete:    { label: "Complete",    chip: "bg-[var(--crm-green-soft)] text-[var(--crm-green)]",   pill: "crm-pill--green",  dot: "bg-[var(--crm-green)]" },
    verified:    { label: "Verified",    chip: "bg-[var(--crm-green-soft)] text-[var(--crm-green)]",   pill: "crm-pill--green",  dot: "bg-[var(--crm-green)]" },
    missed:      { label: "Missed",      chip: "bg-[var(--crm-red-soft)] text-[var(--crm-red)]",       pill: "crm-pill--red",    dot: "bg-[var(--crm-red)]" },
    unassigned:  { label: "Open",        chip: "border border-dashed border-[color-mix(in_oklab,var(--crm-amber)_55%,transparent)] bg-[var(--crm-amber-soft)] text-[var(--crm-amber)]", pill: "crm-pill--amber", dot: "bg-[var(--crm-amber)]" },
    cancelled:   { label: "Cancelled",   chip: "bg-[var(--crm-gray-soft)] text-text-muted line-through", pill: "",               dot: "bg-[var(--text-muted)]" },
};

/** "7a", "1:30p" — short enough for a grid cell. */
export function clock(iso: string, tz: string) {
    const p = toZonedParts(new Date(iso), tz);
    const h = p.hour % 12 || 12;
    return `${h}${p.minute ? `:${String(p.minute).padStart(2, "0")}` : ""}${p.hour < 12 ? "a" : "p"}`;
}
