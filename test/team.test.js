'use strict';
// The public "Our Team" page: hidden until someone is published, then listed in the menu and sitemap.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { renderSite } = require('../cms/render');
const content = require('../lib/content');

const root = path.resolve(__dirname, '..');
const load = (n) => JSON.parse(fs.readFileSync(path.join(root, 'content', `${n}.json`), 'utf8'));
const base = () => ({ settings: load('settings'), home: load('home'), doctors: load('doctors'), departments: load('departments'), posts: load('posts'), pages: load('pages') });

test('no team page or menu link while nobody is published', () => {
  const files = renderSite({ ...base(), team: { intro: '', members: [{ id: 1, name: 'Hidden Person', role: 'Receptionist', group: 'Reception', published: false }] } });
  assert.ok(!files['our-team/index.html']);
  assert.ok(!files['index.html'].includes('href="/our-team"'));
  assert.ok(!files['sitemap.xml'].includes('/our-team'));
});

test('published people get a page, a menu link under About Deva, and a sitemap entry', () => {
  const team = content.normalize('team', { intro: 'Meet the people <b>behind</b> Deva.', members: [
    { name: 'Owner Name', role: 'Founder', group: 'Leadership', photo: '/assets/uploads/media-uploader/x.jpg', bio: 'Founded Deva in 2015.' },
    { name: 'Aline Uwase', role: 'Receptionist', group: 'Reception' },
  ] });
  assert.deepStrictEqual(team.members.map((m) => m.id), [1, 2]);
  const files = renderSite({ ...base(), team });
  const html = files['our-team/index.html'];
  assert.ok(html.includes('<h2 class="deva-team-group">Leadership</h2>'));
  assert.ok(html.includes('Aline Uwase') && html.includes('>AU</div>'), 'initials shown without a photo');
  assert.ok(html.includes('Meet the people &lt;b&gt;behind&lt;/b&gt; Deva.'), 'intro is escaped');
  assert.ok(html.indexOf('Owner Name') < html.indexOf('Aline Uwase'));
  assert.match(files['index.html'], /href="\/clinic"[^]*?href="\/our-team"/);
  assert.ok(files['sitemap.xml'].includes('/our-team'));
});
