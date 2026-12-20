import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import Staff from '@/models/Staff';
import JobApplication from '@/models/JobApplication';
import JobPosition from '@/models/JobPosition';
import ApplicationForm from '@/models/ApplicationForm';
import { AccessError, currentAccess } from '@/lib/access';
import { errorResponse } from '@/lib/adminApi';
import { resolveStaffRef, staffRef } from '@/lib/staffRef';
import { STAFF_PROFILE_FIELDS } from '@/lib/staffView';

export const dynamic = 'force-dynamic';

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * GET /api/staff/:ref
 * One staff profile, addressed by its reference (see lib/staffRef), never by
 * the Perfex number. Administrators may open anyone; a signed-in person may
 * open the record that carries their own email.
 *
 * A reference that is wrong, a person who does not exist and a person the
 * caller may not see all get the same 404, so the answers cannot be used to
 * work out who is on the staff list.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const access = await currentAccess();
        if (!access) throw new AccessError(401, 'unauthorized', 'Unauthorized');

        const { id: ref } = await params;
        const staffId = resolveStaffRef(ref);
        await dbConnect();
        const staff = staffId ? await Staff.findOne({ staffid: staffId }).select(STAFF_PROFILE_FIELDS).lean() : null;

        const own = !!staff?.email && staff.email.trim().toLowerCase() === access.email.trim().toLowerCase();
        if (!staff || !(access.fullAccess || own)) throw new AccessError(404, 'not_found', 'Staff profile not found.');

        // Whether they have set up the mobile app. Read on its own so the hash never sits in the object that is sent.
        const hasPassword = !!(await Staff.exists({ staffid: staff.staffid, passwordHash: { $type: 'string', $ne: '' } }));

        // What the person wrote on their application replaces the Perfex custom fields, when there is one.
        let customfields = Array.isArray(staff.customfields) ? staff.customfields : [];
        if (staff.email) {
            const latestApplication = await JobApplication.findOne({ applicantEmail: { $regex: new RegExp(`^${escapeRegex(staff.email.trim())}$`, 'i') } })
                .sort({ createdAt: -1 })
                .lean();
            if (latestApplication) {
                const job = await JobPosition.findById(latestApplication.jobId).select('formId').lean();
                const form = job?.formId ? await ApplicationForm.findById(job.formId).select('customFields').lean() : null;
                const formFields = Array.isArray(form?.customFields) ? form.customFields : [];
                const values = latestApplication.customFieldValues as Map<string, unknown> | Record<string, unknown> | undefined;
                const submitted = formFields
                    .map((field: { name: string; label?: string }) => {
                        const raw = values instanceof Map ? values.get(field.name) : values?.[field.name];
                        if (raw === undefined || raw === null || raw === '') return null;
                        return { label: field.label || field.name, value: Array.isArray(raw) ? raw.join(', ') : String(raw) };
                    })
                    .filter(Boolean);
                if (submitted.length > 0) customfields = submitted;
            }
        }

        return NextResponse.json({ ...staff, customfields, hasPassword, ref: staffRef(staff.staffid) });
    } catch (err) {
        return errorResponse(err, 'Staff profile');
    }
}
