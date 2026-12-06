#!/usr/bin/env node
/**
 * Local password reset. Run it ON THE COMPUTER where People Graph lives:
 *
 *   node reset-password.mjs            (Windows: double-click reset-password.bat)
 *
 * It asks for a new password. Type one (8+ characters) to replace the old one,
 * or just press Enter to turn the password off. Either way it:
 *   - signs out every browser/phone,
 *   - clears any "too many wrong tries" lockout,
 *   - and (if you set a new password) prints a fresh recovery code.
 * Your people are not touched. Works whether the app is running or not.
 * Uses PG_DATA if set, otherwise ./data next to this file.
 */
import { createInterface } from 'node:readline';
import { existsSync } from 'node:fs';
import { loadSettings, saveSettings, SETTINGS_PATH } from './lib/settings.mjs';
import { hashPassword, newRecoveryCode, endAllSessions } from './lib/auth.mjs';

if (!existsSync(SETTINGS_PATH)) {
  console.log(`No settings found at ${SETTINGS_PATH}. Nothing to reset.`);
  process.exit(0);
}

const s = loadSettings();
const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((r) => rl.question(q, r));

console.log(`\n  ${s.appName || 'People Graph'} — reset password`);
console.log(`  settings: ${SETTINGS_PATH}\n`);

let pw = '';
for (;;) {
  pw = (await ask('  New password (8+ characters, or just Enter to turn the password off): ')).trim();
  if (!pw || pw.length >= 8) break;
  console.log('  Too short — try again.');
}
rl.close();

const local = ['127.0.0.1', 'localhost', undefined, null, ''].includes(s.host);
if (!pw && !local) {
  console.log(`\n  This app is set to listen beyond this computer (host ${s.host}), so it needs a password.`);
  console.log('  Run this again and type a new password. Nothing was changed.\n');
  process.exit(1);
}

const patch = { unlockAt: Date.now() };
let code = null;
if (pw) {
  patch.auth = hashPassword(pw);
  const rc = newRecoveryCode(); patch.recovery = rc.stored; code = rc.code;
} else {
  patch.auth = null; patch.recovery = null;
}
saveSettings(patch);
endAllSessions();

console.log(pw ? '\n  ✓ New password saved.' : '\n  ✓ Password turned off.');
console.log('  ✓ Everyone signed out; login lockout cleared.');
if (code) {
  console.log('\n  Your NEW recovery code (the old one no longer works). Write it down or print it:');
  console.log(`\n      ${code}\n`);
}
console.log('  Open the app in your browser and sign in.\n');
