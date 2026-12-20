import { NextResponse } from 'next/server';
import { errorResponse, readJson } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import { createRole, listRoles } from '@/lib/roleService';

export const dynamic = 'force-dynamic';

/** GET /api/admin/roles → { roles } — built-in and custom, each with its permissions and how many people hold it. */
export async function GET() {
    try {
        await requirePermission('team', 'view');
        return NextResponse.json({ roles: await listRoles() });
    } catch (err) {
        return errorResponse(err, 'Roles');
    }
}

/** POST /api/admin/roles { name, description?, permissions: { resource: [actions] } } */
export async function POST(request: Request) {
    try {
        const by = await requirePermission('team', 'edit');
        return NextResponse.json({ role: await createRole(await readJson(request), by) }, { status: 201 });
    } catch (err) {
        return errorResponse(err, 'Roles');
    }
}
