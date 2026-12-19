/**
 * Who owns each group of operational data: Perfex (synced in, read-only here)
 * or this app (edited here, never touched by the sync).
 *
 * Stored as JSON in the `Settings` collection under `data_owner`. Anything
 * missing or unreadable falls back to `perfex`, so a bad value can never make
 * the app start ignoring the CRM by accident.
 *
 * Groups move together because their records reference each other:
 *   shifts  → tasks + timesheets
 *   clients → projects + customers
 *   staff   → staffs
 */
import Settings from '@/models/Settings';
import { DATA_OWNER_KEY, parseDataOwner, type DataOwnerMap } from '@/lib/dataOwnerRules';

export * from '@/lib/dataOwnerRules';

/** Read the current ownership map. Caller must have connected to the DB. */
export async function getDataOwner(): Promise<DataOwnerMap> {
    const doc = await Settings.findOne({ key: DATA_OWNER_KEY }).lean<{ value?: string }>();
    return parseDataOwner(doc?.value);
}
