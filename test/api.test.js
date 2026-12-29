'use strict';
// End-to-end tests for the admin API using local storage in a temporary copy of the site.
// Run with: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deva-test-'));
const contentDir = path.join(tmp, 'site');
const dataDir = path.join(tmp, 'data');
fs.mkdirSync(path.join(contentDir, 'content'), { recursive: true });
for (const f of fs.readdirSync(path.join(repoRoot, 'content'))) fs.copyFileSync(path.join(repoRoot, 'content', f), path.join(contentDir, 'content', f));
// Fixed test schedule, independent of what staff have saved: Dr. Odile (19) works Wednesdays only, 09:00–11:00.
{
  const file = path.join(contentDir, 'content', 'doctors.json');
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  const row = d.schedule.find((r) => r.doctorId === 19);
  row.week = { mon: [], tue: [], wed: [{ start: '09:00', end: '11:00' }], thu: [], fri: [], sat: [], sun: [] };
  row.online = true; row.bookUntil = '';
  d.exceptions = [];
  fs.writeFileSync(file, JSON.stringify(d, null, 2));
  const settingsFile = path.join(contentDir, 'content', 'settings.json');
  const s = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  s.booking = { enabled: true, slotMinutes: 30, daysAhead: 30, perSlot: 1, leadMinutes: 0, countryCode: '250' };
  fs.writeFileSync(settingsFile, JSON.stringify(s, null, 2));
}

const ownerPassword = 'owner-password-123';
const hash = execFileSync(process.execPath, ['-e', `process.stdout.write(require('${path.join(repoRoot, 'lib/auth.js').replace(/\\/g, '/')}').hashPassword('${ownerPassword}'))`]).toString();
Object.assign(process.env, {
  NODE_ENV: 'test', PORT: '0', SESSION_SECRET: 'test-secret-'.repeat(4), ADMIN_USERNAME: 'devamc', ADMIN_PASSWORD_HASH: hash,
  LOCAL_CONTENT_DIR: contentDir, LOCAL_DATA_DIR: dataDir, GITHUB_TOKEN: '',
});
const { server } = require('../server');

let base;
test.before(() => new Promise((resolve) => server.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); })));
test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

function client() {
  let cookie = '';
  return async (method, url, body, headers = {}) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), 'X-Requested-With': 'deva-admin', ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  };
}

test('rejects bad passwords and accepts the owner', async () => {
  const api = client();
  assert.equal((await api('POST', '/api/admin/login', { username: 'devamc', password: 'nope' })).status, 401);
  assert.equal((await api('GET', '/api/content/home')).status, 401);
  const ok = await api('POST', '/api/admin/login', { username: 'devamc', password: ownerPassword });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.role, 'admin');
  const session = await api('GET', '/api/admin/session');
  assert.equal(session.data.authenticated, true);
});

test('editing a doctor regenerates their page and the home page', async () => {
  const api = client();
  await api('POST', '/api/admin/login', { username: 'devamc', password: ownerPassword });
  const { data } = await api('GET', '/api/content/doctors');
  const doctors = data.data;
  doctors.doctors[0].shortDescription = 'Updated from the test suite.';
  doctors.doctors.push({ name: 'Dr. Test Person', designation: 'Tester', specialtyId: 5, photo: '/x.jpg', location: 'Kigali', shortDescription: 'New doctor', published: true });
  const saved = await api('PUT', '/api/content/doctors', { data: doctors, version: data.version });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const added = saved.data.data.doctors.find((d) => d.name === 'Dr. Test Person');
  assert.ok(added.id > 20 && added.slug === 'dr-test-person');
  const page = fs.readFileSync(path.join(contentDir, 'doctors', 'dr-test-person', String(added.id), 'index.html'), 'utf8');
  assert.match(page, /Dr\. Test Person/);
  assert.match(fs.readFileSync(path.join(contentDir, 'index.html'), 'utf8'), /Dr\. Test Person/);
  // A stale version is refused instead of overwriting someone else's change.
  const stale = await api('PUT', '/api/content/doctors', { data: doctors, version: data.version });
  assert.equal(stale.status, 409);
  // Unpublishing removes the generated page.
  const fresh = (await api('GET', '/api/content/doctors')).data;
  fresh.data.doctors.find((d) => d.id === added.id).published = false;
  assert.equal((await api('PUT', '/api/content/doctors', { data: fresh.data, version: fresh.version })).status, 200);
  assert.equal(fs.existsSync(path.join(contentDir, 'doctors', 'dr-test-person', String(added.id), 'index.html')), false);
});

test('rich text is sanitised', async () => {
  const api = client();
  await api('POST', '/api/admin/login', { username: 'devamc', password: ownerPassword });
  const { data } = await api('GET', '/api/content/posts');
  data.data.posts[0].body = '<p onclick="x()">Hi<script>alert(1)</script><img src="javascript:alert(1)"><iframe src="https://evil.example/"></iframe></p>';
  const saved = await api('PUT', '/api/content/posts', { data: data.data, version: data.version });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.data.posts[0].body, '<p>Hi<img /></p>');
});

test('roles: receptionist sees appointments but cannot edit content or users', async () => {
  const admin = client();
  await admin('POST', '/api/admin/login', { username: 'devamc', password: ownerPassword });
  const created = await admin('POST', '/api/users', { username: 'reception', name: 'Front Desk', role: 'receptionist', password: 'reception-pass-1' });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(fs.readFileSync(path.join(dataDir, 'users.json'), 'utf8').includes('reception-pass-1'), false);

  const public1 = await fetch(`${base}/api/appointments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Jane Patient', phone: '+250 788 000 000', doctorId: 19, message: 'Check-up' }) });
  assert.equal(public1.status, 201);
  const bot = await fetch(`${base}/api/appointments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Bot', phone: '+250 788 000 000', website: 'spam' }) });
  assert.equal(bot.status, 200);
  // Dr. Odile Murekatete (19) works Wednesdays only in this test; 2030-01-07 is a Monday.
  const monday = await fetch(`${base}/api/appointments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Jane Patient', phone: '+250 788 000 000', doctorId: 19, preferredDate: '2030-01-07' }) });
  assert.equal(monday.status, 400);
  assert.match((await monday.json()).error, /not available/);
  const past = await fetch(`${base}/api/appointments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Jane Patient', phone: '+250 788 000 000', preferredDate: '2020-01-01' }) });
  assert.equal(past.status, 400);
  const badPhone = await fetch(`${base}/api/appointments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'X Y', phone: 'abc' }) });
  assert.equal(badPhone.status, 400);

  const desk = client();
  assert.equal((await desk('POST', '/api/admin/login', { username: 'reception', password: 'reception-pass-1' })).status, 200);
  const list = await desk('GET', '/api/appointments');
  assert.equal(list.status, 200);
  assert.equal(list.data.appointments.length, 1);
  const appt = list.data.appointments[0];
  assert.equal(appt.doctorName, 'Dr. Odile MUREKATETE');
  const upd = await desk('PATCH', `/api/appointments/${appt.id}`, { file: appt.file, status: 'confirmed', note: 'Booked Wed 10:00' });
  assert.equal(upd.status, 200);
  assert.equal(upd.data.appointment.status, 'confirmed');
  assert.equal((await desk('PUT', '/api/content/home', { data: {} })).status, 403);
  assert.equal((await desk('GET', '/api/users')).status, 403);
  assert.equal((await desk('PATCH', `/api/appointments/${appt.id}`, { file: appt.file, status: 'done' }, { 'X-Requested-With': '' })).status, 403);

  // Staff cannot change their own password; only an administrator can.
  const selfChange = await desk('PUT', '/api/me/password', { current: 'reception-pass-1', password: 'my-own-pass-99' });
  assert.equal(selfChange.status, 403);
  assert.equal((await client()('POST', '/api/admin/login', { username: 'reception', password: 'my-own-pass-99' })).status, 401);
  assert.equal((await admin('PUT', `/api/users/${created.data.user.id}`, { username: 'reception', name: 'Front Desk', role: 'receptionist', password: 'admin-set-pass-1' })).status, 200);
  assert.equal((await desk('GET', '/api/appointments')).status, 401); // old session ends after a reset
  assert.equal((await desk('POST', '/api/admin/login', { username: 'reception', password: 'admin-set-pass-1' })).status, 200);

  // Deactivating the user ends their session immediately.
  const uid = created.data.user.id;
  assert.equal((await admin('PUT', `/api/users/${uid}`, { username: 'reception', name: 'Front Desk', role: 'receptionist', active: false })).status, 200);
  assert.equal((await desk('GET', '/api/appointments')).status, 401);
});

test('media upload accepts images and rejects other files', async () => {
  const api = client();
  await api('POST', '/api/admin/login', { username: 'devamc', password: ownerPassword });
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const up = await api('POST', '/api/media', { filename: 'My Photo.PNG', data: png.toString('base64') });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  assert.match(up.data.url, /^\/assets\/uploads\/media-uploader\/my-photo\d+\.png$/);
  const html = await api('POST', '/api/media', { filename: 'x.html', data: Buffer.from('<script>').toString('base64') });
  assert.equal(html.status, 415);
  const list = await api('GET', '/api/media');
  assert.ok(list.data.files.some((f) => f.url === up.data.url));
});
