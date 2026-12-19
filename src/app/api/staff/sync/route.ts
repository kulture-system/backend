import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { reconcileEmailKeyedCompliance } from '@/lib/documentHelpers';
import { getPerfexCredentials, syncPerfexResources } from '@/lib/perfexSync';

/**
 * POST /api/staff/sync — staff-only Perfex sync, then compliance key reconcile.
 * A no-op (reported as such) once the app owns staff data.
 */
export async function POST() {
    try {
        if (!getPerfexCredentials()) {
            return NextResponse.json(
                { error: 'Missing PERFEX_ENDPOINT or PERFEX_ADMIN_TOKEN environment variables.' },
                { status: 500 }
            );
        }

        await dbConnect();

        const { staffs: result } = await syncPerfexResources(['staffs'], 'Staff Sync');

        if (result.skipped === 'app-owned') {
            return NextResponse.json({ success: true, skipped: true, message: result.message });
        }
        if (result.error) {
            return NextResponse.json({ error: 'Internal Server Error', details: result.error }, { status: 500 });
        }
        if (!result.synced) {
            if (result.partialFetch) {
                return NextResponse.json(
                    { error: `Failed to fetch staff from Perfex: ${result.message}` },
                    { status: 502 }
                );
            }
            return NextResponse.json({ message: 'No staff data found in Perfex to sync.' });
        }

        // Heal any accept-before-sync data now that staff rows exist.
        const reconcile = await reconcileEmailKeyedCompliance();

        return NextResponse.json({
            success: true,
            message: 'Staff data synchronized successfully',
            matchedCount: result.matched,
            modifiedCount: result.modified,
            upsertedCount: result.upserted,
            unchanged: result.unchanged,
            deletedCount: result.deleted,
            reconcile
        });

    } catch (error: any) {
        console.error('Error syncing staff:', error);
        return NextResponse.json(
            { error: 'Internal Server Error', details: error.message },
            { status: 500 }
        );
    }
}
