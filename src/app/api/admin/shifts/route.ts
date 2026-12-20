import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse, readJson } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import { createShift, listShifts } from '@/lib/scheduling/shiftService';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/shifts?from=YYYY-MM-DD&to=YYYY-MM-DD[&clientId=][&caregiverId=]
 * Shifts starting on a day in the range, each with its derived status, hours
 * and late flags. Recurring shifts are generated as far as `to` on the way.
 */
export async function GET(request: Request) {
    try {
        await requirePermission('schedule', 'view');
        const q = new URL(request.url).searchParams;
        await dbConnect();
        return NextResponse.json(await listShifts({
            from: q.get('from') || '',
            to: q.get('to') || '',
            clientId: q.get('clientId') || undefined,
            caregiverId: q.get('caregiverId') || undefined,
        }));
    } catch (err) {
        return errorResponse(err, 'Shifts');
    }
}

/**
 * POST /api/admin/shifts
 * { clientId, date, startTime, endTime, caregiverIds?, followerIds?, title?, notes?,
 *   checklist?, billRateCents?, payRateCents?, billable?, allowOvertime?, allowDoubleBooking? }
 * Times are wall-clock in the business timezone; an end at or before the start
 * means the next day. Answers 409 (code `overtime` / `double_booked`, with the
 * details) until the caller confirms with the matching allow flag.
 */
export async function POST(request: Request) {
    try {
        const by = await requirePermission('schedule', 'create');
        await dbConnect();
        return NextResponse.json(await createShift(await readJson(request), by), { status: 201 });
    } catch (err) {
        return errorResponse(err, 'Shifts');
    }
}
