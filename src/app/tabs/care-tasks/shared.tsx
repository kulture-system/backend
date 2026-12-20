import type { TaskStatus } from "@/lib/scheduling/taskRules";

/** A task as the admin API returns it, and how its status and rates read on screen. */

export interface Task {
    taskId: string; title: string; clientId: string | null; contractId?: string | null; checklist: string[]; /** The checklist wordings answered in writing instead of ticked. */ textItems?: string[]; description?: string; instructions?: string; status: TaskStatus;
    billRateCents: number | null; payRateCents: number | null; billable: boolean; /** Shifts attached to it may pass 40 scheduled hours in a week. */ overtimeAllowed?: boolean; active: boolean; shiftCount: number;
}

export const TASK_STATUS_TONE: Record<TaskStatus, string> = { not_started: "", active: "crm-pill--green", on_hold: "crm-pill--amber", complete: "crm-pill--blue" };

/** "$41.50/hr", or what applies instead when the task sets no rate of its own. */
export const rate = (cents: number | null, fallback: string) => (cents ? `$${(cents / 100).toFixed(2)}/hr` : <span className="text-text-muted">{fallback}</span>);
