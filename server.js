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
const booking = require('./lib/booking');
const whatsapp = require('./lib/whatsapp');
const google = require('./lib/google-business');
const gcal = require('./lib/google-calendar');
const liveSchedules = require('./lib/live-schedule');
const gmail = require('./lib/gmail');
const { SITE_URL } = require('./cms/render');

const root = __dirname;
// Version code of the dashboard script deployed with this server; the dashboard compares it with its own.
// Read from the same admin/index.html the static site serves, so the two can never disagree.
const DASHBOARD_VERSION = (() => { try { return (fs.readFileSync(path.join(root, 'admin', 'index.html'), 'utf8').match(/\/admin\/app\.js\?v=(\w+)/) || [])[1] || ''; } catch { return ''; } })();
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

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) { reject(new HttpError(413, 'Request too large.')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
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
    whatsapp: user && whatsapp.isConfigured(waConfig) ? 'connected' : 'manual',
    googleBusiness: Boolean(user) && google.isAppConfigured(googleConfig),
    version: DASHBOARD_VERSION,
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
    const all = await recentAppointments();
    const today = schedule.todayInClinic();
    out.appointments = {
      new: all.filter((a) => needsAction(a)).length,
      today: all.filter((a) => a.date === today && !booking.RELEASED.has(a.status)).length,
      upcoming: all.filter((a) => a.date && a.date >= today && !booking.RELEASED.has(a.status)).length,
      latest: all.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5).map(summaryAppointment),
    };
    out.whatsapp = whatsapp.isConfigured(waConfig) ? 'connected' : 'manual';
  }
  json(res, 200, out);
});

// --- content ---------------------------------------------------------------
const CONTENT_PERMISSION = { settings: 'settings', home: 'content', doctors: 'content', departments: 'content', posts: 'content', pages: 'content', team: 'content' };

route('GET', /^\/api\/content\/(settings|home|doctors|departments|posts|pages|team)$/, { permission: 'dashboard' }, async (req, res, { user, params }) => {
  const name = params[1];
  // Receptionists may read the doctor list (to show names on appointments) but not edit it.
  if (!auth.can(user, CONTENT_PERMISSION[name]) && !(name === 'doctors' && auth.can(user, 'appointments'))) throw new HttpError(403, 'You do not have access to this section.');
  const file = `content/${name}.json`;
  const [data, version] = await Promise.all([contentRepo.readJSON(file, {}), contentRepo.version(file)]);
  json(res, 200, { data, version });
});

route('PUT', /^\/api\/content\/(settings|home|doctors|departments|posts|pages|team)$/, { permission: 'dashboard', limit: 3 * 1024 * 1024 }, async (req, res, { user, params, body }) => {
  const name = params[1];
  if (!auth.can(user, CONTENT_PERMISSION[name])) throw new HttpError(403, 'You do not have access to this section.');
  const data = content.normalize(name, body.data);
  const file = `content/${name}.json`;
  const message = `${String(body.summary || `Update ${name}`).slice(0, 120)}\n\nEdited in the Deva dashboard by ${user.name || user.username} (${user.role}).`;
  let previous = null;
  const result = await contentRepo.commit(message, async (repo) => {
    const current = await repo.readFile(file);
    const currentVersion = current ? require('./lib/storage').blobSha(current) : null;
    if (body.version && currentVersion && body.version !== currentVersion) {
      throw new HttpError(409, 'Someone else saved this section while you were editing. Reload to see their changes, then make your edit again.');
    }
    if (name === 'posts') previous = current ? JSON.parse(current.toString('utf8')) : {};
    return content.buildSave(repo, name, data);
  });
  let queued = [];
  if (previous) {
    try { queued = await queueForGoogle(previous, data); } catch (err) { console.error('Queueing for Google failed:', err.message); }
  }
  json(res, 200, { ok: true, data, version: await contentRepo.version(file), changed: result.changed, commit: result.sha, storage: contentRepo.kind, google: queued });
});

// --- Google Business Profile -------------------------------------------------
// Newly published posts go into a queue in the private data repo (google-business.json).
// A background job sends each one once the article is live on the website, because
// Google fetches the photo from the site and the "Learn more" button links to it.
const googleConfig = google.config();
const GOOGLE_FILE = 'google-business.json';
const GOOGLE_GIVE_UP_DAYS = 14;
// Read on every availability request too, so kept for 30 seconds (saveGoogle clears it).
let googleCache = null;
async function googleState() {
  if (googleCache && Date.now() - googleCache.at < 30000) return googleCache.s;
  const s = await dataRepo.readJSON(GOOGLE_FILE, {});
  googleCache = { at: Date.now(), s };
  return s;
}
const googleConnected = (s) => Boolean(google.isAppConfigured(googleConfig) && config.sessionSecret && s.connection && s.connection.refreshToken);

async function saveGoogle(message, mutate) {
  let out;
  await dataRepo.commit(message, async (repo) => {
    const s = await repo.readJSON(GOOGLE_FILE, {});
    s.queue = s.queue || []; s.sent = s.sent || {}; s.failed = s.failed || {};
    out = await mutate(s);
    return [{ path: GOOGLE_FILE, content: `${JSON.stringify(s, null, 2)}\n` }];
  });
  googleCache = null;
  busyCache.clear();
  return out;
}

// Adds posts that have just been published (new, or switched from draft) to the queue.
async function queueForGoogle(previous, data) {
  const before = new Map((previous.posts || []).map((p) => [p.id, p]));
  const fresh = data.posts.filter((p) => {
    const old = before.get(p.id);
    return p.status === 'published' && p.postToGoogle !== false && (!old || old.status === 'draft');
  });
  if (!fresh.length) return [];
  if (!googleConnected(await googleState())) return [];
  return saveGoogle(`Queue ${fresh.length} post(s) for Google Business Profile`, (s) => {
    const now = new Date();
    const added = [];
    for (const p of fresh) {
      const id = String(p.id);
      if (s.sent[id] || s.queue.some((q) => q.postId === id)) continue;
      delete s.failed[id];
      // Future-dated posts wait until 08:00 Kigali time on their day.
      const onDate = new Date(`${p.date}T06:00:00Z`);
      s.queue.push({ postId: id, queuedAt: now.toISOString(), notBefore: (onDate > now ? onDate : now).toISOString(), attempts: 0 });
      added.push({ id: p.id, title: p.title });
    }
    return added;
  });
}

let googleBusy = false;
async function processGoogleQueue({ fetchImpl = fetch, now = new Date() } = {}) {
  if (googleBusy) return { skipped: true };
  googleBusy = true;
  try {
    const state = await googleState();
    if (!googleConnected(state) || !state.target || !(state.queue || []).length) return { sent: 0 };
    const due = state.queue.filter((q) => new Date(q.notBefore) <= now && (!q.nextTryAt || new Date(q.nextTryAt) <= now));
    if (!due.length) return { sent: 0 };
    const posts = (await contentRepo.readJSON('content/posts.json', {})).posts || [];
    const results = {};
    let token = null;
    for (const q of due) {
      const post = posts.find((p) => String(p.id) === q.postId);
      if (!post || post.status !== 'published' || post.postToGoogle === false) { results[q.postId] = { drop: true }; continue; }
      const url = `${SITE_URL}/blog/${post.slug}`;
      const ext = String(post.image || '').split('.').pop().toLowerCase();
      const imageUrl = /^\/assets\//.test(post.image || '') && ['jpg', 'jpeg', 'png'].includes(ext) ? SITE_URL + encodeURI(post.image) : '';
      try {
        // Wait until the website has published the article (and its photo).
        const live = await fetchImpl(url, { method: 'HEAD' }).then((r) => r.ok).catch(() => false);
        const imgLive = !imageUrl || await fetchImpl(imageUrl, { method: 'HEAD' }).then((r) => r.ok).catch(() => false);
        if (!live || !imgLive) {
          results[q.postId] = { wait: true, error: 'Waiting for the website to publish the article.' };
          continue;
        }
        if (!token) token = await google.accessToken(googleConfig, google.decrypt(config.sessionSecret, state.connection.refreshToken), fetchImpl);
        const sent = await google.createPost(token, state.target, { post, url, imageUrl }, fetchImpl);
        results[q.postId] = { sent, title: post.title };
      } catch (err) {
        console.error(`Google Business post ${q.postId} failed:`, err.message);
        results[q.postId] = { error: err.message.slice(0, 300), setup: Boolean(err.setup) };
        if (err.setup) break; // the same problem would stop every other post too
      }
    }
    let sentCount = 0;
    await saveGoogle('Google Business Profile updates', (s) => {
      s.queue = s.queue.filter((q) => {
        const r = results[q.postId];
        if (!r) return true;
        if (r.drop) return false;
        if (r.sent) { s.sent[q.postId] = { at: now.toISOString(), name: r.sent.name, url: r.sent.searchUrl, title: r.title }; sentCount += 1; return false; }
        q.lastError = r.error;
        if (!r.wait) q.attempts = (q.attempts || 0) + 1;
        const ageDays = (now - new Date(q.queuedAt)) / 86400000;
        if (ageDays > GOOGLE_GIVE_UP_DAYS) { s.failed[q.postId] = { at: now.toISOString(), error: q.lastError }; return false; }
        const minutes = r.wait ? 2 : Math.min(5 * 2 ** Math.min(q.attempts, 6), 60 * 6);
        q.nextTryAt = new Date(now.getTime() + minutes * 60000).toISOString();
        return true;
      });
    });
    return { sent: sentCount };
  } finally {
    googleBusy = false;
  }
}

// State in the OAuth round trip: who started it, signed so it cannot be forged.
function signState(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', config.sessionSecret).update(`google:${body}`).digest('base64url')}`;
}
function readState(state) {
  const [body, mac] = String(state || '').split('.');
  if (!body || !mac) return null;
  const expected = crypto.createHmac('sha256', config.sessionSecret).update(`google:${body}`).digest('base64url');
  if (mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
  try { const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); return p.exp > Date.now() ? p : null; } catch { return null; }
}

route('GET', '/api/google/status', { permission: 'content' }, async (req, res, { user, url }) => {
  const s = await googleState();
  const out = {
    appConfigured: google.isAppConfigured(googleConfig),
    redirectUri: googleConfig.redirectUri,
    connected: googleConnected(s),
    connectedBy: s.connection ? s.connection.by : null,
    connectedAt: s.connection ? s.connection.at : null,
    email: s.connection ? s.connection.email || '' : '',
    features: googleFeatures(s),
    calendar: s.calendar || { id: 'primary', name: 'Main calendar' },
    target: s.target || null,
    queue: s.queue || [], sent: s.sent || {}, failed: s.failed || {},
  };
  // Administrators can ask for the list of locations, to choose which one to post to.
  if (out.connected && url.searchParams.get('locations') === '1' && auth.can(user, 'settings')) {
    try {
      const token = await google.accessToken(googleConfig, google.decrypt(config.sessionSecret, s.connection.refreshToken));
      out.locations = await google.listLocations(token);
    } catch (err) { out.locationsError = err.message; }
  }
  json(res, 200, out);
});

route('GET', '/api/google/connect', { permission: 'settings' }, async (req, res, { user }) => {
  if (!google.isAppConfigured(googleConfig)) throw new HttpError(400, 'Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in DigitalOcean first (see README-GOOGLE-BUSINESS.md).');
  json(res, 200, { url: google.authUrl(googleConfig, signState({ uid: user.id, exp: Date.now() + 15 * 60000 })) });
});

// Google sends the browser back here after the clinic's account approved access.
route('GET', '/api/google/callback', { public: true }, async (req, res, { url }) => {
  const back = (result) => send(res, 302, '', 'text/plain', { Location: `/admin/#/settings?google=${result}` });
  const st = readState(url.searchParams.get('state'));
  if (!st) return back('expired');
  const user = await findUser((u) => u.id === st.uid);
  if (user && user.active === false) return back('denied');
  if (!user || !auth.can(user, 'settings')) return back('denied');
  if (url.searchParams.get('error') || !url.searchParams.get('code')) return back('cancelled');
  let tokens;
  try { tokens = await google.exchangeCode(googleConfig, url.searchParams.get('code')); } catch (err) { console.error(err.message); return back('failed'); }
  if (!tokens.refresh_token) return back('norefresh');
  // Pick the location automatically when there is only one (Google may refuse the list
  // until API access is approved; then it is chosen later in Settings).
  let target = null;
  try {
    const locations = await google.listLocations(tokens.access_token);
    if (locations.length === 1) target = locations[0];
  } catch (err) { console.error('Listing Google locations failed:', err.message); }
  await saveGoogle(`Connect Google Business Profile\n\nBy ${user.username}.`, (s) => {
    s.connection = { refreshToken: google.encrypt(config.sessionSecret, tokens.refresh_token), by: user.username, at: new Date().toISOString(), scopes: tokens.scope || '', email: google.tokenEmail(tokens.id_token) };
    if (target) s.target = target;
  });
  back('connected');
});

route('PUT', '/api/google/target', { permission: 'settings' }, async (req, res, { user, body }) => {
  const s = await googleState();
  if (!googleConnected(s)) throw new HttpError(400, 'Connect Google Business Profile first.');
  const token = await google.accessToken(googleConfig, google.decrypt(config.sessionSecret, s.connection.refreshToken));
  const match = (await google.listLocations(token)).find((l) => l.location === body.location);
  if (!match) throw new HttpError(400, 'That location is not managed by the connected Google account.');
  await saveGoogle(`Choose Google Business location\n\nBy ${user.username}.`, (st) => { st.target = match; });
  json(res, 200, { ok: true, target: match });
});

route('POST', '/api/google/disconnect', { permission: 'settings', noBody: true }, async (req, res, { user }) => {
  await saveGoogle(`Disconnect Google Business Profile\n\nBy ${user.username}.`, (s) => { delete s.connection; delete s.target; });
  json(res, 200, { ok: true });
});

// Sends a post now, or again: puts it back in the queue.
route('POST', /^\/api\/google\/queue\/(\d+)$/, { permission: 'content', noBody: true }, async (req, res, { params }) => {
  const posts = (await contentRepo.readJSON('content/posts.json', {})).posts || [];
  const post = posts.find((p) => String(p.id) === params[1]);
  if (!post || post.status !== 'published') throw new HttpError(400, 'Only published posts can be sent to Google.');
  await saveGoogle(`Queue post ${post.id} for Google Business Profile`, (s) => {
    const now = new Date().toISOString();
    delete s.failed[params[1]];
    delete s.sent[params[1]];
    s.queue = s.queue.filter((q) => q.postId !== params[1]);
    s.queue.push({ postId: params[1], queuedAt: now, notBefore: now, attempts: 0 });
  });
  processGoogleQueue().catch((err) => console.error(err));
  json(res, 200, { ok: true });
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
// Bookings are stored by the month of the appointment (or of the request, when it has no date):
// appointments/2026-12.json → { appointments: [...] } in the private data repository.
const waConfig = whatsapp.config();
const monthKey = (d) => d.toISOString().slice(0, 7);
const appointmentsFile = (month) => `appointments/${month}.json`;
const fileMonthOf = (a) => (a.date || a.createdAt).slice(0, 7);
async function readAppointments(month) { return (await dataRepo.readJSON(appointmentsFile(month), { appointments: [] })).appointments || []; }
async function appointmentMonths() {
  return (await dataRepo.list('appointments/')).map((f) => (f.path.match(/appointments\/(\d{4}-\d{2})\.json$/) || [])[1]).filter(Boolean).sort();
}
// Bookings from last month onwards: what the dashboard and the webhook look through.
async function recentAppointments() {
  const from = monthKey(new Date(Date.now() - 35 * 86400000));
  const months = (await appointmentMonths()).filter((m) => m >= from);
  return (await Promise.all(months.map(async (m) => (await readAppointments(m)).map((a) => ({ ...a, file: m }))))).flat();
}
const needsAction = (a) => a.status === 'new' || a.status === 'reschedule' || Boolean(a.unread);
const summaryAppointment = (a) => ({ id: a.id, file: a.file || fileMonthOf(a), createdAt: a.createdAt, name: a.name, doctorName: a.doctorName, date: a.date || '', time: a.time || '', status: a.status, unread: Boolean(a.unread) });
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const longDate = (iso) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }) : 'a date to be agreed');

async function bookingContext() {
  const [doctorsData, settings] = await Promise.all([contentRepo.readJSON('content/doctors.json', {}), contentRepo.readJSON('content/settings.json', {})]);
  return { doctorsData, settings: booking.settingsOf(settings), siteSettings: settings };
}

// Changes one booking inside a commit, retrying on conflicts. mutate(appointment) may throw HttpError.
async function updateAppointment(file, id, message, mutate) {
  let updated = null;
  await dataRepo.commit(message, async (repo) => {
    const path = appointmentsFile(file);
    const data = await repo.readJSON(path, { appointments: [] });
    const item = (data.appointments || []).find((a) => a.id === id);
    if (!item) throw new HttpError(404, 'Appointment not found.');
    mutate(item);
    item.updatedAt = new Date().toISOString();
    updated = { ...item, file };
    return [{ path, content: data }];
  });
  return updated;
}

// Sends a template to the patient, or returns a wa.me link for staff to send it themselves.
async function notifyPatient(appt, kind) {
  const values = whatsapp.templateValues(appt, longDate);
  const text = whatsapp.render(kind, values);
  const entry = { at: new Date().toISOString(), dir: 'out', kind, text, status: 'manual', waId: '' };
  if (!appt.whatsappOk) return { entry: null, manualUrl: null, skipped: 'The patient asked not to be contacted on WhatsApp.' };
  if (!whatsapp.isConfigured(waConfig)) {
    return { entry, manualUrl: `https://wa.me/${appt.phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}` };
  }
  try {
    entry.waId = await whatsapp.sendTemplate(waConfig, { to: appt.phone, kind, values, appointmentId: appt.id });
    entry.status = 'sent';
  } catch (error) {
    entry.status = 'failed';
    entry.error = error.message.slice(0, 300);
  }
  return { entry, manualUrl: null };
}

// Free days and time slots for one doctor's schedule row.
route('GET', '/api/availability', { public: true }, async (req, res, { url }) => {
  if (rateLimit(`avail:${clientIp(req)}`, 120, 60 * 1000)) throw new HttpError(429, 'Too many requests. Please wait a minute.');
  const { doctorsData, settings } = await bookingContext();
  if (!settings.enabled) return json(res, 200, { enabled: false, days: [] });
  const row = (doctorsData.schedule || []).find((r) => r.id === url.searchParams.get('scheduleId'));
  if (!row) throw new HttpError(404, 'Doctor not found.');
  const today = schedule.todayInClinic();
  const last = schedule.addDays(today, settings.daysAhead - 1);
  const months = [...new Set(Array.from({ length: settings.daysAhead }, (_, i) => schedule.addDays(today, i).slice(0, 7)))];
  const booked = (await Promise.all(months.map(readAppointments))).flat();
  const busy = await doctorBusy(doctorCalendar((await bookingContacts()).doctors[row.doctorId]), settings.daysAhead);
  const days = [];
  for (let iso = today; iso <= last; iso = schedule.addDays(iso, 1)) {
    const a = schedule.availabilityOn(row, iso, doctorsData.exceptions);
    const taken = booking.takenMap(booked, row.id, iso);
    const slots = withoutBusy(booking.freeSlots({ row, iso, exceptions: doctorsData.exceptions, settings, taken }), iso, busy, taken, settings.slotMinutes);
    days.push({ date: iso, slots, note: a.exception ? a.exception.note || (a.exception.kind === 'off' ? 'Not available' : 'Special hours') : '', working: a.slots.length > 0 });
  }
  send(res, 200, JSON.stringify({ enabled: true, slotMinutes: settings.slotMinutes, days }), 'application/json; charset=utf-8', { 'Cache-Control': 'no-store' });
});

route('POST', '/api/appointments', { public: true, limit: 16 * 1024 }, async (req, res, { body }) => {
  if (rateLimit(`appt:${clientIp(req)}`, 5, 10 * 60 * 1000)) throw new HttpError(429, 'Too many requests. Please call us instead.');
  if (body.website) return json(res, 200, { ok: true }); // honeypot: quietly ignore bots
  const formMs = Number(body.formMs);
  if (body.formMs !== undefined && body.formMs !== '' && Number.isFinite(formMs) && formMs >= 0 && formMs < 2500) return json(res, 200, { ok: true }); // sent faster than a person can type
  const { doctorsData, settings } = await bookingContext();
  const name = clean(body.name, 120);
  if (name.length < 2) throw new HttpError(400, 'Please enter your name.');
  const phone = booking.normalizePhone(body.phone, settings.countryCode);
  if (!phone) throw new HttpError(400, 'Please enter a valid mobile number, for example 0788 123 456.');
  const email = clean(body.email, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Please check your email address.');
  if (!email && body.time) throw new HttpError(400, 'Please enter your email address, so we can send your booking details.');
  const today = schedule.todayInClinic();

  // A booking for a time slot (from /book), or a general request (from the other forms).
  let row = (doctorsData.schedule || []).find((r) => r.id === body.scheduleId);
  if (!row && body.doctorId) row = (doctorsData.schedule || []).find((r) => String(r.doctorId) === String(body.doctorId));
  const doctor = (doctorsData.doctors || []).find((d) => (row && d.id === row.doctorId) || String(d.id) === String(body.doctorId));
  const closedRows = (doctorsData.schedule || []).filter((r) => r.online === false);
  if ((row && row.online === false) || (doctor && closedRows.some((r) => r.doctorId === doctor.id))) {
    throw new HttpError(400, `Online booking is not available for ${row ? row.doctor : doctor.name}. Please call us on ${settings.phone || '0788 333 111'}.`);
  }
  const date = /^\d{4}-\d{2}-\d{2}$/.test(body.date || body.preferredDate || '') ? (body.date || body.preferredDate) : '';
  const time = /^\d{2}:\d{2}$/.test(body.time || '') ? body.time : '';
  if (date && date < today) throw new HttpError(400, 'Please choose today or a later date.');
  if (time && !(row && date)) throw new HttpError(400, 'Please choose a doctor and a day.');
  if (date && row && !time && !schedule.availabilityOn(row, date, doctorsData.exceptions).slots.length) {
    throw new HttpError(400, `${row.doctor} is not available on that date. Please pick another day or call us.`);
  }
  if (time && !booking.slotStarts(row, date, doctorsData.exceptions, settings.slotMinutes).includes(time)) {
    throw new HttpError(400, 'That time is not in the doctor’s hours. Please pick another time.');
  }
  if (time) {
    const busy = await doctorBusy(doctorCalendar((await bookingContacts()).doctors[row.doctorId]), settings.daysAhead);
    const taken = booking.takenMap(await readAppointments(date.slice(0, 7)), row.id, date);
    if (!withoutBusy([time], date, busy, taken, settings.slotMinutes).length) throw new HttpError(409, 'Sorry, the doctor is not available at that time any more. Please choose another one.');
  }

  const now = new Date();
  const record = {
    id: `${now.getTime().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    reference: booking.reference(),
    createdAt: now.toISOString(), status: 'new', name, phone, email,
    whatsappOk: body.whatsappOk !== false && body.whatsappOk !== 'false' && body.whatsappOk !== 'off',
    scheduleId: row ? row.id : null, doctorId: doctor ? doctor.id : (row ? row.doctorId : null),
    doctorName: row ? row.doctor : (doctor ? doctor.name : ''), speciality: row ? row.speciality : '',
    department: clean(body.department, 120), date, time, timeLabel: time ? schedule.formatTime(time) : '',
    message: clean(body.message, 2000), page: clean(body.page, 200), source: time ? 'booking-page' : 'form',
    notes: [], messages: [],
  };
  const spam = booking.spamReason(record);
  if (spam) Object.assign(record, { status: 'cancelled', spam: { reason: spam, at: now.toISOString() }, whatsappOk: false });
  record.outbox = spam ? [] : await newBookingOutbox(record);
  const file = fileMonthOf(record);
  await dataRepo.commit(`New ${time ? 'booking' : 'appointment request'} ${record.reference}`, async (repo) => {
    const data = await repo.readJSON(appointmentsFile(file), { appointments: [] });
    data.appointments = data.appointments || [];
    // Checked again inside the commit, so two patients cannot take the last place at once.
    if (time && (booking.takenMap(data.appointments, row.id, date)[time] || 0) >= settings.perSlot) {
      throw new HttpError(409, 'Sorry, someone has just booked that time. Please choose another one.');
    }
    data.appointments.push(record);
    return [{ path: appointmentsFile(file), content: data }];
  });

  let whatsappState = record.whatsappOk ? 'pending' : 'off';
  if (record.whatsappOk && whatsapp.isConfigured(waConfig)) {
    const { entry } = await notifyPatient(record, 'booked');
    whatsappState = entry.status === 'sent' ? 'sent' : 'pending';
    await updateAppointment(file, record.id, `WhatsApp ${entry.status} ${record.reference}`, (a) => { a.messages = [...(a.messages || []), entry]; }).catch((e) => console.error('Could not log WhatsApp message', e));
  }
  kickSync(); // calendar event and emails
  json(res, 201, { ok: true, reference: record.reference, doctor: record.doctorName, date: record.date, time: record.timeLabel, whatsapp: whatsappState, email: record.outbox.some((o) => o.to === 'patient') });
});

route('GET', '/api/appointments', { permission: 'appointments' }, async (req, res, { url }) => {
  const months = await appointmentMonths();
  const month = url.searchParams.get('month');
  let items;
  if (/^\d{4}-\d{2}$/.test(month || '')) items = (await readAppointments(month)).map((a) => ({ ...a, file: month }));
  else items = await recentAppointments();
  json(res, 200, { months: months.slice().reverse(), today: schedule.todayInClinic(), whatsapp: whatsapp.isConfigured(waConfig) ? 'connected' : 'manual', templates: whatsapp.TEMPLATES, appointments: items });
});

const STATUSES = ['new', 'contacted', 'confirmed', 'reschedule', 'completed', 'cancelled', 'no-show'];
route('PATCH', /^\/api\/appointments\/([\w-]+)$/, { permission: 'appointments' }, async (req, res, { user, params, body }) => {
  let file = /^\d{4}-\d{2}$/.test(body.file || body.month || '') ? (body.file || body.month) : null;
  // Older copies of the dashboard may not send the month: find the booking by its id instead.
  // When the month is sent it is trusted (saves a GitHub read); a wrong one is caught below.
  const findFile = async () => {
    const found = (await recentAppointments()).find((a) => a.id === params[1]);
    if (!found) throw new HttpError(404, 'Appointment not found. Reload the page (Ctrl + Shift + R) and try again.');
    return found.file;
  };
  if (!file) file = await findFile();
  if (body.status && !STATUSES.includes(body.status)) throw new HttpError(400, 'Unknown status.');
  if (body.notify && (!whatsapp.TEMPLATES[body.notify] || body.notify === 'staff')) throw new HttpError(400, 'Unknown message.');
  const by = user.name || user.username;
  const gFeats = googleFeatures(await googleState());
  // Marking a visit "completed" sends the patient one thank-you email asking for a Google review.
  const emailKind = (body.date || body.time) ? 'moved' : (body.status === 'confirmed' && body.notify === 'confirmed' ? 'confirmed' : (body.status === 'completed' ? 'thanks' : ''));
  const queueEmail = (item) => {
    if (!emailKind || !gFeats.gmail || !item.email || !item.date) return;
    if (emailKind === 'thanks' && (item.outbox || []).some((o) => o.kind === 'thanks')) return;
    item.outbox = [...(item.outbox || []), outboxItem('email', 'patient', emailKind)];
  };

  // Changing the day or time: check the new slot first.
  let move = null;
  if (body.date || body.time) {
    const { doctorsData, settings } = await bookingContext();
    let current = (await readAppointments(file)).find((a) => a.id === params[1]);
    if (!current) { file = await findFile(); current = (await readAppointments(file)).find((a) => a.id === params[1]); }
    if (!current) throw new HttpError(404, 'Appointment not found.');
    const row = (doctorsData.schedule || []).find((r) => r.id === (body.scheduleId || current.scheduleId));
    if (!row || !/^\d{4}-\d{2}-\d{2}$/.test(body.date || '') || !/^\d{2}:\d{2}$/.test(body.time || '')) throw new HttpError(400, 'Choose a doctor, day and time.');
    const all = (await readAppointments(body.date.slice(0, 7))).filter((a) => a.id !== current.id);
    const free = booking.freeSlots({ row, iso: body.date, exceptions: doctorsData.exceptions, settings, taken: booking.takenMap(all, row.id, body.date) });
    if (!free.includes(body.time) && !body.force) throw new HttpError(409, 'That time is not free for this doctor. Choose another time, or tick “Book anyway”.');
    move = { row, date: body.date, time: body.time };
  }

  let updated;
  if (move && move.date.slice(0, 7) !== file) {
    // Moving to another month means moving the record to another file, in one commit.
    await dataRepo.commit(`Move appointment ${params[1]}`, async (repo) => {
      const fromPath = appointmentsFile(file);
      const toPath = appointmentsFile(move.date.slice(0, 7));
      const from = await repo.readJSON(fromPath, { appointments: [] });
      const to = await repo.readJSON(toPath, { appointments: [] });
      const i = from.appointments.findIndex((a) => a.id === params[1]);
      if (i === -1) throw new HttpError(404, 'Appointment not found.');
      const [item] = from.appointments.splice(i, 1);
      Object.assign(item, { scheduleId: move.row.id, doctorId: move.row.doctorId, doctorName: move.row.doctor, speciality: move.row.speciality, date: move.date, time: move.time, timeLabel: schedule.formatTime(move.time), updatedAt: new Date().toISOString() });
      item.notes = [...(item.notes || []), { at: new Date().toISOString(), by, text: `Moved to ${move.date} ${move.time}` }];
      queueEmail(item);
      to.appointments = [...(to.appointments || []), item];
      updated = { ...item, file: move.date.slice(0, 7) };
      return [{ path: fromPath, content: from }, { path: toPath, content: to }];
    });
  }

  // WhatsApp messages that staff send themselves (manual mode, or a reply outside the 24-hour window)
  // are logged in the same save as the status change: one GitHub commit instead of two.
  let manualUrl = null;
  let warning = null;
  let waHandled = false;
  const waLive = whatsapp.isConfigured(waConfig);
  const replyWindowOpen = (item) => Boolean(item.lastInboundAt) && Date.now() - Date.parse(item.lastInboundAt) < 24 * 3600 * 1000;
  const logManualWhatsApp = (item) => {
    manualUrl = null; warning = null; waHandled = false;
    if (body.reply && !(waLive && replyWindowOpen(item))) {
      const text = clean(body.reply, 2000);
      item.messages = [...(item.messages || []), { at: new Date().toISOString(), dir: 'out', kind: 'text', text, status: 'manual', waId: '', by }];
      manualUrl = `https://wa.me/${item.phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
      if (waLive) warning = 'The patient has not written in the last 24 hours, so WhatsApp only allows template messages. Open WhatsApp to send this yourself, or use “Confirm” or “Ask to change”.';
      waHandled = true;
    } else if (body.status === 'completed' && !body.notify && !body.reply && !waLive && item.date
      && !(item.messages || []).some((m) => m.kind === 'thanks')) {
      // Manual mode: marking the visit Done opens WhatsApp with the thank-you and the review link, once.
      if (!item.whatsappOk) return;
      const text = whatsapp.render('thanks', whatsapp.templateValues(item, longDate));
      item.messages = [...(item.messages || []), { at: new Date().toISOString(), dir: 'out', kind: 'thanks', text, status: 'manual', waId: '', by }];
      manualUrl = `https://wa.me/${item.phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
      waHandled = true;
    } else if (body.notify && !body.reply && !waLive) {
      if (!item.whatsappOk) { warning = 'The patient asked not to be contacted on WhatsApp.'; waHandled = true; return; }
      const text = whatsapp.render(body.notify, whatsapp.templateValues(item, longDate));
      item.messages = [...(item.messages || []), { at: new Date().toISOString(), dir: 'out', kind: body.notify, text, status: 'manual', waId: '', by }];
      manualUrl = `https://wa.me/${item.phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
      waHandled = true;
    }
  };

  if (!(move && move.date.slice(0, 7) !== file)) {
    const mutate = (item) => {
      if (move) {
        Object.assign(item, { scheduleId: move.row.id, doctorId: move.row.doctorId, doctorName: move.row.doctor, speciality: move.row.speciality, date: move.date, time: move.time, timeLabel: schedule.formatTime(move.time) });
        item.notes = [...(item.notes || []), { at: new Date().toISOString(), by, text: `Moved to ${move.date} ${move.time}` }];
      }
      if (body.status) { if (body.status !== item.status) { delete item.autoClosed; delete item.spam; } item.status = body.status; }
      if (body.note) item.notes = [...(item.notes || []), { at: new Date().toISOString(), by, text: clean(body.note, 1000) }];
      if (body.markRead) item.unread = false;
      queueEmail(item);
      logManualWhatsApp(item);
    };
    try {
      updated = await updateAppointment(file, params[1], `Update appointment ${params[1]}`, mutate);
    } catch (error) {
      if (!(error instanceof HttpError && error.status === 404) || !body.file) throw error;
      file = await findFile();
      updated = await updateAppointment(file, params[1], `Update appointment ${params[1]}`, mutate);
    }
  }

  // WhatsApp sent through the API (connected mode): sent first, then logged.
  if ((body.notify || body.reply) && !waHandled) {
    let entry;
    if (body.reply) {
      const text = clean(body.reply, 2000);
      entry = { at: new Date().toISOString(), dir: 'out', kind: 'text', text, status: 'manual', waId: '', by };
      const open = updated.lastInboundAt && Date.now() - Date.parse(updated.lastInboundAt) < 24 * 3600 * 1000;
      if (whatsapp.isConfigured(waConfig) && open) {
        try { entry.waId = await whatsapp.sendText(waConfig, { to: updated.phone, text }); entry.status = 'sent'; } catch (e) { entry.status = 'failed'; entry.error = e.message.slice(0, 300); }
      } else {
        manualUrl = `https://wa.me/${updated.phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
        if (whatsapp.isConfigured(waConfig)) warning = 'The patient has not written in the last 24 hours, so WhatsApp only allows template messages. Open WhatsApp to send this yourself, or use “Confirm” or “Ask to change”.';
      }
    } else {
      const result = await notifyPatient(updated, body.notify);
      if (result.skipped) warning = result.skipped;
      entry = result.entry;
      manualUrl = result.manualUrl;
      if (entry) entry.by = by;
    }
    if (entry) {
      if (entry.status === 'failed') warning = `WhatsApp could not send the message: ${entry.error}`;
      updated = await updateAppointment(updated.file, updated.id, `WhatsApp ${entry.status} ${updated.reference || updated.id}`, (a) => { a.messages = [...(a.messages || []), entry]; });
    }
  }
  // Marking the visit Done also sends one WhatsApp thank-you with the review link, when WhatsApp is connected.
  if (body.status === 'completed' && !body.notify && whatsapp.isConfigured(waConfig) && updated.whatsappOk && !(updated.messages || []).some((m) => m.kind === 'thanks' && m.status !== 'failed')) {
    const result = await notifyPatient(updated, 'thanks');
    if (result.entry) {
      result.entry.by = by;
      if (result.entry.status === 'failed') warning = `WhatsApp could not send the thank-you message: ${result.entry.error}`;
      updated = await updateAppointment(updated.file, updated.id, `WhatsApp thanks ${result.entry.status} ${updated.reference || updated.id}`, (a) => { a.messages = [...(a.messages || []), result.entry]; });
    }
  }
  kickSync(); // moves and cancellations reach the calendar; emails go out
  json(res, 200, { ok: true, appointment: updated, manualUrl, warning });
});

// --- WhatsApp webhook ---------------------------------------------------------
// Meta calls GET once to check the verify token, then POSTs delivery receipts and replies.
route('GET', '/api/whatsapp/webhook', { public: true }, async (req, res, { url }) => {
  const ok = waConfig.verifyToken && url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === waConfig.verifyToken;
  if (!ok) throw new HttpError(403, 'Verification failed.');
  send(res, 200, String(url.searchParams.get('hub.challenge') || ''), 'text/plain; charset=utf-8');
});

const STATUS_ORDER = { manual: 0, sent: 1, delivered: 2, read: 3, failed: 4 };
route('POST', '/api/whatsapp/webhook', { public: true, raw: true }, async (req, res, { raw, url }) => {
  if (!whatsapp.verifySignature(waConfig, raw, req.headers['x-hub-signature-256']) && !whatsapp.verifyKey(waConfig, url.searchParams.get('key'))) throw new HttpError(401, 'Bad signature.');
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON.'); }
  const { statuses, replies } = whatsapp.parseWebhook(body);
  // Answer at once (360dialog expects a reply within 80 ms), then save. Errors are logged, not retried.
  json(res, 200, { ok: true });
  if (statuses.length || replies.length) {
    webhookWork = webhookWork.then(() => applyWebhook(statuses, replies)).catch((error) => console.error('WhatsApp webhook', error));
  }
});
let webhookWork = Promise.resolve();

async function applyWebhook(statuses, replies) {
  const all = await recentAppointments();
  const tellReception = googleFeatures(await googleState()).gmail && Boolean((await bookingContacts()).reception.email);
  const byMessage = new Map();
  for (const a of all) for (const m of a.messages || []) if (m.waId) byMessage.set(m.waId, a);
  const changes = new Map(); // file → [fn(appointments)]
  const later = new Map(); // appointment id → thank-you message to send after saving (commits may retry)
  const queue = (a, fn) => { if (!changes.has(a.file)) changes.set(a.file, []); changes.get(a.file).push((list) => { const item = list.find((x) => x.id === a.id); if (item) fn(item); }); };

  for (const s of statuses) {
    const a = byMessage.get(s.waId);
    if (!a) continue;
    queue(a, (item) => {
      const m = (item.messages || []).find((x) => x.waId === s.waId);
      if (m && (STATUS_ORDER[s.status] ?? 0) > (STATUS_ORDER[m.status] ?? 0)) { m.status = s.status; m[`${s.status}At`] = s.at; if (s.error) m.error = s.error; }
    });
  }
  const today = schedule.todayInClinic();
  for (const r of replies) {
    let a = (r.appointmentId && all.find((x) => x.id === r.appointmentId)) || (r.contextId && byMessage.get(r.contextId));
    if (!a) {
      // A message without a button: the patient's most relevant booking.
      const mine = all.filter((x) => x.phone === r.from).sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)));
      a = mine.find((x) => x.date >= today && !booking.RELEASED.has(x.status)) || mine[0];
    }
    if (!a || a.phone !== r.from) continue; // never let one number change another patient's booking
    queue(a, (item) => {
      if ((item.messages || []).some((m) => m.waId === r.waId)) return; // already recorded (Meta can repeat)
      item.messages = [...(item.messages || []), { at: r.at, dir: 'in', kind: r.action || 'text', text: r.text, waId: r.waId, status: 'received' }];
      item.lastInboundAt = r.at;
      if (r.action === 'confirm' && !booking.RELEASED.has(item.status)) {
        item.status = 'confirmed';
        item.patientConfirmedAt = r.at;
        later.set(item.id, { item, text: `Thank you, ${item.name.split(/\s+/)[0]}. Your appointment with ${item.doctorName} on ${longDate(item.date)} at ${item.timeLabel} is confirmed. Reference ${item.reference}.` });
      } else if (r.action === 'cancel') {
        item.status = 'cancelled';
        item.cancelledBy = 'patient';
        if (tellReception) item.outbox = [...(item.outbox || []), outboxItem('email', 'reception', 'cancelled')];
        later.set(item.id, { item, text: `Your appointment ${item.reference} has been cancelled. Reply here or book again on devamc.com/book whenever you need us.` });
      } else {
        item.unread = true;
      }
    });
  }
  for (const [file, fns] of changes) {
    await dataRepo.commit('WhatsApp updates', async (repo) => {
      const data = await repo.readJSON(appointmentsFile(file), { appointments: [] });
      for (const fn of fns) fn(data.appointments || []);
      return [{ path: appointmentsFile(file), content: data }];
    });
  }
  if (changes.size) kickSync();
  // Replies inside the 24-hour window may be free text.
  for (const { item, text } of later.values()) {
    const entry = { at: new Date().toISOString(), dir: 'out', kind: 'text', text, status: 'sent', waId: '' };
    try { entry.waId = await whatsapp.sendText(waConfig, { to: item.phone, text }); } catch (e) { entry.status = 'failed'; entry.error = e.message.slice(0, 300); }
    const file = fileMonthOf(item);
    await updateAppointment(file, item.id, 'WhatsApp reply', (x) => { x.messages = [...(x.messages || []), entry]; }).catch((e) => console.error(e));
  }
}

// --- Bookings in Google Calendar and Gmail ------------------------------------
// Each website booking becomes an event in the clinic's calendar with the doctor invited as a guest,
// and emails go to the patient and reception. A background job keeps the calendar in step with the
// dashboard (moves, cancellations), retries what Google refused and reads the doctors' replies.
// Staff contacts are private, so they live in the data repo, never in the public content.
const CONTACTS_FILE = 'booking-contacts.json';
let contactsCache = null;
async function bookingContacts() {
  if (contactsCache && Date.now() - contactsCache.at < 60000) return contactsCache.c;
  const c = await dataRepo.readJSON(CONTACTS_FILE, {});
  contactsCache = { at: Date.now(), c: { reception: c.reception || {}, doctors: c.doctors || {} } };
  return contactsCache.c;
}
// What the Google connection may do: { business, calendar, gmail }.
function googleFeatures(s) {
  if (!googleConnected(s)) return { business: false, calendar: false, gmail: false };
  return s.connection.scopes ? google.granted(s.connection.scopes) : { business: true, calendar: false, gmail: false };
}
const bookingCalendarId = (s) => (s.calendar && s.calendar.id) || 'primary';
// Where a doctor's appointments live: one of the clinic account's own calendars ("Dentist Benoit"),
// or else the doctor's personal Google account (shared free/busy with the clinic).
const doctorCalendar = (c) => (c && (c.calendarId || c.email)) || '';
const googleToken = (s, fetchImpl) => google.accessToken(googleConfig, google.decrypt(config.sessionSecret, s.connection.refreshToken), fetchImpl);
const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const whenText = (a) => `${longDate(a.date)}${a.timeLabel ? ` at ${a.timeLabel}` : ''}`;
// The hour of the day in Kigali (0–23).
const clinicHour = (now) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: schedule.CLINIC_TIME_ZONE, hour: '2-digit', hourCycle: 'h23' }).format(now));
// Reminder emails go out from 16:00 Kigali time the day before, for bookings still on (new, contacted or
// confirmed) that have an email, once per booking. Not for bookings made today: those just got their details.
const REMINDER_FROM_HOUR = 16;
const REMINDER_STATUSES = new Set(['new', 'contacted', 'confirmed']);
function reminderWanted(a, { gmail: gmailOn, today, hour }) {
  if (!gmailOn || !a.email || !a.date || hour < REMINDER_FROM_HOUR) return false;
  if (a.date !== schedule.addDays(today, 1) || !REMINDER_STATUSES.has(a.status)) return false;
  if ((a.outbox || []).some((o) => o.kind === 'reminder')) return false;
  return schedule.todayInClinic(new Date(a.createdAt)) < today;
}
const outboxItem = (channel, to, kind) => ({ id: crypto.randomBytes(4).toString('hex'), channel, to, kind, status: 'pending', at: new Date().toISOString() });

// Busy times on a doctor's own Google Calendar (they share free/busy with the clinic account),
// kept two minutes. null = unknown: the website then offers its normal hours.
const busyCache = new Map();
async function doctorBusy(email, days, fetchImpl = fetch) {
  if (!email) return null;
  const key = `${email}|${days}`;
  const hit = busyCache.get(key);
  if (hit && Date.now() - hit.at < 120000) return hit.busy;
  const s = await googleState();
  if (!googleFeatures(s).calendar) return null;
  let busy = null;
  try {
    const today = schedule.todayInClinic();
    const end = schedule.addDays(today, days + 1);
    const r = await gcal.freeBusy(await googleToken(s, fetchImpl), [email], `${today}T00:00:00${gcal.clinicOffset(today)}`, `${end}T00:00:00${gcal.clinicOffset(end)}`, fetchImpl);
    busy = r[email] && r[email].busy ? r[email].busy : null;
  } catch (err) { console.error('Doctor busy times:', err.message); }
  busyCache.set(key, { at: Date.now(), busy });
  return busy;
}
// Drops the slots that clash with the doctor's busy times. A slot someone already booked on the
// website stays (its own invitation makes it look busy); perSlot decides those.
function withoutBusy(slots, iso, busy, taken, minutes) {
  if (!busy || !busy.length) return slots;
  return slots.filter((t) => (taken[t] || 0) > 0 || !gcal.overlaps(gcal.slotRange(iso, t, minutes), busy));
}

// The public schedule, live: each doctor's free time for the next days, i.e. their hours less the
// appointments and blocks in their Google Calendar. Only days that change are returned; kept two minutes.
async function liveSchedule(days = 14, fetchImpl = fetch) {
  const s = await googleState();
  if (!googleFeatures(s).calendar) return { live: false };
  const hit = busyCache.get(`live|${days}`);
  if (hit && Date.now() - hit.at < 120000) return hit.busy;
  const [{ doctorsData, settings }, contacts] = await Promise.all([bookingContext(), bookingContacts()]);
  const rows = (doctorsData.schedule || []).filter((r) => r.doctorId && doctorCalendar(contacts.doctors[r.doctorId]));
  const emails = [...new Set(rows.map((r) => doctorCalendar(contacts.doctors[r.doctorId])))];
  const out = { live: true, updatedAt: new Date().toISOString(), doctors: 0, days: {} };
  if (emails.length) {
    const today = schedule.todayInClinic();
    const end = schedule.addDays(today, days);
    const busyBy = await gcal.freeBusy(await googleToken(s, fetchImpl), emails, `${today}T00:00:00${gcal.clinicOffset(today)}`, `${end}T00:00:00${gcal.clinicOffset(end)}`, fetchImpl);
    for (const row of rows) {
      const b = busyBy[doctorCalendar(contacts.doctors[row.doctorId])];
      if (!b || !b.busy) continue;
      out.doctors += 1;
      for (let i = 0; i < days; i++) {
        const iso = schedule.addDays(today, i);
        // Free time: every appointment in the doctor's calendar, website ones included, is taken.
        const change = liveSchedules.liveDay({ iso, busy: b.busy, minMinutes: settings.slotMinutes, slots: schedule.availabilityOn(row, iso, doctorsData.exceptions).slots });
        if (change) (out.days[row.id] = out.days[row.id] || {})[iso] = change;
      }
    }
  }
  busyCache.set(`live|${days}`, { at: Date.now(), busy: out });
  return out;
}

route('GET', '/api/schedule/live', { public: true }, async (req, res) => {
  if (rateLimit(`live:${clientIp(req)}`, 60, 60 * 1000)) throw new HttpError(429, 'Too many requests. Please wait a minute.');
  let out;
  try { out = await liveSchedule(); } catch (err) { console.error('Live schedule:', err.message); out = { live: false }; }
  send(res, 200, JSON.stringify(out), 'application/json; charset=utf-8', { 'Cache-Control': 'no-store' });
});

route('GET', '/api/booking-contacts', { permission: 'settings' }, async (req, res, { url }) => {
  const [{ doctorsData }, contacts, s] = await Promise.all([bookingContext(), bookingContacts(), googleState()]);
  const seen = new Set();
  const doctors = (doctorsData.schedule || []).filter((r) => r.doctorId && !seen.has(r.doctorId) && seen.add(r.doctorId))
    .map((r) => { const c = contacts.doctors[r.doctorId] || {}; return { doctorId: r.doctorId, name: r.doctor, speciality: r.speciality || '', email: c.email || '', whatsapp: c.whatsapp || '', calendarId: c.calendarId || '' }; });
  const out = { reception: { email: contacts.reception.email || '', whatsapp: contacts.reception.whatsapp || '' }, doctors, features: googleFeatures(s), whatsapp: whatsapp.isConfigured(waConfig) };
  if (out.features.calendar) {
    try { out.calendars = (await gcal.listCalendars(await googleToken(s))).filter((c) => !c.primary).map(({ id, name }) => ({ id, name })); } catch (err) { out.calendarsError = err.message; }
  }
  // Whether each doctor's calendar shares its busy times with the clinic account.
  if (url.searchParams.get('check') === '1' && out.features.calendar) {
    const emails = [...new Set(doctors.map((d) => d.calendarId || d.email).filter(Boolean))];
    try {
      const today = schedule.todayInClinic();
      const r = await gcal.freeBusy(await googleToken(s), emails, `${today}T00:00:00${gcal.clinicOffset(today)}`, `${schedule.addDays(today, 1)}T00:00:00${gcal.clinicOffset(today)}`);
      out.busyCheck = Object.fromEntries(emails.map((e) => [e, r[e] && r[e].error ? r[e].error : 'ok']));
    } catch (err) { out.busyCheckError = err.message; }
  }
  json(res, 200, out);
});

route('PUT', '/api/booking-contacts', { permission: 'settings' }, async (req, res, { user, body }) => {
  const { doctorsData, settings } = await bookingContext();
  const known = new Set((doctorsData.schedule || []).map((r) => String(r.doctorId)));
  const contact = (c, who) => {
    const email = clean(c && c.email, 160).toLowerCase();
    if (email && !validEmail(email)) throw new HttpError(400, `Check the email address for ${who}.`);
    const raw = clean(c && c.whatsapp, 40);
    const phone = raw ? booking.normalizePhone(raw, settings.countryCode) : '';
    if (raw && !phone) throw new HttpError(400, `Check the WhatsApp number for ${who}.`);
    return { email, whatsapp: phone || '' };
  };
  const next = { reception: contact(body.reception, 'reception'), doctors: {} };
  let calendars = null; // the clinic account's calendars, read once when a doctor has one chosen
  for (const [id, c] of Object.entries(body.doctors || {})) {
    if (!known.has(String(id))) continue;
    const row = (doctorsData.schedule || []).find((r) => String(r.doctorId) === String(id));
    const v = contact(c, row ? row.doctor : 'a doctor');
    const calendarId = clean(c && c.calendarId, 300);
    if (calendarId) {
      if (!calendars) {
        const s = await googleState();
        if (!googleFeatures(s).calendar) throw new HttpError(400, 'Connect Google first (Settings → Google), then choose the doctors’ calendars.');
        calendars = await gcal.listCalendars(await googleToken(s));
      }
      if (!calendars.some((x) => x.id === calendarId)) throw new HttpError(400, `The calendar chosen for ${row ? row.doctor : 'a doctor'} is not in the clinic’s Google Calendar.`);
      v.calendarId = calendarId;
    }
    if (v.email || v.whatsapp || v.calendarId) next.doctors[id] = v;
  }
  await dataRepo.commit(`Update booking notification contacts\n\nBy ${user.username}.`, async () => [{ path: CONTACTS_FILE, content: `${JSON.stringify(next, null, 2)}\n` }]);
  contactsCache = null;
  busyCache.clear();
  kickSync();
  json(res, 200, { ok: true });
});

route('GET', '/api/google/calendars', { permission: 'settings' }, async (req, res) => {
  const s = await googleState();
  if (!googleFeatures(s).calendar) throw new HttpError(400, 'Connect Google with Calendar access first (Settings → Google → Reconnect).');
  json(res, 200, { calendars: await gcal.listCalendars(await googleToken(s)), current: bookingCalendarId(s) });
});

route('PUT', '/api/google/calendar', { permission: 'settings' }, async (req, res, { user, body }) => {
  const s = await googleState();
  if (!googleFeatures(s).calendar) throw new HttpError(400, 'Connect Google with Calendar access first.');
  const match = (await gcal.listCalendars(await googleToken(s))).find((c) => c.id === body.id);
  if (!match) throw new HttpError(400, 'That calendar is not one the connected Google account can edit.');
  await saveGoogle(`Choose bookings calendar\n\nBy ${user.username}.`, (st) => { st.calendar = { id: match.primary ? 'primary' : match.id, name: match.name }; });
  kickSync();
  json(res, 200, { ok: true });
});

// The messages that go out for a new booking; added to the booking, sent by the job below.
async function newBookingOutbox(record) {
  const [s, contacts] = await Promise.all([googleState(), bookingContacts()]);
  const feats = googleFeatures(s);
  const out = [];
  if (feats.gmail && record.email) out.push(outboxItem('email', 'patient', 'booked'));
  if (feats.gmail && contacts.reception.email) out.push(outboxItem('email', 'reception', 'new'));
  if (whatsapp.isConfigured(waConfig) && contacts.reception.whatsapp) out.push(outboxItem('whatsapp', 'reception', 'new'));
  const doc = contacts.doctors[record.doctorId] || {};
  if (whatsapp.isConfigured(waConfig) && doc.whatsapp && record.time) out.push(outboxItem('whatsapp', 'doctor', 'new'));
  return out;
}

let syncRunning = false;
let syncAgain = false;
let lastReplyCheck = 0;
function kickSync() { syncBookings().catch((err) => console.error('Booking sync:', err.message)); }
async function syncBookings({ fetchImpl = fetch, now = new Date() } = {}) {
  if (syncRunning) { syncAgain = true; return { skipped: true }; }
  syncRunning = true;
  try {
    let result;
    do { syncAgain = false; result = await syncOnce(fetchImpl, now); } while (syncAgain);
    return result;
  } finally { syncRunning = false; }
}

async function syncOnce(fetchImpl, now) {
  const out = { events: 0, emails: 0, whatsapp: 0, replies: 0 };
  const s = await googleState();
  const feats = googleFeatures(s);
  const all = await recentAppointments();
  const today = schedule.todayInClinic(now);
  const pendingOut = (a) => (a.outbox || []).some((o) => o.status === 'pending');
  const calendarDue = (a) => feats.calendar && a.time && a.scheduleId && a.date >= today && (!booking.RELEASED.has(a.status) || (a.calendar && a.calendar.eventId && !a.calendar.removed));
  const reminderDue = (a) => reminderWanted(a, { gmail: feats.gmail, today, hour: clinicHour(now) });
  if (!all.some((a) => pendingOut(a) || calendarDue(a) || reminderDue(a))) return out;

  const [{ settings }, contacts] = await Promise.all([bookingContext(), bookingContacts()]);
  const defaultCalendarId = bookingCalendarId(s);
  let token = null;
  const getToken = async () => token || (token = await googleToken(s, fetchImpl));
  const changes = new Map(); // file → [{ id, fn }]
  const change = (a, fn) => { if (!changes.has(a.file)) changes.set(a.file, []); changes.get(a.file).push({ id: a.id, fn }); };
  const backoff = (tries) => new Date(now.getTime() + Math.min(5 * 2 ** tries, 360) * 60000).toISOString();
  let calendarBlocked = false;
  let gmailBlocked = false;

  for (const a of all) {
    // 1. The calendar event follows the booking: added, moved, or removed when cancelled.
    if (feats.calendar && !calendarBlocked && a.time && a.scheduleId && a.date >= today) {
      const cal = a.calendar || {};
      const active = !booking.RELEASED.has(a.status);
      // Into the doctor's own clinic calendar when they have one, else the bookings calendar with the doctor invited.
      const doc = contacts.doctors[a.doctorId] || {};
      const calendarId = doc.calendarId || defaultCalendarId;
      const doctorEmail = doc.calendarId ? '' : doc.email || '';
      const key = [calendarId, a.date, a.time, a.scheduleId, doctorEmail, settings.slotMinutes].join('|');
      const waiting = cal.nextTryAt && Date.parse(cal.nextTryAt) > now.getTime();
      const needs = active ? (!cal.eventId || cal.removed || cal.key !== key) : (cal.eventId && !cal.removed);
      if (needs && !waiting) {
        try {
          const event = gcal.bookingEvent(a, { minutes: settings.slotMinutes, doctorEmail, siteUrl: SITE_URL, doctorsOwn: Boolean(doc.calendarId) });
          let next;
          if (!active) {
            await gcal.deleteEvent(await getToken(), cal.calendarId || calendarId, cal.eventId, fetchImpl);
            next = { removed: true };
          } else if (cal.eventId && !cal.removed && (cal.calendarId || calendarId) === calendarId) {
            const e = await gcal.patchEvent(await getToken(), calendarId, cal.eventId, event, fetchImpl);
            next = { eventId: e.id, link: e.link, key, calendarId, removed: false };
            if ((cal.key || '').split('|')[4] !== doctorEmail) next.doctorReply = doctorEmail ? 'needsAction' : '';
          } else {
            if (cal.eventId && !cal.removed) await gcal.deleteEvent(await getToken(), cal.calendarId, cal.eventId, fetchImpl);
            const e = await gcal.insertEvent(await getToken(), calendarId, event, fetchImpl);
            next = { eventId: e.id, link: e.link, key, calendarId, removed: false, doctorReply: doctorEmail ? 'needsAction' : '' };
          }
          change(a, (x) => { x.calendar = { ...(x.calendar || {}), ...next, error: '', tries: 0, nextTryAt: '', syncedAt: now.toISOString() }; });
          out.events += 1;
        } catch (err) {
          const tries = (cal.tries || 0) + 1;
          change(a, (x) => { x.calendar = { ...(x.calendar || {}), error: err.message.slice(0, 300), tries, nextTryAt: backoff(tries) }; });
          if (err.setup) calendarBlocked = true; // the same problem would stop every other booking too
        }
      }
    }

    // 2. The evening before the visit, one reminder email (sent with the outbox below).
    let outbox = a.outbox || [];
    if (reminderDue(a)) {
      const item = { ...outboxItem('email', 'patient', 'reminder'), at: now.toISOString() };
      outbox = [...outbox, item];
      change(a, (x) => { if (!(x.outbox || []).some((o) => o.kind === 'reminder')) x.outbox = [...(x.outbox || []), { ...item }]; });
    }

    // 3. Emails and staff WhatsApp messages waiting in the booking's outbox.
    for (const item of outbox) {
      if (item.status !== 'pending') continue;
      if (item.nextTryAt && Date.parse(item.nextTryAt) > now.getTime()) continue;
      // Booking news is useless once the visit day has passed; the thank-you is sent after the visit,
      // so it only expires a week after staff marked the visit Done.
      const expired = item.kind === 'thanks'
        ? Date.parse(item.at) < now.getTime() - 7 * 86400000
        : Date.parse(item.at) < now.getTime() - 3 * 86400000 || (a.date && a.date < today);
      const set = (fields) => change(a, (x) => { const o = (x.outbox || []).find((y) => y.id === item.id); if (o) Object.assign(o, fields); });
      if (expired) { set({ status: 'skipped', error: item.error || 'Too old to send.' }); continue; }
      if (item.channel === 'email') {
        if (!feats.gmail || gmailBlocked) continue;
        const to = item.to === 'patient' ? a.email : contacts.reception.email;
        if (!to) { set({ status: 'skipped', error: 'No email address.' }); continue; }
        try {
          const m = item.to === 'patient' ? gmail.patientEmail(item.kind, a, whenText(a)) : gmail.staffEmail(item.kind, a, whenText(a), to);
          const raw = gmail.buildMessage({ ...m, from: s.connection.email || '', fromName: gmail.CLINIC_NAME, replyTo: item.to === 'patient' ? s.connection.email : a.email || undefined });
          await gmail.send(await getToken(), raw, fetchImpl);
          set({ status: 'sent', sentAt: now.toISOString(), toAddress: to, error: '' });
          out.emails += 1;
        } catch (err) {
          const tries = (item.tries || 0) + 1;
          set(tries >= 6 ? { status: 'failed', error: err.message.slice(0, 300), tries } : { error: err.message.slice(0, 300), tries, nextTryAt: backoff(tries) });
          if (err.setup) gmailBlocked = true;
        }
      } else if (item.channel === 'whatsapp') {
        if (!whatsapp.isConfigured(waConfig)) continue;
        const to = item.to === 'doctor' ? (contacts.doctors[a.doctorId] || {}).whatsapp : contacts.reception.whatsapp;
        if (!to) { set({ status: 'skipped', error: 'No WhatsApp number.' }); continue; }
        try {
          const values = [a.reference || '', a.name, a.doctorName || 'a doctor', longDate(a.date), a.timeLabel || 'time to agree', a.phone];
          await whatsapp.sendTemplate(waConfig, { to, kind: 'staff', values, appointmentId: a.id });
          set({ status: 'sent', sentAt: now.toISOString(), toAddress: to, error: '' });
          out.whatsapp += 1;
        } catch (err) {
          const tries = (item.tries || 0) + 1;
          set(tries >= 6 ? { status: 'failed', error: err.message.slice(0, 300), tries } : { error: err.message.slice(0, 300), tries, nextTryAt: backoff(tries) });
        }
      }
    }
  }

  // 4. Whether each doctor accepted the invitation, at most every ten minutes.
  if (feats.calendar && !calendarBlocked && now.getTime() - lastReplyCheck > 10 * 60000 && all.some((a) => a.calendar && a.calendar.eventId && !a.calendar.removed && a.date >= today)) {
    lastReplyCheck = now.getTime();
    try {
      const end = schedule.addDays(today, settings.daysAhead + 1);
      const replies = await gcal.doctorReplies(await getToken(), defaultCalendarId, `${today}T00:00:00${gcal.clinicOffset(today)}`, `${end}T00:00:00${gcal.clinicOffset(end)}`, fetchImpl);
      for (const a of all) {
        const r = replies[a.id];
        if (r && a.calendar && r !== a.calendar.doctorReply) {
          change(a, (x) => { x.calendar = { ...(x.calendar || {}), doctorReply: r, doctorReplyAt: now.toISOString() }; });
          out.replies += 1;
        }
      }
    } catch (err) { console.error('Doctor replies:', err.message); }
  }

  for (const [file, fns] of changes) {
    await dataRepo.commit('Google Calendar and email updates', async (repo) => {
      const data = await repo.readJSON(appointmentsFile(file), { appointments: [] });
      for (const { id, fn } of fns) { const item = (data.appointments || []).find((x) => x.id === id); if (item) fn(item); }
      return [{ path: appointmentsFile(file), content: data }];
    });
  }
  return out;
}

// --- daily housekeeping -----------------------------------------------------------
// 1. Bookings that were never confirmed (New, Contacted, Wants new time) and whose day is two or more
//    days past are closed as No-show, so "Needs action" only lists patients who are really waiting.
//    Nobody is messaged; the booking keeps a note of what happened. Confirmed visits are left for staff.
// 2. From 18:00 Kigali time, one email a day to reception lists tomorrow's bookings still to confirm.
const HOUSEKEEPING_FILE = 'housekeeping.json';
const DIGEST_FROM_HOUR = 18;
const UNCONFIRMED = new Set(['new', 'contacted', 'reschedule']);
const AUTO_CLOSE_AFTER_DAYS = 2;
let housekeepingRunning = false;
async function housekeeping({ fetchImpl = fetch, now = new Date() } = {}) {
  if (housekeepingRunning) return { skipped: true };
  housekeepingRunning = true;
  try {
    const out = { closed: 0, digest: 0 };
    const today = schedule.todayInClinic(now);
    const closeBefore = schedule.addDays(today, 1 - AUTO_CLOSE_AFTER_DAYS); // date < this → two or more days ago
    const all = await recentAppointments();

    const stale = all.filter((a) => a.date && a.date < closeBefore && UNCONFIRMED.has(a.status));
    const byFile = new Map();
    for (const a of stale) { if (!byFile.has(a.file)) byFile.set(a.file, []); byFile.get(a.file).push(a.id); }
    for (const [file, ids] of byFile) {
      await dataRepo.commit(`Close ${ids.length} unconfirmed past booking${ids.length === 1 ? '' : 's'}`, async (repo) => {
        const data = await repo.readJSON(appointmentsFile(file), { appointments: [] });
        for (const x of data.appointments || []) {
          if (!ids.includes(x.id) || !UNCONFIRMED.has(x.status)) continue;
          x.autoClosed = { at: now.toISOString(), from: x.status };
          x.status = 'no-show';
          x.unread = false;
          x.updatedAt = now.toISOString();
          out.closed += 1;
        }
        return [{ path: appointmentsFile(file), content: data }];
      });
    }

    if (clinicHour(now) >= DIGEST_FROM_HOUR) {
      const state = await dataRepo.readJSON(HOUSEKEEPING_FILE, {});
      const s = await googleState();
      if (state.digestFor !== today && googleFeatures(s).gmail) {
        const tomorrow = schedule.addDays(today, 1);
        const items = all.filter((a) => a.date === tomorrow && UNCONFIRMED.has(a.status)).sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
        const otherNew = all.filter((a) => a.status === 'new' && a.date !== tomorrow && (!a.date || a.date >= today)).length;
        const contacts = await bookingContacts();
        const to = contacts.reception.email || s.connection.email || '';
        let sent = false;
        let error = '';
        if (items.length && to) {
          try {
            const m = gmail.digestEmail(items, longDate(tomorrow), to, { otherNew });
            await gmail.send(await googleToken(s, fetchImpl), gmail.buildMessage({ ...m, from: s.connection.email || '', fromName: gmail.CLINIC_NAME }), fetchImpl);
            sent = true;
            out.digest = items.length;
          } catch (err) { error = err.message.slice(0, 300); console.error('Evening booking email:', error); }
        }
        await dataRepo.commit('Evening booking check', async (repo) => {
          const st = await repo.readJSON(HOUSEKEEPING_FILE, {});
          Object.assign(st, { digestFor: today, digestAt: now.toISOString(), digestCount: items.length, digestSent: sent, digestError: error });
          return [{ path: HOUSEKEEPING_FILE, content: `${JSON.stringify(st, null, 2)}\n` }];
        });
      }
    }
    return out;
  } finally { housekeepingRunning = false; }
}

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

// Staff cannot change their own password. An administrator sets it under
// Users → Edit, which also signs the person out of any open sessions.
route('PUT', '/api/me/password', { permission: 'dashboard' }, async (req, res, { user }) => {
  if (user.builtIn) throw new HttpError(403, 'The site owner password is set in the DigitalOcean environment settings (ADMIN_PASSWORD_HASH).');
  throw new HttpError(403, 'Only an administrator can change passwords. Ask an administrator to set a new one for you.');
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
    if (r.options.raw) {
      ctx.raw = await readRaw(req, r.options.limit || 256 * 1024);
    } else if (['POST', 'PUT', 'PATCH'].includes(req.method) && r.pattern !== '/api/admin/login' && !r.options.noBody) {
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
    // Sends queued blog posts to Google Business Profile once they are live on the website, and keeps
    // bookings in step with Google Calendar and the booking emails.
    const tick = () => {
      processGoogleQueue().catch((err) => console.error('Google queue:', err.message));
      syncBookings().catch((err) => console.error('Booking sync:', err.message));
      if (Date.now() - lastHousekeeping >= 15 * 60000) {
        lastHousekeeping = Date.now();
        housekeeping().catch((err) => console.error('Housekeeping:', err.message));
      }
    };
    let lastHousekeeping = 0;
    setTimeout(tick, 30000).unref();
    setInterval(tick, 2 * 60000).unref();
  });
}

module.exports = { server, config, processGoogleQueue, syncBookings, housekeeping };
