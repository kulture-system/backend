/**
 * The one implementation of the Perfex → MongoDB sync, shared by
 * `/api/sync/all`, `/api/sync/scoped` and `/api/staff/sync`.
 *
 * Per resource:
 *   1. Skip entirely when the app owns that data (see `dataOwner.ts`) — no
 *      upsert and, critically, no orphan delete of app-created rows.
 *   2. Fetch every row (`collectAllPages` copes with the API ignoring paging).
 *   3. Write only new/changed records (`syncDiff`).
 *   4. Prune local rows Perfex no longer has — only after a complete fetch,
 *      and for staff only after archiving their compliance data.
 */
import Staff from '@/models/Staff';
import Customer from '@/models/perfex/Customer';
import Project from '@/models/perfex/Project';
import Task from '@/models/perfex/Task';
import Timesheet from '@/models/perfex/Timesheet';
import { archiveTerminatedStaff } from '@/lib/documentHelpers';
import { buildChangedBulkOps } from '@/lib/syncDiff';
import { collectAllPages, rowsFromBody, PERFEX_PAGE_SIZE } from '@/lib/perfexPaging';
import { getDataOwner, isAppOwned, type DataOwnerMap } from '@/lib/dataOwner';

export interface ResourceConfig {
    model: any;
    /** Perfex endpoint name, also the key used in ownership lookups. */
    endpoint: string;
    idKey: string;
    /** Skip overwriting customfields when Perfex returns none (keeps local enrichment). */
    preserveCustomfields?: boolean;
    /** Sensitive fields to drop from the Perfex payload before storing. */
    omitFields?: string[];
}

/** Keyed by Perfex endpoint name. Order matters: staff and clients before shifts. */
export const PERFEX_RESOURCES: Record<string, ResourceConfig> = {
    // Drop Perfex's `password` (a credential hash) — the app never uses it.
    staffs: { model: Staff, endpoint: 'staffs', idKey: 'staffid', omitFields: ['password'] },
    customers: { model: Customer, endpoint: 'customers', idKey: 'userid' },
    projects: { model: Project, endpoint: 'projects', idKey: 'id', preserveCustomfields: true },
    tasks: { model: Task, endpoint: 'tasks', idKey: 'id' },
    timesheets: { model: Timesheet, endpoint: 'timesheets', idKey: 'id' },
};

export interface SyncResourceResult {
    synced: boolean;
    /** Set when the app owns this data and the sync left it alone. */
    skipped?: 'app-owned';
    message?: string;
    error?: string;
    totalActive?: number;
    matched?: number;
    upserted?: number;
    modified?: number;
    written?: number;
    unchanged?: number;
    deleted?: number;
    partialFetch?: boolean;
}

export function getPerfexCredentials(): { endpoint: string; token: string } | null {
    const endpoint = process.env.PERFEX_ENDPOINT;
    const token = process.env.PERFEX_ADMIN_TOKEN;
    if (!endpoint || !token) return null;
    return { endpoint: endpoint.replace(/\/$/, ''), token };
}

async function syncOne(
    config: ResourceConfig,
    creds: { endpoint: string; token: string },
    tag: string,
): Promise<SyncResourceResult> {
    const collected = await collectAllPages(async (start, length) => {
        const url = `${creds.endpoint}/${config.endpoint}?start=${start}&length=${length}`;
        console.log(`[${tag}] Fetching ${config.endpoint} (start=${start}, length=${length})`);
        const res = await fetch(url, {
            headers: { authtoken: creds.token, Accept: 'application/json' },
        });
        if (!res.ok) {
            return { ok: false, status: res.status, statusText: res.statusText, rows: [] };
        }
        return { ok: true, rows: rowsFromBody(await res.json()) };
    }, config.idKey, PERFEX_PAGE_SIZE);

    if (collected.fetchError) {
        console.error(`[${tag}] ${config.endpoint} fetch failed: ${collected.errorMessage}`);
    }

    const activeIds: any[] = [];
    const items: Array<{ idValue: any; payload: Record<string, any> }> = [];
    for (const row of collected.rows) {
        const idValue = row[config.idKey];
        if (idValue === undefined || idValue === null || idValue === '') continue;
        activeIds.push(idValue);
        const payload: Record<string, any> = { ...row };
        const customfields = row.customfields;
        if (config.preserveCustomfields && (!Array.isArray(customfields) || customfields.length === 0)) {
            delete payload.customfields;
        }
        for (const f of config.omitFields || []) delete payload[f];
        items.push({ idValue, payload });
    }

    if (items.length === 0) {
        return {
            synced: false,
            message: collected.fetchError ? `Fetch failed: ${collected.errorMessage}` : 'No data from Perfex',
            partialFetch: collected.fetchError,
        };
    }

    // Write only what changed, so an unchanged sync does zero writes.
    const existingDocs = await config.model.find({ [config.idKey]: { $in: activeIds } }).lean();
    const existingMap = new Map<string, any>(
        (existingDocs as any[]).map((d) => [String(d[config.idKey]), d]),
    );
    const { ops, unchanged, changedByField } = buildChangedBulkOps(items, existingMap, config.idKey);
    const writeResult = ops.length
        ? await config.model.bulkWrite(ops)
        : { matchedCount: 0, upsertedCount: 0, modifiedCount: 0 };

    console.log(
        `[${tag}] ${config.endpoint}: ${unchanged}/${items.length} unchanged, ${ops.length} written.`,
        Object.keys(changedByField).length ? `changed-by-field: ${JSON.stringify(changedByField)}` : '',
    );

    // Orphan pruning — ONLY after a complete fetch. A partial ID list would
    // delete records that still exist in Perfex.
    let deleted = 0;
    if (!collected.fetchError && activeIds.length > 0) {
        if (config.idKey === 'staffid') {
            // Archive compliance data (retention clock) BEFORE removing the Staff row.
            const removed = await config.model.find({ staffid: { $nin: activeIds } }).select('staffid').lean();
            await archiveTerminatedStaff(removed.map((s: any) => String(s.staffid)));
        }
        const del = await config.model.deleteMany({ [config.idKey]: { $nin: activeIds } });
        deleted = del.deletedCount;
        if (deleted > 0) console.log(`[${tag}] Pruned ${deleted} orphaned ${config.endpoint} from local DB.`);
    } else if (collected.fetchError) {
        console.warn(`[${tag}] Skipping orphan pruning for ${config.endpoint} — fetch was incomplete.`);
    }

    return {
        synced: true,
        totalActive: activeIds.length,
        matched: writeResult.matchedCount,
        upserted: writeResult.upsertedCount,
        modified: writeResult.modifiedCount,
        written: ops.length,
        unchanged,
        deleted,
        partialFetch: collected.fetchError,
    };
}

/**
 * Sync the named Perfex endpoints in order. Caller must have connected to the
 * DB. Unknown names get `{ error }`; app-owned ones get `{ skipped }`.
 */
export async function syncPerfexResources(
    endpoints: string[],
    tag: string,
    ownerOverride?: DataOwnerMap,
): Promise<Record<string, SyncResourceResult>> {
    const results: Record<string, SyncResourceResult> = {};
    const creds = getPerfexCredentials();
    const owner = ownerOverride ?? (await getDataOwner());

    for (const name of endpoints) {
        const config = PERFEX_RESOURCES[name];
        if (!config) {
            results[name] = { synced: false, error: 'Unknown resource type.' };
            continue;
        }
        if (isAppOwned(owner, config.endpoint)) {
            console.log(`[${tag}] ${config.endpoint}: owned by the app — sync skipped.`);
            results[name] = { synced: false, skipped: 'app-owned', message: 'Owned by the app; not synced from Perfex.' };
            continue;
        }
        if (!creds) {
            results[name] = { synced: false, error: 'Missing PERFEX_ENDPOINT or PERFEX_ADMIN_TOKEN.' };
            continue;
        }
        try {
            results[name] = await syncOne(config, creds, tag);
        } catch (err: any) {
            console.error(`[${tag}] Fatal error syncing ${name}:`, err?.message || err);
            results[name] = { synced: false, error: err?.message || String(err) };
        }
    }
    return results;
}
