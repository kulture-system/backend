import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse, readJson } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import { updateContract } from '@/lib/clientService';

export const dynamic = 'force-dynamic';

/** PATCH /api/admin/contracts/:id — edit a Contract. There is no delete. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        await requirePermission('clients', 'edit');
        const { id } = await params;
        await dbConnect();
        return NextResponse.json(await updateContract(id, await readJson(request)));
    } catch (err) {
        return errorResponse(err, 'Contract');
    }
}
