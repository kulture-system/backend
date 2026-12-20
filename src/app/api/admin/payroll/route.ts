import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { adminEmail, errorResponse, unauthorized } from '@/lib/adminApi';
import { previewPayroll } from '@/lib/billing/payrollService';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/payroll?from&to → what finalizing this pay period would pay:
 * { from, to, rows (per caregiver), items (per time entry), totals, leftOut }. Changes nothing.
 */
export async function GET(request: Request) {
    try {
        if (!(await adminEmail())) return unauthorized();
        const q = new URL(request.url).searchParams;
        await dbConnect();
        return NextResponse.json(await previewPayroll({ from: q.get('from'), to: q.get('to') }));
    } catch (err) {
        return errorResponse(err, 'Payroll');
    }
}
