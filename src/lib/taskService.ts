/**
 * Tasks (CareTask): reusable daily goals, notes and rates that shifts attach
 * to. Read, create and edit — never delete; make a task inactive instead.
 *
 * Attached shifts carry a copy of the task's values, so a shift that has
 * started or been invoiced keeps what it was worked and billed under. Editing
 * a task updates the copies on shifts that have not started yet, and on the
 * recurring patterns that generate future ones.
 */
import CareTask from '@/models/CareTask';
import Client from '@/models/Client';
import Shift from '@/models/Shift';
import ShiftSeries from '@/models/ShiftSeries';
import { nextEntityId } from '@/lib/entityIds';
import { RecordError } from '@/lib/clientService';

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
    if (input.checklist !== undefined) {
        if (!Array.isArray(input.checklist)) throw bad('checklist must be a list of goals.');
        out.checklist = input.checklist.map((c) => String(c).trim()).filter(Boolean);
    }
    if (input.notes !== undefined) out.notes = String(input.notes ?? '').trim();
    if (input.billRateCents !== undefined) out.billRateCents = cents(input.billRateCents, 'billRateCents');
    if (input.payRateCents !== undefined) out.payRateCents = cents(input.payRateCents, 'payRateCents');
    if (input.billable !== undefined) out.billable = input.billable !== false;
    if (input.active !== undefined) out.active = input.active !== false;
    return out;
}

/** Tasks, each with how many shifts use it. `clientId` also returns the tasks usable for any client. */
export async function listTasks(filter: { clientId?: string; active?: boolean } = {}) {
    const query: Obj = {};
    if (filter.clientId) query.$or = [{ clientId: filter.clientId }, { clientId: null }];
    if (filter.active !== undefined) query.active = filter.active;
    const tasks = (await CareTask.find(query).sort({ active: -1, title: 1 }).lean()) as unknown as Obj[];
    const counts = (await Shift.aggregate([
        { $match: { taskId: { $in: tasks.map((t) => t.taskId) }, cancelledAt: null } },
        { $group: { _id: '$taskId', n: { $sum: 1 } } },
    ])) as Array<{ _id: string; n: number }>;
    const byTask = new Map(counts.map((c) => [c._id, c.n]));
    return tasks.map((t) => ({ ...t, shiftCount: byTask.get(String(t.taskId)) ?? 0 }));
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

    // Narrowing a task to one client must not strand shifts it already serves elsewhere.
    if (fields.clientId && fields.clientId !== task.clientId) {
        const elsewhere = await Shift.countDocuments({ taskId, clientId: { $ne: String(fields.clientId) }, cancelledAt: null });
        if (elsewhere > 0) {
            throw new RecordError(409, 'task_in_use', `This task is used by ${elsewhere} shift${elsewhere === 1 ? '' : 's'} for other clients, so it cannot be limited to one client.`);
        }
    }

    Object.assign(task, fields, { updatedBy: by });
    await task.save();

    // Carry the change to shifts that have not started, and to recurring patterns.
    const shared = {
        notes: task.notes ?? '',
        billRateCents: task.billRateCents ?? null,
        payRateCents: task.payRateCents ?? null,
        billable: task.billable,
    };
    const pending = { taskId, clockedInAt: null, invoiceId: null, cancelledAt: null, shiftStart: { $gte: new Date() } };
    const updated = await Shift.updateMany(pending, {
        $set: { ...shared, checklist: task.checklist.map((description, i) => ({ id: `c${i + 1}`, description, done: false })), updatedBy: by },
    });
    await ShiftSeries.updateMany({ taskId }, { $set: { ...shared, checklist: task.checklist, updatedBy: by } });

    return { task: task.toObject(), shiftsUpdated: updated.modifiedCount };
}
