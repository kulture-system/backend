"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type MouseEvent, type ReactNode } from "react";

/** How long the pointer rests on something before its card opens, and how long the card waits before closing. */
const OPEN_AFTER_MS = 320;
const CLOSE_AFTER_MS = 140;
const GAP = 8;

interface Shown<T> { item: T; rect: DOMRect }

/**
 * Details in a small panel beside whatever the pointer rests on (or the
 * keyboard focuses). One panel serves a whole screen: spread `triggerProps`
 * on each thing that has details and render one `<HoverCard>` with `card`.
 *
 * The panel can be moved into — so it may hold links — and closes when the
 * pointer leaves both it and its trigger, on Escape, and when the page
 * scrolls. Screens without a pointer never open it: put the same information
 * somewhere they can reach by tapping.
 */
export function useHoverCard<T>() {
    const [shown, setShown] = useState<Shown<T> | null>(null);
    const openTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const isShown = useRef(false);
    useEffect(() => { isShown.current = !!shown; });
    // Focus opens the card only when Tab brought it there: not when a click did,
    // nor when a dialog hands the focus back as it closes.
    const tabbed = useRef(false);
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { tabbed.current = e.key === "Tab"; };
        const onPointer = () => { tabbed.current = false; };
        window.addEventListener("keydown", onKey, true);
        window.addEventListener("pointerdown", onPointer, true);
        return () => {
            window.removeEventListener("keydown", onKey, true);
            window.removeEventListener("pointerdown", onPointer, true);
        };
    }, []);

    const close = useCallback(() => {
        clearTimeout(openTimer.current);
        clearTimeout(closeTimer.current);
        setShown(null);
    }, []);
    const closeSoon = useCallback(() => {
        clearTimeout(openTimer.current);
        closeTimer.current = setTimeout(() => setShown(null), CLOSE_AFTER_MS);
    }, []);
    const open = useCallback((item: T, el: HTMLElement) => {
        clearTimeout(openTimer.current);
        clearTimeout(closeTimer.current);
        // Moving from one trigger to the next swaps the card at once; the wait is only for the first.
        openTimer.current = setTimeout(() => setShown({ item, rect: el.getBoundingClientRect() }), isShown.current ? 60 : OPEN_AFTER_MS);
    }, []);

    useEffect(() => () => { clearTimeout(openTimer.current); clearTimeout(closeTimer.current); }, []);

    // A card belongs to a position on screen: once that moves, or Escape is pressed, it goes.
    useEffect(() => {
        if (!shown) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
        window.addEventListener("scroll", close, true);
        window.addEventListener("resize", close);
        window.addEventListener("keydown", onKey);
        return () => {
            window.removeEventListener("scroll", close, true);
            window.removeEventListener("resize", close);
            window.removeEventListener("keydown", onKey);
        };
    }, [shown, close]);

    const triggerProps = useCallback((item: T) => ({
        onMouseEnter: (e: MouseEvent<HTMLElement>) => {
            if (window.matchMedia("(hover: none)").matches) return;
            open(item, e.currentTarget);
        },
        onMouseLeave: closeSoon,
        onFocus: (e: FocusEvent<HTMLElement>) => { if (tabbed.current) open(item, e.currentTarget); },
        onBlur: closeSoon,
    }), [open, closeSoon]);

    const cardProps = {
        onMouseEnter: () => clearTimeout(closeTimer.current),
        onMouseLeave: closeSoon,
    };

    return { shown, triggerProps, cardProps, close };
}

/**
 * The panel itself: placed to the right of its trigger, or to the left when
 * there is no room, and kept inside the window.
 */
export function HoverCard({ rect, label, children, onMouseEnter, onMouseLeave }: {
    rect: DOMRect; label: string; children: ReactNode; onMouseEnter: () => void; onMouseLeave: () => void;
}) {
    const ref = useRef<HTMLDivElement>(null);
    // Measured and placed before paint, straight on the element: the card never
    // shows in the wrong spot first, and placing it costs no second render.
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const { width, height } = el.getBoundingClientRect();
        const roomRight = window.innerWidth - rect.right - GAP;
        const left = roomRight >= width + GAP
            ? rect.right + GAP
            : rect.left - GAP - width >= GAP
                ? rect.left - GAP - width
                : Math.max(GAP, Math.min(rect.left, window.innerWidth - width - GAP));
        // Beside the trigger when it fits to one side; otherwise underneath it (or above).
        const beside = left >= rect.right || left + width <= rect.left;
        const top = beside
            ? Math.max(GAP, Math.min(rect.top, window.innerHeight - height - GAP))
            : rect.bottom + GAP + height <= window.innerHeight ? rect.bottom + GAP : Math.max(GAP, rect.top - GAP - height);
        el.style.left = `${left}px`;
        el.style.top = `${top}px`;
        el.style.visibility = "visible";
    }, [rect, children]);

    return (
        <div
            ref={ref}
            role="group"
            aria-label={label}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
            style={{ left: 0, top: 0, visibility: "hidden" }}
            className="crm-enter fixed z-[70] w-80 max-w-[calc(100vw-1rem)] rounded-xl border border-[var(--crm-border-strong)] bg-surface-modal p-4 text-sm shadow-[var(--crm-shadow-lg)]"
        >
            {children}
        </div>
    );
}
