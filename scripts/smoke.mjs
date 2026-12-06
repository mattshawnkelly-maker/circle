#!/usr/bin/env node
/** `npm run smoke` — boot on a temp data dir, load the demo family, hit the main endpoints. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const dataDir = mkdtempSync(join(tmpdir(), 'pg-smoke-'));
const port = String(20000 + Math.floor(Math.random() * 20000));
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, [join(import.meta.dirname, '..', 'server.mjs')], { env: { ...process.env, PG_DATA: dataDir, PORT: port, HOST: '127.0.0.1' }, stdio: 'ignore' });
const get = async (p) => { const r = await fetch(base + p); assert.equal(r.status, 200, p); return r.headers.get('content-type')?.includes('json') ? r.json() : r.text(); };
const send = (p, method, body, type = 'application/json') => fetch(base + p, { method, headers: { 'Content-Type': type, Origin: base }, body });
try {
  for (let i = 0; ; i++) { try { await fetch(base + '/api/settings'); break; } catch { if (i > 50) throw new Error('server did not start'); await new Promise((r) => setTimeout(r, 200)); } }
  assert.match(await get('/'), /<html/i);
  const demo = await (await send('/api/demo', 'POST', '{}')).json();
  assert.ok(demo.added >= 10, 'demo loaded');
  const list = await get('/api/people');
  const rows = list.people || list.rows || list;
  assert.ok(Array.isArray(rows) && rows.length >= 10, 'people listed');
  const wren = rows.find((p) => p.name === 'Wren Sample');
  const d = await get(`/api/person/${wren.slug}`);
  assert.equal(d.name, 'Wren Sample');
  const tags = await get('/api/tags');
  assert.ok(tags.tags.some((t) => t.tag === 'soccer'), 'tags');
  const soccer = await get('/api/people?tag=soccer');
  assert.ok((soccer.people || soccer.rows || soccer).length >= 3, 'tag filter');
  await get('/api/stats');
  // 1x1 PNG photo upload round-trip
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const up = await (await send(`/api/person/${wren.slug}/photo`, 'POST', png, 'image/png')).json();
  assert.ok(up.ok, 'photo upload: ' + JSON.stringify(up));
  const img = await fetch(base + up.photo); assert.equal(img.headers.get('content-type'), 'image/png');
  const patch = await (await send(`/api/person/${wren.slug}`, 'PATCH', JSON.stringify({ tags: ['household', 'golf-league'] }))).json();
  assert.ok(patch.ok, 'patch tags');
  const exp = await fetch(base + '/api/export?format=csv'); assert.equal(exp.status, 200, 'export');
  console.log(`smoke ok — ${rows.length} demo people, ${tags.tags.length} tags, photo + tag edit + export work`);
} finally { child.kill(); rmSync(dataDir, { recursive: true, force: true }); }
