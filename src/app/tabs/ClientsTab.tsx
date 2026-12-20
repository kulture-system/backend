"use client";

import { useCallback, useEffect, useMemo, useState, type ClipboardEvent } from "react";
import { Building2, ChevronRight, HeartHandshake, Loader2, MapPin, Pencil, Pin, Plus, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog } from "@/components/crm/Dialog";
import { PAGE_SIZE, PagedList, Pagination, usePaged } from "@/components/crm/Pagination";
import { Select } from "@/components/crm/Select";
import { PerfexImportButton } from "@/components/PerfexImportModal";
import { useRecordParam, type Linkable, type OpenRecord } from "@/lib/dashboardNav";
import { ClientDetails } from "@/app/tabs/clients/ClientDetails";
import { CLIENT_STATUS, CLIENT_STATUS_PILL, DEFAULT_RADIUS_M, type Client, type Contract } from "@/app/tabs/clients/shared";

/**
 * Clients (who receives care, and where) and Contracts (who is billed). These
 * are the app's own records — separate from the Perfex customers/projects
 * tabs — created here or brought over with "Import from Perfex".
 *
 * They keep Perfex's structure under their own names: a Contract is a Perfex
 * customer (a hospital, an agency, a family) and a Client is a Perfex project
 * (one person receiving care under it). The Contracts view shows that
 * structure: each contract with its clients listed beneath it.
 */

/** Up to this many contracts are shown opened, with their clients visible, without being asked. */
const OPEN_BY_DEFAULT = 8;

type View = "clients" | "contracts";
type Form = Record<string, string>;

/** One input on the client or contract form. */
interface FieldDef {
    key: string;
    label: string;
    /** `decimal` is a number typed as text, so nothing changes on scroll and a pasted value can be read. */
    kind?: "text" | "tel" | "email" | "decimal" | "textarea" | "select";
    /** Columns out of six on wide screens (three when not given). */
    span?: 1 | 2 | 3 | 6;
    /** Columns out of six on phones, for short values that can share a row there (the full width when not given). */
    phoneSpan?: 2 | 3 | 4;
    required?: boolean;
    placeholder?: string;
    hint?: string;
    /** A unit shown inside the box, before or after the value. */
    prefix?: string;
    suffix?: string;
    rows?: number;
    maxLength?: number;
    autoComplete?: string;
    /** Lowest and highest value a `decimal` may hold. */
    min?: number;
    max?: number;
}
interface SectionDef { title?: string; description?: string; fields: FieldDef[] }

const CLIENT_SECTIONS: SectionDef[] = [
    {
        fields: [
            { key: "name", label: "Client name", span: 6, required: true, placeholder: "The person or unit receiving care", autoComplete: "off" },
            { key: "contractId", label: "Billed under contract", kind: "select", required: true },
            { key: "status", label: "Status", kind: "select" },
            { key: "phone", label: "Phone", kind: "tel", placeholder: "(425) 555-0123", autoComplete: "off" },
            { key: "billRate", label: "Bill rate", kind: "decimal", prefix: "$", suffix: "per hour", min: 0, placeholder: "0.00", hint: "Used when a shift or its task sets no rate of its own." },
        ],
    },
    {
        title: "Service address",
        description: "Where care is given. Caregivers see it on the shift.",
        fields: [
            { key: "address", label: "Street address", span: 6, placeholder: "Street and unit", autoComplete: "off" },
            { key: "city", label: "City", autoComplete: "off" },
            { key: "state", label: "State", span: 1, phoneSpan: 2, placeholder: "WA", maxLength: 20, autoComplete: "off" },
            { key: "zip", label: "ZIP", span: 2, phoneSpan: 4, placeholder: "98043", maxLength: 10, autoComplete: "off" },
        ],
    },
    {
        title: "Clock-in location",
        description: "Caregivers can start a shift only within the radius of this point. Leave latitude and longitude empty to allow clock-in from anywhere.",
        fields: [
            { key: "lat", label: "Latitude", kind: "decimal", span: 2, phoneSpan: 3, min: -90, max: 90, placeholder: "47.7945" },
            { key: "lng", label: "Longitude", kind: "decimal", span: 2, phoneSpan: 3, min: -180, max: 180, placeholder: "-122.3106" },
            { key: "geofenceRadiusM", label: "Radius", kind: "decimal", span: 2, min: 0, suffix: "metres", placeholder: "50" },
        ],
    },
    {
        title: "Care plan",
        fields: [
            { key: "schedule", label: "Usual schedule", placeholder: "e.g. Mon, Wed, Fri · 9am to 1pm" },
            { key: "preferredCaregiver", label: "Preferred caregiver", placeholder: "Name" },
            { key: "authorizedHours", label: "Authorized hours", kind: "decimal", min: 0, suffix: "hours" },
            { key: "authorizationNumber", label: "Authorization number" },
            { key: "careNotes", label: "Care notes", kind: "textarea", span: 6, rows: 4, placeholder: "Allergies, mobility, how to get in, who to call…", hint: "Shown to the scheduler when a shift is added for this client." },
        ],
    },
];
const CONTRACT_SECTIONS: SectionDef[] = [
    {
        fields: [
            { key: "name", label: "Contract name", span: 6, required: true, placeholder: "Who is billed: a family, an agency, a facility", autoComplete: "off" },
            { key: "active", label: "Status", kind: "select" },
            { key: "phone", label: "Phone", kind: "tel", placeholder: "(425) 555-0123", autoComplete: "off" },
            { key: "email", label: "Billing email", kind: "email", span: 6, placeholder: "billing@example.com", hint: "Invoices for this contract are sent here.", autoComplete: "off" },
        ],
    },
    {
        title: "Billing address",
        fields: [
            { key: "address", label: "Street address", span: 6, placeholder: "Street and unit", autoComplete: "off" },
            { key: "city", label: "City", autoComplete: "off" },
            { key: "state", label: "State", span: 1, phoneSpan: 2, placeholder: "WA", maxLength: 20, autoComplete: "off" },
            { key: "zip", label: "ZIP", span: 2, phoneSpan: 4, placeholder: "98043", maxLength: 10, autoComplete: "off" },
        ],
    },
    {
        title: "Invoicing and notes",
        fields: [
            { key: "invoiceTerms", label: "Invoice terms", kind: "textarea", span: 6, rows: 3, placeholder: "e.g. Payment due within 30 days of the invoice date.", hint: "Printed on every new invoice for this contract." },
            { key: "notes", label: "Notes", kind: "textarea", span: 6, rows: 3, placeholder: "Anything the office should know about this contract", hint: "For the office only." },
        ],
    },
];
/** The typed fields of each form, for filling it from a saved record. */
const TEXT_KEYS = (sections: SectionDef[]) => sections.flatMap((x) => x.fields).filter((f) => f.kind !== "select").map((f) => f.key);

const SPAN: Record<number, string> = { 1: "sm:col-span-1", 2: "sm:col-span-2", 3: "sm:col-span-3", 6: "sm:col-span-6" };
const PHONE_SPAN: Record<number, string> = { 2: "col-span-2", 3: "col-span-3", 4: "col-span-4", 6: "col-span-6" };

/** What is wrong with what has been typed, by field. Empty when the form can be saved. */
function problemsIn(sections: SectionDef[], form: Form): Record<string, string> {
    const problems: Record<string, string> = {};
    for (const f of sections.flatMap((x) => x.fields)) {
        const value = (form[f.key] ?? "").trim();
        if (f.required && !value) { problems[f.key] = f.kind === "select" ? "Choose one." : "This is required."; continue; }
        if (!value) continue;
        if (f.kind === "decimal") {
            const n = Number(value);
            if (!Number.isFinite(n)) problems[f.key] = "Enter a number, like 12.5.";
            else if (f.min !== undefined && n < f.min) problems[f.key] = `Must be ${f.min} or more.`;
            else if (f.max !== undefined && n > f.max) problems[f.key] = `Must be between ${f.min} and ${f.max}.`;
        }
        if (f.kind === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) problems[f.key] = "Enter a full email address.";
    }
    // A point needs both halves.
    const lat = (form.lat ?? "").trim(), lng = (form.lng ?? "").trim();
    if (!!lat !== !!lng) problems[lat ? "lng" : "lat"] = "Enter both latitude and longitude, or leave both empty.";
    return problems;
}

/** "47.7945, -122.3106" (as copied from a map) → both numbers; null for anything else. */
function coordinatePair(text: string): { lat: string; lng: string } | null {
    const m = text.trim().match(/^\(?\s*(-?\d{1,2}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*\)?$/);
    return m ? { lat: m[1], lng: m[2] } : null;
}

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export function ClientsTab({ onOpen, linkable }: { onOpen?: OpenRecord; linkable?: Linkable } = {}) {
    const [pickedView, setPickedView] = useState<View>("clients");
    /** The client whose details are open, and the contract a link pointed at: both named in the address. */
    const [detailId, setDetailId] = useRecordParam("client");
    const [focusContract, setFocusContract] = useRecordParam("contract");
    // A link to a contract shows the Contracts view, whichever was picked before.
    const view: View = focusContract ? "contracts" : pickedView;
    const setView = (v: View) => { setFocusContract(null); setPickedView(v); };
    /** Open a client's details as a new step in the browser's history, so Back returns to the list. */
    const showClient = (id: string) => (onOpen ? onOpen({ kind: "client", id }) : setDetailId(id));
    const [clients, setClients] = useState<Client[]>([]);
    const [contracts, setContracts] = useState<Contract[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [search, setSearch] = useState("");

    const [editing, setEditing] = useState<{ kind: View; id: string | null } | null>(null);
    const [form, setForm] = useState<Form>({});
    /** The form as it was opened, to tell whether closing would lose anything. */
    const [opened, setOpened] = useState<Form>({});
    /** Fields the person has left, plus everything once Save is pressed: only those show their problem. */
    const [touched, setTouched] = useState<Record<string, boolean>>({});
    const [triedSave, setTriedSave] = useState(false);
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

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
    const clientsByContract = useMemo(() => {
        const map = new Map<string, Client[]>();
        for (const c of clients) map.set(c.contractId, [...(map.get(c.contractId) ?? []), c]);
        return map;
    }, [clients]);
    const matchesClient = (c: Client) => `${c.name} ${c.city} ${c.clientId}`.toLowerCase().includes(q);
    // A contract is found by its own details or by any client under it.
    const shownContracts = contracts.filter((c) => !q
        || `${c.name} ${c.city} ${c.contractId}`.toLowerCase().includes(q)
        || (clientsByContract.get(c.contractId) ?? []).some(matchesClient));
    const clientPages = usePaged(shownClients, q);
    // Arriving by a link to a contract opens the page that contract is on.
    const contractPages = usePaged(shownContracts, `${q}|${focusContract ?? ""}`, PAGE_SIZE,
        focusContract ? shownContracts.findIndex((c) => c.contractId === focusContract) : -1);
    /** Contracts opened or closed by hand; the rest follow the default. */
    const [expanded, setExpanded] = useState<Record<string, boolean>>({});
    const isOpen = (contractId: string) => expanded[contractId] ?? (contractId === focusContract || !!q || contracts.length <= OPEN_BY_DEFAULT);
    // Arriving by a link to a contract: bring it into view.
    useEffect(() => {
        if (focusContract && !loading) document.getElementById(`contract-${focusContract}`)?.scrollIntoView({ block: "center" });
    }, [focusContract, loading]);

    const start = (kind: View, id: string | null, values: Form) => {
        setFormError(null);
        setTouched({});
        setTriedSave(false);
        setForm(values);
        setOpened(values);
        setEditing({ kind, id });
    };
    const openClient = (c: Client | null, underContract?: string) => start("clients", c?.clientId ?? null, c
        ? {
            ...Object.fromEntries(TEXT_KEYS(CLIENT_SECTIONS).map((key) => [key, s((c as unknown as Record<string, unknown>)[key])])),
            billRate: c.billRateCents ? (c.billRateCents / 100).toFixed(2) : "",
            contractId: c.contractId,
            status: c.status,
        }
        : { contractId: underContract ?? (contracts.length === 1 ? contracts[0].contractId : ""), status: "active" });
    const openContract = (c: Contract | null) => start("contracts", c?.contractId ?? null, c
        ? { ...Object.fromEntries(TEXT_KEYS(CONTRACT_SECTIONS).map((key) => [key, s((c as unknown as Record<string, unknown>)[key])])), active: c.active ? "yes" : "no" }
        : { active: "yes" });

    const sections = editing?.kind === "contracts" ? CONTRACT_SECTIONS : CLIENT_SECTIONS;
    const problems = editing ? problemsIn(sections, form) : {};
    const dirty = JSON.stringify(form) !== JSON.stringify(opened);
    /** Closing by Escape, the backdrop or Cancel asks first when something typed would be lost. */
    const close = () => {
        if (dirty && !window.confirm("Close without saving? What you typed will be lost.")) return;
        setEditing(null);
    };

    const save = async () => {
        if (!editing) return;
        setTriedSave(true);
        const firstProblem = sections.flatMap((x) => x.fields).find((f) => problems[f.key]);
        if (firstProblem) {
            setFormError(null);
            document.getElementById(`cf-${firstProblem.key}`)?.focus();
            return;
        }
        setSaving(true);
        setFormError(null);
        try {
            let body: Record<string, unknown>;
            if (editing.kind === "clients") {
                const { billRate, ...rest } = form;
                body = { ...rest, billRateCents: billRate?.trim() ? Math.round(Number(billRate) * 100) : null };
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
            setNotice(`${editing.id ? "Saved" : "Added"} “${(form.name ?? "").trim()}”.`);
            await load();
        } catch (err) {
            setFormError(err instanceof Error ? err.message : "Could not save.");
        } finally {
            setSaving(false);
        }
    };

    const field = (key: string) => form[key] ?? "";
    const setField = (key: string, value: string) => setForm((f) => ({ ...f, [key]: value }));
    const selectOptions: Record<string, Array<{ value: string; label: string; hint?: string }>> = {
        contractId: contracts.map((c) => ({ value: c.contractId, label: c.name, hint: c.contractId })),
        status: Object.entries(CLIENT_STATUS).map(([value, label]) => ({ value, label })),
        active: [{ value: "yes", label: "Active" }, { value: "no", label: "Inactive" }],
    };
    /** Coordinates copied from a map arrive as one "lat, lng" text: fill both boxes from it. */
    const pasteCoordinates = (e: ClipboardEvent<HTMLInputElement>) => {
        const pair = coordinatePair(e.clipboardData.getData("text"));
        if (!pair) return;
        e.preventDefault();
        setForm((f) => ({ ...f, ...pair }));
    };
    const kindLabel = editing?.kind === "contracts" ? "contract" : "client";

    const formDialog = (
        <Dialog
            open={!!editing}
            size="lg"
            busy={saving}
            onClose={close}
            title={`${editing?.id ? "Edit" : "New"} ${kindLabel}`}
            description={editing?.id
                ? editing.id
                : editing?.kind === "contracts"
                    ? "Who is billed for care. Only the name is needed now; the rest can be added later."
                    : "Who receives care, and where. Only the name and contract are needed now; the rest can be added later."}
            footer={(
                <>
                    <button type="button" className="crm-btn crm-btn-secondary" onClick={close} disabled={saving}>Cancel</button>
                    <button type="button" className="crm-btn crm-btn-primary" onClick={save} disabled={saving}>
                        {saving && <Loader2 className="h-4 w-4 animate-spin" />} {editing?.id ? "Save changes" : `Add ${kindLabel}`}
                    </button>
                </>
            )}
        >
            <form noValidate className="space-y-6" onSubmit={(e) => { e.preventDefault(); save(); }}>
                {sections.map((section, index) => (
                    <fieldset key={section.title ?? "main"} className={cn("min-w-0", index > 0 && "border-t border-[var(--crm-border)] pt-5")}>
                        {section.title && (
                            <legend className="float-left mb-4 w-full">
                                <span className="block text-[15px] font-semibold text-text-primary">{section.title}</span>
                                {section.description && <span className="mt-0.5 block text-sm text-text-muted">{section.description}</span>}
                            </legend>
                        )}
                        <div className="clear-both grid grid-cols-6 gap-x-4 gap-y-4">
                            {section.fields.map((f) => {
                                const id = `cf-${f.key}`;
                                const problem = (triedSave || touched[f.key]) ? problems[f.key] : undefined;
                                const describedBy = problem ? `${id}-problem` : f.hint ? `${id}-hint` : undefined;
                                const shared = {
                                    id,
                                    value: field(f.key),
                                    placeholder: f.placeholder,
                                    maxLength: f.maxLength,
                                    autoComplete: f.autoComplete,
                                    "aria-invalid": problem ? true : undefined,
                                    "aria-describedby": describedBy,
                                    "aria-required": f.required || undefined,
                                    onBlur: () => setTouched((t) => ({ ...t, [f.key]: true })),
                                };
                                return (
                                    <div key={f.key} className={cn("min-w-0", PHONE_SPAN[f.phoneSpan ?? 6], SPAN[f.span ?? 3])}>
                                        <label htmlFor={id} className="crm-label">
                                            {f.label}
                                            {f.required && <span className="ml-1.5 text-xs font-normal text-text-muted">Required</span>}
                                        </label>
                                        {f.kind === "select" ? (
                                            <Select id={id} value={field(f.key)} onChange={(v) => setField(f.key, v)} options={selectOptions[f.key] ?? []} placeholder={f.key === "contractId" ? "Choose a contract" : undefined} />
                                        ) : f.kind === "textarea" ? (
                                            // Grows with what is typed where the browser supports it; can be dragged taller anywhere.
                                            <textarea {...shared} rows={f.rows ?? 3} className="crm-input max-h-72 [field-sizing:content]" onChange={(e) => setField(f.key, e.target.value)} />
                                        ) : (
                                            <div className="relative">
                                                {f.prefix && <span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[15px] text-text-muted">{f.prefix}</span>}
                                                <input
                                                    {...shared}
                                                    type={f.kind === "tel" || f.kind === "email" ? f.kind : "text"}
                                                    inputMode={f.kind === "decimal" ? "decimal" : undefined}
                                                    className={cn("crm-input", f.kind === "decimal" && "tabular-nums", f.prefix && "pl-8", f.suffix && "pr-[5.25rem]")}
                                                    onChange={(e) => setField(f.key, e.target.value)}
                                                    onPaste={f.key === "lat" || f.key === "lng" ? pasteCoordinates : undefined}
                                                />
                                                {f.suffix && <span aria-hidden="true" className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm text-text-muted">{f.suffix}</span>}
                                            </div>
                                        )}
                                        {problem
                                            ? <p id={`${id}-problem`} className="crm-hint !text-[var(--crm-red)]">{problem}</p>
                                            : f.hint && <p id={`${id}-hint`} className="crm-hint">{f.hint}</p>}
                                    </div>
                                );
                            })}
                        </div>
                        {section.title === "Clock-in location" && (
                            <p className="crm-hint mt-3">Tip: copy the coordinates from a map and paste them into Latitude. Both boxes are filled.</p>
                        )}
                    </fieldset>
                ))}
                {formError && <p role="alert" className="rounded-xl bg-[var(--crm-red-soft)] px-3.5 py-2.5 text-sm text-[var(--crm-red)]">{formError}</p>}
                <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
            </form>
        </Dialog>
    );

    // One client's details take the place of the list; the address names which.
    if (detailId) {
        const client = clients.find((c) => c.clientId === detailId);
        return (
            <div className="space-y-5">
                {notice && <p role="status" className="rounded-xl bg-[var(--crm-green-soft)] px-4 py-2.5 text-sm text-[var(--crm-green)]">{notice}</p>}
                {loading && <div className="flex justify-center py-20"><Loader2 className="h-7 w-7 animate-spin text-[var(--crm-accent-text)]" /></div>}
                {error && <p role="alert" className="crm-card p-4 text-sm text-[var(--crm-red)]">{error}</p>}
                {!loading && !error && (client
                    ? (
                        <ClientDetails
                            key={client.clientId}
                            client={client}
                            contract={contracts.find((c) => c.contractId === client.contractId)}
                            onBack={() => setDetailId(null)}
                            onEdit={() => openClient(client)}
                            onOpen={onOpen}
                            linkable={linkable}
                        />
                    )
                    : (
                        <div className="crm-card flex flex-col items-center px-6 py-14 text-center">
                            <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[var(--crm-primary-soft)] text-brand-primary"><HeartHandshake className="h-5 w-5" /></div>
                            <h3 className="mt-4 text-base font-semibold tracking-tight text-text-primary">This client can&apos;t be found</h3>
                            <p className="mt-1 max-w-sm text-sm text-text-muted">There is no client with the ID {detailId}. The link may be old or mistyped.</p>
                            <button type="button" className="crm-btn crm-btn-secondary mt-5" onClick={() => setDetailId(null)}>See all clients</button>
                        </div>
                    ))}
                {formDialog}
            </div>
        );
    }

    return (
        <div className="space-y-5">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-3">
                    <div role="tablist" aria-label="Records" className="inline-flex rounded-xl bg-[var(--crm-gray-soft)] p-1">
                        {(["clients", "contracts"] as const).map((v) => (
                            <button
                                key={v}
                                role="tab"
                                type="button"
                                aria-selected={view === v}
                                onClick={() => setView(v)}
                                className={cn("crm-focus rounded-lg px-3.5 py-1.5 text-sm font-semibold capitalize transition-colors", view === v ? "bg-surface-card text-text-primary shadow-[var(--crm-shadow-sm)]" : "text-text-secondary hover:text-text-primary")}
                            >
                                {v} <span className="text-text-muted">{v === "clients" ? clients.length : contracts.length}</span>
                            </button>
                        ))}
                    </div>
                    <div className="relative w-full sm:w-72">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
                        <input
                            type="search"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            aria-label={`Search ${view}`}
                            placeholder={view === "clients" ? "Search clients…" : "Search contracts or clients…"}
                            className="crm-input min-h-10 py-1.5 pl-9"
                        />
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <PerfexImportButton type={view === "clients" ? "projects" : "customers"} onChanged={load} />
                    <button
                        type="button"
                        className="crm-btn crm-btn-primary"
                        disabled={view === "clients" && contracts.length === 0}
                        title={view === "clients" && contracts.length === 0 ? "Add a contract first" : undefined}
                        onClick={() => (view === "clients" ? openClient(null) : openContract(null))}
                    >
                        <Plus className="h-4 w-4" /> New {view === "clients" ? "client" : "contract"}
                    </button>
                </div>
            </div>

            <p className="text-sm text-text-muted">
                {view === "clients"
                    ? <>A <strong className="font-semibold text-text-secondary">client</strong> is one person receiving care: what Perfex calls a project. Each is billed under a contract.</>
                    : <>A <strong className="font-semibold text-text-secondary">contract</strong> is who is billed, such as a hospital, an agency or a family: what Perfex calls a customer. Its clients are listed beneath it.</>}
            </p>

            {notice && <p role="status" className="rounded-xl bg-[var(--crm-green-soft)] px-4 py-2.5 text-sm text-[var(--crm-green)]">{notice}</p>}
            {loading && <div className="flex justify-center py-20"><Loader2 className="h-7 w-7 animate-spin text-[var(--crm-accent-text)]" /></div>}
            {error && <p role="alert" className="crm-card p-4 text-sm text-[var(--crm-red)]">{error}</p>}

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
                    <>
                    <div className="crm-card overflow-hidden overflow-x-auto">
                        <table className="crm-rows w-full min-w-[1040px] text-left text-[15px]">
                            <thead className="border-b border-[var(--crm-border)] bg-[var(--crm-subtle)]">
                                <tr>
                                    {["Client", "Contract", "Status", "Location", "Phone", "Bill rate", "Clock-in GPS", ""].map((h) => (
                                        <th key={h} scope="col" aria-label={h || "Actions"} className="px-5 py-3">{h}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--crm-border)]">
                                {clientPages.rows.map((c) => (
                                    <tr key={c.clientId} className="transition-colors hover:bg-[var(--crm-hover)]">
                                        <td className="px-5 py-3.5">
                                            <p className="whitespace-nowrap font-semibold">
                                                {c.pinned && <Pin className="mr-1 inline h-3.5 w-3.5 text-brand-primary" aria-label="Pinned" />}
                                                <button type="button" title="Open details" onClick={() => showClient(c.clientId)} className="crm-focus rounded text-left text-[var(--crm-accent-text)] underline-offset-2 hover:underline">
                                                    {c.name}
                                                </button>
                                            </p>
                                            <p className="text-xs text-text-muted">
                                                {c.clientId}{c.perfexRef ? ` · Perfex #${c.perfexRef.id}` : ""}{c.schedule ? ` · ${c.schedule}` : ""}
                                            </p>
                                        </td>
                                        <td className="px-5 py-3.5 text-text-secondary">{contractName.get(c.contractId) || c.contractId}</td>
                                        <td className="px-5 py-3.5">
                                            <span className={cn("crm-pill", CLIENT_STATUS_PILL[c.status])}>{CLIENT_STATUS[c.status] || c.status}</span>
                                        </td>
                                        <td className="px-5 py-3.5 text-text-secondary">
                                            {[c.address, c.city, c.state].filter(Boolean).join(", ") || <span className="text-text-muted">—</span>}
                                        </td>
                                        <td className="whitespace-nowrap px-5 py-3.5 text-text-secondary">{c.phone || <span className="text-text-muted">—</span>}</td>
                                        <td className="whitespace-nowrap px-5 py-3.5 tabular-nums text-text-secondary">
                                            {c.billRateCents ? `$${(c.billRateCents / 100).toFixed(2)}/hr` : <span className="text-text-muted">—</span>}
                                        </td>
                                        <td className="px-5 py-3.5">
                                            {typeof c.lat === "number" && typeof c.lng === "number"
                                                ? <span className="crm-pill crm-pill--green"><MapPin className="h-3 w-3" aria-hidden="true" /> Within {c.geofenceRadiusM || DEFAULT_RADIUS_M} m</span>
                                                : <span className="crm-pill crm-pill--amber">Not set</span>}
                                        </td>
                                        <td className="whitespace-nowrap px-5 py-3.5 text-right">
                                            <button type="button" className="crm-btn crm-btn-ghost" onClick={() => openClient(c)} aria-label={`Edit ${c.name}`}>
                                                <Pencil className="h-3.5 w-3.5" /> Edit
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <Pagination paged={clientPages} noun="clients" />
                    </>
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
                    <>
                    <ul className="space-y-4">
                        {contractPages.rows.map((c) => {
                            const all = clientsByContract.get(c.contractId) ?? [];
                            // While searching, a contract found through its clients shows the ones that matched.
                            const under = q && all.some(matchesClient) ? all.filter(matchesClient) : all;
                            const open = isOpen(c.contractId);
                            const listId = `contract-clients-${c.contractId}`;
                            return (
                                <li key={c.contractId} id={`contract-${c.contractId}`} className={cn("crm-card overflow-hidden", c.contractId === focusContract && "ring-2 ring-[var(--crm-accent-text)]")}>
                                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:px-5">
                                        <button
                                            type="button"
                                            aria-expanded={open}
                                            aria-controls={listId}
                                            onClick={() => setExpanded((e) => ({ ...e, [c.contractId]: !open }))}
                                            className="crm-focus -ml-1 flex w-full min-w-0 items-center gap-3 rounded-lg p-1 text-left sm:w-auto sm:flex-1"
                                        >
                                            <ChevronRight className={cn("h-4 w-4 shrink-0 text-text-muted transition-transform", open && "rotate-90")} aria-hidden="true" />
                                            <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--crm-primary-soft)] text-[var(--crm-accent-text)]"><Building2 className="h-4 w-4" /></span>
                                            <span className="min-w-0">
                                                <span className="block truncate text-[15px] font-semibold text-text-primary">{c.name}</span>
                                                <span className="block truncate text-xs text-text-muted">
                                                    {c.contractId}{c.perfexRef ? ` · Perfex customer #${c.perfexRef.id}` : ""}{[c.city, c.state].filter(Boolean).length ? ` · ${[c.city, c.state].filter(Boolean).join(", ")}` : ""}{c.phone ? ` · ${c.phone}` : ""}
                                                </span>
                                            </span>
                                        </button>
                                        <span className="crm-pill ml-auto sm:ml-0">{all.length} client{all.length === 1 ? "" : "s"}</span>
                                        <span className={cn("crm-pill", c.active && "crm-pill--green")}>{c.active ? "Active" : "Inactive"}</span>
                                        <button type="button" className="crm-btn crm-btn-ghost" onClick={() => openContract(c)} aria-label={`Edit ${c.name}`}>
                                            <Pencil className="h-3.5 w-3.5" /> Edit
                                        </button>
                                    </div>

                                    {open && (
                                        <div id={listId} className="border-t border-[var(--crm-border)] bg-[var(--crm-subtle)]">
                                            {under.length === 0 ? (
                                                <p className="px-5 py-4 text-sm text-text-muted sm:pl-[4.75rem]">No clients under this contract yet.</p>
                                            ) : (
                                                <PagedList items={under} noun="clients" resetKey={q} className="border-t border-[var(--crm-border)] px-5 py-3 sm:pl-[4.75rem]">
                                                    {(rows) => (
                                                <ul className="divide-y divide-[var(--crm-border)]">
                                                    {rows.map((client) => (
                                                        <li key={client.clientId} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-5 py-3 sm:pl-[4.75rem]">
                                                            <div className="min-w-0 flex-1">
                                                                <p className="truncate text-[15px] font-medium">
                                                                    <button type="button" title="Open details" onClick={() => showClient(client.clientId)} className="crm-focus rounded text-left text-[var(--crm-accent-text)] underline-offset-2 hover:underline">
                                                                        {client.name}
                                                                    </button>
                                                                </p>
                                                                <p className="truncate text-xs text-text-muted">
                                                                    {client.clientId}{client.perfexRef ? ` · Perfex project #${client.perfexRef.id}` : ""}
                                                                    {[client.address, client.city].filter(Boolean).length ? ` · ${[client.address, client.city].filter(Boolean).join(", ")}` : ""}
                                                                </p>
                                                            </div>
                                                            <span className={cn("crm-pill", CLIENT_STATUS_PILL[client.status])}>{CLIENT_STATUS[client.status] || client.status}</span>
                                                            <button type="button" className="crm-btn crm-btn-ghost" onClick={() => openClient(client)} aria-label={`Edit ${client.name}`}>
                                                                <Pencil className="h-3.5 w-3.5" /> Edit
                                                            </button>
                                                        </li>
                                                    ))}
                                                </ul>
                                                    )}
                                                </PagedList>
                                            )}
                                            <div className="border-t border-[var(--crm-border)] px-5 py-2.5 sm:pl-[4.25rem]">
                                                <button type="button" className="crm-btn crm-btn-ghost" onClick={() => openClient(null, c.contractId)}>
                                                    <Plus className="h-4 w-4" /> Add a client<span className="sr-only sm:not-sr-only">&nbsp;under {c.name}</span>
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                    <Pagination paged={contractPages} noun="contracts" />
                    </>
                )
            )}

            {formDialog}
        </div>
    );
}

function Empty({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
    return (
        <div className="crm-card flex flex-col items-center px-6 py-14 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[var(--crm-primary-soft)] text-brand-primary">{icon}</div>
            <h3 className="mt-4 text-base font-semibold tracking-tight text-text-primary">{title}</h3>
            <p className="mt-1 max-w-sm text-sm text-text-muted">{text}</p>
        </div>
    );
}
