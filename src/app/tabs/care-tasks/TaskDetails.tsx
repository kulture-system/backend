"use client";

import { ListChecks, Pencil } from "lucide-react";
import { cn } from "@/lib/utils";
import { Detail, DetailCard, DetailList, RecordHeader, RecordLink } from "@/components/crm/RecordView";
import { ChecklistMark } from "@/components/crm/ChecklistEditor";
import { withKinds } from "@/lib/scheduling/checklist";
import { TASK_STATUS_LABEL } from "@/lib/scheduling/taskRules";
import type { Linkable, OpenRecord } from "@/lib/dashboardNav";
import { UpcomingShifts } from "@/app/tabs/schedule/UpcomingShifts";
import { TASK_STATUS_TONE, rate, type Task } from "./shared";

/**
 * Everything a task holds, read-only: who it is for, what the caregiver is
 * told, the checklist, the rates, and the shifts coming up that use it.
 * Editing opens the same form as the list.
 */
export function TaskDetails({ task, clientNames, contractNames, onBack, onEdit, onOpen, linkable }: {
    task: Task; clientNames: Map<string, string>; contractNames: Map<string, string>;
    onBack: () => void; onEdit: () => void; onOpen?: OpenRecord; linkable?: Linkable;
}) {
    return (
        <div className="space-y-6">
            <RecordHeader
                backLabel="All tasks"
                onBack={onBack}
                icon={<ListChecks className="h-6 w-6" />}
                title={task.title}
                pills={(
                    <>
                        <span className={cn("crm-pill", TASK_STATUS_TONE[task.status])}>{TASK_STATUS_LABEL[task.status] ?? task.status}</span>
                        {!task.billable && <span className="crm-pill">Not billable</span>}
                        {task.overtimeAllowed && <span className="crm-pill crm-pill--violet">Overtime allowed</span>}
                    </>
                )}
                meta={<>{task.taskId} · used by {task.shiftCount} shift{task.shiftCount === 1 ? "" : "s"}</>}
                actions={<button type="button" className="crm-btn crm-btn-secondary" onClick={onEdit}><Pencil className="h-4 w-4" /> Edit task</button>}
            />

            {task.status !== "active" && (
                <p className="rounded-xl bg-[var(--crm-amber-soft)] px-4 py-2.5 text-sm text-[var(--crm-amber)]">
                    This task is {(TASK_STATUS_LABEL[task.status] ?? task.status).toLowerCase()}, so it cannot be picked for new shifts. Set it to Active with <strong className="font-semibold">Edit task</strong> to schedule it.
                </p>
            )}

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                <DetailCard title="About this task" className="xl:col-span-2">
                    <DetailList>
                        <Detail label="Belongs to">
                            {task.clientId
                                ? <RecordLink target={{ kind: "client", id: task.clientId }} onOpen={onOpen} linkable={linkable}>{clientNames.get(task.clientId) || task.clientId}</RecordLink>
                                : task.contractId
                                    ? <>Every client of <RecordLink target={{ kind: "contract", id: task.contractId }} onOpen={onOpen} linkable={linkable}>{contractNames.get(task.contractId) || task.contractId}</RecordLink></>
                                    : "Any client"}
                        </Detail>
                        <Detail label="Billable to the client">{task.billable ? "Yes" : "No"}</Detail>
                        <Detail label="Overtime">{task.overtimeAllowed ? "Allowed: its shifts may take a caregiver past 40 scheduled hours in a week" : "Not allowed, unless a shift allows it itself"}</Detail>
                        <Detail label="Bill rate"><span className="tabular-nums">{rate(task.billRateCents, "The client's rate")}</span></Detail>
                        <Detail label="Pay rate"><span className="tabular-nums">{rate(task.payRateCents, "The caregiver's rate")}</span></Detail>
                        <Detail label="Description" wide>{task.description && <span className="whitespace-pre-wrap">{task.description}</span>}</Detail>
                    </DetailList>
                </DetailCard>

                <DetailCard title="Checklist" description="Ticked off, or answered in writing, by the caregiver during the shift." aside={task.checklist.length > 0 && <span className="crm-pill">{task.checklist.length} item{task.checklist.length === 1 ? "" : "s"}</span>}>
                    {task.checklist.length === 0
                        ? <p className="text-sm text-text-muted">No checklist items.</p>
                        : (
                            <ol className="space-y-2 text-[15px] text-text-primary">
                                {withKinds(task.checklist, task.textItems).map((item, i) => (
                                    <li key={`${i}-${item.description}`} className="flex items-start gap-3">
                                        <ChecklistMark kind={item.kind} className="mt-0.5" />
                                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{item.description}</span>
                                        {item.kind === "text" && <span className="crm-pill shrink-0">Text answer</span>}
                                    </li>
                                ))}
                            </ol>
                        )}
                </DetailCard>

                <DetailCard title="Instructions" description="Shown to the caregiver on every shift attached to this task.">
                    {task.instructions
                        ? <p className="whitespace-pre-wrap text-[15px] text-text-primary [overflow-wrap:anywhere]">{task.instructions}</p>
                        : <p className="text-sm text-text-muted">No instructions.</p>}
                </DetailCard>

                <div className="xl:col-span-2">
                    <UpcomingShifts taskId={task.taskId} clientNames={clientNames} onOpen={onOpen} linkable={linkable} />
                </div>
            </div>
        </div>
    );
}
