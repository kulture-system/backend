import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { adminEmail, errorResponse, readJson, unauthorized } from '@/lib/adminApi';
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
        const by = await adminEmail();
        if (!by) return unauthorized();
        const { id } = await params;
        const body = await readJson(request);
        await dbConnect();
        return NextResponse.json(body.action === 'unapprove' ? await unapproveTimeEntry(id, by) : await editTimeEntry(id, body, by));
    } catch (err) {
        return errorResponse(err, 'Time entries');
    }
}
