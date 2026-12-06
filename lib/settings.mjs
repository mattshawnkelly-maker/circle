/**
 * settings.json — everything that used to be hardcoded for one family.
 *
 *   ownerSlug      the person record that is "me" (export "Relationship to me")
 *   focusPeople    slugs of the people the graph is centred on (usually your kids):
 *                  their friends/teammates get priority, roster links and squads
 *   householdName  shown in the title bar
 *   host, port     listen address (default 127.0.0.1:8430)
 *   leagues        [{ name, code, only? }] for sports tags
 *   schools        { PREFIX: "School name" } for sports tags
 *   appName        name shown in the title bar, tab and home-screen icon (default "People Graph")
 *   sessionMode    'persist' (stay signed in 30 days) | 'restart' (sign out when the app restarts)
 *   auth           { salt, hash } — optional single-user password (scrypt)
 *   recovery       { salt, hash } — hash of the one-time recovery code
 *   unlockAt       set by reset-password.mjs; clears login lockouts older than this
 */
import { readFileSync, writeFileSync, existsSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DATA } from './graph-core.mjs';
import { setLeagues, setSchools } from './sports-tags.mjs';

export const SETTINGS_PATH = join(DATA, 'settings.json');

const DEFAULTS = {
  ownerSlug: null,
  focusPeople: [],
  householdName: '',
  host: '127.0.0.1',
  port: 8430,
  leagues: [],
  schools: {},
  appName: 'People Graph',
  sessionMode: 'persist',
  auth: null,
  recovery: null,
};

let cache = null; let cacheMtime = 0;
const mtime = () => { try { return statSync(SETTINGS_PATH).mtimeMs; } catch { return 0; } };

/** Cached, but re-read if the file changed on disk (e.g. reset-password.mjs ran). */
export function loadSettings() {
  if (cache && mtime() === cacheMtime) return cache;
  cacheMtime = mtime();
  let raw = {};
  if (existsSync(SETTINGS_PATH)) raw = JSON.parse(readFileSync(SETTINGS_PATH, 'utf8'));
  cache = { ...DEFAULTS, ...raw, configured: existsSync(SETTINGS_PATH) && !!raw.ownerSlug };
  setLeagues(cache.leagues);
  setSchools(cache.schools);
  return cache;
}

export function saveSettings(patch) {
  const cur = loadSettings();
  const next = { ...cur, ...patch };
  delete next.configured;
  const tmp = `${SETTINGS_PATH}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, SETTINGS_PATH);
  cache = null;
  return loadSettings();
}

/** Settings safe to send to the browser (never the password hash). */
export function publicSettings(s = loadSettings()) {
  return {
    configured: s.configured,
    ownerSlug: s.ownerSlug,
    focusPeople: s.focusPeople,
    householdName: s.householdName,
    appName: s.appName || 'People Graph',
    sessionMode: s.sessionMode === 'restart' ? 'restart' : 'persist',
    leagues: s.leagues,
    schools: s.schools,
    passwordSet: !!s.auth?.hash,
    recoverySet: !!s.recovery?.hash,
  };
}
