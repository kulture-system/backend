/**
 * Checklist items come in two kinds: one the caregiver ticks, and one the
 * caregiver answers in writing (a reading, what was eaten, who was called).
 * Pure rules, no database.
 *
 * A task's or a recurring pattern's checklist stays a list of wordings — the
 * shape Perfex has, and the shape the Perfex import compares — and
 * `textItems` beside it names the wordings that are answered in writing.
 * A shift carries its own copy: one record per item with its kind, its tick
 * and its answer.
 */
export const CHECKLIST_KINDS = ['check', 'text'] as const;
export type ChecklistKind = (typeof CHECKLIST_KINDS)[number];

export interface ChecklistEntry {
    description: string;
    kind: ChecklistKind;
}

/** The longest answer kept; anything typed beyond it is cut. */
export const ANSWER_MAX = 2000;

const text = (v: unknown) => String(v ?? '').trim();

/** A list of wordings as stored: trimmed, blanks dropped, order kept. */
export function wordings(v: unknown): string[] {
    return Array.isArray(v) ? v.map(text).filter(Boolean) : [];
}

/**
 * The wordings on `checklist` that are answered in writing. Names that are
 * not on the checklist (an item reworded or removed since) are dropped, and
 * so are repeats.
 */
export function textItemsFor(checklist: string[], textItems: unknown): string[] {
    const named = new Set(wordings(textItems));
    return Array.from(new Set(checklist.filter((c) => named.has(c))));
}

/**
 * A checklist with each item's kind. Items may be plain wordings (their kind
 * comes from `textItems`) or records that say their own kind.
 */
export function withKinds(checklist: unknown, textItems?: unknown): ChecklistEntry[] {
    if (!Array.isArray(checklist)) return [];
    const named = new Set(wordings(textItems));
    return checklist
        .map((item): ChecklistEntry => {
            const o: Record<string, unknown> = item !== null && typeof item === 'object' ? (item as Record<string, unknown>) : { description: item };
            const description = text(o.description);
            const kind: ChecklistKind = o.kind === 'text' || (o.kind === undefined && named.has(description)) ? 'text' : 'check';
            return { description, kind };
        })
        .filter((c) => c.description !== '');
}

/** A typed answer as it is stored. */
export function cleanAnswer(v: unknown): string {
    return typeof v === 'string' ? v.trim().slice(0, ANSWER_MAX) : '';
}

/** One checklist item as a caregiver's visit reports it (the shape the mobile app and the care report use). */
export interface VisitItem {
    id: string;
    description: string;
    type: 'checkbox' | 'text';
    finished: '0' | '1';
    answer?: string;
}

/**
 * Record what one visit did to a shift's checklist. The shift says which
 * items are ticked and which are answered in writing; the phone supplies only
 * the ticks and the answers, matched by item ID. Items are marked in place —
 * ticked or answered stays so, another caregiver's visit cannot undo it — and
 * the visit's own account of each item is returned for its note and report.
 */
export function recordVisit(
    checklist: Array<{ id: string; description: string; kind?: string | null; done: boolean; answer?: string | null }>,
    sent: unknown,
): VisitItem[] {
    const byId = new Map(
        (Array.isArray(sent) ? (sent as Array<Record<string, unknown> | null>) : [])
            .filter((i): i is Record<string, unknown> => i !== null && typeof i === 'object')
            .map((i) => [String(i.id), i]),
    );
    return checklist.map((c) => {
        const mine = byId.get(c.id);
        if (c.kind === 'text') {
            const answer = cleanAnswer(mine?.answer);
            if (answer) { c.answer = answer; c.done = true; }
            return { id: c.id, description: c.description, type: 'text', finished: answer ? '1' : '0', answer };
        }
        const finished = String(mine?.finished) === '1';
        if (finished) c.done = true;
        return { id: c.id, description: c.description, type: 'checkbox', finished: finished ? '1' : '0' };
    });
}
