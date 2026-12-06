/**
 * Import staging + review — the one flow every importer feeds.
 *
 *   upload (.vcf / .xlsx / .csv / roster paste)
 *     → stageImport(): candidates written to <data>/imports/<id>.json, nothing
 *       touches a person record yet
 *     → reviewQueue(): candidates in batches of 25, each matched against the
 *       graph (same email → same phone + same surname → same name)
 *     → decide(): Approve merges into the match (fills EMPTY fields only;
 *       a differing value is recorded as an unresolved conflict, never
 *       overwritten) or creates a new record; Skip is remembered.
 *
 * Decisions are keyed by a content hash of the card, so re-uploading the same
 * contacts file next month does not re-offer what you already skipped.
 * The match is re-run at the moment of approval, so approving two cards for
 * the same person in one batch merges the second into the first (dedupe on
 * approve) instead of creating twins.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { DATA, INVERSE, blankPerson, savePerson, addEdge, personPath, today } from './graph-core.mjs';
import { makeTags, gradeLabel } from './sports-tags.mjs';

export const IMPORTS = join(DATA, 'imports');
const DECISIONS = join(IMPORTS, 'decisions.json');
export const BATCH = 25;

mkdirSync(IMPORTS, { recursive: true });

const slugify = (name) => String(name).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const uniqueSlug = (name) => {
  const base = slugify(name) || 'person';
  let s = base; let n = 2;
  while (existsSync(personPath(s))) s = `${base}-${n++}`;
  return s;
};

const digits = (v) => String(v?.value ?? v ?? '').replace(/\D/g, '');
const last10 = (v) => digits(v).slice(-10);
const lower = (v) => String(v?.value ?? v ?? '').trim().toLowerCase();
const nn = (v) => String(v || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();
const surname = (v) => nn(v).split(' ').pop();
export const looksLikeEmail = (v) => /^[^@\s]+@[^@\s.]+\.[^@\s]{2,}$/.test(String(v?.value ?? v ?? '').trim());
export const looksLikePhone = (v) => digits(v).length >= 7 && digits(v).length <= 15;

/* ── Decisions ─────────────────────────────────────────────────────────── */

export const loadDecisions = () => (existsSync(DECISIONS) ? JSON.parse(readFileSync(DECISIONS, 'utf8')) : {});
function saveDecision(key, value) {
  const all = loadDecisions();
  all[key] = { ...value, at: new Date().toISOString() };
  writeFileSync(DECISIONS, `${JSON.stringify(all, null, 2)}\n`);
  return all[key];
}

/* ── Staging ───────────────────────────────────────────────────────────── */

function candKey(source, c) {
  const basis = [source === 'roster' ? `roster|${c.stint?.teamCode || c.stint?.programCode || ''}` : 'card',
    nn(c.name), ...(c.emails || []).map(lower).sort(), ...(c.phones || []).map(last10).sort(), c.birthday || ''].join('|');
  return `${source === 'roster' ? 'r' : 'c'}:${createHash('sha1').update(basis).digest('hex').slice(0, 16)}`;
}

/**
 * Write an import to disk. `extra` carries roster options.
 * Returns { id, count, duplicates } — duplicates are identical cards within the
 * file, collapsed to one.
 */
export function stageImport({ source, filename, candidates, extra = {} }) {
  const id = `${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}-${randomBytes(3).toString('hex')}`;
  const seen = new Set(); const out = []; let dup = 0;
  for (const c of candidates) {
    c.phones = (c.phones || []).filter(looksLikePhone);
    c.emails = (c.emails || []).filter(looksLikeEmail);
    const key = candKey(source, c);
    if (seen.has(key)) { dup++; continue; }
    seen.add(key);
    out.push({ key, ...c });
  }
  const rec = { id, source, filename: filename || null, created: new Date().toISOString(), extra, candidates: out };
  writeFileSync(join(IMPORTS, `${id}.json`), `${JSON.stringify(rec, null, 2)}\n`);
  return { id, count: out.length, duplicates: dup };
}

const importPath = (id) => {
  if (!/^[0-9a-z-]+$/.test(String(id))) throw new Error('bad import id');
  return join(IMPORTS, `${id}.json`);
};
export const loadImport = (id) => (existsSync(importPath(id)) ? JSON.parse(readFileSync(importPath(id), 'utf8')) : null);

export function listImports() {
  const decided = loadDecisions();
  return readdirSync(IMPORTS).filter((f) => /^\d{14}-[0-9a-f]{6}\.json$/.test(f)).map((f) => {
    const r = JSON.parse(readFileSync(join(IMPORTS, f), 'utf8'));
    return {
      id: r.id, source: r.source, filename: r.filename, created: r.created, count: r.candidates.length,
      pending: r.candidates.filter((c) => !decided[c.key]).length,
      label: r.source === 'roster' ? [r.extra?.team, r.extra?.season].filter(Boolean).join(' · ') : r.filename,
    };
  }).sort((a, b) => b.created.localeCompare(a.created));
}

export function deleteImport(id) {
  const p = importPath(id);
  if (existsSync(p)) unlinkSync(p);
  return { ok: true };
}

/** Slug, alias, or exact display name / nickname. */
export function byName(graph, s) {
  if (!s) return null;
  const hit = graph.resolve(String(s)) || graph.resolve(slugify(s));
  if (hit) return hit;
  return graph.people.find((p) => [p.name, ...(p.nicknames || [])].some((n) => nn(n) === nn(s))) || null;
}

/* ── Matching ──────────────────────────────────────────────────────────── */

/**
 * Who in the graph is this card already? Email is proof. A phone counts only
 * when surnames also agree (shared house/office lines sit on many cards).
 * An exact name or nickname is only a *possible* match: it is returned with
 * `needsChoice: true` and is never merged without the user saying so.
 * Returns {slug,name,why,needsChoice?}|null.
 */
export function findExisting(graph, c) {
  const emails = new Set((c.emails || []).map(lower));
  const phones = new Set((c.phones || []).map(last10).filter((d) => d.length >= 7));
  let byPhone = null; let byName = null;
  for (const p of graph.people) {
    const pc = p.contact || {};
    if ((pc.emails || []).some((e) => emails.has(lower(e)))) return { slug: p.slug, name: p.name, why: 'same email' };
    if (!byPhone && (pc.phones || []).some((x) => phones.has(last10(x))) && surname(p.name) && surname(p.name) === surname(c.name)) byPhone = { slug: p.slug, name: p.name, why: 'same phone + surname' };
    if (!byName && [p.name, ...(p.nicknames || [])].some((n) => nn(n) && nn(n) === nn(c.name))) byName = { slug: p.slug, name: p.name, why: 'same name', needsChoice: true };
  }
  return byPhone || byName;
}

/**
 * What approving would do to an existing record: scalar fields fill only when
 * empty (a differing value becomes a conflict); new phones/emails/addresses
 * are added.
 */
function plan(rec, c) {
  const fills = []; const conflicts = []; const adds = [];
  const scalar = (field, have, want, label) => {
    if (!want) return;
    if (!have) fills.push({ field, label, value: want });
    else if (String(have).trim() !== String(want).trim()) conflicts.push({ field, label, have, value: want });
  };
  scalar('identity.birthday', rec.identity?.birthday, c.birthday, 'birthday');
  scalar('identity.anniversary', rec.identity?.anniversary, c.anniversary, 'anniversary');
  scalar('identity.company', rec.identity?.company, c.company, 'company');
  scalar('identity.title', rec.identity?.title, c.title, 'title');
  scalar('identity.location', rec.identity?.location, c.location, 'location');
  const pc = rec.contact || {};
  const offer = (kind, list, x, same) => {
    if ((list || []).some((y) => same(y, x))) return;
    adds.push({ kind, ...x });
  };
  for (const x of c.phones || []) offer('phone', pc.phones, x, (y, z) => last10(y) === last10(z));
  for (const x of c.emails || []) offer('email', pc.emails, x, (y, z) => lower(y) === lower(z));
  for (const x of c.addresses || []) offer('address', pc.addresses, x, (y, z) => nn(y.value) === nn(z.value));
  return { fills, conflicts, adds };
}

/* ── Review queue ──────────────────────────────────────────────────────── */

export function reviewQueue(graph, id, batchN) {
  const imp = loadImport(id);
  if (!imp) return { error: 'no such import', status: 404 };
  const decided = loadDecisions();
  const batches = [];
  for (let i = 0; i < imp.candidates.length; i += BATCH) {
    const keys = imp.candidates.slice(i, i + BATCH).map((c) => c.key);
    batches.push({ n: batches.length + 1, size: keys.length, pending: keys.filter((k) => !decided[k]).length });
  }
  const want = Number(batchN) || (batches.find((b) => b.pending)?.n ?? 1);
  const slice = imp.candidates.slice((want - 1) * BATCH, want * BATCH);
  const cards = slice.map((c) => {
    const decision = decided[c.key] || null;
    const existing = decision ? null : findExisting(graph, c);
    const rec = existing ? graph.resolve(existing.slug) : null;
    return {
      ...c, decision, existing,
      plan: rec ? plan(rec, c) : null,
    };
  });
  return {
    id: imp.id, source: imp.source, filename: imp.filename, created: imp.created, extra: imp.extra,
    total: imp.candidates.length,
    pending: imp.candidates.filter((c) => !decided[c.key]).length,
    batches, batch: want, cards,
  };
}

/* ── Approve / skip ────────────────────────────────────────────────────── */

const readRec = (slug) => JSON.parse(readFileSync(personPath(slug), 'utf8'));

function applySports(rec, c) {
  if (!c.stint) return;
  rec.sports ||= { tags: [], stints: [] };
  const k = c.stint.teamCode || c.stint.programCode;
  if (!rec.sports.stints.some((x) => (x.teamCode || x.programCode) === k)) rec.sports.stints.push(c.stint);
  for (const t of [c.stint.programTag, c.stint.teamTag]) if (t && !rec.sports.tags.includes(t)) rec.sports.tags.push(t);
  const s = c.stint;
  const text = `${s.sport[0].toUpperCase()}${s.sport.slice(1)}${s.team ? ` — ${s.team}` : ''}${s.league ? ` (${s.league})` : ''}, ${s.season}${s.jersey ? ` · #${s.jersey}` : ''}`;
  rec.facts ||= [];
  if (!rec.facts.some((f) => f.fact === text)) {
    rec.facts.push({ id: `${rec.slug}-roster-${rec.facts.length + 1}`, fact: text, category: 'activity', timestamp: today(), source: 'roster paste, approved in review', status: 'active', supersededBy: null });
  }
}

/**
 * Approve one candidate. `opts.contacts` (array of values) limits which
 * phones/emails/addresses/birthday are taken; omitted = take all.
 * `opts.newRecord` forces a new person even if a match exists.
 * `opts.merge` confirms a name-only "possible match" (or `opts.into` names one).
 * A name-only match with neither choice throws `needsChoice` — never auto-merged.
 */
export function approve(graph, imp, c, opts = {}) {
  const wanted = Array.isArray(opts.contacts) ? new Set(opts.contacts) : null;
  const ok = (v) => !wanted || wanted.has(v);
  const name = String(opts.name || c.name).trim();
  const srcLabel = `${imp.source === 'vcf' ? 'contacts file' : imp.source === 'sheet' ? 'spreadsheet' : 'roster'}${imp.filename ? ` ${imp.filename}` : ''}, approved ${today()}`;

  // Re-match now: an earlier approval in this same batch may have created them.
  const into = opts.newRecord ? null : (opts.into ? graph.resolve(opts.into) : null) || (() => {
    const m = findExisting(graph, { ...c, name });
    if (m?.needsChoice && !opts.merge) {
      throw Object.assign(new Error(`Possible match: ${m.name} — same person? Choose Merge or New person.`), { bad: true, needsChoice: true, match: m });
    }
    return m ? graph.resolve(m.slug) : null;
  })();

  let rec; let merged = false; const added = []; const conflicts = [];
  if (into) {
    merged = true;
    rec = readRec(into.slug);
    const pl = plan(rec, c);
    for (const f of pl.fills) {
      if ((f.field === 'identity.birthday' || f.field === 'identity.anniversary') && !ok(f.value)) continue;
      rec.identity[f.field.split('.')[1]] = f.value; added.push(f.label);
    }
    for (const x of pl.conflicts) {
      rec.conflicts ||= [];
      if (rec.conflicts.some((k) => k.field === x.field && !k.resolved && k.values.some((v) => v.value === x.value))) continue;
      rec.conflicts.push({ field: x.field, values: [{ value: x.have, source: 'existing record' }, { value: x.value, source: srcLabel }], resolved: false });
      conflicts.push(x.label);
    }
    for (const a of pl.adds) {
      if (!ok(a.value)) continue;
      const list = rec.contact[a.kind === 'phone' ? 'phones' : a.kind === 'email' ? 'emails' : 'addresses'];
      list.push({ value: a.value, label: a.label || 'other', ...(list.length ? {} : { primary: true }) });
      added.push(a.value);
    }
    if (nn(name) !== nn(rec.name) && !(rec.nicknames || []).some((n) => nn(n) === nn(name))) (rec.nicknames ||= []).push(name);
  } else {
    rec = blankPerson(uniqueSlug(name), name, {
      facet: c.facet || 'personal',
      tier: c.tier || (imp.source === 'roster' ? 'active' : 'periphery'),
    });
    for (const x of c.phones || []) if (ok(x.value)) rec.contact.phones.push({ value: x.value, label: x.label || 'mobile', ...(rec.contact.phones.length ? {} : { primary: true }) });
    for (const x of c.emails || []) if (ok(x.value)) rec.contact.emails.push({ value: x.value, label: x.label || 'other', ...(rec.contact.emails.length ? {} : { primary: true }) });
    for (const x of c.addresses || []) if (ok(x.value)) rec.contact.addresses.push({ value: x.value, label: x.label || 'home', ...(rec.contact.addresses.length ? {} : { primary: true }) });
    if (c.birthday && ok(c.birthday)) { rec.identity.birthday = c.birthday; rec.schmooze.specialDates.birthday = c.birthday; }
    if (c.anniversary) rec.identity.anniversary = c.anniversary;
    rec.identity.company = c.company || null;
    rec.identity.title = c.title || null;
    rec.identity.location = c.location || null;
    rec.nicknames = [...(c.nicknames || [])];
  }
  for (const k of ['hobbies', 'interests']) for (const v of c[k] || []) if (!rec.personalContext[k].includes(v)) rec.personalContext[k].push(v);
  for (const n of c.notes || []) if (!(rec.notes || '').includes(n)) rec.notes = [rec.notes, n].filter(Boolean).join('\n');
  for (const f of c.facts || []) {
    if ((rec.facts || []).some((x) => x.fact === f)) continue;
    rec.facts.push({ id: `${rec.slug}-${rec.facts.length + 1}`, fact: f, category: 'note', timestamp: today(), source: srcLabel, status: 'active', supersededBy: null });
  }
  applySports(rec, c);
  rec.provenance.sources = [...new Set([...(rec.provenance.sources || []), srcLabel.replace(/, approved .*/, '')])];
  rec.provenance.lastEnriched = today();
  savePerson(rec);
  // keep the in-memory graph current so later approvals in this request dedupe against it
  if (!merged) { graph.people.push(rec); graph.bySlug?.set(rec.slug, rec); } else {
    const i = graph.people.findIndex((p) => p.slug === rec.slug); if (i >= 0) graph.people[i] = rec; graph.bySlug?.set(rec.slug, rec);
  }

  // Roster: link to the focus person on this team. teammate-of, never friend-of.
  const stored = [];
  const focus = imp.extra?.focus;
  if (imp.source === 'roster' && focus && c.stint?.teamTag && focus !== rec.slug && existsSync(personPath(focus))) {
    const f = readRec(focus);
    applySports(f, { stint: { ...c.stint, jersey: null, role: 'player' } });
    savePerson(f);
    const r = addEdge(focus, 'teammate-of', rec.slug, { confidence: 'high' });
    stored.push(`${r.from} ${r.rel} ${r.to}`);
  }
  for (const l of Array.isArray(opts.edges) ? opts.edges : []) {
    const t = byName(graph, l.target);
    if (!INVERSE[l.rel] || !t || t.slug === rec.slug) continue;
    const r = addEdge(rec.slug, l.rel, t.slug, { confidence: 'high' });
    stored.push(`${r.from} ${r.rel} ${r.to}`);
  }
  return { slug: rec.slug, merged, added, conflicts, stored };
}

export function decide(graph, body) {
  const imp = loadImport(body.importId);
  if (!imp) throw Object.assign(new Error('no such import'), { bad: true });
  const decided = loadDecisions();
  const keys = body.batch
    ? imp.candidates.slice((body.batch - 1) * BATCH, body.batch * BATCH).map((c) => c.key).filter((k) => !decided[k])
    : [String(body.key || '')];
  const results = [];
  for (const key of keys) {
    const c = imp.candidates.find((x) => x.key === key);
    if (!c) throw Object.assign(new Error(`"${key}" is not in this import`), { bad: true });
    if (body.answer !== 'yes') { results.push({ key, decision: saveDecision(key, { answer: 'skip', name: c.name }) }); continue; }
    let r;
    try { r = approve(graph, imp, c, body.batch ? {} : body); } catch (e) {
      // Approve-all leaves "possible match" cards pending for a one-by-one choice.
      if (e.needsChoice && body.batch) { results.push({ key, needsChoice: true, match: e.match }); continue; }
      throw e;
    }
    results.push({ key, ...r, decision: saveDecision(key, { answer: 'yes', slug: r.slug, merged: r.merged }) });
  }
  return { ok: true, results };
}

/* ── Roster paste ──────────────────────────────────────────────────────── */

const ord = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th')}`;

/**
 * Lines like "First Last 12", "#12 First Last", "12 - First Last", "Last, First 12".
 * Returns { players:[{name,jersey}], skipped:[line] }.
 */
export function parseRosterLines(text) {
  const players = []; const skipped = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    let line = raw.replace(/\t/g, ' ').trim();
    if (!line) continue;
    let jersey = null; let m;
    if ((m = /^#?(\d{1,3})\s*[-.)]?\s+(.+)$/.exec(line))) { jersey = m[1]; line = m[2]; }
    else if ((m = /^(.+?)\s*[-,]?\s*#?(\d{1,3})$/.exec(line))) { jersey = m[2]; line = m[1]; }
    line = line.replace(/\s+/g, ' ').trim();
    if ((m = /^([^,]+),\s*(.+)$/.exec(line))) line = `${m[2]} ${m[1]}`;
    if (!/[a-z]/i.test(line) || line.split(' ').length < 1 || line.length > 60) { skipped.push(raw); continue; }
    players.push({ name: line, jersey });
  }
  return { players, skipped };
}

/** Build roster candidates; same tags for everyone, jersey per player. */
export function rosterCandidates({ text, sport, league, team, season, grade, role = 'player' }) {
  const { players, skipped } = parseRosterLines(text);
  if (!players.length) throw Object.assign(new Error('no names found — one player per line, e.g. "Sam Rivera 12"'), { bad: true });
  const g = String(grade || '').trim();
  const gradeSuffix = g && !gradeLabel(team || '') ? (/^u\d+$/i.test(g) ? ` ${g.toUpperCase()}` : /^\d+$/.test(g) ? ` ${ord(+g)} grade` : '') : '';
  const probe = makeTags({ sport, league, season, team: team ? `${team}${gradeSuffix}` : (gradeSuffix.trim() || null), date: today() });
  if (!probe) throw Object.assign(new Error('pick a known sport and a season like "Fall 2026"'), { bad: true });
  const candidates = players.map((p) => {
    const t = makeTags({ sport, league, season, team: team ? `${team}${gradeSuffix}` : (gradeSuffix.trim() || null), date: today(), role, jersey: p.jersey });
    const stint = { ...t.stint, team: team || null, programTag: t.programTag, teamTag: t.teamTag, programCode: t.programCode, teamCode: t.teamCode };
    return { uid: null, name: p.name, nicknames: [], phones: [], emails: [], addresses: [], birthday: null, anniversary: null, company: null, title: null, location: null, notes: [], facet: 'personal', tier: 'active', hobbies: [], interests: [], stint };
  });
  return { candidates, skipped, programTag: probe.programTag, teamTag: probe.teamTag };
}
