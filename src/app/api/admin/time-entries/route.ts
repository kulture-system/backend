import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import { listTimeEntries, type EntryStatusFilter } from '@/lib/timeEntryService';

export const dynamic = 'force-dynamic';

/** GET /api/admin/time-entries?from&to&staffId&clientId&status=pending|approved|all */
export async function GET(request: Request) {
    try {
        await requirePermission('timesheets', 'view');
        const q = new URL(request.url).searchParams;
        const status = q.get('status');
        await dbConnect();
        return NextResponse.json(await listTimeEntries({
            from: q.get('from') || undefined,
            to: q.get('to') || undefined,
            staffId: q.get('staffId') || undefined,
            clientId: q.get('clientId') || undefined,
            status: status === 'pending' || status === 'approved' ? (status as EntryStatusFilter) : 'all',
        }));
    } catch (err) {
        return errorResponse(err, 'Time entries');
    }
}
