/**
 * The shifts that need attention right now: nobody clocked in, still clocked
 * in long after the end, missed, or about to start with no caregiver. Worked
 * out from the schedule each time it is asked for, so there is nothing to keep
 * in sync and nothing to clear: an alert goes away when its cause does.
 */
import Shift from '@/models/Shift';
import Client from '@/models/Client';
import Staff from '@/models/Staff';
import { getBusinessTimezone } from '@/lib/scheduling/shiftService';
import { toZonedParts } from '@/lib/scheduling/time';
import { ALERT_ORDER, alertText, shiftAlert, type AlertKind } from '@/lib/scheduling/alerts';

type Obj = Record<string, unknown>;
const HOUR = 3_600_000;

function clockLabel(date: Date, tz: string): string {
    const p = toZonedParts(date, tz);
    return `${p.hour % 12 || 12}:${String(p.minute).padStart(2, '0')} ${p.hour < 12 ? 'AM' : 'PM'}`;
}

export async function listShiftAlerts(now: Date = new Date()) {
    const tz = await getBusinessTimezone();
    const shifts = (await Shift.find({
        cancelledAt: null,
        $or: [
            { shiftStart: { $lte: new Date(now.getTime() + 24 * HOUR) }, shiftEnd: { $gte: new Date(now.getTime() - 24 * HOUR) } },
            { openTimeEntryId: { $ne: null } }, // a timer left running, however long ago
        ],
    }).select('shiftId clientId date title shiftStart shiftEnd caregiverIds clockedInAt clockedOutAt openTimeEntryId verifiedAt').lean()) as unknown as Obj[];

    const flagged = shifts
        .map((s) => ({
            s,
            alert: shiftAlert({
                shiftStart: s.shiftStart as Date, shiftEnd: s.shiftEnd as Date, caregiverCount: (s.caregiverIds as string[]).length,
                clockedInAt: s.clockedInAt as Date | null, clockedOutAt: s.clockedOutAt as Date | null,
                verifiedAt: s.verifiedAt as Date | null, hasOpenTimer: !!s.openTimeEntryId,
            }, now),
        }))
        .filter((x) => x.alert);
    const none = Object.fromEntries(ALERT_ORDER.map((k) => [k, 0])) as Record<AlertKind, number>;
    if (flagged.length === 0) return { alerts: [], counts: none, total: 0, timezone: tz };

    const [clients, staff] = await Promise.all([
        Client.find({ clientId: { $in: [...new Set(flagged.map((x) => String(x.s.clientId)))] } }).select('clientId name phone').lean() as unknown as Promise<Obj[]>,
        Staff.find({ staffid: { $in: [...new Set(flagged.flatMap((x) => x.s.caregiverIds as string[]))] } }).select('staffid firstname lastname phonenumber').lean() as unknown as Promise<Obj[]>,
    ]);
    const clientById = new Map(clients.map((c) => [String(c.clientId), c]));
    const staffById = new Map(staff.map((p) => [String(p.staffid), p]));

    const alerts = flagged.map(({ s, alert }) => {
        const client = clientById.get(String(s.clientId));
        return {
            kind: alert!.kind as AlertKind,
            minutes: alert!.minutes,
            text: alertText(alert!),
            shiftId: String(s.shiftId),
            title: String(s.title ?? ''),
            date: String(s.date),
            time: `${clockLabel(s.shiftStart as Date, tz)} – ${clockLabel(s.shiftEnd as Date, tz)}`,
            clientName: String(client?.name ?? s.clientId),
            clientPhone: String(client?.phone ?? ''),
            caregivers: (s.caregiverIds as string[]).map((id) => {
                const p = staffById.get(String(id));
                return { name: `${p?.firstname ?? ''} ${p?.lastname ?? ''}`.trim() || `Staff ${id}`, phone: String(p?.phonenumber ?? '') };
            }),
        };
    }).sort((a, b) => ALERT_ORDER.indexOf(a.kind) - ALERT_ORDER.indexOf(b.kind) || a.date.localeCompare(b.date) || a.time.localeCompare(b.time));

    const counts = Object.fromEntries(ALERT_ORDER.map((k) => [k, alerts.filter((a) => a.kind === k).length])) as Record<AlertKind, number>;
    return { alerts, counts, total: alerts.length, timezone: tz };
}
