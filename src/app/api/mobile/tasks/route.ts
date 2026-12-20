import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import Task, { TaskDocument } from '@/models/perfex/Task';
import Project from '@/models/perfex/Project';
import jwt from 'jsonwebtoken';
import { countMobileShiftsFor, getShiftSource, mobileShiftsFor, perfexAssignedFilter, perfexRunningFilter } from '@/lib/mobileShiftService';
import { showsPerfex } from '@/lib/scheduling/shiftSource';

const JWT_SECRET = process.env.JWT_SECRET || 'fallback-dev-secret-please-change-in-prod';

export async function GET(req: Request) {
    try {
        // 1. Extract the JWT from the Authorization header
        const authHeader = req.headers.get('authorization');
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return NextResponse.json({ error: 'Unauthorized: Missing or invalid token' }, { status: 401 });
        }

        const token = authHeader.split(' ')[1];

        // 2. Verify the token and extract the staffid
        let decodedToken: any;
        try {
            decodedToken = jwt.verify(token, JWT_SECRET);
        } catch (err) {
            return NextResponse.json({ error: 'Unauthorized: Token is invalid or expired' }, { status: 401 });
        }

        const staffid = decodedToken.userid;
        if (!staffid) {
            return NextResponse.json({ error: 'Unauthorized: Token payload missing userid' }, { status: 401 });
        }

        const url = new URL(req.url);
        const startParam = parseInt(url.searchParams.get('start') || '0', 10);
        const lengthParam = parseInt(url.searchParams.get('length') || '25', 10);

        // 4. Connect to the database
        await dbConnect();

        // 5. Which lists this caregiver is on: Perfex tasks, the app's own
        // shifts, or both (set per caregiver on the Staff tab).
        const staffIdStr = String(staffid);
        const source = await getShiftSource(staffIdStr);

        // Perfex tasks assigned to this staff member. Someone who is not on
        // Perfex tasks still gets one they are clocked in to, so it can be ended.
        const query = showsPerfex(source) ? perfexAssignedFilter(staffIdStr) : perfexRunningFilter(staffIdStr);

        const totalTasks = await Task.countDocuments(query);

        // Sort: put status=5 (completed) tasks by most recently added/finished, active tasks by startdate.
        // We use a compound sort: status ascending (so "5" = completed is last in active view but fetched together)
        // then datefinished desc (for completed), then startdate desc (for active).
        // This ensures the page slice is useful regardless of which filter the user is on.
        const rawTasks = await Task.find(query)
            .sort({ datefinished: -1, startdate: -1, dateadded: -1 })
            .skip(startParam)
            .limit(lengthParam)
            .lean();

        // Hydrate Project Custom Fields
        // Perfex's native Tasks API does not include deep project custom fields (which hold GPS lat/lng)
        // We stitch them back in manually here before shipping the payload down to Mobile.
        const tasks = await Promise.all(rawTasks.map(async (task: any) => {
            if (task.project_data && task.project_data.id) {
                const proj = await Project.findOne({ id: task.project_data.id }).select('customfields').lean();
                if (proj && proj.customfields) {
                    task.project_data.customfields = proj.customfields;

                    // Explicitly hoist the address strings for mobile list rendering
                    const addressField = proj.customfields.find((f: any) => f.label?.toLowerCase().includes("address"));
                    const cityField = proj.customfields.find((f: any) => f.label?.toLowerCase().includes("city"));
                    const stateField = proj.customfields.find((f: any) => f.label?.toLowerCase().includes("state") || f.label?.toLowerCase() === "st");

                    task.project_data.extracted_address = addressField?.value || "";
                    task.project_data.extracted_city = cityField?.value || "";
                    task.project_data.extracted_state = stateField?.value || "";
                }
            }
            return task;
        }));

        // The app's own shifts (SH-…) for this caregiver, in the same shape,
        // ahead of the Perfex tasks. They ride on the first page only so
        // paging through Perfex tasks is unchanged; the total counts them on
        // every page, because the phone compares it with everything loaded so far.
        const appShifts = startParam === 0 ? await mobileShiftsFor(staffIdStr, source) : [];
        const appShiftCount = startParam === 0 ? appShifts.length : await countMobileShiftsFor(staffIdStr, source);
        tasks.unshift(...appShifts);

        return NextResponse.json({
            success: true,
            meta: {
                total: totalTasks + appShiftCount,
                start: startParam,
                length: lengthParam
            },
            count: tasks.length,
            data: tasks
        });

    } catch (error: any) {
        console.error('Error fetching contextual mobile tasks:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
