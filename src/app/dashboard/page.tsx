"use client";

import { useSession, signOut } from "next-auth/react";
import { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  LogOut, Users, UsersRound, Building2, ClipboardList, Briefcase, Settings,
  Menu, X, Sun, Moon, Loader2, LayoutDashboard, ShieldCheck, UserCheck, ChevronRight,
  CalendarDays, HeartHandshake, FolderKanban, ListChecks, Clock, Receipt, Banknote, KeyRound, type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/crm/PageHeader";
import { RECORD_KINDS, RECORD_TAB, recordHref, type Linkable, type OpenRecord } from "@/lib/dashboardNav";

import { ScheduleTab } from "../tabs/ScheduleTab";
import { ClientsTab } from "../tabs/ClientsTab";
import { CareTasksTab } from "../tabs/CareTasksTab";
import { TimeEntriesTab } from "../tabs/TimeEntriesTab";
import { InvoicesTab } from "../tabs/InvoicesTab";
import { PayrollTab } from "../tabs/PayrollTab";
import { TeamTab } from "../tabs/TeamTab";
import { ShiftAlertsBell } from "@/components/crm/ShiftAlertsBell";
import { can, type Permissions, type ResourceKey } from "@/lib/permissions";
import { StaffTab } from "../tabs/StaffTab";
import { CustomersTab } from "../tabs/CustomersTab";
import { ContactsTab } from "../tabs/ContactsTab";
import { TasksTab } from "../tabs/TasksTab";
import { ProjectsTab } from "../tabs/ProjectsTab";
import { JobsTab } from "../tabs/JobsTab";
import { SettingsTab } from "../tabs/SettingsTab";
import { OverviewTab } from "../tabs/OverviewTab";
import { ComplianceTab } from "../tabs/ComplianceTab";
import { OnboardingTab } from "../tabs/OnboardingTab";

type TabOption = "overview" | "schedule" | "time-entries" | "invoices" | "payroll" | "care-tasks" | "clients" | "staff" | "customers" | "contacts" | "tasks" | "projects" | "jobs" | "onboarding" | "compliance" | "team" | "settings";

/**
 * `need` is the permission that shows the item. Items without one are the
 * parts of the dashboard that do not have their own permissions yet: Overview
 * is for everyone, the rest (`adminOnly`) for administrators.
 */
interface NavItem { id: TabOption; label: string; icon: LucideIcon; description: string; need?: ResourceKey; adminOnly?: boolean }
interface Me { roleName: string; fullAccess: boolean; permissions: Permissions }

/**
 * Navigation, grouped by what the records are. "Perfex CRM" holds the copies
 * synced from Perfex, kept apart from the app's own Schedule and Clients so
 * the two are not mistaken for each other during the transition.
 */
const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: "Operations",
    items: [
      { id: "overview", label: "Overview", icon: LayoutDashboard, description: "Staffing, clients and open work at a glance." },
      { id: "schedule", need: "schedule", label: "Schedule", icon: CalendarDays, description: "Plan the week, assign shifts and keep caregiver hours in check." },
      { id: "time-entries", need: "timesheets", label: "Timesheets", icon: Clock, description: "Review, correct and approve the time caregivers recorded." },
      { id: "invoices", need: "invoices", label: "Invoices", icon: Receipt, description: "Bill contracts for approved time, send invoices and record payments." },
      { id: "payroll", need: "payroll", label: "Payroll", icon: Banknote, description: "Caregivers' approved hours, overtime and gross pay for a pay period, ready to export." },
      { id: "care-tasks", need: "tasks", label: "Tasks", icon: ListChecks, description: "Reusable goals, notes and rates that shifts attach to." },
      { id: "clients", need: "clients", label: "Clients", icon: HeartHandshake, description: "The people receiving care, and the contracts they are billed under." },
      { id: "staff", adminOnly: true, label: "Staff", icon: Users, description: "Team directory and app access" },
      { id: "compliance", adminOnly: true, label: "Compliance", icon: ShieldCheck, description: "Requirements and credentials" },
    ],
  },
  {
    label: "Recruitment",
    items: [
      { id: "jobs", adminOnly: true, label: "Jobs", icon: Briefcase, description: "Postings and applications" },
      { id: "onboarding", adminOnly: true, label: "Onboarding", icon: UserCheck, description: "Accepted candidates and questionnaires" },
    ],
  },
  {
    label: "Perfex CRM",
    items: [
      { id: "customers", adminOnly: true, label: "Customers", icon: Building2, description: "Customer accounts synced from Perfex" },
      { id: "contacts", adminOnly: true, label: "Contacts", icon: UsersRound, description: "Contact records synced from Perfex" },
      { id: "projects", adminOnly: true, label: "Projects", icon: FolderKanban, description: "Projects synced from Perfex" },
      { id: "tasks", adminOnly: true, label: "Perfex tasks", icon: ClipboardList, description: "Tasks and service reports synced from Perfex" },
    ],
  },
  {
    label: "System",
    items: [
      { id: "team", need: "team", label: "Team & roles", icon: KeyRound, description: "Who can sign in to the dashboard, and what each role may do." },
      { id: "settings", adminOnly: true, label: "Settings", icon: Settings, description: "Account and system" },
    ],
  },
];

const ALL_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

const NO_ACCESS: Me = { roleName: "", fullAccess: false, permissions: {} };

const ME_KEY = "crm.me";

/** The role as it was on the last visit in this browser tab, so the menu is right from the first paint; refreshed on load. */
function readCachedMe(): Me | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(ME_KEY);
    return raw ? (JSON.parse(raw) as Me) : null;
  } catch {
    return null;
  }
}

/** May this person open the item? Until their access has loaded, only Overview. */
function allowed(item: NavItem, me: Me | null) {
  if (item.adminOnly) return !!me?.fullAccess;
  return item.need ? can(me?.permissions, item.need, "view") : true;
}

function initials(name?: string | null, email?: string | null) {
  const source = (name || email || "?").trim();
  const parts = source.split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] || "?") + (parts[1]?.[0] || "")).toUpperCase();
}

/** The navigation rail's contents; shared by the desktop rail and the mobile drawer. */
function SidebarNav({ activeTab, onSelect, userName, userEmail, me }: {
  activeTab: TabOption; onSelect: (tab: TabOption) => void; userName?: string | null; userEmail?: string | null; me: Me | null;
}) {
  const groups = NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => allowed(i, me)) })).filter((g) => g.items.length > 0);
  return (
    <>
      <div className="flex shrink-0 items-center gap-3 border-b border-[var(--crm-nav-border)] px-5 py-5">
        {/* The logo's wordmark is dark blue, so it sits on a light tile to stay legible on the dark rail. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="" className="h-11 w-11 shrink-0 rounded-xl bg-white object-contain p-1" />
        <div className="min-w-0 leading-tight">
          <p className="truncate text-base font-bold tracking-tight text-white">Pristine Health</p>
          <p className="truncate text-sm text-[var(--crm-nav-muted)]">Staff operations</p>
        </div>
      </div>

      <nav aria-label="Main" className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
        {groups.map((group) => (
          <div key={group.label}>
            <p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--crm-nav-muted)]">{group.label}</p>
            <ul className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onSelect(item.id)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "crm-focus flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-semibold transition-colors",
                        active
                          ? "bg-[var(--crm-nav-active)] text-[var(--crm-nav-active-text)] shadow-[0_6px_16px_rgba(4,12,30,0.35)]"
                          : "text-[var(--crm-nav-text)] hover:bg-[var(--crm-nav-hover)] hover:text-white",
                      )}
                    >
                      <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                      {item.label}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="flex shrink-0 items-center gap-3 border-t border-[var(--crm-nav-border)] px-4 py-4">
        <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 text-sm font-bold text-white ring-1 ring-white/20">
          {initials(userName, userEmail)}
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-sm font-semibold text-white">{userName || "Signed in"}</p>
          <p className="truncate text-sm text-[var(--crm-nav-muted)]">{me?.roleName ?? "\u00a0"}</p>
        </div>
        <button
          type="button"
          onClick={() => signOut({ callbackUrl: "/login" })}
          aria-label="Sign out"
          title={userEmail ? `Sign out ${userEmail}` : "Sign out"}
          className="crm-focus rounded-lg p-2 text-[var(--crm-nav-muted)] transition-colors hover:bg-[var(--crm-nav-hover)] hover:text-white"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </>
  );
}

export default function Dashboard() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<TabOption>("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [me, setMe] = useState<Me | null>(readCachedMe);

  // The signed-in person's role decides which parts of the menu they see. The
  // server checks every request as well; this only keeps dead ends out of the menu.
  useEffect(() => {
    if (status !== "authenticated") return;
    fetch("/api/admin/me", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        setMe(data ?? NO_ACCESS);
        try { if (data) sessionStorage.setItem(ME_KEY, JSON.stringify(data)); } catch { /* private mode: no cache, still works */ }
      })
      .catch(() => setMe(NO_ACCESS));
  }, [status]);

  // Read the theme and any deep-link (/dashboard?tab=compliance) once on mount;
  // both live outside React (document class, URL), so an effect is the place.
  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    setTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab && ALL_ITEMS.some((i) => i.id === tab)) setActiveTab(tab as TabOption);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  // Keep the URL in sync with the active tab so a reload lands on the same tab.
  // Skip the initial run: on mount `activeTab` is still the default "overview",
  // and writing that would clobber a deep-link before the effect above applies it.
  const tabSyncReady = useRef(false);
  useEffect(() => {
    if (!tabSyncReady.current) {
      tabSyncReady.current = true;
      return;
    }
    const params = new URLSearchParams(window.location.search);
    if (params.get("tab") === activeTab) return;
    params.set("tab", activeTab);
    // A record named in the address (?client=…) belongs to the tab that shows it.
    for (const kind of RECORD_KINDS) if (RECORD_TAB[kind] !== activeTab) params.delete(kind);
    window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`);
  }, [activeTab]);

  // Back and Forward move between the places a record link was followed from and to.
  useEffect(() => {
    const onPop = () => {
      const tab = new URLSearchParams(window.location.search).get("tab");
      setActiveTab(tab && ALL_ITEMS.some((i) => i.id === tab) ? (tab as TabOption) : "overview");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  /** Follow a link to a record: a new entry in the browser's history, so Back returns here. */
  const openRecord = useCallback<OpenRecord>((target) => {
    window.history.pushState(null, "", recordHref(target));
    // The tab that shows it may already be open: tell it the address changed.
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, []);

  // Automatic redirect to login if unauthenticated
  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/login?callbackUrl=/dashboard");
    }
  }, [status, router]);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    localStorage.theme = next;
    document.documentElement.classList.toggle("dark", next === "dark");
  };

  if (status === "loading" || status === "unauthenticated") {
    return (
      <div className="crm flex min-h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-brand-primary" />
      </div>
    );
  }

  // A tab the role cannot open (an old link, a role changed since) falls back to Overview.
  const active = (me ? ALL_ITEMS.find((i) => i.id === activeTab && allowed(i, me)) : ALL_ITEMS.find((i) => i.id === activeTab)) ?? ALL_ITEMS[0];
  // The tab is drawn straight away, without waiting for the role to load: the
  // server refuses anything the role does not allow, so waiting only cost time.
  const shownTab = active.id;
  const group = NAV_GROUPS.find((g) => g.items.includes(active)) ?? NAV_GROUPS[0];
  const select = (tab: TabOption) => {
    setMobileMenuOpen(false);
    // Leaving a record's details (even for its own tab's list) is a step Back can undo.
    if (RECORD_KINDS.some((kind) => new URLSearchParams(window.location.search).has(kind))) {
      window.history.pushState(null, "", `/dashboard?tab=${tab}`);
      window.dispatchEvent(new PopStateEvent("popstate"));
      return;
    }
    setActiveTab(tab);
  };
  const nav = <SidebarNav activeTab={active.id} onSelect={select} userName={session?.user?.name} userEmail={session?.user?.email} me={me} />;
  // Which records this role may open, so a tab never links to one it would be refused.
  const linkable: Linkable = {
    client: can(me?.permissions, "clients", "view"),
    contract: can(me?.permissions, "clients", "view"),
    task: can(me?.permissions, "tasks", "view"),
  };

  return (
    <div className="crm flex h-screen overflow-hidden font-sans">
      {/* Navigation rail */}
      <aside className="crm-rail hidden w-64 shrink-0 flex-col md:flex">{nav}</aside>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-[var(--crm-scrim)]" onClick={() => setMobileMenuOpen(false)} aria-hidden="true" />
          <aside className="crm-rail relative flex h-full w-72 max-w-[85vw] flex-col shadow-[var(--crm-shadow-lg)]">{nav}</aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar: where you are, and the few global actions */}
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-[var(--crm-border)] bg-surface-card px-4 md:px-8">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((open) => !open)}
            aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileMenuOpen}
            className="crm-btn crm-btn-ghost crm-btn-icon -ml-2 md:hidden"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-2 text-sm">
            <span className="hidden text-text-muted sm:inline">{group.label}</span>
            <ChevronRight className="hidden h-4 w-4 text-text-muted sm:inline" aria-hidden="true" />
            <span className="truncate font-semibold text-text-primary" aria-current="page">{active.label}</span>
          </nav>
          {can(me?.permissions, "schedule", "view") && <ShiftAlertsBell onOpenSchedule={() => select("schedule")} />}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            title={theme === "dark" ? "Light mode" : "Dark mode"}
            className="crm-btn crm-btn-ghost crm-btn-icon"
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </header>

        <main className="crm-canvas min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          <div className="mx-auto w-full max-w-[1480px] space-y-6 p-4 md:p-8">
            <PageHeader eyebrow={group.label} title={active.label} description={active.description} />
            {shownTab === "overview" && <OverviewTab />}
            {shownTab === "schedule" && <ScheduleTab onOpen={openRecord} linkable={linkable} />}
            {shownTab === "time-entries" && <TimeEntriesTab />}
            {shownTab === "invoices" && <InvoicesTab />}
            {shownTab === "payroll" && <PayrollTab />}
            {shownTab === "care-tasks" && <CareTasksTab onOpen={openRecord} linkable={linkable} />}
            {shownTab === "clients" && <ClientsTab onOpen={openRecord} linkable={linkable} />}
            {shownTab === "staff" && <StaffTab />}
            {shownTab === "customers" && <CustomersTab />}
            {shownTab === "contacts" && <ContactsTab />}
            {shownTab === "projects" && <ProjectsTab />}
            {shownTab === "tasks" && <TasksTab />}
            {shownTab === "jobs" && <JobsTab />}
            {shownTab === "onboarding" && <OnboardingTab />}
            {shownTab === "compliance" && <ComplianceTab />}
            {shownTab === "team" && <TeamTab />}
            {shownTab === "settings" && <SettingsTab />}
          </div>
        </main>
      </div>
    </div>
  );
}
