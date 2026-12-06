/**
 * sports-tags — tag vocabulary for youth-sports participation.
 *
 * Two tiers, because one tier lies:
 *
 *   programTag  🏈FB-G6-F26          "same program, same grade, same season"
 *   teamTag     🏈FB-G6-F26·BLUE     "same roster — actually played together"
 *
 * Two kids can be in the same league, same grade, same season, on *different*
 * rosters. Program match is orbit; team match is proof.
 *
 * A tag is a handle for reading. The `stint` stored beside it answers questions.
 */

/* ── Sport codes ─────────────────────────────────────────────────────────────
 * BKB/BSB are spelled out because B alone would collide.
 */
export const SPORTS = {
  hockey:          { code: 'HKY',   emoji: '🏒' },
  softball:        { code: 'SB',    emoji: '🥎' },
  'track':         { code: 'TRK',   emoji: '🏃' },
  swimming:        { code: 'SWM',   emoji: '🏊' },
  cheer:           { code: 'CHR',   emoji: '📣' },
  wrestling:       { code: 'WRS',   emoji: '🤼' },
  tennis:          { code: 'TEN',   emoji: '🎾' },
  golf:            { code: 'GLF',   emoji: '⛳' },
  basketball:      { code: 'BKB',   emoji: '🏀' },
  football:        { code: 'FB',    emoji: '🏈' },
  'flag football': { code: '7v7',   emoji: '🏈' },
  baseball:        { code: 'BSB',   emoji: '⚾' },
  soccer:          { code: 'SOC',   emoji: '⚽' },
  lacrosse:        { code: 'LAX',   emoji: '🥍' },
  volleyball:      { code: 'VB',    emoji: '🏐' },
  scouting:        { code: 'SCT',   emoji: '⚜️' },
};

/** `program` is the middle token of the tag: the league's short code, or the sport code. */
export const LEAGUES = {};

/**
 * Leagues come from settings.json (`leagues`: [{ name, code, only? }]) so each
 * household names its own clubs. A league not listed falls back to the sport code.
 */
export function setLeagues(list = []) {
  for (const k of Object.keys(LEAGUES)) delete LEAGUES[k];
  for (const l of list || []) {
    if (!l?.name) continue;
    LEAGUES[l.name] = { program: l.code ? String(l.code).toUpperCase().replace(/[^A-Z0-9]/g, '') || null : null, label: l.name, ...(l.only?.length ? { only: l.only } : {}) };
  }
}

/* ── Seasons ── SP/SU are two letters so spring and summer of one year never fuse. */
const SEASON_CODES = { fall: 'F', winter: 'W', spring: 'SP', summer: 'SU' };

/**
 * Season code, keyed to the year the season STARTED.
 * Winter is the only season that crosses New Year, so a January mail about the
 * winter season belongs to the previous year's label: Jan 2026 → W25.
 *
 * @param {string} season  "Winter 2026" as produced by the miner
 * @param {string} [date]  ISO date of the mail the season was read from
 */
export function seasonCode(season, date) {
  const m = /^(fall|winter|spring|summer)\s+(\d{4})$/i.exec(String(season || '').trim());
  if (!m) return null;
  const named = m[1].toLowerCase();
  let year = Number(m[2]);
  if (named === 'winter' && date) {
    const month = Number(String(date).slice(5, 7));
    if (month >= 1 && month <= 6) year -= 1;   // Jan–Jun mail about winter → season began last year
  }
  return `${SEASON_CODES[named]}${String(year).slice(2)}`;
}

/* ── Team codes ──────────────────────────────────────────────────────────── */

const COLOURS = /\b(black|white|red|blue|gold|green|silver|navy|orange|purple|grey|gray)\b/i;
const NOT_A_PREFIX = /^(the|team|boys|girls|grade|spring|summer|fall|winter|youth|basketball|football|baseball|soccer|flag)$/i;

/** Grade from a team name: "North 6th Team 1" → 6, "3/4th Grade Basketball" → 3. */
export function gradeFromTeamName(name) {
  const s = String(name || '');
  const m = /\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:[-/]\s*(\d{1,2})(?:st|nd|rd|th)?\s*)?grade\b/i.exec(s)
    || /\b(\d{1,2})(?:st|nd|rd|th)\b/.exec(s);
  if (!m) return null;
  const g = Number(m[1]);
  return g >= 1 && g <= 12 ? g : null;
}

/**
 * The cohort segment of a program tag.
 *
 *   G6 sixth grade · G34 a two-grade bracket · U12 an age bracket
 */
export function gradeLabel(name) {
  const s = String(name || '');
  const bracket = /\b(\d{1,2})\s*\/\s*(\d{1,2})(?:st|nd|rd|th)?\s*grade\b/i.exec(s);
  if (bracket) return `G${bracket[1]}${bracket[2]}`;
  const g = gradeFromTeamName(s);
  if (g) return `G${g}`;
  const age = /\b(\d{1,2})\s*U\b/i.exec(s) || /\bU\s*(\d{1,2})\b/i.exec(s);
  return age ? `U${age[1]}` : null;
}

/** Optional prefix → school name map (settings.json `schools`: { "NE": "North East MS" }). */
export const SCHOOLS = {};
export function setSchools(map = {}) {
  for (const k of Object.keys(SCHOOLS)) delete SCHOOLS[k];
  Object.assign(SCHOOLS, map || {});
}

/**
 * A short, stable handle for one squad. Grade is NOT here — it lives in the
 * program tier — so this segment answers only "which of that grade's teams".
 *
 *   "North 6th Team 1 - Marlow"     → NORTH1
 *   "7th Grade Black Team"        → BLACK
 *   "Eagles 6th Boys (Rivera)"    → EAGLESRIVERA
 *   "3/4th Grade Basketball"          → null   (grade is the only identity)
 *
 * Returns null for a synthesised label ("Soccer — organised by … — Fall 2019"),
 * which names no roster and therefore earns no team tag.
 */
export function teamCode(name, { program } = {}) {
  const s = String(name || '').trim();
  if (!s || /—\s*organised by|^null\b/i.test(s)) return null;

  const head = s.split(/\s+[-–—(]/)[0];

  /* Squad: a team number, a colour, a coach surname in parentheses or after a dash. */
  const squad =
    /\bteam\s*(\d+)\b/i.exec(s)?.[1]
    || COLOURS.exec(s)?.[1]?.toUpperCase()
    || /\(([A-Z][a-zA-Z'-]{2,})\)/.exec(s)?.[1]?.toUpperCase()
    || /\s[-–—]\s*([A-Z][a-zA-Z'-]{2,})\s*$/.exec(s)?.[1]?.toUpperCase()
    || null;

  /* Prefix: a short leading token naming the school or club. */
  const firstRaw = head.split(/\s+/)[0] || '';
  const first = firstRaw.replace(/[^A-Za-z]/g, '');
  let prefix =
    !/^\d/.test(firstRaw) && first.length >= 2 && first.length <= 5 && !NOT_A_PREFIX.test(first)
      ? first.toUpperCase()
      : null;

  /* Don't repeat the program code inside the team code. */
  if (prefix && program) {
    const p = prefix.toUpperCase();
    const g = String(program).toUpperCase();
    if (p === g || p.startsWith(g) || g.startsWith(p)) prefix = null;
  }

  if (prefix && squad && prefix === String(squad).toUpperCase()) prefix = null;
  const code = [prefix, squad].filter(Boolean).join('');
  return code || null;
}

/* ── Tag assembly ────────────────────────────────────────────────────────── */

/**
 * Build both tiers plus the structured stint they describe.
 *
 * @param {object} a
 * @param {string} a.sport    e.g. "flag football"
 * @param {string} a.league   league name, or null
 * @param {string} a.season   "Spring 2026"
 * @param {string} a.team     roster name, or null
 * @param {string} a.date     ISO date (fixes winter's year)
 * @param {string} [a.role]   "player" | "coach" | "parent"
 * @param {string} [a.jersey]
 */
export function makeTags({ sport, league, season, team, date, role = 'player', jersey = null }) {
  const sp = SPORTS[String(sport || '').toLowerCase()] || null;
  const lg = LEAGUES[league] || null;
  const sc = seasonCode(season, date);

  // No sport and no season means there is nothing a tag could usefully assert.
  if (!sp || !sc) return null;

  // A club code only stands in for the sports it runs (`only`).
  const clubFitsSport = !lg?.only || lg.only.includes(String(sport).toLowerCase());
  const program = (clubFitsSport && lg?.program) || sp.code;
  const tc = teamCode(team, { program });
  const grade = gradeFromTeamName(team);
  const gl = gradeLabel(team);

  // Grade appears only when the source named one. Inventing it would be the
  // same class of guess the rest of this pass just removed.
  const stem = [program, gl, sc].filter(Boolean).join('-');
  const programTag = `${sp.emoji}${stem}`;
  const teamTag = tc ? `${programTag}·${tc}` : null;
  const school = tc ? SCHOOLS[String(tc).replace(/\d+$/, '')] || null : null;

  return {
    programTag,
    teamTag,
    // ASCII twins: the emoji is for reading, these are for grepping and sorting.
    programCode: stem,
    teamCode: tc ? `${stem}·${tc}` : null,
    stint: {
      sport: String(sport).toLowerCase(),
      sportCode: sp.code,
      program,
      league: lg?.label || league || null,
      team: team || null,
      school,
      season,
      seasonCode: sc,
      grade,
      gradeLabel: gl,
      role,
      jersey,
    },
  };
}

/** Did two people actually play together? Same team tag, nothing weaker. */
export const playedTogether = (a, b) =>
  Boolean(a?.teamTag && b?.teamTag && a.teamTag === b.teamTag);

/** Same program and season but different rosters — adjacent, not teammates. */
export const sameProgram = (a, b) =>
  Boolean(a?.programTag && b?.programTag && a.programTag === b.programTag && !playedTogether(a, b));
