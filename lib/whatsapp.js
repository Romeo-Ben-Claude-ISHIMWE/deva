'use strict';
// WhatsApp Business Cloud API (Meta). Sends booking messages and reads delivery receipts and replies.
//
// Environment:
//   WHATSAPP_TOKEN            permanent access token of a system user
//   WHATSAPP_PHONE_NUMBER_ID  the clinic's WhatsApp number id (not the phone number itself)
//   WHATSAPP_APP_SECRET       app secret, used to check that webhook calls come from Meta
//   WHATSAPP_VERIFY_TOKEN     any long random text, also entered in Meta's webhook settings
//   WHATSAPP_TEMPLATE_LANG    language code of the templates (default "en")
//
// Or through 360dialog (needed to keep the number in the WhatsApp Business app, "coexistence"):
//   WHATSAPP_360DIALOG_KEY    the number's API key from the 360dialog hub (replaces TOKEN and PHONE_NUMBER_ID)
//   WHATSAPP_VERIFY_TOKEN     also used as ?key=… in the webhook address given to 360dialog
//
// Messages that start a conversation must use templates approved in WhatsApp Manager.
// TEMPLATES below lists their names, the text to submit, and the variables in order.
const crypto = require('crypto');

const GRAPH = 'https://graph.facebook.com/v21.0';
const D360 = 'https://waba-v2.360dialog.io';

const TEMPLATES = {
  booked: {
    name: 'deva_booking_received',
    buttons: ['Confirm', 'Cancel'],
    text: 'Hello {{1}}, thank you for booking at Deva Medical Center. {{2}} is available for you on {{3}} at {{4}}. Your reference is {{5}}. Please tap Confirm to keep this appointment or Cancel if you cannot come.',
  },
  confirmed: {
    name: 'deva_appointment_confirmed',
    buttons: [],
    text: 'Hello {{1}}, your appointment with {{2}} on {{3}} at {{4}} is confirmed (reference {{5}}). Deva Medical Center, KG 9 Ave 519, Nyarutarama, Kigali. Please arrive 15 minutes early.',
  },
  // To reception and the doctor (not the patient): {{1}} reference, {{2}} patient, {{3}} doctor, {{4}} day, {{5}} time, {{6}} patient phone.
  staff: {
    name: 'deva_staff_new_booking',
    buttons: [],
    text: 'New website booking {{1}}: {{2}} with {{3}} on {{4}} at {{5}}. Patient phone: {{6}}. Open the dashboard to confirm it.',
  },
  // After the visit (staff mark it Done): thanks, and a link to leave a Google review.
  thanks: {
    name: 'deva_visit_thank_you',
    buttons: [],
    text: 'Hello {{1}}, thank you for visiting Deva Medical Center and seeing {{2}} on {{3}} at {{4}} (reference {{5}}). We hope you are feeling better. If you have a minute, please share your experience in a Google review: https://g.page/r/CTIY1LnMuy5mEAE/review',
  },
  update: {
    name: 'deva_appointment_update',
    buttons: [],
    text: 'Hello {{1}}, we need to change your appointment with {{2}} on {{3}} at {{4}} (reference {{5}}). Please reply to this message or call us so we can find another time.',
  },
};

function config(env = process.env) {
  return {
    token: env.WHATSAPP_TOKEN || '',
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || '',
    appSecret: env.WHATSAPP_APP_SECRET || '',
    verifyToken: env.WHATSAPP_VERIFY_TOKEN || '',
    lang: env.WHATSAPP_TEMPLATE_LANG || 'en',
    d360Key: env.WHATSAPP_360DIALOG_KEY || '',
  };
}
const isConfigured = (c) => Boolean(c.d360Key || (c.token && /^\d+$/.test(c.phoneNumberId)));

// The five values every template uses, in order.
function templateValues(appt, formatDate) {
  return [appt.name.split(/\s+/)[0] || appt.name, appt.doctorName || 'our doctor', formatDate(appt.date), appt.timeLabel || appt.time || '', appt.reference || ''];
}
const fill = (text, values) => text.replace(/\{\{(\d)\}\}/g, (m, n) => values[Number(n) - 1] ?? '');
// Text of a message as the patient sees it, for the dashboard and the manual fallback.
const render = (kind, values) => fill(TEMPLATES[kind].text, values);

class WhatsAppError extends Error {}

async function post(c, payload, fetchImpl = fetch) {
  const res = await fetchImpl(c.d360Key ? `${D360}/messages` : `${GRAPH}/${c.phoneNumberId}/messages`, {
    method: 'POST',
    headers: c.d360Key ? { 'D360-API-KEY': c.d360Key, 'Content-Type': 'application/json' } : { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', ...payload }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = body.error || {};
    throw new WhatsAppError(`${e.message || `WhatsApp error ${res.status}`}${e.code ? ` (code ${e.code})` : ''}`);
  }
  return body.messages && body.messages[0] ? body.messages[0].id : null;
}

// Sends one of TEMPLATES. Quick-reply buttons carry "ACTION:appointmentId" so replies find their booking.
async function sendTemplate(c, { to, kind, values, appointmentId }, fetchImpl) {
  const t = TEMPLATES[kind];
  const components = [{ type: 'body', parameters: values.map((v) => ({ type: 'text', text: String(v).slice(0, 200) || '-' })) }];
  t.buttons.forEach((label, index) => components.push({ type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload: `${label.toUpperCase()}:${appointmentId}` }] }));
  return post(c, { to: to.replace(/^\+/, ''), type: 'template', template: { name: t.name, language: { code: c.lang }, components } }, fetchImpl);
}

// Free text works only within 24 hours of the patient's last message.
async function sendText(c, { to, text }, fetchImpl) {
  return post(c, { to: to.replace(/^\+/, ''), type: 'text', text: { body: String(text).slice(0, 4000) } }, fetchImpl);
}

function verifySignature(c, rawBody, header) {
  if (!c.appSecret) return false;
  const expected = `sha256=${crypto.createHmac('sha256', c.appSecret).update(rawBody).digest('hex')}`;
  const given = String(header || '');
  return given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

// 360dialog does not sign its webhook calls, so its webhook address carries ?key=<WHATSAPP_VERIFY_TOKEN>.
function verifyKey(c, given) {
  if (!c.d360Key || !c.verifyToken || c.verifyToken.length < 16) return false;
  const a = Buffer.from(String(given || '')); const b = Buffer.from(c.verifyToken);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Flattens a webhook body into { statuses: [...], replies: [...] }.
function parseWebhook(body) {
  const statuses = [];
  const replies = [];
  for (const entry of (body && body.entry) || []) {
    for (const change of entry.changes || []) {
      const v = change.value || {};
      for (const s of v.statuses || []) {
        statuses.push({ waId: s.id, status: s.status, at: new Date(Number(s.timestamp) * 1000 || Date.now()).toISOString(), error: s.errors && s.errors[0] ? (s.errors[0].title || s.errors[0].message || String(s.errors[0].code)) : '' });
      }
      for (const m of v.messages || []) {
        const at = new Date(Number(m.timestamp) * 1000 || Date.now()).toISOString();
        let payload = '';
        let text = '';
        if (m.type === 'button' && m.button) { payload = m.button.payload || ''; text = m.button.text || payload; }
        else if (m.type === 'interactive' && m.interactive) { const r = m.interactive.button_reply || m.interactive.list_reply || {}; payload = r.id || ''; text = r.title || payload; }
        else if (m.type === 'text' && m.text) text = m.text.body || '';
        else text = `[${m.type || 'message'}]`;
        const [action, appointmentId] = payload.includes(':') ? payload.split(':') : ['', ''];
        replies.push({ waId: m.id, from: `+${String(m.from || '').replace(/\D/g, '')}`, at, text: text.slice(0, 2000), action: action.toLowerCase(), appointmentId, contextId: m.context ? m.context.id : '' });
      }
    }
  }
  return { statuses, replies };
}

module.exports = { TEMPLATES, config, isConfigured, templateValues, render, sendTemplate, sendText, verifySignature, verifyKey, parseWebhook, WhatsAppError };
