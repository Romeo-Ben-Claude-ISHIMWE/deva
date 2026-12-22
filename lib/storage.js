'use strict';
// Storage for the admin panel. Two backends share one interface:
//   GitHubRepo – production. Every save is a commit; DigitalOcean autodeploys it.
//   LocalRepo  – development and tests. Reads and writes a folder on disk.
// Interface: readFile(path) -> Buffer|null, readJSON(path, fallback), list(prefix),
//            commit(message, build) where build(repo) returns [{ path, content|null }].
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const API = 'https://api.github.com';

function blobSha(buffer) {
  return crypto.createHash('sha1').update(`blob ${buffer.length}\0`).update(buffer).digest('hex');
}
const toBuffer = (content) => (Buffer.isBuffer(content) ? content : Buffer.from(typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`));

class ConflictError extends Error {}

class GitHubRepo {
  constructor({ token, repo, branch = 'main', fetchImpl = fetch }) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) throw new Error(`Invalid GitHub repository "${repo}"`);
    this.token = token;
    this.repo = repo;
    this.branch = branch;
    this.fetch = fetchImpl;
    this.kind = 'github';
    this.treeCache = new Map();
    this.fileCache = new Map();
    this.headCache = null;
  }

  async request(method, url, body, accept = 'application/vnd.github+json') {
    const response = await this.fetch(url.startsWith('http') ? url : `${API}/repos/${this.repo}${url}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: accept,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'deva-admin',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 404) return null;
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      const error = new Error(`GitHub ${method} ${url} failed: ${response.status} ${text.slice(0, 200)}`);
      error.status = response.status;
      throw error;
    }
    if (accept.includes('raw')) return Buffer.from(await response.arrayBuffer());
    return response.status === 204 ? {} : response.json();
  }

  // The current commit on the branch, cached for a few seconds to spare the API.
  async head(fresh = false) {
    if (!fresh && this.headCache && Date.now() - this.headCache.at < 5000) return this.headCache.sha;
    const ref = await this.request('GET', `/git/ref/heads/${encodeURIComponent(this.branch)}`);
    if (!ref) throw new Error(`Branch ${this.branch} not found in ${this.repo}. The repository needs at least one commit.`);
    this.headCache = { sha: ref.object.sha, at: Date.now() };
    return ref.object.sha;
  }

  async tree(commitSha) {
    if (this.treeCache.has(commitSha)) return this.treeCache.get(commitSha);
    const commit = await this.request('GET', `/git/commits/${commitSha}`);
    const tree = await this.request('GET', `/git/trees/${commit.tree.sha}?recursive=1`);
    const entries = new Map(tree.tree.filter((e) => e.type === 'blob').map((e) => [e.path, { sha: e.sha, size: e.size }]));
    const result = { treeSha: commit.tree.sha, entries };
    this.treeCache.clear();
    this.treeCache.set(commitSha, result);
    return result;
  }

  async readFile(filePath, atCommit) {
    const sha = atCommit || await this.head();
    const { entries } = await this.tree(sha);
    const entry = entries.get(filePath);
    if (!entry) return null;
    if (this.fileCache.has(entry.sha)) return this.fileCache.get(entry.sha);
    const data = await this.request('GET', `/git/blobs/${entry.sha}`, null, 'application/vnd.github.raw+json');
    if (data && data.length < 2 * 1024 * 1024) {
      if (this.fileCache.size > 200) this.fileCache.clear();
      this.fileCache.set(entry.sha, data);
    }
    return data;
  }

  async version(filePath) {
    const { entries } = await this.tree(await this.head());
    return entries.get(filePath)?.sha || null;
  }

  async readJSON(filePath, fallback = null) {
    const data = await this.readFile(filePath);
    return data ? JSON.parse(data.toString('utf8')) : fallback;
  }

  async list(prefix) {
    const { entries } = await this.tree(await this.head());
    return [...entries].filter(([p]) => p.startsWith(prefix)).map(([p, e]) => ({ path: p, size: e.size, sha: e.sha }));
  }

  // build(repo) is called again on every retry so it always works from the latest state.
  async commit(message, build, attempts = 4) {
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const headSha = await this.head(true);
      const { treeSha, entries } = await this.tree(headSha);
      const pinned = { readFile: (p) => this.readFile(p, headSha), readJSON: async (p, f = null) => { const d = await this.readFile(p, headSha); return d ? JSON.parse(d.toString('utf8')) : f; }, list: async (prefix) => [...entries].filter(([p]) => p.startsWith(prefix)).map(([p, e]) => ({ path: p, size: e.size, sha: e.sha })) };
      const files = await build(pinned);
      const changes = [];
      const written = [];
      for (const file of files) {
        const existing = entries.get(file.path);
        if (file.content === null || file.content === undefined) {
          if (existing) changes.push({ path: file.path, mode: '100644', type: 'blob', sha: null });
          continue;
        }
        const buffer = toBuffer(file.content);
        const sha = blobSha(buffer);
        if (existing && existing.sha === sha) continue;
        // The blob sha is computable locally, so the blob uploads run side by side.
        written.push({ path: file.path, buffer, sha });
      }
      await Promise.all(written.map(async (w) => {
        const blob = await this.request('POST', '/git/blobs', { content: w.buffer.toString('base64'), encoding: 'base64' });
        w.sha = blob.sha;
      }));
      for (const w of written) changes.push({ path: w.path, mode: '100644', type: 'blob', sha: w.sha });
      if (!changes.length) return { changed: 0, sha: headSha };
      const tree = await this.request('POST', '/git/trees', { base_tree: treeSha, tree: changes });
      const commit = await this.request('POST', '/git/commits', { message, tree: tree.sha, parents: [headSha] });
      try {
        await this.request('PATCH', `/git/refs/heads/${encodeURIComponent(this.branch)}`, { sha: commit.sha, force: false });
        this.headCache = { sha: commit.sha, at: Date.now() };
        // We know the new tree already: cache it, so the next read or save skips two GitHub calls.
        const next = new Map(entries);
        for (const c of changes) { if (c.sha === null) next.delete(c.path); }
        for (const w of written) {
          next.set(w.path, { sha: w.sha, size: w.buffer.length });
          if (w.buffer.length < 2 * 1024 * 1024) { if (this.fileCache.size > 200) this.fileCache.clear(); this.fileCache.set(w.sha, w.buffer); }
        }
        this.treeCache.clear();
        this.treeCache.set(commit.sha, { treeSha: tree.sha, entries: next });
        return { changed: changes.length, sha: commit.sha };
      } catch (error) {
        // 422 = someone else committed first; rebuild on top of their change.
        if (error.status !== 422 || attempt === attempts) throw error;
        this.headCache = null;
      }
    }
    throw new Error('Could not save after several attempts.');
  }
}

class LocalRepo {
  constructor(root) {
    this.root = path.resolve(root);
    this.kind = 'local';
    fs.mkdirSync(this.root, { recursive: true });
  }

  resolve(filePath) {
    const full = path.resolve(this.root, filePath);
    if (full !== this.root && !full.startsWith(this.root + path.sep)) throw new Error('Path outside repository');
    return full;
  }

  async readFile(filePath) {
    try { return fs.readFileSync(this.resolve(filePath)); } catch { return null; }
  }

  async version(filePath) {
    const data = await this.readFile(filePath);
    return data ? blobSha(data) : null;
  }

  async readJSON(filePath, fallback = null) {
    const data = await this.readFile(filePath);
    return data ? JSON.parse(data.toString('utf8')) : fallback;
  }

  async list(prefix) {
    const base = this.resolve(prefix);
    const out = [];
    const walk = (dir) => {
      let items = [];
      try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const item of items) {
        const full = path.join(dir, item.name);
        if (item.isDirectory()) walk(full);
        else out.push({ path: path.relative(this.root, full).split(path.sep).join('/'), size: fs.statSync(full).size });
      }
    };
    if (fs.existsSync(base) && fs.statSync(base).isDirectory()) walk(base);
    else if (fs.existsSync(path.dirname(base))) walk(path.dirname(base));
    return out.filter((f) => f.path.startsWith(prefix));
  }

  async commit(message, build) {
    const files = await build(this);
    let changed = 0;
    for (const file of files) {
      const full = this.resolve(file.path);
      if (file.content === null || file.content === undefined) {
        if (fs.existsSync(full)) { fs.rmSync(full); changed += 1; }
        continue;
      }
      const buffer = toBuffer(file.content);
      if (fs.existsSync(full) && fs.readFileSync(full).equals(buffer)) continue;
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, buffer);
      changed += 1;
    }
    return { changed, sha: null, message };
  }
}

module.exports = { GitHubRepo, LocalRepo, ConflictError, blobSha, toBuffer };
