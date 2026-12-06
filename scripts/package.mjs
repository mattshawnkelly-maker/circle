#!/usr/bin/env node
/**
 * Build a clean zip to hand to someone (the "zip delivery" option):
 *   npm run package            → /tmp/people-graph-<version>.zip  (or %TEMP% on Windows)
 *   npm run package -- <dir>   → <dir>/people-graph-<version>.zip
 *
 * Includes only files git would publish (tracked + untracked-not-ignored), so
 * data/, exports and .env never go in. An empty data/ folder is included.
 * Runs the privacy check first and refuses to build if it fails.
 * Zero dependencies: writes a standard zip with node:zlib (deflate).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { deflateRawSync, crc32 } from 'node:zlib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const outDir = process.argv[2] || tmpdir();
const outFile = join(outDir, `people-graph-${pkg.version}.zip`);

execFileSync(process.execPath, [join(ROOT, 'scripts', 'privacy-check.mjs')], { stdio: 'inherit' });

let files;
try {
  files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '.'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0').filter(Boolean);
} catch { console.error('git is needed to decide which files to package.'); process.exit(1); }
files = files.filter((f) => existsSync(join(ROOT, f)) && !/^data\//.test(f) && !/\.(zip|vcf|xlsx|csv)$/i.test(f) && !/(^|\/)\.env/.test(f));
files.push('data/.gitkeep');

const crcOf = crc32 || ((buf) => { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); } return ~c >>> 0; });
const local = []; const central = []; let offset = 0;
const now = new Date();
const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
for (const f of [...new Set(files)].sort()) {
  const name = Buffer.from(`people-graph/${f}`);
  const data = existsSync(join(ROOT, f)) ? readFileSync(join(ROOT, f)) : Buffer.alloc(0);
  const comp = deflateRawSync(data);
  const crc = crcOf(data) >>> 0;
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
  h.writeUInt16LE(dosTime, 10); h.writeUInt16LE(dosDate, 12); h.writeUInt32LE(crc, 14);
  h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(name.length, 26);
  local.push(h, name, comp);
  const c = Buffer.alloc(46);
  c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
  c.writeUInt16LE(dosTime, 12); c.writeUInt16LE(dosDate, 14); c.writeUInt32LE(crc, 16);
  c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28);
  c.writeUInt32LE(offset, 42);
  central.push(c, name);
  offset += h.length + name.length + comp.length;
}
const cd = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
writeFileSync(outFile, Buffer.concat([...local, cd, end]));
console.log(`Packaged ${central.length / 2} files → ${outFile} (${Math.round(statSync(outFile).size / 1024)} KB)`);
