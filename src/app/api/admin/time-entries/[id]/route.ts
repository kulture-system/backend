import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse, readJson } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import { editTimeEntry, unapproveTimeEntry } from '@/lib/timeEntryService';

export const dynamic = 'force-dynamic';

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
