'use strict';
// The holiday logo is swapped in by the browser only between its dates (Kigali time).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { renderSite } = require('../cms/render');

const root = path.resolve(__dirname, '..');
const load = (n) => JSON.parse(fs.readFileSync(path.join(root, 'content', `${n}.json`), 'utf8'));
const site = (holidayLogo) => renderSite({ settings: { ...load('settings'), holidayLogo }, home: load('home'), doctors: load('doctors'), departments: load('departments'), posts: load('posts'), pages: load('pages'), team: { members: [] } });

function runAt(html, isoUtc) {
  const script = html.match(/<script>\(function\(c\)\{var k=[^]*?<\/script>/)[0].replace(/^<script>|<\/script>$/g, '');
  const imgs = [{ src: 'normal.png' }, { src: 'normal.png' }];
  const RealDate = Date;
  vm.runInNewContext(script, { Date: class extends RealDate { constructor(...a) { super(...(a.length ? a : [isoUtc])); } static now() { return new RealDate(isoUtc).getTime(); } },
    document: { querySelectorAll: () => imgs } });
  return imgs.map((i) => i.src);
}

test('no script without a holiday logo', () => {
  assert.ok(!site({ image: '', from: '', until: '' })['index.html'].includes('img.site-logo'));
});

test('swaps header and footer logos only inside the dates, Kigali time', () => {
  const html = site({ image: '/assets/x-xmas.png', imageRetina: '/assets/x-xmas@2x.png', from: '2026-12-19', until: '2027-01-10' })['index.html'];
  assert.strictEqual((html.match(/class="[^"]*site-logo/g) || []).length, 2);
  assert.deepStrictEqual(runAt(html, '2026-12-18T21:30:00Z'), ['normal.png', 'normal.png'], 'still 18 Dec in Kigali');
  assert.deepStrictEqual(runAt(html, '2026-12-18T22:30:00Z'), ['/assets/x-xmas.png', '/assets/x-xmas.png'], '19 Dec 00:30 in Kigali');
  assert.deepStrictEqual(runAt(html, '2027-01-10T21:00:00Z'), ['/assets/x-xmas.png', '/assets/x-xmas.png'], '10 Jan 23:00 in Kigali');
  assert.deepStrictEqual(runAt(html, '2027-01-10T22:30:00Z'), ['normal.png', 'normal.png'], '11 Jan in Kigali');
});
