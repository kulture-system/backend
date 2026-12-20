import { NextResponse } from 'next/server';
import { errorResponse, readJson } from '@/lib/adminApi';
import { AccessError, currentAccess, requirePermission } from '@/lib/access';
import { updateRole } from '@/lib/roleService';

export const dynamic = 'force-dynamic';

/** PATCH /api/admin/roles/:key { name?, description?, permissions? } — built-in roles cannot be changed. */
export async function PATCH(request: Request, { params }: { params: Promise<{ key: string }> }) {
    try {
        await requirePermission('team', 'edit');
        const actor = await currentAccess();
        if (!actor) throw new AccessError(401, 'unauthorized', 'Unauthorized');
        const { key } = await params;
        return NextResponse.json({ role: await updateRole(key, await readJson(request), actor) });
    } catch (err) {
        return errorResponse(err, 'Roles');
    }
}
