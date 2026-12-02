'use strict';
// Tests the GitHub commit logic against an in-memory imitation of the GitHub Git Data API.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { GitHubRepo, blobSha } = require('../lib/storage');

function fakeGitHub(initialFiles) {
  const blobs = new Map();
  const trees = new Map();
  const commits = new Map();
  let ref;
  let raceOnce = false;
  const putBlob = (buf) => { const sha = blobSha(buf); blobs.set(sha, buf); return sha; };
  const makeTree = (files) => { const sha = crypto.randomBytes(20).toString('hex'); trees.set(sha, new Map(Object.entries(files))); return sha; };
  const makeCommit = (tree, parents) => { const sha = crypto.randomBytes(20).toString('hex'); commits.set(sha, { tree, parents }); return sha; };
  const files = {};
  for (const [p, c] of Object.entries(initialFiles)) files[p] = putBlob(Buffer.from(c));
  ref = makeCommit(makeTree(files), []);

  const reply = (status, body) => ({ status, ok: status < 300, json: async () => body, text: async () => JSON.stringify(body), arrayBuffer: async () => body });
  async function fetchImpl(url, opts) {
    const u = new URL(url);
    const p = u.pathname.replace(/^\/repos\/o\/r/, '');
    const body = opts.body ? JSON.parse(opts.body) : null;
    if (opts.method === 'GET' && p.startsWith('/git/ref/heads/')) return reply(200, { object: { sha: ref } });
    if (opts.method === 'GET' && p.startsWith('/git/commits/')) return reply(200, { tree: { sha: commits.get(p.split('/').pop()).tree } });
    if (opts.method === 'GET' && p.startsWith('/git/trees/')) {
      const t = trees.get(p.split('/').pop());
      return reply(200, { tree: [...t].map(([path, sha]) => ({ path, sha, type: 'blob', size: blobs.get(sha).length })) });
    }
    if (opts.method === 'GET' && p.startsWith('/git/blobs/')) { const b = blobs.get(p.split('/').pop()); return reply(200, b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); }
    if (opts.method === 'POST' && p === '/git/blobs') return reply(201, { sha: putBlob(Buffer.from(body.content, 'base64')) });
    if (opts.method === 'POST' && p === '/git/trees') {
      const next = new Map(trees.get(body.base_tree));
      for (const e of body.tree) { if (e.sha === null) next.delete(e.path); else next.set(e.path, e.sha); }
      const sha = crypto.randomBytes(20).toString('hex'); trees.set(sha, next); return reply(201, { sha });
    }
    if (opts.method === 'POST' && p === '/git/commits') return reply(201, { sha: makeCommit(body.tree, body.parents) });
    if (opts.method === 'PATCH' && p.startsWith('/git/refs/heads/')) {
      if (raceOnce) {
        // Simulate another save landing first: someone appends to the same file.
        raceOnce = false;
        const t = new Map(trees.get(commits.get(ref).tree));
        const current = JSON.parse(blobs.get(t.get('appointments.json')).toString());
        current.items.push('other');
        t.set('appointments.json', putBlob(Buffer.from(JSON.stringify(current))));
        const tsha = crypto.randomBytes(20).toString('hex'); trees.set(tsha, t);
        ref = makeCommit(tsha, [ref]);
        return reply(422, { message: 'Update is not a fast forward' });
      }
      if (commits.get(body.sha).parents[0] !== ref) return reply(422, { message: 'not fast forward' });
      ref = body.sha; return reply(200, {});
    }
    return reply(404, {});
  }
  return { fetchImpl, race: () => { raceOnce = true; }, read: (path) => blobs.get(trees.get(commits.get(ref).tree).get(path))?.toString() };
}

test('commits only changed files and retries when another save wins the race', async () => {
  const gh = fakeGitHub({ 'appointments.json': JSON.stringify({ items: [] }), 'keep.txt': 'same' });
  const repo = new GitHubRepo({ token: 't', repo: 'o/r', fetchImpl: gh.fetchImpl });
  assert.deepEqual(await repo.readJSON('appointments.json'), { items: [] });

  const unchanged = await repo.commit('noop', async () => [{ path: 'keep.txt', content: 'same' }]);
  assert.equal(unchanged.changed, 0);

  gh.race();
  const result = await repo.commit('add', async (r) => {
    const data = await r.readJSON('appointments.json');
    data.items.push('mine');
    return [{ path: 'appointments.json', content: data }, { path: 'keep.txt', content: null }];
  });
  assert.equal(result.changed, 2);
  // Both the concurrent append and ours survive.
  assert.deepEqual(JSON.parse(gh.read('appointments.json')).items, ['other', 'mine']);
  assert.equal(gh.read('keep.txt'), undefined);
});
