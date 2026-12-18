#!/usr/bin/env node
'use strict';
// Regenerates the site's HTML from content/*.json.
//   node cms/build.js            writes into the repository (what the admin panel does on save)
//   node cms/build.js --out dir  writes a preview copy somewhere else
const fs = require('fs');
const path = require('path');
const { renderSite } = require('./render');
const { stamp, ADMIN_ASSETS } = require('./assets');

const root = path.resolve(__dirname, '..');
const CONTENT_FILES = ['settings', 'home', 'doctors', 'departments', 'posts', 'pages', 'team'];
const MANIFEST = 'content/.generated.json';

function loadContent(dir = root) {
  const content = {};
  for (const name of CONTENT_FILES) content[name] = JSON.parse(fs.readFileSync(path.join(dir, 'content', `${name}.json`), 'utf8'));
  return content;
}

function main() {
  const outIndex = process.argv.indexOf('--out');
  const out = outIndex > -1 ? path.resolve(process.argv[outIndex + 1]) : root;
  const files = renderSite(loadContent());
  const manifestPath = path.join(out, MANIFEST);
  const previous = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : [];
  for (const [rel, html] of Object.entries(files)) {
    const target = path.join(out, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, html);
  }
  const removed = previous.filter((rel) => !(rel in files));
  for (const rel of removed) fs.rmSync(path.join(out, rel), { force: true });
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, `${JSON.stringify(Object.keys(files).sort(), null, 2)}\n`);
  // The dashboard page is not generated from content, but its script and style links get version codes too.
  const adminIndex = path.join(out, 'admin', 'index.html');
  if (fs.existsSync(adminIndex)) fs.writeFileSync(adminIndex, stamp(fs.readFileSync(adminIndex, 'utf8'), ADMIN_ASSETS));
  console.log(`Wrote ${Object.keys(files).length} files to ${out}${removed.length ? `, removed ${removed.length}` : ''}.`);
}

if (require.main === module) main();
module.exports = { loadContent, CONTENT_FILES, MANIFEST };
