// Filament-Sharing app (management view).
// Step 3: first start (script URL, "who are you?"), settings, loading data.
// All data access goes through api.js.
'use strict';

const app = document.getElementById('app');

// Escape text before putting it into HTML
const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Placeholder image: a spool (two circles)
const FIL_PH = '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3"><circle cx="32" cy="32" r="26"/><circle cx="32" cy="32" r="8"/></svg>';

// ---------- Device storage (stays on this device only) ----------
const STORE_URL = 'fs.apiUrl';
const STORE_PERSON = 'fs.person';
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
};

// ---------- State ----------
const state = {
  view: 'loading',   // loading | setupUrl | setupPerson | home | settings | error
  data: null,        // answer of Api.load()
  person: null,
  error: null,
  busy: false,
  draftUrl: ''       // keeps the typed link when the form is shown again
};

// ---------- Error texts for users ----------
function errorText(err) {
  const code = String((err && err.message) || err || '');
  if (code === 'INVALID_URL') return 'Das ist kein gültiger Link. Er muss mit https://script.google.com/ beginnen und mit /exec enden.';
  if (code === 'NETWORK') return 'Keine Verbindung. Bitte Internet prüfen und nochmals versuchen.';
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
      ${settings ? '<button class="linkbtn" data-act="settings">Einstellungen</button>' : ''}
    </div>
    ${inner}
  </main></div>`;
}

function errBox() {
  return state.error ? `<p class="msg msg--err" role="alert">${esc(state.error)}</p>` : '';
}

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
    ${first ? '' : '<p class="back-row"><button class="linkbtn" data-act="home">Abbrechen</button></p>'}`,
    { settings: !first });
}

function viewHome() {
  document.title = 'Mein Lager · Filament-Sharing';
  const mine = state.data.spools.filter(s => s.person === state.person && s.level !== 'Leer');
  page(`
    <div class="fil-head rise">
      <p class="eyebrow">${esc(state.person)}</p>
      <h1 class="dtitle">Mein Lager</h1>
      <p class="dsub">Deine Spulen auf einen Blick.</p>
    </div>
    <p class="empty rise" style="animation-delay:.08s">Verbindung steht. Du hast ${mine.length} ${mine.length === 1 ? 'Spule' : 'Spulen'} erfasst. Die Kacheln folgen im nächsten Schritt.</p>`);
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
    </ul>
    <p class="back-row"><button class="btn btn--ghost" data-act="home">Zurück</button></p>`, { settings: false });
}

function viewError() {
  document.title = 'Fehler · Filament-Sharing';
  page(`
    ${errBox()}
    <p class="back-row"><button class="btn" data-act="reload">Nochmals versuchen</button></p>
    <p class="back-row"><button class="linkbtn" data-act="changeUrl">Link ändern</button></p>`, { settings: false });
}

function render() {
  ({
    loading: viewLoading,
    setupUrl: viewSetupUrl,
    setupPerson: viewSetupPerson,
    home: viewHome,
    settings: viewSettings,
    error: viewError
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
    choosePersonOrHome();
  } catch (err) {
    state.error = errorText(err);
    go('error');
  }
}

// One click handler for all buttons
app.addEventListener('click', e => {
  const pick = e.target.closest('[data-person]');
  if (pick) {
    state.person = pick.dataset.person;
    store.set(STORE_PERSON, state.person);
    go('home');
    return;
  }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'settings') go('settings');
  else if (act === 'home') go(state.person ? 'home' : 'setupPerson');
  else if (act === 'changePerson') go('setupPerson');
  else if (act === 'changeUrl') { state.error = null; go('setupUrl'); }
  else if (act === 'reload') reload();
});

// ---------- Start ----------
(function start() {
  const url = store.get(STORE_URL);
  if (url && Api.isValidUrl(url)) {
    Api.setUrl(url);
    reload();
  } else {
    go('setupUrl');
  }
})();
