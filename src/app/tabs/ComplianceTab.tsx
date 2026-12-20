"use client";

import { useEffect, useState } from "react";
import { Users, SlidersHorizontal, Archive } from "lucide-react";
import { StaffComplianceTable } from "./compliance/StaffComplianceTable";
import { RequirementsManager } from "./compliance/RequirementsManager";
import { RetentionManager } from "./compliance/RetentionManager";

type View = "staff" | "requirements" | "retention";

export function ComplianceTab() {
  const [view, setView] = useState<View>("staff");
  const [initialSearch, setInitialSearch] = useState<string | undefined>(undefined);

  // Deep link from the staff page: /dashboard?tab=compliance&staff=<name>. The
  // value pre-fills the staff search (a name, never a staff number). It is used
  // once and then taken out of the address, so a reload shows the full list.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const staff = params.get("staff");
    if (staff) {
      setView("staff");
      setInitialSearch(staff);
      params.delete("staff");
      const query = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
    }
  }, []);

  return (
    <div className="space-y-6">

      {/* Scrolls sideways instead of forcing the page wide when the three labels
          don't fit (narrow phones); the negative margin keeps the scroll area
          flush with the page gutter. */}
      <div className="-mx-1 px-1 overflow-x-auto no-scrollbar">
        <div className="inline-flex rounded-xl ui-card-soft p-1 gap-1 flex-nowrap">
          {([
            { id: "staff" as const, label: "Staff compliance", short: "Staff", Icon: Users },
            { id: "requirements" as const, label: "Requirements", short: "Requirements", Icon: SlidersHorizontal },
            { id: "retention" as const, label: "Retention", short: "Retention", Icon: Archive },
          ]).map(({ id, label, short, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              aria-current={view === id ? "page" : undefined}
              className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 sm:px-4 py-2 text-sm font-bold whitespace-nowrap transition-colors ${
                view === id ? "bg-brand-primary text-white" : "text-text-secondary hover:text-text-primary"
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline">{label}</span>
              <span className="sm:hidden">{short}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Keyed so the table starts over with the search filled in once the link has been read. */}
      {view === "staff" && <StaffComplianceTable key={initialSearch ?? "all"} initialSearch={initialSearch} />}
      {view === "requirements" && <RequirementsManager />}
      {view === "retention" && <RetentionManager />}
    </div>
  );
}
