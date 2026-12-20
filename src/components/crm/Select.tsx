"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Dropdowns for the workspace: `Select` (pick one) and `MultiSelect` (pick
 * several, shown as chips). Both replace the browser's native menu so every
 * dropdown looks and behaves the same, and both are fully keyboard-operable
 * (arrows, Home/End, Enter, Escape, type to search).
 *
 * The menu is rendered in a portal and positioned against the trigger, so it
 * is never clipped by a scrolling dialog or table.
 */

export interface Option {
    value: string;
    label: string;
    /** Secondary text shown muted on the right (an ID, a role…). */
    hint?: string;
}

interface Position { left: number; top: number; width: number; maxHeight: number; above: boolean }

/** Open state, outside-click/scroll dismissal and placement for one menu. */
function useMenu() {
    const [open, setOpen] = useState(false);
    const [pos, setPos] = useState<Position | null>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);

    const place = useCallback(() => {
        const el = triggerRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const below = window.innerHeight - r.bottom - 12;
        const above = r.top - 12;
        const flip = below < 220 && above > below;
        setPos({
            left: r.left,
            width: r.width,
            top: flip ? r.top - 6 : r.bottom + 6,
            maxHeight: Math.max(160, Math.min(340, flip ? above : below)),
            above: flip,
        });
    }, []);

    useLayoutEffect(() => {
        if (open) place();
    }, [open, place]);

    useEffect(() => {
        if (!open) return;
        const onDown = (e: MouseEvent) => {
            const t = e.target as Node;
            if (!triggerRef.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false);
        };
        // Scrolling inside the menu itself must not move or close it.
        const onScroll = (e: Event) => { if (!menuRef.current?.contains(e.target as Node)) place(); };
        // The trigger grows as chips are added; keep the menu attached to its edge.
        const resize = new ResizeObserver(place);
        if (triggerRef.current) resize.observe(triggerRef.current);
        document.addEventListener("mousedown", onDown);
        window.addEventListener("scroll", onScroll, true);
        window.addEventListener("resize", place);
        return () => {
            resize.disconnect();
            document.removeEventListener("mousedown", onDown);
            window.removeEventListener("scroll", onScroll, true);
            window.removeEventListener("resize", place);
        };
    }, [open, place]);

    const close = useCallback((refocus = true) => {
        setOpen(false);
        if (refocus) triggerRef.current?.focus();
    }, []);

    return { open, setOpen, close, pos, triggerRef, menuRef };
}

function Menu({ open, pos, menuRef, children }: { open: boolean; pos: Position | null; menuRef: RefObject<HTMLDivElement | null>; children: ReactNode }) {
    if (!open || !pos || typeof document === "undefined") return null;
    const { left, top, width, above } = pos;
    // Portalled to <body>, so it carries the `crm` class itself to pick up the theme tokens.
    return createPortal(
        <div
            ref={menuRef}
            className="crm crm-menu fixed z-[70] flex flex-col !bg-surface-card"
            style={{ left, top, width, minWidth: 200, transform: above ? "translateY(-100%)" : undefined }}
        >
            {children}
        </div>,
        document.body,
    );
}

/** Filter box + option list with a roving "active" row. Shared by both dropdowns. */
function OptionList({ listId, options, isSelected, onPick, onEscape, searchable, maxHeight, multi, emptyText }: {
    listId: string; options: Option[]; isSelected: (v: string) => boolean; onPick: (v: string) => void; onEscape: () => void;
    searchable: boolean; maxHeight: number; multi: boolean; emptyText: string;
}) {
    const [query, setQuery] = useState("");
    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        return q ? options.filter((o) => `${o.label} ${o.hint ?? ""}`.toLowerCase().includes(q)) : options;
    }, [options, query]);
    const [active, setActive] = useState(() => Math.max(0, options.findIndex((o) => isSelected(o.value))));
    const listRef = useRef<HTMLDivElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);

    // Focus lands in the menu on open so the keyboard works straight away.
    useEffect(() => { (searchable ? searchRef.current : listRef.current)?.focus(); }, [searchable]);
    useEffect(() => {
        listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
    }, [active]);

    const onKeyDown = (e: KeyboardEvent) => {
        const last = shown.length - 1;
        if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(last, i + 1)); }
        else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
        else if (e.key === "Home") { e.preventDefault(); setActive(0); }
        else if (e.key === "End") { e.preventDefault(); setActive(last); }
        else if (e.key === "Enter" || (e.key === " " && !searchable)) { e.preventDefault(); if (shown[active]) onPick(shown[active].value); }
        // preventDefault tells an enclosing dialog this Escape was for the menu, not for it.
        else if (e.key === "Escape") { e.preventDefault(); onEscape(); }
        else if (e.key === "Tab") onEscape();
    };

    return (
        <div onKeyDown={onKeyDown} className="flex min-h-0 flex-col" style={{ maxHeight }}>
            {searchable && (
                <div className="relative mb-1 shrink-0">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" aria-hidden="true" />
                    <input
                        ref={searchRef}
                        value={query}
                        onChange={(e) => { setQuery(e.target.value); setActive(0); }}
                        placeholder="Search…"
                        aria-label="Search options"
                        aria-controls={listId}
                        className="w-full rounded-lg border border-[var(--crm-border)] bg-bg-input py-2 pl-8 pr-2 text-sm text-text-primary outline-none placeholder:text-placeholder-input focus:border-[var(--crm-primary-hover)]"
                    />
                </div>
            )}
            <div
                ref={listRef}
                id={listId}
                role="listbox"
                aria-multiselectable={multi || undefined}
                tabIndex={searchable ? -1 : 0}
                className="min-h-0 flex-1 overflow-y-auto outline-none"
            >
                {shown.length === 0 && <p className="px-2.5 py-2 text-sm text-text-muted">{emptyText}</p>}
                {shown.map((o, i) => {
                    const selected = isSelected(o.value);
                    return (
                        <div
                            key={o.value}
                            role="option"
                            aria-selected={selected}
                            data-index={i}
                            data-active={i === active}
                            onMouseEnter={() => setActive(i)}
                            onClick={() => onPick(o.value)}
                            className="crm-option"
                        >
                            {multi && (
                                <span
                                    aria-hidden="true"
                                    className={cn(
                                        "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                                        selected ? "border-transparent bg-[var(--crm-primary)] text-[var(--crm-on-primary)]" : "border-[var(--crm-border-strong)] bg-bg-input",
                                    )}
                                >
                                    {selected && <Check className="h-3 w-3" strokeWidth={3} />}
                                </span>
                            )}
                            <span className="min-w-0 flex-1 truncate">{o.label}</span>
                            {o.hint && <span className="shrink-0 text-xs font-normal text-text-muted">{o.hint}</span>}
                            {!multi && selected && <Check className="h-4 w-4 shrink-0 text-[var(--crm-accent-text)]" aria-hidden="true" />}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

interface BaseProps {
    options: Option[];
    id?: string;
    /** Use when there is no visible <label htmlFor={id}>. */
    ariaLabel?: string;
    placeholder?: string;
    disabled?: boolean;
    className?: string;
    /** Show a filter box. Defaults to on once there are more than 8 options. */
    searchable?: boolean;
    /** Leading icon inside the trigger. */
    icon?: ReactNode;
}

export function Select({ value, onChange, options, id, ariaLabel, placeholder = "Select…", disabled, className, searchable, icon }: BaseProps & {
    value: string; onChange: (value: string) => void;
}) {
    const { open, setOpen, close, pos, triggerRef, menuRef } = useMenu();
    const listId = useId();
    const current = options.find((o) => o.value === value);

    return (
        <>
            <button
                ref={triggerRef}
                id={id}
                type="button"
                role="combobox"
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-controls={open ? listId : undefined}
                aria-label={ariaLabel}
                disabled={disabled}
                onClick={() => setOpen((o) => !o)}
                onKeyDown={(e) => {
                    if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setOpen(true); }
                }}
                className={cn("crm-input flex items-center gap-2", className)}
            >
                {icon && <span className="shrink-0 text-text-muted" aria-hidden="true">{icon}</span>}
                <span className={cn("min-w-0 flex-1 truncate", !current && "text-placeholder-input")}>{current ? current.label : placeholder}</span>
                <ChevronDown className={cn("h-4 w-4 shrink-0 text-text-muted transition-transform", open && "rotate-180")} aria-hidden="true" />
            </button>
            <Menu open={open} pos={pos} menuRef={menuRef}>
                <OptionList
                    listId={listId}
                    options={options}
                    multi={false}
                    searchable={searchable ?? options.length > 8}
                    maxHeight={pos?.maxHeight ?? 300}
                    isSelected={(v) => v === value}
                    onPick={(v) => { onChange(v); close(); }}
                    onEscape={() => close()}
                    emptyText="No matches"
                />
            </Menu>
        </>
    );
}

export function MultiSelect({ value, onChange, options, id, ariaLabel, placeholder = "Select…", disabled, className, searchable, icon }: BaseProps & {
    value: string[]; onChange: (value: string[]) => void;
}) {
    const { open, setOpen, close, pos, triggerRef, menuRef } = useMenu();
    const listId = useId();
    const label = useMemo(() => new Map(options.map((o) => [o.value, o.label])), [options]);
    const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);

    return (
        <>
            <button
                ref={triggerRef}
                id={id}
                type="button"
                role="combobox"
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-controls={open ? listId : undefined}
                aria-label={ariaLabel}
                disabled={disabled}
                onClick={() => setOpen((o) => !o)}
                onKeyDown={(e) => {
                    if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setOpen(true); }
                    if (e.key === "Backspace" && value.length > 0) onChange(value.slice(0, -1));
                }}
                className={cn("crm-input flex items-center gap-2 py-1.5", className)}
            >
                {icon && <span className="shrink-0 text-text-muted" aria-hidden="true">{icon}</span>}
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    {value.length === 0 && <span className="py-0.5 text-placeholder-input">{placeholder}</span>}
                    {value.map((v) => (
                        <span key={v} className="inline-flex max-w-full items-center gap-1 rounded-md bg-[var(--crm-gray-soft)] py-0.5 pl-2 pr-1 text-sm font-medium text-text-primary">
                            <span className="truncate">{label.get(v) ?? v}</span>
                            {!disabled && (
                                <span
                                    role="button"
                                    tabIndex={-1}
                                    aria-label={`Remove ${label.get(v) ?? v}`}
                                    onClick={(e) => { e.stopPropagation(); toggle(v); }}
                                    className="rounded p-0.5 text-text-muted hover:bg-[var(--crm-border)] hover:text-text-primary"
                                >
                                    <X className="h-3 w-3" aria-hidden="true" />
                                </span>
                            )}
                        </span>
                    ))}
                </span>
                <ChevronDown className={cn("h-4 w-4 shrink-0 text-text-muted transition-transform", open && "rotate-180")} aria-hidden="true" />
            </button>
            <Menu open={open} pos={pos} menuRef={menuRef}>
                <OptionList
                    listId={listId}
                    options={options}
                    multi
                    searchable={searchable ?? options.length > 8}
                    maxHeight={pos?.maxHeight ?? 300}
                    isSelected={(v) => value.includes(v)}
                    onPick={toggle}
                    onEscape={() => close()}
                    emptyText="No matches"
                />
            </Menu>
        </>
    );
}
