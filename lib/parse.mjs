/**
 * File parsers for the importers — zero dependencies.
 *
 *   parseVcf(text)          vCard 2.1/3.0/4.0 (iPhone, iCloud, Google, Outlook)
 *   parseCsv(text)          RFC 4180 CSV → rows of strings
 *   parseXlsx(buffer)       first worksheet of an .xlsx → rows of strings
 *   rowsToCandidates(rows)  spreadsheet rows (export/template columns) → candidates
 *
 * A "candidate" is the one shape every importer stages for review:
 *   { name, nicknames, phones[{value,label}], emails[...], addresses[...],
 *     birthday, anniversary, company, title, location, notes[], facet, tier,
 *     hobbies, interests, uid }
 */
import { inflateRawSync } from 'node:zlib';

/* ── vCard ─────────────────────────────────────────────────────────────── */

const unesc = (s) => String(s).replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

function decodeQP(s, charset) {
  const bytes = [];
  const str = s.replace(/=\r?\n/g, '');
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '=' && /^[0-9A-F]{2}$/i.test(str.slice(i + 1, i + 3))) { bytes.push(parseInt(str.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(str.charCodeAt(i) & 0xff);
  }
  return Buffer.from(bytes).toString(/8859|latin/i.test(charset || '') ? 'latin1' : 'utf8');
}

/** Split on a delimiter that is not backslash-escaped. */
const splitUnesc = (s, d) => {
  const out = []; let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && i + 1 < s.length) { cur += s[i] + s[i + 1]; i++; continue; }
    if (s[i] === d) { out.push(cur); cur = ''; } else cur += s[i];
  }
  out.push(cur);
  return out;
};

/** Normalize a vCard date to yyyy-mm-dd or --mm-dd. iOS writes 1604 for "no year". */
export function normDate(v) {
  const s = String(v || '').trim().replace(/T.*$/, '');
  let m;
  if ((m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(s))) {
    return m[1] === '1604' || m[1] === '0000' ? `--${m[2]}-${m[3]}` : `${m[1]}-${m[2]}-${m[3]}`;
  }
  if ((m = /^--(\d{2})-?(\d{2})$/.exec(s))) return `--${m[1]}-${m[2]}`;
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  if ((m = /^(\d{1,2})\/(\d{1,2})$/.exec(s))) return `--${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return null;
}

const typeLabel = (params, kind) => {
  const types = params.filter((p) => /^type=/i.test(p)).flatMap((p) => p.slice(5).split(','))
    .concat(params.filter((p) => !p.includes('=')))
    .map((t) => t.toLowerCase().replace(/"/g, ''));
  if (kind === 'tel') {
    if (types.includes('cell') || types.includes('iphone') || types.includes('mobile')) return 'mobile';
    if (types.includes('home')) return 'home';
    if (types.includes('work')) return 'work';
    return 'other';
  }
  if (types.includes('home')) return kind === 'email' ? 'personal' : 'home';
  if (types.includes('work')) return 'work';
  return kind === 'email' ? 'other' : 'home';
};

export function parseVcf(text) {
  const raw = String(text).replace(/^﻿/, '').replace(/\r\n|\r/g, '\n');
  // Unfold: a line starting with space/tab continues the previous one.
  const lines = [];
  for (const line of raw.split('\n')) {
    if (/^[ \t]/.test(line) && lines.length) lines[lines.length - 1] += line.slice(1);
    else if (lines.length && /=$/.test(lines[lines.length - 1]) && /QUOTED-PRINTABLE/i.test(lines[lines.length - 1])) lines[lines.length - 1] += `\n${line}`;
    else lines.push(line);
  }
  const cards = [];
  let c = null;
  for (const line of lines) {
    if (/^BEGIN:VCARD$/i.test(line.trim())) { c = { props: [] }; continue; }
    if (/^END:VCARD$/i.test(line.trim())) { if (c) cards.push(c); c = null; continue; }
    if (!c) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    let [name, ...params] = line.slice(0, idx).split(';');
    name = name.replace(/^item\d+\./i, '').toUpperCase();
    let value = line.slice(idx + 1);
    if (params.some((p) => /ENCODING=QUOTED-PRINTABLE|^QUOTED-PRINTABLE$/i.test(p))) {
      const cs = params.find((p) => /^CHARSET=/i.test(p))?.slice(8);
      value = decodeQP(value, cs);
    }
    c.props.push({ name, params, value });
  }

  return cards.map((card) => {
    const get = (n) => card.props.filter((p) => p.name === n);
    const one = (n) => get(n)[0]?.value ?? null;
    const nParts = one('N') !== null ? splitUnesc(one('N'), ';').map(unesc) : [];
    let name = one('FN') ? unesc(one('FN')).trim() : '';
    if (!name && nParts.length) name = [nParts[3], nParts[1], nParts[2], nParts[0], nParts[4]].filter((x) => x && x.trim()).join(' ').trim();
    const org = one('ORG') ? splitUnesc(one('ORG'), ';').map(unesc).filter(Boolean).join(', ') : null;
    if (!name && org) name = org;
    const phones = get('TEL').map((p) => ({ value: unesc(p.value).replace(/^tel:/i, '').trim(), label: typeLabel(p.params, 'tel') })).filter((x) => x.value);
    const emails = get('EMAIL').map((p) => ({ value: unesc(p.value).trim(), label: typeLabel(p.params, 'email') })).filter((x) => x.value);
    const addresses = get('ADR').map((p) => {
      const [, ext, street, city, region, zip, country] = splitUnesc(p.value, ';').map(unesc).map((s) => s.trim());
      const line2 = [city, [region, zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
      const value = [ext, street, line2, country].filter(Boolean).join('\n');
      return { value, label: typeLabel(p.params, 'adr') };
    }).filter((x) => x.value);
    const note = one('NOTE') ? unesc(one('NOTE')).trim() : '';
    return {
      uid: one('UID') ? unesc(one('UID')).trim() : null,
      name,
      nicknames: one('NICKNAME') ? splitUnesc(one('NICKNAME'), ',').map(unesc).map((s) => s.trim()).filter(Boolean) : [],
      phones, emails, addresses,
      birthday: normDate(one('BDAY')),
      anniversary: normDate(one('ANNIVERSARY') || one('X-ANNIVERSARY')),
      company: org,
      title: one('TITLE') ? unesc(one('TITLE')).trim() : null,
      location: null,
      notes: note ? [note] : [],
      facet: null, tier: null, hobbies: [], interests: [],
    };
  }).filter((x) => x.name);
}

/* ── CSV ───────────────────────────────────────────────────────────────── */

export function parseCsv(text) {
  const s = String(text).replace(/^﻿/, '');
  const rows = []; let row = []; let cur = ''; let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cur); rows.push(row); row = []; cur = '';
    } else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

/* ── XLSX (read) ───────────────────────────────────────────────────────── */

function unzip(buf) {
  // Find End Of Central Directory.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip / xlsx file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('corrupt zip directory');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8');
    const lnlen = buf.readUInt16LE(off + 26), lxlen = buf.readUInt16LE(off + 28);
    const data = buf.slice(off + 30 + lnlen + lxlen, off + 30 + lnlen + lxlen + csize);
    files.set(name, () => (method === 0 ? data : method === 8 ? inflateRawSync(data) : (() => { throw new Error(`zip method ${method} unsupported`); })()));
    p += 46 + nlen + xlen + clen;
  }
  return files;
}

const xmlText = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
const tTexts = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)].map((m) => xmlText(m[1] || '')).join('');
const colIndex = (ref) => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

export function parseXlsx(buf) {
  const files = unzip(buf);
  const read = (n) => (files.has(n) ? files.get(n)().toString('utf8') : null);
  const shared = [];
  const ss = read('xl/sharedStrings.xml');
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(tTexts(m[1]));
  // First sheet in workbook order.
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = read('xl/workbook.xml'); const rels = read('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const rid = /<sheet\b[^>]*r:id="([^"]+)"/.exec(wb)?.[1];
    const target = rid && new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)?.[1]
      || rid && new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${rid}"`).exec(rels)?.[1];
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  }
  const sheet = read(sheetPath);
  if (!sheet) throw new Error('no worksheet found in the .xlsx');
  const rows = [];
  for (const rm of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1]; const inner = cm[2] || '';
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const t = /\bt="([^"]+)"/.exec(attrs)?.[1];
      let v = '';
      if (t === 'inlineStr') v = tTexts(inner);
      else {
        const raw = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        if (raw !== undefined) v = t === 's' ? (shared[+raw] ?? '') : xmlText(raw);
      }
      const i = ref ? colIndex(ref) : row.length;
      while (row.length < i) row.push('');
      row[i] = v;
    }
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => String(c).trim()));
}

/* ── Spreadsheet rows → candidates ─────────────────────────────────────── */

/** Excel stores dates as serial numbers when a cell is date-formatted. */
function sheetDate(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  return normDate(s);
}

/** "mobile: 555-0100\nwork: 555-0101" → [{label,value}] (export format) */
function labeledList(cell, defLabel) {
  return String(cell || '').split(/\n|;/).map((x) => x.trim()).filter(Boolean).map((x) => {
    const m = /^([a-z][a-z ]{0,15}):\s*(.+)$/i.exec(x);
    return m && !/^https?$/i.test(m[1]) ? { label: m[1].toLowerCase(), value: m[2].trim() } : { label: defLabel, value: x };
  });
}

const list = (cell) => String(cell || '').split(/[,\n]/).map((s) => s.trim()).filter(Boolean);

export function rowsToCandidates(rows) {
  const hi = rows.findIndex((r) => r.some((c) => String(c).trim().toLowerCase() === 'name'));
  if (hi < 0) throw new Error('no header row with a "Name" column — use the template');
  const head = rows[hi].map((c) => String(c).trim().toLowerCase());
  const col = (...names) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; } return -1; };
  const C = {
    name: col('name', 'full name'), first: col('first name', 'given name'), last: col('last name', 'family name', 'surname'),
    nick: col('nicknames', 'nickname'), tier: col('tier', 'closeness'), facet: col('facet', 'group'),
    bday: col('birthday'), anniv: col('anniversary'), phones: col('phones', 'phone', 'mobile'), emails: col('emails', 'email'),
    addr: col('addresses', 'address'), company: col('company', 'organization'), title: col('title', 'job title'),
    loc: col('location', 'city'), notes: col('notes', 'note'), facts: col('key facts', 'facts'),
    hobbies: col('hobbies'), interests: col('interests'), rel: col('relationship to me'),
  };
  const at = (r, i) => (i >= 0 ? String(r[i] ?? '').trim() : '');
  const out = [];
  for (const r of rows.slice(hi + 1)) {
    const name = at(r, C.name) || [at(r, C.first), at(r, C.last)].filter(Boolean).join(' ');
    if (!name || /^example person\b/i.test(name)) continue;
    const tier = at(r, C.tier).toLowerCase();
    const facet = at(r, C.facet).toLowerCase();
    out.push({
      uid: null,
      name,
      nicknames: list(at(r, C.nick)),
      phones: labeledList(at(r, C.phones), 'mobile'),
      emails: labeledList(at(r, C.emails), 'personal'),
      addresses: String(at(r, C.addr)).split('\n').map((x) => x.trim()).filter(Boolean).map((x) => {
        const m = /^(home|work|other):\s*(.+)$/i.exec(x);
        return m ? { label: m[1].toLowerCase(), value: m[2] } : { label: 'home', value: x };
      }),
      birthday: sheetDate(at(r, C.bday)),
      anniversary: sheetDate(at(r, C.anniv)),
      company: at(r, C.company) || null,
      title: at(r, C.title) || null,
      location: at(r, C.loc) || null,
      notes: [at(r, C.notes)].filter(Boolean),
      facts: String(at(r, C.facts)).split('\n').map((x) => x.trim()).filter(Boolean),
      facet: ['personal', 'professional', 'unclassified'].includes(facet) ? facet : null,
      tier: ['inner', 'close', 'active', 'periphery', 'dormant'].includes(tier) ? tier : null,
      hobbies: list(at(r, C.hobbies)),
      interests: list(at(r, C.interests)),
      relToMe: at(r, C.rel) || null,
    });
  }
  return out;
}
