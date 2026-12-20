"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useGetStaffQuery } from "@/lib/features/api/perfexApi";
import { PerfexImportButton } from "@/components/PerfexImportModal";
import { Select } from "@/components/crm/Select";
import { Pagination, usePaged } from "@/components/crm/Pagination";
import { parseShiftSource, SHIFT_SOURCE_OPTIONS, type ShiftSource } from "@/lib/scheduling/shiftSource";
import { AlertCircle, Loader2, X, Search, ShieldCheck, ShieldAlert, ShieldX, Smartphone } from "lucide-react";

/** What the caregiver's phone lists under each setting, for the confirmation line. */
const SOURCE_PHRASE: Record<ShiftSource, string> = {
    perfex: "Perfex tasks only",
    app: "app shifts only",
    both: "Perfex tasks and app shifts",
};

interface SourceNote { tone: "ok" | "warn" | "error"; text: string }

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The line shown after a change: what the phone lists now, and what it stopped listing. */
function describeChange(name: string, d: { shiftSource: ShiftSource; hidden?: { perfexTasks?: number; appShifts?: number }; runningHidden?: string | null }): SourceNote {
    const parts = [`${name}'s phone now lists ${SOURCE_PHRASE[d.shiftSource]}, from the next time the app refreshes.`];
    const perfex = d.hidden?.perfexTasks ?? 0;
    const app = d.hidden?.appShifts ?? 0;
    if (perfex > 0) parts.push(`${plural(perfex, "upcoming Perfex task")} assigned to them ${perfex === 1 ? "is" : "are"} now hidden from their phone: schedule ${perfex === 1 ? "that visit" : "those visits"} in the Schedule, or choose Both.`);
    if (app > 0) parts.push(`${plural(app, "upcoming app shift")} assigned to them ${app === 1 ? "is" : "are"} now hidden from their phone: create ${app === 1 ? "that visit" : "those visits"} in Perfex, or choose Both.`);
    if (d.runningHidden) parts.push(`They are clocked in to ${d.runningHidden}; it stays on their phone until they end it.`);
    return { tone: perfex > 0 || app > 0 ? "warn" : "ok", text: parts.join(" ") };
}

export function StaffTab() {
    const router = useRouter();
    const [search, setSearch] = useState("");
    const [authStatus, setAuthStatus] = useState<Record<string, { emailVerified: boolean; hasPassword: boolean }>>({});
    // Where each caregiver's phone gets its shifts from. A change shows at once
    // and is put back if the server refuses it.
    const [sourceOverride, setSourceOverride] = useState<Record<string, ShiftSource>>({});
    const [savingSource, setSavingSource] = useState<string | null>(null);
    const [sourceNote, setSourceNote] = useState<SourceNote | null>(null);
    const [sourceFilter, setSourceFilter] = useState<"all" | ShiftSource>("all");

    const { data: rawData, isLoading, error: rtkError, refetch } = useGetStaffQuery();

    useEffect(() => {
        fetch('/api/staff/auth-status')
            .then(r => r.json())
            .then(d => { if (d.data) setAuthStatus(d.data); })
            .catch(() => { });
    }, []);

    const staffList: any[] = Array.isArray(rawData) ? rawData : (rawData && Array.isArray(rawData.data) ? rawData.data : []);
    const sourceOf = (s: any): ShiftSource => sourceOverride[String(s.staffid)] ?? parseShiftSource(s.shiftSource);

    const changeSource = async (staff: any, value: ShiftSource) => {
        const id = String(staff.staffid);
        const previous = sourceOf(staff);
        if (value === previous) return;
        const name = `${staff.firstname ?? ""} ${staff.lastname ?? ""}`.trim() || `Staff ${id}`;
        setSavingSource(id);
        setSourceNote(null);
        setSourceOverride((o) => ({ ...o, [id]: value }));
        try {
            // Addressed by the person's reference (lib/staffRef), never the staff number.
            const res = await fetch(`/api/admin/staff/${encodeURIComponent(staff.ref)}/shift-source`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ shiftSource: value }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || "Could not save the change.");
            setSourceNote(describeChange(name, data));
            refetch();
        } catch (err) {
            setSourceOverride((o) => ({ ...o, [id]: previous }));
            setSourceNote({ tone: "error", text: `${name} was not changed. ${err instanceof Error ? err.message : "Could not save the change."}` });
        } finally {
            setSavingSource(null);
        }
    };

    const sourceCounts = staffList.reduce<Record<ShiftSource, number>>(
        (acc, s) => { acc[sourceOf(s)] += 1; return acc; },
        { perfex: 0, app: 0, both: 0 },
    );
    const sourceFilterOptions = [
        { value: "all", label: "All staff", hint: String(staffList.length) },
        ...SHIFT_SOURCE_OPTIONS.map((o) => ({ value: o.value, label: o.label, hint: String(sourceCounts[o.value]) })),
    ];

    const q = search.trim().toLowerCase();
    const filtered = staffList.filter((s) =>
        (!q || `${s.firstname} ${s.lastname} ${s.email}`.toLowerCase().includes(q))
        && (sourceFilter === "all" || sourceOf(s) === sourceFilter));
    const pages = usePaged(filtered, `${q}|${sourceFilter}`);

    if (isLoading) return <div className="flex justify-center py-20"><Loader2 className="h-10 w-10 text-cyan-500 animate-spin" /></div>;
    if (rtkError) return (
        <div className="bg-rose-500/10 border border-rose-500/20 rounded-2xl p-8 text-center text-rose-400">
            <AlertCircle className="h-12 w-12 mx-auto mb-4" />
            <h3 className="font-bold text-lg">Failed to load Staff</h3>
        </div>
    );

    return (
        <>
            {/* Search + import */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                <div className="relative max-w-sm flex-1 min-w-[14rem]">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500 pointer-events-none" />
                    <input
                        type="text"
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                        placeholder="Search by name or email…"
                        className="w-full pl-9 pr-4 py-2 rounded-xl border border-white/10 bg-black/40 text-sm text-white placeholder-slate-500 focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500/50 outline-none transition-all"
                    />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    <div className="w-44">
                        <Select
                            ariaLabel="Filter by where their phone gets shifts"
                            value={sourceFilter}
                            onChange={(v) => setSourceFilter(v as "all" | ShiftSource)}
                            options={sourceFilterOptions}
                            icon={<Smartphone className="h-4 w-4" />}
                            searchable={false}
                        />
                    </div>
                    <PerfexImportButton type="staffs" onChanged={refetch} />
                </div>
            </div>

            {/* What the last change did, including anything it hid from the caregiver. */}
            <div aria-live="polite">
                {sourceNote && (
                    <div className={`mb-5 flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${
                        sourceNote.tone === "error" ? "border-rose-500/20 bg-rose-500/10 text-rose-400"
                            : sourceNote.tone === "warn" ? "border-amber-500/20 bg-amber-500/10 text-amber-400"
                                : "border-emerald-500/20 bg-emerald-500/10 text-emerald-400"}`}>
                        {sourceNote.tone === "ok" ? <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
                        <p className="flex-1">{sourceNote.text}</p>
                        <button type="button" onClick={() => setSourceNote(null)} aria-label="Dismiss" className="rounded p-0.5 opacity-70 hover:opacity-100">
                            <X className="h-4 w-4" />
                        </button>
                    </div>
                )}
            </div>

            {/* Table */}
            <div className="crm-card rounded-2xl overflow-hidden shadow-lg">
                <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                        <thead>
                            <tr className="bg-white/[0.02] border-b border-white/[0.06] text-xs font-bold text-slate-400 uppercase tracking-wider">
                                <th className="p-4">Staff Member</th>
                                <th className="p-4">Email</th>
                                <th className="p-4">Phone</th>
                                <th className="p-4">ID</th>
                                <th className="p-4">App Status</th>
                                <th className="p-4" title="Where this person's phone gets its shifts: Perfex tasks, the app's own shifts, or both.">Mobile shifts</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.04]">
                            {!filtered.length ? (
                                <tr>
                                    <td colSpan={6} className="text-center py-12 text-slate-500">
                                        {search ? `No staff matching "${search}".` : sourceFilter !== "all" ? "No staff on this setting yet." : "No staff found."}
                                    </td>
                                </tr>
                            ) : pages.rows.map((staff) => {
                                const status = authStatus[String(staff.staffid)];
                                const badge = !status || !status.hasPassword
                                    ? { label: 'Not Registered', icon: ShieldX, cls: 'bg-white/[0.02] text-slate-500 border border-white/[0.04]' }
                                    : !status.emailVerified
                                        ? { label: 'Unverified', icon: ShieldAlert, cls: 'bg-amber-500/10 text-amber-400 border border-amber-500/20' }
                                        : { label: 'Verified', icon: ShieldCheck, cls: 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' };
                                const BadgeIcon = badge.icon;
                                return (
                                    <tr
                                        key={staff.staffid}
                                        onClick={() => router.push(`/staff/${encodeURIComponent(staff.ref)}`)}
                                        className="hover:bg-white/[0.02] cursor-pointer transition-colors group"
                                    >
                                        <td className="p-4">
                                            <div className="flex items-center gap-3">
                                                <div className="h-9 w-9 rounded-xl bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 font-bold flex items-center justify-center text-xs group-hover:bg-cyan-500 group-hover:text-white transition-colors">
                                                    {staff.firstname?.[0]}{staff.lastname?.[0]}
                                                </div>
                                                <span className="font-semibold text-slate-300 group-hover:text-cyan-400 transition-colors">
                                                    {staff.firstname} {staff.lastname}
                                                </span>
                                            </div>
                                        </td>
                                        <td className="p-4 text-slate-400 group-hover:text-slate-300 transition-colors">{staff.email || <span className="text-text-muted italic">N/A</span>}</td>
                                        <td className="p-4 text-slate-400 group-hover:text-slate-300 transition-colors">{staff.phonenumber || <span className="text-text-muted italic">N/A</span>}</td>
                                        <td className="p-4 text-slate-500 font-mono text-xs">#{staff.staffid}</td>
                                        <td className="p-4">
                                            <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${badge.cls}`}>
                                                <BadgeIcon className="h-3.5 w-3.5" />
                                                {badge.label}
                                            </span>
                                        </td>
                                        {/* Its own control: a click here must not open the staff page. */}
                                        <td className="p-3" onClick={(e) => e.stopPropagation()}>
                                            <div className="w-36">
                                                <Select
                                                    ariaLabel={`Mobile shifts for ${staff.firstname ?? ""} ${staff.lastname ?? ""}`.trim()}
                                                    value={sourceOf(staff)}
                                                    onChange={(v) => changeSource(staff, v as ShiftSource)}
                                                    options={SHIFT_SOURCE_OPTIONS}
                                                    disabled={savingSource === String(staff.staffid)}
                                                    searchable={false}
                                                />
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                <Pagination paged={pages} noun="staff members" className="border-t border-white/[0.04] p-3" />
                {filtered.length > 0 && pages.pageCount <= 1 && (
                    <div className="p-3 border-t border-white/[0.04] bg-white/[0.01] text-[10px] font-bold text-slate-500 text-right uppercase tracking-wider">
                        {filtered.length} staff member{filtered.length !== 1 ? "s" : ""}
                    </div>
                )}
            </div>
        </>
    );
}
