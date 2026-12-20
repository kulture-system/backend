import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse, readJson } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import { approveTimeEntries } from '@/lib/timeEntryService';

export const dynamic = 'force-dynamic';

/** POST /api/admin/time-entries/approve { ids: [...] } → { approved, skipped } */
export async function POST(request: Request) {
    try {
        const by = await requirePermission('timesheets', 'approve');
        await dbConnect();
        return NextResponse.json(await approveTimeEntries((await readJson(request)).ids, by));
    } catch (err) {
        return errorResponse(err, 'Time entries');
    }
}
