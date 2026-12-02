'use strict';
// Passwords, signed session cookies and roles.
// Sessions are signed tokens rather than server memory, because every save
// redeploys the app and an in-memory store would sign everyone out.
const crypto = require('crypto');

const ROLES = {
  admin: { label: 'Administrator', can: ['dashboard', 'content', 'media', 'media:delete', 'appointments', 'settings', 'users'] },
  editor: { label: 'Editor', can: ['dashboard', 'content', 'media'] },
  receptionist: { label: 'Receptionist', can: ['dashboard', 'appointments'] },
};
const SESSION_HOURS = 12;
const SCRYPT_N = 16384;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('base64url');
  const digest = crypto.scryptSync(password, salt, 64, { N: SCRYPT_N }).toString('base64url');
  return `scrypt$${SCRYPT_N}$${salt}$${digest}`;
}

function verifyPassword(password, encoded) {
  const parts = String(encoded || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  if (!Number.isSafeInteger(N) || N < 16384 || N > 1048576) return false;
  const derived = crypto.scryptSync(String(password), parts[2], 64, { N, maxmem: 256 * N * 8 * 2 }).toString('base64url');
  const a = Buffer.from(derived);
  const b = Buffer.from(parts[3]);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < 10) return 'Password must be at least 10 characters.';
  if (password.length > 200) return 'Password is too long.';
  return null;
}

// A short fingerprint of the password hash: changing the password changes it,
// which invalidates every session signed with the old one.
const passwordStamp = (hash) => crypto.createHash('sha256').update(String(hash)).digest('base64url').slice(0, 10);

function sign(secret, payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}

function verifyToken(secret, token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  if (mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return payload.exp > Date.now() ? payload : null;
  } catch { return null; }
}

function createSession(secret, user) {
  return sign(secret, { uid: user.id, st: passwordStamp(user.passwordHash), exp: Date.now() + SESSION_HOURS * 3600 * 1000 });
}

const can = (user, permission) => Boolean(user && ROLES[user.role] && ROLES[user.role].can.includes(permission));
const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name || u.username, email: u.email || '', role: u.role, active: u.active !== false, builtIn: Boolean(u.builtIn), createdAt: u.createdAt || null, lastLoginAt: u.lastLoginAt || null });

module.exports = { ROLES, SESSION_HOURS, hashPassword, verifyPassword, passwordProblem, passwordStamp, createSession, verifyToken, can, publicUser };
