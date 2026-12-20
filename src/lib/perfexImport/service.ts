/**
 * On-demand import from Perfex: list what Perfex has, show how it compares to
 * the app's records, and apply only what a person chose.
 *
 * Unlike the scheduled sync this never deletes and never overwrites silently:
 *   - a record that is not in the app is added only when picked;
 *   - a record that is in the app is changed field by field, and any field
 *     where the two sides disagree without a clear winner must be answered
 *     explicitly (see `reconcile.ts`).
 *
 * Every imported/reconciled record carries `perfexRef`:
 *   { id, snapshot, importedAt, refreshedAt, by }
 * `snapshot` is the Perfex payload as of the last import/refresh; it is what
 * lets the next comparison tell "Perfex changed" from "the app changed".
 */
import Staff from '@/models/Staff';
import Contract from '@/models/Contract';
import Client from '@/models/Client';
import CareTask from '@/models/CareTask';
import { propagateTask } from '@/lib/taskService';
import { taskStatusFromPerfex } from '@/lib/scheduling/taskRules';
import { nextEntityId, type EntityKind } from '@/lib/entityIds';
import { collectAllPages, rowsFromBody, PERFEX_PAGE_SIZE } from '@/lib/perfexPaging';
import { getPerfexCredentials } from '@/lib/perfexSync';
import {
    diffRecord, resolveChoices, summarize, normalizeKey,
    type FieldDiff, type DiffSummary, type Row,
} from '@/lib/perfexImport/reconcile';

/**
 * What can be imported, named by the Perfex list it comes from:
 *   customers → the app's Contract
 *   projects  → the app's Client
 *   tasks     → the app's Task (CareTask): instructions, checklist, status and rate.
 *               Who works it and when is a Shift, scheduled in the app.
 *   staffs    → the app's Staff (the one record both systems already share)
 * The relationships carry over: a project's customer becomes the Client's
 * Contract; a task's project (or customer) becomes the Task's Client (or
 * Contract). Only the fields the app uses are taken; the rest of the Perfex
 * record is ignored. The Perfex mirror collections are not touched.
 */
export type ImportType = 'customers' | 'projects' | 'tasks' | 'staffs';
export const IMPORT_TYPES: ImportType[] = ['customers', 'projects', 'tasks', 'staffs'];

interface TypeConfig {
    model: any;
    /** Perfex list endpoint and its ID field. */
    endpoint: string;
    perfexIdKey: string;
    /** The app record's own ID field. */
    appIdKey: string;
    /** Set when the app issues its own IDs for this record. */
    kind?: EntityKind;
    /** Perfex row → the fields stored on the app record. */
    toApp: (row: Row) => Row;
    /** Stored on first import, but never compared or refreshed (noise). */
    volatile: string[];
    /** For the Perfex list. */
    title: (row: Row) => string;
    subtitle: (row: Row) => string;
    matchKey: (row: Row) => string;
    /** For app records offered as possible duplicates. */
    localTitle: (doc: Row) => string;
    localSubtitle: (doc: Row) => string;
    localMatchKey: (doc: Row) => string;
}

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const text = (v: unknown): string | undefined => {
    const t = str(v).trim();
    return t === '' ? undefined : t;
};
const num = (v: unknown): number | null => {
    const t = str(v).trim();
    if (t === '') return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
};
/** Perfex dates: 'YYYY-MM-DD', or '0000-00-00' / empty for none. */
const dateKey = (v: unknown): string | null => {
    const t = str(v).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(t) && t !== '0000-00-00' ? t : null;
};
/** A Perfex custom field's value by (case-insensitive) label. */
function customField(row: Row, ...labels: string[]): unknown {
    const fields = Array.isArray(row.customfields) ? (row.customfields as Row[]) : [];
    for (const label of labels) {
        const hit = fields.find((f) => str(f.label).trim().toLowerCase() === label.toLowerCase());
        if (hit && str(hit.value).trim() !== '') return hit.value;
    }
    return undefined;
}

/** Perfex rich text → plain text, one line per paragraph or break. */
function plainText(v: unknown): string | undefined {
    const t = str(v)
        .replace(/<\s*(br|\/p|\/div|\/li)\s*\/?>/gi, '\n')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
        .split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
    return t === '' ? undefined : t;
}

/**
 * A Perfex task's description as the app task's instructions. The mobile app
 * appends each visit's "--- Shift Log (date) ---" to that field in Perfex;
 * those are visit records, not instructions, so everything from the first
 * one on is left out.
 */
function instructionsOf(v: unknown): string | undefined {
    return plainText(str(v).split(/-{2,}\s*Shift Log\b/i)[0]);
}

/** A Perfex task's checklist as the app's list of daily goals, in Perfex order. */
function checklistOf(row: Row): string[] | undefined {
    const items = Array.isArray(row.checklist_items) ? (row.checklist_items as Row[]) : [];
    const goals = [...items]
        .sort((a, b) => (num(a.list_order) ?? 0) - (num(b.list_order) ?? 0))
        .map((i) => str(i.description).trim())
        .filter(Boolean);
    return goals.length ? goals : undefined;
}

/**
 * A custom field's value by a word its label contains. The clock-in check and
 * the mobile app find the location fields this way, so a project whose label
 * is worded differently ("GPS Latitude") still brings its location over.
 */
function customFieldLike(row: Row, word: string): unknown {
    const fields = Array.isArray(row.customfields) ? (row.customfields as Row[]) : [];
    const hit = fields.find((f) => str(f.label).toLowerCase().includes(word) && str(f.value).trim() !== '');
    return hit?.value;
}

/** What a Perfex task is related to, as shown in the list. */
function taskParentLabel(r: Row): string {
    const rel = str(r.rel_type);
    if (rel === 'project') return str((r.project_data as Row | undefined)?.name) || `Project ${str(r.rel_id)}`;
    if (rel === 'customer') return `Customer ${str(r.rel_id)}`;
    return rel ? `Related to ${rel} ${str(r.rel_id)}` : 'Not related to a project';
}

// Perfex project status → Client status.
const PROJECT_STATUS: Record<string, string> = { '1': 'not_started', '2': 'active', '3': 'on_hold', '4': 'finished', '5': 'finished' };

/** Drop keys with no value so "Perfex has nothing" never reads as "clear it". */
function compact(row: Row): Row {
    const out: Row = {};
    for (const [k, v] of Object.entries(row)) if (v !== undefined) out[k] = v;
    return out;
}

const TYPES: Record<ImportType, TypeConfig> = {
    customers: {
        model: Contract,
        endpoint: 'customers',
        perfexIdKey: 'userid',
        appIdKey: 'contractId',
        kind: 'contract',
        toApp: (r) => compact({
            name: text(r.company) ?? `Customer ${str(r.userid)}`,
            phone: text(r.phonenumber),
            address: text(r.address),
            city: text(r.city),
            state: text(r.state),
            zip: text(r.zip),
            active: str(r.active) !== '0',
        }),
        volatile: [],
        title: (r) => str(r.company) || `Customer ${str(r.userid)}`,
        subtitle: (r) => [r.city, r.state].map(str).filter(Boolean).join(', '),
        matchKey: (r) => normalizeKey(r.company),
        localTitle: (d) => str(d.name),
        localSubtitle: (d) => [d.city, d.state].map(str).filter(Boolean).join(', '),
        localMatchKey: (d) => normalizeKey(d.name),
    },
    projects: {
        model: Client,
        endpoint: 'projects',
        perfexIdKey: 'id',
        appIdKey: 'clientId',
        kind: 'client',
        // `contractId` is filled in separately: it is the app Contract that the
        // project's Perfex customer was imported as.
        toApp: (r) => {
            const rate = num(r.project_rate_per_hour);
            return compact({
                name: text(r.name) ?? `Project ${str(r.id)}`,
                status: PROJECT_STATUS[str(r.status)] ?? 'active',
                phone: text(customField(r, 'Client Phone')),
                address: text(r.service_address) ?? text(customField(r, 'Service Address')),
                city: text(r.city) ?? text(customField(r, 'City')),
                state: text(r.state) ?? text(customField(r, 'State')),
                zip: text(r.zip) ?? text(customField(r, 'Zip Code')),
                lat: num(r.lat) ?? num(customField(r, 'Latitude') ?? customFieldLike(r, 'latitude')) ?? undefined,
                lng: num(r.lng) ?? num(customField(r, 'Longitude') ?? customFieldLike(r, 'longitude')) ?? undefined,
                geofenceRadiusM: num(customField(r, 'Geo Radius (meters)') ?? customFieldLike(r, 'radius')) ?? undefined,
                schedule: text(customField(r, 'Client Schedule')),
                preferredCaregiver: text(customField(r, 'Preferred Caregiver')),
                authorizedHours: num(customField(r, 'Authorized Hours')) ?? undefined,
                serviceCode: text(customField(r, 'Service Code')),
                careNotes: text(customField(r, 'Other')),
                startDate: dateKey(r.start_date) ?? undefined,
                endDate: dateKey(r.deadline) ?? undefined,
                billRateCents: rate && rate > 0 ? Math.round(rate * 100) : undefined,
            });
        },
        volatile: [],
        title: (r) => str(r.name) || `Project ${str(r.id)}`,
        subtitle: (r) => str((r.client_data as Row | undefined)?.company),
        matchKey: (r) => normalizeKey(r.name),
        localTitle: (d) => str(d.name),
        localSubtitle: (d) => [d.city, d.state].map(str).filter(Boolean).join(', '),
        localMatchKey: (d) => normalizeKey(d.name),
    },
    tasks: {
        model: CareTask,
        endpoint: 'tasks',
        perfexIdKey: 'id',
        appIdKey: 'taskId',
        kind: 'careTask',
        // `clientId` / `contractId` are filled in separately from the task's
        // Perfex project / customer (see attachTaskParent). Dates, assignees,
        // followers, recurrence and timesheets are not taken: in the app those
        // belong to shifts. Perfex has one text field (description), which
        // the team uses for instructions; the app's own `description` starts empty.
        toApp: (r) => {
            const rate = num(r.hourly_rate);
            return compact({
                title: text(r.name) ?? `Task ${str(r.id)}`,
                instructions: instructionsOf(r.description),
                status: taskStatusFromPerfex(r.status),
                checklist: checklistOf(r),
                billRateCents: rate && rate > 0 ? Math.round(rate * 100) : undefined,
                billable: str(r.billable) !== '0',
            });
        },
        volatile: [],
        title: (r) => str(r.name).trim() || `Task ${str(r.id)}`,
        subtitle: taskParentLabel,
        matchKey: (r) => normalizeKey(r.name),
        localTitle: (d) => str(d.title),
        localSubtitle: (d) => str(d.clientId ?? d.contractId ?? '') || 'Any client',
        localMatchKey: (d) => normalizeKey(d.title),
    },
    staffs: {
        model: Staff,
        endpoint: 'staffs',
        perfexIdKey: 'staffid',
        appIdKey: 'staffid',
        // Staff keep their Perfex ID: compliance, documents and mobile sign-in
        // are all filed under it.
        toApp: (r) => {
            const out: Row = { ...r };
            delete out.password; // Perfex's credential hash is never stored.
            return out;
        },
        volatile: [
            'last_ip', 'last_login', 'last_activity', 'last_password_change',
            'new_pass_key', 'new_pass_key_requested', 'is_logged_in',
        ],
        title: (r) => [r.firstname, r.lastname].map(str).filter(Boolean).join(' ') || `Staff ${str(r.staffid)}`,
        subtitle: (r) => str(r.email),
        matchKey: (r) => normalizeKey(r.email),
        localTitle: (d) => [d.firstname, d.lastname].map(str).filter(Boolean).join(' ') || `Staff ${str(d.staffid)}`,
        localSubtitle: (d) => str(d.email),
        localMatchKey: (d) => normalizeKey(d.email),
    },
};

export function isImportType(v: unknown): v is ImportType {
    return typeof v === 'string' && (IMPORT_TYPES as string[]).includes(v);
}

export function endpointFor(type: ImportType): string {
    return TYPES[type].endpoint;
}

export class ImportError extends Error {
    status: number;
    code: string;
    details?: unknown;
    constructor(status: number, code: string, message: string, details?: unknown) {
        super(message);
        this.status = status;
        this.code = code;
        this.details = details;
    }
}

// ── Perfex side ────────────────────────────────────────────────────────────

async function fetchPerfexList(type: ImportType): Promise<Row[]> {
    const creds = getPerfexCredentials();
    if (!creds) {
        throw new ImportError(500, 'perfex_not_configured', 'PERFEX_ENDPOINT or PERFEX_ADMIN_TOKEN is not set on the server.');
    }
    const cfg = TYPES[type];
    const res = await collectAllPages(async (start, length) => {
        const r = await fetch(`${creds.endpoint}/${cfg.endpoint}?start=${start}&length=${length}`, {
            headers: { authtoken: creds.token, Accept: 'application/json' },
            cache: 'no-store',
        });
        if (!r.ok) return { ok: false, status: r.status, statusText: r.statusText, rows: [] };
        return { ok: true, rows: rowsFromBody(await r.json()) };
    }, cfg.perfexIdKey, PERFEX_PAGE_SIZE);

    if (res.fetchError) {
        throw new ImportError(
            502,
            'perfex_unreachable',
            `Perfex did not return ${cfg.endpoint} (${res.errorMessage}). Check that the API token is valid and not expired.`,
        );
    }
    const rows = res.rows.filter((r) => str(r[cfg.perfexIdKey]) !== '');
    if (type !== 'tasks') return rows;
    // A recurring Perfex task spawns a copy per occurrence. Those copies are
    // occurrences (shifts, in the app), not separate tasks, so they are left
    // out as long as the task they repeat is itself in the list.
    const ids = new Set(rows.map((r) => str(r.id)));
    return rows.filter((r) => {
        const from = str(r.is_recurring_from);
        return from === '' || from === '0' || !ids.has(from);
    });
}

/** The Perfex row mapped to the fields the app record stores. */
function cleanPayload(type: ImportType, row: Row): Row {
    return TYPES[type].toApp(row);
}

// ── App side ───────────────────────────────────────────────────────────────

/** The Perfex ID an app record stands for, or '' if it has no Perfex counterpart. */
function perfexIdOf(type: ImportType, doc: Row): string {
    const ref = doc.perfexRef as Row | undefined;
    if (ref && str(ref.id) !== '') return str(ref.id);
    // Staff rows copied in by the sync carry the Perfex ID as their own.
    if (type === 'staffs' && doc.origin !== 'app') return str(doc.staffid);
    return '';
}

async function loadLocals(type: ImportType): Promise<Row[]> {
    return (await TYPES[type].model.find({}).lean()) as Row[];
}

function indexByPerfexId(type: ImportType, locals: Row[]): Map<string, Row> {
    const m = new Map<string, Row>();
    for (const d of locals) {
        const pid = perfexIdOf(type, d);
        if (pid !== '' && !m.has(pid)) m.set(pid, d);
    }
    return m;
}

/**
 * A Client is billed under a Contract. The project's Perfex customer must
 * already be in the app as a Contract; its ID becomes the Client's contractId.
 */
async function attachContract(row: Row, payload: Row): Promise<{ payload: Row; missingCustomerId: string | null }> {
    const perfexCustomerId = str(row.clientid);
    if (perfexCustomerId === '') return { payload, missingCustomerId: null };
    const contract = indexByPerfexId('customers', await loadLocals('customers')).get(perfexCustomerId);
    if (!contract) return { payload, missingCustomerId: perfexCustomerId };
    return { payload: { ...payload, contractId: str(contract.contractId) }, missingCustomerId: null };
}

/**
 * A Task keeps the relationship its Perfex task had: related to a project →
 * that project's Client; related to a customer → that customer's Contract;
 * anything else → a general task. The parent must already be in the app.
 */
function attachTaskParent(row: Row, payload: Row, clients: Map<string, Row>, contracts: Map<string, Row>): { payload: Row; blocked: string | null } {
    const rel = str(row.rel_type);
    const relId = str(row.rel_id);
    if (rel === 'project' && relId !== '') {
        const client = clients.get(relId);
        if (!client) return { payload, blocked: `It belongs to the Perfex project "${taskParentLabel(row)}", which is not in the app as a client yet. Import that client first.` };
        return { payload: { ...payload, clientId: str(client.clientId) }, blocked: null };
    }
    if (rel === 'customer' && relId !== '') {
        const contract = contracts.get(relId);
        if (!contract) return { payload, blocked: `It belongs to Perfex customer ${relId}, which is not in the app as a contract yet. Import that contract first.` };
        return { payload: { ...payload, contractId: str(contract.contractId) }, blocked: null };
    }
    return { payload, blocked: null };
}

async function taskParents(): Promise<{ clients: Map<string, Row>; contracts: Map<string, Row> }> {
    const [clients, contracts] = await Promise.all([loadLocals('projects'), loadLocals('customers')]);
    return { clients: indexByPerfexId('projects', clients), contracts: indexByPerfexId('customers', contracts) };
}

// ── List ───────────────────────────────────────────────────────────────────

/**
 * new                — in Perfex, not in the app.
 * possible_duplicate — not linked, but an app record looks like the same thing.
 * conflict           — in both; at least one field needs a person to choose.
 * update_available   — in both; Perfex has newer values the app has not edited.
 * in_sync            — in both; nothing from Perfex to take. (Fields edited only
 *                      in the app are expected and do not change this.)
 */
export type ItemStatus = 'new' | 'possible_duplicate' | 'conflict' | 'update_available' | 'in_sync';

export interface ImportListItem {
    perfexId: string;
    title: string;
    subtitle: string;
    status: ItemStatus;
    /** Local record ID when this Perfex record is already in the app. */
    localId?: string;
    /** True when the app's copy has never been reconciled (no snapshot yet). */
    neverReconciled?: boolean;
    summary?: DiffSummary;
    /** App records that look like the same thing under a different ID. */
    candidates?: Array<{ localId: string; title: string; subtitle: string }>;
    /**
     * Projects only: the Perfex customer this project needs, if not in the app.
     * `needsReview` means an app record already looks like that customer, so it
     * must be imported or linked by hand first rather than pulled in silently.
     */
    missingCustomer?: { perfexId: string; title: string; needsReview: boolean };
    /** Why this record cannot be imported yet (its parent is not in the app). */
    blocked?: string;
}

export async function listImportable(type: ImportType): Promise<ImportListItem[]> {
    const cfg = TYPES[type];
    const [perfexRows, locals] = await Promise.all([fetchPerfexList(type), loadLocals(type)]);
    const byPerfexId = indexByPerfexId(type, locals);
    const perfexIds = new Set(perfexRows.map((r) => str(r[cfg.perfexIdKey])));

    // App records not standing for any Perfex record in this list — the only
    // ones that can be a duplicate of a not-yet-imported Perfex record.
    const unclaimed = locals.filter((d) => {
        const pid = perfexIdOf(type, d);
        return pid === '' || !perfexIds.has(pid);
    });

    let customerIndex: Map<string, Row> | null = null;
    let perfexCustomers: Map<string, Row> | null = null;
    let localCustomers: Row[] = [];
    if (type === 'projects') {
        localCustomers = await loadLocals('customers');
        customerIndex = indexByPerfexId('customers', localCustomers);
    }

    const parents = type === 'tasks' ? await taskParents() : null;

    const items: ImportListItem[] = [];
    for (const row of perfexRows) {
        const perfexId = str(row[cfg.perfexIdKey]);
        let payload = cleanPayload(type, row);
        const item: ImportListItem = {
            perfexId,
            title: cfg.title(row),
            subtitle: cfg.subtitle(row),
            status: 'new',
        };

        if (type === 'projects' && customerIndex) {
            const cid = str(row.clientid);
            const localCustomer = cid ? customerIndex.get(cid) : undefined;
            if (cid && !localCustomer) {
                if (!perfexCustomers) {
                    const list = await fetchPerfexList('customers');
                    perfexCustomers = new Map(list.map((c) => [str(c.userid), c]));
                }
                const pc = perfexCustomers.get(cid);
                const key = pc ? TYPES.customers.matchKey(pc) : '';
                const perfexCustomerIds = new Set(perfexCustomers.keys());
                const lookalike = key !== '' && localCustomers.some((d) => {
                    const pid = perfexIdOf('customers', d);
                    return (pid === '' || !perfexCustomerIds.has(pid)) && TYPES.customers.localMatchKey(d) === key;
                });
                item.missingCustomer = {
                    perfexId: cid,
                    title: pc ? TYPES.customers.title(pc) : `Customer ${cid}`,
                    needsReview: lookalike || !pc,
                };
            } else if (localCustomer) {
                payload = { ...payload, contractId: str(localCustomer.contractId) };
            }
        }

        if (parents) {
            const t = attachTaskParent(row, payload, parents.clients, parents.contracts);
            payload = t.payload;
            if (t.blocked) item.blocked = t.blocked;
        }

        const local = byPerfexId.get(perfexId);
        if (local) {
            const ref = local.perfexRef as Row | undefined;
            if (!cfg.kind) payload = { ...payload, [cfg.appIdKey]: local[cfg.appIdKey] };
            const diffs = diffRecord(payload, local, (ref?.snapshot as Row | undefined) ?? null, cfg.volatile);
            const summary = summarize(diffs);
            item.localId = str(local[cfg.appIdKey]);
            item.neverReconciled = !ref;
            item.summary = summary;
            item.status = summary.conflicts > 0 ? 'conflict' : summary.updates > 0 ? 'update_available' : 'in_sync';
        } else {
            const key = cfg.matchKey(row);
            const candidates = key
                ? unclaimed.filter((d) => cfg.localMatchKey(d) === key)
                : [];
            if (candidates.length > 0) {
                item.status = 'possible_duplicate';
                item.candidates = candidates.map((d) => ({
                    localId: str(d[cfg.appIdKey]),
                    title: cfg.localTitle(d),
                    subtitle: cfg.localSubtitle(d),
                }));
            }
        }
        items.push(item);
    }
    return items;
}

// ── Detail (the comparison a person reviews) ───────────────────────────────

export interface ImportDetail {
    perfexId: string;
    title: string;
    /** 'new' → would be added; 'existing' → compared against `localId`. */
    mode: 'new' | 'existing';
    localId?: string;
    neverReconciled?: boolean;
    diffs: FieldDiff[];
    summary: DiffSummary;
    missingCustomer?: { perfexId: string };
}

interface Prepared {
    cfg: TypeConfig;
    perfexId: string;
    /** The Perfex list's name for this record. */
    title: string;
    payload: Row;
    local: Row | null;
    diffs: FieldDiff[];
    missingCustomerId: string | null;
    /** Why this record cannot be written yet, or null. */
    blocked: string | null;
}

async function prepare(type: ImportType, perfexId: string, linkTo?: string | null): Promise<Prepared> {
    const cfg = TYPES[type];
    const perfexRows = await fetchPerfexList(type);
    const row = perfexRows.find((r) => str(r[cfg.perfexIdKey]) === perfexId);
    if (!row) {
        throw new ImportError(404, 'not_in_perfex', `Perfex no longer has ${cfg.endpoint} record ${perfexId}.`);
    }
    let payload = cleanPayload(type, row);
    let missingCustomerId: string | null = null;
    if (type === 'projects') {
        const t = await attachContract(row, payload);
        payload = t.payload;
        missingCustomerId = t.missingCustomerId;
    }
    let blocked: string | null = null;
    if (type === 'tasks') {
        const parents = await taskParents();
        const t = attachTaskParent(row, payload, parents.clients, parents.contracts);
        payload = t.payload;
        blocked = t.blocked;
    }

    const locals = await loadLocals(type);
    let local = indexByPerfexId(type, locals).get(perfexId) ?? null;

    if (linkTo !== undefined && linkTo !== null && linkTo !== '') {
        if (local) {
            throw new ImportError(409, 'already_imported', 'This Perfex record is already in the app; it cannot be linked to another record.');
        }
        const target = locals.find((d) => str(d[cfg.appIdKey]) === String(linkTo));
        if (!target) throw new ImportError(404, 'link_target_missing', `No app record with ID ${linkTo}.`);
        const targetPid = perfexIdOf(type, target);
        const perfexIds = new Set(perfexRows.map((r) => str(r[cfg.perfexIdKey])));
        if (targetPid !== '' && targetPid !== perfexId && perfexIds.has(targetPid)) {
            throw new ImportError(409, 'link_target_taken', 'That app record already stands for a different Perfex record.');
        }
        local = target;
    }

    // The app record keeps its own ID even when it differs from Perfex's (a
    // linked record), so the ID is never offered as a difference.
    if (local && !cfg.kind) payload = { ...payload, [cfg.appIdKey]: local[cfg.appIdKey] };

    const base = local ? (((local.perfexRef as Row | undefined)?.snapshot as Row | undefined) ?? null) : null;
    const diffs = local ? diffRecord(payload, local, base, cfg.volatile) : [];
    return { cfg, perfexId, title: cfg.title(row), payload, local, diffs, missingCustomerId, blocked };
}

export async function getImportDetail(type: ImportType, perfexId: string, linkTo?: string | null): Promise<ImportDetail> {
    const p = await prepare(type, perfexId, linkTo);
    const detail: ImportDetail = {
        perfexId,
        title: p.title,
        mode: p.local ? 'existing' : 'new',
        diffs: p.local
            ? p.diffs
            // A new record: show what would come in, nothing to choose.
            : Object.keys(p.payload)
                .filter((f) => !p.cfg.volatile.includes(f))
                .map((field) => ({ field, perfex: p.payload[field], local: undefined, state: 'same' as const, suggested: null })),
        summary: summarize(p.diffs),
    };
    if (p.local) {
        detail.localId = str(p.local[p.cfg.appIdKey]);
        detail.neverReconciled = !p.local.perfexRef;
    }
    if (p.missingCustomerId) detail.missingCustomer = { perfexId: p.missingCustomerId };
    return detail;
}

// ── Apply ──────────────────────────────────────────────────────────────────

export type ImportAction = 'import' | 'reconcile' | 'link';

export interface ImportRequestItem {
    type: ImportType;
    perfexId: string;
    action: ImportAction;
    /** For `link`: the app record to attach this Perfex record to. */
    linkTo?: string;
    /** field → 'perfex' | 'local'. Required for every conflicting field. */
    choices?: Record<string, unknown>;
}

export interface ImportResultItem {
    type: ImportType;
    perfexId: string;
    ok: boolean;
    outcome?: 'imported' | 'reconciled' | 'linked' | 'unchanged';
    localId?: string;
    fieldsUpdated?: string[];
    fieldsKept?: string[];
    error?: { code: string; message: string; unresolved?: string[] };
}

/** The ID a newly imported record gets: an app-issued code, or (staff) the Perfex ID. */
async function allocateId(cfg: TypeConfig, perfexId: string): Promise<string> {
    if (cfg.kind) return nextEntityId(cfg.kind);
    const taken = await cfg.model.exists({ [cfg.appIdKey]: perfexId });
    if (taken) {
        throw new ImportError(409, 'id_taken', `An app record already uses ID ${perfexId}. Link to it instead of importing a second copy.`);
    }
    return perfexId;
}

async function applyOne(item: ImportRequestItem, by: string): Promise<ImportResultItem> {
    const base: ImportResultItem = { type: item.type, perfexId: item.perfexId, ok: false };
    try {
        const p = await prepare(item.type, item.perfexId, item.action === 'link' ? item.linkTo : null);
        const { cfg } = p;
        const now = new Date();

        if (item.type === 'projects' && p.missingCustomerId) {
            throw new ImportError(
                409,
                'missing_customer',
                `This client belongs to Perfex customer ${p.missingCustomerId}, which is not in the app as a contract yet. Import that contract first (or together with this client).`,
            );
        }

        if (p.blocked) throw new ImportError(409, 'missing_parent', p.blocked);

        if (item.action === 'import') {
            if (p.local) {
                throw new ImportError(409, 'already_imported', 'This Perfex record is already in the app. Review its differences instead.');
            }
            const localId = await allocateId(cfg, p.perfexId);
            const doc: Row = {
                ...p.payload,
                [cfg.appIdKey]: localId,
                perfexRef: { id: p.perfexId, snapshot: p.payload, importedAt: now, refreshedAt: now, by },
            };
            await cfg.model.create(doc);
            return { ...base, ok: true, outcome: 'imported', localId };
        }

        // reconcile / link — both compare against an existing app record.
        if (!p.local) {
            throw new ImportError(404, 'not_in_app', 'This Perfex record is not in the app yet. Import it instead.');
        }
        if (item.action === 'link' && !item.linkTo) {
            throw new ImportError(400, 'link_target_missing', 'Choose the app record to link to.');
        }

        const resolution = resolveChoices(p.diffs, item.choices);
        if (resolution.unresolved.length > 0) {
            throw new ImportError(
                409,
                'unresolved_conflicts',
                `Choose which value to keep for: ${resolution.unresolved.join(', ')}.`,
                resolution.unresolved,
            );
        }

        const localId = str(p.local[cfg.appIdKey]);
        const prevRef = (p.local.perfexRef as Row | undefined) ?? {};
        // The snapshot moves to what Perfex has now for every field — including
        // ones kept from the app — so a kept value is not asked about again
        // until Perfex changes it.
        const $set: Row = {
            ...resolution.set,
            perfexRef: {
                id: p.perfexId,
                snapshot: p.payload,
                importedAt: prevRef.importedAt ?? now,
                refreshedAt: now,
                by,
            },
        };
        await cfg.model.updateOne({ _id: p.local._id }, { $set }, { strict: false });

        const fieldsUpdated = Object.keys(resolution.set);
        // A task's goals, instructions and rates are copied onto its shifts; carry the
        // change to the ones that have not started.
        if (item.type === 'tasks' && fieldsUpdated.length > 0) await propagateTask(localId, by);
        const fieldsKept = Object.keys(resolution.decisions).filter((f) => resolution.decisions[f] === 'local');
        return {
            ...base,
            ok: true,
            outcome: item.action === 'link' ? 'linked' : fieldsUpdated.length ? 'reconciled' : 'unchanged',
            localId,
            fieldsUpdated,
            fieldsKept,
        };
    } catch (err) {
        if (err instanceof ImportError) {
            return {
                ...base,
                error: {
                    code: err.code,
                    message: err.message,
                    unresolved: Array.isArray(err.details) ? (err.details as string[]) : undefined,
                },
            };
        }
        console.error('[Perfex Import] Unexpected error:', err);
        return { ...base, error: { code: 'unexpected', message: err instanceof Error ? err.message : String(err) } };
    }
}

const TYPE_ORDER: Record<ImportType, number> = { customers: 0, staffs: 1, projects: 2, tasks: 3 };

/**
 * Apply a batch. Each item succeeds or fails on its own; parents go first
 * (contracts, then clients, then tasks) so a record and what it belongs to
 * can be imported in one request.
 */
export async function applyImport(items: ImportRequestItem[], by: string): Promise<ImportResultItem[]> {
    const ordered = [...items].sort((a, b) => TYPE_ORDER[a.type] - TYPE_ORDER[b.type]);
    const results: ImportResultItem[] = [];
    for (const item of ordered) results.push(await applyOne(item, by));
    return results;
}
