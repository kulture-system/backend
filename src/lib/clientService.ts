/**
 * Contracts (who is billed) and Clients (who receives care, and where): the
 * app's own records. Read, create and edit — never delete; make a contract
 * inactive or finish a client instead.
 */
import Contract from '@/models/Contract';
import Client from '@/models/Client';
import { nextEntityId } from '@/lib/entityIds';
import { isDateKey } from '@/lib/scheduling/time';

type Obj = Record<string, unknown>;

export class RecordError extends Error {
    status: number;
    code: string;
    constructor(status: number, code: string, message: string) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

const bad = (message: string) => new RecordError(400, 'bad_input', message);

function optText(input: Obj, key: string, out: Obj) {
    if (input[key] === undefined) return;
    const v = input[key] === null ? '' : String(input[key]).trim();
    out[key] = v;
}
function optNumber(input: Obj, key: string, out: Obj, opts: { min?: number; max?: number; integer?: boolean } = {}) {
    if (input[key] === undefined) return;
    if (input[key] === null || input[key] === '') { out[key] = null; return; }
    const n = Number(input[key]);
    if (!Number.isFinite(n) || (opts.integer && !Number.isInteger(n)) || (opts.min !== undefined && n < opts.min) || (opts.max !== undefined && n > opts.max)) {
        throw bad(`${key} is not a valid number.`);
    }
    out[key] = n;
}
function optDate(input: Obj, key: string, out: Obj) {
    if (input[key] === undefined) return;
    if (input[key] === null || input[key] === '') { out[key] = null; return; }
    if (!isDateKey(input[key])) throw bad(`${key} must be YYYY-MM-DD.`);
    out[key] = input[key];
}

const CONTRACT_TEXT = ['phone', 'email', 'address', 'city', 'state', 'zip', 'invoiceTerms', 'invoiceClientNote', 'invoiceAdminNote', 'notes'];
const CLIENT_TEXT = ['phone', 'address', 'city', 'state', 'zip', 'schedule', 'preferredCaregiver', 'authorizationNumber', 'serviceCode', 'careNotes'];
const CLIENT_STATUS = ['not_started', 'active', 'on_hold', 'finished'];

function contractFields(input: Obj, creating: boolean): Obj {
    const out: Obj = {};
    if (creating || input.name !== undefined) {
        const name = String(input.name ?? '').trim();
        if (!name) throw bad('name is required.');
        out.name = name;
    }
    for (const k of CONTRACT_TEXT) optText(input, k, out);
    if (input.active !== undefined) out.active = input.active !== false;
    return out;
}

async function clientFields(input: Obj, creating: boolean): Promise<Obj> {
    const out: Obj = {};
    if (creating || input.name !== undefined) {
        const name = String(input.name ?? '').trim();
        if (!name) throw bad('name is required.');
        out.name = name;
    }
    if (creating || input.contractId !== undefined) {
        const contractId = String(input.contractId ?? '').trim();
        if (!contractId) throw bad('contractId is required.');
        if (!(await Contract.exists({ contractId }))) throw new RecordError(404, 'contract_not_found', `No contract with ID ${contractId}.`);
        out.contractId = contractId;
    }
    if (input.status !== undefined) {
        if (!CLIENT_STATUS.includes(String(input.status))) throw bad(`status must be one of: ${CLIENT_STATUS.join(', ')}.`);
        out.status = input.status;
    }
    for (const k of CLIENT_TEXT) optText(input, k, out);
    optNumber(input, 'lat', out, { min: -90, max: 90 });
    optNumber(input, 'lng', out, { min: -180, max: 180 });
    optNumber(input, 'geofenceRadiusM', out, { min: 0 });
    optNumber(input, 'authorizedHours', out, { min: 0 });
    optNumber(input, 'billRateCents', out, { min: 0, integer: true });
    optDate(input, 'startDate', out);
    optDate(input, 'endDate', out);
    if (input.pinned !== undefined) out.pinned = input.pinned === true;
    return out;
}

export async function listContracts() {
    return Contract.find({}).sort({ name: 1 }).lean();
}
export async function createContract(input: Obj) {
    const doc = await Contract.create({ ...contractFields(input, true), contractId: await nextEntityId('contract') });
    return doc.toObject();
}
export async function updateContract(contractId: string, input: Obj) {
    const doc = await Contract.findOneAndUpdate({ contractId }, { $set: contractFields(input, false) }, { new: true, runValidators: true }).lean();
    if (!doc) throw new RecordError(404, 'contract_not_found', `No contract with ID ${contractId}.`);
    return doc;
}

export async function listClients(filter: { contractId?: string; status?: string } = {}) {
    const q: Obj = {};
    if (filter.contractId) q.contractId = filter.contractId;
    if (filter.status) q.status = filter.status;
    return Client.find(q).sort({ pinned: -1, name: 1 }).lean();
}
export async function createClient(input: Obj) {
    const doc = await Client.create({ ...(await clientFields(input, true)), clientId: await nextEntityId('client') });
    return doc.toObject();
}
export async function updateClient(clientId: string, input: Obj) {
    const doc = await Client.findOneAndUpdate({ clientId }, { $set: await clientFields(input, false) }, { new: true, runValidators: true }).lean();
    if (!doc) throw new RecordError(404, 'client_not_found', `No client with ID ${clientId}.`);
    return doc;
}
