/* portal.js — Season 1: the portal between Dimension 1 and the Shadow Realm (TCS.portal).
   A profile's Shadow Realm save is slot + 3 (state.js dim()); it starts at 0% the first time through (same profile name,
   settings and the account's Season 1 cosmetics carried over). Before the season opens (data.js SEASON_AT) the button is
   locked and shows the time left. Last dimension per profile: localStorage tcs_dim_<user>_<slot 0-2> (menu Play resumes it).
   UI: a swirling portal button under the icon column, a small confirm card, and a violet swirl transition.
   API: enter() (switch now, no confirm), ask(), close(), get busy */
(function(){
  const TCS = window.TCS, bus = TCS.bus, D = TCS.data;
  const S = () => TCS.state;
  let btn = null, card = null, busy = false, wasOpen = null;

  const ICON = '<svg viewBox="0 0 40 40"><defs><radialGradient id="ptG"><stop offset="0" stop-color="#e9dcff"/><stop offset=".45" stop-color="#9b5cff"/><stop offset="1" stop-color="#2b1460"/></radialGradient></defs>' +
    '<g stroke="#1b1b1b" stroke-width="3" stroke-linejoin="round"><ellipse cx="20" cy="20" rx="13" ry="16" fill="url(#ptG)"/></g>' +
    '<g class="pt-swirl" fill="none" stroke="#7ef0ff" stroke-width="2" stroke-linecap="round"><path d="M20 9c7 1 9 8 4 11s-9 0-7-4"/><path d="M20 31c-7-1-9-8-4-11s9 0 7 4"/></g></svg>';
  const LOCK = '<svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="3" fill="#ffd23f" stroke="#1b1b1b" stroke-width="2.4"/><path d="M8 10V7a4 4 0 0 1 8 0v3" fill="none" stroke="#1b1b1b" stroke-width="2.4"/></svg>';
  const left = () => { const s = Math.max(0, Math.ceil((D.SEASON_AT - Date.now()) / 1000)); const d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
    return d ? d + 'd ' + h + 'h' : h ? h + 'h ' + m + 'm' : m + 'm ' + (s % 60) + 's'; };
  const dimKey = (u, slot) => 'tcs_dim_' + String(u).toLowerCase() + '_' + (slot % 3);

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
    const open = S().seasonOpen(), dim = S().dim();
    btn.hidden = !open;   // Season 1 is a surprise: no portal at all until it opens
    btn.classList.toggle('locked', !open); btn.classList.toggle('in-shadow', dim === 2);
    btn.title = !open ? 'Shadow Realm — opens in ' + left() : dim === 2 ? 'Return to Dimension 1' : 'Enter the Shadow Realm';
    btn.querySelector('.pt-time').textContent = !open ? left() : dim === 2 ? 'DIM 1' : 'ENTER';
    // shrink the label to fit the button once it is translated (ENTRAR / BETRETEN are wider than ENTER)
    requestAnimationFrame(() => { const t = btn && btn.querySelector('.pt-time'); if (!t) return; t.style.fontSize = '';
      const w = t.scrollWidth, max = btn.clientWidth - 4; if (w > max && max > 0) t.style.fontSize = Math.floor(100 * max / w) + '%'; });
    if (wasOpen === false && open && S().loaded && dim === 1){
      btn.classList.add('pulse');
      try { TCS.ui.toast('<b>The Shadow Realm is open!</b><br><small>Season 1 has begun — tap the portal</small>', ICON); TCS.audio.play('achievement'); } catch(e){}
    }
    wasOpen = open;
  }

  function ask(){
    if (busy || card || !S().loaded || TCS.duel) return;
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
  function close(){ if (card){ card.remove(); card = null; } }

  // violet swirl over the screen, swap saves under it, then open onto the other dimension
  function enter(){
    const s = S();
    if (busy || !s.loaded || !s.profile || !s.seasonOpen() || TCS.duel) return false;
    busy = true;
    const u = s.profile.username, from = s.profile.slot, to = from < 3 ? from + 3 : from - 3, toShadow = to >= 3;
    const fx = document.createElement('div'); fx.id = 'portal-fx'; fx.className = toShadow ? 'shadow' : '';
    fx.innerHTML = '<div class="pf-swirl"></div><div class="pf-txt outlined">' + (toShadow ? 'SHADOW REALM' : 'DIMENSION 1') + '</div>';
    (document.getElementById('ui-layer') || document.body).appendChild(fx);
    try { TCS.audio.play('rebirth'); } catch(e){}
    setTimeout(() => {
      try {
        const name = s.data.profileName, settings = JSON.parse(JSON.stringify(s.data.settings)), cos = Object.assign({}, s.data.cosmetics);
        s.save();
        try { if (TCS.cloud && TCS.cloud.flush) TCS.cloud.flush(); } catch(e){}
        const exists = !!s.slotInfo(u, to);
        TCS.store.set(dimKey(u, from), toShadow ? '2' : '1');
        s.unload();
        TCS.menu.startGame(u, to);
        const go = () => {
          const d = S().data;
          if (!exists){   // first time through: fresh 0% save that keeps the profile's name, settings and Season 1 cosmetics
            d.profileName = name; d.settings = settings; S().applySettings();
            ['founder', 'shadowwings'].forEach(id => { if (cos[id]) d.cosmetics[id] = true; });
            S().save();
          } else ['founder', 'shadowwings'].forEach(id => { if (cos[id]) d.cosmetics[id] = true; });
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

  TCS.portal = { enter, ask, close, get busy(){ return busy; }, ICON };
})();
