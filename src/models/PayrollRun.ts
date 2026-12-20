import mongoose from 'mongoose';
import type { PayItem, PayRow, PayrollDraft } from '@/lib/billing/payroll';

/**
 * PayrollRun — one finalized pay period. It keeps a snapshot of what each
 * caregiver was owed (so the export never changes afterwards) and stamps the
 * time entries it covers so they cannot be paid twice. Voiding releases them;
 * runs are never deleted.
 */
export interface PayrollRunDocument extends mongoose.Document {
    payrollRunId: string; // PR-000012
    from: string; // YYYY-MM-DD, business timezone
    to: string;
    rows: PayRow[];
    items: PayItem[];
    totals: PayrollDraft['totals'];
    /** What overtime hours were paid at when the run was finalized. */
    overtimeMultiplier: number;
    createdBy: string;
    voidedAt?: Date | null;
    voidedBy?: string | null;
    voidReason?: string | null;
    createdAt: Date;
}

const hours = { type: Number, default: 0 };
const cents = { type: Number, default: null };

const RowSchema = new mongoose.Schema<PayRow>(
    {
        staffId: { type: String, required: true }, staffName: { type: String, required: true }, entries: { type: Number, default: 0 },
        regularHours: hours, overtimeHours: hours, totalHours: hours, rateCents: cents, grossCents: { type: Number, default: 0 }, unratedHours: hours,
    },
    { _id: false },
);

const ItemSchema = new mongoose.Schema<PayItem>(
    {
        timeEntryId: { type: String, required: true }, staffId: { type: String, required: true }, shiftId: { type: String, required: true },
        clientName: { type: String, default: '' }, date: { type: String, required: true },
        regularHours: hours, overtimeHours: hours, rateCents: cents, grossCents: { type: Number, default: 0 },
    },
    { _id: false },
);

const PayrollRunSchema = new mongoose.Schema<PayrollRunDocument>(
    {
        payrollRunId: { type: String, required: true, unique: true },
        from: { type: String, required: true },
        to: { type: String, required: true },
        rows: { type: [RowSchema], default: [] },
        items: { type: [ItemSchema], default: [] },
        totals: { type: mongoose.Schema.Types.Mixed, required: true },
        overtimeMultiplier: { type: Number, default: 1.5 },
        createdBy: { type: String, required: true },
        voidedAt: { type: Date, default: null },
        voidedBy: { type: String, default: null },
        voidReason: { type: String, default: null },
    },
    { timestamps: true },
);

export default (mongoose.models.PayrollRun as mongoose.Model<PayrollRunDocument>)
    || mongoose.model<PayrollRunDocument>('PayrollRun', PayrollRunSchema);
