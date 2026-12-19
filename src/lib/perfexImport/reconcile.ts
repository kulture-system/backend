/**
 * Field-by-field reconciliation between a Perfex record and the app's copy.
 *
 * Pure (no database, no framework) so it can be unit tested directly.
 *
 * Three values are compared for every field Perfex sends:
 *   perfex — what Perfex has now
 *   local  — what the app has now
 *   base   — what Perfex had the last time this record was imported or
 *            refreshed (the stored snapshot); absent for records that were
 *            copied in by the old sync and never reconciled.
 *
 * States:
 *   same           — both sides agree; nothing to do.
 *   perfex_changed — only Perfex moved since the snapshot. Suggest Perfex.
 *   local_changed  — only the app moved since the snapshot. Suggest the app.
 *   conflict       — both moved, or both hold different values and there is
 *                    no snapshot to tell who moved. No suggestion: a person
 *                    must choose.
 * Without a snapshot, a blank on one side is treated as that side not having
 * moved (suggest the side with a value) rather than as a conflict.
 *
 * Nothing is ever applied without going through `resolveChoices`, which
 * refuses to proceed while any conflict is unanswered.
 */
import { valuesEqual } from '../syncDiff.ts';

export type FieldState = 'same' | 'perfex_changed' | 'local_changed' | 'conflict';
export type Choice = 'perfex' | 'local';

export interface FieldDiff {
    field: string;
    perfex: unknown;
    local: unknown;
    /** Snapshot value, when one exists. */
    base?: unknown;
    state: FieldState;
    /** Pre-selected answer; null means the user must pick. */
    suggested: Choice | null;
}

export type Row = Record<string, unknown>;

/** Nothing there: null, undefined, empty text, or an empty list. */
export function isBlank(v: unknown): boolean {
    if (v === null || v === undefined) return true;
    if (typeof v === 'string') return v.trim() === '';
    if (Array.isArray(v)) return v.length === 0;
    return false;
}

/**
 * Compare every field in `perfex` (minus `ignore`) against `local`.
 * Fields only the app has are never touched and never listed.
 */
export function diffRecord(
    perfex: Row,
    local: Row,
    base: Row | null | undefined,
    ignore: readonly string[] = [],
): FieldDiff[] {
    const skip = new Set(ignore);
    const out: FieldDiff[] = [];
    for (const field of Object.keys(perfex)) {
        if (skip.has(field)) continue;
        const p = perfex[field];
        const l = local[field];
        if (valuesEqual(p, l)) {
            out.push({ field, perfex: p, local: l, state: 'same', suggested: null });
            continue;
        }
        const hasBase = !!base && Object.prototype.hasOwnProperty.call(base, field);
        if (!hasBase) {
            // No snapshot to say who moved. Filling a blank is not a dispute:
            // suggest the side that has a value. Two different values are.
            if (isBlank(l)) {
                out.push({ field, perfex: p, local: l, state: 'perfex_changed', suggested: 'perfex' });
            } else if (isBlank(p)) {
                out.push({ field, perfex: p, local: l, state: 'local_changed', suggested: 'local' });
            } else {
                out.push({ field, perfex: p, local: l, state: 'conflict', suggested: null });
            }
            continue;
        }
        const b = base![field];
        const perfexMoved = !valuesEqual(p, b);
        const localMoved = !valuesEqual(l, b);
        if (perfexMoved && !localMoved) {
            out.push({ field, perfex: p, local: l, base: b, state: 'perfex_changed', suggested: 'perfex' });
        } else if (localMoved && !perfexMoved) {
            out.push({ field, perfex: p, local: l, base: b, state: 'local_changed', suggested: 'local' });
        } else {
            out.push({ field, perfex: p, local: l, base: b, state: 'conflict', suggested: null });
        }
    }
    return out;
}

export interface DiffSummary {
    /** Fields that differ at all. */
    different: number;
    /** Fields a person must decide. */
    conflicts: number;
    /** Fields where Perfex has something newer and the app did not change. */
    updates: number;
    /** Fields edited in the app that Perfex has not touched. */
    localEdits: number;
}

export function summarize(diffs: FieldDiff[]): DiffSummary {
    const s: DiffSummary = { different: 0, conflicts: 0, updates: 0, localEdits: 0 };
    for (const d of diffs) {
        if (d.state === 'same') continue;
        s.different++;
        if (d.state === 'conflict') s.conflicts++;
        else if (d.state === 'perfex_changed') s.updates++;
        else s.localEdits++;
    }
    return s;
}

export interface Resolution {
    /** Fields to write to the app's record (the ones resolved to Perfex). */
    set: Row;
    /** Conflicts with no valid answer — the apply must be refused while non-empty. */
    unresolved: string[];
    /** The answer used for every differing field, for the audit trail. */
    decisions: Record<string, Choice>;
}

/**
 * Turn the user's answers into a write. An explicit answer always wins over
 * the suggestion; a conflict without an explicit answer is left unresolved.
 */
export function resolveChoices(
    diffs: FieldDiff[],
    choices: Record<string, unknown> | null | undefined,
): Resolution {
    const set: Row = {};
    const unresolved: string[] = [];
    const decisions: Record<string, Choice> = {};
    for (const d of diffs) {
        if (d.state === 'same') continue;
        const answer = choices?.[d.field];
        const picked: Choice | null =
            answer === 'perfex' || answer === 'local' ? answer : d.suggested;
        if (picked === null) {
            unresolved.push(d.field);
            continue;
        }
        decisions[d.field] = picked;
        if (picked === 'perfex') set[d.field] = d.perfex;
    }
    return { set, unresolved, decisions };
}

/** Lower-cased, whitespace-collapsed text for "is this the same thing?" matching. */
export function normalizeKey(v: unknown): string {
    return String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}
