import mongoose from 'mongoose';

/**
 * TimeEntry — one clock-in / clock-out by one caregiver on one Shift. The
 * app's own record; Perfex "timesheets" keep syncing into `timesheets`.
 */
export interface TimeEntryDocument extends mongoose.Document {
    timeEntryId: string; // TE-000012
    shiftId: string;
    clientId: string;
    staffId: string;
    startAt: Date;
    endAt?: Date | null;
    note?: string;
    /** Where the punches happened, when the device reported it. */
    startLat?: number | null;
    startLng?: number | null;
    endLat?: number | null;
    endLng?: number | null;
    lateIn: boolean;
    lateOut: boolean;
    /** Set when an admin corrected the times; the reason is required. */
    editedBy?: string | null;
    editReason?: string | null;
    approvedAt?: Date | null;
    approvedBy?: string | null;
    payrollRunId?: string | null;
}

const TimeEntrySchema = new mongoose.Schema<TimeEntryDocument>(
    {
        timeEntryId: { type: String, required: true, unique: true },
        shiftId: { type: String, required: true, index: true },
        clientId: { type: String, required: true, index: true },
        staffId: { type: String, required: true, index: true },
        startAt: { type: Date, required: true },
        endAt: { type: Date, default: null },
        note: { type: String },
        startLat: { type: Number, default: null },
        startLng: { type: Number, default: null },
        endLat: { type: Number, default: null },
        endLng: { type: Number, default: null },
        lateIn: { type: Boolean, default: false },
        lateOut: { type: Boolean, default: false },
        editedBy: { type: String, default: null },
        editReason: { type: String, default: null },
        approvedAt: { type: Date, default: null },
        approvedBy: { type: String, default: null },
        payrollRunId: { type: String, default: null },
    },
    { timestamps: true },
);

// A caregiver can have only one running timer at a time. The index is named:
// left to the default it would be `staffId_1`, the same as the plain index on
// that field above, and MongoDB would refuse to create it.
TimeEntrySchema.index(
    { staffId: 1 },
    { name: 'one_running_timer_per_staff', unique: true, partialFilterExpression: { endAt: null } },
);

export default (mongoose.models.TimeEntry as mongoose.Model<TimeEntryDocument>)
    || mongoose.model<TimeEntryDocument>('TimeEntry', TimeEntrySchema);
