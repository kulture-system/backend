import mongoose from 'mongoose';
import { defineModel } from '@/models/defineModel';

/**
 * ShiftSeries — a recurring shift pattern ("Mon/Wed/Fri 10:00–17:30 for this
 * client"). Shifts are generated from it a few weeks ahead; each generated
 * shift is a normal Shift that can be changed or cancelled on its own.
 */
export interface ShiftSeriesDocument extends mongoose.Document {
    seriesId: string; // SS-000012
    clientId: string;
    /** The task every shift of this series is attached to, if any. */
    taskId?: string | null;
    title?: string;
    /** 0 = Sunday … 6 = Saturday */
    weekdays: number[];
    startTime: string; // HH:mm, business timezone
    endTime: string; // HH:mm; at or before startTime = ends next day
    intervalWeeks: number;
    startDate: string; // YYYY-MM-DD
    endDate?: string | null;
    caregiverIds: string[];
    followerIds: string[];
    checklist: string[];
    /** The checklist wordings answered in writing instead of ticked (see scheduling/checklist). */
    textItems: string[];
    notes?: string;
    billRateCents?: number | null;
    payRateCents?: number | null;
    billable: boolean;
    /** The shifts of this pattern may take a caregiver past 40 scheduled hours in a week. Off unless switched on. */
    overtimeAllowed: boolean;
    active: boolean;
    /** Shifts exist for every matching day up to and including this date. */
    generatedThrough?: string | null;
    createdBy?: string;
    updatedBy?: string;
}

const ShiftSeriesSchema = new mongoose.Schema<ShiftSeriesDocument>(
    {
        seriesId: { type: String, required: true, unique: true },
        clientId: { type: String, required: true, index: true },
        taskId: { type: String, default: null },
        title: { type: String, trim: true },
        weekdays: { type: [Number], required: true },
        startTime: { type: String, required: true },
        endTime: { type: String, required: true },
        intervalWeeks: { type: Number, default: 1 },
        startDate: { type: String, required: true },
        endDate: { type: String, default: null },
        caregiverIds: { type: [String], default: [] },
        followerIds: { type: [String], default: [] },
        checklist: { type: [String], default: [] },
        textItems: { type: [String], default: [] },
        notes: { type: String },
        billRateCents: { type: Number, default: null },
        payRateCents: { type: Number, default: null },
        billable: { type: Boolean, default: true },
        overtimeAllowed: { type: Boolean, default: false },
        active: { type: Boolean, default: true },
        generatedThrough: { type: String, default: null },
        createdBy: { type: String },
        updatedBy: { type: String },
    },
    { timestamps: true },
);

export default defineModel<ShiftSeriesDocument>('ShiftSeries', ShiftSeriesSchema);
