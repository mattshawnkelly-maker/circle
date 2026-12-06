#!/usr/bin/env node
/**
 * `npm run demo` — start People Graph on a throwaway data folder with the
 * invented demo family already loaded. Your real data/ folder is not touched.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = process.env.PG_DATA || mkdtempSync(join(tmpdir(), 'people-graph-demo-'));
const port = process.env.PORT || '8430';
const child = spawn(process.execPath, [join(import.meta.dirname, '..', 'server.mjs')], {
  env: { ...process.env, PG_DATA: dataDir, PORT: port }, stdio: 'inherit',
});
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 50; i++) {
  try { await fetch(`${base}/api/settings`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
}
const r = await fetch(`${base}/api/demo`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: '{}' });
// Skip the first-run screen: sign in as the demo household (no password; this computer only).
const settings = await (await fetch(`${base}/api/settings`)).json();
if (!settings.configured) {
  await fetch(`${base}/api/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({
    ownerName: 'Wren Sample', householdName: 'Sample', focus: [{ name: 'Tamsin Sample', rel: 'child' }, { name: 'Oakley Sample', rel: 'child' }] }) });
}
console.log(`\n  Demo data: ${JSON.stringify(await r.json())}\n  Data folder: ${dataDir}\n  Open ${base}\n`);
process.on('SIGINT', () => { child.kill(); process.exit(0); });
