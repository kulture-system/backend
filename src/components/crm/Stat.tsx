import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const TONE = {
    teal: "bg-[var(--crm-primary-soft)] text-[var(--crm-accent-text)]",
    amber: "bg-[var(--crm-amber-soft)] text-[var(--crm-amber)]",
    violet: "bg-[var(--crm-violet-soft)] text-[var(--crm-violet)]",
    blue: "bg-[var(--crm-blue-soft)] text-[var(--crm-blue)]",
    red: "bg-[var(--crm-red-soft)] text-[var(--crm-red)]",
    green: "bg-[var(--crm-green-soft)] text-[var(--crm-green)]",
} as const;

/**
 * One headline number: a tinted icon, its label, the number (optionally "of"
 * a total) and a line of context.
 */
export function Stat({ icon: Icon, tone, label, value, of, sub }: { icon: LucideIcon; tone: keyof typeof TONE; label: string; value: string; of?: string; sub: string }) {
    return (
        // Phones show two cards a row: the icon sits above the text there, so the words keep the full width.
        <div className="crm-card flex flex-col items-start gap-3 p-4 sm:flex-row sm:gap-4 sm:p-5">
            <span aria-hidden="true" className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl sm:h-12 sm:w-12", TONE[tone])}><Icon className="h-5 w-5 sm:h-[22px] sm:w-[22px]" /></span>
            <div className="min-w-0">
                <p className="text-sm font-semibold text-text-secondary">{label}</p>
                <p className="mt-0.5 text-3xl font-bold tracking-tight tabular-nums text-text-primary">
                    {value}
                    {of !== undefined && <span className="ml-1.5 text-lg font-semibold text-text-muted">/ {of}</span>}
                </p>
                <p className="mt-0.5 text-sm text-text-muted">{sub}</p>
            </div>
        </div>
    );
}
