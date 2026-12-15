// Filament-Sharing app (management view).
// Step 3: first start (script URL, "who are you?"), settings, loading data.
// Step 4: "Mein Lager" shows the own spools as tiles.
// Step 5: search field and filters (material, series, manufacturer, color family).
// Step 5b: equal spools (same filament + same level) are shown as one tile with "5x".
// Step 6: "Gemeinsames Lager" (all spools of all persons) with person filter, tabs.
// Step 7: form "Spule erfassen" (pick filament from catalog, level, count, save).
// Step 8: tap an own tile to change or delete a spool (with a choice when stacked).
// Step 9: "+" at the end of each row: whole list with search, "Neu anlegen" for new names.
// Step 10: installable app (manifest, icons, service worker for offline start).
// Step 11: viewer mode for /lager (read only, key comes from the link after "#").
// 1.7: pictures for catalog filaments (photo or link), saved together with the spool.
// 1.6: "Neu anlegen" button is never rebuilt while typing (iPhone taps got lost), Enter asks too.
// 1.5: values filled in by the app count as chosen (new filaments could not be saved).
// Step 12c: filter panel with fold-out rows in any order, several values per row.
// Step 12b: form in steps (material, manufacturer, series, color family, color).
// Step 12a: clear button "x" in all search fields, phone back button (and ESC) closes menus first.
// All data access goes through api.js.
'use strict';

const APP_VERSION = '1.7';   // shown in the settings, raise with each release
// /lager/index.html sets FS_MODE = 'viewer': read only, no settings, no editing
const VIEWER = window.FS_MODE === 'viewer';
const app = document.getElementById('app');

// Escape text before putting it into HTML
const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Placeholder image: a spool (two circles)
const FIL_PH = '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3"><circle cx="32" cy="32" r="26"/><circle cx="32" cy="32" r="8"/></svg>';

// ---------- Device storage (stays on this device only) ----------
const STORE_URL = 'fs.apiUrl';
const STORE_PERSON = 'fs.person';
const STORE_LAGER = 'fs.lagerId';   // viewer only: deployment ID of the read-only script
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
};

// ---------- State ----------
const state = {
  view: 'loading',   // loading | setupUrl | setupPerson | home | shared | edit | choose | settings | error
  data: null,        // answer of Api.load()
  person: null,
  error: null,
  busy: false,
  draftUrl: '',      // keeps the typed link when the form is shown again
  flash: null,       // short success message, shown once on the list view
  edit: null,        // state of the form "Spule erfassen / ändern"
  choose: null,      // spool IDs of a stacked tile, to pick one
  // Each list view keeps its own search and filters
  filters: { home: emptyFilter(), shared: emptyFilter() },
  filterOpen: { home: false, shared: false },
  filterRow: { home: null, shared: null }    // filter row that is folded out
};

function emptyFilter() {
  // Each row holds a list: several values in one row mean "this OR that"
  return { q: '', person: [], material: [], series: [], manufacturer: [], family: [] };
}
const isListView = v => v === 'home' || v === 'shared';
const curFilter = () => state.filters[state.view];

// ---------- Error texts for users ----------
function errorText(err) {
  const code = String((err && err.message) || err || '');
  if (code === 'INVALID_URL') return 'Das ist kein gültiger Link. Er muss mit https://script.google.com/ beginnen und mit /exec enden.';
  if (code === 'NETWORK') return navigator.onLine === false
    ? 'Du bist offline. Die Daten kommen, sobald du wieder Internet hast.'
    : 'Keine Verbindung. Bitte Internet prüfen und nochmals versuchen.';
  if (code === 'TIMEOUT') return 'Der Server antwortet nicht. Bitte nochmals versuchen.';
  if (code === 'NOT_JSON' || code.startsWith('HTTP_')) return 'Der Link funktioniert nicht. Bitte prüfen, ob er vollständig kopiert wurde.';
  return 'Fehler: ' + code;
}

// ---------- Layout ----------
function page(inner, { settings = true } = {}) {
  app.innerHTML = `<div class="page-surface">
  <main class="classic wrap">
    <div class="topbar">
      <span class="eyebrow">Filament-Sharing</span>
      ${settings && !VIEWER ? '<button class="linkbtn" data-act="settings">Einstellungen</button>' : ''}
    </div>
    ${inner}
  </main></div>`;
}

function errBox() {
  return state.error ? `<p class="msg msg--err" role="alert">${esc(state.error)}</p>` : '';
}

// ---------- Clear button for search fields ----------
// Our own "x", because iPhones do not show one in search fields
function clearBtn(id, value) {
  return `<button type="button" class="qclear" data-clear="${id}" aria-label="Suche löschen"${value ? '' : ' hidden'}>×</button>`;
}
app.addEventListener('input', e => {
  const btn = e.target.id && document.querySelector(`[data-clear="${e.target.id}"]`);
  if (btn) btn.hidden = !e.target.value;
});

// ---------- Back button of the phone ----------
// Every menu that opens (filter, form, "+" list, settings, ...) adds a step to the
// browser history. The back button then closes the top menu first. Only on the
// start page does it leave the app or go to the previous page.
const layers = [];        // open menus, the last one is on top
let afterBack = null;     // what to do once the history has gone back

function openLayer(name) {
  layers.push(name);
  history.pushState({ fsDepth: layers.length }, '');
}

// Close the top menu the same way the back button does
function back() {
  if (layers.length) history.back();
  else go(VIEWER ? 'shared' : 'home');
}

// Close all menus, then run fn (e.g. show the start page after saving)
function backToStart(fn) {
  if (!layers.length) { fn(); return; }
  afterBack = fn;
  history.go(-layers.length);
}

// Undo one menu; returns the view to show, or null if only a part changed
function closeLayer(name) {
  // "filter:home" or "filter:shared": the filter panel of that list
  if (name.startsWith('filter:')) { state.filterOpen[name.slice(7)] = false; updateResults(); return null; }
  if (name === 'full') { if (state.edit) { state.edit.full = null; viewFull(); } return null; }
  if (name === 'img') { if (state.edit) { state.edit.imgOpen = false; viewImg(); updateEdit(); } return null; }
  if (name === 'edit') {
    state.edit = null;
    return layers[layers.length - 1] === 'choose' ? 'choose' : listViewBelow();
  }
  if (name === 'choose' || name === 'settings') return listViewBelow();
  if (name === 'shared') return 'home';
  return null;
}

// The list view that lies under the remaining menus
function listViewBelow() {
  return !VIEWER && layers.includes('shared') ? 'shared' : (VIEWER ? 'shared' : 'home');
}

window.addEventListener('popstate', ev => {
  const depth = (ev.state && ev.state.fsDepth) || 0;
  let view = null;
  while (layers.length > depth) {
    const v = closeLayer(layers.pop());
    if (v) view = v;
  }
  const fn = afterBack;
  afterBack = null;
  if (fn) fn();
  else if (view) go(view);
});

// ESC on a computer works like the back button, but never leaves the app
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && layers.length) { e.preventDefault(); back(); }
});

// ---------- Views ----------
function viewLoading() {
  document.title = 'Filament-Sharing';
  page(`<p class="empty">Daten werden geladen …</p>`, { settings: false });
}

function viewSetupUrl() {
  document.title = 'Einrichten · Filament-Sharing';
  page(`
    <div class="fil-head rise">
      <p class="eyebrow">Einrichten 1/2</p>
      <h1 class="dtitle">Willkommen</h1>
      <p class="dsub">Füge den Link ein, den du für das Filament-Sharing erhalten hast. Er bleibt nur auf diesem Gerät gespeichert.</p>
    </div>
    <form class="form" id="f-url" autocomplete="off">
      <label class="lbl" for="in-url">Link</label>
      <input class="input" id="in-url" type="url" inputmode="url" placeholder="https://script.google.com/…/exec" value="${esc(state.draftUrl)}"
        autocapitalize="off" autocorrect="off" spellcheck="false" required>
      ${errBox()}
      <button class="btn" type="submit" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Wird geprüft …' : 'Weiter'}</button>
    </form>`, { settings: false });
  const f = document.getElementById('f-url');
  f.onsubmit = e => { e.preventDefault(); submitUrl(document.getElementById('in-url').value); };
}

function viewSetupPerson() {
  document.title = 'Wer bist du? · Filament-Sharing';
  const people = (state.data && state.data.people) || [];
  const first = !store.get(STORE_PERSON);
  page(`
    <div class="fil-head rise">
      <p class="eyebrow">${first ? 'Einrichten 2/2' : 'Person wechseln'}</p>
      <h1 class="dtitle">Wer bist du?</h1>
      <p class="dsub">Deine Wahl bleibt auf diesem Gerät gespeichert.</p>
    </div>
    ${people.length
      ? `<ul class="pick">${people.map(p => `<li><button class="pick__btn" data-person="${esc(p)}"${p === state.person ? ' aria-current="true"' : ''}>${esc(p)}</button></li>`).join('')}</ul>`
      : '<p class="empty">Noch keine Personen angelegt.</p>'}
    ${first ? '' : '<p class="back-row"><button class="linkbtn" data-act="back">Abbrechen</button></p>'}`,
    { settings: !first });
}

// ---------- Spool tiles ----------
const LEVEL_CLASS = { 'Voll': 'full', 'Halb Voll': 'half', 'Fast Leer': 'low', 'Gewicht': 'weight' };

// Spool + matching catalog entry (image, material, series, manufacturer)
function enrich(spool) {
  const f = filamentByFid.get(spool.fid) || {};
  return {
    ...spool,
    color: spool.color || f.color || '',
    material: f.material || '',
    series: f.series || '',
    manufacturer: f.manufacturer || '',
    image: f.image || '',
    family: familyByColorNr.get(String(spool.fid).split('-')[3]) || ''
  };
}
let filamentByFid = new Map();
let familyByColorNr = new Map();
function indexData() {
  filamentByFid = new Map((state.data.filaments || []).map(f => [f.fid, f]));
  const colors = (state.data.lists && state.data.lists.colors) || [];
  familyByColorNr = new Map(colors.map(c => [c.nr, c.family || '']));
  // Every catalog entry also knows its color family
  (state.data.filaments || []).forEach(f => {
    f.family = familyByColorNr.get(String(f.fid).split('-')[3]) || '';
  });
}

function levelText(s) {
  if (s.level === 'Gewicht') return s.weight != null ? s.weight + ' g' : 'Gewicht';
  return s.level || '–';
}

// One tile per stack of equal spools (same person, filament, level and weight)
function spoolCard(st, showPerson) {
  const s = st.items[0];
  const img = /^https:\/\//i.test(s.image)
    ? `<img src="${esc(s.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.outerHTML=FIL_PH">`
    : FIL_PH;
  const sub = s.series || s.manufacturer;   // material is already the group title
  const n = st.items.length;
  const ids = st.items.map(x => x.spoolId).join(',');
  const tap = state.view === 'home' ? ' fil-card--tap" role="button" tabindex="0" aria-label="' + esc(s.color) + ' ändern' : '';
  return `<article class="fil-card${tap}" data-spools="${esc(ids)}">
    <div class="fil-img">${img}</div>
    <div class="fil-body">
      ${showPerson ? `<p class="fil-person">${esc(s.person)}</p>` : ''}
      <div class="fil-title"><h3 class="fil-farbe">${esc(s.color)}</h3>${n > 1 ? `<span class="fil-count">${n}x</span>` : ''}</div>
      <div class="fil-meta"><span class="fil-mat">${esc(sub)}</span>
        <span class="fil-st fil-st--${LEVEL_CLASS[s.level] || 'weight'}">${esc(levelText(s))}</span></div>
    </div></article>`;
}

function stackSpools(list) {
  const stacks = new Map();
  list.forEach(s => {
    const k = [s.person, s.fid, s.level, s.weight].join('|');
    if (!stacks.has(k)) stacks.set(k, { items: [] });
    stacks.get(k).items.push(s);
  });
  return [...stacks.values()];
}

// Group by material, sorted by material, series, color, level
const LEVEL_ORDER = ['Voll', 'Halb Voll', 'Gewicht', 'Fast Leer'];
function spoolGroups(list, showPerson) {
  const byText = (a, b) => a.localeCompare(b, 'de');
  list.sort((a, b) => byText(a.material, b.material) || byText(a.series, b.series)
    || byText(a.color, b.color) || byText(a.person, b.person) || LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level)
    || (b.weight || 0) - (a.weight || 0) || byText(a.spoolId, b.spoolId));
  const groups = new Map();
  list.forEach(s => {
    const k = s.material || 'Ohne Material';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(s);
  });
  return [...groups].map(([k, g]) => `<section class="fil-group">
    <div class="fil-group__k"><span>${esc(k)}</span><span>${g.length} ${g.length === 1 ? 'Spule' : 'Spulen'}</span></div>
    <div class="fil-grid">${stackSpools(g).map(st => spoolCard(st, showPerson)).join('')}</div></section>`).join('');
}

// ---------- Filters (reused later for "Gemeinsames Lager") ----------
const FILTER_ROWS = [
  { key: 'person', label: 'Person', only: 'shared' },
  { key: 'material', label: 'Material' },
  { key: 'series', label: 'Serie' },
  { key: 'manufacturer', label: 'Hersteller' },
  { key: 'family', label: 'Farbe' }
];

// Lowercase, without accents, so "weiss" also finds "Weiß" and "Türkis" finds "turkis"
const filterRows = () => FILTER_ROWS.filter(r => !r.only || r.only === state.view);

const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function matchesSearch(s, q) {
  if (!q) return true;
  const hay = norm([s.color, s.material, s.series, s.manufacturer, s.family, s.spoolId,
    state.view === 'shared' ? s.person : ''].join(' '));
  return norm(q).split(/\s+/).filter(Boolean).every(w => hay.includes(w));
}

// Apply all filters, optionally ignoring one row (to show what that row can still offer)
function applyFilters(list, skipKey) {
  const f = curFilter();
  return list.filter(s => matchesSearch(s, f.q)
    && filterRows().every(r => r.key === skipKey || !f[r.key].length || f[r.key].includes(s[r.key])));
}

function activeFilterCount() {
  return filterRows().filter(r => curFilter()[r.key].length).length;
}

function filterBar() {
  const n = activeFilterCount();
  return `<div class="fbar">
    <div class="qwrap"><input class="input fbar__q" id="f-q" type="search" placeholder="Suchen …"
      value="${esc(curFilter().q)}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false">${clearBtn('f-q', curFilter().q)}</div>
    <button class="fil-chip fbar__toggle" data-act="toggleFilter" aria-expanded="${state.filterOpen[state.view]}" aria-pressed="${n > 0}">Filter${n ? ' (' + n + ')' : ''}</button>
  </div>
  <div id="f-panel"></div>`;
}

// Chip rows: only values that still give results with the other filters
// Every row is one line ("Material: Alle"); a tap folds it out, in any order
function filterPanel(all) {
  if (!state.filterOpen[state.view]) return '';
  const openRow = state.filterRow[state.view];
  const rows = filterRows().map(r => {
    let values = [...new Set(applyFilters(all, r.key).map(s => s[r.key]).filter(Boolean))];
    values = r.key === 'family'
      ? COLOR_FAMILIES.filter(x => values.includes(x))          // fixed order of the families
      : values.sort((a, b) => a.localeCompare(b, 'de'));
    const cur = curFilter()[r.key];          // list of chosen values
    cur.forEach(v => { if (!values.includes(v)) values.unshift(v); });
    if (!values.length) return '';
    if (r.key !== openRow) {
      return `<button type="button" class="pstep" data-frow="${r.key}">
        <span class="pstep__k">${esc(r.label)}</span>
        <span class="pstep__v${cur.length ? '' : ' pstep__v--all'}">${esc(cur.length ? cur.join(', ') : 'Alle')}</span>
        <span class="pstep__edit">${cur.length ? 'ändern' : 'wählen'}</span></button>`;
    }
    const cell = (v, label, on) => {
      const wide = label.length > 14 ? ' pcell--wide' : '';
      return `<button type="button" class="pcell${wide}" data-fkey="${r.key}" data-fval="${esc(v)}" aria-pressed="${on}" title="${esc(label)}"><span class="pcell__t">${esc(label)}</span></button>`;
    };
    return `<div class="popen"><div class="popen__head"><p class="pstep__k popen__k">${esc(r.label)}: eines oder mehrere</p>
        <button type="button" class="linkbtn" data-frow="${r.key}">Fertig</button></div>
      <div class="pgrid">${cell('', 'Alle', !cur.length)}${values.map(v => cell(v, v, cur.includes(v))).join('')}</div></div>`;
  }).join('');
  const reset = (activeFilterCount() || curFilter().q)
    ? '<p class="frow__reset"><button class="linkbtn" data-act="resetFilter">Alle Filter löschen</button></p>' : '';
  return `<div class="steps">${rows}</div>${reset}`;
}

// Spools shown in the current list view (empty ones are hidden)
function listSpools() {
  return state.data.spools
    .filter(s => s.level !== 'Leer' && (state.view === 'shared' || s.person === state.person))
    .map(enrich);
}

// Redraw only the filter panel and the tiles (keeps the keyboard open while typing)
function updateResults() {
  if (!isListView(state.view)) return;
  const all = listSpools();
  const list = applyFilters(all);
  const panel = document.getElementById('f-panel');
  const box = document.getElementById('results');
  if (!panel || !box) return;
  panel.innerHTML = filterPanel(all);
  const filtered = list.length !== all.length;
  const emptyText = state.view === 'shared' ? 'Im gemeinsamen Lager ist noch nichts erfasst.' : 'Noch keine Spulen erfasst.';
  box.innerHTML = !all.length
    ? `<p class="empty">${emptyText}</p>`
    : list.length
      ? (filtered ? `<p class="fcount">${list.length} von ${all.length} Spulen</p>` : '') + spoolGroups(list, state.view === 'shared')
      : '<p class="empty">Keine Spule passt zu deiner Suche.</p>';
  const t = document.querySelector('.fbar__toggle');
  if (t) {
    const n = activeFilterCount();
    t.textContent = 'Filter' + (n ? ' (' + n + ')' : '');
    t.setAttribute('aria-pressed', n > 0);
    t.setAttribute('aria-expanded', state.filterOpen[state.view]);
  }
}

function tabs() {
  const tab = (v, label) => `<button class="tabs__btn" data-act="tab" data-tab="${v}"${state.view === v ? ' aria-current="page"' : ''}>${label}</button>`;
  return `<nav class="tabs">${tab('home', 'Mein Lager')}${tab('shared', 'Gemeinsames Lager')}</nav>`;
}

function viewList() {
  const shared = state.view === 'shared';
  const all = listSpools();
  const people = new Set(all.map(s => s.person)).size;
  document.title = (shared ? 'Gemeinsames Lager' : 'Mein Lager') + ' · Filament-Sharing';
  const count = `${all.length} ${all.length === 1 ? 'Spule' : 'Spulen'}`;
  page(`
    ${VIEWER ? '' : tabs()}
    <div class="fil-head rise">
      <p class="eyebrow">${VIEWER ? 'Nur ansehen' : shared ? 'Alle Personen' : esc(state.person)}</p>
      <h1 class="dtitle">${shared ? 'Gemeinsames Lager' : 'Mein Lager'}</h1>
      <p class="dsub">${shared ? `${count} bei ${people} ${people === 1 ? 'Person' : 'Personen'}.` : `${count} an Lager.`}</p>
    </div>
    ${state.flash ? `<p class="msg msg--ok" role="status">${esc(state.flash)}</p>` : ''}
    ${shared ? '' : '<button class="btn btn--add" data-act="add">+ Spule erfassen</button>'}
    ${all.length ? filterBar() : ''}
    <div id="results"></div>`);
  state.flash = null;
  const q = document.getElementById('f-q');
  if (q) q.oninput = () => { curFilter().q = q.value; updateResults(); };
  updateResults();
}

// ---------- Form "Spule erfassen" ----------
const LEVELS = ['Voll', 'Halb Voll', 'Fast Leer', 'Leer', 'Gewicht'];
const PICK_ROWS = [
  { key: 'material', label: 'Material' },
  { key: 'manufacturer', label: 'Hersteller' },
  { key: 'series', label: 'Serie' },
  { key: 'color', label: 'Farbe' }
];
const MAX_COUNT = 50;   // same limit as in the Apps Script
// Same list as COLOR_FAMILIES in the Apps Script
const COLOR_FAMILIES = ['Schwarz', 'Grau', 'Weiss', 'Beige', 'Braun', 'Gelb', 'Gold', 'Orange',
  'Rot', 'Rosa', 'Lila', 'Blau', 'Türkis', 'Grün', 'Transparent', 'Mehrfarbig'];
// Row key -> list in the answer of Api.load()
const LIST_KEY = { manufacturer: 'manufacturers', material: 'materials', series: 'series', color: 'colors' };
const ROW_LABEL = { manufacturer: 'Hersteller', material: 'Material', series: 'Serie', color: 'Farbe' };
const ROW_NEW_TEXT = { manufacturer: 'neuen Hersteller', material: 'neues Material', series: 'neue Serie', color: 'neue Farbe' };

// spool = null for a new spool, or an existing spool to change
function newEdit(spool) {
  const f = spool ? filamentByFid.get(spool.fid) : null;
  return {
    spoolId: spool ? spool.spoolId : null,
    q: '',
    sel: f ? { material: f.material, manufacturer: f.manufacturer, series: f.series, color: f.color }
           : { material: '', manufacturer: '', series: '', color: '' },
    level: spool ? spool.level : 'Voll',
    weight: spool && spool.weight != null ? String(spool.weight) : '',
    count: 1,
    busy: false,
    confirmDelete: false,
    error: null,
    fam: '',       // chosen color family (only narrows the color list)
    open: null,    // step the user opened again with "ändern"
    created: {},   // names that do not exist yet: key -> {name, family}
    full: null,    // open "+" panel: {key, q, confirm, family}
    img: null,     // new picture waiting for "Speichern": {data, mime, src} or {url, src}
    imgOpen: false,
    imgError: null
  };
}

function ownSpool(id) {
  return state.data.spools.find(s => s.person === state.person && s.spoolId === id);
}

// Open the change form for one spool, or first ask which one of a stack
function openSpools(ids) {
  if (ids.length === 1) {
    const sp = ownSpool(ids[0]);
    if (!sp) return;
    state.edit = newEdit(sp);
    openLayer('edit');
    go('edit');
  } else {
    state.choose = ids;
    openLayer('choose');
    go('choose');
  }
}

function viewChoose() {
  const list = state.choose.map(ownSpool).filter(Boolean).map(enrich);
  if (!list.length) { go('home'); return; }
  const s0 = list[0];
  document.title = 'Spule wählen · Filament-Sharing';
  page(`
    <div class="fil-head rise">
      <p class="eyebrow">${esc([s0.material, s0.series].filter(Boolean).join(' · '))}</p>
      <h1 class="dtitle">${esc(s0.color)}</h1>
      <p class="dsub">Du hast ${list.length} gleiche Spulen. Welche willst du ändern?</p>
    </div>
    <ul class="pick">${list.map(s => `<li><button class="pick__btn" data-spool="${esc(s.spoolId)}">
      <span class="pick__nr">#${esc(s.spoolId)}</span><span class="pick__sub">${esc(levelText(s))}</span></button></li>`).join('')}</ul>
    <p class="back-row"><button class="btn btn--ghost" data-act="back">Zurück</button></p>`);
}

// skip: one key or a list of keys to ignore (to see what that step can still offer)
function catalogMatches(f, skip) {
  const e = state.edit;
  const skipped = k => k === skip || (Array.isArray(skip) && skip.includes(k));
  if (e.q) {
    const hay = norm([f.manufacturer, f.material, f.series, f.color, f.family].join(' '));
    if (!norm(e.q).split(/\s+/).filter(Boolean).every(w => hay.includes(w))) return false;
  }
  if (e.fam && !skipped('family') && f.family !== e.fam) return false;
  return PICK_ROWS.every(r => skipped(r.key) || !e.sel[r.key] || f[r.key] === e.sel[r.key]);
}

// Catalog entries that still fit the search and the chosen values
function candidates() {
  return (state.data.filaments || []).filter(f => catalogMatches(f));
}

// The chosen filament, as soon as exactly one catalog entry is left
// What is really chosen: picked values, plus values the app filled in itself
// because only one was left (they count as chosen too)
function effSel() {
  const e = state.edit;
  const out = {};
  PICK_ROWS.forEach(r => { out[r.key] = e.sel[r.key] || stepValue(r.key); });
  return out;
}

function chosenFilament() {
  const s = effSel();
  if (PICK_ROWS.every(r => s[r.key])) {
    return (state.data.filaments || []).find(f => PICK_ROWS.every(r => f[r.key] === s[r.key])) || null;
  }
  const c = candidates();
  return c.length === 1 ? c[0] : null;
}

// All four values chosen, but this combination is not in the catalog yet
function isNewCombo() {
  const e = state.edit;
  const s = effSel();
  return !e.spoolId && PICK_ROWS.every(r => s[r.key]) && !chosenFilament();
}

// Parts for Api.createAndAddSpools: {nr} for existing names, {name[, family]} for new ones
function selForCreate() {
  const e = state.edit;
  const out = {};
  const s = effSel();
  PICK_ROWS.forEach(r => {
    const name = s[r.key];
    const c = e.created[r.key];
    if (c) { out[r.key] = r.key === 'color' ? { name: c.name, family: c.family } : { name: c.name }; return; }
    const hit = ((state.data.lists || {})[LIST_KEY[r.key]] || []).find(x => x.name === name);
    out[r.key] = hit ? { nr: hit.nr } : { name };
  });
  return out;
}

// ---------- Steps of the form ----------
const STEPS = [
  { key: 'material', label: 'Material' },
  { key: 'manufacturer', label: 'Hersteller' },
  { key: 'series', label: 'Serie' },
  { key: 'family', label: 'Farbfamilie' },
  { key: 'color', label: 'Farbe' }
];
const FAMILY_STEP_FROM = 9;   // the family step only appears with more than 8 colors to choose from

function uniqueSorted(list) {
  return [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
}

// Values a step can offer: it only depends on the steps before it (and the search)
function stepValues(key) {
  const fil = state.data.filaments || [];
  const skip = STEPS.slice(STEPS.findIndex(st => st.key === key)).map(st => st.key);
  const fits = fil.filter(f => catalogMatches(f, skip));
  if (key === 'family') {
    const fams = new Set(fits.map(f => f.family));
    return COLOR_FAMILIES.filter(x => fams.has(x));    // same order as the family list
  }
  return uniqueSorted(fits.map(f => f[key]));
}

function colorFamilyOf(name) {
  const c = ((state.data.lists || {}).colors || []).find(x => x.name === name);
  return c ? c.family : '';
}

// Is the family step needed? Not when a color is already set or only a few colors are left
function familyNeeded() {
  const e = state.edit;
  if (e.sel.color) return false;
  const colors = new Set((state.data.filaments || [])
    .filter(f => catalogMatches(f, ['family', 'color'])).map(f => f.color));
  return colors.size >= FAMILY_STEP_FROM;
}

// Current value of a step: chosen, or the only one left
function stepValue(key) {
  const e = state.edit;
  if (key === 'family') {
    if (e.fam) return e.fam;
    if (e.sel.color) return e.created.color ? e.created.color.family : colorFamilyOf(e.sel.color);
    const v = stepValues('family');
    return v.length === 1 ? v[0] : '';
  }
  if (e.sel[key]) return e.sel[key];
  const v = stepValues(key);
  return v.length === 1 ? v[0] : '';
}

function visibleSteps() {
  return STEPS.filter(st => st.key !== 'family' || familyNeeded() || state.edit.fam);
}

// The step that is open: the one the user picked, else the first without a value
function openStep() {
  const e = state.edit;
  const steps = visibleSteps();
  if (e.open && steps.some(st => st.key === e.open)) return e.open;
  const first = steps.find(st => !stepValue(st.key));
  if (first) return first.key;
  // Color stays open until it was tapped, so "+ Andere" is always in sight
  // (the only color in the catalog is then shown as already chosen)
  if (!e.spoolId && !e.sel.color) return 'color';
  return null;
}

// Grid cell for material, manufacturer, series, family (one line, long names get two cells)
function pickCell(key, v, cur) {
  const wide = v.length > 14 ? ' pcell--wide' : '';
  const isNew = e => e.created[key] && e.created[key].name === v;
  return `<button type="button" class="pcell${wide}" data-pkey="${key}" data-pval="${esc(v)}" aria-pressed="${v === cur}" title="${esc(v)}">
    <span class="pcell__t">${esc(v)}</span>${isNew(state.edit) ? '<span class="chip-new">neu</span>' : ''}</button>`;
}

// Row in the color list: small picture of the spool, then the name
function colorRow(v, cur) {
  const pic = (state.data.filaments || []).find(f => f.color === v && f.image && catalogMatches(f, ['color', 'family']));
  const img = pic && /^https:\/\//i.test(pic.image)
    ? `<img src="${esc(pic.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.outerHTML=FIL_PH">`
    : FIL_PH;
  const isNew = state.edit.created.color && state.edit.created.color.name === v;
  const long = v.length > 24 ? ' prow--long' : '';   // smaller text instead of cutting it off
  return `<button type="button" class="prow${long}" data-pkey="color" data-pval="${esc(v)}" aria-pressed="${v === cur}">
    <span class="prow__img">${img}</span><span class="prow__t">${esc(v)}</span>${isNew ? '<span class="chip-new">neu</span>' : ''}</button>`;
}

function pickRows() {
  const e = state.edit;
  const open = openStep();
  return visibleSteps().map(st => {
    const key = st.key;
    const cur = stepValue(key);
    if (key !== open) {
      return cur
        ? `<button type="button" class="pstep" data-pstep="${key}">
             <span class="pstep__k">${st.label}</span><span class="pstep__v">${esc(cur)}${key !== 'family' && !e.sel[key] && !(key === 'family' && e.fam) ? '<span class="pstep__auto">einzige</span>' : ''}</span><span class="pstep__edit">ändern</span></button>`
        : `<div class="pstep pstep--todo"><span class="pstep__k">${st.label}</span><span class="pstep__v">–</span></div>`;
    }
    const values = stepValues(key);
    if (cur && !values.includes(cur)) values.unshift(cur);
    const plus = e.spoolId || key === 'family' ? ''
      : `<button type="button" class="pcell pcell--plus" data-act="fullOpen" data-key="${key}">+ Andere</button>`;
    const none = values.length ? '' : '<p class="frow__none">Nichts im Katalog. Wähle mit „+ Andere“ aus der ganzen Liste.</p>';
    const body = key === 'color'
      ? `<div class="plist">${values.map(v => colorRow(v, cur)).join('')}</div>${none}${plus ? `<div class="pgrid">${plus}</div>` : ''}`
      : `${none}<div class="pgrid">${values.map(v => pickCell(key, v, cur)).join('')}${plus}</div>`;
    return `<div class="popen"><p class="pstep__k popen__k">${st.label} wählen</p>${body}</div>`;
  }).join('');
}

// A choice in one step: clear later steps that no longer fit, then move on
function choose(key, v) {
  const e = state.edit;
  if (key === 'family') e.fam = v;
  else {
    e.sel[key] = v;
    if (e.created[key] && e.created[key].name !== v) delete e.created[key];
  }
  const after = STEPS.slice(STEPS.findIndex(st => st.key === key) + 1);
  after.forEach(st => {
    const k = st.key;
    if (k === 'family') {
      if (e.fam && !stepValues('family').includes(e.fam)) e.fam = '';
    } else if (e.sel[k] && !e.created[k] && !stepValues(k).includes(e.sel[k])) {
      e.sel[k] = '';
    }
  });
  e.open = null;
  e.error = null;
  updateEdit();
}

function pickPreview() {
  const one = chosenFilament();
  const n = candidates().length;
  const e = state.edit;
  const isNew = !one && isNewCombo();
  if (!one && !isNew) {
    return `<p class="pick-hint">${n
      ? `Noch ${n} passende Filamente. Wähle weiter aus, bis eines übrig bleibt.`
      : 'Kein Filament im Katalog passt. Ändere die Auswahl oder wähle die übrigen Reihen mit „+“ aus der ganzen Liste.'}</p>`;
  }
  const s = effSel();
  const src = e.img ? e.img.src : (one && /^https:\/\//i.test(one.image) ? one.image : '');
  const img = src ? `<img src="${esc(src)}" alt="" referrerpolicy="no-referrer" onerror="this.outerHTML=FIL_PH">` : FIL_PH;
  const has = !!(e.img || (one && one.image));
  let tag, hint = '';
  if (isNew) {
    const news = PICK_ROWS.filter(r => e.created[r.key]).map(r =>
      `${ROW_LABEL[r.key]} „${esc(e.created[r.key].name)}“${r.key === 'color' ? ' (' + esc(e.created[r.key].family) + ')' : ''}`);
    tag = 'Neues Filament';
    hint = `<p class="hint">Wird beim Speichern im Katalog ergänzt.${news.length ? ' Neu kommen dazu: ' + news.join(', ') + '.' : ''}</p>`;
  } else {
    tag = 'Gewählt';
  }
  if (e.img) hint += '<p class="hint pick-newimg">Neues Bild: wird mit „Speichern“ übernommen.</p>';
  const name = isNew ? s.color : one.color;
  const sub = isNew ? [s.manufacturer, s.material, s.series] : [one.manufacturer, one.material, one.series];
  return `<div class="pick-sel${isNew ? ' pick-sel--new' : ''}">
    <div class="fil-img">${img}</div>
    <div class="pick-sel__txt">
      <p class="fil-person">${tag}</p>
      <h3 class="fil-farbe">${esc(name)}</h3>
      <p class="fil-mat">${esc(sub.filter(Boolean).join(' · '))}</p>
      ${hint}
      <button type="button" class="linkbtn pick-imgbtn" data-act="imgOpen">${has ? 'Bild ändern' : 'Bild ergänzen'}</button>
    </div></div>`;
}

// ---------- "+" panel: whole list of one row ----------
function fullList() {
  const f = state.edit.full;
  const all = ((state.data.lists || {})[LIST_KEY[f.key]] || []).map(x => x.name);
  const q = norm(f.q.trim());
  return all.filter(n => !q || norm(n).includes(q)).sort((a, b) => a.localeCompare(b, 'de'));
}

function fullBody() {
  const f = state.edit.full;
  const text = f.q.trim();
  if (f.confirm) {
    const isColor = f.key === 'color';
    return `<div class="fconfirm">
      <p>„${esc(text)}“ als ${ROW_NEW_TEXT[f.key]} anlegen?</p>
      ${isColor ? `<p class="lbl">Farbfamilie</p><div class="frow__v">${COLOR_FAMILIES.map(fam =>
        `<button type="button" class="fil-chip" data-family="${esc(fam)}" aria-pressed="${fam === f.family}">${esc(fam)}</button>`).join('')}</div>` : ''}
      <p class="hint">Gespeichert wird erst mit „Speichern“ unten.</p>
      <div class="eform__actions eform__actions--row">
        <button type="button" class="btn" data-act="fullCreate"${isColor && !f.family ? ' disabled' : ''}>Ja, anlegen</button>
        <button type="button" class="btn btn--ghost" data-act="fullNo">Nein</button>
      </div></div>`;
  }
  const list = fullList();
  return `${list.length
      ? `<div class="frow__v flist">${list.map(n =>
          `<button type="button" class="fil-chip" data-fullpick="${esc(n)}" aria-pressed="${n === state.edit.sel[f.key]}">${esc(n)}</button>`).join('')}</div>`
      : '<p class="frow__none">Nichts gefunden.</p>'}
`;
}

// "Neu anlegen" is one fixed button that is only updated, never rebuilt:
// on an iPhone a tap on a rebuilt button can get lost while the keyboard closes
function canCreate() {
  const f = state.edit.full;
  const text = f.q.trim();
  return !f.confirm && !!text && !fullList().some(n => norm(n) === norm(text));
}
function syncNewBtn() {
  const b = document.getElementById('e-fnew');
  if (!b) return;
  const on = canCreate();
  b.hidden = !on;
  if (on) b.textContent = 'Neu anlegen: ' + state.edit.full.q.trim();
}

function viewFull() {
  const box = document.getElementById('e-full');
  const f = state.edit.full;
  if (!f) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="fpanel fpanel--full">
    <div class="ffull__head"><span class="lbl">${ROW_LABEL[f.key]}: ganze Liste</span>
      <button type="button" class="linkbtn" data-act="fullClose">Schliessen</button></div>
    <div class="qwrap"><input class="input" id="e-fq" type="search" placeholder="Suchen oder neu eingeben …" value="${esc(f.q)}"
      autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false">${clearBtn('e-fq', f.q)}</div>
    <div id="e-fbody">${fullBody()}</div>
    <button type="button" class="btn btn--ghost flist__new" id="e-fnew" data-act="fullAsk" hidden></button></div>`;
  syncNewBtn();
  const q = document.getElementById('e-fq');
  q.oninput = () => {
    if (q.value === f.q) return;          // nothing changed (e.g. iPhone closing the keyboard)
    f.q = q.value; f.confirm = false;
    document.getElementById('e-fbody').innerHTML = fullBody();
    syncNewBtn();
  };
  q.onkeydown = ev => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    q.blur();
    if (canCreate()) { f.confirm = true; updateFullBody(); }   // Enter = "Neu anlegen"
  };
}

function updateFullBody() {
  const b = document.getElementById('e-fbody');
  if (b) b.innerHTML = fullBody();
  syncNewBtn();
}

// Take a value from the "+" panel into the row
function setFromFull(key, name, created) {
  const e = state.edit;
  e.sel[key] = name;
  if (created) e.created[key] = created; else delete e.created[key];
  e.open = null;
  e.error = null;
  updateEdit();
  back();   // closes the "+" list
}

// ---------- Picture of the filament (photo or link) ----------
const IMG_MAX_SIDE = 800;     // pixels, keeps uploads small (about 0.1 MB)

// Shrinks a photo in the browser and returns {data (base64), mime, src}
function shrinkPhoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      const k = Math.min(1, IMG_MAX_SIDE / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(im.naturalWidth * k);
      c.height = Math.round(im.naturalHeight * k);
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      const src = c.toDataURL('image/jpeg', 0.82);
      resolve({ data: src.split(',')[1], mime: 'image/jpeg', src });
    };
    im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('BAD_IMAGE')); };
    im.src = url;
  });
}

function viewImg() {
  const box = document.getElementById('e-imgp');
  if (!box) return;
  const e = state.edit;
  if (!e.imgOpen) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="fpanel fpanel--full">
    <div class="ffull__head"><span class="lbl">Bild für dieses Filament</span>
      <button type="button" class="linkbtn" data-act="imgClose">Schliessen</button></div>
    <p class="hint">Das Bild gilt für alle, die dieses Filament haben. Das bisherige Bild bleibt im Sheet gesichert.</p>
    <label class="btn img-pick">Foto aufnehmen oder wählen
      <input type="file" id="e-imgfile" accept="image/*" hidden></label>
    <p class="lbl img-or">oder Bild-Link einfügen</p>
    <div class="img-link">
      <div class="qwrap"><input class="input" id="e-imgurl" type="url" inputmode="url" placeholder="https://…"
        autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false">${clearBtn('e-imgurl', '')}</div>
      <button type="button" class="btn btn--ghost" data-act="imgLink">Übernehmen</button>
    </div>
    ${e.imgError ? `<p class="msg msg--err" role="alert">${esc(e.imgError)}</p>` : ''}
    ${e.img ? '<p class="frow__reset"><button type="button" class="linkbtn" data-act="imgDrop">Neues Bild verwerfen</button></p>' : ''}
  </div>`;
  document.getElementById('e-imgfile').onchange = async ev => {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    try {
      e.img = await shrinkPhoto(file);
      e.imgError = null;
      back();                                   // close the panel, the preview shows the new picture
    } catch (err) {
      e.imgError = 'Dieses Bild lässt sich nicht öffnen. Bitte ein anderes wählen.';
      viewImg();
    }
  };
  const u = document.getElementById('e-imgurl');
  u.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); takeImgLink(); } };
}

// A link: check it, then test that a picture really loads from it
function takeImgLink() {
  const e = state.edit;
  const url = (document.getElementById('e-imgurl').value || '').trim();
  if (!/^https:\/\/[^\s"'<>]+$/.test(url)) {
    e.imgError = 'Der Link muss mit https:// beginnen.';
    viewImg();
    return;
  }
  const test = new Image();
  test.referrerPolicy = 'no-referrer';
  test.onload = () => { e.img = { url, src: url }; e.imgError = null; back(); };
  test.onerror = () => { e.imgError = 'Unter diesem Link ist kein Bild zu finden.'; viewImg(); document.getElementById('e-imgurl').value = url; };
  test.src = url;
}

// Redraw rows, preview and the save button (keeps the keyboard open while typing)
function updateEdit() {
  const e = state.edit;
  const rows = document.getElementById('e-rows');
  if (!rows) return;
  rows.innerHTML = pickRows();
  document.getElementById('e-preview').innerHTML = pickPreview();
  const reset = document.getElementById('e-reset');
  reset.hidden = !(e.q || e.fam || Object.values(e.sel).some(Boolean));
  document.querySelectorAll('[data-level]').forEach(b => b.setAttribute('aria-pressed', b.dataset.level === e.level));
  document.getElementById('e-wbox').hidden = e.level !== 'Gewicht';
  if (!e.spoolId) {
    document.getElementById('e-count').textContent = e.count;
    document.getElementById('e-minus').disabled = e.count <= 1;
    document.getElementById('e-plus').disabled = e.count >= MAX_COUNT;
  } else {
    document.getElementById('e-del').innerHTML = e.confirmDelete
      ? `<p class="msg msg--err">Spule #${esc(e.spoolId)} wirklich löschen? Sie verschwindet ganz aus dem Sheet.</p>
         <div class="eform__actions eform__actions--row">
           <button type="button" class="btn btn--danger" data-act="deleteYes"${e.busy ? ' disabled' : ''}>Ja, löschen</button>
           <button type="button" class="btn btn--ghost" data-act="deleteNo"${e.busy ? ' disabled' : ''}>Nein</button></div>`
      : `<button type="button" class="linkbtn linkbtn--danger" data-act="deleteAsk">Spule löschen</button>
         <p class="hint">Nur bei Fehlerfassung. Ist die Spule aufgebraucht, wähle besser „Leer“.</p>`;
  }
  const err = document.getElementById('e-err');
  err.innerHTML = e.error ? `<p class="msg msg--err" role="alert">${esc(e.error)}</p>` : '';
  const save = document.getElementById('e-save');
  save.disabled = e.busy || !(chosenFilament() || isNewCombo());
  save.textContent = e.busy ? 'Wird gespeichert …'
    : `Speichern${!e.spoolId && e.count > 1 ? ' (' + e.count + ' Spulen)' : ''}`;
}

function viewEdit() {
  const e = state.edit;
  const change = !!e.spoolId;
  document.title = (change ? 'Spule ändern' : 'Spule erfassen') + ' · Filament-Sharing';
  page(`
    <div class="fil-head rise">
      <p class="eyebrow">${esc(state.person)}${change ? ' · Spule #' + esc(e.spoolId) : ''}</p>
      <h1 class="dtitle">${change ? 'Spule ändern' : 'Spule erfassen'}</h1>
      <p class="dsub">${change ? 'Füllstand anpassen oder ein anderes Filament wählen.' : 'Filament wählen, Füllstand und Anzahl angeben.'}</p>
    </div>
    <form class="eform" id="e-form" autocomplete="off">
      <div class="fbar">
        <div class="qwrap"><input class="input fbar__q" id="e-q" type="search" placeholder="Filament suchen …" value="${esc(e.q)}"
          autocapitalize="off" autocorrect="off" spellcheck="false">${clearBtn('e-q', e.q)}</div>
      </div>
      <div class="steps" id="e-rows"></div>
      <div id="e-full"></div>
      <p class="frow__reset" id="e-reset"><button type="button" class="linkbtn" data-act="pickReset">Auswahl löschen</button></p>
      <div id="e-preview"></div>
      <div id="e-imgp"></div>

      <p class="lbl eform__k">Füllstand</p>
      <div class="levels">${LEVELS.map(l =>
        `<button type="button" class="fil-chip" data-level="${l}">${l}</button>`).join('')}</div>
      <div class="wbox" id="e-wbox" hidden>
        <label class="lbl" for="e-weight">Gewicht in Gramm</label>
        <input class="input" id="e-weight" type="number" inputmode="numeric" min="1" max="5000" step="1" value="${esc(e.weight)}">
        <p class="hint">Nur das Filament, ohne Spule.</p>
      </div>

      ${change ? '' : `<p class="lbl eform__k">Anzahl</p>
      <div class="stepper">
        <button type="button" class="stepper__btn" id="e-minus" data-act="countMinus" aria-label="Eine weniger">−</button>
        <span class="stepper__n" id="e-count" aria-live="polite">${e.count}</span>
        <button type="button" class="stepper__btn" id="e-plus" data-act="countPlus" aria-label="Eine mehr">+</button>
      </div>`}

      <div id="e-err"></div>
      <div class="eform__actions">
        <button class="btn" type="submit" id="e-save">Speichern</button>
        <button type="button" class="btn btn--ghost" data-act="back">Abbrechen</button>
      </div>
      ${change ? '<div class="eform__del" id="e-del"></div>' : ''}
    </form>`);
  const q = document.getElementById('e-q');
  q.oninput = () => { state.edit.q = q.value; updateEdit(); };
  // Enter in the search field only closes the keyboard, it must not save
  q.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); q.blur(); } };
  const w = document.getElementById('e-weight');
  w.oninput = () => { state.edit.weight = w.value; };
  document.getElementById('e-form').onsubmit = ev => { ev.preventDefault(); saveEdit(); };
  updateEdit();
}

async function saveEdit() {
  const e = state.edit;
  const fil = chosenFilament();
  const create = !fil && isNewCombo();
  if ((!fil && !create) || e.busy) return;
  e.error = null;
  let weight = null;
  if (e.level === 'Gewicht') {
    weight = Number(e.weight);
    if (!Number.isInteger(weight) || weight < 1 || weight > 5000) {
      e.error = 'Bitte ein Gewicht zwischen 1 und 5000 g eingeben (ganze Zahl).';
      updateEdit();
      return;
    }
  }
  e.busy = true; updateEdit();
  try {
    let fid = fil ? fil.fid : null;
    if (e.spoolId) {
      await Api.updateSpool(state.person, e.spoolId, fil.fid, e.level, weight);
      state.flash = e.level === 'Leer'
        ? `Spule #${e.spoolId} ist als leer markiert und jetzt ausgeblendet.`
        : `Spule #${e.spoolId} geändert.`;
    } else {
      const res = create
        ? await Api.createAndAddSpools(state.person, selForCreate(), e.level, weight, e.count)
        : await Api.addSpools(state.person, fil.fid, e.level, weight, e.count);
      if (res.fid) fid = res.fid;
      const ids = (res.spoolIds || []).map(id => '#' + id).join(', ');
      state.flash = `${e.count === 1 ? '1 Spule' : e.count + ' Spulen'} gespeichert${ids ? ': ' + ids : ''}.`;
    }
    // The spool is saved. The picture comes second; if it fails, the spool stays saved.
    if (e.img && fid) {
      try {
        await Api.setImage(fid, e.img.url ? { url: e.img.url } : { data: e.img.data, mime: e.img.mime });
        state.flash += ' Bild gespeichert.';
      } catch (err) {
        state.flash += ' Das Bild konnte aber nicht gespeichert werden. ' + errorText(err);
      }
    }
    await reloadQuiet();
    backToStart(() => { state.edit = null; go('home'); });
  } catch (err) {
    e.busy = false;
    e.error = 'Speichern hat nicht geklappt. ' + errorText(err);
    updateEdit();
  }
}

async function deleteEdit() {
  const e = state.edit;
  if (!e || !e.spoolId || e.busy) return;
  e.busy = true; e.error = null; updateEdit();
  try {
    await Api.deleteSpool(state.person, e.spoolId);
    state.flash = `Spule #${e.spoolId} gelöscht.`;
    await reloadQuiet();
    backToStart(() => { state.edit = null; go('home'); });
  } catch (err) {
    e.busy = false;
    e.confirmDelete = false;
    e.error = 'Löschen hat nicht geklappt. ' + errorText(err);
    updateEdit();
  }
}

// Load fresh data without the loading screen (old data stays if it fails)
async function reloadQuiet() {
  try {
    state.data = await Api.load();
    lastLoad = Date.now();
    indexData();
  } catch (err) { /* keep old data, the next refresh will catch up */ }
}

function viewSettings() {
  document.title = 'Einstellungen · Filament-Sharing';
  page(`
    <div class="fil-head rise">
      <p class="eyebrow">Einstellungen</p>
      <h1 class="dtitle">Dieses Gerät</h1>
      <p class="dsub">Alles hier ist nur auf diesem Gerät gespeichert.</p>
    </div>
    <ul class="setlist">
      <li><span class="setlist__k">Du bist</span><span class="setlist__v">${esc(state.person || '–')}</span>
        <button class="linkbtn" data-act="changePerson">Ändern</button></li>
      <li><span class="setlist__k">Link</span><span class="setlist__v">gespeichert</span>
        <button class="linkbtn" data-act="changeUrl">Ändern</button></li>
      <li><span class="setlist__k">Daten</span><span class="setlist__v">${state.data ? state.data.spools.length + ' Spulen geladen' : '–'}</span>
        <button class="linkbtn" data-act="reload">Neu laden</button></li>
      <li><span class="setlist__k">Version</span><span class="setlist__v">${APP_VERSION}</span><span></span></li>
    </ul>
    <p class="back-row"><button class="btn btn--ghost" data-act="back">Zurück</button></p>`, { settings: false });
}

function viewError() {
  document.title = 'Fehler · Filament-Sharing';
  page(`
    ${errBox()}
    <p class="back-row"><button class="btn" data-act="reload">Nochmals versuchen</button></p>
    ${VIEWER ? '<p class="hint back-row">Klappt es weiterhin nicht, frag nach einem neuen Link.</p>'
             : '<p class="back-row"><button class="linkbtn" data-act="changeUrl">Link ändern</button></p>'}`, { settings: false });
}

// Viewer without a valid link
function viewNoLink() {
  document.title = 'Gemeinsames Lager · Filament-Sharing';
  page(`
    <div class="fil-head rise">
      <p class="eyebrow">Nur ansehen</p>
      <h1 class="dtitle">Gemeinsames Lager</h1>
      <p class="dsub">Diese Ansicht öffnest du über den Link, den du erhalten hast. Tippe einmal darauf, danach merkt sich dieses Gerät den Zugang.</p>
    </div>`, { settings: false });
}

function render() {
  ({
    loading: viewLoading,
    setupUrl: viewSetupUrl,
    setupPerson: viewSetupPerson,
    home: viewList,
    shared: viewList,
    edit: viewEdit,
    choose: viewChoose,
    settings: viewSettings,
    error: viewError,
    noLink: viewNoLink
  })[state.view]();
}

function go(view) {
  state.view = view;
  render();
  window.scrollTo(0, 0);
}

// ---------- Actions ----------
async function submitUrl(raw) {
  state.error = null;
  state.draftUrl = raw;
  if (!Api.isValidUrl(raw)) { state.error = errorText('INVALID_URL'); render(); return; }
  state.busy = true; render();
  try {
    Api.setUrl(raw);
    state.data = await Api.load();     // test the link before saving it
    indexData();
    store.set(STORE_URL, raw.trim());
    state.busy = false;
    state.draftUrl = '';
    choosePersonOrHome();
  } catch (err) {
    state.busy = false;
    state.error = errorText(err);
    render();
  }
}

// After loading: is the saved person still valid?
function choosePersonOrHome() {
  const saved = store.get(STORE_PERSON);
  if (saved && state.data.people.includes(saved)) {
    state.person = saved;
    go('home');
  } else {
    state.person = null;
    store.del(STORE_PERSON);
    go('setupPerson');
  }
}

async function reload() {
  state.error = null;
  go('loading');
  try {
    state.data = await Api.load();
    lastLoad = Date.now();
    indexData();
    if (VIEWER) go('shared'); else choosePersonOrHome();
  } catch (err) {
    state.error = errorText(err);
    go('error');
  }
}

// One click handler for all buttons
app.addEventListener('click', e => {
  const clr = e.target.closest('[data-clear]');
  if (clr) {
    const input = document.getElementById(clr.dataset.clear);
    if (input) {
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    }
    return;
  }
  const pick = e.target.closest('[data-person]');
  if (pick) {
    state.person = pick.dataset.person;
    store.set(STORE_PERSON, state.person);
    backToStart(() => go('home'));
    return;
  }
  const chip = e.target.closest('[data-fkey]');
  if (chip) {
    const k = chip.dataset.fkey;
    const list = curFilter()[k];
    const v = chip.dataset.fval;
    if (!v) {                                 // "Alle": clear the row and fold it in
      list.length = 0;
      state.filterRow[state.view] = null;
    } else {                                  // switch one value on or off, the row stays open
      const i = list.indexOf(v);
      if (i >= 0) list.splice(i, 1); else list.push(v);
    }
    updateResults();
    return;
  }
  const card = e.target.closest('.fil-card--tap');
  if (card) { openSpools(card.dataset.spools.split(',')); return; }
  const one = e.target.closest('[data-spool]');
  if (one) {
    const sp = ownSpool(one.dataset.spool);
    if (sp) { state.edit = newEdit(sp); openLayer('edit'); go('edit'); }
    return;
  }
  const pk = e.target.closest('[data-pkey]');
  if (pk && state.edit) { choose(pk.dataset.pkey, pk.dataset.pval); return; }
  const fr = e.target.closest('[data-frow]');
  if (fr) {
    const v = state.view;
    state.filterRow[v] = state.filterRow[v] === fr.dataset.frow ? null : fr.dataset.frow;
    updateResults();
    return;
  }
  const ps = e.target.closest('[data-pstep]');
  if (ps && state.edit) { state.edit.open = ps.dataset.pstep; updateEdit(); return; }
  const fp = e.target.closest('[data-fullpick]');
  if (fp && state.edit && state.edit.full) { setFromFull(state.edit.full.key, fp.dataset.fullpick, null); return; }
  const fam = e.target.closest('[data-family]');
  if (fam && state.edit && state.edit.full) { state.edit.full.family = fam.dataset.family; updateFullBody(); return; }
  const lv = e.target.closest('[data-level]');
  if (lv && state.edit) {
    state.edit.level = lv.dataset.level;
    updateEdit();
    if (state.edit.level === 'Gewicht') document.getElementById('e-weight').focus();
    return;
  }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'settings') { openLayer('settings'); go('settings'); }
  else if (act === 'tab') {
    if (state.view === b.dataset.tab) return;
    if (b.dataset.tab === 'shared') { openLayer('shared'); go('shared'); }
    else backToStart(() => go('home'));   // "Mein Lager" is the start page
  }
  else if (act === 'back') back();
  else if (act === 'changePerson') go('setupPerson');
  else if (act === 'changeUrl') { state.error = null; go('setupUrl'); }
  else if (act === 'reload') { if (state.view === 'settings') backToStart(reload); else reload(); }
  else if (act === 'add') { state.edit = newEdit(null); openLayer('edit'); go('edit'); }
  else if (act === 'deleteAsk') { state.edit.confirmDelete = true; updateEdit(); }
  else if (act === 'deleteNo') { state.edit.confirmDelete = false; updateEdit(); }
  else if (act === 'deleteYes') deleteEdit();
  else if (act === 'imgOpen') {
    if (!state.edit.imgOpen) openLayer('img');
    state.edit.imgOpen = true; state.edit.imgError = null;
    viewImg();
    document.getElementById('e-imgp').scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  else if (act === 'imgClose') back();
  else if (act === 'imgLink') takeImgLink();
  else if (act === 'imgDrop') { state.edit.img = null; back(); }
  else if (act === 'fullOpen') {
    if (!state.edit.full) openLayer('full');
    state.edit.full = { key: b.dataset.key, q: '', confirm: false, family: '' };
    viewFull();
    document.getElementById('e-full').scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  else if (act === 'fullClose') back();
  else if (act === 'fullAsk') { state.edit.full.confirm = true; updateFullBody(); }
  else if (act === 'fullNo') { state.edit.full.confirm = false; updateFullBody(); }
  else if (act === 'fullCreate') {
    const f = state.edit.full;
    const name = f.q.trim().replace(/\s+/g, ' ');
    if (!name || (f.key === 'color' && !f.family)) return;
    setFromFull(f.key, name, { name, family: f.key === 'color' ? f.family : '' });
  }
  else if (act === 'pickReset') {
    state.edit.q = '';
    state.edit.sel = { material: '', manufacturer: '', series: '', color: '' };
    state.edit.fam = '';
    state.edit.open = null;
    state.edit.created = {};
    state.edit.img = null;
    document.getElementById('e-q').value = '';
    document.querySelector('[data-clear="e-q"]').hidden = true;
    updateEdit();
    if (state.edit.full) back();
  }
  else if (act === 'countMinus') { state.edit.count = Math.max(1, state.edit.count - 1); updateEdit(); }
  else if (act === 'countPlus') { state.edit.count = Math.min(MAX_COUNT, state.edit.count + 1); updateEdit(); }
  else if (act === 'toggleFilter') {
    if (state.filterOpen[state.view]) back();
    else { state.filterOpen[state.view] = true; openLayer('filter:' + state.view); updateResults(); }
  }
  else if (act === 'resetFilter') {
    state.filters[state.view] = emptyFilter();
    const q = document.getElementById('f-q');
    if (q) { q.value = ''; document.querySelector('[data-clear="f-q"]').hidden = true; }
    updateResults();
  }
});

// Tiles are not real buttons, so Enter and Space open them too
app.addEventListener('keydown', e => {
  const card = e.target.closest && e.target.closest('.fil-card--tap');
  if (card && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    openSpools(card.dataset.spools.split(','));
  }
});

// Phones freeze background tabs. When the app comes back, load fresh data
// quietly (at most once a minute) and redraw the overview.
let lastLoad = Date.now();
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !isListView(state.view)) return;
  if (Date.now() - lastLoad < 60000 || !Api.hasUrl()) return;
  lastLoad = Date.now();
  try {
    state.data = await Api.load();
    indexData();
    updateResults();
  } catch (err) { /* keep showing the old data */ }
});

// ---------- Offline start (service worker, only on the real site) ----------
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* app works without it */ });
  });
}

// ---------- Start ----------
// Viewer: the deployment ID comes after "#" in the link (a whole script URL works too)
function lagerIdFromHash() {
  let h = decodeURIComponent(location.hash.replace(/^#/, '')).trim();
  const m = h.match(/\/s\/([A-Za-z0-9_-]+)\/exec/);
  if (m) h = m[1];
  return /^[A-Za-z0-9_-]{20,}$/.test(h) ? h : null;
}

function startViewer() {
  const fromLink = lagerIdFromHash();
  if (fromLink) store.set(STORE_LAGER, fromLink);
  const id = fromLink || store.get(STORE_LAGER);
  if (!id) { go('noLink'); return; }
  try {
    Api.setUrl('https://script.google.com/macros/s/' + id + '/exec');
  } catch (err) { go('noLink'); return; }
  reload();
}

(function start() {
  history.replaceState({ fsDepth: 0 }, '');
  if (VIEWER) {
    startViewer();
    // A new link opened while the page is open
    window.addEventListener('hashchange', startViewer);
    return;
  }
  const url = store.get(STORE_URL);
  if (url && Api.isValidUrl(url)) {
    Api.setUrl(url);
    reload();
  } else {
    go('setupUrl');
  }
})();
