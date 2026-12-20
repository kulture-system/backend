import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import Staff from '@/models/Staff';
import { requireFullAccess } from '@/lib/access';
import { errorResponse } from '@/lib/adminApi';

export const dynamic = 'force-dynamic';

/**
 * GET /api/staff/auth-status
 * staffid → { emailVerified, hasPassword }: whether each person has set up the
 * mobile app. Administrators only. The password hash is read to answer
 * "has one", and is not sent.
 */
export async function GET() {
    try {
        await requireFullAccess();
        await dbConnect();
        const staff = await Staff.find({}, { staffid: 1, emailVerified: 1, passwordHash: 1, _id: 0 }).lean();
        const data = Object.fromEntries(staff.map((s) => [String(s.staffid), { emailVerified: !!s.emailVerified, hasPassword: !!s.passwordHash }]));
        return NextResponse.json({ success: true, data });
    } catch (err) {
        return errorResponse(err, 'Staff app status');
    }
}
