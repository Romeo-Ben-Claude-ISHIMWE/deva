'use strict';
// Google Business Profile API: posts newly published blog posts to the clinic's profile.
//
// Environment (from a Google Cloud project; see README-GOOGLE-BUSINESS.md):
//   GOOGLE_CLIENT_ID       OAuth client id (type "Web application")
//   GOOGLE_CLIENT_SECRET   OAuth client secret
//   GOOGLE_REDIRECT_URI    optional, default https://devamc.com/api/google/callback
//
// The clinic's Google account is connected once from the dashboard (Settings). The refresh
// token is stored encrypted (with SESSION_SECRET) in the private data repository.
const crypto = require('crypto');

// One sign-in covers Business Profile posts, the bookings calendar and booking emails.
const SCOPES = {
  business: 'https://www.googleapis.com/auth/business.manage',
  calendar: 'https://www.googleapis.com/auth/calendar',
  gmail: 'https://www.googleapis.com/auth/gmail.send',
};
const SCOPE = ['openid', 'email', ...Object.values(SCOPES)].join(' ');
// Which features a granted scope list allows: { business, calendar, gmail }.
const granted = (scopeText) => Object.fromEntries(Object.entries(SCOPES).map(([k, v]) => [k, String(scopeText || '').split(/\s+/).includes(v)]));
// The signed-in address, from the id_token Google returns with the tokens (it came straight from Google over TLS).
function tokenEmail(idToken) {
  try { return JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8')).email || ''; } catch { return ''; }
}
const URLS = {
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  accounts: 'https://mybusinessaccountmanagement.googleapis.com/v1/accounts',
  info: 'https://mybusinessbusinessinformation.googleapis.com/v1',
  posts: 'https://mybusiness.googleapis.com/v4',
};
const MAX_LENGTH = 1500; // Google's limit for a post's text

function config(env = process.env) {
  return {
    clientId: env.GOOGLE_CLIENT_ID || '',
    clientSecret: env.GOOGLE_CLIENT_SECRET || '',
    redirectUri: env.GOOGLE_REDIRECT_URI || 'https://devamc.com/api/google/callback',
  };
}
const isAppConfigured = (cfg) => Boolean(cfg.clientId && cfg.clientSecret);

// ---------------------------------------------------------------- token storage
function key(secret) { return crypto.createHash('sha256').update(`google-business:${secret}`).digest(); }
function encrypt(secret, text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(secret), iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
}
function decrypt(secret, box) {
  const [iv, tag, data] = String(box || '').split('.').map((p) => Buffer.from(p, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', key(secret), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}

// ---------------------------------------------------------------- OAuth
function authUrl(cfg, state) {
  const q = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state });
  return `${URLS.auth}?${q}`;
}

class GoogleError extends Error {
  constructor(message, { status = 0, setup = false } = {}) { super(message); this.status = status; this.setup = setup; }
}

async function tokenRequest(cfg, params, fetchImpl) {
  const res = await fetchImpl(URLS.token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...params }).toString() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (data.error === 'invalid_grant') throw new GoogleError('Google no longer accepts the connection. Click “Connect Google Business Profile” in Settings again.', { status: res.status, setup: true });
    throw new GoogleError(`Google sign-in failed: ${data.error_description || data.error || res.status}`, { status: res.status, setup: true });
  }
  return data;
}
const exchangeCode = (cfg, code, fetchImpl = fetch) => tokenRequest(cfg, { code, grant_type: 'authorization_code', redirect_uri: cfg.redirectUri }, fetchImpl);
async function accessToken(cfg, refreshToken, fetchImpl = fetch) {
  return (await tokenRequest(cfg, { refresh_token: refreshToken, grant_type: 'refresh_token' }, fetchImpl)).access_token;
}

// ---------------------------------------------------------------- API calls
async function api(token, method, url, body, fetchImpl) {
  const res = await fetchImpl(url, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data.error && data.error.message) || `HTTP ${res.status}`;
    // 403/429 here usually means Google has not approved API access yet, or an API is not enabled.
    const setup = res.status === 403 || res.status === 429 || res.status === 401;
    const hint = res.status === 429 || /quota/i.test(msg) ? ' (Google has probably not approved the Business Profile API access request yet.)'
      : res.status === 403 ? ' (Check that the Business Profile APIs are enabled and access is approved.)' : '';
    throw new GoogleError(`Google: ${msg}${hint}`, { status: res.status, setup });
  }
  return data;
}

// All locations the connected account manages: [{ account, location, title, address }].
async function listLocations(token, fetchImpl = fetch) {
  const out = [];
  const accounts = (await api(token, 'GET', URLS.accounts, null, fetchImpl)).accounts || [];
  for (const a of accounts) {
    let pageToken = '';
    do {
      const q = new URLSearchParams({ readMask: 'name,title,storefrontAddress', pageSize: '100', ...(pageToken ? { pageToken } : {}) });
      const page = await api(token, 'GET', `${URLS.info}/${a.name}/locations?${q}`, null, fetchImpl);
      for (const l of page.locations || []) {
        const addr = l.storefrontAddress || {};
        out.push({ account: a.name, location: l.name, title: l.title || l.name, address: [...(addr.addressLines || []), addr.locality].filter(Boolean).join(', ') });
      }
      pageToken = page.nextPageToken || '';
    } while (pageToken);
  }
  return out;
}

// ---------------------------------------------------------------- the post itself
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
// Title, then the excerpt (or the start of the article).
function postText(post) {
  const summary = post.excerpt || post.metaDescription || shorten(plain(post.body), 600);
  return shorten([post.title, summary].filter(Boolean).join('\n\n'), MAX_LENGTH);
}

// target: { account: 'accounts/1', location: 'locations/2' }; returns Google's post name.
async function createPost(token, target, { post, url, imageUrl }, fetchImpl = fetch) {
  const accountId = String(target.account).replace(/^accounts\//, '');
  const locationId = String(target.location).replace(/^.*locations\//, '');
  const body = {
    languageCode: 'en',
    summary: postText(post),
    topicType: 'STANDARD',
    callToAction: { actionType: 'LEARN_MORE', url },
    ...(imageUrl ? { media: [{ mediaFormat: 'PHOTO', sourceUrl: imageUrl }] } : {}),
  };
  const res = await api(token, 'POST', `${URLS.posts}/accounts/${accountId}/locations/${locationId}/localPosts`, body, fetchImpl);
  return { name: res.name || '', searchUrl: res.searchUrl || '' };
}

module.exports = { config, isAppConfigured, encrypt, decrypt, authUrl, exchangeCode, accessToken, listLocations, createPost, postText, GoogleError, URLS, MAX_LENGTH, SCOPES, granted, tokenEmail, api };
