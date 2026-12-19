import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { adminEmail, errorResponse, readJson, unauthorized } from '@/lib/adminApi';
import { updateContract } from '@/lib/clientService';

export const dynamic = 'force-dynamic';

/** PATCH /api/admin/contracts/:id — edit a Contract. There is no delete. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        if (!(await adminEmail())) return unauthorized();
        const { id } = await params;
        await dbConnect();
        return NextResponse.json(await updateContract(id, await readJson(request)));
    } catch (err) {
        return errorResponse(err, 'Contract');
    }
}
