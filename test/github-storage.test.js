'use strict';
// GitHubRepo against a small in-memory fake of the GitHub git API: a save must not refetch the tree it just wrote.
const test = require('node:test');
const assert = require('node:assert/strict');
const { GitHubRepo, blobSha } = require('../lib/storage');

function fakeGitHub() {
  const blobs = new Map();
  const trees = new Map();
  const commits = new Map();
  let head = 'c0';
  let n = 0;
  const calls = [];
  const put = (content) => { const buf = Buffer.from(content); const sha = blobSha(buf); blobs.set(sha, buf); return sha; };
  trees.set('t0', [{ path: 'appointments/2026-12.json', type: 'blob', sha: put('{"appointments":[{"id":"a1","status":"new"}]}\n'), size: 40 }]);
  commits.set('c0', { tree: 't0' });
  const res = (status, body, raw) => ({ status, ok: status < 400, json: async () => body, text: async () => JSON.stringify(body), arrayBuffer: async () => raw });
  const fetchImpl = async (url, opts) => {
    const u = url.replace('https://api.github.com/repos/o/r', '');
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push(`${opts.method} ${u.split('?')[0].replace(/[0-9a-f]{40}/g, ':sha')}`);
    if (opts.method === 'GET' && u.startsWith('/git/ref/heads/')) return res(200, { object: { sha: head } });
    if (opts.method === 'GET' && u.startsWith('/git/commits/')) return res(200, { tree: { sha: commits.get(u.split('/').pop()).tree } });
    if (opts.method === 'GET' && u.startsWith('/git/trees/')) return res(200, { tree: trees.get(u.split('/').pop().split('?')[0]) });
    if (opts.method === 'GET' && u.startsWith('/git/blobs/')) { const b = blobs.get(u.split('/').pop()); return res(200, null, b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); }
    if (opts.method === 'POST' && u === '/git/blobs') return res(201, { sha: put(Buffer.from(body.content, 'base64').toString()) });
    if (opts.method === 'POST' && u === '/git/trees') {
      const base = new Map(trees.get(body.base_tree).map((e) => [e.path, e]));
      for (const c of body.tree) { if (c.sha === null) base.delete(c.path); else base.set(c.path, { path: c.path, type: 'blob', sha: c.sha, size: blobs.get(c.sha).length }); }
      const sha = `t${++n}`; trees.set(sha, [...base.values()]); return res(201, { sha });
    }
    if (opts.method === 'POST' && u === '/git/commits') { const sha = `c${++n}`; commits.set(sha, { tree: body.tree }); return res(201, { sha }); }
    if (opts.method === 'PATCH' && u.startsWith('/git/refs/heads/')) { head = body.sha; return res(200, {}); }
    throw new Error(`unexpected ${opts.method} ${u}`);
  };
  return { fetchImpl, calls };
}

test('a save caches the tree and file it wrote, so the next read and save skip GitHub round-trips', async () => {
  const gh = fakeGitHub();
  const repo = new GitHubRepo({ token: 't', repo: 'o/r', fetchImpl: gh.fetchImpl });
  const save = (status) => repo.commit(`set ${status}`, async (r) => {
    const data = await r.readJSON('appointments/2026-12.json');
    data.appointments[0].status = status;
    return [{ path: 'appointments/2026-12.json', content: data }];
  });

  await save('confirmed');
  const firstSave = gh.calls.length;
  gh.calls.length = 0;

  // Reading right after the save: served from the cache, no GitHub call at all.
  assert.equal((await repo.readJSON('appointments/2026-12.json')).appointments[0].status, 'confirmed');
  assert.deepEqual(gh.calls, []);

  // A second save: only the branch check, the blob, the tree, the commit and the branch move.
  await save('completed');
  assert.deepEqual(gh.calls, ['GET /git/ref/heads/main', 'POST /git/blobs', 'POST /git/trees', 'POST /git/commits', 'PATCH /git/refs/heads/main']);
  assert.ok(gh.calls.length < firstSave, 'the second save needs fewer calls than the first');
  assert.equal((await repo.readJSON('appointments/2026-12.json')).appointments[0].status, 'completed');
});
