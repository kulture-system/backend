import mongoose from 'mongoose';
import { PerfexRefSchema, type PerfexRef } from '@/models/Contract';

/**
 * Client — a person receiving care, or a facility unit being staffed, at one
 * service location. Shifts are scheduled for a Client; a Client is billed
 * under one Contract. The Perfex equivalent is a "project".
 */
export type ClientStatus = 'not_started' | 'active' | 'on_hold' | 'finished';

export interface ClientDocument extends mongoose.Document {
    clientId: string; // CL-000012
    name: string;
    contractId: string; // CN-…
    status: ClientStatus;
    phone?: string;
    /** Service location — where caregivers clock in. */
    address?: string;
    city?: string;
    state?: string;
    zip?: string;
    lat?: number | null;
    lng?: number | null;
    /** Clock-in is allowed within this many metres of lat/lng. */
    geofenceRadiusM?: number | null;
    /** Free text as written by the office, e.g. "Mon, Wed, Fri". */
    schedule?: string;
    preferredCaregiver?: string;
    authorizedHours?: number | null;
    authorizationNumber?: string;
    serviceCode?: string;
    careNotes?: string;
    startDate?: string | null; // YYYY-MM-DD
    endDate?: string | null;
    /** Default hourly bill rate in cents; a shift may override it. */
    billRateCents?: number | null;
    pinned?: boolean;
    perfexRef?: PerfexRef;
}

const ClientSchema = new mongoose.Schema<ClientDocument>(
    {
        clientId: { type: String, required: true, unique: true },
        name: { type: String, required: true, trim: true },
        contractId: { type: String, required: true, index: true },
        status: { type: String, enum: ['not_started', 'active', 'on_hold', 'finished'], default: 'active' },
        phone: { type: String, trim: true },
        address: { type: String, trim: true },
        city: { type: String, trim: true },
        state: { type: String, trim: true },
        zip: { type: String, trim: true },
        lat: { type: Number, default: null },
        lng: { type: Number, default: null },
        geofenceRadiusM: { type: Number, default: null },
        schedule: { type: String },
        preferredCaregiver: { type: String },
        authorizedHours: { type: Number, default: null },
        authorizationNumber: { type: String },
        serviceCode: { type: String },
        careNotes: { type: String },
        startDate: { type: String, default: null },
        endDate: { type: String, default: null },
        billRateCents: { type: Number, default: null },
        pinned: { type: Boolean, default: false },
        perfexRef: { type: PerfexRefSchema, default: undefined },
    },
    { timestamps: true },
);

ClientSchema.index({ 'perfexRef.id': 1 }, { unique: true, sparse: true });

export default (mongoose.models.Client as mongoose.Model<ClientDocument>)
    || mongoose.model<ClientDocument>('Client', ClientSchema);
