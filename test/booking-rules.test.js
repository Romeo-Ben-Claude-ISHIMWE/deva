'use strict';
// Per-doctor online booking rules: closed to online booking, and a last time online appointments must end by.
const test = require('node:test');
const assert = require('node:assert');
const booking = require('../lib/booking');
const content = require('../lib/content');

const week = (start, end) => ({ mon: [{ start, end }], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] });
const MON = '2027-01-04';

test('bookUntil stops online slots so the last one ends by that time', () => {
  const row = { id: 's_dent01', week: week('08:30', '17:30'), bookUntil: '16:00' };
  const s = booking.slotStarts(row, MON, [], 30);
  assert.strictEqual(s[0], '08:30');
  assert.strictEqual(s[s.length - 1], '15:30');
  assert.ok(!s.includes('16:00'));
  assert.strictEqual(booking.slotStarts({ ...row, bookUntil: '' }, MON, [], 30).pop(), '17:00');
});

test('a row closed to online booking has no slots', () => {
  assert.deepStrictEqual(booking.slotStarts({ id: 's_ped001', week: week('10:30', '14:30'), online: false }, MON, [], 30), []);
});

test('content keeps online and bookUntil, and drops a bad time', () => {
  const out = content.normalize('doctors', { specialties: [], doctors: [{ id: 1, name: 'Dr A' }], schedule: [
    { id: 's_aaaa01', doctor: 'Dr A', doctorId: 1, week: week('08:00', '17:00'), online: false, bookUntil: '16:00' },
    { id: 's_aaaa02', doctor: 'Dr B', week: week('08:00', '17:00'), bookUntil: '4pm' }], exceptions: [] });
  assert.strictEqual(out.schedule[0].online, false);
  assert.strictEqual(out.schedule[0].bookUntil, '16:00');
  assert.strictEqual(out.schedule[1].online, true);
  assert.strictEqual(out.schedule[1].bookUntil, '');
});
