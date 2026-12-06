/**
 * graph-core — the single definition of the relationship graph.
 *
 * Every consumer (the server, importers, exports) loads the graph through here. The inverse-edge map lives in exactly one place so no
 * consumer can render half a graph by forgetting to mirror.
 *
 * Storage contract
 * ----------------
 *  - Edges are stored ONE-DIRECTIONAL, in a canonical direction (see CANONICAL).
 *  - The inverse is produced at load time, in memory, by adjacency().
 *  - `addEdge()` normalizes whatever direction the caller used into the canonical
 *    one, so "Sam's dad is Wren" and "Wren's son is Sam" write the
 *    identical record. This is what makes any-direction data entry safe.
 *  - Nothing is ever mirrored to disk. One fact, one home, no two-sided drift.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Data directory: $PG_DATA, else ./data beside the app. People live in <data>/people/<slug>/person.json. */
export const DATA = resolve(process.env.PG_DATA || join(import.meta.dirname, '..', 'data'));
export const ROOT = join(DATA, 'people');
mkdirSync(ROOT, { recursive: true });

/* ── Edge vocabulary ─────────────────────────────────────────────────────── */

/** rel → its inverse. Self-inverse entries are symmetric relations. */
export const INVERSE = {
  'spouse-of': 'spouse-of', 'former-spouse-of': 'former-spouse-of',
  'sibling-of': 'sibling-of', 'step-sibling-of': 'step-sibling-of',
  'friend-of': 'friend-of', 'colleague-of': 'colleague-of',
  // A roster proves people are on the same team. Whether they are *friends* is
  // an inference, and the spec says never record an inference as a fact — so
  // teammate-of is its own relation and you promote it by hand.
  'teammate-of': 'teammate-of', 'classmate-of': 'classmate-of',
  'parent-of': 'child-of', 'child-of': 'parent-of',
  'step-parent-of': 'step-child-of', 'step-child-of': 'step-parent-of',
  'grandparent-of': 'grandchild-of', 'grandchild-of': 'grandparent-of',
  'aunt-uncle-of': 'niece-nephew-of', 'niece-nephew-of': 'aunt-uncle-of',
  'manager-of': 'reports-to', 'reports-to': 'manager-of',
  'introduced-by': 'introduced', 'introduced': 'introduced-by',
};

/** True when a rel is its own inverse. */
export const isSymmetric = (rel) => INVERSE[rel] === rel;

/**
 * For each asymmetric pair, the direction we actually store — elder/senior first.
 * Storing `parent-of` rather than `child-of` keeps families readable on disk.
 */
export const CANONICAL = new Set([
  'parent-of', 'step-parent-of', 'grandparent-of', 'aunt-uncle-of',
  'manager-of', 'introduced',
]);

export const CONFIDENCE = ['high', 'medium', 'low'];

/**
 * Normalize (from, rel, to) into the canonical stored direction.
 * Symmetric rels are stored on the alphabetically-lower slug, which gives one
 * deterministic home per relationship instead of two competing ones.
 */
export function canonicalize(from, rel, to) {
  if (!INVERSE[rel]) throw new Error(`unknown rel "${rel}" — add it to INVERSE first`);
  if (isSymmetric(rel)) {
    return from <= to ? { from, rel, to } : { from: to, rel, to: from };
  }
  if (CANONICAL.has(rel)) return { from, rel, to };
  return { from: to, rel: INVERSE[rel], to: from };
}

/* ── Load ────────────────────────────────────────────────────────────────── */

export function personPath(slug) { return join(ROOT, slug, 'person.json'); }

/** Every person.json on disk. Malformed files are collected, never swallowed. */
export function load({ onError } = {}) {
  const people = [];
  for (const slug of existsSync(ROOT) ? readdirSync(ROOT) : []) {
    const p = personPath(slug);
    if (!existsSync(p)) continue;
    try {
      people.push(JSON.parse(readFileSync(p, 'utf8')));
    } catch (err) {
      if (onError) onError(slug, err);
    }
  }
  return people;
}

/**
 * Build the full adjacency map, auto-inverting every declared edge.
 * This is the only place the graph becomes bidirectional.
 */
export function adjacency(people) {
  const adj = new Map();
  const add = (from, rel, to, conf) => {
    if (!adj.has(from)) adj.set(from, []);
    const list = adj.get(from);
    if (!list.some((e) => e.rel === rel && e.target === to)) {
      list.push({ rel, target: to, confidence: conf });
    }
  };
  for (const p of people) {
    for (const e of p.edges || []) {
      add(p.slug, e.rel, e.target, e.confidence);
      const inv = INVERSE[e.rel];
      if (inv) add(e.target, inv, p.slug, e.confidence);
    }
  }
  return adj;
}

/**
 * Alias map: a merged-away slug → the record that absorbed it. Lets stale
 * references (in old edges or other systems) keep resolving.
 */
export function aliasMap(people) {
  const m = new Map();
  for (const p of people) for (const a of p.aliases || []) m.set(a, p.slug);
  return m;
}

/** One call, everything a consumer needs. */
export function index(opts) {
  const people = load(opts);
  const bySlug = new Map(people.map((p) => [p.slug, p]));
  const aliases = aliasMap(people);
  const adj = adjacency(people);
  const resolve = (slug) => bySlug.get(slug) || bySlug.get(aliases.get(slug));
  const nameOf = (slug) => resolve(slug)?.name || null;
  return { people, bySlug, aliases, adj, resolve, nameOf };
}

/* ── Write ───────────────────────────────────────────────────────────────── */

/** A schema-v2 record with every field present and empty. Never invents data. */
export function blankPerson(slug, name, { facet = 'unclassified', tier = 'periphery' } = {}) {
  return {
    schemaVersion: 2,
    id: `person-${slug}`,
    slug,
    name,
    nicknames: [],
    classification: { facet, tier, isFamily: false, facetConfidence: 'low' },
    identity: {
      company: null, title: null, location: null,
      birthday: null, anniversary: null, deceased: null,
    },
    contact: { emails: [], phones: [], addresses: [], linkedin: null, socials: {} },
    edges: [],
    relationship: {
      type: null, status: 'active', strength: 'unknown',
      role: null, firstContact: null, lastContact: null,
    },
    personalContext: {
      hobbies: [], interests: [], values: [], kids: [], pets: [],
      communicationStyle: '', humorStyle: '',
    },
    schmooze: {
      personalPreferences: { favoriteTopics: [], avoidTopics: [], communicationStyle: '', humorStyle: '' },
      thingsThatMakeThemFeelSpecial: [],
      contentShared: [],
      specialDates: { birthday: null, workAnniversary: null, other: [] },
    },
    carnegie: {
      appreciationHistory: [], interestsDiscovered: [],
      theirPerspective: { worldview: '', currentChallenges: '', whatTheyValueInOthers: '' },
      praiseGiven: [], mistakesAdmitted: [],
    },
    conversationPrep: { lastTopics: [], upcomingMilestones: [], openLoops: [], currentPriorities: [] },
    facts: [],
    meetingHistory: [],
    conflicts: [],
    provenance: { sources: [], lastEnriched: null },
    aliases: [],
    notes: '',
    lastUpdated: today(),
  };
}

export const today = () => new Date().toISOString().slice(0, 10);

export function savePerson(person) {
  person.lastUpdated = today();
  const dir = join(ROOT, person.slug);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(personPath(person.slug), `${JSON.stringify(person, null, 2)}\n`);
  return person;
}

/**
 * Create a person if absent, return them either way. Stub records are how a
 * friend can be entered before anyone knows their parents (spec Q1).
 */
export function addPerson(slug, name, opts = {}) {
  if (existsSync(personPath(slug))) return JSON.parse(readFileSync(personPath(slug), 'utf8'));
  return savePerson(blankPerson(slug, name, opts));
}

/**
 * Record a relationship, entered from either end.
 *
 * Returns { created, from, rel, to } — `created: false` means it already existed.
 * Throws if either person is missing: edges must never dangle (schema invariant 4).
 */
export function addEdge(fromSlug, rel, toSlug, { confidence = 'high', since = null, until = null } = {}) {
  if (fromSlug === toSlug) throw new Error(`self-edge rejected: ${fromSlug} ${rel} itself`);
  if (!CONFIDENCE.includes(confidence)) throw new Error(`bad confidence "${confidence}"`);

  const { from, rel: cRel, to } = canonicalize(fromSlug, rel, toSlug);
  for (const s of [from, to]) {
    if (!existsSync(personPath(s))) throw new Error(`no record for "${s}" — addPerson() it first`);
  }

  const owner = JSON.parse(readFileSync(personPath(from), 'utf8'));
  owner.edges ||= [];
  if (owner.edges.some((e) => e.rel === cRel && e.target === to)) {
    return { created: false, from, rel: cRel, to };
  }
  const edge = { rel: cRel, target: to, confidence };
  if (since) edge.since = since;
  if (until) edge.until = until;
  owner.edges.push(edge);
  savePerson(owner);
  return { created: true, from, rel: cRel, to };
}

/** Remove a relationship regardless of which end the caller names it from. */
export function removeEdge(fromSlug, rel, toSlug) {
  const { from, rel: cRel, to } = canonicalize(fromSlug, rel, toSlug);
  if (!existsSync(personPath(from))) return false;
  const owner = JSON.parse(readFileSync(personPath(from), 'utf8'));
  const before = (owner.edges || []).length;
  owner.edges = (owner.edges || []).filter((e) => !(e.rel === cRel && e.target === to));
  if (owner.edges.length === before) return false;
  savePerson(owner);
  return true;
}
