/**
 * How an app Shift looks to the mobile app. Pure mapping, no database.
 *
 * The mobile app was built against Perfex tasks and timesheets. Rather than
 * teach it a second format, an app Shift is served in that same shape, so a
 * caregiver sees Perfex tasks and app shifts in one list while both systems
 * are in use. The ID tells them apart: `SH-…` is an app shift.
 */
import { toZonedParts } from './time.ts';
import { cleanAnswer } from './checklist.ts';
import { EARLY_CLOCK_IN_MINUTES, clockInOpensAt, isTooEarlyToClockIn } from './status.ts';

export const APP_SHIFT_ID = /^SH-/;
export const APP_TIME_ENTRY_ID = /^TE-/;

export const isAppShiftId = (id: unknown): boolean => APP_SHIFT_ID.test(String(id ?? ''));
export const isAppTimeEntryId = (id: unknown): boolean => APP_TIME_ENTRY_ID.test(String(id ?? ''));

export interface MobileEntry {
    timeEntryId: string;
    shiftId: string;
    staffId: string;
    startAt: Date;
    endAt?: Date | null;
    note?: string | null;
}

export interface MobileShift {
    shiftId: string;
    clientId: string;
    date: string;
    shiftStart: Date;
    shiftEnd: Date;
    title?: string | null;
    notes?: string | null;
    checklist?: Array<{ id: string; description: string; done: boolean; kind?: string; answer?: string }>;
    caregiverIds?: string[];
}

export interface MobileClient {
    clientId: string;
    name: string;
    phone?: string | null;
    address?: string | null;
    city?: string | null;
    state?: string | null;
    zip?: string | null;
    lat?: number | null;
    lng?: number | null;
    geofenceRadiusM?: number | null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const unix = (d: Date) => String(Math.floor(d.getTime() / 1000));

/** 'YYYY-MM-DD HH:mm:ss' as clocks read in `tz` — the format Perfex uses. */
export function localStamp(date: Date, tz: string): string {
    const p = toZonedParts(date, tz);
    return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

/** A TimeEntry as a Perfex timesheet row: unix-second strings, '0' while running. */
export function entryAsMobileTimesheet(e: MobileEntry, taskName?: string) {
    return {
        id: e.timeEntryId,
        task_id: e.shiftId,
        staff_id: e.staffId,
        start_time: unix(e.startAt),
        end_time: e.endAt ? unix(e.endAt) : '0',
        note: e.note ?? '',
        ...(taskName !== undefined ? { task_name: taskName } : {}),
    };
}

/**
 * Perfex task status as this caregiver should see it: '4' while their timer
 * runs, '5' once they have clocked out, '1' otherwise.
 */
export function mobileStatus(entries: MobileEntry[], staffId: string): '1' | '4' | '5' {
    const mine = entries.filter((e) => e.staffId === staffId);
    if (mine.some((e) => !e.endAt)) return '4';
    if (mine.length > 0) return '5';
    return '1';
}

/** The shift as the Perfex-shaped task the mobile screens read. */
export function shiftAsMobileTask(
    shift: MobileShift,
    client: MobileClient | null,
    entries: MobileEntry[],
    staffId: string,
    tz: string,
    contractName = '',
) {
    const mine = entries.filter((e) => e.staffId === staffId);
    const status = mobileStatus(entries, staffId);
    const lastOut = mine.reduce<Date | null>((latest, e) => (e.endAt && (!latest || e.endAt > latest) ? e.endAt : latest), null);
    const field = (label: string, value: unknown) =>
        (value === null || value === undefined || value === '' ? [] : [{ label, value: String(value) }]);

    return {
        id: shift.shiftId,
        source: 'app',
        name: shift.title?.trim() || (client ? `Visit — ${client.name}` : 'Shift'),
        description: shift.notes ?? '',
        status,
        // The mobile app compares the date part with the phone's own date.
        startdate: `${shift.date} ${localStamp(shift.shiftStart, tz).slice(11)}`,
        duedate: localStamp(shift.shiftEnd, tz).slice(0, 10),
        datefinished: status === '5' && lastOut ? localStamp(lastOut, tz) : null,
        // Unix second from which the server accepts a clock-in. The app locks its
        // start button until then; Perfex tasks do not carry it and are not locked.
        clock_in_opens_at: Math.floor(clockInOpensAt(shift.shiftStart).getTime() / 1000),
        rel_type: 'project',
        rel_id: shift.clientId,
        assignees: (shift.caregiverIds ?? []).map((id) => ({ assigneeid: id })),
        checklist_items: (shift.checklist ?? []).map((c, i) => ({
            id: c.id, taskid: shift.shiftId, description: c.description, finished: c.done ? '1' : '0', list_order: String(i + 1),
            // `text`: the caregiver types an answer instead of ticking. Perfex tasks have no `type`: all tick boxes.
            type: c.kind === 'text' ? 'text' : 'checkbox', answer: c.kind === 'text' ? (c.answer ?? '') : '',
        })),
        customfields: [
            { label: 'Shift Start', value: localStamp(shift.shiftStart, tz) },
            { label: 'Shift End', value: localStamp(shift.shiftEnd, tz) },
        ],
        timesheets: mine.map((e) => entryAsMobileTimesheet(e)),
        project_data: client ? {
            id: client.clientId,
            name: client.name,
            // The mobile shift screen reads the contact card (phone, address) from here.
            client_data: {
                company: contractName,
                phonenumber: client.phone ?? '',
                address: client.address ?? '',
                city: client.city ?? '',
                state: client.state ?? '',
                zip: client.zip ?? '',
            },
            customfields: [
                ...field('Client Phone', client.phone),
                ...field('Service Address', client.address),
                ...field('City', client.city),
                ...field('State', client.state),
                ...field('Zip Code', client.zip),
                ...field('Latitude', client.lat),
                ...field('Longitude', client.lng),
                ...field('Geo Radius (meters)', client.geofenceRadiusM),
            ],
            extracted_address: client.address ?? '',
            extracted_city: client.city ?? '',
            extracted_state: client.state ?? '',
        } : null,
    };
}

/** The note saved on a finished time entry: shift notes, clinical answers, checklist. */
export function compileShiftNote(
    note: unknown,
    questionnaire: unknown,
    checklistItems: unknown,
): string {
    let out = typeof note === 'string' && note.trim() ? `Shift Notes:\n${note}\n\n` : '';
    if (Array.isArray(questionnaire) && questionnaire.length > 0) {
        out += '--- CLINICAL Q&A ---\n';
        for (const q of questionnaire as Array<{ question?: unknown; answer?: unknown }>) out += `Q: ${q.question}\nA: ${q.answer}\n\n`;
    }
    if (Array.isArray(checklistItems) && checklistItems.length > 0) {
        out += 'Checklist Items:\n';
        for (const item of checklistItems as Array<{ finished?: unknown; description?: unknown; type?: unknown; answer?: unknown }>) {
            if (item.type === 'text') {
                // A written answer: shown ticked when there is one, with the answer after the item.
                const answer = cleanAnswer(item.answer).replace(/\s*\n\s*/g, ' ');
                out += `${answer ? '[X]' : '[ ]'} ${item.description}: ${answer || 'no answer'}\n`;
            } else {
                out += `${String(item.finished) === '1' ? '[X]' : '[ ]'} ${item.description}\n`;
            }
        }
        out += '\n';
    }
    return out.trim() || 'Completed via Pristine Mobile App';
}

/** Great-circle distance in metres. */
export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
    const R = 6371e3;
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLng = (lng2 - lng1) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Clock-in is allowed within this many metres when the client sets no radius of its own. */
export const DEFAULT_GEOFENCE_M = 50;

/** The clock-in radius of a client, in metres. */
export const geofenceRadius = (client: Pick<MobileClient, 'geofenceRadiusM'> | null): number =>
    (client?.geofenceRadiusM && client.geofenceRadiusM > 0 ? client.geofenceRadiusM : DEFAULT_GEOFENCE_M);

/** Does this client have a location to check clock-ins against? */
export function hasSiteLocation<T extends Pick<MobileClient, 'lat' | 'lng'>>(client: T | null): client is T & { lat: number; lng: number } {
    return !!client && typeof client.lat === 'number' && typeof client.lng === 'number';
}

/** How far (lat, lng) is from the client's location, in whole metres; null when either is unknown. */
export function distanceFromSite(client: Pick<MobileClient, 'lat' | 'lng'> | null, lat: unknown, lng: unknown): number | null {
    if (!hasSiteLocation(client)) return null;
    if (lat === undefined || lat === null || lat === '' || lng === undefined || lng === null || lng === '') return null;
    const userLat = Number(lat);
    const userLng = Number(lng);
    if (!Number.isFinite(userLat) || !Number.isFinite(userLng)) return null;
    return Math.round(distanceMeters(userLat, userLng, client.lat, client.lng));
}

/**
 * Why a clock-in at (lat, lng) is refused for this client, or null.
 *
 * A client with a location requires the phone's position: without it the
 * clock-in is refused, so skipping the position cannot skip the check. (The
 * Perfex path only checks when a position is sent.) A client with no
 * location has no check.
 */
const clockLabel = (date: Date, tz: string) =>
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(date);
const dayLabel = (date: Date, tz: string) =>
    new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(date);

/**
 * Why a clock-in is refused for being too early, or null when it may go
 * ahead. Clock-in opens `EARLY_CLOCK_IN_MINUTES` before the scheduled start;
 * times in the message are the business's clock.
 */
export function earlyClockInProblem(
    shiftStart: Date | null | undefined,
    now: Date,
    tz: string,
    earlyMinutes: number = EARLY_CLOCK_IN_MINUTES,
): string | null {
    if (!shiftStart || !isTooEarlyToClockIn(shiftStart, now, earlyMinutes)) return null;
    const opens = clockInOpensAt(shiftStart, earlyMinutes);
    const otherDay = localStamp(opens, tz).slice(0, 10) !== localStamp(now, tz).slice(0, 10);
    return otherDay
        ? `Too early. This shift starts ${dayLabel(shiftStart, tz)} at ${clockLabel(shiftStart, tz)}. You can clock in from ${clockLabel(opens, tz)} that day.`
        : `Too early. This shift starts at ${clockLabel(shiftStart, tz)}. You can clock in from ${clockLabel(opens, tz)}.`;
}

export function geofenceProblem(client: MobileClient | null, lat: unknown, lng: unknown): string | null {
    if (!hasSiteLocation(client)) return null;
    const dist = distanceFromSite(client, lat, lng);
    if (dist === null) return 'Your location is needed to start a shift at this site. Turn on location for the app and try again.';
    return dist > geofenceRadius(client) ? `Out of Range. You are ${dist}m away from the facility.` : null;
}
