'use strict';
// Booking page API and the WhatsApp loop, with Meta's API replaced by a fake.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deva-wa-'));
const contentDir = path.join(tmp, 'site');
const dataDir = path.join(tmp, 'data');
fs.mkdirSync(path.join(contentDir, 'content'), { recursive: true });
for (const f of fs.readdirSync(path.join(repoRoot, 'content'))) fs.copyFileSync(path.join(repoRoot, 'content', f), path.join(contentDir, 'content', f));
const sched = require('../cms/schedule');
const today = sched.todayInClinic();
// Book well ahead so "today" and lead times never interfere: the first Wednesday at least 3 days out.
let day = sched.addDays(today, 3);
while (sched.dayKeyOf(day) !== 'wed') day = sched.addDays(day, 1);
{
  const file = path.join(contentDir, 'content', 'doctors.json');
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  d.schedule.forEach((r) => { r.week = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] }; r.online = true; r.bookUntil = ''; });
  d.schedule[0].week.wed = [{ start: '09:00', end: '10:30' }];
  d.exceptions = [];
  fs.writeFileSync(file, JSON.stringify(d, null, 2));
  const sf = path.join(contentDir, 'content', 'settings.json');
  const s = JSON.parse(fs.readFileSync(sf, 'utf8'));
  s.booking = { enabled: true, slotMinutes: 30, daysAhead: 30, perSlot: 1, leadMinutes: 60, countryCode: '250' };
  fs.writeFileSync(sf, JSON.stringify(s, null, 2));
}
const ROW = JSON.parse(fs.readFileSync(path.join(contentDir, 'content', 'doctors.json'), 'utf8')).schedule[0];

const ownerPassword = 'owner-password-123';
const hash = execFileSync(process.execPath, ['-e', `process.stdout.write(require(${JSON.stringify(path.join(repoRoot, 'lib/auth.js'))}).hashPassword('${ownerPassword}'))`]).toString();
const APP_SECRET = 'test-app-secret';
Object.assign(process.env, {
  NODE_ENV: 'test', SESSION_SECRET: 'wa-secret-'.repeat(4), ADMIN_USERNAME: 'devamc', ADMIN_PASSWORD_HASH: hash,
  LOCAL_CONTENT_DIR: contentDir, LOCAL_DATA_DIR: dataDir, GITHUB_TOKEN: '',
  WHATSAPP_TOKEN: 'test-token', WHATSAPP_PHONE_NUMBER_ID: '123456789', WHATSAPP_APP_SECRET: APP_SECRET, WHATSAPP_VERIFY_TOKEN: 'verify-me',
});

// Fake Meta Graph API: records what is sent and answers with message ids.
const sent = [];
const realFetch = global.fetch;
global.fetch = async (url, opts) => {
  if (String(url).startsWith('https://graph.facebook.com/')) {
    const body = JSON.parse(opts.body);
    sent.push({ url: String(url), auth: opts.headers.Authorization, body });
    return new Response(JSON.stringify({ messages: [{ id: `wamid.${sent.length}` }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return realFetch(url, opts);
};

const { server } = require('../server');
let base;
test.before(() => new Promise((resolve) => server.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); })));
test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const post = (url, body, headers = {}) => realFetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
function signed(body) {
  const raw = JSON.stringify(body);
  const sig = `sha256=${crypto.createHmac('sha256', APP_SECRET).update(raw).digest('hex')}`;
  return realFetch(`${base}/api/whatsapp/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body: raw });
}
const readAll = () => {
  const dir = path.join(dataDir, 'appointments');
  return fs.existsSync(dir) ? fs.readdirSync(dir).flatMap((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).appointments) : [];
};

test('phone numbers are normalised', () => {
  const { normalizePhone } = require('../lib/booking');
  assert.equal(normalizePhone('0788 123 456'), '+250788123456');
  assert.equal(normalizePhone('788123456'), '+250788123456');
  assert.equal(normalizePhone('+250 788-123-456'), '+250788123456');
  assert.equal(normalizePhone('250788123456'), '+250788123456');
  assert.equal(normalizePhone('+44 7700 900123'), '+447700900123');
  assert.equal(normalizePhone('0252 123 456'), null, 'landline');
  assert.equal(normalizePhone('12'), null);
});

test('availability lists free slots and a booking takes one', async () => {
  const avail = await (await realFetch(`${base}/api/availability?scheduleId=${ROW.id}`)).json();
  const d = avail.days.find((x) => x.date === day);
  assert.deepEqual(d.slots, ['09:00', '09:30', '10:00']);
  assert.ok(avail.days.filter((x) => x.slots.length).every((x) => sched.dayKeyOf(x.date) === 'wed'));

  const res = await post('/api/appointments', { scheduleId: ROW.id, date: day, time: '09:30', name: 'Aline Mukamana', phone: '0788 123 456', email: 'aline@example.com', whatsappOk: true });
  const out = await res.json();
  assert.equal(res.status, 201, JSON.stringify(out));
  assert.match(out.reference, /^DV-[2-9A-Z]{5}$/);
  assert.equal(out.whatsapp, 'sent');

  // The patient got the booking template with the doctor, date, time and a Confirm button.
  const msg = sent.at(-1).body;
  assert.equal(sent.at(-1).url, 'https://graph.facebook.com/v21.0/123456789/messages');
  assert.equal(sent.at(-1).auth, 'Bearer test-token');
  assert.equal(msg.to, '250788123456');
  assert.equal(msg.template.name, 'deva_booking_received');
  const params = msg.template.components[0].parameters.map((p) => p.text);
  assert.equal(params[0], 'Aline');
  assert.equal(params[1], ROW.doctor);
  assert.equal(params[3], '9:30 AM');
  assert.equal(params[4], out.reference);
  const appt = readAll().find((a) => a.reference === out.reference);
  assert.equal(msg.template.components[1].parameters[0].payload, `CONFIRM:${appt.id}`);
  assert.equal(appt.messages[0].status, 'sent');

  const again = await (await realFetch(`${base}/api/availability?scheduleId=${ROW.id}`)).json();
  assert.deepEqual(again.days.find((x) => x.date === day).slots, ['09:00', '10:00']);
  const clash = await post('/api/appointments', { scheduleId: ROW.id, date: day, time: '09:30', name: 'Someone Else', phone: '0788 999 999', email: 'else@example.com' });
  assert.equal(clash.status, 409);
  const outside = await post('/api/appointments', { scheduleId: ROW.id, date: day, time: '12:00', name: 'Someone Else', phone: '0788 999 999', email: 'else@example.com' });
  assert.equal(outside.status, 400);
});

test('webhook: signature, receipts, Confirm button and free text', async () => {
  // The webhook answers first and saves just after, so wait for the saved result.
  const until = async (check, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (check()) return; } catch {} await new Promise((r) => setTimeout(r, 25)); } };
  const settle = () => new Promise((r) => setTimeout(r, 400));
  // Meta's verification handshake.
  assert.equal(await (await realFetch(`${base}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=42`)).text(), '42');
  assert.equal((await realFetch(`${base}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=42`)).status, 403);

  const appt = readAll().find((a) => a.name === 'Aline Mukamana');
  const waId = appt.messages[0].waId;
  const forged = await realFetch(`${base}/api/whatsapp/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=00' }, body: '{}' });
  assert.equal(forged.status, 401);

  const ts = String(Math.floor(Date.now() / 1000));
  const value = (v) => ({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: v }] }] });
  assert.equal((await signed(value({ statuses: [{ id: waId, status: 'delivered', timestamp: ts }, { id: waId, status: 'read', timestamp: ts }] }))).status, 200);
  await until(() => readAll().find((a) => a.id === appt.id).messages[0].status === 'read');
  assert.equal(readAll().find((a) => a.id === appt.id).messages[0].status, 'read');

  // Another number pressing a button with this booking's id must not change it.
  await signed(value({ messages: [{ from: '250788000000', id: 'wamid.x1', timestamp: ts, type: 'button', button: { payload: `CANCEL:${appt.id}`, text: 'Cancel' } }] }));
  await settle();
  assert.equal(readAll().find((a) => a.id === appt.id).status, 'new');

  const before = sent.length;
  await signed(value({ messages: [{ from: '250788123456', id: 'wamid.in1', timestamp: ts, type: 'button', button: { payload: `CONFIRM:${appt.id}`, text: 'Confirm' } }] }));
  await until(() => readAll().find((a) => a.id === appt.id).status === 'confirmed' && sent.length === before + 1);
  let now = readAll().find((a) => a.id === appt.id);
  assert.equal(now.status, 'confirmed');
  assert.ok(now.patientConfirmedAt);
  assert.equal(sent.length, before + 1, 'thank-you message sent');
  assert.equal(sent.at(-1).body.type, 'text');
  // Meta may deliver the same event twice; it is recorded once.
  await signed(value({ messages: [{ from: '250788123456', id: 'wamid.in1', timestamp: ts, type: 'button', button: { payload: `CONFIRM:${appt.id}`, text: 'Confirm' } }] }));
  await settle();
  assert.equal(readAll().find((a) => a.id === appt.id).messages.filter((m) => m.waId === 'wamid.in1').length, 1);

  await signed(value({ messages: [{ from: '250788123456', id: 'wamid.in2', timestamp: ts, type: 'text', text: { body: 'Can I come at 10 instead?' } }] }));
  await until(() => readAll().find((a) => a.id === appt.id).unread === true);
  now = readAll().find((a) => a.id === appt.id);
  assert.equal(now.unread, true);
  assert.equal(now.messages.at(-1).text, 'Can I come at 10 instead?');
});

test('staff: reply within 24 hours, move the booking, notify', async () => {
  const cookieRes = await post('/api/admin/login', { username: 'devamc', password: ownerPassword });
  const cookie = cookieRes.headers.get('set-cookie').split(';')[0];
  const api = async (method, url, body) => {
    const r = await realFetch(base + url, { method, headers: { Cookie: cookie, 'X-Requested-With': 'deva-admin', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json() };
  };
  const list = await api('GET', '/api/appointments');
  assert.equal(list.data.whatsapp, 'connected');
  const appt = list.data.appointments.find((a) => a.name === 'Aline Mukamana');

  const reply = await api('PATCH', `/api/appointments/${appt.id}`, { file: appt.file, reply: 'Yes, 10:00 works. See you then.', markRead: true });
  assert.equal(reply.status, 200, JSON.stringify(reply.data));
  assert.equal(reply.data.appointment.messages.at(-1).status, 'sent');
  assert.equal(reply.data.appointment.unread, false);

  const move = await api('PATCH', `/api/appointments/${appt.id}`, { file: appt.file, date: day, time: '10:00' });
  assert.equal(move.status, 200, JSON.stringify(move.data));
  assert.equal(move.data.appointment.time, '10:00');
  const notify = await api('PATCH', `/api/appointments/${appt.id}`, { file: move.data.appointment.file, notify: 'confirmed' });
  assert.equal(notify.status, 200);
  assert.equal(sent.at(-1).body.template.name, 'deva_appointment_confirmed');
  assert.equal(sent.at(-1).body.template.components[0].parameters[3].text, '10:00 AM');

  // Done: one WhatsApp thank-you with the review link, not repeated if marked Done again.
  const done = await api('PATCH', `/api/appointments/${appt.id}`, { file: move.data.appointment.file, status: 'completed' });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal(sent.at(-1).body.template.name, 'deva_visit_thank_you');
  assert.equal(done.data.appointment.messages.at(-1).kind, 'thanks');
  const count = sent.length;
  await api('PATCH', `/api/appointments/${appt.id}`, { file: move.data.appointment.file, status: 'completed' });
  assert.equal(sent.length, count, 'no second thank-you');

  // The old 09:30 slot is free again; 10:00 is taken.
  const avail = await (await realFetch(`${base}/api/availability?scheduleId=${ROW.id}`)).json();
  assert.deepEqual(avail.days.find((x) => x.date === day).slots, ['09:00', '09:30']);
});

test('360dialog: sends with its key and accepts its webhook by ?key=', async () => {
  const wa = require('../lib/whatsapp');
  const c = wa.config({ WHATSAPP_360DIALOG_KEY: 'd360-test-key', WHATSAPP_VERIFY_TOKEN: 'a-long-random-verify-token' });
  assert.ok(wa.isConfigured(c));
  const calls = [];
  const fake = async (url, opts) => { calls.push({ url: String(url), headers: opts.headers, body: JSON.parse(opts.body) }); return new Response(JSON.stringify({ messages: [{ id: 'wamid.d1' }] }), { status: 200 }); };
  const id = await wa.sendTemplate(c, { to: '+250788123456', kind: 'thanks', values: ['Aline', 'Dr A', 'Monday 4 January', '10:00 AM', 'DV-1'], appointmentId: 'x' }, fake);
  assert.equal(id, 'wamid.d1');
  assert.equal(calls[0].url, 'https://waba-v2.360dialog.io/messages');
  assert.equal(calls[0].headers['D360-API-KEY'], 'd360-test-key');
  assert.ok(!calls[0].headers.Authorization);
  assert.equal(calls[0].body.template.name, 'deva_visit_thank_you');
  assert.equal(calls[0].body.to, '250788123456');
  assert.ok(wa.verifyKey(c, 'a-long-random-verify-token'));
  assert.ok(!wa.verifyKey(c, 'wrong'));
  assert.ok(!wa.verifyKey(wa.config({ WHATSAPP_VERIFY_TOKEN: 'a-long-random-verify-token' }), 'a-long-random-verify-token'), 'key check only when 360dialog is used');
});

test('spam: sales pitches are kept but nobody is notified; instant form posts are ignored', async () => {
  const before = sent.length;
  const res = await post('/api/appointments', { name: 'Sameer Malik', phone: '0788 900 900', message: 'I can put your clinic on the first page of Google with our SEO services.', formMs: 42000 }, { 'X-Forwarded-For': '10.7.7.1' });
  assert.equal(res.status, 201);
  const ref = (await res.json()).reference;
  const saved = readAll().find((a) => a.reference === ref);
  assert.equal(saved.status, 'cancelled');
  assert.equal(saved.spam.reason, 'reads like a sales pitch');
  assert.deepEqual(saved.outbox, []);
  assert.equal(sent.length, before, 'no WhatsApp message');

  const real = await post('/api/appointments', { name: 'Jean Uwase', phone: '0788 900 901', message: 'Tooth pain, email me at jean.uwase@gmail.com', formMs: 30000 }, { 'X-Forwarded-For': '10.7.7.2' });
  assert.equal(real.status, 201);
  const realRef = (await real.json()).reference;
  const realSaved = readAll().find((a) => a.reference === realRef);
  assert.equal(realSaved.status, 'new');
  assert.equal(realSaved.spam, undefined);

  const count = readAll().length;
  const bot = await post('/api/appointments', { name: 'Bot', phone: '0788 900 902', formMs: 300 }, { 'X-Forwarded-For': '10.7.7.3' });
  assert.equal(bot.status, 200);
  assert.equal(readAll().length, count, 'not saved');
});
