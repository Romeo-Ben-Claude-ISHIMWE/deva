'use strict';
// Version codes for scripts and styles, so browsers and the CDN fetch the new file after every change.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const cache = new Map();

function version(urlPath) {
  const file = path.join(root, urlPath.replace(/^\/+/, ''));
  let stamp;
  try { stamp = fs.statSync(file).mtimeMs; } catch { return urlPath; }
  const hit = cache.get(file);
  if (hit && hit.stamp === stamp) return hit.url;
  const hash = crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 10);
  const url = `${urlPath}?v=${hash}`;
  cache.set(file, { stamp, url });
  return url;
}

// Adds or refreshes ?v= on every listed path found in src/href attributes.
function stamp(html, paths) {
  let out = html;
  for (const p of paths) {
    const re = new RegExp(`(["'])${p.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?:\\?v=[\\w-]*)?\\1`, 'g');
    out = out.replace(re, (m, q) => `${q}${version(p)}${q}`);
  }
  return out;
}

const SITE_ASSETS = ['/assets/frontend/js/deva-site.js', '/assets/frontend/js/deva-booking.js'];
const ADMIN_ASSETS = ['/admin/app.js', '/admin/admin.css'];

module.exports = { version, stamp, SITE_ASSETS, ADMIN_ASSETS };
