"use client";

import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, Plus, SquareCheck, TextCursorInput, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ChecklistEntry, ChecklistKind } from "@/lib/scheduling/checklist";

const KINDS: Array<{ kind: ChecklistKind; label: string; title: string; placeholder: string }> = [
    { kind: "check", label: "Tick", title: "Tick box: the caregiver ticks it off", placeholder: "What needs doing" },
    { kind: "text", label: "Text", title: "Text answer: the caregiver types an answer", placeholder: "What to write down, e.g. Blood pressure reading" },
];

/** How an item of each kind will look to the caregiver: a box to tick, or a line to write on. */
export function ChecklistMark({ kind, className }: { kind: ChecklistKind; className?: string }) {
    return kind === "text"
        ? <TextCursorInput aria-hidden="true" className={cn("h-[18px] w-[18px] shrink-0 text-[var(--crm-accent-text)]", className)} />
        : <span aria-hidden="true" className={cn("h-[18px] w-[18px] shrink-0 rounded-[5px] border-2 border-[var(--crm-border-strong)]", className)} />;
}

/**
 * A checklist being written: one row per item, the way Perfex lays out a
 * task's checklist. Each item is either a box the caregiver ticks or a
 * question the caregiver answers by typing; rows can be added, reworded,
 * switched between the two, reordered and removed.
 *
 * Enter adds the next item (of the same kind), Backspace on an empty row
 * removes it, and pasting several lines makes one item of each. Empty rows
 * are allowed while typing; whoever saves drops them.
 */
export function ChecklistEditor({ id, items, onChange, disabled, emptyText = "No checklist items yet.", className }: {
    /** The first row's input gets this id, so a `<label htmlFor>` reaches the list. */
    id: string;
    items: ChecklistEntry[];
    onChange: (items: ChecklistEntry[]) => void;
    disabled?: boolean;
    emptyText?: string;
    className?: string;
}) {
    const inputs = useRef<Array<HTMLInputElement | null>>([]);
    /** The row to put the cursor in once the list has been redrawn. */
    const focusNext = useRef<number | null>(null);
    useEffect(() => {
        if (focusNext.current === null) return;
        inputs.current[focusNext.current]?.focus();
        focusNext.current = null;
    });

    const set = (next: ChecklistEntry[], focus?: number) => {
        if (focus !== undefined) focusNext.current = Math.max(0, Math.min(focus, next.length - 1));
        onChange(next);
    };
    const patch = (index: number, change: Partial<ChecklistEntry>) => set(items.map((item, i) => (i === index ? { ...item, ...change } : item)));
    const insertAfter = (index: number, added: ChecklistEntry[]) => set([...items.slice(0, index + 1), ...added, ...items.slice(index + 1)], index + added.length);
    const remove = (index: number) => set(items.filter((_, i) => i !== index), index === 0 ? 0 : index - 1);
    const move = (index: number, by: -1 | 1) => {
        const to = index + by;
        if (to < 0 || to >= items.length) return;
        const next = [...items];
        [next[index], next[to]] = [next[to], next[index]];
        set(next, to);
    };

    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>, index: number) => {
        // Enter belongs to the list here, not to the form around it.
        if (e.key === "Enter") {
            e.preventDefault();
            if (items[index].description.trim()) insertAfter(index, [{ description: "", kind: items[index].kind }]);
            return;
        }
        if (e.key === "Backspace" && items[index].description === "") { e.preventDefault(); remove(index); }
    };
    /** A pasted list — from Perfex, a document, a spreadsheet column — becomes one item per line. */
    const onPaste = (e: ClipboardEvent<HTMLInputElement>, index: number) => {
        const lines = e.clipboardData.getData("text").split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)]|\[[ xX]?\])\s+/, "").trim()).filter(Boolean);
        if (lines.length < 2) return;
        e.preventDefault();
        const kind = items[index].kind;
        const pasted = lines.map((description) => ({ description, kind }));
        const here = items[index].description.trim() ? [items[index], ...pasted] : pasted;
        set([...items.slice(0, index), ...here, ...items.slice(index + 1)], index + here.length - 1);
    };

    return (
        <div className={cn("rounded-xl border border-[var(--crm-border-strong)] bg-surface-card", className)}>
            {items.length === 0
                ? <p className="px-3.5 py-3 text-sm text-text-muted">{emptyText}</p>
                : (
                    <ol className="divide-y divide-[var(--crm-border)]">
                        {items.map((item, i) => {
                            const about = KINDS.find((k) => k.kind === item.kind) ?? KINDS[0];
                            return (
                                <li key={i} className="flex flex-wrap items-center gap-x-2 py-1 pl-3.5 pr-1.5">
                                    <ChecklistMark kind={item.kind} />
                                    <input
                                        ref={(el) => { inputs.current[i] = el; }}
                                        id={i === 0 ? id : undefined}
                                        type="text"
                                        value={item.description}
                                        disabled={disabled}
                                        placeholder={about.placeholder}
                                        aria-label={`Checklist item ${i + 1} of ${items.length}`}
                                        autoComplete="off"
                                        onChange={(e) => patch(i, { description: e.target.value })}
                                        onKeyDown={(e) => onKeyDown(e, i)}
                                        onPaste={(e) => onPaste(e, i)}
                                        className="crm-focus min-h-10 min-w-0 flex-1 rounded-lg bg-transparent px-2 text-[15px] text-text-primary placeholder:text-text-muted disabled:opacity-60"
                                    />
                                    {/* On a phone the controls sit on their own line under the wording. */}
                                    <div className="flex w-full items-center justify-between gap-2 pb-1 pl-[26px] sm:w-auto sm:justify-start sm:pb-0 sm:pl-0">
                                        <div role="group" aria-label={`Item ${i + 1} is answered with`} className="inline-flex rounded-lg bg-[var(--crm-gray-soft)] p-0.5">
                                            {KINDS.map((k) => (
                                                <button
                                                    key={k.kind}
                                                    type="button"
                                                    disabled={disabled}
                                                    aria-pressed={item.kind === k.kind}
                                                    title={k.title}
                                                    onClick={() => patch(i, { kind: k.kind })}
                                                    className={cn(
                                                        "crm-focus inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-semibold transition-colors disabled:opacity-60",
                                                        item.kind === k.kind ? "bg-surface-card text-text-primary shadow-[var(--crm-shadow-sm)]" : "text-text-secondary hover:text-text-primary",
                                                    )}
                                                >
                                                    {k.kind === "text" ? <TextCursorInput className="h-3.5 w-3.5" aria-hidden="true" /> : <SquareCheck className="h-3.5 w-3.5" aria-hidden="true" />}
                                                    {k.label}
                                                </button>
                                            ))}
                                        </div>
                                        {!disabled && (
                                            <span className="flex shrink-0 items-center">
                                                <button type="button" className="crm-btn crm-btn-ghost crm-btn-icon" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move item ${i + 1} up`}>
                                                    <ArrowUp className="h-4 w-4" />
                                                </button>
                                                <button type="button" className="crm-btn crm-btn-ghost crm-btn-icon" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label={`Move item ${i + 1} down`}>
                                                    <ArrowDown className="h-4 w-4" />
                                                </button>
                                                <button type="button" className="crm-btn crm-btn-ghost crm-btn-icon" onClick={() => remove(i)} aria-label={`Remove item ${i + 1}${item.description.trim() ? `: ${item.description.trim()}` : ""}`}>
                                                    <X className="h-4 w-4" />
                                                </button>
                                            </span>
                                        )}
                                    </div>
                                </li>
                            );
                        })}
                    </ol>
                )}
            {!disabled && (
                <div className={cn("flex flex-wrap gap-x-1 px-1.5 py-1.5", items.length > 0 && "border-t border-[var(--crm-border)]")}>
                    <button type="button" className="crm-btn crm-btn-ghost" onClick={() => insertAfter(items.length - 1, [{ description: "", kind: "check" }])}>
                        <Plus className="h-4 w-4" /> Add tick box
                    </button>
                    <button type="button" className="crm-btn crm-btn-ghost" onClick={() => insertAfter(items.length - 1, [{ description: "", kind: "text" }])}>
                        <Plus className="h-4 w-4" /> Add text answer
                    </button>
                </div>
            )}
        </div>
    );
}
