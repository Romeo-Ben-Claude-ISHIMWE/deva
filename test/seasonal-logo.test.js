'use strict';
// A holiday logo replaces the normal logo only between its dates.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { renderSite } = require('../cms/render');
const content = require('../lib/content');

const root = path.resolve(__dirname, '..');
const load = (n) => JSON.parse(fs.readFileSync(path.join(root, 'content', `${n}.json`), 'utf8'));
const site = (seasonalLogo) => renderSite({ settings: content.normalize('settings', { ...load('settings'), seasonalLogo }), home: load('home'), doctors: load('doctors'), departments: load('departments'), posts: load('posts'), pages: load('pages'), team: load('team') });
const logoSrc = (html) => (html.match(/<a class="logo" href="\/"><img[^>]*src="([^"]+)"/) || [])[1];
const day = (offset) => new Date(Date.now() + 2 * 3600e3 + offset * 86400e3).toISOString().slice(0, 10);

test('holiday logo shows while today is inside its dates, in header and footer', () => {
  const files = site({ image: '/assets/uploads/media-uploader/deva-logo-christmas.png', from: day(-1), until: day(1) });
  assert.strictEqual(logoSrc(files['index.html']), '/assets/uploads/media-uploader/deva-logo-christmas.png');
  assert.match(files['index.html'], /class="footer-logo" src="\/assets\/uploads\/media-uploader\/deva-logo-christmas\.png"/);
  assert.match(files['index.html'], /data-season-until="/);
});

test('normal logo outside the dates, and with no holiday logo set', () => {
  const normal = load('settings').logo;
  assert.strictEqual(logoSrc(site({ image: '/x.png', from: day(-10), until: day(-2) })['index.html']), normal);
  const plain = site({ image: '', from: '', until: '' })['index.html'];
  assert.strictEqual(logoSrc(plain), normal);
  assert.ok(!plain.includes('data-season-logo'));
});
