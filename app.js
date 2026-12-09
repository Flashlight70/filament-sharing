// Filament-Sharing app.
// Step 1: page skeleton only. No data access yet.
// All data access will later go through api.js (see README).
'use strict';

const app = document.getElementById('app');

// Escape text before putting it into HTML
const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Placeholder image: a spool (two circles)
const FIL_PH = '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3"><circle cx="32" cy="32" r="26"/><circle cx="32" cy="32" r="8"/></svg>';

function renderHome() {
  document.title = 'Mein Lager · Filament-Sharing';
  app.innerHTML = `<div class="page-surface">
  <main class="classic wrap">
    <div class="fil-head rise">
      <p class="eyebrow">Filament-Sharing</p>
      <h1 class="dtitle">Mein Lager</h1>
      <p class="dsub">Deine Spulen auf einen Blick.</p>
    </div>
    <p class="empty rise" style="animation-delay:.08s">Hier erscheinen bald deine Spulen.</p>
  </main></div>`;
}

renderHome();
