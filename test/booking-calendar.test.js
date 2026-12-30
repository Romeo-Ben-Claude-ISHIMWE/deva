'use strict';
// Website bookings in Google Calendar (doctor invited), busy times from the doctor's own calendar,
// and booking emails through Gmail. Google is replaced by a fake that records every call.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deva-cal-'));
const contentDir = path.join(tmp, 'site');
const dataDir = path.join(tmp, 'data');
fs.mkdirSync(path.join(contentDir, 'content'), { recursive: true });
for (const f of fs.readdirSync(path.join(repoRoot, 'content'))) fs.copyFileSync(path.join(repoRoot, 'content', f), path.join(contentDir, 'content', f));
const sched = require('../cms/schedule');
const today = sched.todayInClinic();
let day = sched.addDays(today, 3);
while (sched.dayKeyOf(day) !== 'wed') day = sched.addDays(day, 1);
{
  const file = path.join(contentDir, 'content', 'doctors.json');
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  d.schedule.forEach((r) => { r.week = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] }; r.online = true; r.bookUntil = ''; });
  d.schedule[0].week.wed = [{ start: '13:00', end: '16:00' }]; // 13:00 … 15:30
  d.exceptions = [];
  fs.writeFileSync(file, JSON.stringify(d, null, 2));
  const sf = path.join(contentDir, 'content', 'settings.json');
  const s = JSON.parse(fs.readFileSync(sf, 'utf8'));
  s.booking = { enabled: true, slotMinutes: 30, daysAhead: 30, perSlot: 1, leadMinutes: 60, countryCode: '250' };
  fs.writeFileSync(sf, JSON.stringify(s, null, 2));
}
const ROW = JSON.parse(fs.readFileSync(path.join(contentDir, 'content', 'doctors.json'), 'utf8')).schedule[0];
const DOCTOR = 'doctor@example.com';
const DOCTOR_CAL = 'dentist-benoit@group.calendar.google.com';
const RECEPTION = 'reception@example.com';
const CLINIC = 'devamedicalcenter@gmail.com';

// ---------------------------------------------------------------- fake Google
const calls = [];
const events = new Map(); // id → event
const fake = { busy: [], reply: 'needsAction' };
const realFetch = global.fetch;
const reply = (status, body) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const idToken = `x.${Buffer.from(JSON.stringify({ email: CLINIC })).toString('base64url')}.y`;
global.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  const method = init.method || 'GET';
  const body = init.body && typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : init.body;
  calls.push({ url, method, body });
  if (url === 'https://oauth2.googleapis.com/token') {
    const p = new URLSearchParams(init.body);
    if (p.get('grant_type') === 'authorization_code') return reply(200, { access_token: 'at-1', refresh_token: 'rt-secret', id_token: idToken, scope: 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/business.manage https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/gmail.send' });
    return reply(200, { access_token: 'at-2' });
  }
  if (url.startsWith('https://mybusinessaccountmanagement.googleapis.com/')) return reply(429, { error: { message: 'Quota exceeded' } });
  if (url.startsWith('https://www.googleapis.com/calendar/v3/users/me/calendarList')) return reply(200, { items: [{ id: CLINIC, summary: CLINIC, primary: true }, { id: 'bookings@group.calendar.google.com', summary: 'Deva bookings' }, { id: DOCTOR_CAL, summary: 'Dentist Benoit' }] });
  if (url === 'https://www.googleapis.com/calendar/v3/freeBusy') {
    return reply(200, { calendars: Object.fromEntries(body.items.map((i) => [i.id, i.id === DOCTOR || i.id === DOCTOR_CAL ? { busy: fake.busy } : { errors: [{ reason: 'notFound' }] }])) });
  }
  const ev = url.match(/^https:\/\/www\.googleapis\.com\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^?]+))?/);
  if (ev) {
    if (method === 'POST') { const id = `ev${events.size + 1}`; events.set(id, { ...body, id }); return reply(200, { id, htmlLink: `https://calendar.google.com/event?eid=${id}` }); }
    if (method === 'PATCH') { events.set(ev[2], { ...events.get(ev[2]), ...body }); return reply(200, { id: ev[2], htmlLink: `https://calendar.google.com/event?eid=${ev[2]}` }); }
    if (method === 'DELETE') { events.delete(ev[2]); return reply(204); }
    return reply(200, { items: [...events.values()].map((e) => ({ ...e, attendees: (e.attendees || []).map((a) => ({ ...a, responseStatus: fake.reply })) })) });
  }
  if (url === 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send') return reply(200, { id: `mail${calls.length}` });
  return reply(404, {});
};

const ownerPassword = 'owner-password-123';
const hash = execFileSync(process.execPath, ['-e', `process.stdout.write(require(${JSON.stringify(path.join(repoRoot, 'lib/auth.js'))}).hashPassword('${ownerPassword}'))`]).toString();
Object.assign(process.env, {
  NODE_ENV: 'test', SESSION_SECRET: 'cal-secret-'.repeat(4), ADMIN_USERNAME: 'devamc', ADMIN_PASSWORD_HASH: hash,
  LOCAL_CONTENT_DIR: contentDir, LOCAL_DATA_DIR: dataDir, GITHUB_TOKEN: '',
  GOOGLE_CLIENT_ID: 'cid.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'csecret',
  WHATSAPP_TOKEN: '', WHATSAPP_PHONE_NUMBER_ID: '',
});
const { server, syncBookings, housekeeping } = require('../server');
const gcal = require('../lib/google-calendar');

let base;
test.before(() => new Promise((r) => server.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); })));
test.after(() => { server.close(); global.fetch = realFetch; fs.rmSync(tmp, { recursive: true, force: true }); });

function client() {
  let cookie = '';
  return async (method, url, body) => {
    const res = await realFetch(base + url, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'deva-admin', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, location: res.headers.get('location'), data: await res.json().catch(() => null) };
  };
}
const slotsOn = async (api) => ((await api('GET', `/api/availability?scheduleId=${ROW.id}`)).data.days.find((d) => d.date === day) || { slots: [] }).slots;
const mails = () => calls.filter((c) => c.url.endsWith('/messages/send')).map((c) => Buffer.from(c.body.raw, 'base64url').toString('utf8'));
const decodeSubject = (raw) => { const m = raw.match(/^Subject: (.*)$/m)[1]; const b = m.match(/^=\?UTF-8\?B\?(.*)\?=$/); return b ? Buffer.from(b[1], 'base64').toString('utf8') : m; };

test('slots overlap Google busy times correctly, in Kigali time', () => {
  const [s, e] = gcal.slotRange('2026-12-16', '14:00', 30);
  assert.equal(new Date(s).toISOString(), '2026-12-16T12:00:00.000Z');
  assert.equal(e - s, 30 * 60000);
  assert.equal(gcal.overlaps([s, e], [[Date.parse('2026-12-16T12:15:00Z'), Date.parse('2026-12-16T13:00:00Z')]]), true);
  assert.equal(gcal.overlaps([s, e], [[Date.parse('2026-12-16T12:30:00Z'), Date.parse('2026-12-16T13:00:00Z')]]), false);
});

test('booking → calendar event with doctor invited, emails, busy times hidden, moves and cancels follow', async () => {
  const api = client();
  assert.equal((await api('POST', '/api/admin/login', { username: 'devamc', password: ownerPassword })).status, 200);

  // Connect Google with every permission.
  const { url } = (await api('GET', '/api/google/connect')).data;
  const scope = new URL(url).searchParams.get('scope');
  for (const s of ['calendar', 'gmail.send', 'business.manage']) assert.ok(scope.includes(s), s);
  const st = new URL(url).searchParams.get('state');
  assert.equal((await api('GET', `/api/google/callback?code=c1&state=${encodeURIComponent(st)}`)).location, '/admin/#/settings?google=connected');
  let status = (await api('GET', '/api/google/status')).data;
  assert.deepEqual(status.features, { business: true, calendar: true, gmail: true });
  assert.equal(status.email, CLINIC);

  // Choose a dedicated bookings calendar.
  assert.equal((await api('GET', '/api/google/calendars')).data.calendars.length, 3);
  assert.equal((await api('PUT', '/api/google/calendar', { id: 'bookings@group.calendar.google.com' })).status, 200);
  assert.equal((await api('GET', '/api/google/status')).data.calendar.name, 'Deva bookings');

  // Contacts: kept private, validated.
  assert.equal((await api('PUT', '/api/booking-contacts', { reception: { email: 'not-an-email' } })).status, 400);
  assert.equal((await api('PUT', '/api/booking-contacts', { reception: { email: RECEPTION, whatsapp: '0788 111 222' }, doctors: { [ROW.doctorId]: { email: DOCTOR } } })).status, 200);
  assert.ok(fs.readFileSync(path.join(dataDir, 'booking-contacts.json'), 'utf8').includes(DOCTOR));
  const contacts = (await api('GET', '/api/booking-contacts?check=1')).data;
  assert.equal(contacts.reception.whatsapp, '+250788111222');
  assert.equal(contacts.busyCheck[DOCTOR], 'ok');

  // The doctor is busy 14:00–15:00 in their own Google Calendar: those slots disappear.
  fake.busy = [{ start: `${day}T12:00:00Z`, end: `${day}T13:00:00Z` }];
  assert.deepEqual(await slotsOn(api), ['13:00', '13:30', '15:00', '15:30']);
  const busySlot = await api('POST', '/api/appointments', { scheduleId: ROW.id, date: day, time: '14:00', name: 'Busy Try', phone: '0788 999 999', email: 'b@example.com' });
  assert.equal(busySlot.status, 409);

  // Email is required on the booking page.
  const noEmail = await api('POST', '/api/appointments', { scheduleId: ROW.id, date: day, time: '13:30', name: 'Aline Mukamana', phone: '0788 123 456' });
  assert.equal(noEmail.status, 400);
  assert.match(noEmail.data.error, /email/i);

  // A booking at 13:30.
  const booked = await api('POST', '/api/appointments', { scheduleId: ROW.id, date: day, time: '13:30', name: 'Aline Mukamana', phone: '0788 123 456', email: 'aline@example.com', message: 'Check-up' });
  assert.equal(booked.status, 201);
  assert.equal(booked.data.email, true);
  assert.deepEqual(await slotsOn(api), ['13:00', '15:00', '15:30']); // 13:30 is taken now

  await syncBookings();
  const [event] = [...events.values()];
  assert.equal(event.start.dateTime, `${day}T13:30:00+02:00`);
  assert.equal(event.end.dateTime, `${day}T14:00:00+02:00`);
  assert.equal(event.start.timeZone, 'Africa/Kigali');
  assert.deepEqual(event.attendees.map((a) => a.email), [DOCTOR]);
  assert.match(event.summary, /Aline Mukamana with .* \(DV-/);
  const insert = calls.find((c) => c.method === 'POST' && /\/events\?/.test(c.url));
  assert.match(insert.url, /calendars\/bookings%40group\.calendar\.google\.com\/events\?sendUpdates=all/);

  const sentMails = mails();
  assert.equal(sentMails.length, 2);
  const toPatient = sentMails.find((m) => /^To: .*aline@example\.com/m.test(m));
  const toReception = sentMails.find((m) => m.includes(`<${RECEPTION}>`));
  assert.ok(toPatient && toReception);
  assert.match(toPatient, new RegExp(`^From: .*<${CLINIC}>`, 'm'));
  assert.match(decodeSubject(toPatient), /^Your booking was received/);
  assert.match(decodeSubject(toReception), /^New booking from the website: Aline Mukamana/);

  let appt = (await api('GET', '/api/appointments')).data.appointments.find((a) => a.name === 'Aline Mukamana');
  assert.equal(appt.calendar.eventId, 'ev1');
  assert.equal(appt.calendar.doctorReply, 'needsAction');
  assert.ok(appt.outbox.every((o) => o.status === 'sent'));

  // Running again changes nothing and sends nothing twice.
  const before = calls.length;
  await syncBookings();
  assert.equal(calls.filter((c, i) => i >= before && (c.method !== 'GET' && !c.url.includes('oauth2'))).length, 0);

  // The doctor accepts the invitation in Google Calendar: the dashboard shows it.
  fake.reply = 'accepted';
  await syncBookings({ now: new Date(Date.now() + 11 * 60000) });
  appt = (await api('GET', '/api/appointments')).data.appointments.find((a) => a.id === appt.id);
  assert.equal(appt.calendar.doctorReply, 'accepted');

  // Staff move it to 15:00: the event moves and the patient gets the new time.
  assert.equal((await api('PATCH', `/api/appointments/${appt.id}`, { file: appt.file, date: day, time: '15:00' })).status, 200);
  await syncBookings();
  assert.equal(events.get('ev1').start.dateTime, `${day}T15:00:00+02:00`);
  assert.match(decodeSubject(mails().pop()), /^Your appointment has a new time/);
  assert.deepEqual(await slotsOn(api), ['13:00', '13:30', '15:30']);

  // Cancelled: the event is removed (the doctor is told by Google) and 15:00 is free again.
  assert.equal((await api('PATCH', `/api/appointments/${appt.id}`, { file: appt.file, status: 'cancelled' })).status, 200);
  await syncBookings();
  assert.equal(events.has('ev1'), false);
  appt = (await api('GET', '/api/appointments')).data.appointments.find((a) => a.id === appt.id);
  assert.equal(appt.calendar.removed, true);
  assert.deepEqual(await slotsOn(api), ['13:00', '13:30', '15:00', '15:30']);
});

test('Google refusing a call keeps the booking and retries later', async () => {
  const api = client();
  await api('POST', '/api/admin/login', { username: 'devamc', password: ownerPassword });
  fake.busy = [];
  const failing = global.fetch;
  global.fetch = async (input, init = {}) => (String(input).includes('/events?sendUpdates') && (init.method || 'GET') === 'POST' ? reply(500, { error: { message: 'Backend Error' } }) : failing(input, init));
  const booked = await api('POST', '/api/appointments', { scheduleId: ROW.id, date: day, time: '13:00', name: 'Jean Uwase', phone: '0788 555 444', email: 'jean@example.com' });
  assert.equal(booked.status, 201);
  await syncBookings();
  let appt = (await api('GET', '/api/appointments')).data.appointments.find((a) => a.name === 'Jean Uwase');
  assert.match(appt.calendar.error, /Backend Error/);
  assert.ok(appt.calendar.nextTryAt);
  global.fetch = failing;
  await syncBookings({ now: new Date(Date.now() + 15 * 60000) });
  appt = (await api('GET', '/api/appointments')).data.appointments.find((a) => a.id === appt.id);
  assert.ok(appt.calendar.eventId);
  assert.equal(appt.calendar.error, '');
});

test('live hours: working hours less Google busy times, website bookings not counted', () => {
  const live = require('../lib/live-schedule');
  const slots = [{ start: '09:00', end: '18:00' }];
  // Busy 11:00–12:30 Kigali (09:00–10:30Z) and a website booking at 15:00, which Google also shows busy.
  const busy = [[Date.parse('2026-12-16T09:00:00Z'), Date.parse('2026-12-16T10:30:00Z')], [Date.parse('2026-12-16T13:00:00Z'), Date.parse('2026-12-16T13:30:00Z')]];
  assert.deepEqual(live.liveDay({ iso: '2026-12-16', slots, busy, booked: ['15:00'] }), { slots: [{ start: '09:00', end: '11:00' }, { start: '12:30', end: '18:00' }], off: false });
  assert.equal(live.liveDay({ iso: '2026-12-16', slots, busy: busy.slice(1), booked: ['15:00'] }), null);
  assert.deepEqual(live.liveDay({ iso: '2026-12-16', slots, busy: [[Date.parse('2026-12-15T22:00:00Z'), Date.parse('2026-12-16T22:00:00Z')]] }), { slots: [], off: true });
  assert.equal(live.liveDay({ iso: '2026-12-16', slots: [], busy }), null);
});

test('public live schedule shows each doctor\'s free time from their clinic calendar', async () => {
  const api = client();
  await api('POST', '/api/admin/login', { username: 'devamc', password: ownerPassword });
  // The doctor's appointments live in one of the clinic's own calendars ("Dentist Benoit").
  assert.equal((await api('PUT', '/api/booking-contacts', { doctors: { [ROW.doctorId]: { calendarId: 'someone-else@group.calendar.google.com' } } })).status, 400);
  fake.busy = [{ start: `${day}T12:00:00Z`, end: `${day}T13:00:00Z` }, { start: `${day}T11:00:00Z`, end: `${day}T11:30:00Z` }]; // 14:00–15:00 and 13:00–13:30
  assert.equal((await api('PUT', '/api/booking-contacts', { reception: { email: RECEPTION }, doctors: { [ROW.doctorId]: { calendarId: DOCTOR_CAL } } })).status, 200);
  const contacts = (await api('GET', '/api/booking-contacts')).data;
  assert.deepEqual(contacts.calendars.map((c) => c.name), ['Deva bookings', 'Dentist Benoit']);
  assert.equal(contacts.doctors.find((d) => d.doctorId === ROW.doctorId).calendarId, DOCTOR_CAL);

  const anon = client();
  let res = (await anon('GET', '/api/schedule/live')).data;
  assert.equal(res.live, true);
  assert.equal(res.doctors, 1);
  assert.deepEqual(res.days[ROW.id][day], { slots: [{ start: '13:30', end: '14:00' }, { start: '15:00', end: '16:00' }], off: false });
  assert.ok(!JSON.stringify(res).includes('dentist-benoit'), 'no calendar ids on the public page');
  assert.deepEqual(await slotsOn(api), ['13:30', '15:00', '15:30']);

  // A new website booking goes straight into that calendar, titled like reception's entries.
  const booked = await api('POST', '/api/appointments', { scheduleId: ROW.id, date: day, time: '15:30', name: 'Eric Ndayishimiye', phone: '0788 222 333', email: 'eric@example.com' });
  assert.equal(booked.status, 201);
  await syncBookings();
  const insert = calls.filter((c) => c.method === 'POST' && /\/events\?/.test(c.url)).pop();
  assert.match(insert.url, /calendars\/dentist-benoit%40group\.calendar\.google\.com\/events/);
  assert.match(insert.body.summary, /^Eric Ndayishimiye \+250788222333 · online \(DV-/);
  assert.deepEqual(insert.body.attendees, []);

  // The whole day taken: fully booked.
  fake.busy = [{ start: `${day}T06:00:00Z`, end: `${day}T18:00:00Z` }];
  await api('PUT', '/api/booking-contacts', { reception: { email: RECEPTION }, doctors: { [ROW.doctorId]: { calendarId: DOCTOR_CAL } } });
  res = (await anon('GET', '/api/schedule/live')).data;
  assert.deepEqual(res.days[ROW.id][day], { slots: [], off: true });
});

test('a completed visit sends one thank-you email with the Google review link', () => {
  const gmail = require('../lib/gmail');
  const m = gmail.patientEmail('thanks', { name: 'Jean Doe', email: 'j@example.com', doctorName: 'Dr. A', reference: 'DV-1' }, 'Mon 14 Dec, 10:00');
  assert.match(m.subject, /^Thank you for visiting us/);
  assert.ok(m.text.includes(gmail.REVIEW_URL));
});

test('manual WhatsApp mode: confirm saves the status and the message log together and returns the wa.me link', async () => {
  const api = client();
  await api('POST', '/api/admin/login', { username: 'devamc', password: ownerPassword });
  fake.busy = [];
  // Sent from its own address, so the public booking rate limit used by the other tests does not apply.
  const booked = await realFetch(`${base}/api/appointments`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.9.9' }, body: JSON.stringify({ name: 'Grace Uwera', phone: '0788 222 333', email: 'aline@example.com', message: 'Check-up' }) });
  assert.equal(booked.status, 201);
  const { reference } = await booked.json();
  const appt = (await api('GET', '/api/appointments')).data.appointments.find((a) => a.reference === reference);
  const out = await api('PATCH', `/api/appointments/${appt.id}`, { file: appt.file, status: 'confirmed', notify: 'confirmed', markRead: true });
  assert.equal(out.status, 200);
  assert.match(out.data.manualUrl, /^https:\/\/wa\.me\/250788222333\?text=/);
  assert.equal(out.data.appointment.status, 'confirmed');
  const logged = out.data.appointment.messages.filter((m) => m.kind === 'confirmed');
  assert.equal(logged.length, 1);
  assert.equal(logged[0].status, 'manual');
  assert.ok(logged[0].by, 'records who sent it');
  assert.ok(decodeURIComponent(out.data.manualUrl).includes(logged[0].text));
  // A wrong month from an old dashboard tab still finds the booking.
  const again = await api('PATCH', `/api/appointments/${appt.id}`, { file: '2020-01', note: 'Called the patient' });
  assert.equal(again.status, 200);
  assert.equal(again.data.appointment.notes.at(-1).text, 'Called the patient');
  // A free-text reply in manual mode is logged once and opens WhatsApp.
  const reply = await api('PATCH', `/api/appointments/${appt.id}`, { file: appt.file, reply: 'See you tomorrow' });
  assert.match(decodeURIComponent(reply.data.manualUrl), /See you tomorrow/);
  assert.equal(reply.data.appointment.messages.filter((m) => m.text === 'See you tomorrow').length, 1);
});

test('the day before, from 16:00 Kigali time, the patient gets one reminder email', async () => {
  const sched = require('../cms/schedule');
  const api = client();
  await api('POST', '/api/admin/login', { username: 'devamc', password: ownerPassword });
  const today = sched.todayInClinic();
  const visit = sched.addDays(today, 2);
  const booked = await realFetch(`${base}/api/appointments`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.9.10' }, body: JSON.stringify({ name: 'Claudine Ingabire', phone: '0788 444 555', email: 'claudine@example.com', preferredDate: visit, message: 'Check-up' }) });
  assert.equal(booked.status, 201);
  const { reference } = await booked.json();
  await syncBookings(); // booking emails go out now
  const reminders = () => mails().filter((m) => m.includes('claudine@example.com') && /Reminder/.test(decodeSubject(m)));
  const at = (iso, hhmm) => new Date(`${iso}T${hhmm}:00+02:00`);
  const dayBefore = sched.addDays(today, 1);
  await syncBookings({ now: at(dayBefore, '15:30') });
  assert.equal(reminders().length, 0, 'not before 16:00');
  await syncBookings({ now: at(dayBefore, '16:05') });
  assert.equal(reminders().length, 1);
  assert.match(decodeSubject(reminders()[0]), /Reminder: your appointment is tomorrow/);
  await syncBookings({ now: at(dayBefore, '18:00') });
  assert.equal(reminders().length, 1, 'only once');
  const appt = (await api('GET', '/api/appointments')).data.appointments.find((a) => a.reference === reference);
  assert.equal(appt.outbox.filter((o) => o.kind === 'reminder' && o.status === 'sent').length, 1);
  // A cancelled booking gets no reminder.
  const other = await realFetch(`${base}/api/appointments`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.9.11' }, body: JSON.stringify({ name: 'Eric Habimana', phone: '0788 666 777', email: 'eric@example.com', preferredDate: visit }) });
  const ref2 = (await other.json()).reference;
  const appt2 = (await api('GET', '/api/appointments')).data.appointments.find((a) => a.reference === ref2);
  await api('PATCH', `/api/appointments/${appt2.id}`, { file: appt2.file, status: 'cancelled' });
  await syncBookings({ now: at(dayBefore, '17:00') });
  assert.equal(mails().filter((m) => m.includes('eric@example.com') && /Reminder/.test(decodeSubject(m))).length, 0);
});

test('evening email lists tomorrow\'s unconfirmed bookings; past unconfirmed bookings close as No-show', async () => {
  const sched = require('../cms/schedule');
  const api = client();
  await api('POST', '/api/admin/login', { username: 'devamc', password: ownerPassword });
  const today = sched.todayInClinic();
  const tomorrow = sched.addDays(today, 1);
  const booked = await realFetch(`${base}/api/appointments`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.9.20' }, body: JSON.stringify({ name: 'Diane Uwase', phone: '0788 101 202', preferredDate: tomorrow, message: 'Tooth pain' }) });
  assert.equal(booked.status, 201);
  const { reference } = await booked.json();
  const at = (iso, hhmm) => new Date(`${iso}T${hhmm}:00+02:00`);
  const digests = () => mails().filter((m) => /^To confirm:/.test(decodeSubject(m)));

  await housekeeping({ now: at(today, '17:30') });
  assert.equal(digests().length, 0, 'not before 18:00');
  await housekeeping({ now: at(today, '18:10') });
  assert.equal(digests().length, 1);
  const body = Buffer.from(digests()[0].split('Content-Transfer-Encoding: base64')[1].split('--deva-')[0].replace(/\s+/g, ''), 'base64').toString('utf8');
  assert.match(body, /Diane Uwase/);
  assert.match(body, /\+250788101202/);
  await housekeeping({ now: at(today, '19:00') });
  assert.equal(digests().length, 1, 'once a day');

  // The day after the visit it is left for staff; two days after, it closes as No-show without messaging anyone.
  const sent = mails().length;
  await housekeeping({ now: at(sched.addDays(tomorrow, 1), '09:00') });
  let appt = (await api('GET', '/api/appointments')).data.appointments.find((a) => a.reference === reference);
  assert.equal(appt.status, 'new');
  await housekeeping({ now: at(sched.addDays(tomorrow, 2), '09:00') });
  appt = (await api('GET', '/api/appointments')).data.appointments.find((a) => a.reference === reference);
  assert.equal(appt.status, 'no-show');
  assert.equal(appt.autoClosed.from, 'new');
  assert.equal(mails().length, sent, 'no email to anyone');
  // Staff can still correct it; the note goes away.
  const fixed = await api('PATCH', `/api/appointments/${appt.id}`, { file: appt.file, status: 'completed' });
  assert.equal(fixed.data.appointment.status, 'completed');
  assert.equal(fixed.data.appointment.autoClosed, undefined);
});

test('marking a visit Done: thank-you email with the review link (even a day later) and WhatsApp opened once in manual mode', async () => {
  const sched = require('../cms/schedule');
  const api = client();
  await api('POST', '/api/admin/login', { username: 'devamc', password: ownerPassword });
  const today = sched.todayInClinic();
  const visit = sched.addDays(today, 1);
  const booked = await realFetch(`${base}/api/appointments`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.9.30' }, body: JSON.stringify({ name: 'Olivier Nshuti', phone: '0788 303 404', email: 'olivier@example.com', preferredDate: visit, message: 'Check-up' }) });
  const { reference } = await booked.json();
  await syncBookings();
  const appt = (await api('GET', '/api/appointments')).data.appointments.find((a) => a.reference === reference);

  const done = await api('PATCH', `/api/appointments/${appt.id}`, { file: appt.file, status: 'completed' });
  assert.equal(done.status, 200);
  assert.match(decodeURIComponent(done.data.manualUrl), /g\.page\/r\/CTIY1LnMuy5mEAE\/review/);
  assert.match(done.data.manualUrl, /^https:\/\/wa\.me\/250788303404\?text=/);
  assert.equal(done.data.appointment.messages.filter((m) => m.kind === 'thanks').length, 1);

  // Sent by the background job, also when the visit day has already passed.
  const at = (iso, hhmm) => new Date(`${iso}T${hhmm}:00+02:00`);
  await syncBookings({ now: at(sched.addDays(visit, 1), '10:00') });
  const thanks = mails().filter((m) => m.includes('olivier@example.com') && /^Thank you for visiting us/.test(decodeSubject(m)));
  assert.equal(thanks.length, 1);
  const html = Buffer.from(thanks[0].split('Content-Transfer-Encoding: base64')[2].split('--deva-')[0].replace(/\s+/g, ''), 'base64').toString('utf8');
  assert.match(html, /g\.page\/r\/CTIY1LnMuy5mEAE\/review/);

  // Clicking Done again sends nothing more.
  const again = await api('PATCH', `/api/appointments/${appt.id}`, { file: appt.file, status: 'completed' });
  assert.equal(again.data.manualUrl, null);
  await syncBookings({ now: at(sched.addDays(visit, 1), '11:00') });
  assert.equal(mails().filter((m) => m.includes('olivier@example.com') && /^Thank you for visiting us/.test(decodeSubject(m))).length, 1);
});
