"use client";

import { useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

/** Rows on one page of a list. */
export const PAGE_SIZE = 25;
/** Room left above a list when it is scrolled back into view, so the page's top bar does not cover it. */
const HEADER_CLEARANCE = 72;

export interface Paged<T> {
    /** The rows of the current page. */
    rows: T[];
    page: number;
    pageCount: number;
    total: number;
    /** 1-based position of the first and last row shown (0 when the list is empty). */
    from: number;
    to: number;
    setPage: (page: number) => void;
}

/**
 * One page of a list that is already in memory.
 *
 * `resetKey` is whatever narrows the list (search text, filters, the week on
 * screen): when it changes, the list goes back to its first page. A page that
 * no longer exists (rows were removed) falls back to the last one.
 *
 * `showIndex` is the position of a row that must be on screen on arrival (a
 * record reached by a link): the list opens on that row's page until the
 * reader picks another.
 */
export function usePaged<T>(items: T[], resetKey: string = "", pageSize: number = PAGE_SIZE, showIndex: number = -1): Paged<T> {
    // No page picked yet (or the list was narrowed since): the page follows `showIndex`.
    const [picked, setPicked] = useState<{ page: number; key: string } | null>(null);
    const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
    const arrival = showIndex >= 0 ? Math.floor(showIndex / pageSize) + 1 : 1;
    const page = Math.min(picked && picked.key === resetKey ? picked.page : arrival, pageCount);
    const start = (page - 1) * pageSize;
    return {
        rows: items.length > pageSize ? items.slice(start, start + pageSize) : items,
        page,
        pageCount,
        total: items.length,
        from: items.length === 0 ? 0 : start + 1,
        to: Math.min(items.length, start + pageSize),
        setPage: (next) => setPicked({ page: Math.min(Math.max(1, next), pageCount), key: resetKey }),
    };
}

/**
 * "Showing 26–50 of 132 clients" with Previous and Next. Renders nothing
 * while everything fits on one page.
 */
export function Pagination({ paged, noun, className = "" }: {
    paged: Pick<Paged<unknown>, "page" | "pageCount" | "total" | "from" | "to" | "setPage">;
    /** Plural name of what is listed, e.g. "clients". */
    noun: string;
    className?: string;
}) {
    const { page, pageCount, total, from, to, setPage } = paged;
    const nav = useRef<HTMLElement>(null);
    if (pageCount <= 1) return null;
    /** Change page, then show the new page from its first row: the reader is at the bottom of the old one. */
    const go = (next: number) => {
        setPage(next);
        const list = nav.current?.previousElementSibling ?? nav.current?.parentElement?.previousElementSibling;
        if (!(list instanceof HTMLElement)) return;
        requestAnimationFrame(() => {
            list.scrollTop = 0; // a list that scrolls inside its own frame
            if (list.getBoundingClientRect().top >= HEADER_CLEARANCE) return; // its top is already on screen
            list.style.scrollMarginTop = `${HEADER_CLEARANCE}px`;
            list.scrollIntoView({ block: "start" });
        });
    };
    return (
        <nav ref={nav} aria-label={`Pages of ${noun}`} className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-1 ${className}`}>
            <p className="text-sm text-text-secondary" aria-live="polite">
                Showing <span className="font-semibold tabular-nums text-text-primary">{from}–{to}</span> of{" "}
                <span className="font-semibold tabular-nums text-text-primary">{total}</span> {noun}
            </p>
            <div className="flex items-center gap-2">
                <button type="button" className="crm-btn crm-btn-secondary" onClick={() => go(page - 1)} disabled={page <= 1}>
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Previous
                </button>
                <span className="px-1 text-sm tabular-nums text-text-secondary">Page {page} of {pageCount}</span>
                <button type="button" className="crm-btn crm-btn-secondary" onClick={() => go(page + 1)} disabled={page >= pageCount}>
                    Next <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
            </div>
        </nav>
    );
}

/**
 * A list shown a page at a time, with its Previous / Next row underneath.
 * For lists inside a loop (one per contract, say), where a hook cannot be
 * called directly.
 */
export function PagedList<T>({ items, noun, resetKey, pageSize, className, children }: {
    items: T[];
    noun: string;
    resetKey?: string;
    pageSize?: number;
    /** Classes for the Previous / Next row. */
    className?: string;
    children: (rows: T[]) => ReactNode;
}) {
    const paged = usePaged(items, resetKey, pageSize);
    return (
        <>
            {children(paged.rows)}
            <Pagination paged={paged} noun={noun} className={className} />
        </>
    );
}
