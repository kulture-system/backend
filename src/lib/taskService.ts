/**
 * Tasks (CareTask): a description, instructions, daily goals (checklist),
 * rates and a status, reused by the shifts attached to it. Read, create and
 * edit — never delete; mark a task complete instead.
 *
 * Attached shifts carry a copy of the task's values, so a shift that has
 * started or been invoiced keeps what it was worked and billed under. Editing
 * a task updates the copies on shifts that have not started yet, and on the
 * recurring patterns that generate future ones.
 */
import CareTask from '@/models/CareTask';
import Client from '@/models/Client';
import Contract from '@/models/Contract';
import Shift from '@/models/Shift';
import ShiftSeries from '@/models/ShiftSeries';
import { nextEntityId } from '@/lib/entityIds';
import { RecordError } from '@/lib/clientService';
import { TASK_STATUSES, isTaskOpen, readTask, type TaskStatus } from '@/lib/scheduling/taskRules';
import { textItemsFor, withKinds, wordings } from '@/lib/scheduling/checklist';

type Obj = Record<string, unknown>;

const bad = (message: string) => new RecordError(400, 'bad_input', message);

function cents(v: unknown, field: string): number | null {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) throw bad(`${field} must be a whole number of cents, 0 or more.`);
    return n;
}

async function taskFields(input: Obj, creating: boolean): Promise<Obj> {
    const out: Obj = {};
    if (creating || input.title !== undefined) {
        const title = String(input.title ?? '').trim();
        if (!title) throw bad('title is required.');
        out.title = title;
    }
    if (input.clientId !== undefined || creating) {
        const clientId = input.clientId ? String(input.clientId) : null;
        if (clientId && !(await Client.exists({ clientId }))) throw new RecordError(404, 'client_not_found', `No client with ID ${clientId}.`);
        out.clientId = clientId;
    }
    if (input.contractId !== undefined || creating) {
        const contractId = input.contractId ? String(input.contractId) : null;
        if (contractId && !(await Contract.exists({ contractId }))) throw new RecordError(404, 'contract_not_found', `No contract with ID ${contractId}.`);
        out.contractId = contractId;
    }
    // One client is narrower than its contract, so a client's task does not also name a contract.
    if (out.clientId) out.contractId = null;
    if (input.checklist !== undefined) {
        if (!Array.isArray(input.checklist)) throw bad('checklist must be a list of goals.');
        out.checklist = wordings(input.checklist);
    }
    if (input.textItems !== undefined) {
        if (!Array.isArray(input.textItems)) throw bad('textItems must be a list of checklist items.');
        // Kept as given when the checklist itself is not in this request; readers drop names no longer on it.
        out.textItems = out.checklist ? textItemsFor(out.checklist as string[], input.textItems) : Array.from(new Set(wordings(input.textItems)));
    }
    if (input.description !== undefined) out.description = String(input.description ?? '').trim();
    if (input.instructions !== undefined) out.instructions = String(input.instructions ?? '').trim();
    if (input.status !== undefined) {
        if (!TASK_STATUSES.includes(input.status as TaskStatus)) throw bad(`status must be one of: ${TASK_STATUSES.join(', ')}.`);
        out.status = input.status;
    }
    if (input.billRateCents !== undefined) out.billRateCents = cents(input.billRateCents, 'billRateCents');
    if (input.payRateCents !== undefined) out.payRateCents = cents(input.payRateCents, 'payRateCents');
    if (input.billable !== undefined) out.billable = input.billable !== false;
    if (input.overtimeAllowed !== undefined) out.overtimeAllowed = input.overtimeAllowed === true;
    return out;
}

/** Tasks, each with how many shifts use it. `clientId` returns every task a shift for that client can use. */
export async function listTasks(filter: { clientId?: string; active?: boolean } = {}) {
    const query: Obj = {};
    if (filter.clientId) {
        const client = (await Client.findOne({ clientId: filter.clientId }).select('contractId').lean()) as { contractId?: string } | null;
        query.$or = [
            { clientId: filter.clientId },
            { clientId: null, contractId: null },
            ...(client?.contractId ? [{ clientId: null, contractId: client.contractId }] : []),
        ];
    }
    // The counts do not depend on which tasks come back, so both are asked for at once.
    const [tasks, counts] = await Promise.all([
        CareTask.find(query).sort({ title: 1 }).lean() as unknown as Promise<Obj[]>,
        Shift.aggregate([
            { $match: { taskId: { $type: 'string' }, cancelledAt: null } },
            { $group: { _id: '$taskId', n: { $sum: 1 } } },
        ]) as Promise<Array<{ _id: string; n: number }>>,
    ]);
    const byTask = new Map(counts.map((c) => [c._id, c.n]));
    // `active`: can it be picked for new shifts (everything but complete).
    return tasks
        .map(readTask)
        .map((t) => ({ ...t, textItems: textItemsFor(wordings(t.checklist), t.textItems), overtimeAllowed: t.overtimeAllowed === true, active: isTaskOpen(t.status), shiftCount: byTask.get(String(t.taskId)) ?? 0 }))
        .filter((t) => filter.active === undefined || t.active === filter.active)
        .sort((a, b) => Number(b.active) - Number(a.active));
}

export async function createTask(input: Obj, by: string) {
    const fields = await taskFields(input, true);
    const doc = await CareTask.create({ ...fields, taskId: await nextEntityId('careTask'), createdBy: by, updatedBy: by });
    return { task: doc.toObject() };
}

export async function updateTask(taskId: string, input: Obj, by: string) {
    const task = await CareTask.findOne({ taskId });
    if (!task) throw new RecordError(404, 'task_not_found', `No task with ID ${taskId}.`);
    const fields = await taskFields(input, false);

    // Narrowing a task must not strand shifts it already serves elsewhere.
    const clientId = fields.clientId !== undefined ? fields.clientId : task.clientId;
    const contractId = fields.clientId ? null : (fields.contractId !== undefined ? fields.contractId : task.contractId);
    if ((clientId && clientId !== task.clientId) || (contractId && contractId !== task.contractId)) {
        const allowed = clientId
            ? [String(clientId)]
            : ((await Client.find({ contractId }).select('clientId').lean()) as unknown as Array<{ clientId: string }>).map((c) => c.clientId);
        const elsewhere = await Shift.countDocuments({ taskId, clientId: { $nin: allowed }, cancelledAt: null });
        if (elsewhere > 0) {
            throw new RecordError(409, 'task_in_use', `This task is used by ${elsewhere} shift${elsewhere === 1 ? '' : 's'} for other clients, so it cannot be limited ${clientId ? 'to one client' : 'to that contract'}.`);
        }
    }
    if (fields.contractId && fields.clientId === undefined) fields.clientId = null;

    Object.assign(task, fields, { updatedBy: by });
    await task.save();

    return { task: task.toObject(), shiftsUpdated: await propagateTask(taskId, by) };
}

/**
 * Copy a task's current goals, instructions and rates onto the shifts attached to it
 * that have not started, and onto recurring patterns. Returns how many shifts
 * changed. Started, invoiced and cancelled shifts keep what they had.
 */
export async function propagateTask(taskId: string, by: string): Promise<number> {
    const stored = (await CareTask.findOne({ taskId }).lean()) as unknown as Obj | null;
    if (!stored) return 0;
    const task = readTask(stored) as Obj & { instructions: string; checklist?: string[]; textItems?: string[]; billRateCents?: number | null; payRateCents?: number | null; billable?: boolean };
    const checklist = task.checklist ?? [];
    const textItems = textItemsFor(checklist, task.textItems);
    const shared = {
        notes: task.instructions,
        billRateCents: task.billRateCents ?? null,
        payRateCents: task.payRateCents ?? null,
        billable: task.billable !== false,
    };
    const pending = { taskId, clockedInAt: null, invoiceId: null, cancelledAt: null, shiftStart: { $gte: new Date() } };
    const updated = await Shift.updateMany(pending, {
        $set: {
            ...shared,
            checklist: withKinds(checklist, textItems).map((c, i) => ({ id: `c${i + 1}`, description: c.description, kind: c.kind, done: false, answer: '' })),
            updatedBy: by,
        },
    });
    await ShiftSeries.updateMany({ taskId }, { $set: { ...shared, checklist, textItems, updatedBy: by } });
    return updated.modifiedCount;
}
