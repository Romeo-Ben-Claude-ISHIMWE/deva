'use strict';
// The announcement bar at the top of every page.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { renderSite } = require('../cms/render');
const content = require('../lib/content');

const root = path.resolve(__dirname, '..');
const load = (n) => JSON.parse(fs.readFileSync(path.join(root, 'content', `${n}.json`), 'utf8'));
const site = (announcements) => renderSite({ settings: content.normalize('settings', { ...load('settings'), announcements }), home: load('home'), doctors: load('doctors'), departments: load('departments'), posts: load('posts'), pages: load('pages'), team: load('team') });
const day = (offset) => new Date(Date.now() + 2 * 3600e3 + offset * 86400e3).toISOString().slice(0, 10);
const slides = (html) => html.match(/<p class="deva-announce-item"[^>]*>/g) || [];

test('messages show on every page; ended ones are left out, future ones wait for their date', () => {
  const files = site({ enabled: true, interval: 5, items: [
    { text: 'Old offer', kind: 'promo', until: day(-1) },
    { text: 'Holiday hours', kind: 'info', until: day(3), link: '/contact', linkLabel: 'Find us' },
    { text: 'Next week <b>offer</b>', kind: 'alert', from: day(7), link: 'https://example.org/x' },
  ] });
  for (const page of ['index.html', 'contact/index.html', 'book/index.html']) assert.strictEqual(slides(files[page]).length, 2, page);
  const home = files['index.html'];
  assert.ok(!home.includes('Old offer'));
  assert.match(home, /data-active=""[^>]*>[^<]*<i class="fas fa-info-circle"[^>]*><\/i> <span>Holiday hours<\/span> <a class="deva-announce-link" href="\/contact">Find us/);
  assert.match(home, /Next week &lt;b&gt;offer&lt;\/b&gt;/, 'text is escaped');
  assert.match(home, /href="https:\/\/example.org\/x" target="_blank" rel="noopener"/, 'outside links open in a new tab');
  assert.match(home, /class="deva-announce" role="region" aria-label="Announcements" data-interval="5" data-kind="info">/);
});

test('no bar when switched off or empty; settings are cleaned on save', () => {
  assert.ok(!site({ enabled: false, items: [{ text: 'Hi' }] })['index.html'].includes('class="deva-announce"'));
  assert.ok(!site({ enabled: true, items: [] })['index.html'].includes('class="deva-announce"'));
  const s = content.normalize('settings', { ...load('settings'), announcements: { enabled: true, interval: 99, items: [{ text: ' A ', kind: 'weird', from: 'soon', link: 'book' }, { text: '' }] } });
  assert.deepStrictEqual(s.announcements, { enabled: true, interval: 30, items: [{ text: 'A', kind: 'info', link: '/book', linkLabel: '', from: '', until: '' }] });
});
