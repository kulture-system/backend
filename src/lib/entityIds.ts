/**
 * IDs for the app's own operational records.
 *
 * These live beside the Perfex mirror (customers, projects, tasks, timesheets)
 * while both systems are in use, so every app record gets a prefixed code that
 * can never be mistaken for — or collide with — a numeric Perfex ID:
 *
 *   Contract   CN-000012   (who is billed; Perfex "customer")
 *   Client     CL-000012   (who receives care, and where; Perfex "project")
 *   Shift      SH-000012   (one scheduled visit; Perfex "task")
 *   Series     SS-000012   (a recurring shift pattern)
 *   TimeEntry  TE-000012   (one clock-in/clock-out; Perfex "timesheet")
 *   CareTask   TK-000012   (reusable goals, notes and rates that shifts attach to)
 *   Invoice    INV-000012  (bills a Contract for a Client's approved time)
 *   PayrollRun PR-000012   (one finalized pay period: caregivers' hours and gross pay)
 */
import { getNextSequence, reserveSequence } from '@/models/Counter';

export const ENTITY_PREFIX = {
    contract: 'CN',
    client: 'CL',
    shift: 'SH',
    shiftSeries: 'SS',
    timeEntry: 'TE',
    careTask: 'TK',
    invoice: 'INV',
    payrollRun: 'PR',
} as const;

export type EntityKind = keyof typeof ENTITY_PREFIX;

export function formatEntityId(kind: EntityKind, n: number): string {
    return `${ENTITY_PREFIX[kind]}-${String(n).padStart(6, '0')}`;
}

export async function nextEntityId(kind: EntityKind): Promise<string> {
    return formatEntityId(kind, await getNextSequence(`entity:${kind}`));
}

/** `count` consecutive IDs in one database round trip (for bulk creation). */
export async function nextEntityIds(kind: EntityKind, count: number): Promise<string[]> {
    if (count <= 0) return [];
    const first = await reserveSequence(`entity:${kind}`, count);
    return Array.from({ length: count }, (_, i) => formatEntityId(kind, first + i));
}

/** True for an app Shift ID (as opposed to a Perfex task ID). */
export function isShiftId(id: unknown): id is string {
    return typeof id === 'string' && /^SH-\d+$/.test(id);
}
