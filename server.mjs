#!/usr/bin/env node
/**
 * People Graph — standalone server. Zero dependencies, Node 20+.
 *
 *   node server.mjs                       # http://127.0.0.1:8430
 *   node server.mjs --port 9000 --host 127.0.0.1
 *   PG_DATA=D:\people-data node server.mjs
 *
 * Binds to 127.0.0.1 by default: only this computer can open it. To reach it
 * from a phone on the same Wi-Fi, set "host" in data/settings.json to this
 * computer's LAN address AND set a password first (see README).
 *
 * The files under <data>/people/ are the source of truth; every request
 * re-reads them, so editing a person.json by hand is safe.
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync, readdirSync, rmSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import {
  index, INVERSE, isSymmetric, blankPerson, savePerson, addEdge,
  removeEdge, personPath, today, DATA,
} from './lib/graph-core.mjs';
import { FORMATS, exportFilename, printHtml, toXlsx, toCsv } from './lib/export.mjs';
import { loadSettings, saveSettings, publicSettings } from './lib/settings.mjs';
import {
  hashPassword, verifyPassword, newSession, endSession, endAllSessions, cookieToken, isAuthed,
  sessionCookie, lockedFor, noteFailure, clearFailures, newRecoveryCode, verifyRecoveryCode,
} from './lib/auth.mjs';
import { parseVcf, parseCsv, parseXlsx, rowsToCandidates } from './lib/parse.mjs';
import {
  stageImport, listImports, reviewQueue, decide, deleteImport, rosterCandidates, uniqueSlug,
} from './lib/staging.mjs';
import { SPORTS } from './lib/sports-tags.mjs';
import { DEMO } from './lib/demo.mjs';
import { setPhoto, photoFile, MAX_BYTES as PHOTO_MAX } from './lib/photo-store.mjs';

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
};

const PUBLIC = join(import.meta.dirname, 'public');
const boot = loadSettings();
const PORT = Number(argOf('port', process.env.PORT || boot.port || 8430));
const HOST = argOf('host', process.env.HOST || boot.host || '127.0.0.1');

if ((HOST === '0.0.0.0' || HOST === '::') && !boot.auth?.hash && !process.env.PG_ALLOW_OPEN) {
  console.error('Refusing to listen on every network interface without a password.\nSet a password in Settings first (or bind 127.0.0.1).');
  process.exit(1);
}

/* ── Shaping the graph for the UI ───────────────────────────────────────── */

/**
 * Group a person's edges the way a human thinks about a household, rather than
 * dumping raw `rel` strings. This grouping is the whole point of the person
 * view: the person view shows the household with parents and siblings.
 */
const GROUPS = [
  { key: 'spouse', label: 'Partner', rels: ['spouse-of'] },
  { key: 'formerSpouse', label: 'Former partner', rels: ['former-spouse-of'] },
  { key: 'parents', label: 'Parents', rels: ['child-of'] },
  { key: 'stepParents', label: 'Step-parents', rels: ['step-child-of'] },
  { key: 'children', label: 'Children', rels: ['parent-of'] },
  { key: 'stepChildren', label: 'Step-children', rels: ['step-parent-of'] },
  { key: 'siblings', label: 'Siblings', rels: ['sibling-of'] },
  { key: 'stepSiblings', label: 'Step-siblings', rels: ['step-sibling-of'] },
  { key: 'grandparents', label: 'Grandparents', rels: ['grandchild-of'] },
  { key: 'grandchildren', label: 'Grandchildren', rels: ['grandparent-of'] },
  { key: 'auntsUncles', label: 'Aunts & uncles', rels: ['niece-nephew-of'] },
  { key: 'niecesNephews', label: 'Nieces & nephews', rels: ['aunt-uncle-of'] },
  { key: 'friends', label: 'Friends', rels: ['friend-of'] },
  { key: 'teammates', label: 'Teammates', rels: ['teammate-of'] },
  { key: 'classmates', label: 'Classmates', rels: ['classmate-of'] },
  { key: 'colleagues', label: 'Colleagues', rels: ['colleague-of'] },
  { key: 'manager', label: 'Reports to', rels: ['reports-to'] },
  { key: 'reports', label: 'Manages', rels: ['manager-of'] },
];

const age = (iso) => {
  if (!iso || iso.startsWith('--')) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(+d)) return null;
  const now = new Date();
  let a = now.getUTCFullYear() - d.getUTCFullYear();
  const m = now.getUTCMonth() - d.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < d.getUTCDate())) a--;
  return a;
};

function daysUntil(iso) {
  if (!iso) return null;
  const [, mm, dd] = iso.startsWith('--') ? [null, ...iso.slice(2).split('-')] : iso.split('-');
  const today = new Date();
  let next = new Date(Date.UTC(today.getUTCFullYear(), +mm - 1, +dd));
  const midnight = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  if (next < midnight) next = new Date(Date.UTC(today.getUTCFullYear() + 1, +mm - 1, +dd));
  return Math.round((next - midnight) / 86400000);
}

function summary(p) {
  return {
    slug: p.slug,
    name: p.name,
    nicknames: p.nicknames || [],
    facet: p.classification?.facet || 'unclassified',
    tier: p.classification?.tier || 'periphery',
    isFamily: !!p.classification?.isFamily,
    title: p.identity?.title || null,
    company: p.identity?.company || null,
    location: p.identity?.location || null,
    birthday: p.identity?.birthday || null,
    age: age(p.identity?.birthday),
    deceased: p.identity?.deceased || null,
    sports: p.sports?.tags || [],
    tags: p.tags || [],
    photo: p.identity?.photo?.file ? `/api/person/${encodeURIComponent(p.slug)}/photo?v=${p.identity.photo.hash || ''}` : null,
    hasConflict: (p.conflicts || []).some((c) => !c.resolved),
    factCount: (p.facts || []).filter((f) => f.status !== 'superseded').length,
  };
}

function detail(graph, p) {
  const { adj, resolve } = graph;
  const edges = adj.get(p.slug) || [];
  const byRel = new Map();
  for (const e of edges) {
    if (!byRel.has(e.rel)) byRel.set(e.rel, []);
    const t = resolve(e.target);
    byRel.get(e.rel).push({
      slug: t?.slug || e.target,
      name: t?.name || e.target,
      birthday: t?.identity?.birthday || null,
      age: age(t?.identity?.birthday),
      deceased: t?.identity?.deceased || null,
      missing: !t,
      confidence: e.confidence || 'high',
    });
  }
  const household = [];
  const claimed = new Set();
  for (const g of GROUPS) {
    const members = [];
    for (const rel of g.rels) {
      for (const m of byRel.get(rel) || []) {
        if (claimed.has(`${g.key}|${m.slug}`)) continue;
        claimed.add(`${g.key}|${m.slug}`);
        members.push(m);
      }
    }
    if (members.length) {
      members.sort((a, b) => a.name.localeCompare(b.name));
      household.push({ key: g.key, label: g.label, members });
    }
  }
  // Anything the grouping did not cover still has to show up somewhere.
  const covered = new Set(GROUPS.flatMap((g) => g.rels));
  const other = [];
  for (const [rel, members] of byRel) if (!covered.has(rel)) other.push({ rel, members });

  /*
   * Two-hop kin the graph implies but does not store. Parent-of-a-parent IS a
   * grandparent — that is deduction from recorded edges, not a guess, so it is
   * safe to show. Marked `derived` so the UI can say where it came from.
   */
  const targets = (slug, rel) => (adj.get(slug) || []).filter((e) => e.rel === rel).map((e) => e.target);
  const already = new Set(household.flatMap((g) => g.members.map((m) => m.slug)));
  already.add(p.slug);

  const derive = (key, label, slugs) => {
    const members = [...new Set(slugs)]
      .filter((s) => s !== p.slug && !already.has(s))
      .map((s) => {
        const t = resolve(s);
        return t ? { slug: t.slug, name: t.name, birthday: t.identity?.birthday || null, age: age(t.identity?.birthday), deceased: t.identity?.deceased || null, derived: true } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name));
    if (members.length) {
      for (const m of members) already.add(m.slug);
      household.push({ key, label, members, derived: true });
    }
  };

  const parents = targets(p.slug, 'child-of');
  const siblings = targets(p.slug, 'sibling-of');
  derive('grandparentsDerived', 'Grandparents', parents.flatMap((x) => targets(x, 'child-of')));
  derive('auntsUnclesDerived', 'Aunts & uncles', parents.flatMap((x) => targets(x, 'sibling-of')));
  derive('cousinsDerived', 'Cousins',
    parents.flatMap((x) => targets(x, 'sibling-of')).flatMap((a) => targets(a, 'parent-of')));
  derive('niblingsDerived', 'Nieces & nephews', siblings.flatMap((s) => targets(s, 'parent-of')));
  derive('grandchildrenDerived', 'Grandchildren',
    targets(p.slug, 'parent-of').flatMap((c) => targets(c, 'parent-of')));

  const facts = (p.facts || []).filter((f) => f.status !== 'superseded');
  const byCategory = {};
  for (const f of facts) (byCategory[f.category || 'other'] ||= []).push(f);

  return {
    ...summary(p),
    aliases: p.aliases || [],
    anniversary: p.identity?.anniversary || null,
    emails: p.contact?.emails || [],
    phones: p.contact?.phones || [],
    addresses: p.contact?.addresses || [],
    linkedin: p.contact?.linkedin || null,
    household,
    otherEdges: other,
    personalContext: p.personalContext || {},
    talkAbout: p.schmooze?.personalPreferences?.favoriteTopics || [],
    feelSpecial: p.schmooze?.thingsThatMakeThemFeelSpecial || [],
    factsByCategory: byCategory,
    supersededCount: (p.facts || []).length - facts.length,
    conflicts: p.conflicts || [],
    provenance: p.provenance || {},
    notes: p.notes || '',
    lastUpdated: p.lastUpdated || null,
  };
}

/* ── API ────────────────────────────────────────────────────────────────── */

const norm = (s) => (s || '').toLowerCase();

/**
 * The one definition of the people-list filter. /api/people, exports and print
 * all call this, so a list on screen and its export can never disagree.
 */
function filterPeople(people, qs) {
  const q = norm(qs.get('q'));
  const facet = qs.get('facet');
  const tier = qs.get('tier');
  const includeDeceased = qs.get('deceased') === '1';
  let rows = people;
  if (!includeDeceased) rows = rows.filter((p) => !p.identity?.deceased);
  if (facet && facet !== 'all') rows = rows.filter((p) => p.classification?.facet === facet);
  if (tier && tier !== 'all') rows = rows.filter((p) => p.classification?.tier === tier);
  const tag = qs.get('tag');
  if (tag && tag !== 'all') rows = rows.filter((p) => (p.tags || []).includes(tag));
  if (q) {
    // Every word must appear somewhere (any order): name, nicknames, company,
    // title, location, notes, facts, emails, addresses, sports tags, phones (digits-only).
    const terms = q.split(/\s+/).filter(Boolean);
    const digits = (s) => String(s || '').replace(/\D/g, '');
    rows = rows.filter((p) => {
      const c = p.contact || {};
      const hay = norm([
        p.name, p.slug, ...(p.nicknames || []), ...(p.aliases || []),
        p.identity?.company, p.identity?.title, p.identity?.location, p.notes,
        ...(p.facts || []).map((f) => f.fact),
        ...(c.emails || []).map((e) => e.value),
        ...(c.addresses || []).map((a) => a.value),
        ...(c.phones || []).map((ph) => ph.value),
        ...(p.sports?.tags || []),
        ...(p.tags || []),
        ...(p.sports?.stints || []).flatMap((st) => Object.values(st || {})),
      ].filter((x) => typeof x === 'string').join(' \n '));
      const phoneDigits = (c.phones || []).map((ph) => digits(ph.value)).join(' ');
      return terms.every((t) => hay.includes(t) ||
        (digits(t).length >= 3 && digits(t) === t.replace(/[\s().+-]/g, '') && phoneDigits.includes(digits(t))));
    });
  }
  const TIERS = ['inner', 'close', 'active', 'periphery', 'dormant'];
  rows.sort((a, b) =>
    TIERS.indexOf(a.classification?.tier) - TIERS.indexOf(b.classification?.tier) ||
    a.name.localeCompare(b.name));
  return rows;
}


/* ── Read API ───────────────────────────────────────────────────────────── */

function handleApi(url) {
  const graph = index();                       // re-read on every request: files are truth
  const { people, adj, resolve } = graph;
  const path = url.pathname;
  const qs = url.searchParams;
  const settings = loadSettings();

  if (path === '/api/settings') {
    const s = publicSettings(settings);
    return { ...s, owner: settings.ownerSlug ? { slug: settings.ownerSlug, name: graph.nameOf(settings.ownerSlug) } : null,
      focus: (settings.focusPeople || []).map((slug) => ({ slug, name: graph.nameOf(slug) })).filter((f) => f.name),
      sports: Object.keys(SPORTS), demoLoaded: people.some((p) => p.provenance?.demo) };
  }

  if (path === '/api/tags') {
    const tags = new Map();
    for (const p of people) for (const t of p.tags || []) tags.set(t, (tags.get(t) || 0) + 1);
    return { tags: [...tags].map(([tag, count]) => ({ tag, count })).sort((x, y) => x.tag.localeCompare(y.tag)) };
  }

  if (path === '/api/stats') {
    const living = people.filter((p) => !p.identity?.deceased);
    const withBirthday = living.filter((p) => p.identity?.birthday);
    const focus = settings.focusPeople || [];
    const focusFriends = people.filter((p) =>
      (adj.get(p.slug) || []).some((e) => ['friend-of', 'teammate-of'].includes(e.rel) && focus.includes(e.target)));
    return {
      people: people.length,
      living: living.length,
      deceased: people.length - living.length,
      edges: people.reduce((n, p) => n + (p.edges?.length || 0), 0),
      facts: people.reduce((n, p) => n + (p.facts?.length || 0), 0),
      withBirthday: withBirthday.length,
      withContact: people.filter((p) => p.contact?.phones?.length || p.contact?.emails?.length).length,
      noEdges: people.filter((p) => !(adj.get(p.slug) || []).length).length,
      openConflicts: people.reduce((n, p) => n + (p.conflicts || []).filter((c) => !c.resolved).length, 0),
      focusFriends: focusFriends.length,
      focusNames: focus.map((s) => graph.nameOf(s)).filter(Boolean),
    };
  }

  if (path === '/api/people') {
    const rows = filterPeople(people, qs);
    return { count: rows.length, people: rows.map(summary) };
  }

  if (path.startsWith('/api/person/')) {
    const slug = decodeURIComponent(path.slice('/api/person/'.length));
    const p = resolve(slug);
    if (!p) return { error: `no record for "${slug}"`, status: 404 };
    return detail(graph, p);
  }

  if (path === '/api/birthdays') {
    const days = Number(qs.get('days') || 30);
    const rows = [];
    for (const p of people) {
      if (p.identity?.deceased || p.classification?.tier === 'dormant') continue;
      const bd = p.identity?.birthday;
      if (!bd) continue;
      const until = daysUntil(bd);
      if (until === null || until > days) continue;
      const a = age(bd);
      rows.push({ ...summary(p), until, turning: a === null ? null : a + 1 });
    }
    rows.sort((a, b) => a.until - b.until);
    return { days, count: rows.length, birthdays: rows };
  }

  if (path === '/api/gaps') {
    const gap = (label, rows, why) => ({ label, why, count: rows.length, people: rows.map(summary) });
    const relevant = people.filter((p) =>
      !p.identity?.deceased && p.classification?.tier !== 'dormant');
    return {
      gaps: [
        gap('Unresolved conflicts', people.filter((p) => (p.conflicts || []).some((c) => !c.resolved)),
          'Two sources disagree. Nothing was guessed — pick the right one.'),
        gap('No relationships recorded', relevant.filter((p) => !(adj.get(p.slug) || []).length),
          'Floating records. Connecting them is what makes the graph useful.'),
        gap('No birthday', relevant.filter((p) => !p.identity?.birthday), 'Birthdays drive the 30-day list.'),
        gap('No phone or email', relevant.filter((p) => !(p.contact?.phones?.length || p.contact?.emails?.length)), 'Cannot reach them.'),
        gap('No address', relevant.filter((p) => !p.contact?.addresses?.length), 'Needed for the household view.'),
        gap('No hobbies or interests', relevant.filter((p) =>
          !(p.personalContext?.hobbies?.length || p.personalContext?.interests?.length)),
          'The details that help you be a better friend.'),
      ],
    };
  }

  if (path === '/api/vocab') {
    return { rels: Object.keys(INVERSE).sort(), inverse: INVERSE, symmetric: Object.keys(INVERSE).filter(isSymmetric) };
  }

  if (path === '/api/completeness') return completenessReport(graph);

  if (path === '/api/imports') return { imports: listImports() };
  const im = path.match(/^\/api\/import\/([0-9a-z-]+)$/);
  if (im) return reviewQueue(graph, im[1], qs.get('batch'));

  return { error: 'unknown endpoint', status: 404 };
}

/* ── Writes ─────────────────────────────────────────────────────────────── */

const slugify = (name) => String(name).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const ISO_FULL = /^\d{4}-\d{2}-\d{2}$/;
const ISO_NOYEAR = /^--\d{2}-\d{2}$/;
const FACETS = ['personal', 'professional', 'unclassified'];
const TIERS = ['inner', 'close', 'active', 'periphery', 'dormant'];

class BadRequest extends Error {}
const bad = (m) => { throw new BadRequest(m); };

function checkDate(v, field) {
  if (v === null || v === '' || v === undefined) return null;
  if (!ISO_FULL.test(v) && !ISO_NOYEAR.test(v)) bad(`${field} must be yyyy-mm-dd or --mm-dd`);
  return v;
}

/** Create a person record with a unique slug. */
function createPerson(name, { facet = 'personal', tier = 'active', birthday = null, source = 'entered in the dashboard', notes = '' } = {}) {
  const n = String(name || '').trim();
  if (!n) bad('name is required');
  const p = blankPerson(uniqueSlug(n), n, { facet: FACETS.includes(facet) ? facet : 'personal', tier: TIERS.includes(tier) ? tier : 'active' });
  if (birthday) p.identity.birthday = checkDate(birthday, 'birthday');
  p.provenance.sources = [source];
  if (notes) p.notes = notes;
  savePerson(p);
  return p;
}

/** Find an existing record by slug or exact (case-insensitive) name. */
function resolvePerson(graph, name) {
  if (!name) return null;
  const direct = graph.resolve(name) || graph.resolve(slugify(name));
  if (direct) return direct;
  const l = String(name).trim().toLowerCase();
  return graph.people.find((p) => p.name.toLowerCase() === l) || null;
}

/**
 * Quick-add relations, phrased from the new person's side:
 *   parent  → the other person is this person's parent
 *   child   → the other person is this person's child
 *   sibling / spouse / friend / colleague / teammate → symmetric
 */
const QUICK_REL = {
  parent: (me, other) => [other, 'parent-of', me],
  child: (me, other) => [me, 'parent-of', other],
  sibling: (me, other) => [me, 'sibling-of', other],
  spouse: (me, other) => [me, 'spouse-of', other],
  friend: (me, other) => [me, 'friend-of', other],
  colleague: (me, other) => [me, 'colleague-of', other],
  teammate: (me, other) => [me, 'teammate-of', other],
  grandparent: (me, other) => [other, 'grandparent-of', me],
  'aunt-uncle': (me, other) => [other, 'aunt-uncle-of', me],
};

function linkQuick(graph, mySlug, relations, myFacet) {
  const stored = []; const created = [];
  for (const r of relations || []) {
    const fn = QUICK_REL[r.rel];
    const nm = String(r.name || r.target || '').trim();
    if (!fn || !nm) continue;
    let other = r.target ? graph.resolve(r.target) : resolvePerson(graph, nm);
    if (!other) {
      other = createPerson(nm, { facet: myFacet || 'personal', tier: 'active', notes: `Created as ${r.rel} of ${graph.nameOf(mySlug) || mySlug}.` });
      graph.people.push(other); graph.bySlug.set(other.slug, other);
      created.push(other.slug);
    }
    if (other.slug === mySlug) continue;
    const [a, rel, b] = fn(mySlug, other.slug);
    const e = addEdge(a, rel, b, { confidence: 'high' });
    stored.push(`${e.from} ${e.rel} ${e.to}`);
  }
  return { stored, created };
}

function decodeUpload(body) {
  const b64 = String(body.data || '');
  if (!b64) bad('no file content');
  const buf = Buffer.from(b64.replace(/^data:[^,]*,/, ''), 'base64');
  if (!buf.length) bad('empty file');
  return buf;
}

function handleWrite(method, url, body, ctx) {
  const path = url.pathname;
  const graph = index();
  const settings = loadSettings();

  /* First run: owner + focus people. Only while unconfigured. */
  if (method === 'POST' && path === '/api/setup') {
    if (settings.configured) bad('already set up — use Settings');
    const ownerName = String(body.ownerName || '').trim();
    if (!ownerName) bad('your name is required');
    const owner = resolvePerson(graph, ownerName) || createPerson(ownerName, { tier: 'inner', birthday: body.ownerBirthday || null, source: 'first-run setup' });
    const ownerRec = JSON.parse(readFileSync(personPath(owner.slug), 'utf8'));
    ownerRec.classification.isFamily = true; ownerRec.classification.tier = 'inner'; savePerson(ownerRec);
    const focus = [];
    for (const f of Array.isArray(body.focus) ? body.focus : []) {
      const nm = String(f.name || '').trim();
      if (!nm) continue;
      const p = resolvePerson(index(), nm) || createPerson(nm, { tier: 'inner', birthday: f.birthday || null, source: 'first-run setup' });
      const rec = JSON.parse(readFileSync(personPath(p.slug), 'utf8'));
      rec.classification.isFamily = f.rel === 'child' || f.rel === 'spouse' || f.rel === 'family'; savePerson(rec);
      if (f.rel === 'child') addEdge(owner.slug, 'parent-of', p.slug);
      else if (f.rel === 'spouse') addEdge(owner.slug, 'spouse-of', p.slug);
      else if (f.rel === 'friend') addEdge(owner.slug, 'friend-of', p.slug);
      focus.push(p.slug);
    }
    // Children of the same parent are siblings — recorded, not guessed.
    const kids = (Array.isArray(body.focus) ? body.focus : []).map((f, i) => (f.rel === 'child' ? focus[i] : null)).filter(Boolean);
    for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) addEdge(kids[i], 'sibling-of', kids[j]);
    const patch = {
      ownerSlug: owner.slug, focusPeople: focus, householdName: String(body.householdName || '').trim(),
      sessionMode: body.sessionMode === 'restart' ? 'restart' : 'persist',
    };
    if (String(body.appName || '').trim()) patch.appName = String(body.appName).trim().slice(0, 40);
    let recoveryCode;
    if (body.password) {
      if (String(body.password).length < 8) bad('password must be at least 8 characters');
      patch.auth = hashPassword(body.password);
      const rc = newRecoveryCode(); patch.recovery = rc.stored; recoveryCode = rc.code;
    }
    const saved = saveSettings(patch);
    if (patch.auth) ctx.setCookie(newSession(saved));
    return { ok: true, owner: owner.slug, focus, ...(recoveryCode ? { recoveryCode } : {}) };
  }

  if (method === 'POST' && path === '/api/settings') {
    const patch = {};
    if ('householdName' in body) patch.householdName = String(body.householdName || '').trim();
    if ('ownerSlug' in body) { const p = graph.resolve(body.ownerSlug); if (!p) bad('owner must be an existing person'); patch.ownerSlug = p.slug; }
    if ('focusPeople' in body) {
      patch.focusPeople = (body.focusPeople || []).map((s) => graph.resolve(s)?.slug || bad(`no record for "${s}"`));
    }
    if ('appName' in body) patch.appName = String(body.appName || '').trim().slice(0, 40) || 'People Graph';
    if ('sessionMode' in body) {
      if (!['persist', 'restart'].includes(body.sessionMode)) bad('sessionMode must be persist|restart');
      patch.sessionMode = body.sessionMode;
    }
    if ('leagues' in body) patch.leagues = (body.leagues || []).filter((l) => l?.name).map((l) => ({ name: String(l.name).trim(), code: String(l.code || '').trim() || null }));
    let recoveryCode;
    if ('password' in body || 'removePassword' in body || body.newRecoveryCode) {
      if (settings.auth?.hash && !verifyPassword(body.currentPassword || '', settings.auth)) bad('current password is wrong');
      if (body.removePassword) {
        if ((settings.host || '127.0.0.1') !== '127.0.0.1' && settings.host !== 'localhost') bad('cannot remove the password while listening beyond this computer');
        patch.auth = null; patch.recovery = null;
      } else if ('password' in body) {
        if (String(body.password || '').length < 8) bad('password must be at least 8 characters');
        patch.auth = hashPassword(body.password);
      } else if (!settings.auth?.hash) bad('set a password first');
      if (!body.removePassword) { const rc = newRecoveryCode(); patch.recovery = rc.stored; recoveryCode = rc.code; }
    }
    if (!Object.keys(patch).length) bad('nothing to update');
    const saved = saveSettings(patch);
    // New password or a different session mode: start clean, keep this browser signed in.
    if ('auth' in patch || ('sessionMode' in patch && patch.sessionMode !== settings.sessionMode)) {
      endAllSessions();
      if (saved.auth?.hash) ctx.setCookie(newSession(saved));
    }
    return { ok: true, updated: Object.keys(patch).filter((k) => k !== 'recovery'), ...(recoveryCode ? { recoveryCode } : {}) };
  }

  /* Demo data: clearly fictional, tagged provenance.demo, removable in one click. */
  if (method === 'POST' && path === '/api/demo') {
    if (graph.people.some((p) => p.provenance?.demo)) bad('demo data is already loaded');
    const slugs = {};
    for (const d of DEMO.people) {
      const p = blankPerson(uniqueSlug(d.name), d.name, { facet: d.facet || 'personal', tier: d.tier || 'active' });
      Object.assign(p.identity, d.identity || {});
      if (d.phones) p.contact.phones = d.phones; if (d.emails) p.contact.emails = d.emails; if (d.addresses) p.contact.addresses = d.addresses;
      if (d.hobbies) p.personalContext.hobbies = d.hobbies;
      if (d.tags) p.tags = d.tags;
      if (d.isFamily) p.classification.isFamily = true;
      p.notes = d.notes || 'Fictional demo person.';
      p.provenance = { sources: ['demo data'], demo: true, lastEnriched: null };
      savePerson(p);
      slugs[d.key] = p.slug;
    }
    for (const [a, rel, b] of DEMO.edges) addEdge(slugs[a], rel, slugs[b]);
    return { ok: true, added: Object.keys(slugs).length };
  }
  if (method === 'DELETE' && path === '/api/demo') {
    const demo = graph.people.filter((p) => p.provenance?.demo).map((p) => p.slug);
    const gone = new Set(demo);
    for (const s of demo) rmSync(join(DATA, 'people', s), { recursive: true, force: true });
    // remove dangling edges pointing at demo people from real records
    for (const p of graph.people) {
      if (gone.has(p.slug)) continue;
      const before = (p.edges || []).length;
      p.edges = (p.edges || []).filter((e) => !gone.has(e.target));
      if (p.edges.length !== before) savePerson(p);
    }
    return { ok: true, removed: demo.length };
  }

  /* ── Importers ── */
  if (method === 'POST' && path === '/api/import/upload') {
    const buf = decodeUpload(body);
    const fname = String(body.filename || '').slice(0, 120);
    const ext = (fname.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
    let candidates; let source;
    if (ext === 'vcf' || ext === 'vcard' || /^BEGIN:VCARD/i.test(buf.slice(0, 20).toString('utf8').replace(/^﻿/, ''))) {
      candidates = parseVcf(buf.toString('utf8')); source = 'vcf';
    } else if (ext === 'xlsx') {
      candidates = rowsToCandidates(parseXlsx(buf)); source = 'sheet';
    } else if (ext === 'csv' || ext === 'txt') {
      candidates = rowsToCandidates(parseCsv(buf.toString('utf8'))); source = 'sheet';
    } else bad('upload a .vcf contacts file, or a .xlsx / .csv made from the template');
    if (!candidates.length) bad('no people found in that file');
    return { ok: true, ...stageImport({ source, filename: fname, candidates }) };
  }

  if (method === 'POST' && path === '/api/import/roster') {
    const focus = body.focus ? graph.resolve(body.focus)?.slug || bad(`no record for "${body.focus}"`) : null;
    const r = rosterCandidates(body);
    if (focus && !r.teamTag) bad('to link teammates, give a team name (without one, the roster is recorded as same-program only)');
    const out = stageImport({
      source: 'roster', filename: null, candidates: r.candidates,
      extra: { sport: body.sport, league: body.league || null, team: body.team || null, season: body.season, grade: body.grade || null, focus, programTag: r.programTag, teamTag: r.teamTag },
    });
    return { ok: true, ...out, skipped: r.skipped, programTag: r.programTag, teamTag: r.teamTag, linksTo: focus };
  }

  if (method === 'POST' && path === '/api/import/decide') {
    try { return decide(graph, body); } catch (e) { if (e.bad) bad(e.message); throw e; }
  }
  const delImp = path.match(/^\/api\/import\/([0-9a-z-]+)$/);
  if (method === 'DELETE' && delImp) return deleteImport(delImp[1]);

  if (method === 'POST' && path === '/api/quick-add') {
    const p = createPerson(body.name, { facet: body.facet, tier: body.tier, birthday: body.birthday || null });
    const rec = JSON.parse(readFileSync(personPath(p.slug), 'utf8'));
    if (body.phone) rec.contact.phones.push({ value: String(body.phone).trim(), label: 'mobile', primary: true });
    if (body.email) rec.contact.emails.push({ value: String(body.email).trim(), label: 'personal', primary: true });
    if (body.notes) rec.notes = String(body.notes);
    savePerson(rec);
    const g = index();
    const r = linkQuick(g, p.slug, body.relations, rec.classification.facet);
    return { ok: true, slug: p.slug, ...r };
  }

  /* ── Person CRUD ── */
  if (method === 'POST' && path === '/api/person') {
    const p = createPerson(body.name, { facet: body.facet, tier: body.tier });
    const rec = JSON.parse(readFileSync(personPath(p.slug), 'utf8'));
    const rest = { ...body };
    delete rest.name; delete rest.slug; delete rest.facet; delete rest.tier;
    if (Object.keys(rest).length) { applyPatch(rec, rest); savePerson(rec); }
    return { ok: true, slug: p.slug, created: true };
  }

  const personMatch = path.match(/^\/api\/person\/([^/]+)$/);
  if (method === 'PATCH' && personMatch) {
    const slug = decodeURIComponent(personMatch[1]);
    const target = graph.resolve(slug);
    if (!target) return { error: `no record for "${slug}"`, status: 404 };
    const rec = JSON.parse(readFileSync(personPath(target.slug), 'utf8'));
    const touched = applyPatch(rec, body);
    savePerson(rec);
    return { ok: true, slug: target.slug, updated: touched };
  }

  const edgeMatch = path.match(/^\/api\/person\/([^/]+)\/edge$/);
  if (edgeMatch && (method === 'POST' || method === 'DELETE')) {
    const slug = decodeURIComponent(edgeMatch[1]);
    const from = graph.resolve(slug);
    if (!from) return { error: `no record for "${slug}"`, status: 404 };
    const rel = String(body.rel || '');
    if (!INVERSE[rel]) bad(`unknown relationship "${rel}"`);
    let targetSlug = body.target ? String(body.target) : null;
    if (method === 'POST' && !targetSlug) {
      const newName = String(body.targetName || '').trim();
      if (!newName) bad('pick an existing person or give a name for a new one');
      targetSlug = createPerson(newName, { facet: from.classification?.facet || 'personal', notes: `Created while recording a relationship to ${from.name}.` }).slug;
    }
    const resolvedTarget = graph.resolve(targetSlug)?.slug || targetSlug;
    if (from.slug === resolvedTarget) bad('a person cannot be related to themselves');
    if (method === 'DELETE') {
      const gone = removeEdge(from.slug, rel, resolvedTarget);
      return { ok: gone, slug: from.slug, removed: gone };
    }
    const r = addEdge(from.slug, rel, resolvedTarget, {
      confidence: ['high', 'medium', 'low'].includes(body.confidence) ? body.confidence : 'high',
      since: body.since || null,
    });
    return { ok: true, slug: from.slug, target: resolvedTarget, created: r.created, stored: `${r.from} ${r.rel} ${r.to}` };
  }

  const factMatch = path.match(/^\/api\/person\/([^/]+)\/fact$/);
  if (method === 'POST' && factMatch) {
    const target = graph.resolve(decodeURIComponent(factMatch[1]));
    if (!target) return { error: 'no such person', status: 404 };
    const text = String(body.fact || '').trim();
    if (!text) bad('fact cannot be empty');
    const rec = JSON.parse(readFileSync(personPath(target.slug), 'utf8'));
    rec.facts ||= [];
    rec.facts.push({ id: `${target.slug}-${rec.facts.length + 1}`, fact: text, category: String(body.category || 'note'), timestamp: today(), source: 'entered in the dashboard', status: 'active', supersededBy: null });
    savePerson(rec);
    return { ok: true, slug: target.slug, facts: rec.facts.length };
  }

  const factDel = path.match(/^\/api\/person\/([^/]+)\/fact\/([^/]+)$/);
  if (method === 'DELETE' && factDel) {
    const target = graph.resolve(decodeURIComponent(factDel[1]));
    if (!target) return { error: 'no such person', status: 404 };
    const rec = JSON.parse(readFileSync(personPath(target.slug), 'utf8'));
    for (const f of rec.facts || []) if (f.id === decodeURIComponent(factDel[2])) { f.status = 'superseded'; f.supersededBy = 'removed in the dashboard'; }
    savePerson(rec);
    return { ok: true, slug: target.slug };
  }

  return { error: 'unknown endpoint', status: 404 };
}

/* ── Completeness: what "finished" means for a record ───────────────────── */

/* Weights: a birthday and a way to reach someone beat a job title. */
const FIELDS = [
  { key: 'birthday', label: 'Birthday', weight: 20, has: (p) => !!p.identity?.birthday },
  { key: 'contact', label: 'Phone or email', weight: 18, has: (p) => !!(p.contact?.phones?.length || p.contact?.emails?.length) },
  { key: 'address', label: 'Address', weight: 14, has: (p) => !!p.contact?.addresses?.length },
  { key: 'parents', label: 'Parents', weight: 18, has: (p, adj) => (adj.get(p.slug) || []).some((e) => e.rel === 'child-of') },
  { key: 'siblings', label: 'Siblings', weight: 8, has: (p, adj) => (adj.get(p.slug) || []).some((e) => e.rel === 'sibling-of' || e.rel === 'step-sibling-of') },
  { key: 'interests', label: 'Hobbies or interests', weight: 12, has: (p) => !!(p.personalContext?.hobbies?.length || p.personalContext?.interests?.length) },
  { key: 'facts', label: 'Something personal', weight: 10, has: (p) => (p.facts || []).some((f) => f.status !== 'superseded') },
];
const TOTAL_WEIGHT = FIELDS.reduce((n, f) => n + f.weight, 0);

function scoreOf(p, adj) {
  const missing = [];
  let got = 0;
  for (const f of FIELDS) {
    if (f.has(p, adj)) got += f.weight;
    else missing.push({ key: f.key, label: f.label, weight: f.weight });
  }
  missing.sort((a, b) => b.weight - a.weight);
  return { score: Math.round((got / TOTAL_WEIGHT) * 100), missing };
}

/** People the build is actually about: living, not distant ancestors. */
const inScope = (p) =>
  !p.identity?.deceased && p.classification?.tier !== 'dormant';

function completenessReport({ people, adj }) {
  const rows = people.filter(inScope).map((p) => {
    const { score, missing } = scoreOf(p, adj);
    const focus = loadSettings().focusPeople || [];
    const kidLink = (adj.get(p.slug) || []).find((e) =>
      ['teammate-of', 'friend-of', 'classmate-of'].includes(e.rel) && focus.includes(e.target));
    return {
      ...summary(p), score, missing,
      // A friend/teammate of a focus person sorts above a distant contact at the same score.
      priority: (kidLink ? 100 : 0) + (p.classification?.tier === 'inner' ? 60 : p.classification?.tier === 'close' ? 40 : p.classification?.tier === 'active' ? 20 : 0),
      kidLink: kidLink ? { rel: kidLink.rel, who: kidLink.target } : null,
    };
  });

  const complete = rows.filter((r) => r.score === 100).length;
  const overall = rows.length ? Math.round(rows.reduce((n, r) => n + r.score, 0) / rows.length) : 0;

  // The worklist: highest-value people who are closest to done. Finishing
  // someone at 78% is a better use of five minutes than starting one at 12%.
  const worklist = rows
    .filter((r) => r.score < 100)
    .sort((a, b) => (b.priority - a.priority) || (b.score - a.score) || a.name.localeCompare(b.name))
    .slice(0, 40);

  const byField = FIELDS.map((f) => ({
    key: f.key, label: f.label,
    missing: rows.filter((r) => r.missing.some((m) => m.key === f.key)).length,
  }));

  const squads = [];
  for (const kid of loadSettings().focusPeople || []) {
    const mates = rows.filter((r) => r.kidLink?.who === kid);
    if (mates.length) {
      squads.push({
        kid,
        kidName: people.find((p) => p.slug === kid)?.name || kid,
        count: mates.length,
        complete: mates.filter((m) => m.score === 100).length,
        avg: Math.round(mates.reduce((n, m) => n + m.score, 0) / mates.length),
      });
    }
  }

  return {
    overall, complete, tracked: rows.length,
    fields: FIELDS.map(({ key, label, weight }) => ({ key, label, weight })),
    byField, squads, worklist,
    tiers: [
      { label: 'Done', min: 100, count: rows.filter((r) => r.score === 100).length },
      { label: 'Nearly there', min: 70, count: rows.filter((r) => r.score >= 70 && r.score < 100).length },
      { label: 'Started', min: 30, count: rows.filter((r) => r.score >= 30 && r.score < 70).length },
      { label: 'Name only', min: 0, count: rows.filter((r) => r.score < 30).length },
    ],
  };
}

/** Only these may be written from the browser. No arbitrary key paths. */
function applyPatch(rec, body) {
  const touched = [];
  const set = (label, fn) => { fn(); touched.push(label); };

  if ('name' in body) { if (!String(body.name).trim()) bad('name cannot be empty'); set('name', () => { rec.name = String(body.name).trim(); }); }
  if ('nicknames' in body) set('nicknames', () => { rec.nicknames = [...new Set((body.nicknames || []).map((s) => String(s).trim()).filter(Boolean))]; });
  if ('facet' in body) { if (!FACETS.includes(body.facet)) bad(`facet must be one of ${FACETS.join('|')}`); set('facet', () => { rec.classification.facet = body.facet; rec.classification.facetConfidence = 'high'; }); }
  if ('tier' in body) { if (!TIERS.includes(body.tier)) bad(`tier must be one of ${TIERS.join('|')}`); set('tier', () => { rec.classification.tier = body.tier; }); }
  if ('isFamily' in body) set('isFamily', () => { rec.classification.isFamily = !!body.isFamily; });

  for (const f of ['company', 'title', 'location']) {
    if (f in body) set(f, () => { rec.identity[f] = body[f] === '' ? null : String(body[f]).trim(); });
  }
  for (const f of ['birthday', 'anniversary', 'deceased']) {
    if (f in body) { const v = checkDate(body[f] === '' ? null : body[f], f); set(f, () => { rec.identity[f] = v; }); }
  }

  for (const kind of ['emails', 'phones', 'addresses']) {
    if (!(kind in body)) continue;
    const rows = (body[kind] || [])
      .map((r) => ({ value: String(r.value ?? '').trim(), label: String(r.label || '').trim() || 'other', ...(r.primary ? { primary: true } : {}) }))
      .filter((r) => r.value);
    set(kind, () => { rec.contact[kind] = rows; });
  }
  if ('linkedin' in body) set('linkedin', () => { rec.contact.linkedin = body.linkedin || null; });

  for (const k of ['hobbies', 'interests', 'values', 'kids', 'pets']) {
    if (!(k in body)) continue;
    set(k, () => { rec.personalContext[k] = [...new Set((body[k] || []).map((s) => String(s).trim()).filter(Boolean))]; });
  }
  if ('tags' in body) set('tags', () => { rec.tags = [...new Set((body.tags || []).map((s) => String(s).trim().toLowerCase()).filter(Boolean))]; });
  if ('notes' in body) set('notes', () => { rec.notes = String(body.notes || ''); });

  if ('resolveConflict' in body) {
    const { field, value } = body.resolveConflict || {};
    const c = (rec.conflicts || []).find((x) => x.field === field);
    if (!c) bad(`no conflict on "${field}"`);
    set('conflict', () => {
      c.resolved = true;
      c.resolution = { value, source: 'you, via dashboard', date: today() };
    });
  }
  if (!touched.length) bad('nothing to update');
  return touched;
}

/* ── Export + print ─────────────────────────────────────────────────────── */

/**
 * Resolve an export/print scope to records. person → one slug; list → the
 * exact /api/people filter (same params); all → everyone except deceased
 * unless deceased=1. Returns { rows, label } or { error, status }.
 */
function scopeRows(graph, qs) {
  const scope = qs.get('scope') || 'list';
  if (scope === 'person') {
    const p = graph.resolve(qs.get('slug') || '');
    return p ? { rows: [p], label: p.slug, title: p.name } : { error: 'no such person', status: 404 };
  }
  if (scope === 'all') {
    const rows = filterPeople(graph.people, new URLSearchParams(qs.get('deceased') === '1' ? 'deceased=1' : ''));
    return { rows, label: 'all', title: 'People Graph — everyone' };
  }
  if (scope === 'list') {
    const rows = filterPeople(graph.people, qs);
    const bits = [qs.get('q'), ...['facet', 'tier'].map((k) => qs.get(k)).filter((v) => v && v !== 'all')].filter(Boolean);
    return { rows, label: bits.join('-') || 'list', title: `People Graph — ${bits.join(' · ') || 'list'}` };
  }
  return { error: `unknown scope "${scope}"`, status: 400 };
}

function handleExport(url, res) {
  const graph = withOwner(index());
  const fmt = FORMATS[url.searchParams.get('format')];
  if (!fmt) { res.writeHead(400, { 'Content-Type': 'text/plain' }); res.end('format must be xlsx, csv or vcf'); return; }
  const s = scopeRows(graph, url.searchParams);
  if (s.error) { res.writeHead(s.status, { 'Content-Type': 'text/plain' }); res.end(s.error); return; }
  const ext = url.searchParams.get('format');
  const body = fmt.build(graph, s.rows);
  const name = exportFilename(s.label, ext);
  res.writeHead(200, {
    'Content-Type': fmt.type,
    'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    'X-Row-Count': String(s.rows.length),
  });
  res.end(body);
}

function handlePrint(url, res) {
  const graph = withOwner(index());
  const qs = url.searchParams;
  const s = scopeRows(graph, qs);
  if (s.error) { res.writeHead(s.status, { 'Content-Type': 'text/plain' }); res.end(s.error); return; }
  const isPerson = qs.get('scope') === 'person';
  const details = s.rows.map((p) => ({ ...detail(graph, p), sports: p.sports?.tags || [] }));
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(printHtml({ title: s.title, details, directory: !isPerson, cards: isPerson || qs.get('cards') === '1' }));
}


const withOwner = (g) => Object.assign(g, { owner: loadSettings().ownerSlug });

/** Blank import template: the export's own columns, so an export re-imports cleanly. */
function handleTemplate(url, res) {
  const fmt = url.searchParams.get('format') === 'csv' ? 'csv' : 'xlsx';
  const empty = { adj: new Map(), nameOf: () => null, owner: null };
  const example = blankPerson('example', 'Example Person — delete this row');
  example.identity.birthday = '2014-03-21';
  example.contact.phones = [{ value: '555-0100', label: 'mobile' }];
  example.contact.emails = [{ value: 'example@example.com', label: 'personal' }];
  example.classification = { facet: 'personal', tier: 'active' };
  example.personalContext.hobbies = ['fishing'];
  example.notes = 'Rows whose name starts with "Example Person" are ignored on upload.';
  const body = fmt === 'csv' ? toCsv(empty, [example]) : toXlsx(empty, [example]);
  res.writeHead(200, {
    'Content-Type': FORMATS[fmt].type,
    'Content-Disposition': `attachment; filename="people-graph-template.${fmt}"`,
  });
  res.end(body);
}

/* ── HTTP ───────────────────────────────────────────────────────────────── */

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const OPEN_PATHS = new Set(['/', '/index.html', '/style.css', '/app.js', '/api/settings', '/api/login', '/api/logout', '/api/recover',
  '/manifest.webmanifest', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/favicon.ico']);
const htmlEsc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Home-screen manifest, built from settings.appName so renaming needs no file edits. */
function manifest(s) {
  const name = s.appName || 'People Graph';
  const short = name.length > 12 ? name.split(/\s+/)[0].slice(0, 12) : name;
  return JSON.stringify({
    name, short_name: short, start_url: '/', display: 'standalone', background_color: '#0b0b0b', theme_color: '#141413',
    icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }],
  });
}
const MAX_BODY = 15 * 1024 * 1024;   // contacts files with photos can be large

function sendJson(res, payload, extraHeaders = {}) {
  const status = payload?.status || 200;
  if (payload?.status) delete payload.status;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders });
  res.end(JSON.stringify(payload));
}

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'");

  const settings = loadSettings();
  const ip = req.socket.remoteAddress || '?';
  const locked = !!settings.auth?.hash;
  const authed = !locked || isAuthed(req, settings);

  if (!authed && !OPEN_PATHS.has(url.pathname)) {
    if (url.pathname.startsWith('/api/')) return sendJson(res, { error: 'login required', login: true, status: 401 });
    res.writeHead(302, { Location: '/' }); res.end(); return;
  }

  /* Contact photos (ported from the private app). No DELETE route by design. */
  const photoRoute = url.pathname.match(/^\/api\/person\/([^/]+)\/photo$/);
  if (photoRoute) {
    const slug = decodeURIComponent(photoRoute[1]);
    if (req.method === 'GET') {
      const rec = index().resolve(slug);
      const file = rec && photoFile(rec);
      if (!file) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('no photo'); return; }
      res.writeHead(200, { 'Content-Type': rec.identity.photo.mime || 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
      res.end(readFileSync(file));
      return;
    }
    if (req.method === 'POST') {
      const origin = req.headers.origin;
      if (origin && new URL(origin).host !== req.headers.host) return sendJson(res, { error: 'cross-origin write refused', status: 403 });
      if (!/^image\//.test(req.headers['content-type'] || '')) return sendJson(res, { error: 'send the image bytes with an image/* Content-Type', status: 415 });
      const chunks = []; let size = 0; let over = false;
      req.on('data', (c) => { size += c.length; if (size > PHOTO_MAX) { over = true; return; } chunks.push(c); });
      req.on('end', () => {
        if (over) return sendJson(res, { error: `image too large (max ${PHOTO_MAX / 1048576} MB)`, status: 413 });
        try {
          const rec = index().resolve(slug);
          if (!rec) return sendJson(res, { error: `no record for "${slug}"`, status: 404 });
          const out = setPhoto(rec.slug, Buffer.concat(chunks));
          sendJson(res, { ok: true, photo: `/api/person/${encodeURIComponent(rec.slug)}/photo?v=${out.photo?.hash || ''}` });
        } catch (err) { sendJson(res, { error: err.message, status: 400 }); }
      });
      return;
    }
    return sendJson(res, { error: `method ${req.method} not allowed`, status: 405 });
  }

  // Writes: JSON only, same-origin only. With SameSite=Strict this closes CSRF.
  if (['POST', 'PATCH', 'DELETE'].includes(req.method)) {
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) return sendJson(res, { error: 'cross-origin write refused', status: 403 });
    if (!/^application\/json/i.test(req.headers['content-type'] || '') && req.headers['content-length'] !== '0' && req.method !== 'DELETE') {
      return sendJson(res, { error: 'send JSON', status: 415 });
    }
  }

  if (req.method === 'GET' && ['/api/export', '/print', '/api/template'].includes(url.pathname)) {
    try { (url.pathname === '/print' ? handlePrint : url.pathname === '/api/template' ? handleTemplate : handleExport)(url, res); }
    catch (err) { if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end(err.message); }
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    if (req.method === 'GET') {
      try {
        const out = handleApi(url);
        if (url.pathname === '/api/settings') { out.locked = locked; out.authed = authed; }
        sendJson(res, out);
      } catch (err) { sendJson(res, { error: err.message, status: 500 }); }
      return;
    }
    if (!['POST', 'PATCH', 'DELETE'].includes(req.method)) return sendJson(res, { error: `method ${req.method} not allowed`, status: 405 });

    const chunks = []; let size = 0; let aborted = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { aborted = true; sendJson(res, { error: 'file too large (15 MB max)', status: 413 }); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (aborted) return;
      let body = {};
      try { const raw = Buffer.concat(chunks).toString('utf8'); if (raw) body = JSON.parse(raw); }
      catch { return sendJson(res, { error: 'body is not valid JSON', status: 400 }); }

      const tooMany = () => {
        const left = lockedFor(ip, settings);
        if (!left) return false;
        sendJson(res, { error: `too many wrong tries — wait ${Math.ceil(left / 60000)} minute(s) and try again`, retryAfterSec: Math.ceil(left / 1000), status: 429 }, { 'Retry-After': String(Math.ceil(left / 1000)) });
        return true;
      };
      if (req.method === 'POST' && url.pathname === '/api/login') {
        if (!locked) return sendJson(res, { ok: true });
        if (tooMany()) return;
        if (!verifyPassword(body.password || '', settings.auth)) { noteFailure(ip); return sendJson(res, { error: 'wrong password', status: 401 }); }
        clearFailures(ip);
        return sendJson(res, { ok: true }, { 'Set-Cookie': sessionCookie(req, newSession(settings), settings) });
      }
      // Forgot password: recovery code + new password → new password, new code, signed in.
      if (req.method === 'POST' && url.pathname === '/api/recover') {
        if (!locked) return sendJson(res, { error: 'no password is set', status: 400 });
        if (tooMany()) return;
        if (!settings.recovery?.hash || !verifyRecoveryCode(body.code, settings.recovery)) { noteFailure(ip); return sendJson(res, { error: 'that recovery code is not right', status: 401 }); }
        if (String(body.password || '').length < 8) return sendJson(res, { error: 'new password must be at least 8 characters', status: 400 });
        const rc = newRecoveryCode();
        const saved = saveSettings({ auth: hashPassword(body.password), recovery: rc.stored });
        endAllSessions(); clearFailures(ip);
        console.log('  password reset with recovery code');
        return sendJson(res, { ok: true, recoveryCode: rc.code }, { 'Set-Cookie': sessionCookie(req, newSession(saved), saved) });
      }
      if (req.method === 'POST' && url.pathname === '/api/logout') {
        const t = cookieToken(req); if (t) endSession(t);
        return sendJson(res, { ok: true }, { 'Set-Cookie': sessionCookie(req, '0'.repeat(64), settings, true) });
      }

      let cookie = null;
      const ctx = { setCookie: (token) => { cookie = sessionCookie(req, token, loadSettings()); } };
      try {
        const out = handleWrite(req.method, url, body, ctx);
        console.log(`  ${req.method} ${url.pathname} → ${JSON.stringify(out).slice(0, 100)}`);
        sendJson(res, out, cookie ? { 'Set-Cookie': cookie } : {});
      } catch (err) {
        sendJson(res, { error: err.message, status: err instanceof BadRequest ? 400 : 500 });
      }
    });
    return;
  }

  if (url.pathname === '/manifest.webmanifest') {
    res.writeHead(200, { 'Content-Type': MIME['.webmanifest'] }); res.end(manifest(settings)); return;
  }
  const rel = url.pathname === '/' ? 'index.html' : normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
  const file = join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
  if (rel === 'index.html') return res.end(readFileSync(file, 'utf8').replaceAll('{{APP_NAME}}', htmlEsc(settings.appName || 'People Graph')));
  res.end(readFileSync(file));
});

server.listen(PORT, HOST, () => {
  const people = existsSync(join(DATA, 'people')) ? readdirSync(join(DATA, 'people')).length : 0;
  console.log(`\n  ${boot.appName || 'People Graph'}`);
  console.log(`  open        http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`  data        ${DATA}  (${people} people)`);
  console.log(`  password    ${boot.auth?.hash ? `on · ${boot.sessionMode === 'restart' ? 'sign out on restart' : 'stay signed in 30 days'}` : 'off'}${HOST === '127.0.0.1' ? ' · this computer only' : ''}\n`);
});
