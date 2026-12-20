import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import { listShiftAlerts } from '@/lib/alertService';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/alerts → { alerts, counts, total } — shifts needing attention
 * now: not clocked in, not clocked out, missed (last 24 h), unassigned (next 24 h).
 */
export async function GET() {
    try {
        await requirePermission('schedule', 'view');
        return NextResponse.json(await listShiftAlerts());
    } catch (err) {
        return errorResponse(err, 'Alerts');
    }
}
