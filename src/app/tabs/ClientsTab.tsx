"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, HeartHandshake, Loader2, MapPin, Pencil, Phone, Pin, Plus, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { SpotlightCard } from "@/components/ambient/SpotlightCard";
import { Dialog } from "@/components/ambient/Dialog";
import { PerfexImportButton } from "@/components/PerfexImportModal";

/**
 * Clients (who receives care, and where) and Contracts (who is billed). These
 * are the app's own records — separate from the Perfex customers/projects
 * tabs — created here or brought over with "Import from Perfex".
 */

interface Contract {
    contractId: string; name: string; phone?: string; email?: string; address?: string; city?: string; state?: string; zip?: string;
    active: boolean; invoiceTerms?: string; notes?: string; perfexRef?: { id: string };
}
interface Client {
    clientId: string; name: string; contractId: string; status: string; phone?: string; address?: string; city?: string; state?: string; zip?: string;
    lat?: number | null; lng?: number | null; geofenceRadiusM?: number | null; schedule?: string; preferredCaregiver?: string;
    authorizedHours?: number | null; authorizationNumber?: string; careNotes?: string; billRateCents?: number | null; pinned?: boolean;
    perfexRef?: { id: string };
}

type View = "clients" | "contracts";
type Form = Record<string, string>;

const CLIENT_STATUS: Record<string, string> = { not_started: "Not started", active: "Active", on_hold: "On hold", finished: "Finished" };

const CLIENT_FIELDS: Array<{ key: string; label: string; type?: string; wide?: boolean; hint?: string }> = [
    { key: "name", label: "Client name", wide: true },
    { key: "phone", label: "Phone" },
    { key: "billRate", label: "Bill rate ($ per hour)", type: "number" },
    { key: "address", label: "Service address", wide: true },
    { key: "city", label: "City" },
    { key: "state", label: "State" },
    { key: "zip", label: "ZIP" },
    { key: "geofenceRadiusM", label: "Clock-in radius (metres)", type: "number" },
    { key: "lat", label: "Latitude", type: "number" },
    { key: "lng", label: "Longitude", type: "number" },
    { key: "schedule", label: "Usual schedule", hint: "e.g. Mon, Wed, Fri" },
    { key: "preferredCaregiver", label: "Preferred caregiver" },
    { key: "authorizedHours", label: "Authorized hours", type: "number" },
    { key: "authorizationNumber", label: "Authorization #" },
    { key: "careNotes", label: "Care notes", wide: true },
];
const CONTRACT_FIELDS: typeof CLIENT_FIELDS = [
    { key: "name", label: "Contract name", wide: true },
    { key: "phone", label: "Phone" },
    { key: "email", label: "Billing email", type: "email" },
    { key: "address", label: "Billing address", wide: true },
    { key: "city", label: "City" },
    { key: "state", label: "State" },
    { key: "zip", label: "ZIP" },
    { key: "invoiceTerms", label: "Invoice terms", wide: true },
    { key: "notes", label: "Notes", wide: true },
];

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export function ClientsTab() {
    const [view, setView] = useState<View>("clients");
    const [clients, setClients] = useState<Client[]>([]);
    const [contracts, setContracts] = useState<Contract[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [search, setSearch] = useState("");

    const [editing, setEditing] = useState<{ kind: View; id: string | null } | null>(null);
    const [form, setForm] = useState<Form>({});
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setError(null);
        try {
            const [c, k] = await Promise.all([
                fetch("/api/admin/clients", { cache: "no-store" }).then((r) => r.json()),
                fetch("/api/admin/contracts", { cache: "no-store" }).then((r) => r.json()),
            ]);
            if (c.error || k.error) throw new Error(c.error || k.error);
            setClients(c.clients || []);
            setContracts(k.contracts || []);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Could not load clients.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const contractName = useMemo(() => new Map(contracts.map((c) => [c.contractId, c.name])), [contracts]);
    const q = search.trim().toLowerCase();
    const shownClients = clients.filter((c) => !q || `${c.name} ${c.city} ${c.clientId} ${contractName.get(c.contractId)}`.toLowerCase().includes(q));
    const shownContracts = contracts.filter((c) => !q || `${c.name} ${c.city} ${c.contractId}`.toLowerCase().includes(q));

    const openClient = (c: Client | null) => {
        setFormError(null);
        setForm(c
            ? {
                ...Object.fromEntries(CLIENT_FIELDS.map((f) => [f.key, s((c as unknown as Record<string, unknown>)[f.key])])),
                billRate: c.billRateCents ? (c.billRateCents / 100).toFixed(2) : "",
                contractId: c.contractId,
                status: c.status,
            }
            : { contractId: contracts[0]?.contractId || "", status: "active" });
        setEditing({ kind: "clients", id: c?.clientId ?? null });
    };
    const openContract = (c: Contract | null) => {
        setFormError(null);
        setForm(c
            ? { ...Object.fromEntries(CONTRACT_FIELDS.map((f) => [f.key, s((c as unknown as Record<string, unknown>)[f.key])])), active: c.active ? "yes" : "no" }
            : { active: "yes" });
        setEditing({ kind: "contracts", id: c?.contractId ?? null });
    };

    const save = async () => {
        if (!editing) return;
        setSaving(true);
        setFormError(null);
        try {
            let body: Record<string, unknown>;
            if (editing.kind === "clients") {
                const { billRate, ...rest } = form;
                body = { ...rest, billRateCents: billRate ? Math.round(parseFloat(billRate) * 100) : null };
            } else {
                const { active, ...rest } = form;
                body = { ...rest, active: active !== "no" };
            }
            const res = await fetch(`/api/admin/${editing.kind}${editing.id ? `/${editing.id}` : ""}`, {
                method: editing.id ? "PATCH" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || "Could not save.");
            setEditing(null);
            await load();
        } catch (err) {
            setFormError(err instanceof Error ? err.message : "Could not save.");
        } finally {
            setSaving(false);
        }
    };

    const fields = editing?.kind === "contracts" ? CONTRACT_FIELDS : CLIENT_FIELDS;
    const field = (key: string) => form[key] ?? "";
    const setField = (key: string, value: string) => setForm((f) => ({ ...f, [key]: value }));

    return (
        <div className="space-y-5">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                    <div role="tablist" aria-label="Records" className="inline-flex rounded-lg p-0.5 shadow-[inset_0_0_0_1px_var(--ad-border)]">
                        {(["clients", "contracts"] as const).map((v) => (
                            <button
                                key={v}
                                role="tab"
                                type="button"
                                aria-selected={view === v}
                                onClick={() => setView(v)}
                                className={cn("ad-btn px-3 py-1.5 capitalize", view === v ? "ad-btn-secondary" : "ad-btn-ghost")}
                            >
                                {v} <span className="text-text-muted">{v === "clients" ? clients.length : contracts.length}</span>
                            </button>
                        ))}
                    </div>
                    <div className="relative w-56 max-w-full">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
                        <input
                            type="search"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            aria-label={`Search ${view}`}
                            placeholder={`Search ${view}…`}
                            className="ad-input pl-8"
                        />
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <PerfexImportButton type={view === "clients" ? "projects" : "customers"} onChanged={load} />
                    <button
                        type="button"
                        className="ad-btn ad-btn-primary"
                        disabled={view === "clients" && contracts.length === 0}
                        title={view === "clients" && contracts.length === 0 ? "Add a contract first" : undefined}
                        onClick={() => (view === "clients" ? openClient(null) : openContract(null))}
                    >
                        <Plus className="h-4 w-4" /> New {view === "clients" ? "client" : "contract"}
                    </button>
                </div>
            </div>

            {loading && <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-brand-primary" /></div>}
            {error && <p role="alert" className="ad-card p-4 text-sm text-rose-400">{error}</p>}

            {!loading && !error && view === "clients" && (
                shownClients.length === 0 ? (
                    <Empty
                        icon={<HeartHandshake className="h-5 w-5" />}
                        title={clients.length === 0 ? "No clients yet" : "No clients match that search"}
                        text={clients.length === 0
                            ? (contracts.length === 0
                                ? "Start by adding a contract, or import a client from Perfex — its contract comes with it."
                                : "Add a client, or import one from Perfex.")
                            : "Try a different name, city or ID."}
                    />
                ) : (
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                        {shownClients.map((c) => (
                            <SpotlightCard key={c.clientId} interactive className="p-5">
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                        <p className="ad-eyebrow">{c.clientId}</p>
                                        <h3 className="mt-1 truncate text-base font-semibold tracking-tight text-text-primary">
                                            {c.pinned && <Pin className="mr-1 inline h-3.5 w-3.5 text-brand-primary" aria-label="Pinned" />}
                                            {c.name}
                                        </h3>
                                        <p className="mt-0.5 truncate text-xs text-text-muted">{contractName.get(c.contractId) || c.contractId}</p>
                                    </div>
                                    <span className={cn("ad-pill shrink-0", c.status === "active" && "ad-pill--accent")}>{CLIENT_STATUS[c.status] || c.status}</span>
                                </div>
                                <dl className="mt-4 space-y-1.5 text-xs text-text-secondary">
                                    {(c.address || c.city) && (
                                        <div className="flex gap-2"><MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
                                            <dd>{[c.address, c.city, c.state].filter(Boolean).join(", ")}</dd></div>
                                    )}
                                    {c.phone && (
                                        <div className="flex gap-2"><Phone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" /><dd>{c.phone}</dd></div>
                                    )}
                                </dl>
                                <div className="mt-4 flex flex-wrap items-center gap-1.5">
                                    {c.schedule && <span className="ad-pill">{c.schedule}</span>}
                                    {c.billRateCents ? <span className="ad-pill">${(c.billRateCents / 100).toFixed(2)}/hr</span> : null}
                                    <span className="ad-pill">{typeof c.lat === "number" && typeof c.lng === "number" ? `GPS · ${c.geofenceRadiusM ?? 50} m` : "No GPS set"}</span>
                                    {c.perfexRef && <span className="ad-pill">Perfex #{c.perfexRef.id}</span>}
                                </div>
                                <div className="mt-4 flex justify-end">
                                    <button type="button" className="ad-btn ad-btn-ghost" onClick={() => openClient(c)}>
                                        <Pencil className="h-3.5 w-3.5" /> Edit
                                    </button>
                                </div>
                            </SpotlightCard>
                        ))}
                    </div>
                )
            )}

            {!loading && !error && view === "contracts" && (
                shownContracts.length === 0 ? (
                    <Empty
                        icon={<Building2 className="h-5 w-5" />}
                        title={contracts.length === 0 ? "No contracts yet" : "No contracts match that search"}
                        text={contracts.length === 0 ? "A contract is who gets billed for care. Add one, or import a customer from Perfex." : "Try a different name, city or ID."}
                    />
                ) : (
                    <div className="ad-card overflow-hidden">
                        <ul className="divide-y divide-[var(--ad-border)]">
                            {shownContracts.map((c) => {
                                const count = clients.filter((x) => x.contractId === c.contractId).length;
                                return (
                                    <li key={c.contractId} className="flex flex-wrap items-center gap-4 px-5 py-4 transition-colors duration-200 hover:bg-[var(--ad-surface-hover)]">
                                        <div className="min-w-0 flex-1">
                                            <p className="truncate text-sm font-semibold text-text-primary">{c.name}</p>
                                            <p className="mt-0.5 text-xs text-text-muted">
                                                {c.contractId}{[c.city, c.state].filter(Boolean).length ? ` · ${[c.city, c.state].filter(Boolean).join(", ")}` : ""}{c.phone ? ` · ${c.phone}` : ""}
                                            </p>
                                        </div>
                                        <span className="ad-pill">{count} client{count === 1 ? "" : "s"}</span>
                                        {c.perfexRef && <span className="ad-pill">Perfex #{c.perfexRef.id}</span>}
                                        <span className={cn("ad-pill", c.active && "ad-pill--accent")}>{c.active ? "Active" : "Inactive"}</span>
                                        <button type="button" className="ad-btn ad-btn-ghost" onClick={() => openContract(c)}>
                                            <Pencil className="h-3.5 w-3.5" /> Edit
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                )
            )}

            <Dialog
                open={!!editing}
                size="lg"
                busy={saving}
                onClose={() => setEditing(null)}
                title={`${editing?.id ? "Edit" : "New"} ${editing?.kind === "contracts" ? "contract" : "client"}`}
                description={editing?.id || undefined}
                footer={(
                    <>
                        <button type="button" className="ad-btn ad-btn-ghost" onClick={() => setEditing(null)} disabled={saving}>Cancel</button>
                        <button type="button" className="ad-btn ad-btn-primary" onClick={save} disabled={saving || !field("name").trim()}>
                            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Save
                        </button>
                    </>
                )}
            >
                <form className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
                    {editing?.kind === "clients" && (
                        <>
                            <div>
                                <label htmlFor="cf-contract" className="ad-field-label">Billed under contract</label>
                                <select id="cf-contract" className="ad-input" value={field("contractId")} onChange={(e) => setField("contractId", e.target.value)}>
                                    {contracts.map((c) => <option key={c.contractId} value={c.contractId}>{c.name}</option>)}
                                </select>
                            </div>
                            <div>
                                <label htmlFor="cf-status" className="ad-field-label">Status</label>
                                <select id="cf-status" className="ad-input" value={field("status")} onChange={(e) => setField("status", e.target.value)}>
                                    {Object.entries(CLIENT_STATUS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                                </select>
                            </div>
                        </>
                    )}
                    {editing?.kind === "contracts" && (
                        <div>
                            <label htmlFor="cf-active" className="ad-field-label">Status</label>
                            <select id="cf-active" className="ad-input" value={field("active")} onChange={(e) => setField("active", e.target.value)}>
                                <option value="yes">Active</option>
                                <option value="no">Inactive</option>
                            </select>
                        </div>
                    )}
                    {fields.map((f) => (
                        <div key={f.key} className={cn(f.wide && "sm:col-span-2")}>
                            <label htmlFor={`cf-${f.key}`} className="ad-field-label">{f.label}</label>
                            <input
                                id={`cf-${f.key}`}
                                type={f.type || "text"}
                                step={f.type === "number" ? "any" : undefined}
                                className="ad-input"
                                value={field(f.key)}
                                placeholder={f.hint}
                                onChange={(e) => setField(f.key, e.target.value)}
                            />
                        </div>
                    ))}
                    {formError && <p role="alert" className="text-sm text-rose-400 sm:col-span-2">{formError}</p>}
                    <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
                </form>
            </Dialog>
        </div>
    );
}

function Empty({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
    return (
        <div className="ad-card flex flex-col items-center px-6 py-14 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl text-brand-primary shadow-[inset_0_0_0_1px_var(--ad-border-hover)]">{icon}</div>
            <h3 className="mt-4 text-base font-semibold tracking-tight text-text-primary">{title}</h3>
            <p className="mt-1 max-w-sm text-sm text-text-muted">{text}</p>
        </div>
    );
}
