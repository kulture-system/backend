"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Linkable, OpenRecord, RecordTarget } from "@/lib/dashboardNav";

/**
 * The pieces a record's details view is made of — a client, a task — so each
 * reads the same way: where you came from, what it is, then cards of facts.
 */

/**
 * A record's name as a link to its details, for roles that may open it; plain
 * text otherwise, so nothing leads to a refusal.
 */
export function RecordLink({ target, onOpen, linkable, onFollow, className, children }: {
    target: RecordTarget; onOpen?: OpenRecord; linkable?: Linkable;
    /** Runs just before leaving, e.g. to close the panel the link sits in. */
    onFollow?: () => void; className?: string; children: ReactNode;
}) {
    if (!onOpen || !linkable?.[target.kind]) return <span className={cn("font-semibold text-text-primary", className)}>{children}</span>;
    return (
        <button
            type="button"
            onClick={() => { onFollow?.(); onOpen(target); }}
            className={cn("crm-focus inline-flex max-w-full items-center gap-1 rounded text-left font-semibold text-[var(--crm-accent-text)] underline-offset-2 hover:underline", className)}
        >
            <span className="truncate">{children}</span>
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </button>
    );
}

/** The top of a details view: the way back, the record's name, its state and its actions. */
export function RecordHeader({ backLabel, onBack, icon, title, pills, meta, actions }: {
    backLabel: string; onBack: () => void; icon: ReactNode; title: string; pills?: ReactNode; meta?: ReactNode; actions?: ReactNode;
}) {
    // Arriving from a link further down another page: start at the top of this one.
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        for (let el = ref.current?.parentElement; el; el = el.parentElement) {
            if (el.scrollTop > 0) el.scrollTop = 0;
        }
        window.scrollTo(0, 0);
    }, []);
    return (
        <div ref={ref} className="space-y-4">
            <button type="button" onClick={onBack} className="crm-btn crm-btn-ghost -ml-2">
                <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {backLabel}
            </button>
            <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
                <div className="flex min-w-0 items-start gap-4">
                    <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[var(--crm-primary-soft)] text-[var(--crm-accent-text)]">{icon}</span>
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                            <h2 className="text-2xl font-bold tracking-tight text-text-primary [overflow-wrap:anywhere]">{title}</h2>
                            {pills}
                        </div>
                        {meta && <p className="mt-1 text-sm text-text-muted">{meta}</p>}
                    </div>
                </div>
                {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
            </div>
        </div>
    );
}

/** One titled card of a details view. */
export function DetailCard({ title, description, aside, className, children }: {
    title: string; description?: ReactNode; aside?: ReactNode; className?: string; children: ReactNode;
}) {
    return (
        <section className={cn("crm-card p-5 md:p-6", className)}>
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-[10rem] flex-1">
                    <h3 className="text-base font-bold tracking-tight text-text-primary">{title}</h3>
                    {description && <p className="mt-0.5 text-sm text-text-muted">{description}</p>}
                </div>
                {aside && <div className="flex shrink-0 flex-wrap items-center gap-2">{aside}</div>}
            </div>
            {children}
        </section>
    );
}

/** A list of labelled facts: one column on phones, two from tablets up. */
export function DetailList({ children }: { children: ReactNode }) {
    return <dl className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2">{children}</dl>;
}

/** One labelled fact. With nothing to show it says so, so a blank is never mistaken for a loading gap. */
export function Detail({ label, wide, children }: { label: string; wide?: boolean; children?: ReactNode }) {
    const empty = children === undefined || children === null || children === "" || children === false;
    return (
        <div className={cn("min-w-0", wide && "sm:col-span-2")}>
            <dt className="text-sm text-text-muted">{label}</dt>
            <dd className={cn("mt-0.5 text-[15px] [overflow-wrap:anywhere]", empty ? "text-text-muted" : "text-text-primary")}>{empty ? "Not set" : children}</dd>
        </div>
    );
}
