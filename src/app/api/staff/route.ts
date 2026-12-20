import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import Staff from '@/models/Staff';
import { AccessError, currentAccess } from '@/lib/access';
import { errorResponse } from '@/lib/adminApi';
import { canAny, type Need } from '@/lib/permissions';
import { staffRef } from '@/lib/staffRef';
import { STAFF_NAME_FIELDS, STAFF_PROFILE_FIELDS } from '@/lib/staffView';

export const dynamic = 'force-dynamic';

/** Screens that put caregiver names beside shifts and hours. */
const NEEDS_NAMES: Need[] = [['schedule', 'view'], ['timesheets', 'view'], ['payroll', 'view']];

/**
 * GET /api/staff
 * The staff list, from the local copy of Perfex. Administrators get each
 * person's profile fields; roles that only schedule or review hours get names.
 * Every row carries the reference (lib/staffRef) that addresses the person in
 * URLs. Sign-in secrets are never sent.
 */
export async function GET() {
    try {
        const access = await currentAccess();
        if (!access) throw new AccessError(401, 'unauthorized', 'Unauthorized');
        if (!access.fullAccess && !canAny(access.permissions, NEEDS_NAMES)) {
            throw new AccessError(403, 'forbidden', `Your role (${access.roleName}) cannot list staff.`);
        }
        await dbConnect();
        const staff = await Staff.find({}).select(access.fullAccess ? STAFF_PROFILE_FIELDS : STAFF_NAME_FIELDS).lean();
        return NextResponse.json(staff.map((s) => ({ ...s, ref: staffRef(s.staffid) })));
    } catch (err) {
        return errorResponse(err, 'Staff');
    }
}
