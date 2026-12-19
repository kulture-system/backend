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
import Customer from '@/models/Customer';
import Project from '@/models/Project';
import { collectAllPages, rowsFromBody, PERFEX_PAGE_SIZE } from '@/lib/perfexPaging';
import { getPerfexCredentials } from '@/lib/perfexSync';
import {
    diffRecord, resolveChoices, summarize, normalizeKey,
    type FieldDiff, type DiffSummary, type Row,
} from '@/lib/perfexImport/reconcile';

export type ImportType = 'customers' | 'projects' | 'staffs';
export const IMPORT_TYPES: ImportType[] = ['customers', 'projects', 'staffs'];

interface TypeConfig {
    model: any;
    /** Perfex endpoint and the name of the ownership-mapped resource. */
    endpoint: string;
    idKey: string;
    /** Never stored. */
    omit: string[];
    /** Stored on first import, but never compared or refreshed (noise). */
    volatile: string[];
    title: (r: Row) => string;
    subtitle: (r: Row) => string;
    /** Text used to spot "this probably already exists under another ID". */
    matchKey: (r: Row) => string;
}

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

const TYPES: Record<ImportType, TypeConfig> = {
    customers: {
        model: Customer,
        endpoint: 'customers',
        idKey: 'userid',
        omit: [],
        volatile: [],
        title: (r) => str(r.company) || `Customer ${str(r.userid)}`,
        subtitle: (r) => [r.city, r.state].map(str).filter(Boolean).join(', '),
        matchKey: (r) => normalizeKey(r.company),
    },
    projects: {
        model: Project,
        endpoint: 'projects',
        idKey: 'id',
        omit: [],
        // A copy of the customer embedded in each project; the customer record
        // is the source of truth for it.
        volatile: ['client_data'],
        title: (r) => str(r.name) || `Project ${str(r.id)}`,
        subtitle: (r) => str((r.client_data as Row | undefined)?.company),
        matchKey: (r) => normalizeKey(r.name),
    },
    staffs: {
        model: Staff,
        endpoint: 'staffs',
        idKey: 'staffid',
        omit: ['password'],
        volatile: [
            'last_ip', 'last_login', 'last_activity', 'last_password_change',
            'new_pass_key', 'new_pass_key_requested', 'is_logged_in',
        ],
        title: (r) => [r.firstname, r.lastname].map(str).filter(Boolean).join(' ') || `Staff ${str(r.staffid)}`,
        subtitle: (r) => str(r.email),
        matchKey: (r) => normalizeKey(r.email),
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
    }, cfg.idKey, PERFEX_PAGE_SIZE);

    if (res.fetchError) {
        throw new ImportError(
            502,
            'perfex_unreachable',
            `Perfex did not return ${cfg.endpoint} (${res.errorMessage}). Check that the API token is valid and not expired.`,
        );
    }
    return res.rows.filter((r) => str(r[cfg.idKey]) !== '');
}

/** The Perfex row as it would be stored: sensitive fields dropped. */
function cleanPayload(type: ImportType, row: Row): Row {
    const cfg = TYPES[type];
    const out: Row = { ...row };
    for (const f of cfg.omit) delete out[f];
    // Perfex list responses sometimes omit custom fields; never treat "none
    // sent" as "cleared".
    if (type === 'projects' && (!Array.isArray(row.customfields) || row.customfields.length === 0)) {
        delete out.customfields;
    }
    return out;
}

// ── App side ───────────────────────────────────────────────────────────────

/** The Perfex ID a local record stands for, or '' if it was created in the app. */
function perfexIdOf(type: ImportType, doc: Row): string {
    const ref = doc.perfexRef as Row | undefined;
    if (ref && str(ref.id) !== '') return str(ref.id);
    if (doc.origin === 'app') return '';
    return str(doc[TYPES[type].idKey]);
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
 * A project's `clientid` is a Perfex customer ID. If that customer lives in the
 * app under a different ID (it was linked to an app-created record), compare
 * and store the app's ID instead.
 */
async function translateProject(payload: Row): Promise<{ payload: Row; missingCustomerId: string | null }> {
    const perfexCustomerId = str(payload.clientid);
    if (perfexCustomerId === '') return { payload, missingCustomerId: null };
    const customers = await loadLocals('customers');
    const local = indexByPerfexId('customers', customers).get(perfexCustomerId);
    if (!local) return { payload, missingCustomerId: perfexCustomerId };
    return { payload: { ...payload, clientid: str(local.userid) }, missingCustomerId: null };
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
}

export async function listImportable(type: ImportType): Promise<ImportListItem[]> {
    const cfg = TYPES[type];
    const [perfexRows, locals] = await Promise.all([fetchPerfexList(type), loadLocals(type)]);
    const byPerfexId = indexByPerfexId(type, locals);
    const perfexIds = new Set(perfexRows.map((r) => str(r[cfg.idKey])));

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

    const items: ImportListItem[] = [];
    for (const row of perfexRows) {
        const perfexId = str(row[cfg.idKey]);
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
                    return (pid === '' || !perfexCustomerIds.has(pid)) && TYPES.customers.matchKey(d) === key;
                });
                item.missingCustomer = {
                    perfexId: cid,
                    title: pc ? TYPES.customers.title(pc) : `Customer ${cid}`,
                    needsReview: lookalike || !pc,
                };
            } else if (localCustomer) {
                payload = { ...payload, clientid: str(localCustomer.userid) };
            }
        }

        const local = byPerfexId.get(perfexId);
        if (local) {
            const ref = local.perfexRef as Row | undefined;
            payload = { ...payload, [cfg.idKey]: local[cfg.idKey] };
            const diffs = diffRecord(payload, local, (ref?.snapshot as Row | undefined) ?? null, cfg.volatile);
            const summary = summarize(diffs);
            item.localId = str(local[cfg.idKey]);
            item.neverReconciled = !ref;
            item.summary = summary;
            item.status = summary.conflicts > 0 ? 'conflict' : summary.updates > 0 ? 'update_available' : 'in_sync';
        } else {
            const key = cfg.matchKey(row);
            const candidates = key
                ? unclaimed.filter((d) => cfg.matchKey(d) === key)
                : [];
            if (candidates.length > 0) {
                item.status = 'possible_duplicate';
                item.candidates = candidates.map((d) => ({
                    localId: str(d[cfg.idKey]),
                    title: cfg.title(d),
                    subtitle: cfg.subtitle(d),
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
    payload: Row;
    local: Row | null;
    diffs: FieldDiff[];
    missingCustomerId: string | null;
}

async function prepare(type: ImportType, perfexId: string, linkTo?: string | null): Promise<Prepared> {
    const cfg = TYPES[type];
    const perfexRows = await fetchPerfexList(type);
    const row = perfexRows.find((r) => str(r[cfg.idKey]) === perfexId);
    if (!row) {
        throw new ImportError(404, 'not_in_perfex', `Perfex no longer has ${cfg.endpoint} record ${perfexId}.`);
    }
    let payload = cleanPayload(type, row);
    let missingCustomerId: string | null = null;
    if (type === 'projects') {
        const t = await translateProject(payload);
        payload = t.payload;
        missingCustomerId = t.missingCustomerId;
    }

    const locals = await loadLocals(type);
    let local = indexByPerfexId(type, locals).get(perfexId) ?? null;

    if (linkTo !== undefined && linkTo !== null && linkTo !== '') {
        if (local) {
            throw new ImportError(409, 'already_imported', 'This Perfex record is already in the app; it cannot be linked to another record.');
        }
        const target = locals.find((d) => str(d[cfg.idKey]) === String(linkTo));
        if (!target) throw new ImportError(404, 'link_target_missing', `No app record with ID ${linkTo}.`);
        const targetPid = perfexIdOf(type, target);
        const perfexIds = new Set(perfexRows.map((r) => str(r[cfg.idKey])));
        if (targetPid !== '' && targetPid !== perfexId && perfexIds.has(targetPid)) {
            throw new ImportError(409, 'link_target_taken', 'That app record already stands for a different Perfex record.');
        }
        local = target;
    }

    // The app record keeps its own ID even when it differs from Perfex's (a
    // linked record), so the ID is never offered as a difference.
    if (local) payload = { ...payload, [cfg.idKey]: local[cfg.idKey] };

    const base = local ? (((local.perfexRef as Row | undefined)?.snapshot as Row | undefined) ?? null) : null;
    const diffs = local ? diffRecord(payload, local, base, cfg.volatile) : [];
    return { cfg, perfexId, payload, local, diffs, missingCustomerId };
}

export async function getImportDetail(type: ImportType, perfexId: string, linkTo?: string | null): Promise<ImportDetail> {
    const p = await prepare(type, perfexId, linkTo);
    const detail: ImportDetail = {
        perfexId,
        title: p.cfg.title(p.payload),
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
        detail.localId = str(p.local[p.cfg.idKey]);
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

async function allocateId(cfg: TypeConfig, wanted: string): Promise<string> {
    const taken = await cfg.model.exists({ [cfg.idKey]: wanted });
    if (!taken) return wanted;
    // The Perfex ID is already used by a different app record: take the next
    // free number above every existing one.
    const all = (await cfg.model.find({}).select(cfg.idKey).lean()) as Row[];
    let max = 0;
    for (const d of all) {
        const n = parseInt(str(d[cfg.idKey]), 10);
        if (Number.isFinite(n) && n > max) max = n;
    }
    return String(max + 1);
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
                `This project belongs to Perfex customer ${p.missingCustomerId}, which is not in the app yet. Import that contract first (or together with this project).`,
            );
        }

        if (item.action === 'import') {
            if (p.local) {
                throw new ImportError(409, 'already_imported', 'This Perfex record is already in the app. Review its differences instead.');
            }
            const localId = await allocateId(cfg, p.perfexId);
            const doc: Row = {
                ...p.payload,
                [cfg.idKey]: localId,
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

        const localId = str(p.local[cfg.idKey]);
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

const TYPE_ORDER: Record<ImportType, number> = { customers: 0, staffs: 1, projects: 2 };

/**
 * Apply a batch. Each item succeeds or fails on its own; contracts go first so
 * a project and its contract can be imported in one request.
 */
export async function applyImport(items: ImportRequestItem[], by: string): Promise<ImportResultItem[]> {
    const ordered = [...items].sort((a, b) => TYPE_ORDER[a.type] - TYPE_ORDER[b.type]);
    const results: ImportResultItem[] = [];
    for (const item of ordered) results.push(await applyOne(item, by));
    return results;
}
