import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { getPerfexCredentials, syncPerfexResources } from '@/lib/perfexSync';

// Names callers use → Perfex endpoint names.
const NAME_TO_ENDPOINT: Record<string, string> = {
    tasks: 'tasks',
    timesheets: 'timesheets',
    staff: 'staffs',
    staffs: 'staffs',
    customers: 'customers',
    projects: 'projects',
};

/**
 * POST /api/sync/scoped  { resources: string[] }
 * Syncs only the named resources. Data groups the app owns are skipped.
 */
export async function POST(request: Request) {
    try {
        const body = await request.json();
        const resourcesToSync: string[] = body.resources || [];

        if (!Array.isArray(resourcesToSync) || resourcesToSync.length === 0) {
            return NextResponse.json({ error: 'Must provide an array of resources to sync.' }, { status: 400 });
        }

        if (!getPerfexCredentials()) {
            return NextResponse.json({ error: 'Missing CRM environment variables.' }, { status: 500 });
        }

        await dbConnect();

        const syncResults: Record<string, any> = {};
        for (const name of resourcesToSync) {
            const endpoint = NAME_TO_ENDPOINT[name];
            if (!endpoint) {
                syncResults[name] = { error: 'Unknown resource type.' };
                continue;
            }
            const res = await syncPerfexResources([endpoint], 'Scoped Sync');
            syncResults[name] = res[endpoint];
        }

        return NextResponse.json({
            success: true,
            results: syncResults
        });

    } catch (error: any) {
        console.error('[Scoped Sync] Fatal Error:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
