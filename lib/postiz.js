'use strict';
// Sends newly published blog posts to Google Business Profile through Postiz (postiz.com).
//
// Environment:
//   POSTIZ_API_KEY                 API key from Postiz → Settings → Public API (required)
//   POSTIZ_GOOGLE_INTEGRATION_ID   id of the Google Business channel in Postiz (optional:
//                                  when empty, the first connected Google Business channel is used)
//   POSTIZ_API_URL                 only for a self-hosted Postiz (default https://api.postiz.com)
//
// A Google post holds a short text, one photo and a button, not a whole article, so each
// post becomes: title + excerpt, the featured image, and a "Learn more" button to the article.

const MAX_LENGTH = 1500; // Google Business Profile post limit
const DELAY_MINUTES = 15; // gives the website time to rebuild so the "Learn more" link works

function config(env = process.env) {
  return {
    apiKey: env.POSTIZ_API_KEY || '',
    integrationId: env.POSTIZ_GOOGLE_INTEGRATION_ID || '',
    apiUrl: (env.POSTIZ_API_URL || 'https://api.postiz.com').replace(/\/+$/, ''),
  };
}

const isConfigured = (cfg) => Boolean(cfg && cfg.apiKey);

function plain(html) {
  return String(html || '').replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim();
}

function shorten(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, '')}…`;
}

// The text of the Google post: the title, then the excerpt (or the start of the article).
function postText(post) {
  const summary = post.excerpt || post.metaDescription || shorten(plain(post.body), 600);
  return shorten([post.title, summary].filter(Boolean).join('\n\n'), MAX_LENGTH);
}

// When Google should show it: 15 minutes from now, or 08:00 Kigali time on a future publish date.
function publishTime(post, now = new Date()) {
  const soon = new Date(now.getTime() + DELAY_MINUTES * 60 * 1000);
  const onDate = /^\d{4}-\d{2}-\d{2}$/.test(post.date || '') ? new Date(`${post.date}T06:00:00Z`) : null;
  return (onDate && onDate > soon ? onDate : soon).toISOString();
}

async function call(cfg, method, path, body, fetchImpl) {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const res = await fetchImpl(`${cfg.apiUrl}/public/v1${path}`, {
    method,
    headers: { Authorization: cfg.apiKey, ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new Error('Postiz refused the API key. Check POSTIZ_API_KEY in DigitalOcean.');
    throw new Error(`Postiz error ${res.status}: ${text.slice(0, 200)}`);
  }
  try { return text ? JSON.parse(text) : {}; } catch { return {}; }
}

async function findIntegration(cfg, fetchImpl) {
  if (cfg.integrationId) return cfg.integrationId;
  const list = await call(cfg, 'GET', '/integrations', null, fetchImpl);
  const channels = Array.isArray(list) ? list : (list.integrations || []);
  const gmb = channels.find((c) => (c.identifier || c.providerIdentifier) === 'gmb' && !c.disabled);
  if (!gmb) throw new Error('No Google Business Profile channel is connected in Postiz. Add it in Postiz first.');
  return gmb.id;
}

async function uploadImage(cfg, image, fetchImpl) {
  const form = new FormData();
  form.append('file', new Blob([image.data], { type: image.type }), image.name);
  const res = await call(cfg, 'POST', '/upload', form, fetchImpl);
  if (!res.path) throw new Error('Postiz did not return the uploaded image.');
  return res.path;
}

// post: a blog post; url: the article's full address; image: { data: Buffer, type, name } or null.
async function sendPost(cfg, { post, url, image }, { fetchImpl = fetch, now = new Date() } = {}) {
  const integrationId = await findIntegration(cfg, fetchImpl);
  const media = image ? [{ id: `img${Date.now().toString(36)}`, path: await uploadImage(cfg, image, fetchImpl) }] : [];
  const date = publishTime(post, now);
  const result = await call(cfg, 'POST', '/posts', {
    type: 'schedule',
    date,
    shortLink: false,
    tags: [],
    posts: [{
      integration: { id: integrationId },
      value: [{ content: postText(post), image: media }],
      settings: { __type: 'gmb', topicType: 'STANDARD', callToActionType: 'LEARN_MORE', callToActionUrl: url },
    }],
  }, fetchImpl);
  const first = Array.isArray(result) ? result[0] : result;
  return { postizId: (first && (first.postId || first.id)) || null, date };
}

module.exports = { config, isConfigured, sendPost, postText, publishTime, MAX_LENGTH };
