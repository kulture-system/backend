/**
 * How a task shapes the shifts attached to it. Pure rules, no database.
 *
 * A shift (or recurring series) attached to a task takes its daily goals,
 * instructions (as the shift's notes) and rates from the task; the request cannot set them separately.
 * A standalone shift keeps whatever the request says.
 */

/**
 * Where a task stands. An admin sets it by hand. Only an `active` task can be
 * picked for new shifts; shifts already attached keep the task whatever it becomes.
 */
export const TASK_STATUSES = ['not_started', 'active', 'on_hold', 'complete'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
    not_started: 'Not started',
    active: 'Active',
    on_hold: 'On hold',
    complete: 'Complete',
};

/** Can the task be picked for new shifts? */
export const isTaskOpen = (status: unknown): boolean => status === 'active';

/** Perfex task status (1–5) as the app's. Perfex's "Testing" and "Awaiting feedback" have no use here: on hold. */
export function taskStatusFromPerfex(v: unknown): TaskStatus {
    switch (String(v ?? '').trim()) {
        case '5': return 'complete';
        case '4': return 'active';
        case '2': case '3': return 'on_hold';
        default: return 'not_started';
    }
}

/**
 * A stored task as the rules read it. Tasks saved before description,
 * instructions and status existed hold `notes` and `active` instead
 * (migration 015 renames them); until that has run they are read as such.
 * `in_progress` was the name of `active` for a short while.
 */
export function readTask<T extends Record<string, unknown>>(doc: T): T & { instructions: string; status: TaskStatus } {
    const status = TASK_STATUSES.includes(doc.status as TaskStatus) ? (doc.status as TaskStatus)
        : doc.status === 'in_progress' ? 'active'
        : doc.status === undefined && doc.active === true ? 'active'
        : doc.active === false ? 'complete' : 'not_started';
    return { ...doc, instructions: String(doc.instructions ?? doc.notes ?? ''), status };
}

export interface TaskValues {
    taskId: string;
    title: string;
    clientId?: string | null;
    contractId?: string | null;
    checklist: string[];
    /** The checklist wordings answered in writing instead of ticked. */
    textItems?: string[] | null;
    instructions?: string | null;
    billRateCents?: number | null;
    payRateCents?: number | null;
    billable: boolean;
    status?: TaskStatus | string | null;
}

/** The request keys a task owns once a shift is attached to it. */
export const TASK_OWNED_KEYS = ['checklist', 'textItems', 'notes', 'billRateCents', 'payRateCents', 'billable'] as const;

type Obj = Record<string, unknown>;

/** Why this task cannot be used for a shift of `clientId`, or null if it can. */
export function taskProblem(task: TaskValues, clientId: string, attaching: boolean, contractId?: string | null): string | null {
    if (attaching && !isTaskOpen(task.status)) {
        const label = TASK_STATUS_LABEL[task.status as TaskStatus] ?? 'not active';
        return `Task ${task.taskId} is ${label.toLowerCase()}. Set it to Active before using it for new shifts.`;
    }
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
    out.textItems = [...(task.textItems ?? [])];
    out.notes = task.instructions ?? '';
    out.billRateCents = task.billRateCents ?? null;
    out.payRateCents = task.payRateCents ?? null;
    out.billable = task.billable;
    // The task's title labels the shift unless the scheduler typed one, now
    // or earlier (`currentTitle`, when an existing shift is being attached).
    const typed = input.title === undefined ? currentTitle : input.title;
    if (String(typed ?? '').trim() === '') out.title = task.title;
    return out;
}
