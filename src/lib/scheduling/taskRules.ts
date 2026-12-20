/**
 * How a task shapes the shifts attached to it. Pure rules, no database.
 *
 * A shift (or recurring series) attached to a task takes its daily goals,
 * notes and rates from the task; the request cannot set them separately.
 * A standalone shift keeps whatever the request says.
 */

export interface TaskValues {
    taskId: string;
    title: string;
    clientId?: string | null;
    contractId?: string | null;
    checklist: string[];
    notes?: string | null;
    billRateCents?: number | null;
    payRateCents?: number | null;
    billable: boolean;
    active: boolean;
}

/** The request keys a task owns once a shift is attached to it. */
export const TASK_OWNED_KEYS = ['checklist', 'notes', 'billRateCents', 'payRateCents', 'billable'] as const;

type Obj = Record<string, unknown>;

/** Why this task cannot be used for a shift of `clientId`, or null if it can. */
export function taskProblem(task: TaskValues, clientId: string, attaching: boolean, contractId?: string | null): string | null {
    if (attaching && !task.active) return `Task ${task.taskId} is inactive and cannot be used for new shifts.`;
    if (task.clientId && task.clientId !== clientId) return `Task ${task.taskId} belongs to a different client.`;
    if (!task.clientId && task.contractId && task.contractId !== contractId) return `Task ${task.taskId} belongs to a different contract.`;
    return null;
}

/**
 * The request to actually apply, given the task the shift will be attached to.
 * - `attaching` (the task is new for this shift): the task's values are written in.
 * - already attached: task-owned keys are dropped, so the shift keeps the
 *   task's values and a stray field in the request cannot fork it.
 */
export function applyTaskToInput(input: Obj, task: TaskValues, attaching: boolean, currentTitle = ''): Obj {
    const out: Obj = { ...input };
    for (const k of TASK_OWNED_KEYS) delete out[k];
    if (!attaching) return out;
    out.checklist = [...task.checklist];
    out.notes = task.notes ?? '';
    out.billRateCents = task.billRateCents ?? null;
    out.payRateCents = task.payRateCents ?? null;
    out.billable = task.billable;
    // The task's title labels the shift unless the scheduler typed one, now
    // or earlier (`currentTitle`, when an existing shift is being attached).
    const typed = input.title === undefined ? currentTitle : input.title;
    if (String(typed ?? '').trim() === '') out.title = task.title;
    return out;
}
