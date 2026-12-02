'use strict';
// Doctor schedule: weekly working hours plus dated exceptions (leave, holidays, special hours).
//
// doctors.json →
//   schedule:   [{ id, speciality, doctor, doctorId, week: { mon: [{start:"08:30", end:"17:30"}], …, sun: [] } }]
//   exceptions: [{ id, scheduleId, from:"2026-12-24", to:"2026-12-26", kind:"off"|"hours", slots:[…], note }]
// Older content stored each day as text ("8:30 AM - 5:30 PM"); toWeek() converts it.

const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY_NAMES = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const CLINIC_TIME_ZONE = 'Africa/Kigali';

// "9:00 AM", "9:00AM", "14:30", "9 am" → "09:00"; null if unreadable.
function parseTime(text) {
  const m = String(text || '').trim().match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  const ampm = (m[3] || '').toLowerCase();
  if (min > 59 || h > 23 || (ampm && (h < 1 || h > 12))) return null;
  if (ampm === 'pm' && h !== 12) h += 12;
  if (ampm === 'am' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

// "8:30 AM - 5:30 PM, 6:00PM - 8:00PM" → [{start:"08:30",end:"17:30"}, …]; "-" or "" → [].
function parseDayText(text) {
  const v = String(text || '').trim();
  if (!v || /^-+$/.test(v) || /^(off|closed|none)$/i.test(v)) return [];
  const slots = [];
  for (const part of v.split(/[,;/]|\band\b/i)) {
    const m = part.trim().match(/^(.+?)\s*(?:-|–|—|to)\s*(.+)$/i);
    if (!m) continue;
    const start = parseTime(m[1]);
    const end = parseTime(m[2]);
    if (start && end) slots.push({ start, end });
  }
  return slots;
}

function isTime(v) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(v || ''); }

function cleanSlots(slots) {
  return (Array.isArray(slots) ? slots : [])
    .map((s) => ({ start: String(s?.start || ''), end: String(s?.end || '') }))
    .filter((s) => isTime(s.start) && isTime(s.end) && s.start !== s.end)
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, 4);
}

// Accepts the new { week } shape or the old { days: { mon: "text" } } shape.
function toWeek(row) {
  const week = {};
  for (const key of DAY_KEYS) {
    if (row && row.week && Array.isArray(row.week[key])) week[key] = cleanSlots(row.week[key]);
    else week[key] = cleanSlots(parseDayText(row && row.days ? row.days[key] : ''));
  }
  return week;
}

function formatTime(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}
const formatSlot = (s) => `${formatTime(s.start)} - ${formatTime(s.end)}`;
const formatSlots = (slots) => (slots && slots.length ? slots.map(formatSlot).join(', ') : '-');

// ISO date helpers that ignore the server's own time zone.
function dayKeyOf(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return DAY_KEYS[(new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7];
}
function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function todayInClinic(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: CLINIC_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// What a schedule row looks like on one date: { slots, exception }.
function availabilityOn(row, iso, exceptions) {
  const ex = (exceptions || []).filter((e) => e.scheduleId === row.id && e.from <= iso && iso <= e.to)
    .sort((a, b) => (a.kind === 'off' ? -1 : 1) - (b.kind === 'off' ? -1 : 1))[0];
  if (ex) return { slots: ex.kind === 'off' ? [] : cleanSlots(ex.slots), exception: ex };
  return { slots: toWeek(row)[dayKeyOf(iso)], exception: null };
}

module.exports = { DAY_KEYS, DAY_NAMES, CLINIC_TIME_ZONE, parseTime, parseDayText, cleanSlots, toWeek, isTime, formatTime, formatSlot, formatSlots, dayKeyOf, addDays, todayInClinic, availabilityOn };
