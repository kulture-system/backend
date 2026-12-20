import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse, readJson } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import { createPayrollRun, listPayrollRuns } from '@/lib/billing/payrollService';

export const dynamic = 'force-dynamic';

/** GET /api/admin/payroll/runs → { runs } (totals only) */
export async function GET() {
    try {
        await requirePermission('payroll', 'view');
        await dbConnect();
        return NextResponse.json({ runs: await listPayrollRuns() });
    } catch (err) {
        return errorResponse(err, 'Payroll');
    }
}

/** POST /api/admin/payroll/runs { from, to } — finalize the pay period and lock its time entries. */
export async function POST(request: Request) {
    try {
        const by = await requirePermission('payroll', 'finalize');
        await dbConnect();
        return NextResponse.json({ run: await createPayrollRun(await readJson(request), by) }, { status: 201 });
    } catch (err) {
        return errorResponse(err, 'Payroll');
    }
}
