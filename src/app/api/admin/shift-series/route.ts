import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse, readJson } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import { createSeries, listSeries } from '@/lib/scheduling/shiftService';

export const dynamic = 'force-dynamic';

/** GET /api/admin/shift-series[?clientId=] — recurring shift patterns. */
export async function GET(request: Request) {
    try {
        await requirePermission('schedule', 'view');
        await dbConnect();
        const clientId = new URL(request.url).searchParams.get('clientId') || undefined;
        return NextResponse.json({ series: await listSeries(clientId) });
    } catch (err) {
        return errorResponse(err, 'Shift Series');
    }
}

/**
 * POST /api/admin/shift-series
 * { clientId, weekdays: [0-6], startTime, endTime, startDate, endDate?, intervalWeeks?,
 *   caregiverIds?, followerIds?, title?, notes?, checklist?: string[], billRateCents?,
 *   payRateCents?, billable?, allowOvertime?, allowDoubleBooking? }
 * Creates the pattern and its shifts for the next six weeks. The first six
 * weeks are checked for overtime and double-booking before anything is saved.
 */
export async function POST(request: Request) {
    try {
        const by = await requirePermission('schedule', 'create');
        await dbConnect();
        return NextResponse.json(await createSeries(await readJson(request), by), { status: 201 });
    } catch (err) {
        return errorResponse(err, 'Shift Series');
    }
}
