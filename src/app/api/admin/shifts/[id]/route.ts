import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { adminEmail, errorResponse, readJson, unauthorized } from '@/lib/adminApi';
import { updateShift } from '@/lib/scheduling/shiftService';

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/admin/shifts/:id
 * Any of the create fields, and/or { action: 'cancel' (+reason) | 'restore' |
 * 'verify' | 'unverify' }. To move a shift send date, startTime and endTime
 * together. Shifts are never deleted — cancel them instead.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const by = await adminEmail();
        if (!by) return unauthorized();
        const { id } = await params;
        await dbConnect();
        return NextResponse.json(await updateShift(id, await readJson(request), by));
    } catch (err) {
        return errorResponse(err, 'Shifts');
    }
}
