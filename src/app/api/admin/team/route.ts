import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import { listUsers } from '@/lib/roleService';

export const dynamic = 'force-dynamic';

/** GET /api/admin/team → { users } — the people who can sign in to the dashboard, with their role. */
export async function GET() {
    try {
        await requirePermission('team', 'view');
        return NextResponse.json({ users: await listUsers() });
    } catch (err) {
        return errorResponse(err, 'Users');
    }
}
