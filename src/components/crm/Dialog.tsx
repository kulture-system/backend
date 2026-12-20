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
    /** "xl" is for previews (a document, an image) that need the width. */
    size?: "md" | "lg" | "xl";
    children: ReactNode;
    footer?: ReactNode;
}

/**
 * Modal dialog: dimmed backdrop, bordered panel, quick fade-up. Closes on
 * Escape or backdrop click, moves focus into the panel when it opens and
 * returns it to the trigger when it closes.
 */
export function Dialog({ open, title, description, onClose, busy = false, size = "md", children, footer }: Props) {
    const titleId = useId();
    const panelRef = useRef<HTMLDivElement>(null);

    // Callers usually pass a fresh `onClose` each render. Reading it and `busy`
    // through refs keeps the effect below tied to `open` alone — otherwise it
    // re-ran on every keystroke in the form and pulled focus out of the field
    // being typed in.
    const onCloseRef = useRef(onClose);
    const busyRef = useRef(busy);
    useEffect(() => { onCloseRef.current = onClose; busyRef.current = busy; });

    useEffect(() => {
        if (!open) return;
        const previous = document.activeElement as HTMLElement | null;
        panelRef.current?.focus();
        const onKey = (e: KeyboardEvent) => {
            // A dropdown inside the dialog handles its own Escape and marks it.
            if (e.key === "Escape" && !e.defaultPrevented && !busyRef.current) onCloseRef.current();
        };
        window.addEventListener("keydown", onKey);
        return () => {
            window.removeEventListener("keydown", onKey);
            previous?.focus?.();
        };
    }, [open]);

    if (!open) return null;
    return (
        <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-[rgba(38,34,32,0.55)] p-0 sm:items-center sm:p-6"
            onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
        >
            <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                tabIndex={-1}
                className={cn(
                    "crm-enter flex max-h-[92vh] w-full flex-col rounded-t-2xl border border-[var(--crm-border)] bg-surface-modal shadow-[var(--crm-shadow-lg)] outline-none sm:rounded-2xl",
                    size === "xl" ? "sm:max-w-5xl" : size === "lg" ? "sm:max-w-2xl" : "sm:max-w-lg",
                )}
            >
                <div className="flex items-start justify-between gap-4 px-6 pb-2 pt-6">
                    <div className="min-w-0">
                        <h2 id={titleId} className="text-xl font-bold tracking-tight text-text-primary">{title}</h2>
                        {description && <p className="mt-1 text-sm text-text-secondary">{description}</p>}
                    </div>
                    <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="crm-btn crm-btn-secondary crm-btn-icon shrink-0">
                        <X className="h-4 w-4" />
                    </button>
                </div>
                <div className="flex-1 overflow-y-auto px-6 py-4">{children}</div>
                {footer && <div className="flex flex-wrap items-center justify-end gap-2 px-6 pb-6 pt-2">{footer}</div>}
            </div>
        </div>
    );
}
