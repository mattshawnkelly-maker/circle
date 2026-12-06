/**
 * People Graph — export (xlsx / csv / vCard 3.0) and print views.
 *
 * Zero dependencies: the .xlsx is a minimal OOXML package written into a
 * STORED (uncompressed) zip built here with node:zlib's crc32. Everything is
 * streamed to the response; nothing is ever written to disk.
 *
 * Row selection is NOT done here — the server passes rows already filtered by
 * its single filterPeople() so exports always match the on-screen list.
 */
import { crc32 } from 'node:zlib';

export const PRIVATE_NOTE = "Private — may contain minors' information.";
const today = () => new Date().toISOString().slice(0, 10);

const vals = (list) => (list || []).map((x) => (typeof x === 'string' ? x : x?.value)).filter(Boolean);
const labeled = (list) => (list || []).filter((x) => x?.value || typeof x === 'string')
  .map((x) => (typeof x === 'string' ? x : (x.label && x.label !== 'unknown' ? `${x.label}: ${x.value}` : x.value)));

/** Relationship(s) of this person to the owner (settings.ownerSlug), from the mirrored adjacency. */
function relToOwner(graph, p) {
  const me = graph.owner;
  if (!me) return '';
  if (p.slug === me) return 'self';
  return [...new Set((graph.adj.get(p.slug) || []).filter((e) => e.target === me).map((e) => e.rel))].join(', ');
}

const keyFacts = (p) => (p.facts || []).filter((f) => f.status !== 'superseded').map((f) => f.fact).filter(Boolean);

export const PEOPLE_COLUMNS = [
  'Name', 'Nicknames', 'Relationship to me', 'Tier', 'Facet', 'Birthday', 'Anniversary',
  'Phones', 'Emails', 'Addresses', 'Company', 'Title', 'Location', 'Hobbies', 'Interests', 'Sports tags', 'Notes', 'Key facts',
];

export function personRow(graph, p) {
  const c = p.contact || {}, id = p.identity || {};
  return [
    p.name, (p.nicknames || []).join(', '), relToOwner(graph, p),
    p.classification?.tier || '', p.classification?.facet || '',
    id.birthday || '', id.anniversary || '',
    labeled(c.phones).join('\n'), labeled(c.emails).join('\n'),
    labeled(c.addresses).map((a) => a.replace(/\n/g, ', ')).join('\n'),
    id.company || '', id.title || '', id.location || '',
    (p.personalContext?.hobbies || []).join(', '), (p.personalContext?.interests || []).join(', '),
    (p.sports?.tags || []).join(', '), p.notes || '', keyFacts(p).join('\n'),
  ];
}

/**
 * Relationship rows for the selected people: every edge touching a selected
 * person, read from the mirrored adjacency (so both directions appear), deduped.
 */
export function relationshipRows(graph, rows) {
  const out = [], seen = new Set();
  for (const p of rows) {
    for (const e of graph.adj.get(p.slug) || []) {
      const key = `${p.slug}|${e.rel}|${e.target}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push([p.name, e.rel, graph.nameOf(e.target) || e.target]);
    }
  }
  return out.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]));
}

/* ── CSV ───────────────────────────────────────────────────────────────── */

const csvCell = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function toCsv(graph, rows) {
  const lines = [PEOPLE_COLUMNS, ...rows.map((p) => personRow(graph, p))].map((r) => r.map(csvCell).join(','));
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/* ── vCard 3.0 ─────────────────────────────────────────────────────────── */

const vEsc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (m) => `\\${m}`);
const fold = (line) => {                    // RFC 2425: 75 octets, continuation starts with a space
  const b = Buffer.from(line, 'utf8');
  if (b.length <= 75) return line;
  const parts = []; let cur = '';
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > (parts.length ? 74 : 75)) { parts.push(cur); cur = ''; }
    cur += ch;
  }
  parts.push(cur);
  return parts.join('\r\n ');
};
const vType = (label) => { const l = String(label || '').toLowerCase(); return ['home', 'work', 'cell', 'mobile'].includes(l) ? `;TYPE=${l === 'mobile' ? 'cell' : l}` : ''; };

export function toVcf(graph, rows) {
  const cards = rows.map((p) => {
    const c = p.contact || {}, id = p.identity || {};
    const parts = p.name.trim().split(/\s+/);
    const family = parts.length > 1 ? parts.pop() : '';
    const L = ['BEGIN:VCARD', 'VERSION:3.0', `N:${vEsc(family)};${vEsc(parts.join(' '))};;;`, `FN:${vEsc(p.name)}`];
    if (p.nicknames?.length) L.push(`NICKNAME:${p.nicknames.map(vEsc).join(',')}`);
    for (const ph of c.phones || []) if (ph?.value) L.push(`TEL${vType(ph.label)}:${vEsc(ph.value)}`);
    for (const em of c.emails || []) if (em?.value) L.push(`EMAIL;TYPE=INTERNET${vType(em.label)}:${vEsc(em.value)}`);
    for (const a of c.addresses || []) if (a?.value) L.push(`ADR${vType(a.label)}:;;${vEsc(a.value.replace(/\n/g, ', '))};;;;`);
    if (id.company) L.push(`ORG:${vEsc(id.company)}`);
    if (id.title) L.push(`TITLE:${vEsc(id.title)}`);
    if (id.birthday) L.push(`BDAY:${id.birthday}`);   // ISO; "--MM-DD" for unknown year (vCard 3 ok)
    const rels = (graph.adj.get(p.slug) || []).map((e) => `${e.rel} ${graph.nameOf(e.target) || e.target}`);
    const note = [p.notes, rels.length ? `Relationships: ${rels.join('; ')}` : '',
      p.sports?.tags?.length ? `Sports: ${p.sports.tags.join(', ')}` : ''].filter(Boolean).join('\n');
    if (note) L.push(`NOTE:${vEsc(note)}`);
    L.push('END:VCARD');
    return L.map(fold).join('\r\n');
  });
  return cards.join('\r\n') + '\r\n';
}

/* ── XLSX (minimal OOXML, stored zip) ─────────────────────────────────── */

const xEsc = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colName = (i) => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };

function sheetXml(rows, { boldRow = -1 } = {}) {
  const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) =>
    `<c r="${colName(ci)}${ri + 1}" t="inlineStr"${ri === boldRow ? ' s="1"' : ''}><is><t xml:space="preserve">${xEsc(v)}</t></is></c>`).join('')}</row>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${boldRow + 1}" topLeftCell="A${boldRow + 2}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>${body}</sheetData></worksheet>`;
}

function zip(files) {                        // files: [{name, data: Buffer}] → STORED zip
  const locals = [], centrals = []; let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), crc = crc32(f.data), n = f.data.length;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(n, 18); lh.writeUInt32LE(n, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(n, 20); ch.writeUInt32LE(n, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, f.data); centrals.push(ch, name);
    offset += 30 + name.length + n;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

export function toXlsx(graph, rows) {
  const note = `${PRIVATE_NOTE} Exported ${today()}.`;
  const people = [[note], PEOPLE_COLUMNS, ...rows.map((p) => personRow(graph, p))];
  const rels = [[note], ['Person', 'Relationship', 'Other person'], ...relationshipRows(graph, rows)];
  const X = (s) => Buffer.from(s, 'utf8');
  const NS = 'http://schemas.openxmlformats.org';
  return zip([
    { name: '[Content_Types].xml', data: X(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`) },
    { name: '_rels/.rels', data: X(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`) },
    { name: 'xl/workbook.xml', data: X(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><sheets><sheet name="People" sheetId="1" r:id="rId1"/><sheet name="Relationships" sheetId="2" r:id="rId2"/></sheets></workbook>`) },
    { name: 'xl/_rels/workbook.xml.rels', data: X(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${NS}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="${NS}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`) },
    { name: 'xl/styles.xml', data: X(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`) },
    { name: 'xl/worksheets/sheet1.xml', data: X(sheetXml(people, { boldRow: 1 })) },
    { name: 'xl/worksheets/sheet2.xml', data: X(sheetXml(rels, { boldRow: 1 })) },
  ]);
}

export const FORMATS = {
  xlsx: { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', build: toXlsx },
  csv: { type: 'text/csv; charset=utf-8', build: toCsv },
  vcf: { type: 'text/vcard; charset=utf-8', build: toVcf },
};

export const exportFilename = (scope, ext) =>
  `people-graph-${String(scope).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'list'}-${today()}.${ext}`;

/* ── Print view ────────────────────────────────────────────────────────── */

const h = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const PRINT_GROUPS = ['spouse', 'parents', 'stepParents', 'siblings', 'stepSiblings', 'children', 'stepChildren', 'grandparents', 'grandchildren'];

function card(d) {
  const contact = [...labeled(d.phones), ...labeled(d.emails)].map(h).join('<br>');
  const addr = labeled(d.addresses).map((a) => h(a).replace(/\n/g, '<br>')).join('<br><br>');
  const fam = d.household.filter((g) => PRINT_GROUPS.includes(g.key))
    .map((g) => `<div><b>${h(g.label)}:</b> ${g.members.map((m) => h(m.name) + (m.age != null ? ` (${m.age})` : '')).join(', ')}</div>`).join('');
  const meta = [d.birthday && `🎂 ${h(d.birthday)}${d.age != null ? ` (age ${d.age})` : ''}`, d.anniversary && `💍 ${h(d.anniversary)}`,
    [d.title, d.company].filter(Boolean).map(h).join(', '), d.location && h(d.location)].filter(Boolean).join(' · ');
  return `<section class="card">
  <h2>${h(d.name)}${d.nicknames.length ? ` <small>“${d.nicknames.map(h).join('”, “')}”</small>` : ''}</h2>
  ${meta ? `<p class="meta">${meta}</p>` : ''}
  <div class="cols">${contact ? `<div>${contact}</div>` : ''}${addr ? `<div>${addr}</div>` : ''}</div>
  ${fam ? `<div class="fam">${fam}</div>` : ''}
  ${d.sports?.length ? `<p><b>Teams:</b> ${d.sports.map(h).join(', ')}</p>` : ''}
  ${d.notes ? `<p class="notes">${h(d.notes)}</p>` : ''}
</section>`;
}

/** details: detail() objects with `sports` tags added. */
export function printHtml({ title, details, directory, cards }) {
  const table = directory ? `<table><thead><tr><th>Name</th><th>Birthday</th><th>Phone</th><th>Email</th><th>Location</th></tr></thead><tbody>${
    details.map((d) => `<tr><td>${h(d.name)}</td><td>${h(d.birthday || '')}</td><td>${labeled(d.phones).slice(0, 2).map(h).join('<br>')}</td><td>${vals(d.emails).slice(0, 2).map(h).join('<br>')}</td><td>${h(d.location || '')}</td></tr>`).join('')}</tbody></table>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="light only"><title>${h(title)}</title>
<style>
:root{color-scheme:light only}
html,body{background:#fff!important;color:#111!important}
body{font:12px/1.4 -apple-system,system-ui,"Segoe UI",Roboto,sans-serif;margin:16px}
h1{font-size:18px;margin:0 0 4px}.sub{color:#555;margin:0 0 12px}
.card{border:1px solid #bbb;border-radius:6px;padding:8px 12px;margin:0 0 10px;page-break-inside:avoid;break-inside:avoid}
.card h2{font-size:15px;margin:0 0 2px}.card small{font-weight:normal;color:#555}
.meta{color:#333;margin:0 0 4px}.cols{display:flex;gap:24px;margin:4px 0}.fam div{margin:1px 0}.notes{color:#333;white-space:pre-wrap}
table{border-collapse:collapse;width:100%;margin-bottom:14px}th,td{border:1px solid #ccc;padding:3px 5px;text-align:left;vertical-align:top}
th{background:#eee}tr{page-break-inside:avoid}
footer{margin-top:14px;font-size:10px;color:#555;border-top:1px solid #ccc;padding-top:4px}
.bar{margin-bottom:10px}.bar button{font-size:14px;padding:6px 12px}
@media print{.bar{display:none}body{margin:0}footer{position:fixed;bottom:0;left:0;right:0;background:#fff}@page{margin:12mm 10mm 16mm}}
</style></head><body>
<div class="bar"><button onclick="window.print()">Print / Save as PDF</button> <button onclick="history.length>1?history.back():window.close()">Back</button></div>
<h1>${h(title)}</h1><p class="sub">${details.length} ${details.length === 1 ? 'person' : 'people'} · printed ${today()}</p>
${table}${cards ? details.map(card).join('\n') : ''}
<footer>${h(PRIVATE_NOTE)}</footer>
<script>window.addEventListener('load',()=>setTimeout(()=>window.print(),300));</script>
</body></html>`;
}
