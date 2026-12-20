import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse, readJson } from '@/lib/adminApi';
import { AccessError, requirePermission } from '@/lib/access';
import { setShiftSource } from '@/lib/shiftSourceService';
import { resolveStaffRef } from '@/lib/staffRef';

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/admin/staff/:ref/shift-source  { shiftSource: 'perfex' | 'app' | 'both' }
 * The person is named by their sealed reference (lib/staffRef), not their staff number.
 * Where this caregiver's phone gets its shifts from. Takes effect the next
 * time their app refreshes; no app update is needed. Answers with what the
 * change hides from them (upcoming work on the list they left).
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ staffId: string }> }) {
    try {
        const by = await requirePermission('schedule', 'edit');
        const staffId = resolveStaffRef((await params).staffId);
        if (!staffId) throw new AccessError(404, 'staff_not_found', 'Staff member not found.');
        const body = await readJson(request);
        await dbConnect();
        return NextResponse.json(await setShiftSource(staffId, body.shiftSource, by));
    } catch (err) {
        return errorResponse(err, 'ShiftSource');
    }
}
