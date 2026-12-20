"use client";

import { use, useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertCircle, ArrowLeft, CalendarDays, CheckCircle2, ChevronRight, ClipboardList, Clock3, Download, Eye,
  Languages, Loader2, Mail, Phone, Save, ShieldAlert, ShieldCheck, Smartphone, UserCheck, type LucideIcon,
} from "lucide-react";
import { Dialog } from "@/components/crm/Dialog";
import { Stat } from "@/components/crm/Stat";
import { parseShiftSource, SHIFT_SOURCE_OPTIONS } from "@/lib/scheduling/shiftSource";
import { cn } from "@/lib/utils";
import {
  type ComplianceCard, type ComplianceStatus, type ComplianceSummary, type Overall, overallStatus, OVERALL_META,
} from "../../tabs/compliance/shared";

interface StaffDetail {
  staffid: string;
  /** What this person is addressed by in URLs (see lib/staffRef). */
  ref: string;
  email?: string;
  firstname?: string;
  lastname?: string;
  phonenumber?: string;
  datecreated?: string;
  default_language?: string;
  positionTitle?: string;
  shiftSource?: string;
  active?: string | number | boolean;
  emailVerified?: boolean;
  hasPassword?: boolean;
  customfields?: Array<{ label?: string; value?: string }>;
}

interface Onboarding {
  status: "no_application" | "not_started" | "in_progress" | "completed";
  questionnaires?: Array<{ _id: string; formName: string; status: string; answeredCount: number; totalCount: number }>;
}

type Tone = "green" | "amber" | "red" | "blue" | "gray";
const PILL: Record<Tone, string> = {
  green: "crm-pill crm-pill--green",
  amber: "crm-pill crm-pill--amber",
  red: "crm-pill crm-pill--red",
  blue: "crm-pill crm-pill--blue",
  gray: "crm-pill",
};

const OVERALL_TONE: Record<Overall, Tone> = { compliant: "green", in_progress: "amber", attention: "red", empty: "gray" };

const REQUIREMENT_STATUS: Record<ComplianceStatus, { label: string; tone: Tone }> = {
  verified: { label: "Verified", tone: "green" },
  pending: { label: "Pending review", tone: "amber" },
  expired: { label: "Expired", tone: "red" },
  rejected: { label: "Rejected", tone: "red" },
  missing: { label: "Missing", tone: "gray" },
};

const ONBOARDING_STATUS: Record<string, { label: string; tone: Tone }> = {
  completed: { label: "Completed", tone: "green" },
  in_progress: { label: "In progress", tone: "amber" },
  not_started: { label: "Not started", tone: "gray" },
};

/** "2024-03-04 10:22:01" (Perfex) or an ISO date → "Mar 4, 2024". */
function prettyDate(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value.includes("T") ? value : value.replace(" ", "T"));
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

const dateInputValue = (value?: string | null) => (value ? new Date(value).toISOString().slice(0, 10) : "");

/** A titled card: every block on the page is one of these. */
function Section({ title, description, aside, className, children }: { title: string; description?: string; aside?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cn("crm-card p-5 md:p-6", className)}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-[12rem] flex-1">
          <h2 className="text-lg font-bold tracking-tight text-text-primary">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-text-secondary">{description}</p>}
        </div>
        {aside && <div className="flex shrink-0 flex-wrap items-center gap-2">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

/** One labelled fact in the details list. */
function Detail({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-3">
      <span aria-hidden="true" className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--crm-subtle)] text-text-muted">
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0">
        <dt className="text-sm text-text-muted">{label}</dt>
        <dd className="break-words text-[15px] font-semibold text-text-primary">{children}</dd>
      </div>
    </div>
  );
}

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="rounded-xl border border-dashed border-[var(--crm-border-strong)] bg-[var(--crm-subtle)] px-4 py-5 text-sm text-text-secondary">{children}</p>
);

const Spinner = () => (
  <div className="flex items-center gap-2 py-4 text-sm text-text-muted" role="status">
    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading…
  </div>
);

const linkClass = "crm-focus rounded font-semibold text-[var(--crm-accent-text)] underline-offset-2 hover:underline";

export default function StaffDetailPage({ params }: { params: Promise<{ id: string }> }) {
  // The address carries the person's reference, never their staff number.
  const { id: ref } = use(params);
  const api = encodeURIComponent(ref);

  const [staff, setStaff] = useState<StaffDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);

  const [summary, setSummary] = useState<ComplianceSummary | null>(null);
  const [cards, setCards] = useState<ComplianceCard[]>([]);
  const [complianceState, setComplianceState] = useState<"loading" | "ready" | "error">("loading");
  const [expiryDrafts, setExpiryDrafts] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const [onboarding, setOnboarding] = useState<Onboarding | null>(null);
  const [onboardingState, setOnboardingState] = useState<"loading" | "ready" | "error">("loading");

  const [viewer, setViewer] = useState<{ url: string; name: string } | null>(null);

  // The profile decides whether the page exists at all.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setUnavailable(false);
    fetch(`/api/staff/${api}`, { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.staffid) throw new Error("unavailable");
        setStaff(data);
        setLoading(false);
      })
      .catch((err) => {
        if (err?.name === "AbortError") return;
        setStaff(null);
        setUnavailable(true);
        setLoading(false);
      });
    return () => controller.abort();
  }, [api]);

  const loadCompliance = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch(`/api/admin/compliance/staff/${api}`, { signal, cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) throw new Error("failed");
      const list: ComplianceCard[] = Array.isArray(data.cards) ? data.cards : [];
      setSummary(data.summary ?? null);
      setCards(list);
      setExpiryDrafts(Object.fromEntries(list.map((c) => [c.requirementKey, dateInputValue(c.expiryDate)])));
      setComplianceState("ready");
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") setComplianceState("error");
    }
  }, [api]);

  useEffect(() => {
    const controller = new AbortController();
    setComplianceState("loading");
    loadCompliance(controller.signal);
    return () => controller.abort();
  }, [loadCompliance]);

  useEffect(() => {
    const controller = new AbortController();
    setOnboardingState("loading");
    fetch(`/api/admin/staff/${api}/onboarding`, { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.status) throw new Error("failed");
        setOnboarding(data);
        setOnboardingState("ready");
      })
      .catch((err) => { if (err?.name !== "AbortError") setOnboardingState("error"); });
    return () => controller.abort();
  }, [api]);

  const saveExpiry = async (card: ComplianceCard) => {
    setSavingKey(card.requirementKey);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/compliance/staff/${api}/${encodeURIComponent(card.requirementKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_expiry", expiryDate: expiryDrafts[card.requirementKey] || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "The expiry date was not saved.");
      await loadCompliance();
      setNotice({ tone: "ok", text: expiryDrafts[card.requirementKey] ? `Expiry date saved for ${card.label}.` : `Expiry date cleared for ${card.label}.` });
    } catch (err) {
      setNotice({ tone: "error", text: err instanceof Error ? err.message : "The expiry date was not saved." });
    } finally {
      setSavingKey(null);
    }
  };

  const topBar = (current: string) => (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-[var(--crm-border)] bg-surface-card px-4 md:px-8">
      <Link href="/dashboard?tab=staff" className="crm-btn crm-btn-ghost -ml-2">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Staff
      </Link>
      <nav aria-label="Breadcrumb" className="hidden min-w-0 flex-1 items-center gap-2 text-sm sm:flex">
        <span className="text-text-muted">Operations</span>
        <ChevronRight className="h-4 w-4 text-text-muted" aria-hidden="true" />
        <span className="text-text-muted">Staff</span>
        <ChevronRight className="h-4 w-4 text-text-muted" aria-hidden="true" />
        <span className="truncate font-semibold text-text-primary" aria-current="page">{current}</span>
      </nav>
    </header>
  );

  if (loading) {
    return (
      <div className="crm flex min-h-screen flex-col font-sans">
        {topBar("Profile")}
        <div className="flex flex-1 items-center justify-center" role="status" aria-label="Loading staff profile">
          <Loader2 className="h-8 w-8 animate-spin text-brand-primary" aria-hidden="true" />
        </div>
      </div>
    );
  }

  if (unavailable || !staff) {
    return (
      <div className="crm flex min-h-screen flex-col font-sans">
        {topBar("Profile")}
        <main className="crm-canvas flex flex-1 items-center justify-center p-4">
          <div className="crm-card max-w-md p-8 text-center">
            <span aria-hidden="true" className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--crm-amber-soft)] text-[var(--crm-amber)]">
              <AlertCircle className="h-6 w-6" />
            </span>
            <h1 className="mt-4 text-xl font-bold tracking-tight text-text-primary">This staff profile can&apos;t be opened</h1>
            <p className="mt-2 text-sm text-text-secondary">
              The link may be out of date, or your account may not have access to staff records. Open the person from the Staff list to get their current link.
            </p>
            <Link href="/dashboard?tab=staff" className="crm-btn crm-btn-primary mt-6">Go to the Staff list</Link>
          </div>
        </main>
      </div>
    );
  }

  const name = `${staff.firstname ?? ""} ${staff.lastname ?? ""}`.trim() || "Staff member";
  const initials = `${staff.firstname?.[0] ?? ""}${staff.lastname?.[0] ?? ""}`.toUpperCase() || "?";
  const appStatus: { label: string; tone: Tone } = !staff.hasPassword
    ? { label: "Mobile app: not registered", tone: "gray" }
    : staff.emailVerified
      ? { label: "Mobile app: verified", tone: "green" }
      : { label: "Mobile app: email not verified", tone: "amber" };
  const shiftSource = SHIFT_SOURCE_OPTIONS.find((o) => o.value === parseShiftSource(staff.shiftSource))?.label ?? "Perfex only";
  const overall = overallStatus(summary);
  const isImage = /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(viewer?.name ?? "");
  const fields = (staff.customfields ?? []).filter((f) => f?.label || f?.value);
  const count = (n?: number) => (complianceState === "ready" ? String(n ?? 0) : "–");

  return (
    <div className="crm flex min-h-screen flex-col font-sans">
      {topBar(name)}

      <main className="crm-canvas flex-1">
        <div className="mx-auto w-full max-w-[1280px] space-y-6 p-4 md:p-8">
          {/* Who this is */}
          <div className="flex items-start gap-4 sm:items-center md:gap-5">
            <span aria-hidden="true" className="flex h-14 w-14 shrink-0 sm:h-16 sm:w-16 items-center justify-center rounded-2xl bg-[var(--crm-primary-soft)] text-lg font-bold sm:text-xl text-[var(--crm-accent-text)] md:h-20 md:w-20 md:text-2xl">
              {initials}
            </span>
            <div className="min-w-0 flex-1">
              <p className="crm-eyebrow flex items-center gap-2.5">
                <span aria-hidden="true" className="h-px w-6 bg-[var(--crm-accent-text)]" />
                Staff profile
              </p>
              <h1 className="mt-1.5 break-words text-3xl font-bold tracking-tight text-text-primary md:text-4xl">{name}</h1>
              <p className="mt-1 text-[15px] text-text-secondary">
                {staff.positionTitle ? `${staff.positionTitle} · ` : ""}Staff no. {staff.staffid}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <span className={PILL[appStatus.tone]}><Smartphone className="h-3.5 w-3.5" aria-hidden="true" />{appStatus.label}</span>
                <span className={PILL.blue}>Mobile shifts: {shiftSource}</span>
                {complianceState === "ready" && (
                  <span className={PILL[OVERALL_TONE[overall]]}><ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />Compliance: {OVERALL_META[overall].label.toLowerCase()}</span>
                )}
              </div>
            </div>
          </div>

          {/* Compliance at a glance */}
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <Stat icon={ClipboardList} tone="blue" label="Requirements" value={count(summary?.total)} sub={summary?.missing ? `${summary.missing} with nothing on file` : "that apply to this person"} />
            <Stat icon={ShieldCheck} tone="green" label="Verified" value={count(summary?.verified)} sub="checked and accepted" />
            <Stat icon={Clock3} tone="amber" label="Pending" value={count(summary?.pending)} sub="waiting for review" />
            <Stat icon={ShieldAlert} tone="red" label="Expired" value={count(summary?.expired)} sub={summary?.rejected ? `and ${summary.rejected} rejected` : "need renewing"} />
          </div>

          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            {/* On phones the cards are one list, ordered so the documents follow the contact card. */}
            <div className="contents lg:block lg:space-y-6">
              <Section title="Contact and details" className="order-1">
                <dl className="-my-3 divide-y divide-[var(--crm-border)]">
                  <Detail icon={Mail} label="Email">
                    {staff.email ? <a href={`mailto:${staff.email}`} className={linkClass}>{staff.email}</a> : <span className="font-normal text-text-muted">Not provided</span>}
                  </Detail>
                  <Detail icon={Phone} label="Phone">
                    {staff.phonenumber ? <a href={`tel:${staff.phonenumber}`} className={linkClass}>{staff.phonenumber}</a> : <span className="font-normal text-text-muted">Not provided</span>}
                  </Detail>
                  <Detail icon={Languages} label="Language">
                    {staff.default_language ? <span className="capitalize">{staff.default_language}</span> : "System default"}
                  </Detail>
                  <Detail icon={CalendarDays} label="Added">{prettyDate(staff.datecreated) || "Unknown"}</Detail>
                </dl>
              </Section>

              <Section
                className="order-3"
                title="Onboarding"
                aside={onboardingState === "ready" && onboarding && onboarding.status !== "no_application"
                  ? <span className={PILL[(ONBOARDING_STATUS[onboarding.status] ?? ONBOARDING_STATUS.not_started).tone]}>{(ONBOARDING_STATUS[onboarding.status] ?? ONBOARDING_STATUS.not_started).label}</span>
                  : undefined}
              >
                {onboardingState === "loading" ? <Spinner />
                  : onboardingState === "error" ? <Empty>Onboarding could not be loaded.</Empty>
                    : !onboarding || onboarding.status === "no_application" ? <Empty>No accepted application on file, so there is no onboarding to track.</Empty>
                      : (
                        <div className="space-y-4">
                          {onboarding.questionnaires?.length ? (
                            <ul className="divide-y divide-[var(--crm-border)]">
                              {onboarding.questionnaires.map((q) => {
                                const meta = ONBOARDING_STATUS[q.status] ?? ONBOARDING_STATUS.not_started;
                                return (
                                  <li key={q._id} className="flex items-center justify-between gap-3 py-2.5">
                                    <div className="min-w-0">
                                      <p className="truncate text-[15px] font-semibold text-text-primary">{q.formName}</p>
                                      <p className="text-sm text-text-muted">{q.answeredCount} of {q.totalCount} answered</p>
                                    </div>
                                    <span className={PILL[meta.tone]}>{meta.label}</span>
                                  </li>
                                );
                              })}
                            </ul>
                          ) : <p className="text-sm text-text-secondary">No questionnaires have been assigned yet.</p>}
                          <Link href="/dashboard?tab=onboarding" className={cn(linkClass, "inline-flex items-center gap-1.5 text-sm")}>
                            <UserCheck className="h-4 w-4" aria-hidden="true" /> Open onboarding
                          </Link>
                        </div>
                      )}
              </Section>

              <Section className="order-4" title="Application answers" description="What they submitted when they applied.">
                {fields.length ? (
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
                    {fields.map((field, index) => (
                      <div key={`${field.label ?? "field"}-${index}`} className="min-w-0">
                        <dt className="text-sm text-text-muted">{field.label || "Field"}</dt>
                        <dd className="break-words text-[15px] font-semibold text-text-primary">{field.value || <span className="font-normal text-text-muted">Not answered</span>}</dd>
                      </div>
                    ))}
                  </dl>
                ) : <Empty>Nothing recorded for this person.</Empty>}
              </Section>
            </div>

            <Section
              className="order-2 lg:order-none"
              title="Documents and expiry"
              description="Each requirement that applies, what is on file for it, and when it runs out."
              aside={(
                <Link href={`/dashboard?tab=compliance&staff=${encodeURIComponent(name)}`} className="crm-btn crm-btn-secondary">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" /> Open full compliance
                </Link>
              )}
            >
              <div aria-live="polite">
                {notice && (
                  <p className={cn("mb-4 flex items-start gap-2 rounded-xl px-4 py-3 text-sm font-semibold",
                    notice.tone === "ok" ? "bg-[var(--crm-green-soft)] text-[var(--crm-green)]" : "bg-[var(--crm-red-soft)] text-[var(--crm-red)]")}>
                    {notice.tone === "ok" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
                    {notice.text}
                  </p>
                )}
              </div>

              {complianceState === "ready" && !!summary?.mandatoryMissing && (
                <p className="mb-4 flex items-start gap-2 rounded-xl bg-[var(--crm-red-soft)] px-4 py-3 text-sm font-semibold text-[var(--crm-red)]">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  {summary.mandatoryMissing} mandatory requirement{summary.mandatoryMissing === 1 ? " is" : "s are"} missing.
                </p>
              )}

              {complianceState === "loading" ? <Spinner />
                : complianceState === "error" ? <Empty>Compliance could not be loaded. Reload the page to try again.</Empty>
                  : cards.length === 0 ? <Empty>No compliance requirements apply to this person.</Empty>
                    : (
                      <ul className="divide-y divide-[var(--crm-border)]">
                        {cards.map((card) => {
                          const status = REQUIREMENT_STATUS[card.status] ?? REQUIREMENT_STATUS.missing;
                          const draft = expiryDrafts[card.requirementKey] ?? "";
                          const changed = draft !== dateInputValue(card.expiryDate);
                          const saving = savingKey === card.requirementKey;
                          const inputId = `expiry-${card.requirementKey}`;
                          return (
                            <li key={card.requirementKey} className="py-4 first:pt-0 last:pb-0">
                              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <h3 className="break-words text-[15px] font-semibold text-text-primary">{card.label}</h3>
                                    <span className={PILL[status.tone]}>{status.label}</span>
                                  </div>
                                  <p className="mt-0.5 text-sm text-text-muted">
                                    {card.evidenceMode === "metadata_only" ? "Details only, no file kept" : "File"}{card.isMandatory ? " · Mandatory" : ""}
                                  </p>
                                  {card.status === "rejected" && card.rejectionReason && (
                                    <p className="mt-1 text-sm text-[var(--crm-red)]">Rejected: {card.rejectionReason}</p>
                                  )}
                                </div>
                                {card.evidence?.fileUrl ? (
                                  <button
                                    type="button"
                                    className="crm-btn crm-btn-secondary"
                                    onClick={() => setViewer({ url: `/api/admin/file?src=${encodeURIComponent(card.evidence!.fileUrl)}`, name: card.evidence!.fileName || card.label })}
                                  >
                                    <Eye className="h-4 w-4" aria-hidden="true" /> View file
                                  </button>
                                ) : card.evidence?.reference ? (
                                  <p className="text-sm text-text-secondary">Recorded: <span className="font-semibold text-text-primary">{card.evidence.reference}</span></p>
                                ) : (
                                  <p className="text-sm text-text-muted">Nothing on file</p>
                                )}
                              </div>

                              {card.requiresExpiry && (
                                <div className="mt-3 flex flex-wrap items-end gap-3">
                                  <div className="w-full max-w-[14rem]">
                                    <label htmlFor={inputId} className="crm-label">Expiry date</label>
                                    <input
                                      id={inputId}
                                      type="date"
                                      className="crm-input"
                                      value={draft}
                                      onChange={(e) => setExpiryDrafts((prev) => ({ ...prev, [card.requirementKey]: e.target.value }))}
                                    />
                                  </div>
                                  <button type="button" className="crm-btn crm-btn-primary" disabled={!changed || saving} onClick={() => saveExpiry(card)}>
                                    {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
                                    {saving ? "Saving…" : "Save date"}
                                  </button>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
            </Section>
          </div>
        </div>
      </main>

      {/* Files open through /api/admin/file, which signs private assets. */}
      <Dialog
        open={!!viewer}
        size="xl"
        title={viewer?.name ?? "Document"}
        onClose={() => setViewer(null)}
        footer={viewer && (
          <>
            <a href={viewer.url} download className="crm-btn crm-btn-secondary"><Download className="h-4 w-4" aria-hidden="true" /> Download</a>
            <button type="button" className="crm-btn crm-btn-primary" onClick={() => setViewer(null)}>Close</button>
          </>
        )}
      >
        {viewer && (
          <div className="flex h-[68vh] items-center justify-center overflow-auto rounded-xl border border-[var(--crm-border)] bg-[var(--crm-subtle)]">
            {isImage
              // eslint-disable-next-line @next/next/no-img-element -- a signed, proxied file of unknown size
              ? <img src={viewer.url} alt={viewer.name} className="max-h-full max-w-full object-contain" />
              : <iframe src={viewer.url} title={viewer.name} className="h-full w-full border-0" />}
          </div>
        )}
      </Dialog>
    </div>
  );
}
