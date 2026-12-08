'use strict';
// Publishing a blog post sends it to Google Business Profile through Postiz (a fake Postiz here).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const postiz = require('../lib/postiz');

test('postText uses title + excerpt and respects the Google limit', () => {
  assert.equal(postiz.postText({ title: 'Hepatitis C', excerpt: 'Know the symptoms.' }), 'Hepatitis C\n\nKnow the symptoms.');
  assert.equal(postiz.postText({ title: 'T', excerpt: '', body: '<p>Hello <b>there</b> &amp; welcome</p>' }), 'T\n\nHello there & welcome');
  assert.ok(postiz.postText({ title: 'T', excerpt: 'word '.repeat(600) }).length <= postiz.MAX_LENGTH);
});

test('publishTime waits 15 minutes, or until 08:00 Kigali on a future date', () => {
  const now = new Date('2026-12-08T10:00:00Z');
  assert.equal(postiz.publishTime({ date: '2026-12-08' }, now), '2026-12-08T10:15:00.000Z');
  assert.equal(postiz.publishTime({ date: '2026-12-20' }, now), '2026-12-20T06:00:00.000Z');
});

// ---------------------------------------------------------------- end to end
const repoRoot = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deva-gbp-'));
const contentDir = path.join(tmp, 'site');
fs.mkdirSync(path.join(contentDir, 'content'), { recursive: true });
for (const f of fs.readdirSync(path.join(repoRoot, 'content'))) fs.copyFileSync(path.join(repoRoot, 'content', f), path.join(contentDir, 'content', f));
const imgRel = 'assets/uploads/media-uploader/test-photo-1765000000.jpg';
fs.mkdirSync(path.dirname(path.join(contentDir, imgRel)), { recursive: true });
fs.writeFileSync(path.join(contentDir, imgRel), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));

// Fake Postiz API: records what it receives; can be told to fail.
const received = [];
let failNext = false;
const fake = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    received.push({ method: req.method, url: req.url, auth: req.headers.authorization, type: req.headers['content-type'] || '', body });
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/public/v1/integrations') return res.end(JSON.stringify([{ id: 'x1', identifier: 'x', disabled: false }, { id: 'gmb-1', identifier: 'gmb', disabled: false }]));
    if (req.url === '/public/v1/upload') return res.end(JSON.stringify({ path: 'https://uploads.postiz.test/photo.jpg' }));
    if (req.url === '/public/v1/posts') {
      if (failNext) { failNext = false; res.statusCode = 500; return res.end('{"msg":"boom"}'); }
      return res.end(JSON.stringify([{ postId: 'pz-1', integration: 'gmb-1' }]));
    }
    res.statusCode = 404; res.end('{}');
  });
});

const ownerPassword = 'owner-password-123';
const hash = execFileSync(process.execPath, ['-e', `process.stdout.write(require(${JSON.stringify(path.join(repoRoot, 'lib/auth.js'))}).hashPassword('${ownerPassword}'))`]).toString();

let base;
let server;
test.before(async () => {
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    NODE_ENV: 'test', PORT: '0', SESSION_SECRET: 'gbp-secret-'.repeat(4), ADMIN_USERNAME: 'devamc', ADMIN_PASSWORD_HASH: hash,
    LOCAL_CONTENT_DIR: contentDir, LOCAL_DATA_DIR: path.join(tmp, 'data'), GITHUB_TOKEN: '',
    POSTIZ_API_KEY: 'test-key', POSTIZ_API_URL: `http://127.0.0.1:${fake.address().port}`,
  });
  ({ server } = require('../server'));
  await new Promise((r) => server.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }));
});
test.after(() => { server.close(); fake.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

function client() {
  let cookie = '';
  return async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'deva-admin', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
}

test('publishing a post sends it to Google once; drafts and edits do not', async () => {
  const api = client();
  assert.equal((await api('POST', '/api/admin/login', { username: 'devamc', password: ownerPassword })).status, 200);
  assert.equal((await api('GET', '/api/admin/session')).data.googleBusiness, true);
  const load = async () => (await api('GET', '/api/content/posts')).data;
  const save = async (data, version) => api('PUT', '/api/content/posts', { data, version });

  // Existing published posts are not re-sent by an ordinary save.
  let { data, version } = await load();
  let r = await save(data, version);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.google, []);

  // A new draft is not sent.
  data = r.data.data;
  data.posts.unshift({ id: 0, title: 'Hepatitis C symptoms', slug: '', excerpt: 'Fatigue, jaundice and more.', image: `/${imgRel}`, date: '2026-12-08', body: '<p>x</p>', status: 'draft', categoryIds: [], tags: [] });
  r = await save(data, r.data.version);
  assert.deepEqual(r.data.google, []);
  assert.equal(received.length, 0);

  // Publishing it sends it, with the photo, the excerpt and a Learn more link.
  data = r.data.data;
  const post = data.posts.find((p) => p.title === 'Hepatitis C symptoms');
  post.status = 'published';
  r = await save(data, r.data.version);
  assert.equal(r.data.google.length, 1);
  assert.equal(r.data.google[0].ok, true);
  const create = received.find((x) => x.url === '/public/v1/posts');
  assert.equal(create.auth, 'test-key');
  const body = JSON.parse(create.body.toString());
  assert.equal(body.type, 'schedule');
  assert.equal(body.posts[0].integration.id, 'gmb-1');
  assert.equal(body.posts[0].value[0].content, 'Hepatitis C symptoms\n\nFatigue, jaundice and more.');
  assert.equal(body.posts[0].value[0].image[0].path, 'https://uploads.postiz.test/photo.jpg');
  assert.deepEqual(body.posts[0].settings, { __type: 'gmb', topicType: 'STANDARD', callToActionType: 'LEARN_MORE', callToActionUrl: `https://devamc.com/blog/${post.slug}` });
  assert.ok(received.find((x) => x.url === '/public/v1/upload').type.startsWith('multipart/form-data'));
  const saved = r.data.data.posts.find((p) => p.title === 'Hepatitis C symptoms');
  assert.ok(saved.googlePostedAt);

  // Editing it again, or unpublishing and republishing, does not post it twice.
  const before = received.length;
  saved.excerpt = 'Updated.';
  r = await save(r.data.data, r.data.version);
  r.data.data.posts.find((p) => p.id === saved.id).status = 'draft';
  r = await save(r.data.data, r.data.version);
  r.data.data.posts.find((p) => p.id === saved.id).status = 'published';
  r = await save(r.data.data, r.data.version);
  assert.deepEqual(r.data.google, []);
  assert.equal(received.length, before);
});

test('a post can skip Google, and a failed send is retried on the next save', async () => {
  const api = client();
  await api('POST', '/api/admin/login', { username: 'devamc', password: ownerPassword });
  let { data, version } = (await api('GET', '/api/content/posts')).data;
  data.posts.unshift({ id: 0, title: 'Not for Google', excerpt: 'x', status: 'published', postToGoogle: false, date: '2026-12-08', body: '', categoryIds: [], tags: [] });
  let r = await api('PUT', '/api/content/posts', { data, version });
  assert.deepEqual(r.data.google, []);

  failNext = true;
  data = r.data.data;
  data.posts.unshift({ id: 0, title: 'Flaky one', excerpt: 'y', status: 'published', date: '2026-12-08', body: '', categoryIds: [], tags: [] });
  r = await api('PUT', '/api/content/posts', { data, version: r.data.version });
  assert.equal(r.data.google[0].ok, false);
  let fresh = (await api('GET', '/api/content/posts')).data;
  const flaky = fresh.data.posts.find((p) => p.title === 'Flaky one');
  assert.equal(flaky.googlePostedAt, undefined);
  assert.match(flaky.googleError, /500/);

  r = await api('PUT', '/api/content/posts', { data: fresh.data, version: fresh.version });
  assert.equal(r.data.google.length, 1);
  assert.equal(r.data.google[0].ok, true);
  fresh = (await api('GET', '/api/content/posts')).data;
  const done = fresh.data.posts.find((p) => p.title === 'Flaky one');
  assert.ok(done.googlePostedAt);
  assert.equal(done.googleError, undefined);
});
