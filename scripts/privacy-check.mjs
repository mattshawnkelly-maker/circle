#!/usr/bin/env node
/**
 * Fails (exit 1) if the repository would publish anyone's personal data:
 *   - any tracked file under data/ (other than data/.gitkeep)
 *   - any tracked contacts/export/secrets file (.vcf, .xlsx, .csv, .env, .zip)
 *   - any email address that isn't an obvious example (example.com/.org/.net, *.example, *.test)
 *   - any US-style phone number that isn't a fictional 555-01xx number
 *
 * Checks the files git tracks (or would track: tracked + untracked-not-ignored).
 * Falls back to walking the folder (skipping data/) when git isn't available.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SELF = relative(ROOT, fileURLToPath(import.meta.url)).replaceAll('\\', '/');

function listFiles() {
  try {
    const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '.'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split('\0').filter(Boolean);
  } catch {
    const files = [];
    (function walk(d) {
      for (const n of readdirSync(d)) {
        if (['node_modules', '.git', 'data'].includes(n)) continue;
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p); else files.push(relative(ROOT, p).replaceAll('\\', '/'));
      }
    })(ROOT);
    return files;
  }
}

const BINARY = new Set(['.png', '.jpg', '.jpeg', '.gif', '.ico', '.webp', '.zip']);
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g;
const OK_EMAIL = /@(([a-z0-9-]+\.)*example\.(com|org|net)|([a-z0-9-]+\.)*(example|test|invalid|localhost))$/i;
// (555) 010-1234 · 555-010-1234 · 555.010.1234 · +1 555 010 1234 · 5550101234
const PHONE = /(?<![\w.])(?:\+?1[\s.-]?)?\(?([2-9]\d{2})\)?[\s.-]?(\d{3})[\s.-]?(\d{4})(?![\w])/g;
const fictional = (area, ex, line) => area === '555' && ex.startsWith('01') || ex === '555' && line.startsWith('01');

const problems = [];
for (const f of listFiles()) {
  if (f === SELF) continue;
  if (/^data\//.test(f) && f !== 'data/.gitkeep') { problems.push(`${f}: personal data folder must not be committed`); continue; }
  if (/\.(vcf|xlsx|csv|zip)$/i.test(f) || (/(^|\/)\.env(\.|$)/.test(f) && !/(^|\/)\.env\.example$/.test(f))) { problems.push(`${f}: contacts/export/secret file must not be committed`); continue; }
  if (BINARY.has(extname(f).toLowerCase())) continue;
  let text;
  try { text = readFileSync(join(ROOT, f), 'utf8'); } catch { continue; }
  text.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(EMAIL)) if (!OK_EMAIL.test(m[0])) problems.push(`${f}:${i + 1}: email-like "${m[0]}"`);
    for (const m of line.matchAll(PHONE)) if (!fictional(m[1], m[2], m[3])) problems.push(`${f}:${i + 1}: phone-like "${m[0].trim()}"`);
  });
}

if (problems.length) {
  console.error(`Privacy check FAILED — ${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
  console.error('\nUse example.com emails and 555-01xx phone numbers in examples. Keep real data in data/ (git-ignored).');
  process.exit(1);
}
console.log('Privacy check passed: no data/ files, exports, real-looking emails or phone numbers.');
