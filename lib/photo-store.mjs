/**
 * Contact photos — the one place photos are written.
 *
 * Images live in <data>/photos/<slug>/ (inside data/, so never committed).
 * The record points at the current one via identity.photo = { file, mime, hash, updatedAt }.
 * Nothing is ever deleted: a replaced photo stays on disk and is listed in
 * identity.photoArchive[]. There is deliberately no delete function here.
 *
 * Ported from the private version, simplified: no Python image normalizer, so
 * only browser-native formats (jpeg / png / gif / webp) are accepted.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { createHash } from 'node:crypto';
import { DATA, personPath, savePerson } from './graph-core.mjs';

export const PHOTO_ROOT = join(DATA, 'photos');
export const MAX_BYTES = 10 * 1024 * 1024;

const TYPES = [
  { ext: 'jpg', mime: 'image/jpeg', sig: [0xff, 0xd8, 0xff] },
  { ext: 'png', mime: 'image/png', sig: [0x89, 0x50, 0x4e, 0x47] },
  { ext: 'gif', mime: 'image/gif', sig: [0x47, 0x49, 0x46, 0x38] },
];
export function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  const t = TYPES.find((x) => x.sig.every((b, i) => buf[i] === b));
  if (t) return t;
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  return null;
}

/** Store an uploaded photo for `slug`. Returns { ok, skipped?, photo? }. */
export function setPhoto(slug, buf) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error('bad slug');
  if (!existsSync(personPath(slug))) throw new Error(`no record for "${slug}"`);
  if (buf.length > MAX_BYTES) throw new Error(`image too large (max ${MAX_BYTES / 1048576} MB)`);
  const type = sniff(buf);
  if (!type) throw new Error('not a supported image (jpeg/png/gif/webp only)');

  const rec = JSON.parse(readFileSync(personPath(slug), 'utf8'));
  rec.identity ||= {};
  const cur = rec.identity.photo || null;
  const hash = createHash('sha256').update(buf).digest('hex').slice(0, 16);
  if (cur && cur.hash === hash) return { ok: true, skipped: true, photo: cur };

  const dir = join(PHOTO_ROOT, slug);
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = `upload-${stamp}-${hash.slice(0, 8)}.${type.ext}`;
  writeFileSync(join(dir, file), buf);

  if (cur) (rec.identity.photoArchive ||= []).push({ ...cur, archivedAt: new Date().toISOString() });
  rec.identity.photo = { file: `${slug}/${file}`, mime: type.mime, hash, updatedAt: new Date().toISOString() };
  savePerson(rec);
  return { ok: true, photo: rec.identity.photo };
}

/** Absolute path for a record's current photo, or null. Path-traversal safe. */
export function photoFile(rec) {
  const f = rec?.identity?.photo?.file;
  if (!f) return null;
  const abs = resolvePath(PHOTO_ROOT, f);
  if (!abs.startsWith(PHOTO_ROOT + '/') && !abs.startsWith(PHOTO_ROOT + '\\')) return null;
  if (!existsSync(abs) || !statSync(abs).isFile()) return null;
  return abs;
}
