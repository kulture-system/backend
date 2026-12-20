import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse, readJson } from '@/lib/adminApi';
import { requireAnyPermission, requirePermission } from '@/lib/access';
import { listContracts, createContract } from '@/lib/clientService';

export const dynamic = 'force-dynamic';

/** GET /api/admin/contracts — the app's own Contract records (not the Perfex mirror). */
export async function GET() {
    try {
        await requireAnyPermission([['clients', 'view'], ['schedule', 'view'], ['timesheets', 'view'], ['invoices', 'view'], ['tasks', 'view']]);
        await dbConnect();
        return NextResponse.json({ contracts: await listContracts() });
    } catch (err) {
        return errorResponse(err, 'Contract');
    }
}

/** POST /api/admin/contracts — create a Contract. */
export async function POST(request: Request) {
    try {
        await requirePermission('clients', 'create');
        await dbConnect();
        return NextResponse.json(await createContract(await readJson(request)), { status: 201 });
    } catch (err) {
        return errorResponse(err, 'Contract');
    }
}
