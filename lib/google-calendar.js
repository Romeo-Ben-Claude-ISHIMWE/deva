'use strict';
// Google Calendar for bookings: one event per booking in the clinic's calendar (the doctor is
// invited as a guest), and the doctors' busy times, so the website does not offer those hours.
const { GoogleError } = require('./google-business');
const sched = require('../cms/schedule');

const BASE = 'https://www.googleapis.com/calendar/v3';
const CLINIC_ADDRESS = 'Deva Medical Center, KG 9 Ave 519, Nyarutarama, Kigali';

async function request(token, method, url, body, fetchImpl = fetch) {
  const res = await fetchImpl(url, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data.error && data.error.message) || `HTTP ${res.status}`;
    const setup = res.status === 401 || res.status === 403;
    const hint = res.status === 403 && /not been used|disabled/i.test(msg) ? ' (Enable the Google Calendar API in the Google Cloud project.)'
      : res.status === 403 && /insufficient/i.test(msg) ? ' (Click Reconnect in Settings → Google to allow Calendar.)' : '';
    throw new GoogleError(`Google Calendar: ${msg}${hint}`, { status: res.status, setup });
  }
  return data;
}

// "+02:00" for Kigali, worked out for the given day so it stays right wherever the server runs.
function clinicOffset(iso) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: sched.CLINIC_TIME_ZONE, timeZoneName: 'longOffset' })
    .formatToParts(new Date(`${iso}T12:00:00Z`)).find((p) => p.type === 'timeZoneName').value; // "GMT+02:00" or "GMT"
  const m = name.match(/([+-])(\d{2}):?(\d{2})?/);
  return m ? `${m[1]}${m[2]}:${m[3] || '00'}` : '+00:00';
}
const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const hhmm = (mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
// Absolute start and end (ms) of a slot that starts at "HH:MM" on a clinic date.
function slotRange(iso, time, minutes) {
  const start = Date.parse(`${iso}T${time}:00${clinicOffset(iso)}`);
  return [start, start + minutes * 60000];
}

async function listCalendars(token, fetchImpl) {
  const data = await request(token, 'GET', `${BASE}/users/me/calendarList?minAccessRole=writer&maxResults=100`, null, fetchImpl);
  return (data.items || []).map((c) => ({ id: c.id, name: c.summaryOverride || c.summary || c.id, primary: Boolean(c.primary) }));
}

// The event for one booking. `doctorEmail` is invited so it appears on the doctor's own calendar.
// `doctorsOwn`: the event goes into the doctor's own calendar, titled like reception's ("Name phone").
function bookingEvent(appt, { minutes, doctorEmail, siteUrl, doctorsOwn = false }) {
  const offset = clinicOffset(appt.date);
  const end = hhmm(toMin(appt.time) + minutes);
  const lines = [
    `Patient: ${appt.name}`,
    `Phone (WhatsApp): ${appt.phone}`,
    appt.email ? `Email: ${appt.email}` : null,
    `Doctor: ${appt.doctorName}${appt.speciality ? ` (${appt.speciality})` : ''}`,
    `Reference: ${appt.reference}`,
    appt.message ? `\nReason: ${appt.message}` : null,
    `\nBooked on the website. Manage it in the dashboard: ${siteUrl}/admin/#/appointments`,
  ].filter((l) => l !== null);
  return {
    summary: doctorsOwn ? `${appt.name} ${appt.phone} · online (${appt.reference})` : `${appt.name} with ${appt.doctorName} (${appt.reference})`,
    description: lines.join('\n'),
    location: CLINIC_ADDRESS,
    start: { dateTime: `${appt.date}T${appt.time}:00${offset}`, timeZone: sched.CLINIC_TIME_ZONE },
    end: { dateTime: `${appt.date}T${end}:00${offset}`, timeZone: sched.CLINIC_TIME_ZONE },
    attendees: doctorEmail ? [{ email: doctorEmail, displayName: appt.doctorName }] : [],
    guestsCanModify: false,
    extendedProperties: { private: { deva: '1', devaAppointmentId: appt.id, devaReference: appt.reference || '' } },
  };
}

const enc = encodeURIComponent;
async function insertEvent(token, calendarId, event, fetchImpl) {
  const e = await request(token, 'POST', `${BASE}/calendars/${enc(calendarId)}/events?sendUpdates=all`, event, fetchImpl);
  return { id: e.id, link: e.htmlLink || '' };
}
async function patchEvent(token, calendarId, eventId, event, fetchImpl) {
  const e = await request(token, 'PATCH', `${BASE}/calendars/${enc(calendarId)}/events/${enc(eventId)}?sendUpdates=all`, event, fetchImpl);
  return { id: e.id, link: e.htmlLink || '' };
}
async function deleteEvent(token, calendarId, eventId, fetchImpl) {
  try {
    await request(token, 'DELETE', `${BASE}/calendars/${enc(calendarId)}/events/${enc(eventId)}?sendUpdates=all`, null, fetchImpl);
  } catch (err) {
    if (err.status === 404 || err.status === 410) return; // already gone
    throw err;
  }
}

// The doctor's reply to each booking invitation: { appointmentId: 'accepted' | 'declined' | 'tentative' | 'needsAction' }.
async function doctorReplies(token, calendarId, timeMin, timeMax, fetchImpl) {
  const out = {};
  let pageToken = '';
  do {
    const q = new URLSearchParams({ privateExtendedProperty: 'deva=1', timeMin, timeMax, singleEvents: 'true', maxResults: '250', ...(pageToken ? { pageToken } : {}) });
    const data = await request(token, 'GET', `${BASE}/calendars/${enc(calendarId)}/events?${q}`, null, fetchImpl);
    for (const e of data.items || []) {
      const id = e.extendedProperties && e.extendedProperties.private && e.extendedProperties.private.devaAppointmentId;
      const guest = (e.attendees || []).find((a) => !a.organizer && !a.self);
      if (id && guest) out[id] = guest.responseStatus || 'needsAction';
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return out;
}

// Busy times of several calendars (the doctors' own, by email). Returns
// { email: { busy: [[startMs, endMs], ...] } | { error: 'notFound' } }.
async function freeBusy(token, ids, timeMin, timeMax, fetchImpl) {
  if (!ids.length) return {};
  const data = await request(token, 'POST', `${BASE}/freeBusy`, { timeMin, timeMax, timeZone: sched.CLINIC_TIME_ZONE, items: ids.map((id) => ({ id })) }, fetchImpl);
  const out = {};
  for (const id of ids) {
    const c = (data.calendars || {})[id] || {};
    if (c.errors && c.errors.length) out[id] = { error: c.errors[0].reason || 'error' };
    else out[id] = { busy: (c.busy || []).map((b) => [Date.parse(b.start), Date.parse(b.end)]) };
  }
  return out;
}

const overlaps = (range, busy) => busy.some(([s, e]) => s < range[1] && e > range[0]);

module.exports = { listCalendars, bookingEvent, insertEvent, patchEvent, deleteEvent, doctorReplies, freeBusy, slotRange, overlaps, clinicOffset, CLINIC_ADDRESS };
