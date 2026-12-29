'use strict';
// Booking rules: phone numbers, time slots and booking references.
const crypto = require('crypto');
const sched = require('../cms/schedule');

const DEFAULTS = { enabled: true, slotMinutes: 30, daysAhead: 30, perSlot: 1, leadMinutes: 60, countryCode: '250' };
// Statuses that no longer hold a time slot.
const RELEASED = new Set(['cancelled', 'no-show']);

function settingsOf(siteSettings) {
  const b = (siteSettings && siteSettings.booking) || {};
  const int = (v, d, min, max) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Math.trunc(Number(v)))) : d);
  return {
    enabled: b.enabled !== false,
    slotMinutes: [10, 15, 20, 30, 45, 60, 90, 120].includes(Number(b.slotMinutes)) ? Number(b.slotMinutes) : DEFAULTS.slotMinutes,
    daysAhead: int(b.daysAhead, DEFAULTS.daysAhead, 1, 120),
    perSlot: int(b.perSlot, DEFAULTS.perSlot, 1, 20),
    leadMinutes: int(b.leadMinutes, DEFAULTS.leadMinutes, 0, 2880),
    countryCode: /^\d{1,3}$/.test(String(b.countryCode || '')) ? String(b.countryCode) : DEFAULTS.countryCode,
  };
}

// "0788 123 456" → "+250788123456". Returns null when it cannot be a mobile number.
function normalizePhone(input, countryCode = DEFAULTS.countryCode) {
  const raw = String(input || '').trim();
  let digits = raw.replace(/[^\d]/g, '');
  if (!digits) return null;
  if (raw.startsWith('+')) { /* already international */ } else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith(countryCode) && digits.length >= 11) { /* 250788… */ } else if (digits.startsWith('0')) digits = countryCode + digits.slice(1);
  else if (digits.length === 9) digits = countryCode + digits;
  if (digits.length < 10 || digits.length > 15) return null;
  if (digits.startsWith('250') && !/^2507[2389]\d{7}$/.test(digits)) return null; // Rwandan mobiles: 072/073/078/079
  return `+${digits}`;
}

const toMinutes = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const toHHMM = (mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

function nowInClinic(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: sched.CLINIC_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

// Start times a schedule row offers on one date, before taking bookings into account.
// A row can be closed to online booking (online: false), and can stop online appointments earlier than the
// doctor's hours (bookUntil "16:00": the last appointment must end by then). The shown hours do not change.
function slotStarts(row, iso, exceptions, slotMinutes) {
  const starts = [];
  if (row.online === false) return starts;
  const until = row.bookUntil ? toMinutes(row.bookUntil) : Infinity;
  for (const shift of sched.availabilityOn(row, iso, exceptions).slots) {
    const end = Math.min(toMinutes(shift.end), until);
    for (let t = toMinutes(shift.start); t + slotMinutes <= end; t += slotMinutes) starts.push(toHHMM(t));
  }
  return [...new Set(starts)].sort();
}

// Free slots for one row and date. `taken` maps "HH:MM" → number of bookings already holding it.
function freeSlots({ row, iso, exceptions, settings, taken = {}, now = new Date() }) {
  const clinicNow = nowInClinic(now);
  if (iso < clinicNow.date) return [];
  return slotStarts(row, iso, exceptions, settings.slotMinutes).filter((t) => {
    if (iso === clinicNow.date && toMinutes(t) < clinicNow.minutes + settings.leadMinutes) return false;
    return (taken[t] || 0) < settings.perSlot;
  });
}

function takenMap(appointments, scheduleId, iso) {
  const map = {};
  for (const a of appointments) {
    if (a.scheduleId === scheduleId && a.date === iso && a.time && !RELEASED.has(a.status)) map[a.time] = (map[a.time] || 0) + 1;
  }
  return map;
}

// Short, readable reference without look-alike characters, e.g. "DV-7K3P".
function reference() {
  const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  let out = '';
  for (const byte of crypto.randomBytes(5)) out += alphabet[byte % alphabet.length];
  return `DV-${out}`;
}

// Sales pitches sent through the booking forms (SEO, web design, marketing, loans, crypto…).
// Patients rarely write links or these phrases, so a match is saved as spam: no messages are sent,
// it stays out of "Needs action", and staff can still find it under "All recent".
const SPAM_PHRASES = [
  /\bseo\b/i, /search engine optimi[sz]ation/i, /backlinks?/i, /guest post/i, /first page of google/i, /google (first page|ranking)/i,
  /rank(ing)? (your|higher|on google)/i, /(website|web site) (traffic|redesign|development)/i, /web ?design (services|agency|company)/i,
  /digital marketing (services|agency|company)/i, /social media marketing/i, /lead generation/i, /increase (your )?(sales|traffic|leads)/i,
  /crypto(currency)?|bitcoin|forex|investment opportunity/i, /business loan|quick loan/i, /\bcasino\b/i, /unsubscribe/i,
];
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|biz|info|xyz|online|site|top)\b)/i;
function spamReason({ name = '', message = '' } = {}) {
  const text = `${name} ${message}`.replace(/[^\s@]+@[^\s@]+/g, " "); // an email address is not a link
  if (LINK.test(text)) return 'contains a web link';
  const hit = SPAM_PHRASES.find((re) => re.test(text));
  return hit ? 'reads like a sales pitch' : '';
}

module.exports = { spamReason, DEFAULTS, RELEASED, settingsOf, normalizePhone, nowInClinic, slotStarts, freeSlots, takenMap, reference, toMinutes, toHHMM };
