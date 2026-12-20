"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Lock, Pencil, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog } from "@/components/crm/Dialog";
import { Pagination, usePaged } from "@/components/crm/Pagination";
import { Select } from "@/components/crm/Select";
import { RESOURCES, can, type Permissions, type ResourceKey } from "@/lib/permissions";

/**
 * Team & roles: the people who can sign in to the dashboard and the role each
 * holds, and the roles themselves — for each area of the app, what a role may
 * do. The server checks every request against the role; this screen only
 * edits it.
 */

interface Role { key: string; name: string; description: string; builtIn: boolean; permissions: Permissions; users: number }
interface User { id: string; name: string; email: string; role: string }
interface Me { email: string; roleKey: string; permissions: Permissions }
interface Draft { key: string | null; name: string; description: string; permissions: Permissions }

async function api<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { cache: "no-store", ...init, headers: init?.body ? { "Content-Type": "application/json" } : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Something went wrong.");
    return data as T;
}

/** "View, Create" for a resource, or "—". */
function summary(permissions: Permissions, resource: (typeof RESOURCES)[number]) {
    const labels = resource.actions.filter((a) => can(permissions, resource.key, a.key)).map((a) => a.label);
    return labels.length === resource.actions.length ? "Everything" : labels.join(", ");
}

export function TeamTab() {
    const [roles, setRoles] = useState<Role[]>([]);
    const [users, setUsers] = useState<User[]>([]);
    const [me, setMe] = useState<Me | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const [draft, setDraft] = useState<Draft | null>(null);
    const [draftError, setDraftError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setError(null);
        try {
            const [r, u, m] = await Promise.all([
                api<{ roles: Role[] }>("/api/admin/roles"),
                api<{ users: User[] }>("/api/admin/team"),
                api<Me>("/api/admin/me"),
            ]);
            setRoles(r.roles);
            setUsers(u.users);
            setMe(m);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Could not load the team.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const canEdit = can(me?.permissions, "team", "edit");
    const roleOptions = useMemo(() => roles.map((r) => ({ value: r.key, label: r.name })), [roles]);
    const roleName = (key: string) => roles.find((r) => r.key === key)?.name ?? key;

    const assign = async (user: User, role: string) => {
        if (role === user.role) return;
        setBusy(true);
        setNotice(null);
        try {
            await api(`/api/admin/team/${user.id}`, { method: "PATCH", body: JSON.stringify({ role }) });
            setNotice({ tone: "ok", text: `${user.name || user.email} is now ${roleName(role)}.` });
            await load();
        } catch (err) {
            setNotice({ tone: "warn", text: err instanceof Error ? err.message : "Could not change the role." });
        } finally {
            setBusy(false);
        }
    };

    const toggle = (resource: ResourceKey, action: string, on: boolean) => setDraft((d) => {
        if (!d) return d;
        const all = RESOURCES.find((r) => r.key === resource)!.actions.map((a) => a.key as string);
        let next = (d.permissions[resource] ?? []).filter((a) => a !== action);
        if (on) next.push(action);
        // Anything past viewing needs viewing; without viewing nothing else is left.
        if (all.includes("view")) {
            if (on && action !== "view" && !next.includes("view")) next.push("view");
            if (!on && action === "view") next = [];
        }
        return { ...d, permissions: { ...d.permissions, [resource]: all.filter((a) => next.includes(a)) } };
    });

    const saveRole = async () => {
        if (!draft) return;
        setBusy(true);
        setDraftError(null);
        try {
            const body = JSON.stringify({ name: draft.name, description: draft.description, permissions: draft.permissions });
            await api(draft.key ? `/api/admin/roles/${draft.key}` : "/api/admin/roles", { method: draft.key ? "PATCH" : "POST", body });
            setNotice({ tone: "ok", text: draft.key ? `${draft.name} updated. The change applies to its people right away.` : `${draft.name} created. Assign it to people in the list above.` });
            setDraft(null);
            await load();
        } catch (err) {
            setDraftError(err instanceof Error ? err.message : "Could not save the role.");
        } finally {
            setBusy(false);
        }
    };

    const userPages = usePaged(users);
    if (loading) return <div className="crm-card flex justify-center py-20"><Loader2 className="h-7 w-7 animate-spin text-[var(--crm-accent-text)]" /></div>;
    if (error) return <p role="alert" className="crm-card p-5 text-sm text-[var(--crm-red)]">{error}</p>;

    return (
        <div className="space-y-5">
            {notice && (
                <p role="status" className={cn("rounded-xl px-4 py-2.5 text-sm", notice.tone === "ok" ? "bg-[var(--crm-green-soft)] text-[var(--crm-green)]" : "bg-[var(--crm-amber-soft)] text-[var(--crm-amber)]")}>
                    {notice.text}
                </p>
            )}

            <section className="crm-card overflow-hidden" aria-labelledby="team-people">
                <div className="p-4 md:p-5">
                    <h2 id="team-people" className="text-base font-semibold text-text-primary">People</h2>
                    <p className="mt-1 text-sm text-text-muted">Everyone who can sign in to the dashboard. A role change applies on their next click; they do not need to sign in again.</p>
                </div>
                <div className="overflow-x-auto border-t border-[var(--crm-border)]">
                    <table className="crm-rows w-full min-w-[640px] text-left text-[15px]">
                        <thead className="border-b border-[var(--crm-border)]">
                            <tr>
                                <th scope="col" className="px-5 py-3">Name</th>
                                <th scope="col" className="px-4 py-3">Email</th>
                                <th scope="col" className="w-64 px-4 py-3">Role</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--crm-border)]">
                            {userPages.rows.map((u) => {
                                const self = u.email === me?.email;
                                return (
                                    <tr key={u.id}>
                                        <th scope="row" className="px-5 py-3.5 font-semibold text-text-primary">{u.name || "—"}{self && <span className="crm-pill crm-pill--blue ml-2">You</span>}</th>
                                        <td className="px-4 py-3.5 text-text-secondary">{u.email}</td>
                                        <td className="px-4 py-3">
                                            {canEdit && !self
                                                ? <Select ariaLabel={`Role for ${u.name || u.email}`} className="min-h-10 w-full py-1.5" value={u.role} onChange={(role) => assign(u, role)} options={roleOptions} disabled={busy} />
                                                : <span className="text-text-secondary" title={self ? "You cannot change your own role" : undefined}>{roleName(u.role)}</span>}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                <Pagination paged={userPages} noun="people" className="border-t border-[var(--crm-border)] px-4 py-3 md:px-5" />
            </section>

            <section className="crm-card overflow-hidden" aria-labelledby="team-roles">
                <div className="flex flex-wrap items-start justify-between gap-3 p-4 md:p-5">
                    <div>
                        <h2 id="team-roles" className="text-base font-semibold text-text-primary">Roles</h2>
                        <p className="mt-1 max-w-2xl text-sm text-text-muted">What each role may do. Staff, Compliance, Recruitment, the Perfex pages and Settings do not have their own permissions yet: only administrators see them.</p>
                    </div>
                    {canEdit && (
                        <button type="button" className="crm-btn crm-btn-primary" onClick={() => { setDraftError(null); setDraft({ key: null, name: "", description: "", permissions: {} }); }}>
                            <Plus className="h-4 w-4" /> New role
                        </button>
                    )}
                </div>
                <ul className="divide-y divide-[var(--crm-border)] border-t border-[var(--crm-border)]">
                    {roles.map((r) => {
                        const granted = RESOURCES.filter((res) => (r.permissions[res.key] ?? []).length > 0);
                        return (
                            <li key={r.key} className="flex flex-wrap items-start justify-between gap-4 p-4 md:p-5">
                                <div className="min-w-0 flex-1">
                                    <p className="flex flex-wrap items-center gap-2 font-semibold text-text-primary">
                                        {r.name}
                                        {r.builtIn && <span className="crm-pill"><Lock className="h-3 w-3" aria-hidden="true" /> Built in</span>}
                                        <span className="text-sm font-normal text-text-muted">{r.users} {r.users === 1 ? "person" : "people"}</span>
                                    </p>
                                    {r.description && <p className="mt-1 text-sm text-text-secondary">{r.description}</p>}
                                    {!r.builtIn && (
                                        <p className="mt-2 text-sm text-text-muted">
                                            {granted.length === 0 ? "No permissions yet." : granted.map((res) => `${res.label}: ${summary(r.permissions, res)}`).join(" · ")}
                                        </p>
                                    )}
                                </div>
                                {canEdit && !r.builtIn && (
                                    <button type="button" className="crm-btn crm-btn-secondary" aria-label={`Edit ${r.name}`}
                                        onClick={() => { setDraftError(null); setDraft({ key: r.key, name: r.name, description: r.description, permissions: r.permissions }); }}>
                                        <Pencil className="h-3.5 w-3.5" /> Edit
                                    </button>
                                )}
                            </li>
                        );
                    })}
                </ul>
            </section>

            <Dialog
                open={!!draft}
                busy={busy}
                size="lg"
                onClose={() => setDraft(null)}
                title={draft?.key ? `Edit ${roles.find((r) => r.key === draft.key)?.name ?? "role"}` : "New role"}
                description="Tick what people with this role may do. Nothing in the app can be deleted, so there is no delete permission."
                footer={(
                    <>
                        <button type="button" className="crm-btn crm-btn-secondary" onClick={() => setDraft(null)} disabled={busy}>Cancel</button>
                        <button type="button" className="crm-btn crm-btn-primary" onClick={saveRole} disabled={busy || !draft?.name.trim()}>
                            {busy && <Loader2 className="h-4 w-4 animate-spin" />} {draft?.key ? "Save role" : "Create role"}
                        </button>
                    </>
                )}
            >
                {draft && (
                    <div className="space-y-5">
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div>
                                <label htmlFor="role-name" className="crm-label">Name</label>
                                <input id="role-name" className="crm-input" placeholder="e.g. Scheduler" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                            </div>
                            <div>
                                <label htmlFor="role-description" className="crm-label">Description <span className="font-normal text-text-muted">(optional)</span></label>
                                <input id="role-description" className="crm-input" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
                            </div>
                        </div>
                        <div className="divide-y divide-[var(--crm-border)] rounded-xl border border-[var(--crm-border-strong)]">
                            {RESOURCES.map((res) => (
                                <fieldset key={res.key} className="grid grid-cols-1 gap-x-4 gap-y-2 p-4 sm:grid-cols-[11rem_1fr]">
                                    <legend className="sr-only">{res.label}</legend>
                                    <div aria-hidden="true">
                                        <p className="text-sm font-semibold text-text-primary">{res.label}</p>
                                        <p className="text-xs text-text-muted">{res.hint}</p>
                                    </div>
                                    <div className="flex flex-wrap gap-x-5 gap-y-2">
                                        {res.actions.map((a) => (
                                            <label key={a.key} className="flex items-center gap-2 text-sm text-text-secondary">
                                                <input type="checkbox" className="h-4 w-4 accent-[var(--crm-primary-hover)]"
                                                    checked={can(draft.permissions, res.key, a.key)} onChange={(e) => toggle(res.key, a.key, e.target.checked)} />
                                                {a.label}
                                            </label>
                                        ))}
                                    </div>
                                </fieldset>
                            ))}
                        </div>
                        {draftError && <p role="alert" className="rounded-xl bg-[var(--crm-red-soft)] px-3.5 py-2.5 text-sm text-[var(--crm-red)]">{draftError}</p>}
                    </div>
                )}
            </Dialog>
        </div>
    );
}
