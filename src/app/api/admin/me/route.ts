import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/adminApi';
import { currentAccess } from '@/lib/access';

export const dynamic = 'force-dynamic';

/** GET /api/admin/me → the signed-in user's role and what it allows; the dashboard shapes its menu from this. */
export async function GET() {
    try {
        const access = await currentAccess();
        if (!access) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        const { email, name, roleKey, roleName, fullAccess, permissions } = access;
        return NextResponse.json({ email, name, roleKey, roleName, fullAccess, permissions });
    } catch (err) {
        return errorResponse(err, 'Access');
    }
}
