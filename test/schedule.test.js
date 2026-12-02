'use strict';
const test = require('node:test');
const assert = require('node:assert');
const s = require('../cms/schedule');
const { normalize } = require('../lib/content');
const { renderSite } = require('../cms/render');
const { loadContent } = require('../cms/build');

test('reads the old text hours', () => {
  assert.deepEqual(s.parseDayText('8:30 AM - 5:30 PM'), [{ start: '08:30', end: '17:30' }]);
  assert.deepEqual(s.parseDayText('9:00AM-5:00PM'), [{ start: '09:00', end: '17:00' }]);
  assert.deepEqual(s.parseDayText('-'), []);
  assert.deepEqual(s.parseDayText('--'), []);
  assert.deepEqual(s.parseDayText('8:00 AM - 1:00 PM, 6:00PM - 8:00PM'), [{ start: '08:00', end: '13:00' }, { start: '18:00', end: '20:00' }]);
  assert.equal(s.formatSlots([{ start: '12:00', end: '00:30' }]), '12:00 PM - 12:30 AM');
});

test('leave and special hours override the usual week', () => {
  const row = { id: 's_aaaa1111', week: { mon: [{ start: '09:00', end: '17:00' }], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] } };
  const ex = [
    { id: 'x_1', scheduleId: 's_aaaa1111', from: '2026-12-07', to: '2026-12-07', kind: 'off', slots: [], note: 'Leave' },
    { id: 'x_2', scheduleId: 's_aaaa1111', from: '2026-12-15', to: '2026-12-15', kind: 'hours', slots: [{ start: '10:00', end: '12:00' }], note: '' },
  ];
  assert.equal(s.dayKeyOf('2026-12-07'), 'mon');
  assert.deepEqual(s.availabilityOn(row, '2026-12-07', ex).slots, []);
  assert.deepEqual(s.availabilityOn(row, '2026-12-14', ex).slots, [{ start: '09:00', end: '17:00' }]);
  assert.deepEqual(s.availabilityOn(row, '2026-12-15', ex).slots, [{ start: '10:00', end: '12:00' }]);
});

test('normalizer validates the schedule', () => {
  const base = { specialties: [], doctors: [], schedule: [{ doctor: 'Dr A', speciality: 'GP', week: { mon: [{ start: '17:00', end: '09:00' }] } }] };
  assert.throws(() => normalize('doctors', base), /ends before it starts/);
  const ok = normalize('doctors', { ...base, schedule: [{ doctor: 'Dr A', speciality: 'GP', week: { mon: [{ start: '09:00', end: '17:00' }] } }], exceptions: [{ scheduleId: 'missing', from: '2026-12-01' }] });
  assert.match(ok.schedule[0].id, /^s_[a-f0-9]{8}$/);
  assert.deepEqual(ok.schedule[0].week.sun, []);
  assert.equal(ok.exceptions.length, 0, 'entries for unknown rows are dropped');
  const withEx = normalize('doctors', { ...ok, exceptions: [{ scheduleId: ok.schedule[0].id, from: '2026-12-10', to: '2026-12-12', kind: 'off' }] });
  assert.equal(withEx.exceptions[0].to, '2026-12-12');
  assert.throws(() => normalize('doctors', { ...ok, exceptions: [{ scheduleId: ok.schedule[0].id, from: '2026-12-10', to: '2026-12-08' }] }), /ends before it starts/);
});

test('pages embed upcoming leave and show Sunday only when used', () => {
  const content = loadContent();
  const row = content.doctors.schedule[0];
  content.doctors.exceptions = [
    { id: 'x_old', scheduleId: row.id, from: '2026-01-01', to: '2026-01-02', kind: 'off', slots: [], note: 'Old' },
    { id: 'x_new', scheduleId: row.id, from: '2026-12-24', to: '2026-12-26', kind: 'off', slots: [], note: 'Christmas</script><b>' },
  ];
  const files = renderSite(content, { now: new Date('2026-12-02T10:00:00Z') });
  const home = files['index.html'];
  assert.ok(!home.includes('<th>Sunday</th>'));
  assert.ok(home.includes('x_new') && !home.includes('x_old'));
  assert.ok(!home.includes('Christmas</script>'), 'note cannot break out of the data block');
  content.doctors.schedule[0].week.sun = [{ start: '09:00', end: '12:00' }];
  assert.ok(renderSite(content, { now: new Date('2026-12-02T10:00:00Z') })['index.html'].includes('<th>Sunday</th>'));
});
