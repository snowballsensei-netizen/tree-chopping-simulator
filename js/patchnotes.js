/* patchnotes.js — "What's new" card shown once per update to RETURNING players (anyone with tcs_* data in this browser).
   Brand-new players skip it (they're marked as seen). To announce an update: bump VERSION and edit NOTES.
   API: TCS.patchnotes.show() (force open), .VERSION */
(function(){
  const TCS = window.TCS, KEY = 'tcs_patch_seen';
  const VERSION = '2026-12-raids';
  const NOTES = [
    ['🌳', 'Boss Raids', 'Team up with 1-3 friends against the Elder Rootwarden - press R or tap the boss button'],
    ['💥', 'Raid abilities', 'Heavy Chop (1), Frenzy (2) and Bark Shield (3) - time them to win'],
    ['🎯', 'Heartknot & Root Slam', 'Hit the glowing knot for big damage, and stop chopping when the boss slams'],
    ['🦌', 'Raid rewards', 'Logs and acorns for everyone on every win, plus a 25% chance at Rootwarden Antlers and 10% at Elder Leafwings']
  ];
  const store = () => TCS.store || { get: k => { try { return localStorage.getItem(k); } catch(e){ return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch(e){} } };
  function returning(){
    try { for (let i = 0; i < localStorage.length; i++){ const k = localStorage.key(i); if (k && k.indexOf('tcs_') === 0 && k !== KEY) return true; } } catch(e){}
    return false;
  }
  let el = null;
  function close(){
    if (!el) return;
    store().set(KEY, VERSION);
    el.classList.add('out'); const e = el; el = null;
    setTimeout(() => e.remove(), 250);
    try { TCS.audio && TCS.audio.sfx && TCS.audio.sfx('click'); } catch(e){}
  }
  function show(){
    if (el) return;
    el = document.createElement('div');
    el.id = 'patch-notes';
    el.innerHTML = '<div class="pn-card card-panel" role="dialog" aria-label="What\'s new">' +
      '<h2 class="outlined">What\'s new</h2>' +
      '<ul>' + NOTES.map(n => '<li><i>' + n[0] + '</i><span><b>' + n[1] + '</b>' + n[2] + '</span></li>').join('') + '</ul>' +
      '<button class="btn btn-green pn-ok">Got it</button></div>';
    el.addEventListener('pointerdown', e => { e.stopPropagation(); if (e.target === el) close(); });
    el.querySelector('.pn-ok').onclick = close;
    (document.getElementById('ui-layer') || document.body).appendChild(el);
    setTimeout(() => { const b = el && el.querySelector('.pn-ok'); if (b) b.focus({ preventScroll: true }); }, 50);
  }
  document.addEventListener('keydown', e => { if (el && (e.key === 'Escape' || e.key === 'Enter')){ e.preventDefault(); e.stopImmediatePropagation(); close(); } }, true);
  function maybeShow(){
    if (store().get(KEY) === VERSION) return;
    if (/[?&](guest|local|emu)\b/.test(location.search) && !/[?&]patch\b/.test(location.search)) return;   // keep tests/dev quiet
    if (!returning()){ store().set(KEY, VERSION); return; }                                       // first visit ever: nothing is "new"
    show();
  }
  TCS.patchnotes = { VERSION, show, close };
  // wait for the title menu to be up, then show over it
  let tries = 0;
  (function wait(){ if (TCS.menu && (TCS.menu.screen || (TCS.state && TCS.state.loaded))) return setTimeout(maybeShow, 600); if (++tries < 120) setTimeout(wait, 250); })();
})();
