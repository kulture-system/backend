import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { adminEmail, errorResponse, readJson, unauthorized } from '@/lib/adminApi';
import { updateTask } from '@/lib/taskService';

export const dynamic = 'force-dynamic';

/** PATCH /api/admin/care-tasks/:id — edit a task. There is no delete; set active: false. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const by = await adminEmail();
        if (!by) return unauthorized();
        const { id } = await params;
        await dbConnect();
        return NextResponse.json(await updateTask(id, await readJson(request), by));
    } catch (err) {
        return errorResponse(err, 'Task');
    }
}
