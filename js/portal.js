/* portal.js — the portal between dimensions (TCS.portal): Dimension 1, the Shadow Realm (Season 1) and the Sky Isles (Season 2).
   A profile's Shadow Realm save is slot + 3 and its Sky Isles save slot + 6 (state.js dim()); each starts at 0% the first time
   through (same profile name, settings and the account's season cosmetics carried over). Last dimension per profile:
   localStorage tcs_dim_<user>_<slot 0-2> = '1' | '2' | '3' (menu Play resumes it).
   UI: a swirling portal button under the icon column, a card listing the other dimensions (the Sky Isles locked with a countdown
   until Season 2, data.js SEASON2_AT), and a swirl transition in the destination's colours.
   API: enter(dim) (switch now, no confirm; default = the other dimension when only two are open), ask(), close(), get busy */
(function(){
  const TCS = window.TCS, bus = TCS.bus, D = TCS.data;
  const S = () => TCS.state;
  let btn = null, card = null, busy = false, wasOpen = null, wasSky = null, cardT = null;

  const ICON = '<svg viewBox="0 0 40 40"><defs><radialGradient id="ptG"><stop offset="0" stop-color="#e9dcff"/><stop offset=".45" stop-color="#9b5cff"/><stop offset="1" stop-color="#2b1460"/></radialGradient></defs>' +
    '<g stroke="#1b1b1b" stroke-width="3" stroke-linejoin="round"><ellipse cx="20" cy="20" rx="13" ry="16" fill="url(#ptG)"/></g>' +
    '<g class="pt-swirl" fill="none" stroke="#7ef0ff" stroke-width="2" stroke-linecap="round"><path d="M20 9c7 1 9 8 4 11s-9 0-7-4"/><path d="M20 31c-7-1-9-8-4-11s9 0 7 4"/></g></svg>';
  const LOCK = '<svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="3" fill="#ffd23f" stroke="#1b1b1b" stroke-width="2.4"/><path d="M8 10V7a4 4 0 0 1 8 0v3" fill="none" stroke="#1b1b1b" stroke-width="2.4"/></svg>';
  const leftTo = at => { const s = Math.max(0, Math.ceil((at - Date.now()) / 1000)); const d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
    return d ? d + 'd ' + h + 'h' : h ? h + 'h ' + m + 'm' : m + 'm ' + (s % 60) + 's'; };
  const left = () => leftTo(D.SEASON_AT);
  const SKY_ICON = '<svg viewBox="0 0 40 40"><defs><radialGradient id="ptS"><stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#8fd8ff"/><stop offset="1" stop-color="#2f8fe0"/></radialGradient></defs>' +
    '<g stroke="#1b1b1b" stroke-width="3" stroke-linejoin="round"><ellipse cx="20" cy="20" rx="13" ry="16" fill="url(#ptS)"/></g>' +
    '<g class="pt-swirl" fill="none" stroke="#ffd23f" stroke-width="2" stroke-linecap="round"><path d="M20 9c7 1 9 8 4 11s-9 0-7-4"/><path d="M20 31c-7-1-9-8-4-11s9 0 7 4"/></g></svg>';
  const DIM1_ICON = '<svg viewBox="0 0 40 40"><g stroke="#1b1b1b" stroke-width="3" stroke-linejoin="round"><ellipse cx="20" cy="20" rx="13" ry="16" fill="#7ccf5a"/><path d="M20 10l7 12h-14z" fill="#2f9a3a"/><path d="M20 16l8 12H12z" fill="#3bb54a"/><rect x="18" y="27" width="4" height="5" fill="#9a5b2c" stroke-width="2"/></g></svg>';
  const DIM_ICON = dm => dm === 3 ? SKY_ICON : dm === 2 ? ICON : DIM1_ICON;
  const NAME = dm => D.DIMS[dm].name;
  // the dimensions this profile can travel to from here (open ones first; the Sky Isles stay listed, locked, until Season 2)
  const targets = () => [1, 2, 3].filter(dm => dm !== S().dim() && (S().dimOpen(dm) || (dm === 3 && S().seasonOpen())));
  const dimKey = (u, slot) => 'tcs_dim_' + String(u).toLowerCase() + '_' + (slot % 3);
  const openTargets = () => targets().filter(dm => S().dimOpen(dm));

  function ensureBtn(){
    if (btn && btn.isConnected) return btn;
    const col = document.getElementById('icon-col'); if (!col) return null;
    btn = document.createElement('button');
    btn.className = 'icon-btn portal-btn';
    btn.innerHTML = '<span class="ib-icon">' + ICON + '</span><span class="pt-lock">' + LOCK + '</span><span class="ib-count outlined outlined-sm pt-time"></span>';
    btn.addEventListener('pointerdown', e => e.stopPropagation());
    btn.addEventListener('click', e => { e.stopPropagation(); if (S().seasonOpen()) ask(); else { try { TCS.audio.play('denied'); } catch(err){} toastLocked(); } });
    col.appendChild(btn);
    paint();
    return btn;
  }
  function toastLocked(){ try { TCS.ui.toast('<b>The Shadow Realm is sealed</b><br><small>It opens in ' + left() + ' — Season 1</small>', ICON); } catch(e){} }
  function paint(){
    if (!btn) return;
    const open = S().seasonOpen(), dim = S().dim(), many = openTargets().length > 1;
    btn.hidden = !open;   // Season 1 is a surprise: no portal at all until it opens
    btn.classList.toggle('locked', !open); btn.classList.toggle('in-shadow', dim === 2); btn.classList.toggle('in-sky', dim === 3);
    btn.querySelector('.ib-icon').innerHTML = dim === 3 || (S().season2Open() && dim === 1) ? SKY_ICON : ICON;
    btn.title = !open ? 'Shadow Realm — opens in ' + left() : many ? 'Travel to another dimension' : dim === 2 ? 'Return to Dimension 1' : dim === 3 ? 'Return to Dimension 1' : 'Enter the Shadow Realm';
    btn.querySelector('.pt-time').textContent = !open ? left() : many ? 'TRAVEL' : dim === 1 ? 'ENTER' : 'DIM 1';
    // shrink the label to fit the button once it is translated (ENTRAR / BETRETEN are wider than ENTER)
    requestAnimationFrame(() => { const t = btn && btn.querySelector('.pt-time'); if (!t) return; t.style.fontSize = '';
      const w = t.scrollWidth, max = btn.clientWidth - 4; if (w > max && max > 0) t.style.fontSize = Math.floor(100 * max / w) + '%'; });
    if (wasOpen === false && open && S().loaded && dim === 1){
      btn.classList.add('pulse');
      try { TCS.ui.toast('<b>The Shadow Realm is open!</b><br><small>Season 1 has begun — tap the portal</small>', ICON); TCS.audio.play('achievement'); } catch(e){}
    }
    wasOpen = open;
    const sky = S().season2Open();
    if (wasSky === false && sky && S().loaded && dim !== 3){
      btn.classList.add('pulse');
      try { TCS.ui.toast('<b>The Sky Isles are open!</b><br><small>Season 2 has begun — tap the portal</small>', SKY_ICON); TCS.audio.play('achievement'); } catch(e){}
    }
    wasSky = sky;
  }

  function ask(){
    if (busy || card || !S().loaded || TCS.duel) return;
    if (targets().length > 1) return askMany();
    const toShadow = S().dim() === 1;
    card = document.createElement('div'); card.id = 'portal-card'; card.className = 'card-panel' + (toShadow ? ' shadow' : '');
    card.innerHTML = '<div class="pc-ic">' + ICON + '</div>' +
      (toShadow ? '<div class="pc-h outlined">ENTER THE SHADOW REALM?</div><div class="pc-t">A new dimension: everything starts at <b>0%</b>. Your Dimension 1 progress stays safe — come back any time.</div>'
                : '<div class="pc-h outlined">RETURN TO DIMENSION 1?</div><div class="pc-t">Your Shadow Realm progress stays safe here.</div>') +
      '<div class="pc-btns"><button class="btn pc-go">' + (toShadow ? 'ENTER' : 'RETURN') + '</button><button class="btn pc-no">CANCEL</button></div>';
    card.addEventListener('pointerdown', e => e.stopPropagation());
    card.querySelector('.pc-go').addEventListener('click', e => { e.stopPropagation(); close(); enter(); });
    card.querySelector('.pc-no').addEventListener('click', e => { e.stopPropagation(); close(); });
    (document.getElementById('ui-layer') || document.body).appendChild(card);
    try { TCS.audio.play('click'); } catch(e){}
  }
  // more than one place to go: one row per dimension (the Sky Isles locked with a live countdown until Season 2)
  function askMany(){
    const here = S().dim();
    card = document.createElement('div'); card.id = 'portal-card'; card.className = 'card-panel many ' + (here === 3 ? 'sky' : here === 2 ? 'shadow' : '');
    card.innerHTML = '<div class="pc-ic">' + DIM_ICON(here) + '</div><div class="pc-h outlined">TRAVEL TO…</div>' +
      '<div class="pc-t">You are in <b>' + NAME(here) + '</b>. Progress in every dimension stays safe.</div><div class="pc-list">' +
      targets().map(dm => { const open = S().dimOpen(dm), been = !!S().slotInfo(S().profile.username, S().profile.slot % 3 + 3 * (dm - 1));
        return '<button class="btn pc-dest d' + dm + (open ? '' : ' locked') + '" data-dim="' + dm + '"' + (open ? '' : ' disabled') + '><span class="pc-di">' + DIM_ICON(dm) + '</span>' +
          '<span class="pc-dn">' + NAME(dm) + '</span><span class="pc-ds">' + (open ? (been ? 'ENTER' : 'NEW · 0%') : leftTo(D.SEASON2_AT)) + '</span></button>'; }).join('') +
      '</div><div class="pc-btns"><button class="btn pc-no">CANCEL</button></div>';
    card.addEventListener('pointerdown', e => e.stopPropagation());
    card.querySelectorAll('.pc-dest').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); if (b.disabled) return; const dm = +b.dataset.dim; close(); enter(dm); }));
    card.querySelector('.pc-no').addEventListener('click', e => { e.stopPropagation(); close(); });
    (document.getElementById('ui-layer') || document.body).appendChild(card);
    cardT = setInterval(() => { if (!card) return; card.querySelectorAll('.pc-dest.locked .pc-ds').forEach(x => { x.textContent = leftTo(D.SEASON2_AT); });
      if (S().season2Open() && card.querySelector('.pc-dest.locked')){ close(); ask(); } }, 1000);
    try { TCS.audio.play('click'); } catch(e){}
  }
  function close(){ clearInterval(cardT); cardT = null; if (card){ card.remove(); card = null; } }

  // violet swirl over the screen, swap saves under it, then open onto the other dimension
  function enter(toDim){
    const s = S();
    if (busy || !s.loaded || !s.profile || !s.seasonOpen() || TCS.duel) return false;
    const here = s.dim();
    if (toDim == null) toDim = here === 1 ? (openTargets().indexOf(2) >= 0 ? 2 : 3) : 1;
    if (toDim === here || !s.dimOpen(toDim)) return false;
    busy = true;
    const u = s.profile.username, from = s.profile.slot, to = from % 3 + 3 * (toDim - 1), toShadow = toDim === 2;
    const fx = document.createElement('div'); fx.id = 'portal-fx'; fx.className = toShadow ? 'shadow' : toDim === 3 ? 'sky' : '';
    fx.innerHTML = '<div class="pf-swirl"></div><div class="pf-txt outlined">' + NAME(toDim).toUpperCase() + '</div>';
    (document.getElementById('ui-layer') || document.body).appendChild(fx);
    try { TCS.audio.play('rebirth'); } catch(e){}
    setTimeout(() => {
      try {
        const name = s.data.profileName, settings = JSON.parse(JSON.stringify(s.data.settings)), cos = Object.assign({}, s.data.cosmetics);
        s.save();
        try { if (TCS.cloud && TCS.cloud.flush) TCS.cloud.flush(); } catch(e){}
        const exists = !!s.slotInfo(u, to);
        TCS.store.set(dimKey(u, from), String(toDim));
        s.unload();
        TCS.menu.startGame(u, to);
        const go = () => {
          const d = S().data;
          if (!exists){   // first time through: fresh 0% save that keeps the profile's name, settings and season cosmetics
            d.profileName = name; d.settings = settings; S().applySettings();
            D.SPECIAL_COSMETICS.forEach(id => { if (cos[id]) d.cosmetics[id] = true; });
            S().save();
          } else D.SPECIAL_COSMETICS.forEach(id => { if (cos[id]) d.cosmetics[id] = true; });
          bus.emit('dimension', { dim: S().dim(), fresh: !exists });
        };
        if (S().loaded) go(); else { const off = bus.on('load', () => { off(); go(); }); }   // cloud: loads after the slot is pulled
      } catch(e){ console.error('portal', e); }
      fx.classList.add('out');
      setTimeout(() => { fx.remove(); busy = false; paint(); }, 900);
    }, 900);
    return true;
  }

  document.addEventListener('keydown', e => { if (card && (e.key === 'Escape' || e.code === 'Escape')){ e.preventDefault(); e.stopImmediatePropagation(); close(); } }, true);
  bus.on('load', () => { ensureBtn(); paint(); });
  bus.on('gameStart', () => { ensureBtn(); paint(); });
  bus.on('unload', close); bus.on('menuOpen', close);
  setInterval(() => { ensureBtn(); paint(); }, 1000);

  TCS.portal = { enter, ask, close, get busy(){ return busy; }, ICON, SKY_ICON, targets };
})();
