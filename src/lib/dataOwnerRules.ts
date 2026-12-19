/**
 * Pure rules for data ownership — no database or framework imports, so they
 * can be unit tested directly. See `dataOwner.ts` for the full explanation and
 * the database-backed reader.
 */
export type DataOwner = 'perfex' | 'app';
export type DataGroup = 'shifts' | 'clients' | 'staff';
export type DataOwnerMap = Record<DataGroup, DataOwner>;

export const DATA_OWNER_KEY = 'data_owner';
export const DATA_GROUPS: DataGroup[] = ['shifts', 'clients', 'staff'];

export const DEFAULT_DATA_OWNER: DataOwnerMap = {
    shifts: 'perfex',
    clients: 'perfex',
    staff: 'perfex',
};

/** Perfex endpoint name → the ownership group it belongs to. */
export const RESOURCE_GROUP: Record<string, DataGroup> = {
    tasks: 'shifts',
    timesheets: 'shifts',
    projects: 'clients',
    customers: 'clients',
    staffs: 'staff',
};

/** Parse a stored value into a complete, valid map (unknown → `perfex`). */
export function parseDataOwner(raw: unknown): DataOwnerMap {
    let obj: unknown = raw;
    if (typeof raw === 'string') {
        try {
            obj = JSON.parse(raw);
        } catch {
            obj = null;
        }
    }
    const out: DataOwnerMap = { ...DEFAULT_DATA_OWNER };
    if (obj && typeof obj === 'object') {
        const rec = obj as Record<string, unknown>;
        for (const g of DATA_GROUPS) {
            const v = rec[g];
            if (v === 'app' || v === 'perfex') out[g] = v;
        }
    }
    return out;
}

/**
 * Strict check for writes: every group present and each value valid.
 * Returns the normalised map, or null when the input is not acceptable.
 */
export function validateDataOwner(raw: unknown): DataOwnerMap | null {
    let obj: unknown = raw;
    if (typeof raw === 'string') {
        try {
            obj = JSON.parse(raw);
        } catch {
            return null;
        }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const rec = obj as Record<string, unknown>;
    const out = {} as DataOwnerMap;
    for (const g of DATA_GROUPS) {
        const v = rec[g];
        if (v !== 'app' && v !== 'perfex') return null;
        out[g] = v;
    }
    for (const k of Object.keys(rec)) {
        if (!DATA_GROUPS.includes(k as DataGroup)) return null;
    }
    return out;
}

/** True when the app (not Perfex) owns the group a Perfex endpoint belongs to. */
export function isAppOwned(owner: DataOwnerMap, endpoint: string): boolean {
    const group = RESOURCE_GROUP[endpoint];
    return !!group && owner[group] === 'app';
}
