import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { adminEmail, errorResponse, readJson, unauthorized } from '@/lib/adminApi';
import { listClients, createClient } from '@/lib/clientService';

export const dynamic = 'force-dynamic';

/** GET /api/admin/clients — the app's own Client records (not the Perfex mirror). */
export async function GET(request: Request) {
    try {
        if (!(await adminEmail())) return unauthorized();
        await dbConnect();
        return NextResponse.json({ clients: await listClients({ contractId: new URL(request.url).searchParams.get('contractId') || undefined, status: new URL(request.url).searchParams.get('status') || undefined }) });
    } catch (err) {
        return errorResponse(err, 'Client');
    }
}

/** POST /api/admin/clients — create a Client. */
export async function POST(request: Request) {
    try {
        if (!(await adminEmail())) return unauthorized();
        await dbConnect();
        return NextResponse.json(await createClient(await readJson(request)), { status: 201 });
    } catch (err) {
        return errorResponse(err, 'Client');
    }
}
