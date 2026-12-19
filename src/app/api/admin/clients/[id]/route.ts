import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { adminEmail, errorResponse, readJson, unauthorized } from '@/lib/adminApi';
import { updateClient } from '@/lib/clientService';

export const dynamic = 'force-dynamic';

/** PATCH /api/admin/clients/:id — edit a Client. There is no delete. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        if (!(await adminEmail())) return unauthorized();
        const { id } = await params;
        await dbConnect();
        return NextResponse.json(await updateClient(id, await readJson(request)));
    } catch (err) {
        return errorResponse(err, 'Client');
    }
}
