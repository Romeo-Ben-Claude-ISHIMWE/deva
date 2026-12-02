'use strict';
// Deva Medical Center admin API.
// On DigitalOcean only /api/* reaches this service; the static site serves everything else,
// including the dashboard at /admin/. Locally it also serves the site for development.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { GitHubRepo, LocalRepo } = require('./lib/storage');
const auth = require('./lib/auth');
const content = require('./lib/content');
const schedule = require('./cms/schedule');

const root = __dirname;
loadEnvFile(path.join(root, '.env'));

const config = {
  port: Number(process.env.PORT || 8080),
  production: process.env.NODE_ENV === 'production',
  sessionSecret: process.env.SESSION_SECRET || '',
  bootstrapUser: process.env.ADMIN_USERNAME || '',
  bootstrapHash: process.env.ADMIN_PASSWORD_HASH || '',
  githubToken: process.env.GITHUB_TOKEN || '',
  contentRepo: process.env.CONTENT_REPO || 'Romeo-Ben-Claude-ISHIMWE/deva',
  contentBranch: process.env.CONTENT_BRANCH || 'main',
  dataRepo: process.env.DATA_REPO || '',
  dataBranch: process.env.DATA_BRANCH || 'main',
  localDataDir: process.env.LOCAL_DATA_DIR || path.join(root, '.data'),
};

const contentRepo = config.githubToken
  ? new GitHubRepo({ token: config.githubToken, repo: config.contentRepo, branch: config.contentBranch })
  : new LocalRepo(process.env.LOCAL_CONTENT_DIR || root);
const dataRepo = config.githubToken && config.dataRepo
  ? new GitHubRepo({ token: config.githubToken, repo: config.dataRepo, branch: config.dataBranch })
  : new LocalRepo(config.localDataDir);

const MEDIA_DIR = 'assets/uploads/media-uploader/';
const MEDIA_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf' };
const MAX_UPLOAD = 6 * 1024 * 1024;
const COOKIE = 'deva_admin_session';

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

// ------------------------------------------------------------------ http helpers
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

function send(res, status, body, type = 'application/json; charset=utf-8', headers = {}) {
  res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}
const json = (res, status, body, headers) => send(res, status, JSON.stringify(body), 'application/json; charset=utf-8', headers);

function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').filter((p) => p.includes('=')).map((p) => {
    const i = p.indexOf('=');
    return [p.slice(0, i).trim(), decodeURIComponent(p.slice(i + 1).trim())];
  }));
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) { reject(new HttpError(413, 'Request too large.')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new HttpError(400, 'Invalid JSON.')); }
    });
    req.on('error', reject);
  });
}

function clientIp(req) {
  return String(req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket.remoteAddress || 'unknown').trim();
}

const limits = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const record = limits.get(key);
  if (!record || record.resetAt < now) { limits.set(key, { count: 1, resetAt: now + windowMs }); return false; }
  record.count += 1;
  return record.count > max;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of limits) if (v.resetAt < now) limits.delete(k); }, 60000).unref();

// ------------------------------------------------------------------ users
let usersCache = null;
async function loadUsers(fresh = false) {
  if (!fresh && usersCache && Date.now() - usersCache.at < 20000) return usersCache.users;
  const data = await dataRepo.readJSON('users.json', { users: [] });
  usersCache = { users: data.users || [], at: Date.now() };
  return usersCache.users;
}
function bootstrapUser() {
  if (!config.bootstrapUser || !config.bootstrapHash) return null;
  return { id: 'owner', username: config.bootstrapUser, name: 'Site owner', role: 'admin', passwordHash: config.bootstrapHash, active: true, builtIn: true };
}
async function findUser(predicate) {
  const owner = bootstrapUser();
  if (owner && predicate(owner)) return owner;
  return (await loadUsers()).find(predicate) || null;
}

async function currentUser(req) {
  if (!config.sessionSecret) return null;
  const payload = auth.verifyToken(config.sessionSecret, parseCookies(req)[COOKIE]);
  if (!payload) return null;
  const user = await findUser((u) => u.id === payload.uid);
  if (!user || user.active === false || auth.passwordStamp(user.passwordHash) !== payload.st) return null;
  return user;
}

function sessionCookie(value, maxAge) {
  return `${COOKIE}=${encodeURIComponent(value)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${config.production ? '; Secure' : ''}`;
}

// ------------------------------------------------------------------ routes
const routes = [];
const route = (method, pattern, options, handler) => routes.push({ method, pattern, options, handler });

route('POST', '/api/admin/login', { public: true }, async (req, res) => {
  if (!config.sessionSecret) throw new HttpError(503, 'Admin sign-in is not configured (SESSION_SECRET missing).');
  if (rateLimit(`login:${clientIp(req)}`, 10, 15 * 60 * 1000)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
  const body = await readBody(req, 8 * 1024);
  const username = String(body.username || '').trim().toLowerCase();
  const user = await findUser((u) => u.username.toLowerCase() === username || (u.email && u.email.toLowerCase() === username));
  const ok = user && user.active !== false && auth.verifyPassword(String(body.password || ''), user.passwordHash);
  if (!ok) {
    if (!user) auth.verifyPassword('x'.repeat(12), auth.hashPassword('timing-equaliser')); // keep timing similar
    throw new HttpError(401, 'Wrong username or password.');
  }
  limits.delete(`login:${clientIp(req)}`);
  json(res, 200, { ok: true, user: auth.publicUser(user) }, { 'Set-Cookie': sessionCookie(auth.createSession(config.sessionSecret, user), auth.SESSION_HOURS * 3600) });
});

route('POST', '/api/admin/logout', { public: true, noBody: true }, async (req, res) => {
  json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
});

route('GET', '/api/admin/session', { public: true }, async (req, res) => {
  const user = await currentUser(req);
  json(res, 200, {
    authenticated: Boolean(user),
    user: user ? { ...auth.publicUser(user), permissions: auth.ROLES[user.role].can } : null,
    storage: { content: contentRepo.kind, data: dataRepo.kind },
  });
});

route('GET', '/api/dashboard', { permission: 'dashboard' }, async (req, res, { user }) => {
  const out = { user: auth.publicUser(user), storage: { content: contentRepo.kind, data: dataRepo.kind } };
  if (auth.can(user, 'content')) {
    const [doctors, departments, posts, pages] = await Promise.all(['doctors', 'departments', 'posts', 'pages'].map((n) => contentRepo.readJSON(`content/${n}.json`, {})));
    out.counts = {
      doctors: (doctors.doctors || []).length, departments: (departments.departments || []).length,
      posts: (posts.posts || []).filter((p) => p.status === 'published').length, drafts: (posts.posts || []).filter((p) => p.status === 'draft').length,
      pages: (pages.pages || []).length,
    };
    out.recentPosts = (posts.posts || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 5).map((p) => ({ id: p.id, title: p.title, date: p.date, status: p.status }));
  }
  if (auth.can(user, 'appointments')) {
    const items = await readAppointments(monthKey(new Date()));
    const prev = await readAppointments(monthKey(new Date(Date.now() - 31 * 86400000)));
    const all = [...items, ...prev];
    out.appointments = { new: all.filter((a) => a.status === 'new').length, thisMonth: items.length, latest: all.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5).map(summaryAppointment) };
  }
  json(res, 200, out);
});

// --- content ---------------------------------------------------------------
const CONTENT_PERMISSION = { settings: 'settings', home: 'content', doctors: 'content', departments: 'content', posts: 'content', pages: 'content' };

route('GET', /^\/api\/content\/(settings|home|doctors|departments|posts|pages)$/, { permission: 'dashboard' }, async (req, res, { user, params }) => {
  const name = params[1];
  // Receptionists may read the doctor list (to show names on appointments) but not edit it.
  if (!auth.can(user, CONTENT_PERMISSION[name]) && !(name === 'doctors' && auth.can(user, 'appointments'))) throw new HttpError(403, 'You do not have access to this section.');
  const file = `content/${name}.json`;
  const [data, version] = await Promise.all([contentRepo.readJSON(file, {}), contentRepo.version(file)]);
  json(res, 200, { data, version });
});

route('PUT', /^\/api\/content\/(settings|home|doctors|departments|posts|pages)$/, { permission: 'dashboard', limit: 3 * 1024 * 1024 }, async (req, res, { user, params, body }) => {
  const name = params[1];
  if (!auth.can(user, CONTENT_PERMISSION[name])) throw new HttpError(403, 'You do not have access to this section.');
  const data = content.normalize(name, body.data);
  const file = `content/${name}.json`;
  const message = `${String(body.summary || `Update ${name}`).slice(0, 120)}\n\nEdited in the Deva dashboard by ${user.name || user.username} (${user.role}).`;
  const result = await contentRepo.commit(message, async (repo) => {
    const current = await repo.readFile(file);
    const currentVersion = current ? require('./lib/storage').blobSha(current) : null;
    if (body.version && currentVersion && body.version !== currentVersion) {
      throw new HttpError(409, 'Someone else saved this section while you were editing. Reload to see their changes, then make your edit again.');
    }
    return content.buildSave(repo, name, data);
  });
  json(res, 200, { ok: true, data, version: await contentRepo.version(file), changed: result.changed, commit: result.sha, storage: contentRepo.kind });
});

// --- media -------------------------------------------------------------------
function sniffType(buffer) {
  if (buffer.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.slice(0, 4).toString() === 'RIFF' && buffer.slice(8, 12).toString() === 'WEBP') return 'webp';
  if (buffer.slice(0, 4).toString() === 'GIF8') return 'gif';
  if (buffer.slice(0, 5).toString() === '%PDF-') return 'pdf';
  return null;
}

route('GET', '/api/media', { permission: 'media' }, async (req, res) => {
  const files = (await contentRepo.list(MEDIA_DIR))
    .filter((f) => /\.(png|jpe?g|webp|gif|pdf)$/i.test(f.path) && !/\/(thumb|grid|tiny|large|semi-large)-/.test(f.path))
    .map((f) => ({ url: `/${f.path}`, name: f.path.slice(MEDIA_DIR.length), size: f.size }));
  files.sort((a, b) => (extractStamp(b.name) - extractStamp(a.name)) || a.name.localeCompare(b.name));
  json(res, 200, { files });
});
function extractStamp(name) { const m = name.match(/(\d{10,13})(?:\.\w+)$/); return m ? Number(m[1].slice(0, 10)) : 0; }

// Lets the dashboard preview an upload before the next deploy has published it.
route('GET', '/api/media/file', { permission: 'dashboard' }, async (req, res, { url }) => {
  const rel = String(url.searchParams.get('path') || '').replace(/^\/+/, '');
  if (!rel.startsWith(MEDIA_DIR) || rel.includes('..')) throw new HttpError(400, 'Invalid path.');
  const data = await contentRepo.readFile(rel);
  if (!data) throw new HttpError(404, 'Not found.');
  const ext = rel.split('.').pop().toLowerCase();
  send(res, 200, data, MEDIA_TYPES[ext] || 'application/octet-stream', { 'Cache-Control': 'private, max-age=300', 'Content-Security-Policy': "default-src 'none'" });
});

route('POST', '/api/media', { permission: 'media', limit: Math.ceil(MAX_UPLOAD * 1.4) + 4096 }, async (req, res, { user, body }) => {
  const buffer = Buffer.from(String(body.data || '').replace(/^data:[^,]+,/, ''), 'base64');
  if (!buffer.length) throw new HttpError(400, 'Empty file.');
  if (buffer.length > MAX_UPLOAD) throw new HttpError(413, 'Files must be 6 MB or smaller. Resize the image and try again.');
  const type = sniffType(buffer);
  if (!type) throw new HttpError(415, 'Only PNG, JPG, WebP, GIF and PDF files can be uploaded.');
  const base = content.slugify(String(body.filename || 'upload').replace(/\.[^.]+$/, '')).replace(/\./g, '-').slice(0, 50) || 'upload';
  const name = `${base}${Math.floor(Date.now() / 1000)}.${type}`;
  const rel = MEDIA_DIR + name;
  const result = await contentRepo.commit(`Upload ${name}\n\nUploaded in the Deva dashboard by ${user.name || user.username}.`, async () => [{ path: rel, content: buffer }]);
  json(res, 200, { ok: true, url: `/${rel}`, name, size: buffer.length, commit: result.sha });
});

route('DELETE', '/api/media', { permission: 'media:delete' }, async (req, res, { user, url }) => {
  const rel = String(url.searchParams.get('path') || '').replace(/^\/+/, '');
  if (!rel.startsWith(MEDIA_DIR) || rel.includes('..') || rel.slice(MEDIA_DIR.length).includes('/')) throw new HttpError(400, 'Invalid path.');
  for (const name of content.CONTENT_FILES) {
    const raw = await contentRepo.readFile(`content/${name}.json`);
    if (raw && raw.toString('utf8').includes(`/${rel}`)) throw new HttpError(409, `This file is still used in ${name}. Remove it there first.`);
  }
  await contentRepo.commit(`Delete ${rel.slice(MEDIA_DIR.length)}\n\nDeleted in the Deva dashboard by ${user.name || user.username}.`, async () => [{ path: rel, content: null }]);
  json(res, 200, { ok: true });
});

// --- appointments ------------------------------------------------------------
const monthKey = (d) => d.toISOString().slice(0, 7);
const appointmentsFile = (month) => `appointments/${month}.json`;
async function readAppointments(month) { return (await dataRepo.readJSON(appointmentsFile(month), { appointments: [] })).appointments || []; }
const summaryAppointment = (a) => ({ id: a.id, createdAt: a.createdAt, name: a.name, doctorName: a.doctorName, status: a.status });
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

route('POST', '/api/appointments', { public: true, limit: 16 * 1024 }, async (req, res, { body }) => {
  if (rateLimit(`appt:${clientIp(req)}`, 5, 10 * 60 * 1000)) throw new HttpError(429, 'Too many requests. Please call us instead.');
  if (body.website) return json(res, 200, { ok: true }); // honeypot: quietly ignore bots
  const name = clean(body.name, 120);
  const phone = clean(body.phone, 40);
  if (name.length < 2) throw new HttpError(400, 'Please enter your name.');
  if (!/^[+()\d\s.-]{7,40}$/.test(phone)) throw new HttpError(400, 'Please enter a valid phone number.');
  const email = clean(body.email, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Please check your email address.');
  const doctorsData = await contentRepo.readJSON('content/doctors.json', {});
  const doctor = (doctorsData.doctors || []).find((d) => String(d.id) === String(body.doctorId));
  const preferredDate = /^\d{4}-\d{2}-\d{2}$/.test(body.preferredDate || '') ? body.preferredDate : '';
  if (preferredDate) {
    const today = schedule.todayInClinic();
    if (preferredDate < today) throw new HttpError(400, 'Please choose today or a later date.');
    const rows = doctor ? (doctorsData.schedule || []).filter((r) => r.doctorId === doctor.id) : [];
    if (rows.length && !rows.some((r) => schedule.availabilityOn(r, preferredDate, doctorsData.exceptions).slots.length)) {
      throw new HttpError(400, `${doctor.name} is not available on that date. Please pick another day or call us.`);
    }
  }
  const now = new Date();
  const record = {
    id: `${now.getTime().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    createdAt: now.toISOString(), status: 'new', name, phone, email,
    doctorId: doctor ? doctor.id : null, doctorName: doctor ? doctor.name : '',
    department: clean(body.department, 120), preferredDate, message: clean(body.message, 2000), page: clean(body.page, 200), notes: [],
  };
  const file = appointmentsFile(monthKey(now));
  await dataRepo.commit('New appointment request', async (repo) => {
    const data = await repo.readJSON(file, { appointments: [] });
    data.appointments = [...(data.appointments || []), record];
    return [{ path: file, content: data }];
  });
  json(res, 201, { ok: true });
});

route('GET', '/api/appointments', { permission: 'appointments' }, async (req, res, { url }) => {
  const month = /^\d{4}-\d{2}$/.test(url.searchParams.get('month') || '') ? url.searchParams.get('month') : monthKey(new Date());
  const files = await dataRepo.list('appointments/');
  const months = files.map((f) => (f.path.match(/appointments\/(\d{4}-\d{2})\.json$/) || [])[1]).filter(Boolean).sort().reverse();
  const items = (await readAppointments(month)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  json(res, 200, { month, months: months.includes(month) ? months : [month, ...months], appointments: items });
});

const STATUSES = ['new', 'contacted', 'confirmed', 'completed', 'cancelled', 'no-show'];
route('PATCH', /^\/api\/appointments\/([\w-]+)$/, { permission: 'appointments' }, async (req, res, { user, params, body }) => {
  const month = /^\d{4}-\d{2}$/.test(body.month || '') ? body.month : null;
  if (!month) throw new HttpError(400, 'Missing month.');
  if (body.status && !STATUSES.includes(body.status)) throw new HttpError(400, 'Unknown status.');
  let updated = null;
  await dataRepo.commit(`Update appointment ${params[1]}`, async (repo) => {
    const file = appointmentsFile(month);
    const data = await repo.readJSON(file, { appointments: [] });
    const item = (data.appointments || []).find((a) => a.id === params[1]);
    if (!item) throw new HttpError(404, 'Appointment not found.');
    if (body.status) item.status = body.status;
    if (body.note) item.notes = [...(item.notes || []), { at: new Date().toISOString(), by: user.name || user.username, text: clean(body.note, 1000) }];
    item.updatedAt = new Date().toISOString();
    updated = item;
    return [{ path: file, content: data }];
  });
  json(res, 200, { ok: true, appointment: updated });
});

// --- users -------------------------------------------------------------------
route('GET', '/api/users', { permission: 'users' }, async (req, res) => {
  const owner = bootstrapUser();
  const users = (await loadUsers(true)).map(auth.publicUser);
  json(res, 200, { users: owner ? [auth.publicUser(owner), ...users] : users, roles: Object.fromEntries(Object.entries(auth.ROLES).map(([k, v]) => [k, v.label])) });
});

async function saveUsers(message, mutate) {
  let result;
  await dataRepo.commit(message, async (repo) => {
    const data = await repo.readJSON('users.json', { users: [] });
    data.users = data.users || [];
    result = mutate(data.users);
    return [{ path: 'users.json', content: data }];
  });
  usersCache = null;
  return result;
}

function validateUserFields(body, users, existingId) {
  const username = String(body.username || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new HttpError(400, 'Username: 3–40 letters, numbers, dots, dashes or underscores.');
  const owner = bootstrapUser();
  if ((owner && owner.username.toLowerCase() === username) || users.some((u) => u.id !== existingId && u.username === username)) throw new HttpError(409, 'That username is taken.');
  if (!auth.ROLES[body.role]) throw new HttpError(400, 'Choose a role.');
  const email = String(body.email || '').trim().slice(0, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Check the email address.');
  return { username, email, name: String(body.name || '').trim().slice(0, 100) || username, role: body.role };
}

route('POST', '/api/users', { permission: 'users' }, async (req, res, { user, body }) => {
  const problem = auth.passwordProblem(body.password);
  if (problem) throw new HttpError(400, problem);
  const created = await saveUsers(`Add user\n\nBy ${user.username}.`, (users) => {
    const fields = validateUserFields(body, users);
    const record = { id: `u_${crypto.randomBytes(6).toString('hex')}`, ...fields, passwordHash: auth.hashPassword(body.password), active: true, createdAt: new Date().toISOString() };
    users.push(record);
    return record;
  });
  json(res, 201, { ok: true, user: auth.publicUser(created) });
});

route('PUT', /^\/api\/users\/(u_[a-f0-9]+)$/, { permission: 'users' }, async (req, res, { user, params, body }) => {
  if (body.password) { const problem = auth.passwordProblem(body.password); if (problem) throw new HttpError(400, problem); }
  const saved = await saveUsers(`Update user\n\nBy ${user.username}.`, (users) => {
    const target = users.find((u) => u.id === params[1]);
    if (!target) throw new HttpError(404, 'User not found.');
    const fields = validateUserFields(body, users, target.id);
    const active = body.active !== false;
    if (target.id === user.id && (!active || fields.role !== 'admin')) throw new HttpError(400, 'You cannot remove your own administrator access.');
    Object.assign(target, fields, { active });
    if (body.password) target.passwordHash = auth.hashPassword(body.password);
    return target;
  });
  json(res, 200, { ok: true, user: auth.publicUser(saved) });
});

route('DELETE', /^\/api\/users\/(u_[a-f0-9]+)$/, { permission: 'users' }, async (req, res, { user, params }) => {
  if (params[1] === user.id) throw new HttpError(400, 'You cannot delete your own account.');
  await saveUsers(`Remove user\n\nBy ${user.username}.`, (users) => {
    const i = users.findIndex((u) => u.id === params[1]);
    if (i === -1) throw new HttpError(404, 'User not found.');
    users.splice(i, 1);
  });
  json(res, 200, { ok: true });
});

route('PUT', '/api/me/password', { permission: 'dashboard' }, async (req, res, { user, body }) => {
  if (user.builtIn) throw new HttpError(400, 'The site owner password is set in the DigitalOcean environment settings (ADMIN_PASSWORD_HASH).');
  if (!auth.verifyPassword(String(body.current || ''), user.passwordHash)) throw new HttpError(400, 'Your current password is wrong.');
  const problem = auth.passwordProblem(body.password);
  if (problem) throw new HttpError(400, problem);
  const saved = await saveUsers('Change password', (users) => {
    const target = users.find((u) => u.id === user.id);
    target.passwordHash = auth.hashPassword(body.password);
    return target;
  });
  json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.createSession(config.sessionSecret, saved), auth.SESSION_HOURS * 3600) });
});

// ------------------------------------------------------------------ dispatch
async function handleApi(req, res, url) {
  for (const r of routes) {
    if (r.method !== req.method) continue;
    const params = typeof r.pattern === 'string' ? (r.pattern === url.pathname ? [url.pathname] : null) : url.pathname.match(r.pattern);
    if (!params) continue;
    const ctx = { url, params };
    if (!r.options.public) {
      // Custom header + SameSite=Strict cookie: other sites cannot forge these requests.
      if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'deva-admin') throw new HttpError(403, 'Missing request header.');
      ctx.user = await currentUser(req);
      if (!ctx.user) throw new HttpError(401, 'Please sign in again.');
      if (r.options.permission && !auth.can(ctx.user, r.options.permission)) throw new HttpError(403, 'Your role does not allow this.');
    }
    if (['POST', 'PUT', 'PATCH'].includes(req.method) && r.pattern !== '/api/admin/login' && !r.options.noBody) {
      if (!/^application\/json/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Send JSON.');
      ctx.body = await readBody(req, r.options.limit || 64 * 1024);
    }
    return r.handler(req, res, ctx);
  }
  throw new HttpError(404, 'Not found.');
}

const STATIC_TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.xml': 'application/xml', '.pdf': 'application/pdf' };

// Local development only; DigitalOcean's static site component serves these in production.
function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname).replace(/^\/+/, ''); } catch { return send(res, 400, 'Bad request', 'text/plain'); }
  if (rel.split('/').some((part) => part.startsWith('.')) || /^(node_modules|lib)\//.test(rel) || rel === 'server.js') return send(res, 404, 'Not found', 'text/plain');
  let file = path.resolve(root, rel);
  if (file !== root && !file.startsWith(root + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  send(res, 200, fs.readFileSync(file), STATIC_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', { 'Cache-Control': 'no-cache' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    try {
      await handleApi(req, res, url);
    } catch (error) {
      const status = error.status && error.status < 600 ? error.status : 500;
      if (status >= 500) console.error(error);
      if (!res.headersSent) json(res, status, { error: status >= 500 && !(error instanceof HttpError) ? 'Something went wrong while saving. Please try again.' : error.message });
    }
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', 'text/plain');
  serveStatic(req, res, url.pathname);
});

if (require.main === module) {
  server.listen(config.port, () => {
    console.log(`Deva admin API on port ${config.port} — content: ${contentRepo.kind}${contentRepo.repo ? ` (${contentRepo.repo})` : ''}, data: ${dataRepo.kind}${dataRepo.repo ? ` (${dataRepo.repo})` : ''}`);
    if (!config.sessionSecret) console.warn('SESSION_SECRET is not set: sign-in is disabled.');
    if (config.production && dataRepo.kind === 'local') console.warn('DATA_REPO/GITHUB_TOKEN not set: appointments and users are stored on the container disk and will be lost on redeploy.');
  });
}

module.exports = { server, config };
