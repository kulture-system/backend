import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { reconcileEmailKeyedCompliance } from '@/lib/documentHelpers';
import { refreshStaffComplianceStatus } from '@/lib/compliance';
import { PERFEX_RESOURCES, syncPerfexResources } from '@/lib/perfexSync';

/**
 * POST /api/sync/all — full Perfex → MongoDB sync.
 * Data groups the app owns are skipped (see `src/lib/dataOwner.ts`).
 */
export async function POST() {
    try {
        await dbConnect();

        // Sequential, in dependency order (staff, clients, then shifts).
        const syncResults = await syncPerfexResources(Object.keys(PERFEX_RESOURCES), 'Sync/All');

        const attempted = Object.values(syncResults).filter((r) => r.skipped !== 'app-owned');
        if (attempted.length > 0 && attempted.every((r) => r.error?.startsWith('Missing PERFEX_'))) {
            return NextResponse.json(
                { error: 'Missing PERFEX_ENDPOINT or PERFEX_ADMIN_TOKEN environment variables.' },
                { status: 500 }
            );
        }

        // Heal any accept-before-sync compliance data now that staff rows exist.
        let reconcile = null;
        try {
            reconcile = await reconcileEmailKeyedCompliance();
        } catch (err: any) {
            console.error('[Sync/All] Compliance reconcile failed:', err?.message || err);
        }

        // Refresh the denormalized compliance sort keys on every staff — keeps the
        // "issues first" ordering fresh (incl. expiry drift + targeting changes) and
        // backfills any staff added by this sync.
        try {
            const refreshed = await refreshStaffComplianceStatus();
            console.log(`[Sync/All] Refreshed compliance sort keys for ${refreshed} staff.`);
        } catch (err: any) {
            console.error('[Sync/All] Compliance status refresh failed:', err?.message || err);
        }

        return NextResponse.json({
            success: true,
            message: 'Synchronization process completed.',
            results: syncResults,
            reconcile
        });

    } catch (error: any) {
        console.error('[Sync/All] Fatal error:', error);
        return NextResponse.json(
            { error: 'Internal Server Error', details: error.message },
            { status: 500 }
        );
    }
}
