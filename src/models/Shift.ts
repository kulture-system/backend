import mongoose from 'mongoose';
import { defineModel } from '@/models/defineModel';
import { CHECKLIST_KINDS, type ChecklistKind } from '@/lib/scheduling/checklist';

/**
 * Shift — one scheduled visit for a Client. The app's own record; Perfex
 * "tasks" keep syncing into `tasks` untouched while both systems are in use.
 *
 * Times are UTC instants. Status is derived from the facts stored here
 * (see `src/lib/scheduling/status.ts`); it is not stored, so it cannot drift.
 */
export interface ShiftChecklistItem {
    id: string;
    description: string;
    /** `check`: the caregiver ticks it. `text`: the caregiver types an answer. */
    kind: ChecklistKind;
    /** Ticked, or (for a text item) answered. */
    done: boolean;
    /** What the caregiver typed, for a text item. */
    answer: string;
}

export interface ShiftDocument extends mongoose.Document {
    shiftId: string; // SH-000012
    clientId: string; // CL-…
    /** The task this shift is attached to; null = a standalone shift with its own goals, notes and rates. */
    taskId?: string | null;
    /** The recurring pattern this shift came from, if any. */
    seriesId?: string | null;
    /** The calendar day (business timezone) the shift starts on: YYYY-MM-DD. */
    date: string;
    shiftStart: Date;
    shiftEnd: Date;
    /** Staff IDs of the caregivers who work (and clock in to) this shift. */
    caregiverIds: string[];
    /** Staff IDs kept informed: the client's other caregivers, a coordinator. */
    followerIds: string[];
    title?: string;
    notes?: string;
    /** Daily goals / ADLs to tick off during the visit. */
    checklist: ShiftChecklistItem[];
    /** Hourly rates in cents; null = use the client / caregiver default. */
    billRateCents?: number | null;
    payRateCents?: number | null;
    billable: boolean;
    /** This shift may take a caregiver past 40 scheduled hours in a week (its task can allow it too). Off unless switched on. */
    overtimeAllowed: boolean;

    clockedInAt?: Date | null;
    clockedOutAt?: Date | null;
    /** The running time entry, while someone is clocked in. */
    openTimeEntryId?: string | null;

    verifiedAt?: Date | null;
    verifiedBy?: string | null;
    cancelledAt?: Date | null;
    cancelledBy?: string | null;
    cancelReason?: string | null;

    /** Set once billed; a billed shift is locked. */
    invoiceId?: string | null;
    /** True when edited on its own after being generated from a series. */
    detachedFromSeries?: boolean;
    createdBy?: string;
    updatedBy?: string;
}

const ChecklistSchema = new mongoose.Schema(
    {
        id: { type: String, required: true },
        description: { type: String, required: true, trim: true },
        kind: { type: String, enum: CHECKLIST_KINDS, default: 'check' },
        done: { type: Boolean, default: false },
        answer: { type: String, default: '' },
    },
    { _id: false },
);

const ShiftSchema = new mongoose.Schema<ShiftDocument>(
    {
        shiftId: { type: String, required: true, unique: true },
        clientId: { type: String, required: true, index: true },
        taskId: { type: String, default: null, index: true },
        seriesId: { type: String, default: null },
        date: { type: String, required: true },
        shiftStart: { type: Date, required: true, index: true },
        shiftEnd: { type: Date, required: true },
        caregiverIds: { type: [String], default: [], index: true },
        followerIds: { type: [String], default: [] },
        title: { type: String, trim: true },
        notes: { type: String },
        checklist: { type: [ChecklistSchema], default: [] },
        billRateCents: { type: Number, default: null },
        payRateCents: { type: Number, default: null },
        billable: { type: Boolean, default: true },
        overtimeAllowed: { type: Boolean, default: false },
        clockedInAt: { type: Date, default: null },
        clockedOutAt: { type: Date, default: null },
        openTimeEntryId: { type: String, default: null },
        verifiedAt: { type: Date, default: null },
        verifiedBy: { type: String, default: null },
        cancelledAt: { type: Date, default: null },
        cancelledBy: { type: String, default: null },
        cancelReason: { type: String, default: null },
        invoiceId: { type: String, default: null },
        detachedFromSeries: { type: Boolean, default: false },
        createdBy: { type: String },
        updatedBy: { type: String },
    },
    { timestamps: true },
);

// The schedule and payroll read shifts by day.
ShiftSchema.index({ date: 1 });

// A series produces at most one shift per day; makes generation safe to re-run.
ShiftSchema.index(
    { seriesId: 1, date: 1 },
    { unique: true, partialFilterExpression: { seriesId: { $type: 'string' } } },
);

export default defineModel<ShiftDocument>('Shift', ShiftSchema);
