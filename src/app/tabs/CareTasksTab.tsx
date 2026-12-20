"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ListChecks, Loader2, Pencil, Plus, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog } from "@/components/crm/Dialog";
import { Select } from "@/components/crm/Select";
import { TASK_STATUSES, TASK_STATUS_LABEL } from "@/lib/scheduling/taskRules";
import { PerfexImportButton } from "@/components/PerfexImportModal";
import { RecordLink } from "@/components/crm/RecordView";
import { ChecklistEditor } from "@/components/crm/ChecklistEditor";
import { withKinds, type ChecklistEntry } from "@/lib/scheduling/checklist";
import { useRecordParam, type Linkable, type OpenRecord } from "@/lib/dashboardNav";
import { Pagination, usePaged } from "@/components/crm/Pagination";
import { TaskDetails } from "@/app/tabs/care-tasks/TaskDetails";
import { TASK_STATUS_TONE, rate, type Task } from "@/app/tabs/care-tasks/shared";

/**
 * Tasks: reusable daily goals, notes and rates. A shift attached to a task
 * takes those from it, so the same task can be scheduled many times for
 * different caregivers; a shift with no task is standalone and carries its
 * own. A task belongs to one client, to every client of one contract, or to
 * no one in particular — the same way a Perfex task relates to a project or
 * a customer — and Perfex tasks can be brought in with "Import from Perfex".
 */

interface ClientRow { clientId: string; name: string; contractId?: string }
interface ContractRow { contractId: string; name: string }
/** `owner` is "" (any client), a client ID or a contract ID; the prefixes tell them apart. */
interface Form { title: string; owner: string; description: string; checklist: ChecklistEntry[]; instructions: string; billRate: string; payRate: string; billable: string; overtimeAllowed: boolean; status: string }

const EMPTY: Form = { title: "", owner: "", description: "", checklist: [], instructions: "", billRate: "", payRate: "", billable: "yes", overtimeAllowed: false, status: "not_started" };
const STATUS_OPTIONS = TASK_STATUSES.map((s) => ({ value: s, label: TASK_STATUS_LABEL[s] }));
const dollars = (cents: number | null) => (cents ? (cents / 100).toFixed(2) : "");
const toCents = (v: string) => (v.trim() === "" ? null : Math.round(parseFloat(v) * 100));

export function CareTasksTab({ onOpen, linkable }: { onOpen?: OpenRecord; linkable?: Linkable } = {}) {
    /** The task whose details are open, named in the address. */
    const [detailId, setDetailId] = useRecordParam("task");
    /** Open a task's details as a new step in the browser's history, so Back returns to the list. */
    const showTask = (id: string) => (onOpen ? onOpen({ kind: "task", id }) : setDetailId(id));
    const [tasks, setTasks] = useState<Task[]>([]);
    const [clients, setClients] = useState<ClientRow[]>([]);
    const [contracts, setContracts] = useState<ContractRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [search, setSearch] = useState("");
    const [clientFilter, setClientFilter] = useState("");

    const [editing, setEditing] = useState<Task | "new" | null>(null);
    const [form, setForm] = useState<Form>(EMPTY);
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    const load = useCallback(async () => {
        setError(null);
        try {
            const [t, c, n] = await Promise.all([
                fetch("/api/admin/care-tasks", { cache: "no-store" }).then((r) => r.json()),
                fetch("/api/admin/clients", { cache: "no-store" }).then((r) => r.json()),
                fetch("/api/admin/contracts", { cache: "no-store" }).then((r) => r.json()),
            ]);
            if (t.error || c.error || n.error) throw new Error(t.error || c.error || n.error);
            setTasks(t.tasks || []);
            setClients(c.clients || []);
            setContracts(n.contracts || []);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Could not load tasks.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const clientName = useMemo(() => new Map(clients.map((c) => [c.clientId, c.name])), [clients]);
    const contractName = useMemo(() => new Map(contracts.map((c) => [c.contractId, c.name])), [contracts]);
    const clientOptions = useMemo(() => clients.map((c) => ({ value: c.clientId, label: c.name, hint: c.clientId })), [clients]);
    const ownerOptions = useMemo(() => [
        { value: "", label: "Any client" },
        ...contracts.map((c) => ({ value: c.contractId, label: `All clients of ${c.name}`, hint: c.contractId })),
        ...clientOptions,
    ], [contracts, clientOptions]);
    const filterContract = clients.find((c) => c.clientId === clientFilter)?.contractId;
    const q = search.trim().toLowerCase();
    const shown = tasks.filter((t) =>
        (!clientFilter || t.clientId === clientFilter || (!t.clientId && (!t.contractId || t.contractId === filterContract)))
        && (!q || `${t.title} ${t.taskId} ${t.checklist.join(" ")}`.toLowerCase().includes(q)));
    const pages = usePaged(shown, `${q}|${clientFilter}`);

    const open = (t: Task | null) => {
        setFormError(null);
        setForm(t ? {
            title: t.title, owner: t.clientId || t.contractId || "", description: t.description || "", checklist: withKinds(t.checklist, t.textItems), instructions: t.instructions || "",
            billRate: dollars(t.billRateCents), payRate: dollars(t.payRateCents), billable: t.billable ? "yes" : "no", overtimeAllowed: t.overtimeAllowed === true, status: t.status,
        } : { ...EMPTY, owner: clientFilter });
        setEditing(t ?? "new");
    };
    const patch = (p: Partial<Form>) => setForm((f) => ({ ...f, ...p }));
    const current = editing && editing !== "new" ? editing : null;
    const items = withKinds(form.checklist);
    const itemCount = items.length;

    const save = async () => {
        setSaving(true);
        setFormError(null);
        try {
            const res = await fetch(`/api/admin/care-tasks${current ? `/${current.taskId}` : ""}`, {
                method: current ? "PATCH" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    title: form.title,
                    clientId: clients.some((c) => c.clientId === form.owner) ? form.owner : null,
                    contractId: contracts.some((c) => c.contractId === form.owner) ? form.owner : null,
                    checklist: items.map((c) => c.description),
                    textItems: items.filter((c) => c.kind === "text").map((c) => c.description),
                    description: form.description, instructions: form.instructions, billRateCents: toCents(form.billRate), payRateCents: toCents(form.payRate),
                    billable: form.billable !== "no", overtimeAllowed: form.overtimeAllowed, status: form.status,
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || "Could not save the task.");
            setEditing(null);
            setNotice(current
                ? `Saved “${form.title}”.${data.shiftsUpdated ? ` ${data.shiftsUpdated} upcoming shift${data.shiftsUpdated === 1 ? "" : "s"} updated to match.` : ""}`
                : `Created “${form.title}”. Attach it to a shift from the Schedule.`);
            await load();
        } catch (err) {
            setFormError(err instanceof Error ? err.message : "Could not save the task.");
        } finally {
            setSaving(false);
        }
    };

    const formDialog = (
        <Dialog
            open={!!editing}
            size="lg"
            busy={saving}
            onClose={() => setEditing(null)}
            title={current ? "Edit task" : "New task"}
            description={current
                ? `${current.taskId} · used by ${current.shiftCount} shift${current.shiftCount === 1 ? "" : "s"}. Changes reach shifts that have not started.`
                : "The instructions, checklist and rates set here are shared by every shift attached to this task."}
            footer={(
                <>
                    <button type="button" className="crm-btn crm-btn-secondary" onClick={() => setEditing(null)} disabled={saving}>Cancel</button>
                    <button type="button" className="crm-btn crm-btn-primary" onClick={save} disabled={saving || !form.title.trim()}>
                        {saving && <Loader2 className="h-4 w-4 animate-spin" />} {current ? "Save task" : "Create task"}
                    </button>
                </>
            )}
        >
            <form className="grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (form.title.trim()) save(); }}>
                <div className="sm:col-span-2">
                    <label htmlFor="tk-title" className="crm-label">Task name</label>
                    <input id="tk-title" className="crm-input" placeholder="e.g. Morning personal care" value={form.title} onChange={(e) => patch({ title: e.target.value })} />
                </div>
                <div className="sm:col-span-2">
                    <label htmlFor="tk-description" className="crm-label">Description <span className="font-normal text-text-muted">(optional)</span></label>
                    <textarea id="tk-description" rows={2} className="crm-input" placeholder="What this task is, in a sentence or two" value={form.description} onChange={(e) => patch({ description: e.target.value })} />
                </div>
                <div>
                    <label htmlFor="tk-client" className="crm-label">Belongs to</label>
                    <Select id="tk-client" value={form.owner} onChange={(v) => patch({ owner: v })} options={ownerOptions} />
                    <p className="crm-hint">One client, every client of a contract, or “Any client” to reuse it everywhere.</p>
                </div>
                <div>
                    <label htmlFor="tk-status" className="crm-label">Status</label>
                    <Select id="tk-status" value={form.status} onChange={(v) => patch({ status: v })} options={STATUS_OPTIONS} />
                    <p className="crm-hint">Only an Active task can be picked for new shifts. Shifts already using it are kept.</p>
                </div>
                <div className="sm:col-span-2">
                    <label htmlFor="tk-goals" className="crm-label">
                        Checklist
                        {itemCount > 0 && <span className="ml-1.5 font-normal text-text-muted">{itemCount} item{itemCount === 1 ? "" : "s"}</span>}
                    </label>
                    <ChecklistEditor id="tk-goals" items={form.checklist} onChange={(checklist) => patch({ checklist })} disabled={saving} emptyText="No checklist items yet. Add what the caregiver should do on each visit." />
                    <p className="crm-hint">Tick: the caregiver ticks the item off. Text: the caregiver types an answer, such as a reading. Press Enter for the next item, or paste a whole list at once.</p>
                </div>
                <div className="sm:col-span-2">
                    <label htmlFor="tk-instructions" className="crm-label">Instructions</label>
                    <textarea id="tk-instructions" rows={4} className="crm-input max-h-72 [field-sizing:content]" placeholder="How to do the work; the caregiver sees this on the shift" value={form.instructions} onChange={(e) => patch({ instructions: e.target.value })} />
                </div>
                <div>
                    <label htmlFor="tk-bill" className="crm-label">Bill rate <span className="font-normal text-text-muted">($ per hour)</span></label>
                    <input id="tk-bill" type="number" min="0" step="0.01" inputMode="decimal" className="crm-input" placeholder="Client's rate" value={form.billRate} onChange={(e) => patch({ billRate: e.target.value })} />
                </div>
                <div>
                    <label htmlFor="tk-pay" className="crm-label">Pay rate <span className="font-normal text-text-muted">($ per hour)</span></label>
                    <input id="tk-pay" type="number" min="0" step="0.01" inputMode="decimal" className="crm-input" placeholder="Caregiver's rate" value={form.payRate} onChange={(e) => patch({ payRate: e.target.value })} />
                </div>
                <label className="flex cursor-pointer items-center gap-3 sm:col-span-2">
                    <input type="checkbox" className="h-4 w-4 accent-[var(--crm-primary-hover)]" checked={form.billable !== "no"} onChange={(e) => patch({ billable: e.target.checked ? "yes" : "no" })} />
                    <span className="text-sm font-medium text-text-primary">Billable to the client</span>
                </label>
                <label className="flex cursor-pointer items-start gap-3 sm:col-span-2">
                    <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--crm-primary-hover)]" checked={form.overtimeAllowed} onChange={(e) => patch({ overtimeAllowed: e.target.checked })} aria-describedby="tk-overtime-hint" />
                    <span>
                        <span className="block text-sm font-medium text-text-primary">Allow overtime</span>
                        <span id="tk-overtime-hint" className="block text-sm text-text-muted">
                            Shifts attached to this task may take a caregiver past 40 scheduled hours in a week. The scheduler still sees the hours and confirms. Left off, such a shift is refused unless the shift itself allows overtime.
                        </span>
                    </span>
                </label>
                {formError && <p role="alert" className="rounded-xl bg-[var(--crm-red-soft)] px-3.5 py-2.5 text-sm text-[var(--crm-red)] sm:col-span-2">{formError}</p>}
                <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
            </form>
        </Dialog>
    );

    // One task's details take the place of the list; the address names which.
    if (detailId) {
        const task = tasks.find((t) => t.taskId === detailId);
        return (
            <div className="space-y-5">
                {notice && <p role="status" className="rounded-xl bg-[var(--crm-green-soft)] px-4 py-2.5 text-sm text-[var(--crm-green)]">{notice}</p>}
                {loading && <div className="flex justify-center py-20"><Loader2 className="h-7 w-7 animate-spin text-[var(--crm-accent-text)]" /></div>}
                {error && <p role="alert" className="crm-card p-4 text-sm text-[var(--crm-red)]">{error}</p>}
                {!loading && !error && (task
                    ? (
                        <TaskDetails
                            key={task.taskId}
                            task={task}
                            clientNames={clientName}
                            contractNames={contractName}
                            onBack={() => setDetailId(null)}
                            onEdit={() => open(task)}
                            onOpen={onOpen}
                            linkable={linkable}
                        />
                    )
                    : (
                        <div className="crm-card flex flex-col items-center px-6 py-14 text-center">
                            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--crm-primary-soft)] text-[var(--crm-accent-text)]"><ListChecks className="h-5 w-5" /></div>
                            <h3 className="mt-4 text-base font-semibold text-text-primary">This task can&apos;t be found</h3>
                            <p className="mt-1 max-w-sm text-sm text-text-muted">There is no task with the ID {detailId}. The link may be old or mistyped.</p>
                            <button type="button" className="crm-btn crm-btn-secondary mt-5" onClick={() => setDetailId(null)}>See all tasks</button>
                        </div>
                    ))}
                {formDialog}
            </div>
        );
    }

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <div className="relative w-full sm:w-60">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" aria-hidden="true" />
                        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tasks" aria-label="Search tasks" className="crm-input min-h-10 py-1.5 pl-9" />
                    </div>
                    <Select ariaLabel="Filter by client" className="min-h-10 w-full py-1.5 sm:w-56" value={clientFilter} onChange={setClientFilter}
                        options={[{ value: "", label: "All clients" }, ...clientOptions]} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <PerfexImportButton type="tasks" onChanged={load} />
                    <button type="button" className="crm-btn crm-btn-primary" onClick={() => open(null)}>
                        <Plus className="h-4 w-4" /> New task
                    </button>
                </div>
            </div>

            {notice && <p role="status" className="rounded-xl bg-[var(--crm-green-soft)] px-4 py-2.5 text-sm text-[var(--crm-green)]">{notice}</p>}
            {loading && <div className="flex justify-center py-20"><Loader2 className="h-7 w-7 animate-spin text-[var(--crm-accent-text)]" /></div>}
            {error && <p role="alert" className="crm-card p-4 text-sm text-[var(--crm-red)]">{error}</p>}

            {!loading && !error && (shown.length === 0 ? (
                <div className="crm-card flex flex-col items-center px-6 py-14 text-center">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--crm-primary-soft)] text-[var(--crm-accent-text)]"><ListChecks className="h-5 w-5" /></div>
                    <h3 className="mt-4 text-base font-semibold text-text-primary">{tasks.length === 0 ? "No tasks yet" : "No tasks match"}</h3>
                    <p className="mt-1 max-w-md text-sm text-text-muted">
                        {tasks.length === 0
                            ? "A task holds the description, instructions, checklist and rates for a kind of visit. Create one, then attach it to as many shifts as you need."
                            : "Try a different search or client."}
                    </p>
                </div>
            ) : (
                <>
                <div className="crm-card overflow-hidden overflow-x-auto">
                    <table className="crm-rows w-full min-w-[960px] text-left text-[15px]">
                        <thead className="border-b border-[var(--crm-border)]">
                            <tr>
                                {["Task", "Belongs to", "Checklist", "Bill rate", "Pay rate", "Shifts", "Status", ""].map((h) => (
                                    <th key={h} scope="col" aria-label={h || "Actions"} className="px-5 py-3">{h}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--crm-border)]">
                            {pages.rows.map((t) => (
                                <tr key={t.taskId} className={cn("transition-colors", !t.active && "opacity-70")}>
                                    <td className="px-5 py-3.5">
                                        <p className="font-semibold">
                                            <button type="button" title="Open details" onClick={() => showTask(t.taskId)} className="crm-focus rounded text-left text-[var(--crm-accent-text)] underline-offset-2 hover:underline">
                                                {t.title}
                                            </button>
                                        </p>
                                        {t.description && <p className="line-clamp-1 max-w-xs text-sm text-text-secondary" title={t.description}>{t.description}</p>}
                                        <p className="text-xs text-text-muted">{t.taskId}</p>
                                    </td>
                                    <td className="px-5 py-3.5 text-text-secondary">
                                        {t.clientId
                                            ? <RecordLink target={{ kind: "client", id: t.clientId }} onOpen={onOpen} linkable={linkable} className="!font-medium">{clientName.get(t.clientId) || t.clientId}</RecordLink>
                                            : t.contractId
                                                ? <><RecordLink target={{ kind: "contract", id: t.contractId }} onOpen={onOpen} linkable={linkable} className="!font-medium">{contractName.get(t.contractId) || t.contractId}</RecordLink><span className="block text-xs text-text-muted">All its clients</span></>
                                                : <span className="crm-pill">Any client</span>}
                                    </td>
                                    <td className="max-w-xs px-5 py-3.5 text-text-secondary">
                                        {t.checklist.length
                                            ? <span className="line-clamp-2" title={t.checklist.join("\n")}>{t.checklist.join(" · ")}</span>
                                            : <span className="text-text-muted">—</span>}
                                    </td>
                                    <td className="whitespace-nowrap px-5 py-3.5 tabular-nums text-text-secondary">{rate(t.billRateCents, "Client's rate")}</td>
                                    <td className="whitespace-nowrap px-5 py-3.5 tabular-nums text-text-secondary">{rate(t.payRateCents, "Caregiver's rate")}</td>
                                    <td className="whitespace-nowrap px-5 py-3.5 tabular-nums text-text-secondary">
                                        {t.shiftCount === 0 && t.active ? <span className="crm-pill crm-pill--amber" title="This task is active but no shift uses it yet">No shifts</span> : t.shiftCount}
                                    </td>
                                    <td className="px-5 py-3.5"><span className={cn("crm-pill", TASK_STATUS_TONE[t.status])}>{TASK_STATUS_LABEL[t.status] ?? t.status}</span></td>
                                    <td className="whitespace-nowrap px-5 py-3.5 text-right">
                                        <button type="button" className="crm-btn crm-btn-ghost" onClick={() => open(t)} aria-label={`Edit ${t.title}`}>
                                            <Pencil className="h-3.5 w-3.5" /> Edit
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <Pagination paged={pages} noun="tasks" />
                </>
            ))}

            {formDialog}
        </div>
    );
}
