import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    compileShiftNote, distanceFromSite, earlyClockInProblem, entryAsMobileTimesheet, geofenceProblem, geofenceRadius, isAppShiftId, localStamp, mobileStatus, shiftAsMobileTask,
} from '../scheduling/mobileShape.ts';

const tz = 'America/Los_Angeles';
const shift = {
    shiftId: 'SH-000012', clientId: 'CL-000001', date: '2026-12-21',
    shiftStart: new Date('2026-12-21T17:00:00Z'), shiftEnd: new Date('2026-12-21T21:00:00Z'), // 9:00–13:00 PST
    title: 'Morning care', notes: 'Use the walker',
    checklist: [{ id: 'c1', description: 'Bathing', done: false }, { id: 'c2', description: 'Breakfast', done: true }],
    caregiverIds: ['7', '9'],
};
const client = { clientId: 'CL-000001', name: 'Client HC-003', address: '1 Main St', city: 'Tacoma', state: 'WA', lat: 47.25, lng: -122.44, geofenceRadiusM: 80 };
const open = { timeEntryId: 'TE-000001', shiftId: 'SH-000012', staffId: '7', startAt: new Date('2026-12-21T17:02:00Z'), endAt: null };
const closed = { ...open, endAt: new Date('2026-12-21T21:01:00Z'), note: 'done' };

test('app shift IDs are told apart from Perfex task IDs', () => {
    assert.equal(isAppShiftId('SH-000012'), true);
    assert.equal(isAppShiftId('115'), false);
    assert.equal(isAppShiftId(115), false);
});

test('times are written the way Perfex writes them, in the business timezone', () => {
    assert.equal(localStamp(shift.shiftStart, tz), '2026-12-21 09:00:00');
});

test('status is per caregiver: not started, running, finished', () => {
    assert.equal(mobileStatus([], '7'), '1');
    assert.equal(mobileStatus([open], '7'), '4');
    assert.equal(mobileStatus([closed], '7'), '5');
    // someone else's timer does not start mine
    assert.equal(mobileStatus([open], '9'), '1');
});

test('a shift is served in the task shape the mobile screens read', () => {
    const t = shiftAsMobileTask(shift, client, [open], '7', tz, 'Corporate Contract');
    assert.equal(t.id, 'SH-000012');
    assert.equal(t.name, 'Morning care');
    assert.equal(t.status, '4');
    assert.equal(t.startdate, '2026-12-21 09:00:00');
    assert.deepEqual(t.checklist_items.map((c) => [c.id, c.description, c.finished]), [['c1', 'Bathing', '0'], ['c2', 'Breakfast', '1']]);
    assert.deepEqual(t.timesheets, [{ id: 'TE-000001', task_id: 'SH-000012', staff_id: '7', start_time: '1797872520', end_time: '0', note: '' }]);
    const labels = Object.fromEntries(t.project_data!.customfields.map((f) => [f.label, f.value]));
    assert.equal(labels.Latitude, '47.25');
    assert.equal(labels['Geo Radius (meters)'], '80');
    assert.equal(t.project_data!.extracted_city, 'Tacoma');
    assert.equal(t.project_data!.client_data.company, 'Corporate Contract');
    // the contact card on the mobile shift screen
    assert.equal(t.project_data!.client_data.address, '1 Main St');
    assert.equal(t.project_data!.client_data.phonenumber, '');
    assert.equal(shiftAsMobileTask(shift, { ...client, phone: '253-555-0100' }, [], '7', tz).project_data!.client_data.phonenumber, '253-555-0100');
});

test('a caregiver sees only their own time entries, and a finish date once clocked out', () => {
    const other = { ...closed, timeEntryId: 'TE-000002', staffId: '9' };
    const t = shiftAsMobileTask(shift, client, [closed, other], '7', tz);
    assert.equal(t.timesheets.length, 1);
    assert.equal(t.status, '5');
    assert.equal(t.datefinished, '2026-12-21 13:01:00');
    assert.equal(shiftAsMobileTask({ ...shift, title: '' }, client, [], '7', tz).name, 'Visit — Client HC-003');
});

test('a finished entry carries unix-second strings', () => {
    assert.deepEqual(entryAsMobileTimesheet(closed, 'Morning care'), {
        id: 'TE-000001', task_id: 'SH-000012', staff_id: '7', start_time: '1797872520', end_time: '1797886860', note: 'done', task_name: 'Morning care',
    });
});

test('the saved note gathers notes, answers and the checklist', () => {
    const note = compileShiftNote('All well', [{ question: 'Mood?', answer: 'Good' }], [{ description: 'Bathing', finished: '1' }, { description: 'Walk', finished: '0' }]);
    assert.match(note, /Shift Notes:\nAll well/);
    assert.match(note, /Q: Mood\?\nA: Good/);
    assert.match(note, /\[X\] Bathing\n\[ \] Walk/);
    assert.equal(compileShiftNote('', [], []), 'Completed via Pristine Mobile App');
});

test('an item answered in writing goes to the phone as text and into the note with its answer', () => {
    const t = shiftAsMobileTask({ ...shift, checklist: [
        { id: 'c1', description: 'Bathing', done: false },
        { id: 'c2', description: 'Blood pressure', done: true, kind: 'text', answer: '120/80' },
    ] }, client, [], '7', tz);
    assert.deepEqual(t.checklist_items.map((c) => [c.id, c.type, c.finished, c.answer]), [['c1', 'checkbox', '0', ''], ['c2', 'text', '1', '120/80']]);

    const note = compileShiftNote('', [], [
        { description: 'Bathing', type: 'checkbox', finished: '1' },
        { description: 'Blood pressure', type: 'text', finished: '1', answer: '120/80\nafter rest' },
        { description: 'Weight', type: 'text', finished: '0', answer: '' },
    ]);
    assert.match(note, /\[X\] Bathing\n\[X\] Blood pressure: 120\/80 after rest\n\[ \] Weight: no answer/);
});

test('a client with a location needs the phone to be there; a client without one has no check', () => {
    assert.match(geofenceProblem(client, undefined, undefined) ?? '', /location is needed/);
    assert.match(geofenceProblem(client, 'x', -122.44) ?? '', /location is needed/);
    assert.equal(geofenceProblem({ ...client, lat: null }, 47.3, -122.4), null);
    assert.equal(geofenceProblem({ ...client, lat: null }, undefined, undefined), null);
    assert.equal(geofenceProblem(null, undefined, undefined), null);
    assert.equal(distanceFromSite(client, 47.25, -122.44), 0);
    assert.equal(distanceFromSite(client, null, null), null);
    assert.equal(distanceFromSite({ lat: null, lng: null }, 47.25, -122.44), null);
    assert.equal(geofenceRadius(client), 80);
    assert.equal(geofenceRadius({ geofenceRadiusM: 0 }), 50);
    assert.equal(geofenceProblem(client, 47.2502, -122.4401), null); // ~25 m away
    assert.match(geofenceProblem(client, 47.26, -122.44) ?? '', /Out of Range\. You are \d+m away/);
    // no radius set → 50 m
    assert.match(geofenceProblem({ ...client, geofenceRadiusM: null }, 47.2506, -122.44) ?? '', /Out of Range/);
});

test('clock-in opens five minutes before the scheduled start', () => {
    const at = (iso: string) => new Date(iso);
    // 9:00 AM PST shift: 8:54 is refused, 8:55 and later are accepted
    assert.equal(
        earlyClockInProblem(shift.shiftStart, at('2026-12-21T16:54:59Z'), tz),
        'Too early. This shift starts at 9:00 AM. You can clock in from 8:55 AM.',
    );
    assert.equal(earlyClockInProblem(shift.shiftStart, at('2026-12-21T16:55:00Z'), tz), null);
    assert.equal(earlyClockInProblem(shift.shiftStart, at('2026-12-21T17:00:00Z'), tz), null);
    assert.equal(earlyClockInProblem(shift.shiftStart, at('2026-12-21T19:30:00Z'), tz), null); // late is flagged, not refused
    // the day before, by the business's clock: the message names the day
    assert.equal(
        earlyClockInProblem(shift.shiftStart, at('2026-12-21T07:30:00Z'), tz), // Dec 20, 11:30 PM PST
        'Too early. This shift starts Mon, Dec 21 at 9:00 AM. You can clock in from 8:55 AM that day.',
    );
    // a different allowance can be passed in; no start time means nothing to wait for
    assert.equal(earlyClockInProblem(shift.shiftStart, at('2026-12-21T16:40:00Z'), tz, 30), null);
    assert.equal(earlyClockInProblem(null, at('2026-12-21T16:40:00Z'), tz), null);
});

test('the phone is told when clock-in opens', () => {
    const t = shiftAsMobileTask(shift, client, [], '7', tz);
    assert.equal(t.clock_in_opens_at, Math.floor(new Date('2026-12-21T16:55:00Z').getTime() / 1000));
});
