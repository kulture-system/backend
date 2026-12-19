"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

interface Props {
    open: boolean;
    title: string;
    description?: string;
    onClose: () => void;
    /** Block closing while a request is in flight. */
    busy?: boolean;
    size?: "md" | "lg";
    children: ReactNode;
    footer?: ReactNode;
}

/**
 * Modal dialog in the ambient-depth language: blurred dark backdrop, elevated
 * glass panel, quick fade-up. Closes on Escape or backdrop click, moves focus
 * into the panel on open and returns it to the trigger on close.
 */
export function Dialog({ open, title, description, onClose, busy = false, size = "md", children, footer }: Props) {
    const titleId = useId();
    const panelRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        const previous = document.activeElement as HTMLElement | null;
        panelRef.current?.focus();
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !busy) onClose();
        };
        window.addEventListener("keydown", onKey);
        return () => {
            window.removeEventListener("keydown", onKey);
            previous?.focus?.();
        };
    }, [open, busy, onClose]);

    if (!open) return null;
    return (
        <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-md sm:items-center sm:p-4"
            onClick={busy ? undefined : onClose}
        >
            <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                tabIndex={-1}
                onClick={(e) => e.stopPropagation()}
                className={cn(
                    "ad-enter flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-surface-modal outline-none sm:rounded-2xl",
                    "shadow-[0_0_0_1px_var(--ad-border-hover),0_24px_80px_rgba(0,0,0,0.55),0_0_120px_rgb(var(--accent)/0.08)]",
                    size === "lg" ? "sm:max-w-3xl" : "sm:max-w-xl",
                )}
            >
                <div className="flex items-start justify-between gap-4 border-b border-border-modal px-5 py-4">
                    <div className="min-w-0">
                        <h2 id={titleId} className="text-base font-semibold tracking-tight text-text-primary">{title}</h2>
                        {description && <p className="mt-0.5 text-xs text-text-muted">{description}</p>}
                    </div>
                    <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="ad-btn ad-btn-ghost -mr-2 px-2">
                        <X className="h-4 w-4" />
                    </button>
                </div>
                <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
                {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border-modal px-5 py-3">{footer}</div>}
            </div>
        </div>
    );
}
