import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import dbConnect from '@/lib/mongoose';
import { getDataOwner, RESOURCE_GROUP } from '@/lib/dataOwner';
import { reconcileEmailKeyedCompliance } from '@/lib/documentHelpers';
import { refreshStaffComplianceStatus } from '@/lib/compliance';
import {
    applyImport, endpointFor, isImportType, listImportable, ImportError,
    type ImportAction, type ImportRequestItem,
} from '@/lib/perfexImport/service';

export const dynamic = 'force-dynamic';

const MAX_ITEMS = 200;
const ACTIONS: ImportAction[] = ['import', 'reconcile', 'link'];

async function adminEmail(): Promise<string | null> {
    const session = await getServerSession(authOptions);
    const role = session?.user?.role;
    if (role !== 'admin' && role !== 'superadmin') return null;
    return session?.user?.email || 'admin';
}

function fail(err: unknown) {
    if (err instanceof ImportError) {
        return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    console.error('[Perfex Import] Fatal:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
}

/**
 * GET /api/admin/perfex-import?type=customers|projects|tasks|staffs
 * Live list of what Perfex has, each marked new / in sync / changed /
 * possible duplicate against the app's records. Reads only.
 */
export async function GET(request: Request) {
    try {
        if (!(await adminEmail())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        const type = new URL(request.url).searchParams.get('type');
        if (!isImportType(type)) {
            return NextResponse.json({ error: 'type must be customers, projects, tasks or staffs.' }, { status: 400 });
        }
        await dbConnect();
        const [items, owner] = await Promise.all([listImportable(type), getDataOwner()]);
        // Contracts and Clients are the app's own records and are never touched
        // by the sync. Staff is the one shared record: while Perfex still owns
        // it the scheduled sync rewrites it, so choices made here do not stick
        // until staff ownership moves to the app.
        const group = RESOURCE_GROUP[endpointFor(type)];
        return NextResponse.json({
            type,
            items,
            ownership: { group, owner: type === 'staffs' ? owner[group] : 'app' },
        });
    } catch (err) {
        return fail(err);
    }
}

/**
 * POST /api/admin/perfex-import
 * { items: [{ type, perfexId, action: 'import'|'reconcile'|'link', linkTo?, choices? }] }
 * Each item is applied independently; an item with an unanswered conflict is
 * rejected (error.code = 'unresolved_conflicts') and nothing in it is written.
 */
export async function POST(request: Request) {
    try {
        const by = await adminEmail();
        if (!by) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

        const body = await request.json().catch(() => null);
        const raw = body?.items;
        if (!Array.isArray(raw) || raw.length === 0) {
            return NextResponse.json({ error: 'Provide a non-empty items array.' }, { status: 400 });
        }
        if (raw.length > MAX_ITEMS) {
            return NextResponse.json({ error: `At most ${MAX_ITEMS} items per request.` }, { status: 400 });
        }

        const items: ImportRequestItem[] = [];
        for (const it of raw) {
            const perfexId = it?.perfexId === undefined || it?.perfexId === null ? '' : String(it.perfexId);
            if (!isImportType(it?.type) || perfexId === '' || !ACTIONS.includes(it?.action)) {
                return NextResponse.json(
                    { error: 'Each item needs type, perfexId and action (import, reconcile or link).' },
                    { status: 400 }
                );
            }
            const choices = it.choices && typeof it.choices === 'object' && !Array.isArray(it.choices) ? it.choices : undefined;
            items.push({
                type: it.type,
                perfexId,
                action: it.action,
                linkTo: it.linkTo === undefined || it.linkTo === null ? undefined : String(it.linkTo),
                choices,
            });
        }

        await dbConnect();
        const results = await applyImport(items, by);

        // New or changed staff rows: heal email-keyed compliance data and refresh
        // the compliance sort keys, exactly as the sync does.
        if (results.some((r) => r.ok && r.type === 'staffs' && r.outcome !== 'unchanged')) {
            try {
                await reconcileEmailKeyedCompliance();
                await refreshStaffComplianceStatus();
            } catch (err) {
                console.error('[Perfex Import] Post-import compliance refresh failed:', err);
            }
        }

        const failed = results.filter((r) => !r.ok).length;
        return NextResponse.json({ success: failed === 0, applied: results.length - failed, failed, results });
    } catch (err) {
        return fail(err);
    }
}
