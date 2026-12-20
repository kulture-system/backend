import mongoose from 'mongoose';
import { PerfexRefSchema, type PerfexRef } from '@/models/Contract';
import { TASK_STATUSES, type TaskStatus } from '@/lib/scheduling/taskRules';

/**
 * CareTask — a reusable piece of work that shifts can be attached to: its
 * daily goals (checklist), instructions and hourly rates are defined once here and shared by
 * every shift that uses it, whoever works it. A shift with no task is
 * "standalone" and carries its own goals, notes and rates instead.
 *
 * The app's own record (collection `caretasks`); Perfex "tasks" keep syncing
 * into `tasks` untouched while both systems are in use.
 */
export interface CareTaskDocument extends mongoose.Document {
    taskId: string; // TK-000012
    title: string;
    /** What the task is, in a sentence or two — for the office. */
    description?: string;
    /** How to do the work — for the caregiver. Copied onto each attached shift as its notes. */
    instructions?: string;
    /** Where the task stands. A complete task stays on its shifts but cannot be picked for new ones. */
    status: TaskStatus;
    /**
     * What the task belongs to, narrowest first: one client (`clientId`), every
     * client of one contract (`contractId`), or neither = usable for any client.
     * At most one of the two is set.
     */
    clientId?: string | null;
    contractId?: string | null;
    /** Present when imported from a Perfex task: { id, snapshot, importedAt, refreshedAt, by }. */
    perfexRef?: PerfexRef;
    /** Daily goals / ADLs, copied onto each attached shift to be ticked off. */
    checklist: string[];
    /** Hourly rates in cents; null = use the client / caregiver default. */
    billRateCents?: number | null;
    payRateCents?: number | null;
    billable: boolean;
    createdBy?: string;
    updatedBy?: string;
}

const CareTaskSchema = new mongoose.Schema<CareTaskDocument>(
    {
        taskId: { type: String, required: true, unique: true },
        title: { type: String, required: true, trim: true },
        clientId: { type: String, default: null, index: true },
        contractId: { type: String, default: null, index: true },
        // Set when the task was imported from a Perfex task (see perfexImport).
        perfexRef: { type: PerfexRefSchema, default: undefined },
        checklist: { type: [String], default: [] },
        description: { type: String, trim: true },
        instructions: { type: String },
        status: { type: String, enum: TASK_STATUSES, default: 'not_started' },
        billRateCents: { type: Number, default: null },
        payRateCents: { type: Number, default: null },
        billable: { type: Boolean, default: true },
        createdBy: { type: String },
        updatedBy: { type: String },
    },
    { timestamps: true },
);

CareTaskSchema.index({ 'perfexRef.id': 1 }, { unique: true, sparse: true });

export default (mongoose.models.CareTask as mongoose.Model<CareTaskDocument>)
    || mongoose.model<CareTaskDocument>('CareTask', CareTaskSchema);
