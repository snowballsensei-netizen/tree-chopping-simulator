/* bans.js — autoclicker strikes, warnings and bans (TCS.ac). Detection itself lives in js/autoclick.js.

   Strikes 1-3: warning popup. Strike 4: banned 24 hours. Strike 5 (any strike after that ban): banned forever.
   The admin (Settings > ADMIN > BAN) can also ban for any length with a reason, ban forever, or unban.
   Record {strikes, until (ms, 0 = none), perm, reason, by, at}: cloud accounts in Firestore bans/{uid} (rules only let the
   owner add the next strike; the admin can set or clear anything), cached in localStorage tcs_ac_<key>;
   local accounts / guests in localStorage only. A banned account sees the ban screen (menu.js) instead of its profiles.
   API: TCS.ac = { banned(), record(), renderBan(panel, onLogout, onEnd), adminSet(key, kind, reason, ms, {autoclick}), findUser(name), addStrike(), REASON } */
(function(){
  const TCS = window.TCS, bus = TCS.bus, store = TCS.store;
  const BAN_MS = 24 * 3600 * 1000;
  const REASON = 'Using an autoclicker. Autoclickers are not allowed in Tree Chopping Simulator.';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));

  // ---------- records ----------
  const blank = () => ({ strikes: 0, until: 0, perm: false, reason: '' });
  const CL = () => (TCS.cloud && TCS.cloud.active && TCS.cloud.uid) ? TCS.cloud : null;
  const curKey = () => { const c = CL(); return c ? 'c_' + c.uid : 'l_' + String((TCS.accounts && TCS.accounts.current) || 'guest').toLowerCase(); };
  const cacheKey = k => 'tcs_ac_' + k;
  const clean = r => ({ strikes: Math.max(0, r && r.strikes | 0), until: Math.max(0, +(r && r.until) || 0), perm: !!(r && r.perm), reason: String((r && r.reason) || '').slice(0, 300) });
  function load(k){ return clean(store.getJSON(cacheKey(k || curKey()), null) || blank()); }
  function keep(k, r, pending){ store.setJSON(cacheKey(k), Object.assign(clean(r), pending ? { pending: true } : {})); }

  let open = false;   // a strike popup is showing
  const banned = r => { r = r || load(); return r.perm || r.until > Date.now(); };

  // ---------- Firestore ----------
  const fb = TCS.fb, F = fb && fb.F;
  let db = null; try { if (F) db = F.getFirestore(fb.app); } catch(e){ db = null; }
  let unsub = null, server = null;
  function write(uid, r){
    if (!db) return Promise.resolve(false);
    return F.setDoc(F.doc(db, 'bans', uid), { strikes: r.strikes, until: r.until, perm: r.perm, reason: r.reason, by: 'auto', at: F.serverTimestamp() })
      .then(() => true, e => { console.warn('ac write', e && e.code); return false; });
  }
  function watch(uid){
    if (unsub){ try { unsub(); } catch(e){} unsub = null; }
    server = null;
    if (!db || !uid) return;
    unsub = F.onSnapshot(F.doc(db, 'bans', uid), snap => {
      if (snap.metadata && snap.metadata.hasPendingWrites) return;   // only what the server confirmed (a rejected write never counts)
      const k = 'c_' + uid, mine = store.getJSON(cacheKey(k), null);
      server = snap.exists() ? clean(snap.data()) : blank();
      if (mine && mine.pending && mine.strikes > server.strikes){   // a strike made offline: add it now (one step at a time)
        const next = step(server); keep(k, next, true);
        write(uid, next).then(ok => { if (ok) keep(k, next); });
      } else keep(k, server);
      enforce();
    }, e => console.warn('ac listen', e && e.code));
  }
  bus.on('cloudUser', e => watch(e && e.uid));
  if (TCS.cloud && TCS.cloud.uid) watch(TCS.cloud.uid);

  // the next record after one more strike
  function step(r){
    const n = clean(r); n.strikes++;
    if (n.strikes === 4){ n.until = Date.now() + BAN_MS; n.reason = REASON; }
    else if (n.strikes >= 5){ n.perm = true; n.reason = REASON; }
    return n;
  }

  // one more autoclicker strike for the signed-in account (called by js/autoclick.js); resolves when the popup is closed
  function addStrike(){
    const k = curKey(), next = step(load(k)), c = CL();
    keep(k, next, !!c);
    if (c) write(c.uid, next).then(ok => { if (ok) keep(k, next); });
    return new Promise(res => show(next, res));
  }

  // ---------- popups ----------
  const css = document.createElement('style');
  css.textContent = `
.ac-modal{position:fixed;inset:0;z-index:9000;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;background:rgba(10,14,20,.66);font-family:var(--font)}
.ac-box{width:min(100%,440px);padding:20px 22px;display:flex;flex-direction:column;gap:12px;box-sizing:border-box;border-color:#e0392b !important;text-align:center}
.ac-box h2{margin:0;font-size:30px;font-weight:normal;color:#ff6b5e;--stroke:3px}
.ac-box .ac-big{font-size:22px;color:#1b1b1b}
.ac-box .ac-note{background:#fff1ef;border:3px solid #e0392b;border-radius:12px;padding:8px 10px;font-size:17px;line-height:1.25;color:#1b1b1b;text-align:left}
.ac-pips{display:flex;justify-content:center;gap:8px}
.ac-pips i{width:22px;height:22px;border-radius:50%;border:3px solid #1b1b1b;background:#eef3f6}
.ac-pips i.on{background:#ff6b5e}
.ac-box .btn{font-size:24px;padding:8px 14px;background:#ff6b5e}
.ac-box .btn:disabled{opacity:.45;cursor:not-allowed}
#menu-root .ac-ban{display:flex;flex-direction:column;gap:12px;text-align:center}
#menu-root .ac-ban h2{color:#ff6b5e}
#menu-root .ac-ban .ac-time{font-size:30px;color:#1b1b1b}
#menu-root .ac-ban .ac-note{background:#fff1ef;border:3px solid #e0392b;border-radius:12px;padding:8px 10px;font-size:18px;line-height:1.25;color:#1b1b1b;text-align:left}
#menu-root .ac-ban .ac-small{font-size:16px;color:#6b7a85}`;
  document.head.appendChild(css);

  function show(r, done){
    open = true;
    const isBan = r.strikes >= 4, wait = 3;
    const box = document.createElement('div'); box.className = 'ac-modal';
    box.innerHTML = `<div class="ac-box card-panel" role="alertdialog" aria-modal="true">` + (isBan
      ? `<h2 class="outlined">${r.perm ? 'Banned forever' : 'Banned for 24 hours'}</h2>
         <div class="ac-note"><b>Why:</b> ${esc(r.reason || REASON)}</div>
         <div class="ac-big">${r.perm ? 'You kept using an autoclicker after a 24 hour ban.' : 'You used an autoclicker after 3 warnings.'}</div>`
      : `<h2 class="outlined">Autoclicker detected</h2>
         <div class="ac-big">Warning ${r.strikes} of 3</div>
         <div class="ac-pips">${[1, 2, 3].map(i => '<i class="' + (i <= r.strikes ? 'on' : '') + '"></i>').join('')}</div>
         <div class="ac-note">Autoclickers are not allowed. Please chop with your own clicks.<br>After 3 warnings you get banned for 24 hours, and after that, banned forever.</div>`) +
      `<button class="btn btn-red ac-ok" disabled></button></div>`;
    (document.body).appendChild(box);
    const ok = box.querySelector('.ac-ok'); let left = wait;
    const paint = () => { ok.disabled = left > 0; ok.textContent = left > 0 ? 'Wait ' + left : (isBan ? 'OK' : 'I understand'); };
    const tm = setInterval(() => { left--; paint(); if (left <= 0) clearInterval(tm); }, 1000);
    paint();
    ok.onclick = () => {
      if (ok.disabled) return;
      clearInterval(tm); box.remove(); open = false;
      try { TCS.audio.play('click'); } catch(e){}
      if (isBan) kick();
      if (done) done();
    };
  }

  // leave the game for the ban screen (profile select shows it)
  function kick(){
    try { if (TCS.duelView && TCS.duelView.close) TCS.duelView.close(); } catch(e){}
    try { TCS.menu.open('profiles'); } catch(e){ console.error(e); }
  }
  // a ban that arrives from the cloud (admin) or a cached one: never let a banned account keep playing
  function enforce(){
    if (open) return;
    const r = load();
    if (!banned(r)){ if (TCS.menu && TCS.menu.screen === 'profiles' && document.querySelector('#menu-root .ac-ban')) TCS.menu.open('profiles'); return; }
    if (TCS.state && TCS.state.loaded) kick();
    else if (TCS.menu && TCS.menu.screen === 'profiles' && !document.querySelector('#menu-root .ac-ban')) TCS.menu.open('profiles');
  }
  setInterval(enforce, 5000);

  function left(r){
    const ms = Math.max(0, r.until - Date.now()), d = Math.floor(ms / 864e5), h = Math.floor(ms / 3600000) % 24, m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
    return (d ? d + 'd ' + String(h).padStart(2, '0') : h) + 'h ' + String(m).padStart(2, '0') + 'm ' + String(s).padStart(2, '0') + 's';
  }
  let banTimer = null;
  function renderBan(panel, onLogout, onEnd){
    const r = load(), shown = JSON.stringify(r);
    clearInterval(banTimer);
    panel.innerHTML = `<div class="ac-ban">
      <h2 class="outlined">${r.perm ? 'Banned forever' : 'Temporarily banned'}</h2>
      ${r.perm ? '' : '<div class="ac-small">You can play again in</div><div class="ac-time outlined outlined-sm"></div>'}
      <div class="ac-note"><b>Why:</b> ${esc(r.reason || REASON)}</div>
      <div class="ac-small">${r.perm ? 'This account can no longer play.' : r.strikes >= 4 ? 'Using an autoclicker again after this ban means a permanent ban.' : 'Your progress is safe and waiting for you when the ban ends.'}</div>
      <button class="btn menu-btn btn-grey" data-act="logout">Log Out</button></div>`;
    panel.querySelector('[data-act=logout]').onclick = () => { clearInterval(banTimer); onLogout(); };
    const t = panel.querySelector('.ac-time');
    if (t){
      const tick = () => { if (!panel.isConnected || !panel.querySelector('.ac-ban')){ clearInterval(banTimer); return; } if (!banned()){ clearInterval(banTimer); onEnd(); return; } const now = load(); if (JSON.stringify(now) !== shown){ renderBan(panel, onLogout, onEnd); return; } t.textContent = left(now); };
      tick(); banTimer = setInterval(tick, 1000);
    }
  }

  // admin: kind 'ban' (for ms) | 'perm' | 'clear', for a target key (cloud: uid, local: username).
  // A timed ban keeps the player's autoclicker strikes, except one given for autoclicking (opts.autoclick) counts as
  // their 24 h-style ban: strikes go to 4, so the next autoclicker offence is a permanent ban.
  async function adminSet(target, kind, reason, ms, opts){
    opts = opts || {};
    const c = CL(), why = String(reason || REASON).slice(0, 300);
    let had = blank();
    if (c){
      if (!db || !c.admin) return false;
      try { const s = await F.getDoc(F.doc(db, 'bans', target)); if (s.exists()) had = clean(s.data()); } catch(e){ console.warn('ac admin read', e && e.code); return false; }
    } else had = load('l_' + String(target).toLowerCase());
    const r = kind === 'clear' ? blank()
      : kind === 'perm' ? { strikes: 5, until: 0, perm: true, reason: why }
      : { strikes: opts.autoclick ? 4 : Math.min(3, had.strikes), until: Math.round(Date.now() + Math.max(60000, +ms || BAN_MS)), perm: false, reason: why };
    if (c){
      try {
        if (kind === 'clear') await F.deleteDoc(F.doc(db, 'bans', target));
        else await F.setDoc(F.doc(db, 'bans', target), Object.assign({}, r, { by: c.uid, at: F.serverTimestamp() }));
        return true;
      } catch(e){ console.warn('ac admin', e && e.code); return false; }
    }
    keep('l_' + String(target).toLowerCase(), r); enforce(); return true;
  }

  // admin: look a player up by username -> { key (uid in cloud mode, username locally), username, self } or null
  async function findUser(name){
    const lu = String(name || '').trim().toLowerCase(); if (!lu) return null;
    const c = CL();
    if (c){
      if (!db) return null;
      const s = await F.getDoc(F.doc(db, 'usernames', lu));
      if (!s.exists()) return null;
      const d = s.data();
      return { key: d.uid, username: d.username || lu, self: d.uid === c.uid };
    }
    const a = TCS.accounts && TCS.accounts.find(lu);
    return a ? { key: a.username, username: a.username, self: String(TCS.accounts.current || '').toLowerCase() === lu } : null;
  }

  TCS.ac = { banned: () => banned(), record: () => load(), renderBan, adminSet, findUser, addStrike, REASON };
})();
