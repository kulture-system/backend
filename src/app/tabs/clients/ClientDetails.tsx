"use client";

import { useEffect, useState } from "react";
import { HeartHandshake, Loader2, MapPin, Pencil, Pin } from "lucide-react";
import { cn } from "@/lib/utils";
import { Detail, DetailCard, DetailList, RecordHeader, RecordLink } from "@/components/crm/RecordView";
import { fullAddress } from "@/lib/address";
import { TASK_STATUS_LABEL, type TaskStatus } from "@/lib/scheduling/taskRules";
import type { Linkable, OpenRecord } from "@/lib/dashboardNav";
import { UpcomingShifts } from "@/app/tabs/schedule/UpcomingShifts";
import { TASK_STATUS_TONE } from "@/app/tabs/care-tasks/shared";
import { CLIENT_STATUS, CLIENT_STATUS_PILL, DEFAULT_RADIUS_M, type Client, type Contract } from "./shared";

interface TaskRow { taskId: string; title: string; clientId: string | null; contractId?: string | null; checklist: string[]; status: TaskStatus; shiftCount: number }
type Tasks = { state: "loading" } | { state: "hidden" } | { state: "failed" } | { state: "ready"; tasks: TaskRow[] };

const mapUrl = (query: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;

/**
 * Everything on file about one client, read-only: who they are billed under,
 * where care is given, where caregivers may clock in, the care plan, what is
 * scheduled next and which tasks their shifts can use. Editing opens the same
 * form as the list.
 */
export function ClientDetails({ client, contract, onBack, onEdit, onOpen, linkable }: {
    client: Client; contract?: Contract; onBack: () => void; onEdit: () => void; onOpen?: OpenRecord; linkable?: Linkable;
}) {
    const [tasks, setTasks] = useState<Tasks>({ state: "loading" });
    useEffect(() => {
        let stale = false;
        fetch(`/api/admin/care-tasks?clientId=${encodeURIComponent(client.clientId)}`, { cache: "no-store" })
            .then(async (res) => {
                if (stale) return;
                if (res.status === 401 || res.status === 403) return setTasks({ state: "hidden" });
                const body = await res.json();
                if (!res.ok) throw new Error(body.error);
                setTasks({ state: "ready", tasks: body.tasks || [] });
            })
            .catch(() => { if (!stale) setTasks({ state: "failed" }); });
        return () => { stale = true; };
    }, [client.clientId]);

    const address = fullAddress(client);
    const hasPoint = typeof client.lat === "number" && typeof client.lng === "number";
    // Read the way the clock-in check reads it: no radius, or zero, means the default.
    const ownRadius = client.geofenceRadiusM && client.geofenceRadiusM > 0 ? client.geofenceRadiusM : null;
    const radius = ownRadius ?? DEFAULT_RADIUS_M;

    return (
        <div className="space-y-6">
            <RecordHeader
                backLabel="All clients"
                onBack={onBack}
                icon={<HeartHandshake className="h-6 w-6" />}
                title={client.name}
                pills={(
                    <>
                        <span className={cn("crm-pill", CLIENT_STATUS_PILL[client.status])}>{CLIENT_STATUS[client.status] || client.status}</span>
                        {client.pinned && <span className="crm-pill"><Pin className="h-3 w-3" aria-hidden="true" /> Pinned</span>}
                    </>
                )}
                meta={<>{client.clientId}{client.perfexRef ? ` · Perfex project #${client.perfexRef.id}` : ""}</>}
                actions={<button type="button" className="crm-btn crm-btn-secondary" onClick={onEdit}><Pencil className="h-4 w-4" /> Edit client</button>}
            />

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                <DetailCard title="Contact and billing">
                    <DetailList>
                        <Detail label="Billed under contract">
                            <RecordLink target={{ kind: "contract", id: client.contractId }} onOpen={onOpen} linkable={linkable}>{contract?.name || client.contractId}</RecordLink>
                        </Detail>
                        <Detail label="Bill rate">{client.billRateCents ? <span className="tabular-nums">${(client.billRateCents / 100).toFixed(2)} per hour</span> : null}</Detail>
                        <Detail label="Phone">{client.phone && <a href={`tel:${client.phone}`} className="crm-focus rounded underline-offset-2 hover:underline">{client.phone}</a>}</Detail>
                        <Detail label="Preferred caregiver">{client.preferredCaregiver}</Detail>
                        <Detail label="Service address" wide>
                            {address && (
                                <>
                                    {address}
                                    <a href={mapUrl(address)} target="_blank" rel="noreferrer" className="crm-focus ml-2 inline-flex items-center gap-1 rounded text-sm font-semibold text-[var(--crm-accent-text)] underline-offset-2 hover:underline">
                                        <MapPin className="h-3.5 w-3.5" aria-hidden="true" />Map<span className="sr-only"> (opens in a new tab)</span>
                                    </a>
                                </>
                            )}
                        </Detail>
                    </DetailList>
                </DetailCard>

                <DetailCard
                    title="Clock-in location"
                    aside={hasPoint
                        ? <span className="crm-pill crm-pill--green"><MapPin className="h-3 w-3" aria-hidden="true" /> Checked</span>
                        : <span className="crm-pill crm-pill--amber">Not checked</span>}
                >
                    {hasPoint ? (
                        <DetailList>
                            <Detail label="Caregivers must be within"><span className="tabular-nums">{radius} metres</span>{ownRadius === null && <span className="text-text-muted"> (the default)</span>}</Detail>
                            <Detail label="Of this point">
                                <span className="tabular-nums">{client.lat}, {client.lng}</span>
                                <a href={mapUrl(`${client.lat},${client.lng}`)} target="_blank" rel="noreferrer" className="crm-focus ml-2 inline-flex items-center gap-1 rounded text-sm font-semibold text-[var(--crm-accent-text)] underline-offset-2 hover:underline">
                                    <MapPin className="h-3.5 w-3.5" aria-hidden="true" />Map<span className="sr-only"> (opens in a new tab)</span>
                                </a>
                            </Detail>
                        </DetailList>
                    ) : (
                        <p className="text-[15px] text-text-secondary">
                            No coordinates on file, so a caregiver can start this client&apos;s shifts from anywhere. Add a latitude and longitude with <strong className="font-semibold text-text-primary">Edit client</strong> to require them to be on site.
                        </p>
                    )}
                </DetailCard>

                <DetailCard title="Care plan" className="xl:col-span-2">
                    <DetailList>
                        <Detail label="Usual schedule">{client.schedule}</Detail>
                        <Detail label="Authorized hours">{client.authorizedHours != null && <span className="tabular-nums">{client.authorizedHours} hours</span>}</Detail>
                        <Detail label="Authorization number">{client.authorizationNumber}</Detail>
                        <Detail label="Care notes" wide>{client.careNotes && <span className="whitespace-pre-wrap">{client.careNotes}</span>}</Detail>
                    </DetailList>
                </DetailCard>

                <UpcomingShifts clientId={client.clientId} onOpen={onOpen} linkable={linkable} />

                {tasks.state !== "hidden" && (
                    <DetailCard title="Tasks" description="What a shift for this client can be attached to.">
                        {tasks.state === "loading" && <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-[var(--crm-accent-text)]" aria-label="Loading tasks" /></div>}
                        {tasks.state === "failed" && <p role="alert" className="text-sm text-[var(--crm-red)]">The tasks could not be loaded. Reload the page to try again.</p>}
                        {tasks.state === "ready" && tasks.tasks.length === 0 && <p className="text-sm text-text-muted">No tasks yet. Shifts for this client are standalone until a task is created on the Tasks page.</p>}
                        {tasks.state === "ready" && tasks.tasks.length > 0 && (
                            <ul className="-mx-2 divide-y divide-[var(--crm-border)]">
                                {tasks.tasks.map((t) => (
                                    <li key={t.taskId} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-2 py-2.5 text-[15px]">
                                        <div className="min-w-0 flex-1">
                                            <RecordLink target={{ kind: "task", id: t.taskId }} onOpen={onOpen} linkable={linkable}>{t.title}</RecordLink>
                                            <p className="text-xs text-text-muted">
                                                {t.taskId} · {t.clientId ? "This client only" : t.contractId ? "Every client of the contract" : "Any client"}
                                                {t.checklist.length ? ` · ${t.checklist.length} checklist item${t.checklist.length === 1 ? "" : "s"}` : ""}
                                                {` · ${t.shiftCount} shift${t.shiftCount === 1 ? "" : "s"}`}
                                            </p>
                                        </div>
                                        <span className={cn("crm-pill shrink-0", TASK_STATUS_TONE[t.status])}>{TASK_STATUS_LABEL[t.status] ?? t.status}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </DetailCard>
                )}
            </div>
        </div>
    );
}
