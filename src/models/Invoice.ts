import mongoose from 'mongoose';
import type { InvoiceBasis, InvoiceGrouping, InvoiceItem, InvoiceLine } from '@/lib/billing/invoice';

/**
 * Invoice — bills one Contract for the approved time worked for one Client
 * in a period. The app's own record (Perfex invoices are not mirrored).
 *
 * Lines are how the invoice reads; `items` are the time entries actually
 * billed. Status is derived from payments / sentAt / voidedAt, never stored
 * (see `invoiceStatus`). Invoices are voided, not deleted.
 */
export interface InvoicePayment {
    paymentId: string;
    date: string; // YYYY-MM-DD
    amountCents: number;
    method?: string;
    reference?: string;
    note?: string;
    by: string;
    at: Date;
}

/** Name and address as they were when the invoice was made. */
export interface InvoiceParty {
    id: string;
    name: string;
    email?: string;
    phone?: string;
    address?: string;
    city?: string;
    state?: string;
    zip?: string;
}

export interface InvoiceDocument extends mongoose.Document {
    invoiceId: string; // INV-000012 — also the invoice number
    contractId: string;
    clientId: string;
    billTo: InvoiceParty;
    client: InvoiceParty;
    periodFrom: string;
    periodTo: string;
    issueDate: string;
    dueDate: string;
    basis: InvoiceBasis;
    grouping: InvoiceGrouping;
    includeNotes: boolean;
    lines: InvoiceLine[];
    items: InvoiceItem[];
    shiftIds: string[];
    totalHours: number;
    totalCents: number;
    paidCents: number;
    payments: InvoicePayment[];
    authorizationNumber?: string;
    saleAgent?: string;
    /** Printed on the invoice. */
    clientNote?: string;
    terms?: string;
    /** For the office only; never printed. */
    adminNote?: string;
    sentAt?: Date | null;
    sentTo?: string | null;
    voidedAt?: Date | null;
    voidedBy?: string | null;
    voidReason?: string | null;
    createdBy: string;
    updatedBy?: string;
}

const Party = new mongoose.Schema(
    { id: String, name: String, email: String, phone: String, address: String, city: String, state: String, zip: String },
    { _id: false },
);

const InvoiceSchema = new mongoose.Schema<InvoiceDocument>(
    {
        invoiceId: { type: String, required: true, unique: true },
        contractId: { type: String, required: true, index: true },
        clientId: { type: String, required: true, index: true },
        billTo: { type: Party, required: true },
        client: { type: Party, required: true },
        periodFrom: { type: String, required: true },
        periodTo: { type: String, required: true },
        issueDate: { type: String, required: true, index: true },
        dueDate: { type: String, required: true },
        basis: { type: String, enum: ['clocked', 'scheduled'], required: true },
        grouping: { type: String, enum: ['single', 'task', 'shift', 'entry'], required: true },
        includeNotes: { type: Boolean, default: false },
        lines: { type: [new mongoose.Schema({ description: String, detail: String, hours: Number, rateCents: { type: Number, default: null }, amountCents: Number }, { _id: false })], default: [] },
        items: { type: [new mongoose.Schema({ timeEntryId: String, shiftId: String, staffId: String, date: String, hours: Number, rateCents: Number, amountCents: Number }, { _id: false })], default: [] },
        shiftIds: { type: [String], default: [] },
        totalHours: { type: Number, default: 0 },
        totalCents: { type: Number, required: true },
        paidCents: { type: Number, default: 0 },
        payments: {
            type: [new mongoose.Schema({ paymentId: String, date: String, amountCents: Number, method: String, reference: String, note: String, by: String, at: Date }, { _id: false })],
            default: [],
        },
        authorizationNumber: { type: String, trim: true },
        saleAgent: { type: String, trim: true },
        clientNote: { type: String },
        terms: { type: String },
        adminNote: { type: String },
        sentAt: { type: Date, default: null },
        sentTo: { type: String, default: null },
        voidedAt: { type: Date, default: null },
        voidedBy: { type: String, default: null },
        voidReason: { type: String, default: null },
        createdBy: { type: String, required: true },
        updatedBy: { type: String },
    },
    { timestamps: true },
);

export default (mongoose.models.Invoice as mongoose.Model<InvoiceDocument>)
    || mongoose.model<InvoiceDocument>('Invoice', InvoiceSchema);
