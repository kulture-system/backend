import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse, readJson } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import { getPayrollRun, voidPayrollRun } from '@/lib/billing/payrollService';

export const dynamic = 'force-dynamic';

/** GET /api/admin/payroll/runs/:id → { run } with its per-caregiver rows and per-entry items. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        await requirePermission('payroll', 'view');
        const { id } = await params;
        await dbConnect();
        return NextResponse.json({ run: await getPayrollRun(id) });
    } catch (err) {
        return errorResponse(err, 'Payroll');
    }
}

/** PATCH /api/admin/payroll/runs/:id { action: 'void', reason } — releases its time entries; runs are never deleted. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const by = await requirePermission('payroll', 'void');
        const { id } = await params;
        const body = await readJson(request);
        if (body.action !== 'void') return NextResponse.json({ error: "The only action is 'void'.", code: 'bad_input' }, { status: 400 });
        await dbConnect();
        return NextResponse.json({ run: await voidPayrollRun(id, body, by) });
    } catch (err) {
        return errorResponse(err, 'Payroll');
    }
}
