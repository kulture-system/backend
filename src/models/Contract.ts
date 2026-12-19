import mongoose from 'mongoose';

/**
 * Contract — who is billed for care (a facility, an agency, a payer, or a
 * family). The app's own record; the Perfex equivalent is a "customer", which
 * keeps syncing into `customers` untouched. A Contract may have been imported
 * from a Perfex customer, in which case `perfexRef` says which one.
 */
export interface PerfexRef {
    /** The Perfex record this one was imported from. */
    id: string;
    /** Perfex's values (mapped to this model) as of the last import/refresh. */
    snapshot: Record<string, unknown>;
    importedAt: Date;
    refreshedAt: Date;
    by: string;
}

export interface ContractDocument extends mongoose.Document {
    contractId: string; // CN-000012
    name: string;
    phone?: string;
    email?: string;
    address?: string;
    city?: string;
    state?: string;
    zip?: string;
    active: boolean;
    /** Defaults copied onto invoices for this contract. */
    invoiceTerms?: string;
    invoiceClientNote?: string;
    invoiceAdminNote?: string;
    notes?: string;
    perfexRef?: PerfexRef;
}

export const PerfexRefSchema = new mongoose.Schema(
    {
        id: { type: String, required: true },
        snapshot: { type: mongoose.Schema.Types.Mixed, default: {} },
        importedAt: { type: Date },
        refreshedAt: { type: Date },
        by: { type: String },
    },
    { _id: false },
);

const ContractSchema = new mongoose.Schema<ContractDocument>(
    {
        contractId: { type: String, required: true, unique: true },
        name: { type: String, required: true, trim: true },
        phone: { type: String, trim: true },
        email: { type: String, trim: true },
        address: { type: String, trim: true },
        city: { type: String, trim: true },
        state: { type: String, trim: true },
        zip: { type: String, trim: true },
        active: { type: Boolean, default: true },
        invoiceTerms: { type: String },
        invoiceClientNote: { type: String },
        invoiceAdminNote: { type: String },
        notes: { type: String },
        perfexRef: { type: PerfexRefSchema, default: undefined },
    },
    { timestamps: true },
);

// One app record per Perfex customer.
ContractSchema.index({ 'perfexRef.id': 1 }, { unique: true, sparse: true });

export default (mongoose.models.Contract as mongoose.Model<ContractDocument>)
    || mongoose.model<ContractDocument>('Contract', ContractSchema);
