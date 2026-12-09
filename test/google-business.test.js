'use strict';
// Google Business Profile: connect from Settings, then newly published posts are posted once
// they are live on the website. Google and the live website are faked by patching fetch.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const google = require('../lib/google-business');

test('postText uses title + excerpt and respects the Google limit', () => {
  assert.equal(google.postText({ title: 'Hepatitis C', excerpt: 'Know the symptoms.' }), 'Hepatitis C\n\nKnow the symptoms.');
  assert.equal(google.postText({ title: 'T', excerpt: '', body: '<p>Hello <b>there</b> &amp; welcome</p>' }), 'T\n\nHello there & welcome');
  assert.ok(google.postText({ title: 'T', excerpt: 'word '.repeat(600) }).length <= google.MAX_LENGTH);
});

test('refresh tokens are encrypted and only readable with the secret', () => {
  const box = google.encrypt('secret-1', 'refresh-xyz');
  assert.ok(!box.includes('refresh-xyz'));
  assert.equal(google.decrypt('secret-1', box), 'refresh-xyz');
  assert.throws(() => google.decrypt('secret-2', box));
});

// ---------------------------------------------------------------- end to end
const repoRoot = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deva-gbp-'));
const contentDir = path.join(tmp, 'site');
const dataDir = path.join(tmp, 'data');
fs.mkdirSync(path.join(contentDir, 'content'), { recursive: true });
for (const f of fs.readdirSync(path.join(repoRoot, 'content'))) fs.copyFileSync(path.join(repoRoot, 'content', f), path.join(contentDir, 'content', f));

// Fake Google + live website.
const calls = [];
const fake = { siteLive: false, postStatus: 200 };
const realFetch = global.fetch;
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
global.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body });
  if (url === google.URLS.token) {
    const p = new URLSearchParams(init.body);
    if (p.get('grant_type') === 'authorization_code') return reply(200, { access_token: 'at-1', refresh_token: 'rt-secret' });
    return p.get('refresh_token') === 'rt-secret' ? reply(200, { access_token: 'at-2' }) : reply(400, { error: 'invalid_grant' });
  }
  if (url === google.URLS.accounts) return reply(200, { accounts: [{ name: 'accounts/111' }] });
  if (url.startsWith(`${google.URLS.info}/accounts/111/locations`)) return reply(200, { locations: [{ name: 'locations/222', title: 'Deva Medical Center', storefrontAddress: { addressLines: ['KG 9 Ave 519'], locality: 'Kigali' } }] });
  if (url === `${google.URLS.posts}/accounts/111/locations/222/localPosts`) {
    if (fake.postStatus !== 200) return reply(fake.postStatus, { error: { message: 'Quota exceeded for quota metric Requests' } });
    return reply(200, { name: 'accounts/111/locations/222/localPosts/999', searchUrl: 'https://local.google.com/place?post=999' });
  }
  if (url.startsWith('https://devamc.com/')) return new Response('', { status: fake.siteLive ? 200 : 404 });
  return reply(404, {});
};

const ownerPassword = 'owner-password-123';
const hash = execFileSync(process.execPath, ['-e', `process.stdout.write(require(${JSON.stringify(path.join(repoRoot, 'lib/auth.js'))}).hashPassword('${ownerPassword}'))`]).toString();
Object.assign(process.env, {
  NODE_ENV: 'test', PORT: '0', SESSION_SECRET: 'gbp-secret-'.repeat(4), ADMIN_USERNAME: 'devamc', ADMIN_PASSWORD_HASH: hash,
  LOCAL_CONTENT_DIR: contentDir, LOCAL_DATA_DIR: dataDir, GITHUB_TOKEN: '',
  GOOGLE_CLIENT_ID: 'cid.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'csecret',
});
const { server, processGoogleQueue } = require('../server');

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

test('connect, publish, wait for the site, post once; quota errors retry', async () => {
  const api = client();
  assert.equal((await api('POST', '/api/admin/login', { username: 'devamc', password: ownerPassword })).status, 200);

  // Not connected yet: publishing does not queue anything.
  let st = (await api('GET', '/api/google/status')).data;
  assert.equal(st.appConfigured, true);
  assert.equal(st.connected, false);

  // Connect: the dashboard gets Google's sign-in address; Google calls back with a code.
  const { url } = (await api('GET', '/api/google/connect')).data;
  const auth = new URL(url);
  assert.ok(auth.searchParams.get('scope').split(' ').includes('https://www.googleapis.com/auth/business.manage'));
  assert.equal(auth.searchParams.get('access_type'), 'offline');
  assert.equal((await api('GET', '/api/google/callback?code=c1&state=forged.sig')).location, '/admin/#/settings?google=expired');
  const cb = await api('GET', `/api/google/callback?code=c1&state=${encodeURIComponent(auth.searchParams.get('state'))}`);
  assert.equal(cb.status, 302);
  assert.equal(cb.location, '/admin/#/settings?google=connected');
  st = (await api('GET', '/api/google/status')).data;
  assert.equal(st.connected, true);
  assert.equal(st.target.title, 'Deva Medical Center'); // only one location: chosen automatically
  assert.ok(!fs.readFileSync(path.join(dataDir, 'google-business.json'), 'utf8').includes('rt-secret'));

  // Existing posts are not sent by an ordinary save; a draft is not sent.
  let { data, version } = (await api('GET', '/api/content/posts')).data;
  let r = await api('PUT', '/api/content/posts', { data, version });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  assert.deepEqual(r.data.google, []);
  data = r.data.data;
  data.posts.unshift({ id: 0, title: 'Test post: liver health', excerpt: 'Fatigue, jaundice and more.', image: '/assets/uploads/media-uploader/hep-c-1765000000.jpg', date: '2026-01-01', body: '<p>x</p>', status: 'draft', categoryIds: [], tags: [] });
  r = await api('PUT', '/api/content/posts', { data, version: r.data.version });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  assert.deepEqual(r.data.google, []);

  // Publishing queues it.
  data = r.data.data;
  const post = data.posts.find((p) => p.title === 'Test post: liver health');
  post.status = 'published';
  r = await api('PUT', '/api/content/posts', { data, version: r.data.version });
  assert.equal(r.data.google.length, 1);
  assert.equal((await api('GET', '/api/google/status')).data.queue.length, 1);

  // The website has not rebuilt yet: nothing is posted, it waits.
  assert.equal((await processGoogleQueue()).sent, 0);
  assert.equal(calls.filter((c) => c.url.endsWith('/localPosts')).length, 0);
  st = (await api('GET', '/api/google/status')).data;
  assert.match(st.queue[0].lastError, /Waiting for the website/);

  // Google has not approved API access yet (429): stays queued and retries later.
  fake.siteLive = true;
  fake.postStatus = 429;
  const later = new Date(Date.now() + 5 * 60000);
  assert.equal((await processGoogleQueue({ now: later })).sent, 0);
  st = (await api('GET', '/api/google/status')).data;
  assert.equal(st.queue[0].attempts, 1);
  assert.match(st.queue[0].lastError, /not approved/);

  // Approved: the next run posts it, with the photo, text and Learn more link.
  fake.postStatus = 200;
  assert.equal((await processGoogleQueue({ now: new Date(later.getTime() + 60 * 60000) })).sent, 1);
  const create = calls.filter((c) => c.url.endsWith('/localPosts')).pop();
  assert.equal(create.headers.Authorization, 'Bearer at-2');
  assert.deepEqual(JSON.parse(create.body), {
    languageCode: 'en',
    summary: 'Test post: liver health\n\nFatigue, jaundice and more.',
    topicType: 'STANDARD',
    callToAction: { actionType: 'LEARN_MORE', url: `https://devamc.com/blog/${post.slug}` },
    media: [{ mediaFormat: 'PHOTO', sourceUrl: 'https://devamc.com/assets/uploads/media-uploader/hep-c-1765000000.jpg' }],
  });
  st = (await api('GET', '/api/google/status')).data;
  assert.equal(st.queue.length, 0);
  assert.equal(st.sent[String(r.data.data.posts.find((p) => p.title === post.title).id)].url, 'https://local.google.com/place?post=999');

  // Editing, or unpublishing and republishing, never posts it twice.
  const before = calls.length;
  r = await api('PUT', '/api/content/posts', { data: r.data.data, version: r.data.version });
  const saved = r.data.data.posts.find((p) => p.title === post.title);
  saved.status = 'draft';
  r = await api('PUT', '/api/content/posts', { data: r.data.data, version: r.data.version });
  r.data.data.posts.find((p) => p.id === saved.id).status = 'published';
  r = await api('PUT', '/api/content/posts', { data: r.data.data, version: r.data.version });
  assert.deepEqual(r.data.google, []);
  await processGoogleQueue({ now: new Date(Date.now() + 2 * 3600000) });
  assert.equal(calls.filter((c, i) => i >= before && c.url.endsWith('/localPosts')).length, 0);

  // A post can opt out.
  r.data.data.posts.unshift({ id: 0, title: 'Internal note', excerpt: 'x', status: 'published', postToGoogle: false, date: '2026-01-01', body: '', categoryIds: [], tags: [] });
  r = await api('PUT', '/api/content/posts', { data: r.data.data, version: r.data.version });
  assert.deepEqual(r.data.google, []);
});
