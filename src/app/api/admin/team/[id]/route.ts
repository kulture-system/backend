import { NextResponse } from 'next/server';
import { errorResponse, readJson } from '@/lib/adminApi';
import { AccessError, currentAccess, requirePermission } from '@/lib/access';
import { setUserRole } from '@/lib/roleService';

export const dynamic = 'force-dynamic';

/** PATCH /api/admin/team/:id { role } — give a person a different role. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        await requirePermission('team', 'edit');
        const actor = await currentAccess();
        if (!actor) throw new AccessError(401, 'unauthorized', 'Unauthorized');
        const { id } = await params;
        const body = await readJson(request);
        return NextResponse.json({ user: await setUserRole(id, body.role, actor) });
    } catch (err) {
        return errorResponse(err, 'Users');
    }
}
