import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse, readJson } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import { updateClient } from '@/lib/clientService';

export const dynamic = 'force-dynamic';

/** PATCH /api/admin/clients/:id — edit a Client. There is no delete. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        await requirePermission('clients', 'edit');
        const { id } = await params;
        await dbConnect();
        return NextResponse.json(await updateClient(id, await readJson(request)));
    } catch (err) {
        return errorResponse(err, 'Client');
    }
}
