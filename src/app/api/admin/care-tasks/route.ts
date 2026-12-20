import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse, readJson } from '@/lib/adminApi';
import { requireAnyPermission, requirePermission } from '@/lib/access';
import { listTasks, createTask } from '@/lib/taskService';

export const dynamic = 'force-dynamic';

/** GET /api/admin/care-tasks?clientId=&active= — the app's own tasks (not the Perfex mirror). */
export async function GET(request: Request) {
    try {
        await requireAnyPermission([['tasks', 'view'], ['schedule', 'view']]);
        await dbConnect();
        const q = new URL(request.url).searchParams;
        const active = q.get('active');
        return NextResponse.json({
            tasks: await listTasks({ clientId: q.get('clientId') || undefined, active: active === null ? undefined : active !== 'false' }),
        });
    } catch (err) {
        return errorResponse(err, 'Task');
    }
}

/** POST /api/admin/care-tasks — create a task. */
export async function POST(request: Request) {
    try {
        const by = await requirePermission('tasks', 'create');
        await dbConnect();
        return NextResponse.json(await createTask(await readJson(request), by), { status: 201 });
    } catch (err) {
        return errorResponse(err, 'Task');
    }
}
