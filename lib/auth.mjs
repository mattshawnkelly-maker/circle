/**
 * Optional single-user password. scrypt via node:crypto, no dependencies.
 *
 * Sessions are random 32-byte tokens sent as an HttpOnly, SameSite=Strict
 * cookie (`Secure` under HTTPS or X-Forwarded-Proto: https). Two modes, chosen
 * at setup and in Settings (`settings.sessionMode`):
 *   'persist'  stay signed in for 30 days. Only a SHA-256 of each token is kept,
 *              in <data>/sessions.json, so restarting the app doesn't log you out.
 *   'restart'  sessions live in memory only and the cookie has no Max-Age, so
 *              restarting the app (or closing the browser) signs you out.
 * Every session remembers the password salt it was issued under: changing or
 * resetting the password invalidates all existing sessions automatically.
 *
 * Recovery code: issued with every new password, shown once, stored as a hash.
 * Lockout: 5 wrong tries → 15 minutes, in memory only (never permanent; a
 * restart or `node reset-password.mjs` clears it).
 */
import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { DATA } from './graph-core.mjs';

const KEYLEN = 64;
export const TTL = 30 * 24 * 3600 * 1000;           // 30 days
export const SESSIONS_PATH = join(DATA, 'sessions.json');
const LOCK_MS = Number(process.env.PG_LOCKOUT_MS) || 15 * 60 * 1000;
const MAX_TRIES = 5;

const mem = new Map();          // sha256(token) → { exp, salt }
const failures = new Map();     // ip → { n, until }

export function hashPassword(pw) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(String(pw), salt, KEYLEN).toString('hex');
  return { salt, hash, algo: 'scrypt' };
}

export function verifyPassword(pw, auth) {
  if (!auth?.hash) return false;
  const want = Buffer.from(auth.hash, 'hex');
  const got = scryptSync(String(pw), auth.salt, KEYLEN);
  return want.length === got.length && timingSafeEqual(want, got);
}

/* ── Recovery code ─────────────────────────────────────────────────────── */

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O/1/I
/** Returns { code, stored } — show `code` once, save only `stored`. */
export function newRecoveryCode() {
  const b = randomBytes(16);
  const chars = [...b].map((x) => ALPHA[x % ALPHA.length]).join('');
  const code = chars.match(/.{4}/g).join('-');
  return { code, stored: hashPassword(normCode(code)) };
}
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export function verifyRecoveryCode(code, stored) { return verifyPassword(normCode(code), stored); }

/* ── Sessions ──────────────────────────────────────────────────────────── */

const sha = (t) => createHash('sha256').update(t).digest('hex');

function readDisk() {
  try { return existsSync(SESSIONS_PATH) ? JSON.parse(readFileSync(SESSIONS_PATH, 'utf8')) : {}; } catch { return {}; }
}
function writeDisk(all) {
  const now = Date.now();
  for (const [k, v] of Object.entries(all)) if (v.exp < now) delete all[k];
  const tmp = `${SESSIONS_PATH}.tmp`;
  writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 });
  renameSync(tmp, SESSIONS_PATH);
}

export function newSession(settings) {
  const t = randomBytes(32).toString('hex');
  const rec = { exp: Date.now() + TTL, salt: settings?.auth?.salt || null };
  if (settings?.sessionMode === 'persist') { const all = readDisk(); all[sha(t)] = rec; writeDisk(all); }
  else mem.set(sha(t), rec);
  return t;
}

export function endSession(t) {
  const k = sha(t); mem.delete(k);
  const all = readDisk(); if (all[k]) { delete all[k]; writeDisk(all); }
}
export function endAllSessions() {
  mem.clear();
  if (existsSync(SESSIONS_PATH)) unlinkSync(SESSIONS_PATH);
}

export function cookieToken(req) {
  const m = /(?:^|;\s*)pg_session=([a-f0-9]{64})/.exec(req.headers.cookie || '');
  return m ? m[1] : null;
}

export function isAuthed(req, settings) {
  const t = cookieToken(req);
  if (!t) return false;
  const k = sha(t);
  const rec = mem.get(k) || (settings?.sessionMode === 'persist' ? readDisk()[k] : null);
  if (!rec || rec.exp < Date.now() || rec.salt !== (settings?.auth?.salt || null)) { mem.delete(k); return false; }
  return true;
}

export function sessionCookie(req, token, settings, clear = false) {
  const secure = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
  const age = clear ? '; Max-Age=0' : settings?.sessionMode === 'persist' ? `; Max-Age=${TTL / 1000}` : '';
  return `pg_session=${token}; Path=/; HttpOnly; SameSite=Strict${age}${secure ? '; Secure' : ''}`;
}

/* ── Brute-force brake: temporary, never permanent ─────────────────────── */

/** ms left on a lockout (0 = not locked). `unlockAt` (from reset-password) wipes older lockouts. */
export function lockedFor(ip, settings) {
  const f = failures.get(ip);
  if (!f || !f.until) return 0;
  if (settings?.unlockAt && f.since < settings.unlockAt) { failures.delete(ip); return 0; }
  const left = f.until - Date.now();
  if (left <= 0) { failures.delete(ip); return 0; }
  return left;
}
export function noteFailure(ip) {
  const f = failures.get(ip) || { n: 0, until: 0, since: Date.now() };
  f.n++;
  if (f.n >= MAX_TRIES) { f.until = Date.now() + LOCK_MS; f.since = Date.now(); f.n = 0; }
  failures.set(ip, f);
}
export function clearFailures(ip) { failures.delete(ip); }
