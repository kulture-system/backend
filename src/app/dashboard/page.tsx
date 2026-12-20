"use client";

import { useSession, signOut } from "next-auth/react";
import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  LogOut, Users, UsersRound, Building2, ClipboardList, Briefcase, Settings,
  Menu, X, Sun, Moon, Loader2, LayoutDashboard, ShieldCheck, UserCheck,
  CalendarDays, HeartHandshake, FolderKanban, type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";

import { ScheduleTab } from "../tabs/ScheduleTab";
import { ClientsTab } from "../tabs/ClientsTab";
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

type TabOption = "overview" | "schedule" | "clients" | "staff" | "customers" | "contacts" | "tasks" | "projects" | "jobs" | "onboarding" | "compliance" | "settings";

interface NavItem { id: TabOption; label: string; icon: LucideIcon; description: string }

/**
 * Navigation, grouped by what the records are. "Perfex CRM" holds the copies
 * synced from Perfex, kept apart from the app's own Schedule and Clients so
 * the two are not mistaken for each other during the transition.
 */
const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: "Operations",
    items: [
      { id: "overview", label: "Overview", icon: LayoutDashboard, description: "Staffing, clients and open work at a glance" },
      { id: "schedule", label: "Schedule", icon: CalendarDays, description: "Shifts, recurring care and caregiver hours" },
      { id: "clients", label: "Clients", icon: HeartHandshake, description: "Clients and the contracts they are billed under" },
      { id: "staff", label: "Staff", icon: Users, description: "Team directory and app access" },
      { id: "compliance", label: "Compliance", icon: ShieldCheck, description: "Requirements and credentials" },
    ],
  },
  {
    label: "Recruitment",
    items: [
      { id: "jobs", label: "Jobs", icon: Briefcase, description: "Postings and applications" },
      { id: "onboarding", label: "Onboarding", icon: UserCheck, description: "Accepted candidates and questionnaires" },
    ],
  },
  {
    label: "Perfex CRM",
    items: [
      { id: "customers", label: "Customers", icon: Building2, description: "Customer accounts synced from Perfex" },
      { id: "contacts", label: "Contacts", icon: UsersRound, description: "Contact records synced from Perfex" },
      { id: "projects", label: "Projects", icon: FolderKanban, description: "Projects synced from Perfex" },
      { id: "tasks", label: "Tasks", icon: ClipboardList, description: "Tasks and service reports synced from Perfex" },
    ],
  },
  {
    label: "System",
    items: [
      { id: "settings", label: "Settings", icon: Settings, description: "Account and system" },
    ],
  },
];

const ALL_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

function initials(name?: string | null, email?: string | null) {
  const source = (name || email || "?").trim();
  const parts = source.split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] || "?") + (parts[1]?.[0] || "")).toUpperCase();
}

/** The navigation rail's contents; shared by the desktop rail and the mobile drawer. */
function SidebarNav({ activeTab, onSelect, userName, userEmail }: {
  activeTab: TabOption; onSelect: (tab: TabOption) => void; userName?: string | null; userEmail?: string | null;
}) {
  return (
    <>
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-[var(--crm-nav-border)] px-4">
        {/* The logo's wordmark is dark blue, so it sits on a white tile to stay legible on the dark rail. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="" className="h-8 w-auto rounded-md bg-white p-1" />
        <div className="min-w-0 leading-tight">
          <p className="truncate text-sm font-semibold text-white">Pristine Health</p>
          <p className="truncate text-xs text-[var(--crm-nav-muted)]">Staffing workspace</p>
        </div>
      </div>

      <nav aria-label="Main" className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <p className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--crm-nav-muted)]">{group.label}</p>
            <ul className="space-y-0.5">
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
                        "crm-focus relative flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors",
                        active
                          ? "bg-[var(--crm-nav-active)] text-white"
                          : "text-[var(--crm-nav-text)] hover:bg-[var(--crm-nav-hover)] hover:text-white",
                      )}
                    >
                      {active && <span aria-hidden="true" className="absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-[var(--crm-nav-marker)]" />}
                      <Icon className={cn("h-4 w-4 shrink-0", active ? "text-white" : "text-[var(--crm-nav-muted)]")} aria-hidden="true" />
                      {item.label}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="flex shrink-0 items-center gap-2.5 border-t border-[var(--crm-nav-border)] p-3">
        <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--crm-nav-active)] text-xs font-semibold text-white">
          {initials(userName, userEmail)}
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-sm font-medium text-white">{userName || "Signed in"}</p>
          {userEmail && <p className="truncate text-xs text-[var(--crm-nav-muted)]">{userEmail}</p>}
        </div>
        <button
          type="button"
          onClick={() => signOut({ callbackUrl: "/login" })}
          aria-label="Sign out"
          title="Sign out"
          className="crm-focus rounded-md p-2 text-[var(--crm-nav-muted)] transition-colors hover:bg-[var(--crm-nav-hover)] hover:text-white"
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
    window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`);
  }, [activeTab]);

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

  const active = ALL_ITEMS.find((i) => i.id === activeTab) ?? ALL_ITEMS[0];
  const select = (tab: TabOption) => { setActiveTab(tab); setMobileMenuOpen(false); };
  const nav = <SidebarNav activeTab={activeTab} onSelect={select} userName={session?.user?.name} userEmail={session?.user?.email} />;

  return (
    <div className="crm flex h-screen overflow-hidden font-sans">
      {/* Navigation rail */}
      <aside className="hidden w-60 shrink-0 flex-col bg-[var(--crm-nav-bg)] md:flex">{nav}</aside>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-[rgba(16,24,40,0.55)]" onClick={() => setMobileMenuOpen(false)} aria-hidden="true" />
          <aside className="relative flex h-full w-64 max-w-[85vw] flex-col bg-[var(--crm-nav-bg)] shadow-[var(--crm-shadow-lg)]">{nav}</aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar: where you are, and the few global actions */}
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-[var(--crm-border)] bg-surface-card px-4 md:px-6">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((open) => !open)}
            aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileMenuOpen}
            className="crm-btn crm-btn-ghost -ml-2 px-2 md:hidden"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base font-semibold text-text-primary">{active.label}</h1>
            <p className="hidden truncate text-xs text-text-muted sm:block">{active.description}</p>
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            title={theme === "dark" ? "Light mode" : "Dark mode"}
            className="crm-btn crm-btn-ghost px-2"
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          <div className="mx-auto w-full max-w-[1400px] p-4 md:p-6">
            {activeTab === "overview" && <OverviewTab />}
            {activeTab === "schedule" && <ScheduleTab />}
            {activeTab === "clients" && <ClientsTab />}
            {activeTab === "staff" && <StaffTab />}
            {activeTab === "customers" && <CustomersTab />}
            {activeTab === "contacts" && <ContactsTab />}
            {activeTab === "projects" && <ProjectsTab />}
            {activeTab === "tasks" && <TasksTab />}
            {activeTab === "jobs" && <JobsTab />}
            {activeTab === "onboarding" && <OnboardingTab />}
            {activeTab === "compliance" && <ComplianceTab />}
            {activeTab === "settings" && <SettingsTab />}
          </div>
        </main>
      </div>
    </div>
  );
}
