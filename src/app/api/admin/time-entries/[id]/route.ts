import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse, readJson } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import { editTimeEntry, getCareReport, unapproveTimeEntry } from '@/lib/timeEntryService';

export const dynamic = 'force-dynamic';

/** GET /api/admin/time-entries/:id — the care report filed at clock-out, with where the caregiver clocked in. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        await requirePermission('timesheets', 'view');
        await dbConnect();
        return NextResponse.json(await getCareReport(id));
    } catch (err) {
        return errorResponse(err, 'Time entries');
    }
}

/**
 * PATCH /api/admin/time-entries/:id
 *   { action: 'unapprove' }           — take back an approval
 *   { startAt, endAt, reason }        — correct the times (business-timezone 'YYYY-MM-DDTHH:mm')
 * Time entries are never deleted.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const body = await readJson(request);
        // Taking back an approval belongs to whoever may approve; changing times is its own permission.
        const by = await requirePermission('timesheets', body.action === 'unapprove' ? 'approve' : 'edit');
        await dbConnect();
        return NextResponse.json(body.action === 'unapprove' ? await unapproveTimeEntry(id, by) : await editTimeEntry(id, body, by));
    } catch (err) {
        return errorResponse(err, 'Time entries');
    }
}
