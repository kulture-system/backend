import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { adminEmail, errorResponse, readJson, unauthorized } from '@/lib/adminApi';
import { listContracts, createContract } from '@/lib/clientService';

export const dynamic = 'force-dynamic';

/** GET /api/admin/contracts — the app's own Contract records (not the Perfex mirror). */
export async function GET() {
    try {
        if (!(await adminEmail())) return unauthorized();
        await dbConnect();
        return NextResponse.json({ contracts: await listContracts() });
    } catch (err) {
        return errorResponse(err, 'Contract');
    }
}

/** POST /api/admin/contracts — create a Contract. */
export async function POST(request: Request) {
    try {
        if (!(await adminEmail())) return unauthorized();
        await dbConnect();
        return NextResponse.json(await createContract(await readJson(request)), { status: 201 });
    } catch (err) {
        return errorResponse(err, 'Contract');
    }
}
