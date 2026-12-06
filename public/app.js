/*
 * People Graph — front end. No framework, no build step.
 */

const $ = (sel) => document.querySelector(sel);
const api = (path) => fetch(path, { headers: { Accept: 'application/json' } }).then(async (r) => {
  const j = await r.json();
  if (r.status === 401 && j.login) { showLogin(); throw new Error('login required'); }
  return j;
});

const state = {
  view: 'people',
  q: '',
  facet: 'all',
  tag: 'all',
  deceased: false,
  slug: null,
  people: [],
};

/* ── Helpers ────────────────────────────────────────────────────────────── */

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function initials(name) {
  const parts = String(name).replace(/"[^"]*"/g, '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0][0] || '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase();
}

const TIER_LABEL = { inner: 'Inner', close: 'Close', active: 'Active', periphery: 'Periphery', dormant: 'Ancestor' };

function prettyDate(iso) {
  if (!iso) return '';
  if (iso.startsWith('--')) {
    const [m, d] = iso.slice(2).split('-');
    return new Date(Date.UTC(2000, +m - 1, +d)).toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' });
  }
  const dt = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(+dt)) return iso;
  return dt.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
}

const telHref = (v) => `tel:${String(v).replace(/[^\d+]/g, '')}`;
const mapHref = (v) => `https://maps.apple.com/?q=${encodeURIComponent(String(v).replace(/\n/g, ', '))}`;

function avatar(p, cls = 'avatar') {
  const dead = p.deceased ? ' is-deceased' : '';
  if (p.photo) return `<span class="${cls}${dead} has-photo" data-facet="${esc(p.facet)}" aria-hidden="true"><img src="${esc(p.photo)}" alt="" loading="lazy" onerror="this.remove()">${esc(initials(p.name))}</span>`;
  return `<span class="${cls}${dead}" data-facet="${esc(p.facet)}" aria-hidden="true">${esc(initials(p.name))}</span>`;
}

/* ── List pane ──────────────────────────────────────────────────────────── */

let listSeq = 0;
async function loadList() {
  const seq = ++listSeq;
  if (typeof loadTags === 'function') loadTags();
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  if (state.facet !== 'all') params.set('facet', state.facet);
  if (state.tag !== 'all') params.set('tag', state.tag);
  if (state.deceased) params.set('deceased', '1');
  state.listParams = params.toString();
  const data = await api(`/api/people?${params}`);
  if (seq !== listSeq) return;            // a newer keystroke's results win
  state.people = data.people;
  $('#brandCount').textContent = `${data.count}`;
  renderListTools(data.count);
  renderList();
}

/*
 * Export / print menus. Plain <details> + <a href download> so they work on
 * iPhone Safari with no JS download tricks; the server streams the file.
 */
function exportMenu(query, label, { everything = false } = {}) {
  const link = (fmt, text) => `<a class="menu-item" href="/api/export?${query}&format=${fmt}" download>${text}</a>`;
  const all = (fmt, text) => `<a class="menu-item" href="/api/export?scope=all&format=${fmt}" download>${text}</a>`;
  return `<details class="menu">
    <summary class="btn">${esc(label)}</summary>
    <div class="menu-pop">
      ${link('xlsx', 'Excel (.xlsx)')}${link('csv', 'CSV')}${link('vcf', 'Contacts (vCard)')}
      ${everything ? `<div class="menu-sep">Everything</div>${all('xlsx', 'Everyone — Excel')}${all('csv', 'Everyone — CSV')}${all('vcf', 'Everyone — vCard')}
        <a class="menu-item" href="/print?scope=all" target="_blank" rel="noopener">Everyone — Print</a>` : ''}
    </div>
  </details>`;
}

function renderListTools(count) {
  const q = `scope=list${state.listParams ? `&${state.listParams}` : ''}`;
  $('#listTools').innerHTML = `
    <span class="list-count">${count} ${count === 1 ? 'person' : 'people'}</span>
    ${exportMenu(q, `Export ${count}`, { everything: true })}
    <details class="menu">
      <summary class="btn">Print</summary>
      <div class="menu-pop">
        <a class="menu-item" href="/print?${q}" target="_blank" rel="noopener">Directory</a>
        <a class="menu-item" href="/print?${q}&cards=1" target="_blank" rel="noopener">Directory + cards</a>
      </div>
    </details>`;
}

// One menu open at a time; tap outside closes.
document.addEventListener('click', (e) => {
  for (const d of document.querySelectorAll('details.menu[open]')) if (!d.contains(e.target)) d.open = false;
});

function renderList() {
  const el = $('#list');
  if (!state.people.length) {
    el.innerHTML = `<div class="list-empty">No one matches “${esc(state.q)}”.</div>`;
    return;
  }
  let html = '';
  let lastTier = null;
  for (const p of state.people) {
    if (p.tier !== lastTier) {
      html += `<div class="group-head">${esc(TIER_LABEL[p.tier] || p.tier)}</div>`;
      lastTier = p.tier;
    }
    const sub = [p.title && p.company ? `${p.title} · ${p.company}` : (p.company || p.title), p.location]
      .filter(Boolean).join(' · ');
    html += `
      <button class="row${p.slug === state.slug ? ' is-active' : ''}" data-slug="${esc(p.slug)}" role="listitem">
        ${avatar(p)}
        <span class="row-main">
          <span class="row-name">${esc(p.name)}${p.deceased ? ' <span class="kin-age">†</span>' : ''}</span>
          ${sub ? `<span class="row-sub">${esc(sub)}</span>` : ''}
        </span>
        <span class="row-meta">
          ${p.hasConflict ? '<span class="pill pill-warn" title="Unresolved conflict">!</span>' : ''}
          ${p.age !== null && !p.deceased ? `<span class="kin-age">${p.age}</span>` : ''}
        </span>
      </button>`;
  }
  el.innerHTML = html;
}

/* ── Detail: person ─────────────────────────────────────────────────────── */

function kinCard(household) {
  if (!household.length) {
    return `<div class="card">
      <h3 class="card-title">Household &amp; connections</h3>
      <p class="gap-why">No relationships recorded yet. This is exactly what the graph is for — add one and it shows up on both people at once.</p>
      <button class="btn btn-primary" data-action="add-edge">+ Add the first one</button>
    </div>`;
  }
  const total = household.reduce((n, g) => n + g.members.length, 0);
  const groups = household.map((g) => `
    <div class="kin-group">
      <div class="kin-group-label">${esc(g.label)}${g.derived ? ' <span class="kin-age" title="Deduced from recorded relationships, not stored directly">via graph</span>' : ''}</div>
      <div class="kin-list">
        ${g.members.map((m) => `
          <button class="kin${m.missing ? ' is-missing' : ''}" data-slug="${esc(m.slug)}">
            <span class="kin-dot"></span>
            <span class="kin-name" title="${esc(m.name)}">${esc(m.name)}${m.deceased ? ' †' : ''}</span>
            ${m.age !== null && !m.deceased ? `<span class="kin-age">${m.age}</span>` : ''}
          </button>`).join('')}
      </div>
    </div>`).join('');
  return `<div class="card">
    <h3 class="card-title">Household &amp; connections <span class="count">${total}</span></h3>
    <div class="kin-grid">${groups}</div>
  </div>`;
}

function contactCard(p) {
  const rows = [];
  if (p.birthday) {
    rows.push(['Birthday', `${esc(prettyDate(p.birthday))}${p.age !== null && !p.deceased ? ` <span class="kin-age">· ${p.age}</span>` : ''}`]);
  }
  if (p.anniversary) rows.push(['Anniversary', esc(prettyDate(p.anniversary))]);
  if (p.deceased) rows.push(['Died', esc(prettyDate(p.deceased) || p.deceased)]);
  if (p.location) rows.push(['Location', esc(p.location)]);
  for (const ph of p.phones) rows.push([esc(ph.label || 'Phone'), `<a href="${telHref(ph.value)}">${esc(ph.value)}</a>`]);
  for (const em of p.emails) rows.push([esc(em.label || 'Email'), `<a href="mailto:${esc(em.value)}">${esc(em.value)}</a>`]);
  // The same place can appear twice with different line breaks; show it once.
  const seenAddr = new Set();
  for (const ad of p.addresses) {
    const key = String(ad.value).toLowerCase().replace(/[\s,]+/g, ' ').trim();
    if (seenAddr.has(key)) continue;
    seenAddr.add(key);
    rows.push([esc(ad.label || 'Address'), `<a class="addr" href="${mapHref(ad.value)}">${esc(ad.value)}</a>`]);
  }
  if (p.linkedin) rows.push(['LinkedIn', `<a href="${esc(p.linkedin)}" rel="noreferrer">profile</a>`]);
  if (!rows.length) return '';
  return `<div class="card">
    <h3 class="card-title">Details</h3>
    <dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
  </div>`;
}

function tagsCard(title, items) {
  if (!items?.length) return '';
  return `<div class="card">
    <h3 class="card-title">${esc(title)}</h3>
    <div class="tag-row">${items.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
  </div>`;
}

function factsCard(byCategory, supersededCount) {
  const cats = Object.entries(byCategory);
  if (!cats.length) return '';
  cats.sort((a, b) => b[1].length - a[1].length);
  const total = cats.reduce((n, [, v]) => n + v.length, 0);
  return `<div class="card">
    <h3 class="card-title">What we know <span class="count">${total}${supersededCount ? ` · ${supersededCount} superseded` : ''}</span></h3>
    ${cats.map(([cat, fs]) => `
      <div class="fact-cat">${esc(cat)}</div>
      ${fs.map((f) => `<div class="fact"><span class="fact-bullet">·</span><span>${esc(f.fact)}${f.timestamp ? ` <span class="fact-date">${esc(f.timestamp)}</span>` : ''}</span></div>`).join('')}
    `).join('')}
  </div>`;
}

function conflictsCard(conflicts) {
  if (!conflicts?.length) return '';
  return `<div class="card">
    <h3 class="card-title">Conflicts</h3>
    ${conflicts.map((c) => `
      <div class="conflict${c.resolved ? ' is-resolved' : ''}">
        <div class="conflict-field">${esc(c.field)}${c.resolved ? ' — resolved' : ''}</div>
        ${(c.values || []).map((v) => `<div class="conflict-val">${esc(v.value)} <span class="src">${esc(v.source || '')}</span></div>`).join('')}
        ${c.resolution ? `<div class="conflict-val"><strong>→ ${esc(c.resolution.value)}</strong> <span class="src">${esc(c.resolution.source || '')}</span></div>` : ''}
        ${c.note ? `<div class="src">${esc(c.note)}</div>` : ''}
      </div>`).join('')}
  </div>`;
}

async function showPerson(slug) {
  state.slug = slug;
  state.view = 'people';
  renderList();
  document.body.dataset.mobileView = 'detail';
  const p = await api(`/api/person/${encodeURIComponent(slug)}`);
  if (p.error) { $('#detail').innerHTML = `<div class="empty"><h2>Not found</h2><p>${esc(p.error)}</p></div>`; return; }

  const role = [p.title, p.company].filter(Boolean).join(' @ ');
  const comp = await api('/api/completeness').then(
    (c) => c.worklist.find((w) => w.slug === p.slug) || null).catch(() => null);
  const completionBadge = comp
    ? `<span class="pill pill-ghost" title="Missing: ${esc(comp.missing.map((m) => m.label).join(', '))}">${comp.score}% complete</span>`
    : '<span class="pill pill-ghost chip-done">100% complete</span>';
  const badges = [
    `<span class="pill ${p.tier === 'inner' ? 'pill-inner' : 'pill-ghost'}">${esc(TIER_LABEL[p.tier] || p.tier)}</span>`,
    `<span class="pill pill-ghost">${esc(p.facet)}</span>`,
    ...(p.sports || []).map((t) => `<span class="pill pill-ghost">${esc(t)}</span>`),
    ...(p.tags || []).map((t) => `<span class="pill pill-ghost">#${esc(t)}</span>`),
    p.isFamily ? '<span class="pill pill-ghost">family</span>' : '',
    p.deceased ? '<span class="pill pill-ghost">deceased</span>' : '',
    p.hasConflict ? '<span class="pill pill-warn">conflict</span>' : '',
  ].filter(Boolean).join('');

  $('#detail').innerHTML = `
    <div class="detail-inner">
      <button class="back-btn" id="backBtn">← All people</button>
      <div class="person-head">
        ${avatar(p, 'avatar avatar-lg')}
        <div class="person-title">
          <h1 class="person-name">${esc(p.name)}</h1>
          ${p.nicknames.length ? `<div class="person-aka">also ${p.nicknames.map(esc).join(' · ')}</div>` : ''}
          ${role ? `<div class="person-role">${esc(role)}</div>` : ''}
        </div>
        <div class="head-actions">
          <button class="btn" data-action="edit">Edit</button>
          <button class="btn" data-action="add-edge">+ Relationship</button>
          <button class="btn" data-action="add-fact">+ Fact</button>
          ${exportMenu(`scope=person&slug=${encodeURIComponent(p.slug)}`, 'Export')}
          <a class="btn" href="/print?scope=person&slug=${encodeURIComponent(p.slug)}" target="_blank" rel="noopener">Print</a>
        </div>
      </div>
      <div class="badges">${badges}${completionBadge}</div>
      ${kinCard(p.household)}
      ${contactCard(p)}
      ${tagsCard('Talk about', p.talkAbout)}
      ${tagsCard('Hobbies', p.personalContext?.hobbies)}
      ${tagsCard('Interests', p.personalContext?.interests)}
      ${tagsCard('Makes them feel seen', p.feelSpecial)}
      ${conflictsCard(p.conflicts)}
      ${factsCard(p.factsByCategory, p.supersededCount)}
      ${p.notes ? `<div class="card"><h3 class="card-title">Notes</h3><div style="font-size:14px;color:var(--ink-2)">${esc(p.notes)}</div></div>` : ''}
      <div class="prov">
        ${p.provenance?.sources?.length ? `Sources: ${p.provenance.sources.map(esc).join(' · ')}<br>` : ''}
        ${p.aliases.length ? `Also known in the files as: ${p.aliases.map(esc).join(', ')}<br>` : ''}
        Record <code>${esc(p.slug)}</code>${p.lastUpdated ? ` · updated ${esc(p.lastUpdated)}` : ''}
      </div>
    </div>`;
  state.slugName = p.name;
  $('#detail').scrollTop = 0;
}

/* ── Detail: birthdays ──────────────────────────────────────────────────── */

async function showBirthdays() {
  const data = await api('/api/birthdays?days=90');
  const within = (n) => data.birthdays.filter((b) => b.until <= n);
  const section = (title, rows) => rows.length ? `
    <div class="card">
      <h3 class="card-title">${esc(title)} <span class="count">${rows.length}</span></h3>
      ${rows.map((b) => `
        <button class="bday" data-slug="${esc(b.slug)}">
          <span class="bday-when ${b.until === 0 ? 'is-today' : b.until <= 7 ? 'is-soon' : ''}">${b.until === 0 ? 'today' : `${b.until}d`}</span>
          ${avatar(b)}
          <span class="row-main">
            <span class="row-name">${esc(b.name)}</span>
            <span class="row-sub">${esc(prettyDate(b.birthday))}</span>
          </span>
          ${b.turning !== null ? `<span class="bday-turning">turns ${b.turning}</span>` : ''}
        </button>`).join('')}
    </div>` : '';

  const next30 = within(30);
  const rest = data.birthdays.filter((b) => b.until > 30);
  $('#detail').innerHTML = `
    <div class="detail-inner">
      <button class="back-btn" id="backBtn">← All people</button>
      <h1 class="person-name" style="margin-bottom:16px">Birthdays</h1>
      ${next30.length ? '' : '<p class="gap-why">Nobody in the next 30 days.</p>'}
      ${section('Next 30 days', next30)}
      ${section('31 to 90 days', rest)}
      <div class="prov">Deceased family are excluded by design — they stay in the graph for lineage, not for reminders.</div>
    </div>`;
  document.body.dataset.mobileView = 'detail';
}

/* ── Detail: gaps ───────────────────────────────────────────────────────── */

async function showGaps() {
  const data = await api('/api/gaps');
  $('#detail').innerHTML = `
    <div class="detail-inner">
      <button class="back-btn" id="backBtn">← All people</button>
      <h1 class="person-name" style="margin-bottom:6px">Gaps</h1>
      <p class="gap-why" style="margin-bottom:20px">What the graph is missing, so you know what to fill in next.</p>
      ${data.gaps.map((g) => `
        <div class="card">
          <h3 class="card-title">${esc(g.label)} <span class="count">${g.count}</span></h3>
          <p class="gap-why">${esc(g.why)}</p>
          ${g.count
            ? `<div class="gap-names">${g.people.slice(0, 60).map((p) => `<button class="gap-name" data-slug="${esc(p.slug)}">${esc(p.name)}</button>`).join('')}
               ${g.count > 60 ? `<span class="tag">+${g.count - 60} more</span>` : ''}</div>`
            : '<div class="tag-row"><span class="tag">none</span></div>'}
        </div>`).join('')}
    </div>`;
  document.body.dataset.mobileView = 'detail';
}

/* ── Overview stat tiles ────────────────────────────────────────────────── */

async function showOverview() {
  const s = await api('/api/stats');
  const tile = (value, label, detail, alert = false) => `
    <div class="stat${alert ? ' is-alert' : ''}">
      <div class="stat-value">${esc(value)}</div>
      <div class="stat-label">${esc(label)}</div>
      ${detail ? `<div class="stat-detail">${esc(detail)}</div>` : ''}
    </div>`;
  $('#statRow').innerHTML = [
    tile(s.living, 'people', `+${s.deceased} ancestors`),
    tile(s.edges, 'relationships', 'both directions resolved'),
    tile(s.withBirthday, 'birthdays', `${s.living - s.withBirthday} still missing`),
    s.focusNames.length ? tile(s.focusFriends, `${s.focusNames.join(' & ')}'s friends & teammates`, s.focusFriends ? '' : 'paste a roster in Import') : '',
    tile(s.openConflicts, 'open conflicts', s.openConflicts ? 'needs your call' : 'all arbitrated', s.openConflicts > 0),
  ].join('');
  $('#footStatus').textContent = `${s.people} records · ${s.facts} facts · files are the source of truth`;
  if (!s.people) {
    $('#statRow').insertAdjacentHTML('afterend', `<div class="card" style="margin-top:16px;text-align:left">
      <h3 class="card-title">Getting started</h3>
      <p class="gap-why">Bring people in from your phone's contacts or a spreadsheet, paste a team roster, or add people one at a time.</p>
      <div class="rv-bulk" style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-primary" data-goto="import">Import contacts</button>
        <button class="btn" data-goto="quick">Quick add</button>
        <button class="btn" data-demo="load">Load demo data</button>
      </div></div>`);
  }
}

/* ── Routing ────────────────────────────────────────────────────────────── */

function setView(view) {
  state.view = view;
  for (const t of document.querySelectorAll('.tab')) t.classList.toggle('is-active', t.dataset.view === view);
  if (view === 'birthdays') showBirthdays();
  else if (view === 'gaps') showGaps();
  else if (view === 'complete') showComplete();
  else if (view === 'import') showImport();
  else if (view === 'settings') showSettings();
  else if (state.slug) showPerson(state.slug);
  else resetDetail();
}

function resetDetail() {
  state.slug = null;
  document.body.dataset.mobileView = 'list';
  $('#detail').innerHTML = `
    <div class="empty" id="emptyState">
      <div class="empty-art" aria-hidden="true"></div>
      <h2>Pick someone</h2>
      <p>Search by name, town, team, or anything written in a fact. Press <kbd>/</kbd> to jump to search.</p>
      <div class="stat-row" id="statRow"></div>
    </div>`;
  showOverview();
  renderList();
}

/* ── Events ─────────────────────────────────────────────────────────────── */

let searchTimer;
$('#search').addEventListener('input', (e) => {
  state.q = e.target.value.trim();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadList, 110);
});

document.addEventListener('keydown', (e) => {
  if (e.key === '/' && document.activeElement !== $('#search')) { e.preventDefault(); $('#search').focus(); }
  if (e.key === 'Escape') { $('#search').blur(); }
});

for (const chip of document.querySelectorAll('.chip')) {
  chip.addEventListener('click', () => {
    state.facet = chip.dataset.facet;
    for (const c of document.querySelectorAll('.chip')) c.classList.toggle('is-active', c === chip);
    loadList();
  });
}


$('#showDeceased').addEventListener('change', (e) => { state.deceased = e.target.checked; loadList(); });

for (const tab of document.querySelectorAll('.tab')) {
  tab.addEventListener('click', () => { setView(tab.dataset.view); closeMenu(); });
}

/* Narrow screens: tabs live in a dropdown behind one Menu button. */
function closeMenu() { document.body.classList.remove('menu-open'); $('#menuBtn')?.setAttribute('aria-expanded', 'false'); syncMenu(); }
function syncMenu() {
  const active = document.querySelector('.tab.is-active');
  if (active) $('#menuLabel').textContent = active.childNodes[0].textContent.trim();
  // Total pending reviews shown on the closed menu button.
  const n = [...document.querySelectorAll('.tabs .tab-badge')].filter((b) => !b.hidden).reduce((a, b) => a + (Number(b.textContent) || 0), 0);
  const mb = $('#menuBadge'); mb.hidden = !n; mb.textContent = n;
}
$('#menuBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  const open = document.body.classList.toggle('menu-open');
  $('#menuBtn').setAttribute('aria-expanded', String(open));
});
document.addEventListener('click', (e) => { if (!e.target.closest('#tabsNav, #menuBtn')) closeMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
setInterval(syncMenu, 1500);

// One delegated handler: every place a person's name appears is clickable.
document.addEventListener('click', (e) => {
  const act = e.target.closest('[data-action]');
  if (act && state.slug) {
    e.stopPropagation();
    if (act.dataset.action === 'edit') editPerson(state.slug);
    if (act.dataset.action === 'add-edge') addEdgeDialog(state.slug, state.slugName || '');
    if (act.dataset.action === 'add-fact') addFactDialog(state.slug);
    return;
  }
  const hit = e.target.closest('[data-slug]');
  if (hit) {
    if (state.view !== 'people') { state.view = 'people'; for (const t of document.querySelectorAll('.tab')) t.classList.toggle('is-active', t.dataset.view === 'people'); }
    showPerson(hit.dataset.slug);
    return;
  }
  if (e.target.closest('#backBtn')) resetDetail();
});

$('#addPersonBtn').addEventListener('click', () => quickAddDialog());

$('#themeToggle').addEventListener('click', () => {
  const cur = document.documentElement.dataset.theme;
  const next = cur === 'dark' ? 'light' : cur === 'light' ? 'auto' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('pg-theme', next); } catch { /* private mode */ }
});
try {
  const saved = localStorage.getItem('pg-theme');
  if (saved) document.documentElement.dataset.theme = saved;
} catch { /* private mode */ }

/* ── Boot: setup → login → app ──────────────────────────────────────────── */

let SETTINGS = null;
async function boot() {
  SETTINGS = await fetch('/api/settings').then((r) => r.json());
  if (SETTINGS.locked && !SETTINGS.authed) { showLogin(); return; }
  if (!SETTINGS.configured) { showSetup(); return; }
  document.body.classList.remove('is-gate');
  const hh = SETTINGS.householdName;
  document.title = hh ? `${appName()} — ${hh}` : appName();
  $('#brandName').textContent = appName();
  loadList();
  showOverview();
  refreshImportBadge();
  document.body.dataset.mobileView = 'list';
}

/* ══ Writing ══════════════════════════════════════════════════════════════
 * Everything below saves straight to person.json on the server. Files stay the
 * source of truth; the server re-reads them on every request.
 */

const send = async (method, path, body) => {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const out = await res.json().catch(() => ({ error: 'bad response' }));
  if (!res.ok || out.error) throw new Error(out.error || `HTTP ${res.status}`);
  return out;
};

let vocab = { rels: [], symmetric: [] };
api('/api/vocab').then((v) => { vocab = v; });

const REL_LABEL = {
  'parent-of': 'is parent of', 'child-of': 'is child of',
  'step-parent-of': 'is step-parent of', 'step-child-of': 'is step-child of',
  'sibling-of': 'is sibling of', 'step-sibling-of': 'is step-sibling of',
  'spouse-of': 'is married to', 'former-spouse-of': 'was married to',
  'grandparent-of': 'is grandparent of', 'grandchild-of': 'is grandchild of',
  'aunt-uncle-of': 'is aunt/uncle of', 'niece-nephew-of': 'is niece/nephew of',
  'friend-of': 'is friends with', 'teammate-of': 'is a teammate of',
  'classmate-of': 'is a classmate of', 'colleague-of': 'works with',
  'manager-of': 'manages', 'reports-to': 'reports to',
  'introduced-by': 'was introduced by', 'introduced': 'introduced',
};

/* ── Modal ──────────────────────────────────────────────────────────────── */

function modal(html) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal">${html}</div>`;
  const close = () => back.remove();
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  document.addEventListener('keydown', function esc(e) {
    if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); }
  });
  document.body.appendChild(back);
  return { el: back, close };
}

/* ── Typeahead over existing people ─────────────────────────────────────── */

function attachTypeahead(input, listEl, onPick, { allowNew = true, exclude = null } = {}) {
  let rows = [];
  let cursor = -1;
  const render = () => {
    const q = input.value.trim();
    if (!q) { listEl.innerHTML = ''; return; }
    const html = rows.map((p, i) => `
      <button type="button" class="ta-item${i === cursor ? ' is-cursor' : ''}" data-pick="${esc(p.slug)}">
        ${esc(p.name)}<span class="muted">${esc(p.tier)}${p.age !== null ? ` · ${p.age}` : ''}</span>
      </button>`).join('');
    const newRow = allowNew
      ? `<button type="button" class="ta-item ta-new" data-new="1">+ Create “${esc(q)}” as a new person</button>` : '';
    listEl.innerHTML = html + newRow;
  };
  const search = async () => {
    const q = input.value.trim();
    if (!q) { rows = []; render(); return; }
    const data = await api(`/api/people?q=${encodeURIComponent(q)}&deceased=1`);
    rows = data.people.filter((p) => p.slug !== exclude).slice(0, 8);
    cursor = -1;
    render();
  };
  let t;
  input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(search, 120); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); cursor = Math.min(cursor + 1, rows.length - 1); render(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); cursor = Math.max(cursor - 1, -1); render(); }
    if (e.key === 'Enter' && cursor >= 0) { e.preventDefault(); onPick({ slug: rows[cursor].slug, name: rows[cursor].name }); listEl.innerHTML = ''; }
  });
  listEl.addEventListener('click', (e) => {
    const pick = e.target.closest('[data-pick]');
    const mk = e.target.closest('[data-new]');
    if (pick) { const p = rows.find((r) => r.slug === pick.dataset.pick); onPick({ slug: p.slug, name: p.name }); }
    else if (mk) onPick({ slug: null, name: input.value.trim() });
    listEl.innerHTML = '';
  });
}

/* ── Add a person ───────────────────────────────────────────────────────── */

function addPersonDialog() {
  const m = modal(`
    <h3>Add a person</h3>
    <p class="sub">Only the name is required. Everything else can come later — that is the point.</p>
    <div class="field"><label>Name</label><input class="input" id="npName" autocomplete="off" placeholder="e.g. Sam Rivera"></div>
    <div class="field-row">
      <div class="field"><label>Group</label><select class="input" id="npFacet">
        <option value="personal">Personal</option><option value="professional">Work</option><option value="unclassified">Not sure yet</option>
      </select></div>
      <div class="field"><label>Closeness</label><select class="input" id="npTier">
        <option value="active" selected>Active</option><option value="close">Close</option><option value="inner">Inner</option><option value="periphery">Periphery</option>
      </select></div>
    </div>
    <div class="field"><label>Birthday <span class="field-hint">optional</span></label><input class="input" id="npBday" placeholder="2013-04-05 or --04-05"></div>
    <div class="edit-bar"><span class="save-note" id="npNote"></span><span class="spacer"></span>
      <button class="btn" id="npCancel">Cancel</button>
      <button class="btn btn-primary" id="npSave">Add</button></div>`);

  const note = m.el.querySelector('#npNote');
  m.el.querySelector('#npName').focus();
  m.el.querySelector('#npCancel').onclick = m.close;
  m.el.querySelector('#npSave').onclick = async () => {
    const body = {
      name: m.el.querySelector('#npName').value.trim(),
      facet: m.el.querySelector('#npFacet').value,
      tier: m.el.querySelector('#npTier').value,
    };
    const bd = m.el.querySelector('#npBday').value.trim();
    if (bd) body.birthday = bd;
    try {
      note.className = 'save-note'; note.textContent = 'Saving…';
      const r = await send('POST', '/api/person', body);
      m.close();
      await loadList();
      showPerson(r.slug);
    } catch (err) { note.className = 'save-note is-err'; note.textContent = err.message; }
  };
}

/* ── Add a relationship ─────────────────────────────────────────────────── */

function addEdgeDialog(slug, name) {
  const opts = vocab.rels.map((r) => `<option value="${esc(r)}">${esc(REL_LABEL[r] || r)}</option>`).join('');
  const m = modal(`
    <h3>Add a relationship</h3>
    <p class="sub">Enter it from either side — the graph stores one copy and shows it on both people.</p>
    <div class="field"><label>${esc(name)}…</label><select class="input" id="aeRel">${opts}</select></div>
    <div class="field typeahead">
      <label>…this person</label>
      <input class="input" id="aeWho" autocomplete="off" placeholder="Search, or type a new name">
      <div class="ta-list" id="aeList"></div>
      <div class="field-hint" id="aePicked">Nobody selected yet.</div>
    </div>
    <div class="edit-bar"><span class="save-note" id="aeNote"></span><span class="spacer"></span>
      <button class="btn" id="aeCancel">Cancel</button>
      <button class="btn btn-primary" id="aeSave" disabled>Link</button></div>`);

  let picked = null;
  const note = m.el.querySelector('#aeNote');
  const saveBtn = m.el.querySelector('#aeSave');
  const pickedEl = m.el.querySelector('#aePicked');
  m.el.querySelector('#aeRel').value = 'parent-of';
  m.el.querySelector('#aeWho').focus();

  attachTypeahead(m.el.querySelector('#aeWho'), m.el.querySelector('#aeList'), (p) => {
    picked = p;
    m.el.querySelector('#aeWho').value = p.name;
    pickedEl.innerHTML = p.slug
      ? `Linking to <strong>${esc(p.name)}</strong>.`
      : `Will create <strong>${esc(p.name)}</strong> as a new record.`;
    saveBtn.disabled = false;
  }, { exclude: slug });

  m.el.querySelector('#aeCancel').onclick = m.close;
  saveBtn.onclick = async () => {
    try {
      note.className = 'save-note'; note.textContent = 'Saving…';
      const body = { rel: m.el.querySelector('#aeRel').value };
      if (picked.slug) body.target = picked.slug; else body.targetName = picked.name;
      await send('POST', `/api/person/${encodeURIComponent(slug)}/edge`, body);
      m.close();
      await loadList();
      showPerson(slug);
    } catch (err) { note.className = 'save-note is-err'; note.textContent = err.message; }
  };
}

/* ── Add a fact ─────────────────────────────────────────────────────────── */

function addFactDialog(slug) {
  const cats = ['preference', 'relationship', 'activity', 'milestone', 'status', 'location', 'note'];
  const m = modal(`
    <h3>Add something you know</h3>
    <p class="sub">A detail you would want surfaced before you next see them.</p>
    <div class="field"><label>Fact</label><textarea class="input" id="afText" placeholder="e.g. Dad coaches the defense; mom runs the snack schedule"></textarea></div>
    <div class="field"><label>Category</label><select class="input" id="afCat">${cats.map((c) => `<option>${c}</option>`).join('')}</select></div>
    <div class="edit-bar"><span class="save-note" id="afNote"></span><span class="spacer"></span>
      <button class="btn" id="afCancel">Cancel</button>
      <button class="btn btn-primary" id="afSave">Add</button></div>`);
  const note = m.el.querySelector('#afNote');
  m.el.querySelector('#afText').focus();
  m.el.querySelector('#afCancel').onclick = m.close;
  m.el.querySelector('#afSave').onclick = async () => {
    try {
      note.className = 'save-note'; note.textContent = 'Saving…';
      await send('POST', `/api/person/${encodeURIComponent(slug)}/fact`, {
        fact: m.el.querySelector('#afText').value,
        category: m.el.querySelector('#afCat').value,
      });
      m.close();
      showPerson(slug);
    } catch (err) { note.className = 'save-note is-err'; note.textContent = err.message; }
  };
}

/* ── Inline edit of a person ────────────────────────────────────────────── */

function multiRows(kind, items, labels) {
  const row = (v = { value: '', label: labels[0] }) => `
    <div class="multi-row" data-kind="${kind}">
      <select class="input ta-label">${labels.map((l) => `<option${l === v.label ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <input class="input ta-value" value="${esc(v.value)}">
      <button type="button" class="btn btn-ghost btn-danger" data-drop="1">✕</button>
    </div>`;
  return (items.length ? items.map(row).join('') : row()) +
    `<button type="button" class="btn btn-ghost" data-add="${kind}">+ add</button>`;
}

async function editPerson(slug) {
  const p = await api(`/api/person/${encodeURIComponent(slug)}`);
  const m = modal(`
    <h3>Edit ${esc(p.name)}</h3>
    <p class="sub">Saves straight to the file.</p>
    <div class="field"><label>Photo</label>
      <div class="photo-edit">${avatar(p, 'avatar avatar-lg')}
        <input type="file" id="epPhoto" accept="image/jpeg,image/png,image/gif,image/webp">
        <button type="button" class="btn" id="epPhotoUp">Upload photo</button>
        <span class="save-note" id="epPhotoNote"></span></div></div>
    <div class="field"><label>Name</label><input class="input" id="epName" value="${esc(p.name)}"></div>
    <div class="field-row">
      <div class="field"><label>Birthday</label><input class="input" id="epBday" value="${esc(p.birthday || '')}" placeholder="2013-04-05 or --04-05"></div>
      <div class="field"><label>Anniversary</label><input class="input" id="epAnniv" value="${esc(p.anniversary || '')}" placeholder="yyyy-mm-dd"></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Group</label><select class="input" id="epFacet">
        ${['personal', 'professional', 'unclassified'].map((f) => `<option${f === p.facet ? ' selected' : ''}>${f}</option>`).join('')}
      </select></div>
      <div class="field"><label>Closeness</label><select class="input" id="epTier">
        ${['inner', 'close', 'active', 'periphery', 'dormant'].map((t) => `<option${t === p.tier ? ' selected' : ''}>${t}</option>`).join('')}
      </select></div>
    </div>
    <div class="field"><label>Location</label><input class="input" id="epLoc" value="${esc(p.location || '')}"></div>
    <div class="field"><label>Phones</label><div id="epPhones">${multiRows('phones', p.phones, ['mobile', 'home', 'work', 'other'])}</div></div>
    <div class="field"><label>Emails</label><div id="epEmails">${multiRows('emails', p.emails, ['personal', 'work', 'school', 'other'])}</div></div>
    <div class="field"><label>Addresses</label><div id="epAddr">${multiRows('addresses', p.addresses, ['home', 'work', 'other'])}</div></div>
    <div class="field"><label>Hobbies <span class="field-hint">comma separated</span></label>
      <input class="input" id="epHobbies" value="${esc((p.personalContext?.hobbies || []).join(', '))}"></div>
    <div class="field"><label>Interests <span class="field-hint">comma separated</span></label>
      <input class="input" id="epInterests" value="${esc((p.personalContext?.interests || []).join(', '))}"></div>
    <div class="field"><label>Tags <span class="field-hint">comma separated, e.g. neighbors, book-club</span></label>
      <input class="input" id="epTags" value="${esc((p.tags || []).join(', '))}"></div>
    <div class="field"><label>Notes</label><textarea class="input" id="epNotes">${esc(p.notes || '')}</textarea></div>
    <div class="edit-bar"><span class="save-note" id="epNote"></span><span class="spacer"></span>
      <button class="btn" id="epCancel">Cancel</button>
      <button class="btn btn-primary" id="epSave">Save</button></div>`);

  m.el.addEventListener('click', (e) => {
    const drop = e.target.closest('[data-drop]');
    if (drop) { drop.closest('.multi-row').remove(); return; }
    const add = e.target.closest('[data-add]');
    if (add) {
      const kind = add.dataset.add;
      const labels = { phones: ['mobile', 'home', 'work', 'other'], emails: ['personal', 'work', 'school', 'other'], addresses: ['home', 'work', 'other'] }[kind];
      add.insertAdjacentHTML('beforebegin', `
        <div class="multi-row" data-kind="${kind}">
          <select class="input ta-label">${labels.map((l) => `<option>${l}</option>`).join('')}</select>
          <input class="input ta-value" value="">
          <button type="button" class="btn btn-ghost btn-danger" data-drop="1">✕</button>
        </div>`);
    }
  });

  const collect = (kind) => [...m.el.querySelectorAll(`.multi-row[data-kind="${kind}"]`)]
    .map((r) => ({ value: r.querySelector('.ta-value').value.trim(), label: r.querySelector('.ta-label').value }))
    .filter((r) => r.value);
  const list = (sel) => m.el.querySelector(sel).value.split(',').map((s) => s.trim()).filter(Boolean);

  m.el.querySelector('#epPhotoUp').onclick = async () => {
    const f = m.el.querySelector('#epPhoto').files[0];
    const pn = m.el.querySelector('#epPhotoNote');
    if (!f) { pn.className = 'save-note is-err'; pn.textContent = 'Choose an image first'; return; }
    if (f.size > 10 * 1024 * 1024) { pn.className = 'save-note is-err'; pn.textContent = 'Max 10 MB'; return; }
    pn.className = 'save-note'; pn.textContent = 'Uploading…';
    try {
      const r = await fetch(`/api/person/${encodeURIComponent(slug)}/photo`, { method: 'POST', headers: { 'Content-Type': f.type || 'image/jpeg' }, body: f });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || r.status);
      m.el.querySelector('.photo-edit .avatar').outerHTML = avatar({ ...p, photo: j.photo }, 'avatar avatar-lg');
      pn.textContent = 'Saved';
      loadList(); showPerson(slug);
    } catch (err) { pn.className = 'save-note is-err'; pn.textContent = err.message; }
  };

  const note = m.el.querySelector('#epNote');
  m.el.querySelector('#epCancel').onclick = m.close;
  m.el.querySelector('#epSave').onclick = async () => {
    try {
      note.className = 'save-note'; note.textContent = 'Saving…';
      await send('PATCH', `/api/person/${encodeURIComponent(slug)}`, {
        name: m.el.querySelector('#epName').value,
        birthday: m.el.querySelector('#epBday').value.trim(),
        anniversary: m.el.querySelector('#epAnniv').value.trim(),
        facet: m.el.querySelector('#epFacet').value,
        tier: m.el.querySelector('#epTier').value,
        location: m.el.querySelector('#epLoc').value.trim(),
        phones: collect('phones'), emails: collect('emails'), addresses: collect('addresses'),
        hobbies: list('#epHobbies'), interests: list('#epInterests'), tags: list('#epTags'),
        notes: m.el.querySelector('#epNotes').value,
      });
      m.close();
      await loadList();
      showPerson(slug);
    } catch (err) { note.className = 'save-note is-err'; note.textContent = err.message; }
  };
}

/* ── The Complete view ──────────────────────────────────────────────────── */

const ring = (pct) => `<span class="ring${pct === 100 ? ' is-done' : ''}" style="--pct:${pct}"><span>${pct}</span></span>`;

async function showComplete() {
  const d = await api('/api/completeness');
  const pctOf = (n) => (d.tracked ? (n / d.tracked) * 100 : 0);
  const t = Object.fromEntries(d.tiers.map((x) => [x.label, x.count]));

  $('#detail').innerHTML = `
    <div class="detail-inner">
      <button class="back-btn" id="backBtn">← All people</button>
      <h1 class="person-name" style="margin-bottom:4px">Complete the graph</h1>
      <p class="gap-why" style="margin-bottom:22px">Every person is scored out of 100 on the things that actually help you show up: birthday, a way to reach them, where they live, who their family is, what they are into.</p>

      <div class="card">
        <div class="hero-pct">
          <div><div class="hero-num">${d.overall}%</div></div>
          <div class="hero-sub"><strong>${d.complete} of ${d.tracked}</strong> fully complete.<br>Average record is ${d.overall}% filled in.</div>
        </div>
        <div class="bar">
          <i class="done" style="width:${pctOf(t.Done)}%"></i>
          <i class="near" style="width:${pctOf(t['Nearly there'])}%"></i>
          <i class="some" style="width:${pctOf(t.Started)}%"></i>
        </div>
        <div class="bar-key">
          <span><i style="background:var(--good)"></i>Done <b>${t.Done}</b></span>
          <span><i style="background:var(--accent)"></i>Nearly there <b>${t['Nearly there']}</b></span>
          <span><i style="background:var(--kin-friend)"></i>Started <b>${t.Started}</b></span>
          <span><i style="background:var(--surface-sunk)"></i>Name only <b>${t['Name only']}</b></span>
        </div>
      </div>

      ${d.squads.length ? `<div class="card">
        <h3 class="card-title">Squads</h3>
        ${d.squads.map((s) => `
          <div class="squad">
            ${ring(s.avg)}
            <div class="squad-main">
              <div class="squad-name">${esc(s.kidName)}'s friends &amp; teammates</div>
              <div class="squad-sub">${s.complete} of ${s.count} complete · average ${s.avg}%</div>
            </div>
            <span class="work-go">${s.count - s.complete} to go</span>
          </div>`).join('')}
      </div>` : ''}

      <div class="card">
        <h3 class="card-title">What is missing most</h3>
        <dl class="kv">${d.byField.map((f) => `<dt>${esc(f.label)}</dt><dd>${f.missing} ${f.missing === 1 ? 'person' : 'people'}</dd>`).join('')}</dl>
      </div>

      <div class="card">
        <h3 class="card-title">Next up <span class="count">closest to done, most useful first</span></h3>
        ${d.worklist.map((w) => `
          <button class="work" data-slug="${esc(w.slug)}">
            ${ring(w.score)}
            <span>
              <span class="work-name">${esc(w.name)}</span>
              <span class="work-missing">needs <span class="next">${esc(w.missing.slice(0, 2).map((x) => x.label.toLowerCase()).join(', '))}</span>${w.missing.length > 2 ? ` +${w.missing.length - 2}` : ''}</span>
            </span>
            <span class="work-go">open →</span>
          </button>`).join('')}
      </div>
    </div>`;
  document.body.dataset.mobileView = 'detail';
}


/* ══ Standalone additions: setup, login, import, quick-add, settings ═════════ */

const REL_CHOICES = ['friend-of', 'parent-of', 'child-of', 'step-parent-of', 'sibling-of', 'spouse-of', 'teammate-of', 'classmate-of', 'colleague-of', 'aunt-uncle-of', 'niece-nephew-of', 'grandparent-of', 'grandchild-of'];

/** Full-screen gate (login / first run) replaces the whole layout. */
function gate(html) {
  document.body.classList.add('is-gate');
  let g = $('#gate');
  if (!g) { g = document.createElement('div'); g.id = 'gate'; document.body.appendChild(g); }
  g.innerHTML = `<div class="gate-card">${html}</div>`;
  return g;
}
function closeGate() { $('#gate')?.remove(); document.body.classList.remove('is-gate'); }

const appName = () => SETTINGS?.appName || 'People Graph';

function showLogin() {
  const g = gate(`
    <h1 class="person-name">${esc(appName())}</h1>
    <p class="gap-why">This address book is password-protected.</p>
    <form id="loginForm">
      <div class="field"><label>Password</label><input class="input" type="password" id="lgPw" autocomplete="current-password" autofocus></div>
      <div class="edit-bar"><span class="save-note" id="lgNote"></span><span class="spacer"></span><button class="btn btn-primary">Unlock</button></div>
    </form>
    <p class="gap-why"><a href="#" id="lgForgot">Forgot password? Use recovery code</a></p>`);
  g.querySelector('#lgForgot').onclick = (e) => { e.preventDefault(); showRecover(); };
  g.querySelector('#loginForm').onsubmit = async (e) => {
    e.preventDefault();
    const note = g.querySelector('#lgNote');
    try { await send('POST', '/api/login', { password: g.querySelector('#lgPw').value }); closeGate(); boot(); }
    catch (err) { note.className = 'save-note is-err'; note.textContent = err.message; }
  };
}

function showRecover() {
  const g = gate(`
    <h1 class="person-name">Reset your password</h1>
    <p class="gap-why">Enter the recovery code you saved when the password was set (e.g. <code>ABCD-EFGH-…</code>), then choose a new password.</p>
    <form id="rcForm">
      <div class="field"><label>Recovery code</label><input class="input" id="rcCode" autocomplete="off" spellcheck="false" autofocus></div>
      <div class="field"><label>New password</label><input class="input" type="password" id="rcPw" autocomplete="new-password" placeholder="8+ characters"></div>
      <div class="edit-bar"><span class="save-note" id="rcNote"></span><span class="spacer"></span><button type="button" class="btn btn-ghost" id="rcBack">Back</button><button class="btn btn-primary">Reset password</button></div>
    </form>
    <p class="gap-why">No code? On the computer running the app, run <b>reset-password.bat</b> (Windows) or <code>node reset-password.mjs</code>.</p>`);
  g.querySelector('#rcBack').onclick = showLogin;
  g.querySelector('#rcForm').onsubmit = async (e) => {
    e.preventDefault();
    const note = g.querySelector('#rcNote');
    try {
      const r = await send('POST', '/api/recover', { code: g.querySelector('#rcCode').value, password: g.querySelector('#rcPw').value });
      showRecoveryCode(r.recoveryCode, 'Password changed. Your old recovery code no longer works — here is your new one.');
    } catch (err) { note.className = 'save-note is-err'; note.textContent = err.message; }
  };
}

/** Show a freshly issued recovery code exactly once. */
function showRecoveryCode(code, intro) {
  const g = gate(`
    <h1 class="person-name">Save your recovery code</h1>
    <p class="gap-why">${esc(intro || '')} If you ever forget your password, this code lets you set a new one. It is shown <b>only once</b> — print it or write it down and keep it somewhere safe.</p>
    <div class="recovery-code" id="rcShow">${esc(code)}</div>
    <div class="edit-bar"><span class="spacer"></span>
      <button class="btn" id="rcPrint">Print</button>
      <button class="btn" id="rcCopy">Copy</button>
      <button class="btn btn-primary" id="rcDone">I've saved it</button></div>`);
  g.querySelector('#rcPrint').onclick = () => window.print();
  g.querySelector('#rcCopy').onclick = async () => { try { await navigator.clipboard.writeText(code); g.querySelector('#rcCopy').textContent = 'Copied'; } catch { /* select manually */ } };
  g.querySelector('#rcDone').onclick = () => { closeGate(); boot(); };
}

function showSetup() {
  const row = () => `<div class="multi-row" data-focus>
      <input class="input" data-fname placeholder="Name">
      <select class="input" data-frel><option value="child">my child</option><option value="spouse">my partner</option><option value="family">other family</option><option value="friend">friend</option></select>
      <input class="input" data-fbday placeholder="birthday yyyy-mm-dd" size="12">
    </div>`;
  const g = gate(`
    <h1 class="person-name">Welcome</h1>
    <p class="gap-why">Three quick things and you're in. Everything stays in files on this computer.</p>
    <div class="field"><label>Your name</label><input class="input" id="suOwner" autocomplete="name" placeholder="e.g. Sam Rivera"></div>
    <div class="field"><label>Household name <span class="field-hint">shown in the title, e.g. "Rivera"</span></label><input class="input" id="suHouse"></div>
    <div class="field"><label>Focus people <span class="field-hint">usually your kids — their friends, teammates and friends' parents get priority</span></label>
      <div id="suFocus">${row()}${row()}</div>
      <button type="button" class="btn btn-ghost" id="suMore">+ another</button></div>
    <div class="field"><label>Password <span class="field-hint">optional now; required before you open it to your phone or the internet</span></label>
      <input class="input" type="password" id="suPw" autocomplete="new-password" placeholder="8+ characters"></div>
    <div class="field"><label>When you sign in</label>
      <label class="toggle"><input type="radio" name="suMode" value="persist" checked> <span>Stay signed in for 30 days</span></label>
      <label class="toggle"><input type="radio" name="suMode" value="restart"> <span>Sign out when the app restarts</span></label></div>
    <div class="edit-bar"><span class="save-note" id="suNote"></span><span class="spacer"></span>
      <button class="btn btn-primary" id="suGo">Start</button></div>`);
  g.querySelector('#suMore').onclick = () => g.querySelector('#suFocus').insertAdjacentHTML('beforeend', row());
  g.querySelector('#suGo').onclick = async () => {
    const note = g.querySelector('#suNote');
    const focus = [...g.querySelectorAll('[data-focus]')].map((r) => ({
      name: r.querySelector('[data-fname]').value.trim(), rel: r.querySelector('[data-frel]').value,
      birthday: r.querySelector('[data-fbday]').value.trim() || null,
    })).filter((f) => f.name);
    try {
      note.className = 'save-note'; note.textContent = 'Setting up…';
      const r = await send('POST', '/api/setup', {
        ownerName: g.querySelector('#suOwner').value, householdName: g.querySelector('#suHouse').value,
        focus, password: g.querySelector('#suPw').value || undefined,
        sessionMode: g.querySelector('[name=suMode]:checked').value,
      });
      if (r.recoveryCode) showRecoveryCode(r.recoveryCode, 'Your password is set.');
      else { closeGate(); boot(); }
    } catch (err) { note.className = 'save-note is-err'; note.textContent = err.message; }
  };
}

/* ── Quick add: a person plus their family/friends as stubs, in one go ── */

const QUICK_RELS = [['parent', '+ parent'], ['sibling', '+ sibling'], ['child', '+ child'], ['spouse', '+ spouse'], ['friend', '+ friend']];

function quickAddDialog(prefill = '') {
  const relRow = (rel) => `<div class="multi-row" data-qrel="${rel}">
      <span class="tag" style="min-width:64px;text-align:center">${rel}</span>
      <div class="typeahead" style="flex:1;position:relative"><input class="input" data-qname placeholder="name (existing or new)"><div class="ta-list"></div></div>
      <button type="button" class="btn btn-ghost btn-danger" data-drop="1">✕</button></div>`;
  const m = modal(`
    <h3>Quick add</h3>
    <p class="sub">Only the name is required. Family and friends you name here are linked — new names become stub records you can fill in later.</p>
    <div class="field"><label>Name</label><input class="input" id="qaName" autocomplete="off" value="${esc(prefill)}" placeholder="e.g. Sam Rivera"></div>
    <div class="field-row">
      <div class="field"><label>Birthday <span class="field-hint">optional</span></label><input class="input" id="qaBday" placeholder="2013-04-05 or --04-05"></div>
      <div class="field"><label>Group</label><select class="input" id="qaFacet"><option value="personal">Personal</option><option value="professional">Work</option></select></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Phone</label><input class="input" id="qaPhone" inputmode="tel"></div>
      <div class="field"><label>Email</label><input class="input" id="qaEmail" inputmode="email"></div>
    </div>
    <div class="field"><label>Family &amp; friends</label>
      <div id="qaRels"></div>
      <div class="tag-row">${QUICK_RELS.map(([r, l]) => `<button type="button" class="btn btn-ghost" data-qadd="${r}">${l}</button>`).join('')}</div></div>
    <div class="edit-bar"><span class="save-note" id="qaNote"></span><span class="spacer"></span>
      <button class="btn" id="qaCancel">Cancel</button><button class="btn btn-primary" id="qaSave">Add</button></div>`);
  const el = m.el;
  el.querySelector('#qaName').focus();
  el.addEventListener('click', (e) => {
    const add = e.target.closest('[data-qadd]');
    if (add) {
      el.querySelector('#qaRels').insertAdjacentHTML('beforeend', relRow(add.dataset.qadd));
      const row = el.querySelector('#qaRels').lastElementChild;
      const input = row.querySelector('[data-qname]');
      attachTypeahead(input, row.querySelector('.ta-list'), (p) => { input.value = p.name; input.dataset.slug = p.slug || ''; });
      input.addEventListener('input', () => { input.dataset.slug = ''; });
      input.focus();
    }
    const drop = e.target.closest('[data-drop]');
    if (drop) drop.closest('.multi-row').remove();
  });
  el.querySelector('#qaCancel').onclick = m.close;
  el.querySelector('#qaSave').onclick = async () => {
    const note = el.querySelector('#qaNote');
    const relations = [...el.querySelectorAll('[data-qrel]')].map((r) => {
      const i = r.querySelector('[data-qname]');
      return { rel: r.dataset.qrel, name: i.value.trim(), target: i.dataset.slug || undefined };
    }).filter((r) => r.name);
    try {
      note.className = 'save-note'; note.textContent = 'Saving…';
      const r = await send('POST', '/api/quick-add', {
        name: el.querySelector('#qaName').value, birthday: el.querySelector('#qaBday').value.trim() || null,
        facet: el.querySelector('#qaFacet').value, phone: el.querySelector('#qaPhone').value.trim() || null,
        email: el.querySelector('#qaEmail').value.trim() || null, relations,
      });
      m.close();
      await loadList();
      showPerson(r.slug);
    } catch (err) { note.className = 'save-note is-err'; note.textContent = err.message; }
  };
}

/* ── Import hub ─────────────────────────────────────────────────────────── */

const readFileB64 = (file) => new Promise((ok, fail) => {
  const fr = new FileReader();
  fr.onload = () => ok(String(fr.result).replace(/^data:[^,]*,/, ''));
  fr.onerror = () => fail(new Error('could not read the file'));
  fr.readAsDataURL(file);
});

async function refreshImportBadge() {
  try {
    const d = await api('/api/imports');
    const n = d.imports.reduce((a, i) => a + i.pending, 0);
    const b = $('#importBadge'); if (b) { b.hidden = !n; b.textContent = n || ''; }
  } catch { /* ignore */ }
}

async function showImport() {
  const [d, s] = await Promise.all([api('/api/imports'), api('/api/settings')]);
  const SEASONS = (() => { const y = new Date().getFullYear(); return [y - 1, y, y + 1].flatMap((yr) => ['Spring', 'Summer', 'Fall', 'Winter'].map((x) => `${x} ${yr}`)); })();
  const curSeason = (() => { const m = new Date().getMonth(); const y = new Date().getFullYear(); return m < 2 ? `Winter ${y - 1}` : m < 5 ? `Spring ${y}` : m < 7 ? `Summer ${y}` : m < 11 ? `Fall ${y}` : `Winter ${y}`; })();
  $('#detail').innerHTML = `
    <div class="detail-inner">
      <button class="back-btn" id="backBtn">← All people</button>
      <h1 class="person-name" style="margin-bottom:6px">Import</h1>
      <p class="gap-why" style="margin-bottom:16px">Nothing is written to anyone's record until you approve it on the review screen. Matches with people you already have only fill in empty fields; disagreements are flagged, never overwritten.</p>

      <div class="card">
        <h3 class="card-title">1 · Contacts file (.vcf)</h3>
        <p class="gap-why"><b>iPhone:</b> Contacts app → Lists → long-press "All Contacts" → Export, save to Files, then upload here.
          <b>iCloud.com:</b> Contacts → select all → ⚙ → Export vCard. <b>Google:</b> contacts.google.com → Export → vCard.</p>
        <input type="file" id="vcfFile" accept=".vcf,text/vcard,text/x-vcard">
        <button class="btn btn-primary" data-upload="vcfFile">Upload &amp; review</button>
        <span class="save-note" id="vcfFileNote"></span>
      </div>

      <div class="card">
        <h3 class="card-title">2 · Spreadsheet</h3>
        <p class="gap-why">Download the template (same columns as Export), fill it in Excel or Numbers, upload. An export from this app re-imports cleanly too.</p>
        <div class="tag-row" style="margin-bottom:8px">
          <a class="btn" href="/api/template?format=xlsx" download>Template (.xlsx)</a>
          <a class="btn" href="/api/template?format=csv" download>Template (.csv)</a>
        </div>
        <input type="file" id="sheetFile" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
        <button class="btn btn-primary" data-upload="sheetFile">Upload &amp; review</button>
        <span class="save-note" id="sheetFileNote"></span>
      </div>

      <div class="card">
        <h3 class="card-title">3 · Team roster</h3>
        <p class="gap-why">Paste one player per line — "First Last 12", "#12 First Last" or "Last, First". Pick whose team it is to link them as teammates.
          Choose "nobody" for a same-league team you're not on: they get the program tag only, no teammate links.</p>
        <div class="field-row">
          <div class="field"><label>Sport</label><select class="input" id="roSport">${s.sports.map((x) => `<option>${esc(x)}</option>`).join('')}</select></div>
          <div class="field"><label>Season</label><select class="input" id="roSeason">${SEASONS.map((x) => `<option${x === curSeason ? ' selected' : ''}>${x}</option>`).join('')}</select></div>
        </div>
        <div class="field-row">
          <div class="field"><label>League / club <span class="field-hint">optional</span></label><input class="input" id="roLeague" list="roLeagues" placeholder="e.g. Northside Youth Soccer">
            <datalist id="roLeagues">${(s.leagues || []).map((l) => `<option value="${esc(l.name)}">`).join('')}</datalist></div>
          <div class="field"><label>Team name</label><input class="input" id="roTeam" placeholder="e.g. Blue, Team 3, Eagles (Rivera)"></div>
        </div>
        <div class="field-row">
          <div class="field"><label>Grade or age group <span class="field-hint">e.g. 6 or U12</span></label><input class="input" id="roGrade" size="5"></div>
          <div class="field"><label>On this team</label><select class="input" id="roFocus">
            ${s.focus.map((f) => `<option value="${esc(f.slug)}">${esc(f.name)}</option>`).join('')}<option value="">nobody (same program only)</option></select></div>
        </div>
        <div class="field"><label>Players</label><textarea class="input" id="roText" rows="8" placeholder="Sam Rivera 12&#10;Jamie Example 7&#10;#23 Linden Sample"></textarea></div>
        <div class="edit-bar"><span class="save-note" id="roNote"></span><span class="spacer"></span><button class="btn btn-primary" id="roGo">Stage roster</button></div>
      </div>

      <div class="card">
        <h3 class="card-title">4 · One at a time</h3>
        <p class="gap-why">Add a person and their parents, siblings, kids, spouse or friends in one form.</p>
        <button class="btn btn-primary" data-goto="quick">Quick add</button>
      </div>

      <div class="card">
        <h3 class="card-title">Imports <span class="count">${d.imports.length}</span></h3>
        ${d.imports.length ? d.imports.map((i) => `
          <div class="rv-person">
            <div class="rv-head">
              <span class="rv-name">${esc(i.label || i.source)}</span>
              <span class="tag">${esc(i.source)}</span>
              <span class="rv-cwhy">${esc(i.created.slice(0, 10))} · ${i.count} people · ${i.pending ? `${i.pending} to review` : 'done'}</span>
              <span class="spacer"></span>
              <button class="btn btn-ghost btn-danger" data-imp-del="${esc(i.id)}" title="Forget this staged file (does not touch approved people)">Discard</button>
              <button class="btn${i.pending ? ' btn-primary' : ''}" data-imp-open="${esc(i.id)}">${i.pending ? 'Review' : 'Open'}</button>
            </div>
          </div>`).join('') : '<p class="gap-why">Nothing imported yet.</p>'}
      </div>
    </div>`;
  document.body.dataset.mobileView = 'detail';
  refreshImportBadge();
  $('#roGo').onclick = async () => {
    const note = $('#roNote');
    try {
      note.className = 'save-note'; note.textContent = 'Staging…';
      const r = await send('POST', '/api/import/roster', {
        sport: $('#roSport').value, season: $('#roSeason').value, league: $('#roLeague').value.trim() || null,
        team: $('#roTeam').value.trim() || null, grade: $('#roGrade').value.trim() || null,
        focus: $('#roFocus').value || null, text: $('#roText').value,
      });
      showImportReview(r.id);
    } catch (err) { note.className = 'save-note is-err'; note.textContent = err.message; }
  };
}

let reviewing = { id: null, batch: null };

async function showImportReview(id, batch) {
  const d = await api(`/api/import/${encodeURIComponent(id)}${batch ? `?batch=${batch}` : ''}`);
  if (d.error) { $('#detail').innerHTML = `<div class="detail-inner"><p class="gap-why">${esc(d.error)}</p></div>`; return; }
  reviewing = { id, batch: d.batch };
  const pick = (value, label, note, checked = true) => `
    <label class="rv-contact"><input type="checkbox" data-contact="${esc(value)}"${checked ? ' checked' : ''}>
      <span class="rv-cvalue">${esc(value)}</span>${label ? `<span class="tag">${esc(label)}</span>` : ''}${note ? `<span class="rv-cwhy">${esc(note)}</span>` : ''}</label>`;
  const relSelect = (sel) => `<select data-erel>${REL_CHOICES.map((r) => `<option${r === sel ? ' selected' : ''}>${r}</option>`).join('')}</select>`;
  const card = (c) => {
    const dec = c.decision;
    const pl = c.plan;
    return `
    <div class="rv-person${dec ? ` is-${dec.answer === 'yes' ? 'yes' : 'no'}` : ''}" data-cand="${esc(c.key)}">
      <div class="rv-head">
        <input data-iname value="${esc(c.name)}" ${dec ? 'disabled' : ''} style="font-weight:600">
        ${c.stint?.jersey ? `<span class="rv-jersey">#${esc(c.stint.jersey)}</span>` : ''}
        <span class="spacer"></span>
        ${dec
          ? `<span class="rv-verdict">${dec.answer === 'yes' ? `✓ ${dec.merged ? 'added to' : 'created'} <a href="#" data-slug="${esc(dec.slug)}">${esc(dec.slug)}</a>` : '✕ skipped'}</span>`
          : c.existing?.needsChoice
            ? '<button class="btn btn-ghost btn-danger" data-cskip="1">Skip</button>'
            : `<button class="btn btn-ghost btn-danger" data-cskip="1">Skip</button><button class="btn btn-primary" data-cyes="1">Approve</button>`}
      </div>
      ${c.existing?.needsChoice && !dec ? `<div class="rv-line rv-existing rv-choice">Possible match: <b>${esc(c.existing.name)}</b> — same person?
        <span class="rv-choice-btns"><button class="btn btn-primary" data-cyes="merge">Merge</button><button class="btn" data-cyes="new">New person</button></span>
        <div class="rv-cwhy">Only the name matches, so you decide. Merge fills empty fields and adds new numbers/emails; anything that differs is kept as a conflict.</div></div>` : ''}
      ${c.existing && !c.existing.needsChoice ? `<div class="rv-line rv-existing">Matches <b>${esc(c.existing.name)}</b> (${esc(c.existing.why)}). Approve fills only what's empty.
        <label><input type="checkbox" data-inew> No — a different person</label></div>` : ''}
      ${pl?.conflicts?.length ? `<div class="rv-line rv-existing">⚠ Differs from the record: ${pl.conflicts.map((x) => `${esc(x.label)} ${esc(x.have)} → ${esc(x.value)}`).join('; ')}. Kept as a conflict for you to resolve; nothing is overwritten.</div>` : ''}
      ${pl && !pl.fills.length && !pl.adds.length && !pl.conflicts.length ? '<div class="rv-cwhy">Nothing new on this card.</div>' : ''}
      ${c.company || c.title ? `<div class="rv-line">${esc([c.title, c.company].filter(Boolean).join(' · '))}</div>` : ''}
      ${c.notes?.length ? `<div class="rv-evidence">${c.notes.map((n) => `<div class="rv-line"><span class="rv-date">note</span> ${esc(n)}</div>`).join('')}</div>` : ''}
      ${dec ? '' : `
      <div class="rv-contacts">
        ${(c.phones || []).map((x) => pick(x.value, x.label, 'phone')).join('')}
        ${(c.emails || []).map((x) => pick(x.value, x.label, 'email')).join('')}
        ${(c.addresses || []).map((x) => pick(x.value, x.label, 'address')).join('')}
        ${c.birthday ? pick(c.birthday, 'birthday', '') : ''}
      </div>
      <div class="rv-links"><div class="rv-link" data-link><input type="checkbox" data-luse>${relSelect('friend-of')}
        <input data-etarget placeholder="optional link: name of someone already here" size="26"></div></div>`}
      <div class="rv-note" hidden></div>
    </div>`;
  };
  const nav = d.batches.map((b) => `<button class="btn${b.n === d.batch ? ' btn-primary' : ' btn-ghost'}" data-rbatch="${b.n}">${b.n}${b.pending ? '' : ' ✓'}</button>`).join(' ');
  const pendingHere = d.cards.filter((c) => !c.decision).length;
  const what = d.source === 'roster'
    ? `Roster · ${esc([d.extra.team, d.extra.season].filter(Boolean).join(' · '))} · tag <b>${esc(d.extra.teamTag || d.extra.programTag)}</b>${d.extra.focus ? ' · approved players become teammates' : ' · same program only, no teammate links'}`
    : esc(d.filename || d.source);
  $('#detail').innerHTML = `
    <div class="detail-inner">
      <button class="back-btn" data-goto="import">← Import</button>
      <h1 class="person-name" style="margin-bottom:6px">Review — batch ${d.batch} of ${d.batches.length}</h1>
      <p class="gap-why">${what}. ${d.total} people, ${d.pending} left. Untick any detail you don't want.</p>
      ${d.batches.length > 1 ? `<div class="rv-bulk" style="display:flex;flex-wrap:wrap;gap:4px">${nav}</div>` : ''}
      ${pendingHere > 1 ? `<div class="rv-bulk"><button class="btn" data-rall="yes">Approve all ${pendingHere} in this batch</button> <button class="btn btn-ghost btn-danger" data-rall="no">Skip all ${pendingHere}</button></div>` : ''}
      <div class="card">${d.cards.map(card).join('')}</div>
    </div>`;
  document.body.dataset.mobileView = 'detail';
}

document.addEventListener('click', async (e) => {
  const go = e.target.closest('[data-goto]');
  if (go) {
    e.preventDefault();
    if (go.dataset.goto === 'quick') quickAddDialog();
    else setView(go.dataset.goto);
    return;
  }
  const demo = e.target.closest('[data-demo]');
  if (demo) {
    try { const r = await send(demo.dataset.demo === 'load' ? 'POST' : 'DELETE', '/api/demo'); alert(demo.dataset.demo === 'load' ? `Loaded ${r.added} fictional people.` : `Removed ${r.removed} demo people.`); }
    catch (err) { alert(err.message); }
    await loadList(); resetDetail(); return;
  }
  const up = e.target.closest('[data-upload]');
  if (up) {
    const input = $(`#${up.dataset.upload}`); const note = $(`#${up.dataset.upload}Note`);
    const f = input.files?.[0];
    if (!f) { note.className = 'save-note is-err'; note.textContent = 'Choose a file first.'; return; }
    try {
      note.className = 'save-note'; note.textContent = 'Reading…';
      const r = await send('POST', '/api/import/upload', { filename: f.name, data: await readFileB64(f) });
      showImportReview(r.id);
    } catch (err) { note.className = 'save-note is-err'; note.textContent = err.message; }
    return;
  }
  const open = e.target.closest('[data-imp-open]');
  if (open) { showImportReview(open.dataset.impOpen); return; }
  const del = e.target.closest('[data-imp-del]');
  if (del) { if (confirm('Discard this staged import? People you already approved stay.')) { await send('DELETE', `/api/import/${del.dataset.impDel}`); showImport(); } return; }
  const bn = e.target.closest('[data-rbatch]');
  if (bn) { showImportReview(reviewing.id, Number(bn.dataset.rbatch)); return; }
  const all = e.target.closest('[data-rall]');
  if (all) {
    all.disabled = true;
    try {
      const r = await send('POST', '/api/import/decide', { importId: reviewing.id, batch: reviewing.batch, answer: all.dataset.rall });
      const waiting = r.results.filter((x) => x.needsChoice).length;
      if (waiting) alert(`${waiting} card${waiting > 1 ? 's have' : ' has'} a possible match by name only. Choose Merge or New person on each.`);
    }
    catch (err) { alert(err.message); }
    await loadList(); refreshImportBadge(); showImportReview(reviewing.id); return;
  }
  const row = e.target.closest('[data-cand]');
  if (!row || !e.target.closest('[data-cyes],[data-cskip]')) return;
  const note = row.querySelector('.rv-note');
  const say = (msg, err = false) => { note.hidden = false; note.className = `rv-note${err ? ' is-err' : ''}`; note.textContent = msg; };
  try {
    const yes = e.target.closest('[data-cyes]');
    if (yes) {
      const contacts = [...row.querySelectorAll('[data-contact]:checked')].map((x) => x.dataset.contact);
      const edges = [...row.querySelectorAll('[data-link]')]
        .filter((l) => l.querySelector('[data-luse]').checked && l.querySelector('[data-etarget]').value.trim())
        .map((l) => ({ rel: l.querySelector('[data-erel]').value, target: l.querySelector('[data-etarget]').value.trim() }));
      say('Saving…');
      const r = await send('POST', '/api/import/decide', { importId: reviewing.id, key: row.dataset.cand, answer: 'yes', name: row.querySelector('[data-iname]').value, contacts, edges, newRecord: yes.dataset.cyes === 'new' || !!row.querySelector('[data-inew]:checked'), merge: yes.dataset.cyes === 'merge' });
      const x = r.results[0];
      say(`${x.merged ? 'Added to' : 'Created'} ${x.slug}${x.conflicts?.length ? ` · conflict flagged: ${x.conflicts.join(', ')}` : ''}${x.stored?.length ? ` · ${x.stored.join(', ')}` : ''}`);
    } else {
      await send('POST', '/api/import/decide', { importId: reviewing.id, key: row.dataset.cand, answer: 'no' });
    }
    await loadList(); refreshImportBadge();
    setTimeout(() => showImportReview(reviewing.id, reviewing.batch), 500);
  } catch (err) { say(err.message, true); }
});

document.addEventListener('input', (e) => {
  const l = e.target.closest('[data-cand] [data-link]');
  if (l && e.target.matches('[data-etarget]')) l.querySelector('[data-luse]').checked = !!e.target.value.trim();
});

/* ── Settings ───────────────────────────────────────────────────────────── */

async function showSettings() {
  const s = await api('/api/settings');
  $('#detail').innerHTML = `
    <div class="detail-inner">
      <button class="back-btn" id="backBtn">← All people</button>
      <h1 class="person-name" style="margin-bottom:16px">Settings</h1>
      <div class="card">
        <h3 class="card-title">Household</h3>
        <div class="field"><label>App name <span class="field-hint">title bar, browser tab and home-screen icon</span></label><input class="input" id="stApp" value="${esc(s.appName || 'People Graph')}"></div>
        <div class="field"><label>Household name</label><input class="input" id="stHouse" value="${esc(s.householdName || '')}"></div>
        <div class="field"><label>Me</label><div class="rv-cwhy">${esc(s.owner?.name || '—')}</div></div>
        <div class="field"><label>Focus people</label>
          <div class="tag-row" id="stFocus">${s.focus.map((f) => `<span class="tag" data-fslug="${esc(f.slug)}">${esc(f.name)} <button type="button" class="btn btn-ghost" data-funset="1">✕</button></span>`).join('')}</div>
          <div class="typeahead" style="position:relative"><input class="input" id="stAddFocus" placeholder="add someone already in the graph"><div class="ta-list" id="stFocusList"></div></div></div>
        <div class="field"><label>Leagues / clubs <span class="field-hint">one per line: Name = CODE (code is optional, used in sports tags)</span></label>
          <textarea class="input" id="stLeagues" rows="4">${esc((s.leagues || []).map((l) => `${l.name}${l.code ? ` = ${l.code}` : ''}`).join('\n'))}</textarea></div>
        <div class="edit-bar"><span class="save-note" id="stNote"></span><span class="spacer"></span><button class="btn btn-primary" id="stSave">Save</button></div>
      </div>
      <div class="card">
        <h3 class="card-title">Password <span class="count">${s.passwordSet ? 'on' : 'off'}</span></h3>
        <p class="gap-why">Required before this is reachable from any other device. Stored as a salted scrypt hash in settings.json.</p>
        ${s.passwordSet ? '<div class="field"><label>Current password</label><input class="input" type="password" id="pwCur" autocomplete="current-password"></div>' : ''}
        <div class="field"><label>New password</label><input class="input" type="password" id="pwNew" autocomplete="new-password" placeholder="8+ characters"></div>
        <div class="edit-bar"><span class="save-note" id="pwNote"></span><span class="spacer"></span>
          ${s.passwordSet ? '<button class="btn btn-ghost btn-danger" id="pwOff">Remove password</button><button class="btn" id="pwRc">New recovery code</button><button class="btn" id="pwLogout">Log out</button>' : ''}
          <button class="btn btn-primary" id="pwSave">${s.passwordSet ? 'Change' : 'Set'} password</button></div>
        <div class="field"><label>When you sign in</label>
          <label class="toggle"><input type="radio" name="stMode" value="persist"${s.sessionMode !== 'restart' ? ' checked' : ''}> <span>Stay signed in for 30 days</span></label>
          <label class="toggle"><input type="radio" name="stMode" value="restart"${s.sessionMode === 'restart' ? ' checked' : ''}> <span>Sign out when the app restarts</span></label>
          <span class="save-note" id="modeNote"></span></div>
        <p class="gap-why">Locked out? Use your recovery code on the login screen, or run <b>reset-password.bat</b> (<code>node reset-password.mjs</code>) on this computer. Five wrong tries pauses logins for 15 minutes — never permanently.</p>
      </div>
      <div class="card">
        <h3 class="card-title">Demo data</h3>
        <p class="gap-why">A handful of obviously fictional people (the "Sample" and "Example" families) to try things out. Removable in one click.</p>
        ${s.demoLoaded ? '<button class="btn btn-danger" data-demo="remove">Remove demo data</button>' : '<button class="btn" data-demo="load">Load demo data</button>'}
      </div>
    </div>`;
  document.body.dataset.mobileView = 'detail';
  const focus = new Map(s.focus.map((f) => [f.slug, f.name]));
  const renderFocus = () => { $('#stFocus').innerHTML = [...focus].map(([slug, name]) => `<span class="tag" data-fslug="${esc(slug)}">${esc(name)} <button type="button" class="btn btn-ghost" data-funset="1">✕</button></span>`).join(''); };
  $('#stFocus').addEventListener('click', (e) => { const t = e.target.closest('[data-funset]'); if (t) { focus.delete(t.closest('[data-fslug]').dataset.fslug); renderFocus(); } });
  attachTypeahead($('#stAddFocus'), $('#stFocusList'), (p) => { if (p.slug) { focus.set(p.slug, p.name); renderFocus(); } $('#stAddFocus').value = ''; }, { allowNew: false });
  $('#stSave').onclick = async () => {
    const note = $('#stNote');
    const leagues = $('#stLeagues').value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [name, code] = l.split('='); return { name: name.trim(), code: (code || '').trim() || null }; });
    try { await send('POST', '/api/settings', { appName: $('#stApp').value, householdName: $('#stHouse').value, focusPeople: [...focus.keys()], leagues }); note.className = 'save-note'; note.textContent = 'Saved.'; }
    catch (err) { note.className = 'save-note is-err'; note.textContent = err.message; }
  };
  const pwNote = $('#pwNote');
  const pw = async (body) => {
    try {
      const r = await send('POST', '/api/settings', { currentPassword: $('#pwCur')?.value || '', ...body });
      if (r.recoveryCode) { showRecoveryCode(r.recoveryCode, body.newRecoveryCode ? 'Your old recovery code no longer works.' : 'Password saved.'); return; }
      pwNote.className = 'save-note'; pwNote.textContent = 'Saved.'; setTimeout(showSettings, 600);
    }
    catch (err) { pwNote.className = 'save-note is-err'; pwNote.textContent = err.message; }
  };
  $('#pwSave').onclick = () => pw({ password: $('#pwNew').value });
  if ($('#pwRc')) $('#pwRc').onclick = () => pw({ newRecoveryCode: true });
  for (const r of document.querySelectorAll('[name=stMode]')) {
    r.onchange = async () => {
      const n = $('#modeNote');
      try { await send('POST', '/api/settings', { sessionMode: r.value }); n.className = 'save-note'; n.textContent = 'Saved.'; }
      catch (err) { n.className = 'save-note is-err'; n.textContent = err.message; }
    };
  }
  if ($('#pwOff')) $('#pwOff').onclick = () => pw({ removePassword: true });
  if ($('#pwLogout')) $('#pwLogout').onclick = async () => { await send('POST', '/api/logout'); location.reload(); };
}

boot();

/* Tag filter (ported from the private app). */
function loadTags() {
  return api('/api/tags').then(({ tags }) => {
    const ts = document.querySelector('#tagFilter');
    if (!ts) return;
    const cur = ts.value;
    ts.innerHTML = '<option value="all">All tags</option>' + (tags || []).map((t) => `<option value="${esc(t.tag)}">${esc(t.tag)} (${t.count})</option>`).join('');
    ts.value = [...ts.options].some((o) => o.value === cur) ? cur : 'all';
    ts.hidden = !(tags || []).length;
    if (!ts.dataset.bound) { ts.dataset.bound = '1'; ts.addEventListener('change', () => { state.tag = ts.value; loadList(); }); }
  }).catch(() => {});
}
loadTags();
