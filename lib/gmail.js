'use strict';
// Booking emails, sent from the clinic's own Gmail account through the Gmail API.
const crypto = require('crypto');
const { GoogleError } = require('./google-business');
const { CLINIC_ADDRESS } = require('./google-calendar');

const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const CLINIC_NAME = 'Deva Medical Center';
const CLINIC_PHONE = '0788 333 111';

// A header value in UTF-8 that any mail program reads (names and subjects may have accents).
const word = (text) => (/^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`);
const addr = (name, email) => (name ? `${word(name.replace(/["\r\n]/g, ''))} <${email}>` : email);
const oneLine = (v) => String(v || '').replace(/[\r\n]+/g, ' ').trim();
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// An RFC 5322 message with a plain-text and an HTML part.
function buildMessage({ from, fromName, to, toName, subject, text, html, replyTo }) {
  const boundary = `deva-${crypto.randomBytes(8).toString('hex')}`;
  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
  return [
    from ? `From: ${addr(fromName, oneLine(from))}` : null,
    `To: ${addr(toName, oneLine(to))}`,
    replyTo ? `Reply-To: ${oneLine(replyTo)}` : null,
    `Subject: ${word(oneLine(subject))}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(text),
    `--${boundary}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(html),
    `--${boundary}--`, '',
  ].filter((l) => l !== null).join('\r\n');
}

async function send(token, message, fetchImpl = fetch) {
  const res = await fetchImpl(SEND_URL, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ raw: Buffer.from(message, 'utf8').toString('base64url') }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data.error && data.error.message) || `HTTP ${res.status}`;
    const hint = res.status === 403 && /not been used|disabled/i.test(msg) ? ' (Enable the Gmail API in the Google Cloud project.)'
      : res.status === 403 && /insufficient/i.test(msg) ? ' (Click Reconnect in Settings → Google to allow sending email.)' : '';
    throw new GoogleError(`Gmail: ${msg}${hint}`, { status: res.status, setup: res.status === 401 || res.status === 403 });
  }
  return data.id || '';
}

// --- the messages ---------------------------------------------------------------
// Each returns { to, toName, subject, text, html }. `when` = "Thursday 10 December at 2:00 pm".
function layout(title, paragraphs, rows) {
  const table = rows.length ? `<table style="border-collapse:collapse;margin:16px 0;font-size:15px">${rows.map(([k, v]) => `<tr><td style="padding:6px 16px 6px 0;color:#4a5872;vertical-align:top">${escapeHtml(k)}</td><td style="padding:6px 0;font-weight:700;color:#0b2a63">${escapeHtml(v)}</td></tr>`).join('')}</table>` : '';
  const html = `<!doctype html><html><body style="margin:0;background:#f3f7fc;font-family:Arial,Helvetica,sans-serif;color:#14213d">
<div style="max-width:560px;margin:0 auto;padding:24px">
<div style="background:#0b3d91;color:#fff;padding:18px 24px;border-radius:12px 12px 0 0;font-size:20px;font-weight:700">${CLINIC_NAME}</div>
<div style="background:#fff;padding:24px;border-radius:0 0 12px 12px">
<h1 style="margin:0 0 12px;font-size:22px;color:#0b2a63">${escapeHtml(title)}</h1>
${paragraphs.slice(0, 1).map((p) => `<p style="margin:0 0 12px;line-height:1.5">${escapeHtml(p)}</p>`).join('')}
${table}
${paragraphs.slice(1).map((p) => `<p style="margin:0 0 12px;line-height:1.5">${escapeHtml(p)}</p>`).join('')}
<p style="margin:20px 0 0;font-size:13px;color:#4a5872">${escapeHtml(CLINIC_ADDRESS)} · ${CLINIC_PHONE} · devamc.com</p>
</div></div></body></html>`;
  const text = [title, '', paragraphs[0] || '', '', ...rows.map(([k, v]) => `${k}: ${v}`), '', ...paragraphs.slice(1), '', `${CLINIC_ADDRESS} · ${CLINIC_PHONE} · devamc.com`].join('\n');
  return { html, text };
}

// Google Business Profile → Get more reviews.
const REVIEW_URL = process.env.GOOGLE_REVIEW_URL || 'https://g.page/r/CTIY1LnMuy5mEAE/review';
const MAPS_URL = 'https://maps.google.com/?cid=7363028928762746930';

function patientEmail(kind, appt, when) {
  const first = appt.name.split(/\s+/)[0] || appt.name;
  const rows = [['Doctor', appt.doctorName || 'Our doctor'], ['When', when], ['Reference', appt.reference || '']];
  const msgs = {
    booked: ['Your booking was received', `Hello ${first}, thank you for booking at ${CLINIC_NAME}. Here are your appointment details.`,
      'We will also message you on WhatsApp. Please arrive 15 minutes early. If you cannot come, reply to this email or call us.'],
    confirmed: ['Your appointment is confirmed', `Hello ${first}, your appointment at ${CLINIC_NAME} is confirmed.`,
      'Please arrive 15 minutes early. If you cannot come, reply to this email or call us.'],
    moved: ['Your appointment has a new time', `Hello ${first}, your appointment at ${CLINIC_NAME} has been moved. Here is the new time.`,
      'If this time does not suit you, reply to this email or call us.'],
    reminder: ['Reminder: your appointment is tomorrow', `Hello ${first}, this is a reminder of your appointment at ${CLINIC_NAME} tomorrow.`,
      `Please arrive 15 minutes early. We are at 6 KG 519 St, off KG 9 Ave, Nyarutarama, Kigali. Directions: ${MAPS_URL}. If you cannot come, please reply to this email or call 0788 333 111, so we can give the time to another patient.`],
    thanks: ['Thank you for visiting us', `Hello ${first}, thank you for choosing ${CLINIC_NAME}. We hope you are feeling well.`,
      `Anything we could do better? Just reply to this email. If you were happy with your visit, a short Google review helps other families in Kigali find good care: ${REVIEW_URL}`],
  };
  const [title, intro, outro] = msgs[kind];
  return { to: appt.email, toName: appt.name, subject: `${title}: ${appt.doctorName || CLINIC_NAME}, ${when}`, ...layout(title, [intro, outro], rows) };
}

function staffEmail(kind, appt, when, to) {
  const rows = [['Patient', appt.name], ['Phone (WhatsApp)', appt.phone], ['Email', appt.email || '—'], ['Doctor', appt.doctorName || '—'], ['When', when], ['Reference', appt.reference || '']];
  if (appt.message) rows.push(['Reason', appt.message]);
  const title = kind === 'cancelled' ? 'A patient cancelled' : 'New booking from the website';
  const intro = kind === 'cancelled' ? `${appt.name} cancelled this appointment on WhatsApp. The time is free again on the website.` : `${appt.name} booked ${appt.doctorName || 'a doctor'} on devamc.com.`;
  return { to, toName: 'Deva reception', subject: `${title}: ${appt.name}, ${when} (${appt.reference})`, ...layout(title, [intro, 'Open the dashboard to confirm or change it: https://devamc.com/admin/#/appointments'], rows) };
}

// The evening email to reception: tomorrow's bookings that nobody has confirmed yet.
// items: [{ timeLabel, name, phone, doctorName, status, reference }], dateLabel: "Wednesday 30 December".
const DIGEST_STATUS = { new: 'New', contacted: 'Contacted', reschedule: 'Wants new time' };
function digestEmail(items, dateLabel, to, { otherNew = 0 } = {}) {
  const n = items.length;
  const title = `${n} booking${n === 1 ? '' : 's'} for tomorrow still to confirm`;
  const intro = `These patients booked for ${dateLabel} and their appointment is not confirmed yet. Please contact them tonight or first thing tomorrow, then mark each one Confirmed (or Cancelled) in the dashboard.`;
  const rows = items.map((a) => [a.timeLabel || 'No time', `${a.name} · ${a.phone || 'no phone'} · ${a.doctorName || 'Any doctor'} · ${DIGEST_STATUS[a.status] || a.status}${a.reference ? ` · ${a.reference}` : ''}`]);
  const more = otherNew > 0 ? `${otherNew} other booking${otherNew === 1 ? ' is' : 's are'} also still marked New in the dashboard.` : '';
  const paras = [intro, ...(more ? [more] : []), 'Open the dashboard: https://devamc.com/admin/#/appointments?view=action'];
  return { to, toName: 'Deva reception', subject: `To confirm: ${n} booking${n === 1 ? '' : 's'} for ${dateLabel}`, ...layout(title, paras, rows) };
}

module.exports = { buildMessage, send, patientEmail, staffEmail, digestEmail, CLINIC_NAME, REVIEW_URL };
