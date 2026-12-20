import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse, readJson } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import { updateSeries } from '@/lib/scheduling/shiftService';

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/admin/shift-series/:id
 * { effectiveFrom?: YYYY-MM-DD (default today), ...fields to change }  — "this and following"
 * { action: 'end', effectiveFrom? }                                    — stop the pattern
 * Shifts before effectiveFrom, and later ones that were started, invoiced or
 * changed individually, are left untouched.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const by = await requirePermission('schedule', 'edit');
        const { id } = await params;
        await dbConnect();
        return NextResponse.json(await updateSeries(id, await readJson(request), by));
    } catch (err) {
        return errorResponse(err, 'Shift Series');
    }
}
