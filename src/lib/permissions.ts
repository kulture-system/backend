/**
 * Roles and permissions: what exists to be allowed, and the check. Pure.
 *
 * A role is a named set of permissions: for each area of the app, the actions
 * its people may take. Nothing in the app is deleted, so there is no delete
 * action. Two roles are built in and always have full access: `admin` and
 * `superadmin`. Every other role is made in Team & roles and has exactly what
 * was ticked.
 */

export const RESOURCES = [
    {
        key: 'schedule', label: 'Schedule', hint: 'Shifts and recurring shifts',
        actions: [{ key: 'view', label: 'View' }, { key: 'create', label: 'Create' }, { key: 'edit', label: 'Edit, cancel, verify' }],
    },
    {
        key: 'timesheets', label: 'Timesheets', hint: 'Time caregivers recorded',
        actions: [{ key: 'view', label: 'View' }, { key: 'edit', label: 'Correct times' }, { key: 'approve', label: 'Approve' }],
    },
    {
        key: 'invoices', label: 'Invoices', hint: 'Billing contracts for approved time',
        actions: [{ key: 'view', label: 'View' }, { key: 'create', label: 'Create' }, { key: 'edit', label: 'Edit, send, record payments' }, { key: 'void', label: 'Void' }],
    },
    {
        key: 'payroll', label: 'Payroll', hint: 'Pay periods and exports',
        actions: [{ key: 'view', label: 'View and export' }, { key: 'finalize', label: 'Finalize' }, { key: 'void', label: 'Void' }],
    },
    {
        key: 'tasks', label: 'Tasks', hint: 'Reusable goals, notes and rates',
        actions: [{ key: 'view', label: 'View' }, { key: 'create', label: 'Create' }, { key: 'edit', label: 'Edit' }],
    },
    {
        key: 'clients', label: 'Clients', hint: 'Clients and their contracts',
        actions: [{ key: 'view', label: 'View' }, { key: 'create', label: 'Create' }, { key: 'edit', label: 'Edit' }],
    },
    {
        key: 'perfex', label: 'Perfex import', hint: 'Bring records over from Perfex',
        actions: [{ key: 'import', label: 'Import and reconcile' }],
    },
    {
        key: 'team', label: 'Team & roles', hint: 'Who can sign in, and what each role may do',
        actions: [{ key: 'view', label: 'View' }, { key: 'edit', label: 'Edit roles, assign people' }],
    },
] as const;

export type ResourceKey = (typeof RESOURCES)[number]['key'];
/** resource → the actions allowed on it. */
export type Permissions = Partial<Record<ResourceKey, string[]>>;
export type Need = [ResourceKey, string];

/** Roles that always have full access and cannot be edited. */
export const BUILT_IN_ROLES = [
    { key: 'admin', name: 'Administrator', description: 'Full access to everything in the dashboard.' },
    { key: 'superadmin', name: 'Super administrator', description: 'Full access, and may change who owns the data during the move off Perfex.' },
] as const;

export const isBuiltInRole = (key: unknown): boolean => BUILT_IN_ROLES.some((r) => r.key === key);

export const FULL_ACCESS: Permissions = Object.fromEntries(RESOURCES.map((r) => [r.key, r.actions.map((a) => a.key)]));

export function can(permissions: Permissions | null | undefined, resource: ResourceKey, action: string): boolean {
    return !!permissions?.[resource]?.includes(action);
}

/** True when any one of the needs is met. */
export function canAny(permissions: Permissions | null | undefined, needs: Need[]): boolean {
    return needs.some(([resource, action]) => can(permissions, resource, action));
}

/**
 * Keep only real resources and actions from whatever was sent. Anything past
 * viewing needs viewing, so `view` is added where the resource has it.
 */
export function cleanPermissions(input: unknown): Permissions {
    const out: Permissions = {};
    if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
    for (const resource of RESOURCES) {
        const sent = (input as Record<string, unknown>)[resource.key];
        if (!Array.isArray(sent)) continue;
        const known = resource.actions.map((a) => a.key as string);
        const picked = known.filter((a) => sent.includes(a));
        if (picked.length === 0) continue;
        if (known.includes('view') && !picked.includes('view')) picked.unshift('view');
        out[resource.key] = picked;
    }
    return out;
}

/** "Billing Clerk" → "billing-clerk"; '' when nothing usable is left. */
export function roleKeyFrom(name: unknown): string {
    return String(name ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

/** A sentence for a refusal: "Your role (Scheduler) does not allow: Invoices — Void." */
export function refusal(roleName: string, resource: ResourceKey, action: string): string {
    const r = RESOURCES.find((x) => x.key === resource);
    const a = r?.actions.find((x) => x.key === action);
    return `Your role (${roleName}) does not allow: ${r?.label ?? resource} — ${a?.label ?? action}.`;
}
