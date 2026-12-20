import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const TONE = {
    amber: "bg-[var(--crm-amber-soft)] text-[var(--crm-amber)]",
    violet: "bg-[var(--crm-violet-soft)] text-[var(--crm-violet)]",
    blue: "bg-[var(--crm-blue-soft)] text-[var(--crm-blue)]",
    red: "bg-[var(--crm-red-soft)] text-[var(--crm-red)]",
    green: "bg-[var(--crm-green-soft)] text-[var(--crm-green)]",
} as const;

/** One headline number with its label, a line of context and a tinted icon. */
export function Stat({ icon: Icon, tone, label, value, sub }: { icon: LucideIcon; tone: keyof typeof TONE; label: string; value: string; sub: string }) {
    return (
        <div className="crm-card flex items-start justify-between gap-3 p-5">
            <div className="min-w-0">
                <p className="text-sm font-semibold text-text-secondary">{label}</p>
                <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums text-text-primary">{value}</p>
                <p className="mt-1 text-sm text-text-muted">{sub}</p>
            </div>
            <span aria-hidden="true" className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", TONE[tone])}><Icon className="h-[18px] w-[18px]" /></span>
        </div>
    );
}
