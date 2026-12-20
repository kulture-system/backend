/**
 * Changing where one caregiver's phone gets its shifts from (see
 * `scheduling/shiftSource`), and saying what that change hides from them.
 *
 * The setting only changes what the phone lists and may start. It moves no
 * records: a visit that exists only in Perfex is not copied into the app, and
 * the other way round. So the answer spells out what the caregiver just
 * stopped seeing, for the office to re-create on the other side if needed.
 */
import Staff from '@/models/Staff';
import Shift from '@/models/Shift';
import Task from '@/models/perfex/Task';
import { RecordError } from '@/lib/clientService';
import { getBusinessTimezone } from '@/lib/scheduling/shiftService';
import { zonedDateKey } from '@/lib/scheduling/time';
import { isShiftSource, parseShiftSource, showsApp, showsPerfex, SHIFT_SOURCES, type ShiftSource } from '@/lib/scheduling/shiftSource';
import { openAppShiftId, openPerfexTaskId, perfexAssignedFilter } from '@/lib/mobileShiftService';

export interface ShiftSourceChange {
    staffId: string;
    shiftSource: ShiftSource;
    previous: ShiftSource;
    /** Upcoming work the caregiver no longer sees on their phone. */
    hidden: { perfexTasks: number; appShifts: number };
    /** A shift they are clocked in to on a list they are no longer on. It stays on their phone until they end it. */
    runningHidden: string | null;
}

export async function setShiftSource(staffId: string, value: unknown, by: string): Promise<ShiftSourceChange> {
    if (!isShiftSource(value)) {
        throw new RecordError(400, 'bad_input', `shiftSource must be one of: ${SHIFT_SOURCES.join(', ')}.`);
    }
    const before = (await Staff.findOneAndUpdate(
        { staffid: staffId },
        { $set: { shiftSource: value, shiftSourceChangedAt: new Date(), shiftSourceChangedBy: by } },
    ).select('shiftSource').lean()) as { shiftSource?: unknown } | null;
    if (!before) throw new RecordError(404, 'staff_not_found', `No staff member with ID ${staffId}.`);

    const previous = parseShiftSource(before.shiftSource);
    console.log(`[ShiftSource] staff ${staffId}: ${previous} → ${value} by ${by}`);

    const [perfexTasks, appShifts, runningHidden] = await Promise.all([
        showsPerfex(value) ? 0 : upcomingPerfexTasks(staffId),
        showsApp(value) ? 0 : upcomingAppShifts(staffId),
        showsApp(value) ? (showsPerfex(value) ? null : openPerfexTaskId(staffId)) : openAppShiftId(staffId),
    ]);
    return { staffId, shiftSource: value, previous, hidden: { perfexTasks, appShifts }, runningHidden };
}

/** Perfex tasks assigned to them, dated today or later, neither complete nor in progress (a running one stays listed). */
async function upcomingPerfexTasks(staffId: string): Promise<number> {
    const today = zonedDateKey(new Date(), await getBusinessTimezone());
    return Task.countDocuments({ $and: [perfexAssignedFilter(staffId), { status: { $nin: ['4', '5'] } }, { startdate: { $gte: today } }] });
}

/** App shifts assigned to them that have not started yet. */
function upcomingAppShifts(staffId: string): Promise<number> {
    return Shift.countDocuments({ caregiverIds: staffId, cancelledAt: null, shiftStart: { $gte: new Date() } });
}
