"use client";

import { useState } from "react";
import { useGetProjectsQuery } from "@/lib/features/api/perfexApi";
import { PerfexImportButton } from "@/components/PerfexImportModal";
import { Pagination, usePaged } from "@/components/crm/Pagination";
import { Loader2, AlertCircle, Folder, CheckCircle2, X, CalendarDays, BarChart, DollarSign, Clock, MapPin, Building2, ListTodo, Search } from "lucide-react";

const STATUS_MAP: Record<string, { label: string; cls: string }> = {
    "1": { label: "Not Started", cls: "bg-white/[0.02] text-slate-500 border border-white/[0.04]" },
    "2": { label: "In Progress", cls: "bg-cyan-500/10 text-cyan-400 border border-cyan-500/20" },
    "3": { label: "On Hold", cls: "bg-amber-500/10 text-amber-400 border border-amber-500/20" },
    "4": { label: "Cancelled", cls: "bg-rose-500/10 text-rose-400 border border-rose-500/20" },
    "5": { label: "Finished", cls: "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20" },
};

export function ProjectsTab() {
    const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
    const [search, setSearch] = useState("");
    const { data: rawData, isLoading, error, refetch } = useGetProjectsQuery();

    const projects: any[] = Array.isArray(rawData) ? rawData : (rawData && Array.isArray((rawData as any).data) ? (rawData as any).data : []);
    const selectedProject = selectedProjectId ? projects.find(p => p.id === selectedProjectId) : null;

    const filtered = search.trim()
        ? projects.filter(p => `${p.name} ${p.description || ''}`.toLowerCase().includes(search.toLowerCase()))
        : projects;
    const pages = usePaged(filtered, search.trim().toLowerCase());

    if (isLoading) return <div className="flex justify-center py-20"><Loader2 className="h-10 w-10 text-cyan-500 animate-spin" /></div>;
    if (error) return (
        <div className="bg-rose-500/10 border border-rose-500/20 rounded-2xl p-8 text-center text-rose-400">
            <AlertCircle className="h-12 w-12 mx-auto mb-4" />
            <h3 className="font-bold text-lg">Failed to load Projects</h3>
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
                        placeholder="Search projects…"
                        className="w-full pl-9 pr-4 py-2 rounded-xl border border-white/10 bg-black/40 text-sm text-white placeholder-slate-500 focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500/50 outline-none transition-all"
                    />
                </div>
                <PerfexImportButton type="projects" onChanged={refetch} />
            </div>

            {/* Table */}
            <div className="crm-card rounded-2xl overflow-hidden shadow-lg">
                <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                        <thead>
                            <tr className="bg-white/[0.02] border-b border-white/[0.06] text-xs font-bold text-slate-400 uppercase tracking-wider">
                                <th className="p-4">Project</th>
                                <th className="p-4">Client</th>
                                <th className="p-4">Deadline</th>
                                <th className="p-4">Progress</th>
                                <th className="p-4">Status</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.04]">
                            {!filtered.length ? (
                                <tr>
                                    <td colSpan={5} className="text-center py-12 text-slate-500">
                                        {search ? `No projects matching "${search}".` : "No projects found."}
                                    </td>
                                </tr>
                            ) : pages.rows.map((project) => {
                                const statusInfo = STATUS_MAP[project.status] ?? { label: `Status ${project.status}`, cls: "bg-white/[0.02] text-slate-500 border border-white/[0.04]" };
                                const isOverdue = project.deadline && new Date(project.deadline) < new Date() && project.status !== "5";
                                return (
                                    <tr
                                        key={project.id}
                                        onClick={() => setSelectedProjectId(project.id)}
                                        className="hover:bg-white/[0.02] cursor-pointer transition-colors group"
                                    >
                                        <td className="p-4">
                                            <div className="flex items-center gap-3">
                                                <div className={`h-9 w-9 rounded-xl flex items-center justify-center transition-colors border ${
                                                    project.status === "5" 
                                                        ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400 group-hover:bg-emerald-500 group-hover:text-white" 
                                                        : "bg-cyan-500/10 border-cyan-500/20 text-cyan-400 group-hover:bg-cyan-500 group-hover:text-white"
                                                }`}>
                                                    {project.status === "5" ? <CheckCircle2 className="h-4.5 w-4.5" /> : <Folder className="h-4.5 w-4.5" />}
                                                </div>
                                                <div>
                                                    <p className="font-semibold text-slate-300 group-hover:text-cyan-400 transition-colors line-clamp-1">{project.name}</p>
                                                    <p className="text-[10px] text-slate-500 font-mono">#{project.id}</p>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="p-4 text-slate-400 group-hover:text-slate-300 transition-colors">{project.client_data?.company || (project.clientid ? `Client #${project.clientid}` : <span className="text-text-muted italic">N/A</span>)}</td>
                                        <td className="p-4">
                                            <span className={isOverdue ? "text-rose-400 font-bold" : "text-slate-400 group-hover:text-slate-300 transition-colors"}>{project.deadline || 'No deadline'}</span>
                                        </td>
                                        <td className="p-4">
                                            <div className="flex items-center gap-2 min-w-[80px]">
                                                <div className="flex-1 bg-white/[0.04] border border-white/[0.04] rounded-full h-1.5">
                                                    <div className={`h-full rounded-full ${project.status === "5" ? "bg-emerald-500" : "bg-cyan-500"}`} style={{ width: `${project.progress || 0}%` }} />
                                                </div>
                                                <span className="text-xs font-bold text-slate-400 w-8 text-right">{project.progress || 0}%</span>
                                            </div>
                                        </td>
                                        <td className="p-4">
                                            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold ${statusInfo.cls}`}>{statusInfo.label}</span>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                <Pagination paged={pages} noun="projects" className="border-t border-white/[0.04] p-3" />
                {filtered.length > 0 && pages.pageCount <= 1 && (
                    <div className="p-3 border-t border-white/[0.04] bg-white/[0.01] text-[10px] font-bold text-slate-500 text-right uppercase tracking-wider">
                        {filtered.length} project{filtered.length !== 1 ? "s" : ""}
                    </div>
                )}
            </div>

            {/* Project Details Modal */}
            {selectedProjectId && selectedProject && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
                    <div className="bg-surface-modal border border-border-modal w-full max-w-3xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] relative">
                        <button 
                            onClick={() => setSelectedProjectId(null)} 
                            className="absolute top-4 right-4 p-1.5 text-slate-400 hover:text-white hover:bg-white/[0.05] rounded-lg transition-all z-10"
                        >
                            <X className="h-5 w-5" />
                        </button>

                        <div className="px-6 py-4 border-b border-white/[0.06] bg-white/[0.01] flex items-center shrink-0">
                            <h3 className="font-bold text-base text-white flex items-center gap-2">
                                <Folder className="h-5 w-5 text-cyan-400" /> Project Details
                            </h3>
                        </div>

                        <div className="p-6 md:p-8 overflow-y-auto">
                            <div className="space-y-8">
                                <div className="flex flex-col sm:flex-row gap-6 items-start justify-between border-b border-white/[0.06] pb-8">
                                    <div>
                                        <div className="flex items-center gap-2 mb-2">
                                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/15 text-cyan-400 border border-cyan-500/20">ID: {selectedProject.id}</span>
                                            {selectedProject.status && <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${(STATUS_MAP[selectedProject.status] ?? STATUS_MAP["1"]).cls}`}>{(STATUS_MAP[selectedProject.status] ?? { label: "Unknown" }).label}</span>}
                                        </div>
                                        <h2 className="text-xl font-bold text-white">{selectedProject.name}</h2>
                                        <p className="text-slate-400 mt-1 text-sm">{selectedProject.client_data?.company || `Client #${selectedProject.clientid}`}</p>
                                    </div>
                                    <div className="shrink-0 bg-black/25 p-4 rounded-2xl border border-white/[0.04] text-center min-w-[100px]">
                                        <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider mb-1">Progress</p>
                                        <span className="text-3xl font-black text-cyan-400">{selectedProject.progress || 0}<span className="text-lg font-bold">%</span></span>
                                    </div>
                                </div>
                                {selectedProject.description && (
                                    <div>
                                        <h4 className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-3">Description</h4>
                                        <div className="bg-black/25 p-5 rounded-2xl border border-white/[0.04] text-slate-300 text-sm whitespace-pre-wrap">{selectedProject.description}</div>
                                    </div>
                                )}
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm">
                                    <div className="space-y-5">
                                        <div className="flex items-start gap-4">
                                            <div className="bg-cyan-500/10 border border-cyan-500/20 p-2.5 rounded-xl text-cyan-400 shrink-0"><CalendarDays className="h-5 w-5" /></div>
                                            <div>
                                                <p className="text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-wider">Timeline</p>
                                                <div className="text-xs text-slate-300 space-y-1">
                                                    <span className="block">Started: {selectedProject.start_date || 'N/A'}</span>
                                                    <span className="block">Deadline: <span className={new Date(selectedProject.deadline) < new Date() && selectedProject.status !== "5" ? "text-rose-400 font-bold" : ""}>{selectedProject.deadline || 'N/A'}</span></span>
                                                    {selectedProject.date_finished && <span className="block text-emerald-400">Finished: {selectedProject.date_finished}</span>}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="flex items-start gap-4">
                                            <div className="bg-cyan-500/10 border border-cyan-500/20 p-2.5 rounded-xl text-cyan-400 shrink-0"><DollarSign className="h-5 w-5" /></div>
                                            <div>
                                                <p className="text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-wider">Billing</p>
                                                <div className="text-xs text-slate-300 space-y-1">
                                                    <span className="block">Type: {selectedProject.billing_type === "1" ? "Fixed" : selectedProject.billing_type === "2" ? "Project Hours" : "Task Hours"}</span>
                                                    {Number(selectedProject.project_cost) > 0 && <span className="block">Total: ${Number(selectedProject.project_cost).toFixed(2)}</span>}
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                    <div className="space-y-5">
                                        <div className="flex items-start gap-4">
                                            <div className="bg-cyan-500/10 border border-cyan-500/20 p-2.5 rounded-xl text-cyan-400 shrink-0"><Clock className="h-5 w-5" /></div>
                                            <div>
                                                <p className="text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-wider">Time</p>
                                                <p className="text-xs text-slate-300">{selectedProject.estimated_hours ? `${selectedProject.estimated_hours} hrs allocated` : 'No estimate'}</p>
                                            </div>
                                        </div>
                                        {selectedProject.client_data && (
                                            <div className="flex items-start gap-4">
                                                <div className="bg-cyan-500/10 border border-cyan-500/20 p-2.5 rounded-xl text-cyan-400 shrink-0"><Building2 className="h-5 w-5" /></div>
                                                <div>
                                                    <p className="text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-wider">Client</p>
                                                    <p className="text-xs font-semibold text-slate-200">{selectedProject.client_data.company}</p>
                                                    {selectedProject.client_data.address && (
                                                        <p className="text-[10px] text-slate-500 flex items-center gap-1 mt-0.5">
                                                            <MapPin className="h-3 w-3" />{selectedProject.client_data.city}, {selectedProject.client_data.country}
                                                        </p>
                                                    )}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>
                                {selectedProject.customfields?.length > 0 && (
                                    <div className="border-t border-white/[0.06] pt-6">
                                        <h4 className="flex items-center gap-2 text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-4">
                                            <ListTodo className="h-3.5 w-3.5" /> Custom Fields
                                        </h4>
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                            {selectedProject.customfields.map((cf: any, i: number) => (
                                                <div key={i} className="bg-black/25 p-3 rounded-xl border border-white/[0.04] flex justify-between text-xs">
                                                    <span className="text-slate-500">{cf.label}</span>
                                                    <span className="font-bold text-slate-200">{cf.value || <span className="text-text-muted italic">Empty</span>}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
