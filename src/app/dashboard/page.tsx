"use client";

import { useSession, signOut } from "next-auth/react";
import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  LogOut, Users, UsersRound, Building2, ClipboardList, Briefcase, Settings,
  Menu, X, Sun, Moon, Loader2, LayoutDashboard, Sparkles, ShieldCheck, UserCheck, ChevronDown,
  CalendarDays, HeartHandshake
} from "lucide-react";
import { AmbientBackground } from "@/components/ambient/AmbientBackground";
import { ScheduleTab } from "../tabs/ScheduleTab";
import { ClientsTab } from "../tabs/ClientsTab";

import { cn } from "@/lib/utils";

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

export default function Dashboard() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<TabOption>("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  // Which collapsible sidebar groups are open (keyed by group id).
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  // Initialize theme from document class
  useEffect(() => {
    const isDark = document.documentElement.classList.contains('dark');
    setTheme(isDark ? 'dark' : 'light');
  }, []);

  // Honor a deep-link like /dashboard?tab=compliance on first load (also how the
  // active tab is restored after a page reload).
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    const valid: TabOption[] = ["overview", "schedule", "clients", "staff", "customers", "contacts", "tasks", "projects", "jobs", "onboarding", "compliance", "settings"];
    if (tab && (valid as string[]).includes(tab)) {
      setActiveTab(tab as TabOption);
    }
  }, []);

  // Keep the URL in sync with the active tab so a reload lands on the same tab.
  // Skip the initial run: on mount `activeTab` is still the default "overview",
  // and writing that would clobber a deep-link (?tab=compliance) before the read
  // effect above applies it — sending you to Overview instead.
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
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    localStorage.theme = nextTheme;
    if (nextTheme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  };

  if (status === "loading" || status === "unauthenticated") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-foreground">
        <Loader2 className="h-10 w-10 text-brand-primary animate-spin" />
      </div>
    );
  }

  const tabs = [
    { id: "overview", label: "Overview", icon: LayoutDashboard, description: "Executive summary" },
    { id: "schedule", label: "Schedule", icon: CalendarDays, description: "Shifts, recurring care and caregiver hours" },
    { id: "clients", label: "Clients", icon: HeartHandshake, description: "Clients and the contracts they are billed under" },
    { id: "staff", label: "Staff", icon: Users, description: "Team directory & compliance" },
    { id: "customers", label: "Customers", icon: Building2, description: "Client accounts" },
    { id: "contacts", label: "Contacts", icon: UsersRound, description: "Contact records" },
    { id: "projects", label: "Projects", icon: ClipboardList, description: "Projects & delivery" },
    { id: "tasks", label: "Tasks", icon: ClipboardList, description: "Tasks & service reports" },
    { id: "jobs", label: "Jobs", icon: Briefcase, description: "Postings & applications" },
    { id: "onboarding", label: "Onboarding", icon: UserCheck, description: "Accepted candidates & questionnaires" },
    { id: "compliance", label: "Compliance", icon: ShieldCheck, description: "Requirements & credentials" },
    { id: "settings", label: "Settings", icon: Settings, description: "Account & system" },
  ] as const;

  const activeTabMeta = tabs.find((tab) => tab.id === activeTab);

  const SidebarContent = () => (
    <>
      <div className="p-4 border-b border-sidebar-border flex items-center justify-center bg-black/20">
        <img src="/logo.png" alt="Pristine Health Logo" className="h-12 w-auto brightness-110" />
      </div>

      <div className="p-4 flex-1 space-y-1 overflow-y-auto">
        <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-3 px-2">
            Navigation
        </div>
        {(() => {
          // A single leaf nav button, optionally indented as a submenu item.
          const renderLeaf = (tab: (typeof tabs)[number], indented = false) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                onClick={() => { setActiveTab(tab.id as TabOption); setMobileMenuOpen(false); }}
                className={cn(
                  "w-full flex items-center gap-3 px-3 py-2.5 rounded-xl font-semibold text-sm transition-all border border-transparent",
                  indented && "pl-9",
                  activeTab === tab.id
                    ? "bg-brand-primary-muted text-brand-primary border-brand-primary/25 shadow-sm"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-white/[0.03] hover:text-slate-900 dark:hover:text-white"
                )}
              >
                <Icon className={cn("h-4.5 w-4.5", activeTab === tab.id ? "text-brand-primary" : "text-slate-500 dark:text-slate-400")} />
                {tab.label}
              </button>
            );
          };

          // Jobs + Onboarding are grouped under one collapsible "Recruitment" menu.
          const recruitmentChildren = tabs.filter((t) => t.id === "jobs" || t.id === "onboarding");
          const childActive = activeTab === "jobs" || activeTab === "onboarding";
          const recruitmentOpen = expandedGroups["recruitment"] ?? childActive;

          const nodes: React.ReactNode[] = [];
          for (const tab of tabs) {
            if (tab.id === "onboarding") continue; // rendered inside the group
            if (tab.id === "jobs") {
              nodes.push(
                <div key="recruitment" className="space-y-1">
                  <button
                    onClick={() => setExpandedGroups((prev) => ({ ...prev, recruitment: !recruitmentOpen }))}
                    className={cn(
                      "w-full flex items-center gap-3 px-3 py-2.5 rounded-xl font-semibold text-sm transition-all border border-transparent",
                      childActive
                        ? "text-brand-primary"
                        : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-white/[0.03] hover:text-slate-900 dark:hover:text-white"
                    )}
                  >
                    <Briefcase className={cn("h-4.5 w-4.5", childActive ? "text-brand-primary" : "text-slate-500 dark:text-slate-400")} />
                    <span className="flex-1 text-left">Recruitment</span>
                    <ChevronDown className={cn("h-4 w-4 transition-transform", recruitmentOpen ? "" : "-rotate-90")} />
                  </button>
                  {recruitmentOpen && (
                    <div className="space-y-1">
                      {recruitmentChildren.map((c) => renderLeaf(c, true))}
                    </div>
                  )}
                </div>
              );
            } else {
              nodes.push(renderLeaf(tab));
            }
          }
          return nodes;
        })()}
      </div>

      <div className="p-4 border-t border-sidebar-border space-y-1">
        {/* Explicit Light/Dark mode toggle */}
        <button
          onClick={toggleTheme}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl font-semibold text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-white/[0.03] hover:text-slate-900 dark:hover:text-white border border-transparent transition-all"
        >
          {theme === 'dark' ? <Sun className="h-4.5 w-4.5 text-amber-500" /> : <Moon className="h-4.5 w-4.5 text-indigo-500" />}
          Toggle {theme === 'dark' ? 'Light' : 'Dark'} Mode
        </button>

        <button
          onClick={() => signOut({ callbackUrl: '/login' })}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl font-semibold text-sm text-rose-500 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-300 border border-transparent hover:border-rose-500/25 transition-all"
        >
          <LogOut className="h-4.5 w-4.5" /> Sign Out
        </button>
      </div>
    </>
  );

  return (
    <div className="h-full min-h-screen bg-background text-foreground flex font-sans relative overflow-hidden">
      
      <AmbientBackground />

      {/* Desktop Sidebar */}
      <aside className="w-64 bg-sidebar-bg border-r border-sidebar-border flex-col hidden md:flex shrink-0 relative z-10 backdrop-blur-md">
        <SidebarContent />
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col h-full min-h-0 overflow-hidden relative z-10">

        {/* Mobile Header Sidebar Toggle */}
        <header className="md:hidden flex items-center justify-between p-4 border-b border-sidebar-border bg-sidebar-bg shrink-0">
          <h1 className="text-lg font-bold text-foreground tracking-tight">Pristine CRM</h1>
          <button onClick={() => setMobileMenuOpen(!mobileMenuOpen)} className="p-2 text-slate-600 dark:text-slate-300 hover:text-brand-primary">
            {mobileMenuOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        </header>

        {/* Mobile Sidebar Navigation */}
        {mobileMenuOpen && (
          <div className="md:hidden absolute top-[73px] left-0 right-0 bottom-0 bg-sidebar-bg z-50 flex flex-col border-t border-sidebar-border">
            <SidebarContent />
          </div>
        )}

        <main className="flex-1 min-h-0 overflow-y-auto p-4 md:p-8">
          <div className="mx-auto flex min-h-full w-full max-w-7xl flex-col gap-5">
            <section className="ad-card ad-card--glass p-5 md:p-6">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <p className="ad-eyebrow">Pristine Health Staffing</p>
                  <h1 className="ad-heading mt-2 text-3xl md:text-4xl">
                    {activeTabMeta?.label || "Dashboard"}
                  </h1>
                  <p className="mt-1 text-sm text-text-secondary">
                    {activeTabMeta?.description || "Core operations workspace for staffing, clients, delivery, and system controls."}
                  </p>
                </div>
                <div className="ad-pill ad-pill--accent self-start px-3 py-1.5 md:self-auto">
                  <Sparkles className="h-3.5 w-3.5" />
                  Care operations workspace
                </div>
              </div>
            </section>

            <section className="flex-1 min-h-0">
            {/* Dynamic Tab Content */}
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
            </section>
          </div>
        </main>
      </div>
    </div>
  );
}
