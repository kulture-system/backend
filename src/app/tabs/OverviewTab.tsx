"use client";

import {
  AlertTriangle,
  Building2,
  CalendarCheck,
  CheckCircle2,
  CircleCheckBig,
  ClipboardList,
  Clock,
  Layers,
  ShieldCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useGetOverviewQuery } from "@/lib/features/api/complianceApi";
import { Stat } from "@/components/crm/Stat";
import { cn } from "@/lib/utils";

interface OverviewData {
  staff: { total: number; verified: number };
  customers: { total: number; active: number };
  tasks: { total: number; closed: number; overdue: number };
  projects: { total: number; finished: number };
  timesheets: { total: number };
  upcoming: Array<{ id: string; name: string; status: string | null; duedate: string | null; assignedStaff: string[] }>;
  compliance: {
    totalStaff: number;
    compliant: number; inProgress: number; attention: number; noData: number;
    verified: number; pending: number; expired: number; rejected: number; missing: number; mandatoryMissing: number;
  } | null;
}

type Tone = "green" | "amber" | "red" | "blue" | "gray";

/** Soft background, border and text for one status colour. */
const TINT: Record<Tone, string> = {
  green: "bg-[var(--crm-green-soft)] border-[color-mix(in_oklab,var(--crm-green)_22%,transparent)] text-[var(--crm-green)]",
  amber: "bg-[var(--crm-amber-soft)] border-[color-mix(in_oklab,var(--crm-amber)_22%,transparent)] text-[var(--crm-amber)]",
  red: "bg-[var(--crm-red-soft)] border-[color-mix(in_oklab,var(--crm-red)_22%,transparent)] text-[var(--crm-red)]",
  blue: "bg-[var(--crm-blue-soft)] border-[color-mix(in_oklab,var(--crm-blue)_22%,transparent)] text-[var(--crm-blue)]",
  gray: "bg-[var(--crm-subtle)] border-[var(--crm-border)] text-text-secondary",
};

/** Perfex task statuses, by their number. */
const TASK_STATUS: Record<string, { label: string; dot: string }> = {
  "1": { label: "Not started", dot: "bg-[var(--crm-gray)]" },
  "2": { label: "Awaiting feedback", dot: "bg-[var(--crm-blue)]" },
  "3": { label: "Testing", dot: "bg-[var(--crm-violet)]" },
  "4": { label: "In progress", dot: "bg-[var(--crm-green)]" },
  "5": { label: "Complete", dot: "bg-[var(--crm-green)]" },
};

function CardTitle({ icon: Icon, title, aside }: { icon: LucideIcon; title: string; aside?: string }) {
  return (
    <div className="flex items-center gap-3">
      <Icon className="h-6 w-6 shrink-0 text-[var(--crm-accent-text)]" aria-hidden="true" />
      <h2 className="min-w-0 flex-1 text-lg font-bold tracking-tight text-text-primary">{title}</h2>
      {aside && <span className="shrink-0 text-sm text-text-muted">{aside}</span>}
    </div>
  );
}

const Overline = ({ children }: { children: string }) => (
  <p className="mb-2.5 text-xs font-semibold uppercase tracking-[0.08em] text-text-muted">{children}</p>
);

export function OverviewTab() {
  // One lean call — counts + compliance + upcoming tasks are computed server-side.
  // RTK Query caches it, so bouncing between tabs serves from cache instead of
  // re-querying, and any compliance write invalidates it to refetch.
  const { data } = useGetOverviewQuery();
  const ov = data as OverviewData | undefined;

  const totalStaff = ov?.staff.total ?? 0;
  const verifiedStaff = ov?.staff.verified ?? 0;
  const totalCustomers = ov?.customers.total ?? 0;
  const activeCustomers = ov?.customers.active ?? 0;
  const totalTasks = ov?.tasks.total ?? 0;
  const completedTasks = ov?.tasks.closed ?? 0;
  const overdueTasks = ov?.tasks.overdue ?? 0;
  const totalProjects = ov?.projects.total ?? 0;
  const finishedProjects = ov?.projects.finished ?? 0;
  const timesheetsCount = ov?.timesheets.total ?? 0;
  const upcomingTasks = ov?.upcoming ?? [];
  const compliance = ov?.compliance ?? null;

  const posture: Array<{ label: string; value: number; tone: Tone }> = compliance ? [
    { label: "Compliant", value: compliance.compliant, tone: "green" },
    { label: "In progress", value: compliance.inProgress, tone: "amber" },
    { label: "Attention", value: compliance.attention, tone: "red" },
    { label: "No data", value: compliance.noData, tone: "gray" },
  ] : [];
  const requirements: Array<{ label: string; value: number; tone: Tone }> = compliance ? [
    { label: "Verified", value: compliance.verified, tone: "green" },
    { label: "Pending", value: compliance.pending, tone: "amber" },
    { label: "Expired", value: compliance.expired, tone: "red" },
    { label: "Missing", value: compliance.missing, tone: "gray" },
  ] : [];
  const attention: Array<{ label: string; value: number; tone: Tone; icon: LucideIcon }> = [
    { label: "Overdue Tasks", value: overdueTasks, tone: "red", icon: ClipboardList },
    { label: "Unverified Staff", value: Math.max(0, totalStaff - verifiedStaff), tone: "amber", icon: Users },
    { label: "Timesheets", value: timesheetsCount, tone: "blue", icon: Clock },
  ];

  return (
    <div className="space-y-6 animate-fade-up">
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat icon={Users} tone="teal" label="Staff Readiness" value={String(verifiedStaff)} of={String(totalStaff)} sub="Verified mobile app users" />
        <Stat icon={Building2} tone="teal" label="Client Portfolio" value={String(activeCustomers)} of={String(totalCustomers)} sub="Active customer accounts" />
        <Stat icon={CircleCheckBig} tone="teal" label="Task Completion" value={String(completedTasks)} of={String(totalTasks)} sub="Closed tasks" />
        <Stat icon={Layers} tone="teal" label="Projects Delivered" value={String(finishedProjects)} of={String(totalProjects)} sub="Finished project count" />
      </section>

      <section className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <article className="crm-card p-6 xl:col-span-3">
          <CardTitle icon={ShieldCheck} title="Compliance Status" />

          {!compliance ? (
            <p className="mt-6 text-sm text-text-muted">Loading compliance posture…</p>
          ) : (
            <div className="mt-5">
              <Overline>{`Staff (${compliance.totalStaff})`}</Overline>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {posture.map((t) => (
                  <div key={t.label} className={cn("rounded-xl border px-4 py-3", TINT[t.tone])}>
                    <p className="text-3xl font-bold tabular-nums leading-9">{t.value}</p>
                    <p className="text-sm font-medium text-text-secondary">{t.label}</p>
                  </div>
                ))}
              </div>

              <div className="mt-5 border-t border-[var(--crm-border)] pt-5">
                <Overline>Requirements</Overline>
                <div className="flex flex-wrap gap-2">
                  {requirements.map((r) => (
                    <span key={r.label} className={cn("inline-flex items-center rounded-full border px-3.5 py-1 text-sm font-semibold", TINT[r.tone])}>
                      {r.label} {r.value}
                    </span>
                  ))}
                </div>
                {compliance.mandatoryMissing > 0 && (
                  <p className="mt-4 flex items-center gap-2 text-sm font-medium text-[var(--crm-red)]">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {compliance.mandatoryMissing} mandatory requirement{compliance.mandatoryMissing === 1 ? "" : "s"} missing across staff.
                  </p>
                )}
              </div>
            </div>
          )}
        </article>

        <article className="crm-card p-6 xl:col-span-2">
          <CardTitle icon={AlertTriangle} title="Immediate Attention" />
          <div className="mt-5 space-y-3">
            {attention.map(({ label, value, tone, icon: Icon }) => (
              <div key={label} className={cn("flex items-center gap-4 rounded-xl border px-4 py-3", TINT[tone])}>
                <Icon className="h-7 w-7 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{label}</p>
                  <p className="text-2xl font-bold tabular-nums leading-8">{value}</p>
                </div>
              </div>
            ))}
          </div>
        </article>
      </section>

      <section className="crm-card p-6">
        <CardTitle icon={CalendarCheck} title="Upcoming Task Queue" aside={upcomingTasks.length > 0 ? `${upcomingTasks.length} scheduled next` : undefined} />

        {!upcomingTasks.length ? (
          <div className={cn("mt-5 flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold", TINT.green)}>
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            No active tasks scheduled.
          </div>
        ) : (
          <ul className="mt-5 space-y-2.5">
            {upcomingTasks.map((task) => {
              const overdue = !!task.duedate && new Date(task.duedate) < new Date();
              const status = TASK_STATUS[String(task.status ?? "")];
              return (
                <li
                  key={task.id}
                  className="relative flex flex-wrap items-center justify-between gap-x-4 gap-y-2 overflow-hidden rounded-xl border border-[var(--crm-border)] bg-surface-card py-3 pl-6 pr-4 transition-colors hover:bg-[var(--crm-hover)]"
                >
                  <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1.5 bg-[var(--crm-primary)]" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-semibold text-text-primary">{task.name || `Task #${task.id}`}</p>
                    <p className="truncate text-sm text-text-muted">{task.assignedStaff?.join(", ") || "Unassigned"}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-4">
                    <p className={cn("text-sm font-medium tabular-nums", overdue ? "text-[var(--crm-red)]" : "text-text-secondary")}>
                      {task.duedate || "No deadline"}
                      {overdue && <span className="sr-only"> (overdue)</span>}
                    </p>
                    <span className="inline-flex items-center gap-2 rounded-full border border-[var(--crm-border-strong)] bg-surface-card px-3 py-1 text-sm font-semibold text-text-primary">
                      <span aria-hidden="true" className={cn("h-2 w-2 rounded-full", status?.dot ?? "bg-[var(--crm-gray)]")} />
                      {status?.label ?? (task.status ? `Status ${task.status}` : "No status")}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
