/** A contract and a client as the admin API returns them, and how a client's status reads on screen. */

export interface Contract {
    contractId: string; name: string; phone?: string; email?: string; address?: string; city?: string; state?: string; zip?: string;
    active: boolean; invoiceTerms?: string; notes?: string; perfexRef?: { id: string };
}
export interface Client {
    clientId: string; name: string; contractId: string; status: string; phone?: string; address?: string; city?: string; state?: string; zip?: string;
    lat?: number | null; lng?: number | null; geofenceRadiusM?: number | null; schedule?: string; preferredCaregiver?: string;
    authorizedHours?: number | null; authorizationNumber?: string; careNotes?: string; billRateCents?: number | null; pinned?: boolean;
    perfexRef?: { id: string };
}

export const CLIENT_STATUS: Record<string, string> = { not_started: "Not started", active: "Active", on_hold: "On hold", finished: "Finished" };
export const CLIENT_STATUS_PILL: Record<string, string> = { active: "crm-pill--green", on_hold: "crm-pill--amber", not_started: "crm-pill--blue", finished: "" };

/** The radius used when a client has coordinates but no radius of its own (the server's default). */
export const DEFAULT_RADIUS_M = 50;
