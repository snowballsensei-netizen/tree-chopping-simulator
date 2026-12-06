/* menu.js — title screen (orbit scene + logo + left white-card panel), login / create account, 3-slot profile select.
   API: init(), open(screen?), startGame(username, slot), logout(), switchProfile(), screen
   Dev shortcut: ?guest skips the menu and plays as 'guest' slot 0. */
(function(){
  const TCS = window.TCS;
  const bus = TCS.bus;
  let root, panel, logo, screen = null;

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const click = () => { try { TCS.audio.play('click'); } catch(e){} };

  const LOGO_SVG = `
<svg class="tcs-logo-svg" viewBox="0 0 640 270" xmlns="http://www.w3.org/2000/svg" aria-label="Tree Chopping Simulator">
  <defs>
    <linearGradient id="lgWood" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffd27a"/><stop offset=".55" stop-color="#f0a83c"/><stop offset="1" stop-color="#c9741f"/>
    </linearGradient>
    <linearGradient id="lgLog" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#a8683a"/><stop offset="1" stop-color="#6e3f1f"/>
    </linearGradient>
    <linearGradient id="lgBlade" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f4f8fb"/><stop offset="1" stop-color="#9fb1bf"/>
    </linearGradient>
  </defs>
  <!-- axe behind the title -->
  <g transform="translate(560 40) rotate(28)">
    <rect x="-9" y="0" width="18" height="190" rx="8" fill="#b97a43" stroke="#1b1b1b" stroke-width="6"/>
    <path d="M-8 6 L-62 -18 Q-80 30 -62 78 L-8 54 Z" fill="url(#lgBlade)" stroke="#1b1b1b" stroke-width="6" stroke-linejoin="round"/>
    <rect x="-14" y="-4" width="28" height="64" rx="6" fill="#59636b" stroke="#1b1b1b" stroke-width="6"/>
  </g>
  <!-- log banner -->
  <g>
    <rect x="70" y="150" width="480" height="96" rx="22" fill="url(#lgLog)" stroke="#1b1b1b" stroke-width="7"/>
    <path d="M110 176 H300 M330 220 H500 M160 228 H260" stroke="#4e2a12" stroke-width="5" stroke-linecap="round" opacity=".55"/>
    <ellipse cx="550" cy="198" rx="34" ry="48" fill="#f2c98a" stroke="#1b1b1b" stroke-width="7"/>
    <ellipse cx="550" cy="198" rx="20" ry="30" fill="none" stroke="#c99256" stroke-width="5"/>
    <ellipse cx="550" cy="198" rx="8" ry="12" fill="#c99256"/>
  </g>
  <text x="300" y="118" text-anchor="middle" font-family="'Patrick Hand SC', 'Comic Sans MS', sans-serif" font-size="100"
    fill="url(#lgWood)" stroke="#1b1b1b" stroke-width="12" paint-order="stroke fill" stroke-linejoin="round" letter-spacing="2">TREE CHOPPING</text>
  <text x="300" y="226" text-anchor="middle" font-family="'Patrick Hand SC', 'Comic Sans MS', sans-serif" font-size="78"
    fill="#ffffff" stroke="#1b1b1b" stroke-width="10" paint-order="stroke fill" stroke-linejoin="round" letter-spacing="6">SIMULATOR</text>
</svg>`;

  function build(){
    root = document.createElement('div');
    root.id = 'menu-root';
    root.className = 'passthrough';
    root.innerHTML = `<div class="menu-vignette"></div><div class="menu-online card-panel" aria-live="off"><i class="online-dot"></i><b class="online-n">0</b> <span><span class="online-pl">players </span>online</span></div><div class="season-cd card-panel"><div class="sc-title outlined">SEASON 2</div><div class="sc-time"></div><div class="sc-sub"></div></div><div class="menu-col"><div class="menu-logo">${LOGO_SVG}</div><div class="menu-panel card-panel" role="dialog"></div></div>`;
    document.getElementById('ui-layer').appendChild(root);
    if (TCS.i18n){ const lg = document.createElement('label'); lg.className = 'menu-lang card-panel'; lg.innerHTML = '<span class="ml-ic" aria-hidden="true">🌐</span>'; lg.appendChild(TCS.i18n.select()); root.appendChild(lg); }   // language (js/i18n.js)
    logo = root.querySelector('.menu-logo');
    panel = root.querySelector('.menu-panel');
    panel.addEventListener('pointerdown', e => e.stopPropagation());
    startOnline(root.querySelector('.online-n'));
    startSeason(root.querySelector('.season-cd'));
  }

  // Season 2 countdown on the title screen: 9 PM Eastern (EST, UTC-5), Wednesday December 9 2026, the same moment for every player
  const SEASON_AT = TCS.data.SEASON2_AT;
  function startSeason(el){
    const time = el.querySelector('.sc-time'), sub = el.querySelector('.sc-sub');
    const pad = n => (n < 10 ? '0' : '') + n;
    const unit = (n, l) => '<span class="sc-u"><b class="outlined">' + pad(n) + '</b><i>' + l + '</i></span>';
    let done = null;
    const tick = () => {
      const left = Math.max(0, SEASON_AT - (TCS.menu._now ? TCS.menu._now() : Date.now())), live = left <= 0;
      if (live !== done){
        done = live;
        el.classList.toggle('live', live);
        sub.innerHTML = live
          ? 'The <b>Sky Isles</b> are open! Everyone starts at <b>0%</b>.'
          : 'The <b>Sky Isles</b> open and everyone starts at <b>0%</b>. Everyone on a <b>Shadow Realm</b> leaderboard gets the <b>Sky Founder&#39;s Halo</b>, and the top 3 also get <b>Sky Champion Wings</b>.';
      }
      if (live){ time.innerHTML = '<span class="sc-now outlined">IS HERE!</span>'; return; }
      const s = Math.floor(left / 1000);
      time.innerHTML = unit(Math.floor(s / 86400), 'DAYS') + '<em>:</em>' + unit(Math.floor(s / 3600) % 24, 'HRS') + '<em>:</em>' +
        unit(Math.floor(s / 60) % 60, 'MIN') + '<em>:</em>' + unit(s % 60, 'SEC');
    };
    tick(); setInterval(tick, 1000);
    TCS.menu._seasonTick = tick;
  }

  // "players online" counter: drifts slowly within 500..2200, a new value every 10 s, counted up/down over ~2 s
  const ONLINE = { MIN: 500, MAX: 2200, EVERY: 10000, TWEEN: 2000 };
  function startOnline(el){
    let shown = 900 + Math.floor(Math.random() * 900), trend = Math.random() < 0.5 ? -1 : 1, anim = 0;
    const fmt = n => Math.round(n).toLocaleString('en-US');
    el.textContent = fmt(shown);
    TCS.menu._online = () => shown;
    setInterval(() => {
      if (root.style.display === 'none') return;           // only tick while the menu is showing
      if (Math.random() < 0.25) trend = -trend;            // gentle wandering, not jitter
      let next = shown + trend * (8 + Math.floor(Math.random() * 45));
      if (next > ONLINE.MAX){ next = ONLINE.MAX - (next - ONLINE.MAX); trend = -1; }
      if (next < ONLINE.MIN){ next = ONLINE.MIN + (ONLINE.MIN - next); trend = 1; }
      const from = shown, t0 = performance.now();
      shown = next;
      cancelAnimationFrame(anim);
      const step = now => {
        const k = Math.min(1, (now - t0) / ONLINE.TWEEN), e = k * (2 - k);
        el.textContent = fmt(from + (next - from) * e);
        if (k < 1) anim = requestAnimationFrame(step);
      };
      anim = requestAnimationFrame(step);
    }, ONLINE.EVERY);
  }

  function render(name){
    screen = name;
    panel.dataset.screen = name;
    root.classList.toggle('wide', name === 'profiles');
    ({ auth: renderAuth, login: () => renderForm(false), create: () => renderForm(true), profiles: renderProfiles })[name]();
  }

  function renderAuth(){
    panel.innerHTML = `
      <button class="btn menu-btn btn-green" data-act="login">Log In</button>
      <button class="btn menu-btn" data-act="create">Create Account</button>`;
    panel.querySelector('[data-act=login]').onclick = () => { click(); render('login'); };
    panel.querySelector('[data-act=create]').onclick = () => { click(); render('create'); };
    panel.querySelector('button').focus({ preventScroll: true });
  }

  function field(id, label, type, extra){
    return `<label class="menu-field"><span class="outlined outlined-sm">${label}</span>
      <input id="${id}" type="${type}" ${extra || ''} autocomplete="off" autocapitalize="off" spellcheck="false">
      <em class="menu-err" data-for="${id}"></em></label>`;
  }

  function renderForm(isCreate){
    const last = TCS.store.get('tcs_last_user') || '';
    panel.innerHTML = `
      <h2 class="outlined">${isCreate ? 'Create Account' : 'Log In'}</h2>
      <form class="menu-form" novalidate>
        ${field('m-user', 'Username', 'text', 'maxlength="16"')}
        ${field('m-pass', 'Password', 'password')}
        ${isCreate ? field('m-pass2', 'Repeat password', 'password') : ''}
        <em class="menu-err menu-err-form"></em>
        <div class="menu-row">
          <button type="button" class="btn menu-btn btn-grey" data-act="back">Back</button>
          <button type="submit" class="btn menu-btn btn-green">${isCreate ? 'Create' : 'Log In'}</button>
        </div>
      </form>`;
    const form = panel.querySelector('form');
    const u = form.querySelector('#m-user');
    if (!isCreate && last) u.value = last;
    (u.value ? form.querySelector('#m-pass') : u).focus({ preventScroll: true });
    const setErr = (id, msg) => {
      const el = id ? form.querySelector(`.menu-err[data-for="${id}"]`) : form.querySelector('.menu-err-form');
      el.textContent = msg || '';
      if (id) form.querySelector('#' + id).classList.toggle('bad', !!msg);
    };
    const clearErrs = () => { form.querySelectorAll('.menu-err').forEach(e => e.textContent = ''); form.querySelectorAll('input').forEach(i => i.classList.remove('bad')); };
    form.querySelectorAll('input').forEach(i => i.addEventListener('input', () => { setErr(i.id, ''); setErr(null, ''); }));
    if (isCreate) u.addEventListener('blur', () => { const e = u.value && TCS.accounts.validateUsername(u.value.trim()); if (e) setErr('m-user', e); });
    form.querySelector('[data-act=back]').onclick = () => { click(); render('auth'); };
    let busy = false;
    form.onsubmit = async ev => {
      ev.preventDefault();
      if (busy) return; busy = true; click(); clearErrs();
      const user = u.value.trim(), pass = form.querySelector('#m-pass').value;
      try {
        if (isCreate){
          const r = await TCS.accounts.create(user, pass, form.querySelector('#m-pass2').value);
          if (!r.ok){ setErr({ user: 'm-user', pass: 'm-pass', pass2: 'm-pass2' }[r.field] || null, r.error); try { TCS.audio.play('denied'); } catch(e){} return; }
        } else {
          if (!user || !pass){ setErr(null, 'Wrong username or password'); try { TCS.audio.play('denied'); } catch(e){} return; }
          const r = await TCS.accounts.login(user, pass);
          if (!r.ok){ setErr(null, r.error); form.querySelector('#m-pass').value = ''; try { TCS.audio.play('denied'); } catch(e){} return; }
        }
        TCS.store.set('tcs_last_user', TCS.accounts.current);
        render('profiles');
      } finally { busy = false; }
    };
  }

  function renderProfiles(){
    const user = TCS.accounts.current;
    const U = TCS.util;
    const CL = TCS.cloud && TCS.cloud.active ? TCS.cloud : null;
    // a banned account (bans.js) sees the ban screen instead of its profiles
    if (TCS.ac && TCS.ac.banned()){ TCS.ac.renderBan(panel, () => { click(); A_logout(); }, () => { if (screen === 'profiles') renderProfiles(); }); return; }
    // cloud mode: tiny cloud / offline icon next to the name (nothing in local mode)
    const ico = CL ? `<span class="cloud-ico${CL.online ? '' : ' off'}" title="${CL.online ? 'Cloud save' : 'Offline'}"><svg viewBox="0 0 24 16" width="22" height="15" aria-hidden="true"><path d="M6 15h12a4.5 4.5 0 0 0 .6-9 6 6 0 0 0-11.5 1.6A3.7 3.7 0 0 0 6 15z" fill="#fff" stroke="#1b1b1b" stroke-width="2" stroke-linejoin="round"/><path class="slash" d="M4 1l16 14" stroke="#1b1b1b" stroke-width="2.4" stroke-linecap="round"/></svg></span>` : '';
    let html = `<div class="menu-head"><h2 class="outlined">${esc(user)}${ico}</h2>
      <button class="btn menu-btn btn-grey btn-small" data-act="logout">Log Out</button></div><div class="slots">`;
    for (let s = 0; s < 3; s++){
      const info = TCS.state.slotInfo(user, s);
      if (!info){
        html += `<button class="slot slot-empty" data-slot="${s}" data-act="new"><span class="outlined">New Game</span></button>`;
      } else {
        html += `<div class="slot" data-slot="${s}">
          <input class="slot-name" maxlength="20" value="${esc(info.profileName || ('Profile ' + (s + 1)))}" aria-label="Profile name">
          <div class="slot-stats">
            <span><b>Wood</b>${esc(U.fmt(info.lifetimeWood))}</span>
            <span><b>Rebirths</b>${info.rebirths}</span>
            <span><b>Tree</b>${esc(info.species)}</span>
            <span><b>Time</b>${esc(U.fmtTime(info.playTime))}</span>
          </div>
          <div class="slot-actions">
            <button class="btn btn-green btn-small" data-act="play">Play</button>
            <button class="btn btn-red btn-small" data-act="delete">Delete</button>
          </div>
        </div>`;
      }
    }
    panel.innerHTML = html + '</div>';
    if (CL && !renderProfiles.syncing){
      renderProfiles.syncing = true;
      CL.syncSlots().then(changed => {
        renderProfiles.syncing = false;
        if (changed && screen === 'profiles' && TCS.accounts.current === user && !panel.contains(document.activeElement)) renderProfiles.again();
      });
    }
    panel.querySelector('[data-act=logout]').onclick = () => { click(); A_logout(); };
    panel.querySelectorAll('[data-slot]').forEach(el => {
      const slot = +el.dataset.slot;
      if (el.dataset.act === 'new'){
        el.onclick = () => { click(); TCS.state.newGame(user, slot, 'Profile ' + (slot + 1)); enterGame(user, slot); };
        return;
      }
      const name = el.querySelector('.slot-name');
      const commit = () => { const v = name.value.trim().slice(0, 20); if (v) TCS.state.renameSlot(user, slot, v); else name.value = TCS.state.slotInfo(user, slot).profileName; };
      name.addEventListener('change', commit);
      name.addEventListener('keydown', e => { if (e.key === 'Enter') name.blur(); });
      el.querySelector('[data-act=play]').onclick = () => { click(); commit(); TCS.menu.startGame(user, slot); };
      el.querySelector('[data-act=delete]').onclick = () => { click(); askDelete(user, slot); };
    });
  }

  /* ---------- delete a profile: a popup that shows what is lost, needs DELETE typed and unlocks after a few seconds,
     so a double click on Delete can never wipe a save ---------- */
  const DEL_WAIT = 4;
  function askDelete(user, slot){
    const info = TCS.state.slotInfo(user, slot); if (!info) return;
    const U = TCS.util, name = info.profileName || ('Profile ' + (slot + 1));
    const shadow = TCS.state.slotInfo(user, slot + 3), sky = TCS.state.slotInfo(user, slot + 6);
    const box = document.createElement('div'); box.className = 'del-modal';
    box.innerHTML = `<div class="del-box card-panel" role="alertdialog" aria-modal="true">
      <h2 class="outlined del-title">Delete profile?</h2>
      <div class="del-name">${esc(name)}</div>
      <div class="slot-stats del-stats">
        <span><b>Wood</b>${esc(U.fmt(info.lifetimeWood))}</span><span><b>Rebirths</b>${info.rebirths}</span>
        <span><b>Tree</b>${esc(info.species)}</span><span><b>Time</b>${esc(U.fmtTime(info.playTime))}</span>
      </div>
      <div class="del-warn"><b>All of this progress will be gone forever.</b><br>Your upgrades, pets, outfits and achievements on this profile are lost${shadow && sky ? ', and so are its Shadow Realm and Sky Isles saves' : shadow ? ', and so is its Shadow Realm save' : sky ? ', and so is its Sky Isles save' : ''}.<br>This can't be undone, not even by an admin.</div>
      <label class="del-label">Type DELETE to confirm:</label>
      <input class="del-input" maxlength="10" autocomplete="off" spellcheck="false" placeholder="DELETE">
      <div class="menu-row del-row">
        <button class="btn menu-btn btn-grey del-cancel">Keep it</button>
        <button class="btn menu-btn btn-red del-go" disabled></button>
      </div></div>`;
    root.appendChild(box);
    const input = box.querySelector('.del-input'), go = box.querySelector('.del-go'), cancel = box.querySelector('.del-cancel');
    let left = DEL_WAIT;
    const typed = () => input.value.trim().toUpperCase() === 'DELETE';
    const paint = () => { go.disabled = left > 0 || !typed(); go.textContent = left > 0 ? 'Wait ' + left : 'Delete forever'; };
    const timer = setInterval(() => { left--; paint(); if (left <= 0) clearInterval(timer); }, 1000);
    const close = () => { clearInterval(timer); document.removeEventListener('keydown', onKey, true); box.remove(); };
    const onKey = e => { if (e.key === 'Escape'){ e.preventDefault(); e.stopImmediatePropagation(); click(); close(); } };
    document.addEventListener('keydown', onKey, true);
    input.addEventListener('input', () => { input.classList.toggle('bad', input.value.length >= 6 && !typed()); paint(); });
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !go.disabled) go.click(); });
    cancel.onclick = () => { click(); close(); };
    go.onclick = () => { if (go.disabled) return; click(); close(); TCS.state.deleteSlot(user, slot); renderProfiles(); };
    paint();
    cancel.focus({ preventScroll: true });
  }

  renderProfiles.again = () => { renderProfiles.syncing = true; try { renderProfiles(); } finally { renderProfiles.syncing = false; } };
  bus.on('cloudStatus', e => { const i = panel && panel.querySelector('.cloud-ico'); if (i){ i.classList.toggle('off', !e.online); i.title = e.online ? 'Cloud save' : 'Offline'; } });

  // a restored session that arrived after the menu already opened (slow network): go to profile select
  bus.on('cloudUser', () => { if (screen === 'auth' && root && root.style.display !== 'none') render('profiles'); });

  function A_logout(){
    TCS.accounts.logout(); // unloads + emits 'logout'
    show(); render('auth');
  }

  function show(){
    TCS.paused = true;
    root.style.display = '';
    try { TCS.scene.setMode('orbit'); } catch(e){ console.error(e); }
    try { TCS.ui.show(false); } catch(e){ console.error(e); }
  }

  function enterGame(username, slot){
    root.style.display = 'none';
    screen = null;
    TCS.paused = false;
    TCS.scene.setMode('play');
    TCS.ui.show(true);
    try { TCS.audio.startMusic(); } catch(e){}
    bus.emit('gameStart', { username, slot });
  }

  TCS.menu = {
    get screen(){ return screen; },
    init(){
      build();
      if (/[?&]guest\b/.test(location.search)){ TCS.menu.startGame('guest', 0); return; }
      if (TCS.cloud && TCS.cloud.active){ show(); TCS.cloud.ready.then(() => { if (screen === null && !TCS.state.loaded) TCS.menu.open(); }); return; }
      TCS.menu.open();
    },
    // open(screen?): show the title menu. Defaults to profile select when logged in, else Log In / Create.
    open(name){
      if (!root) build();
      if (TCS.state.loaded) TCS.state.unload();
      show();
      render(name || (TCS.accounts.current ? 'profiles' : 'auth'));
      bus.emit('menuOpen');
    },
    startGame(username, slot){
      const CL = TCS.cloud;
      if (CL && CL.active && CL.uid && username === CL.username && !TCS.menu._pulled){
        // pull the newest cloud copy of this slot first (falls back to the local cache when offline)
        return CL.pullSlot(slot).finally(() => { TCS.menu._pulled = true; try { TCS.menu.startGame(username, slot); } finally { TCS.menu._pulled = false; } });
      }
      if (TCS.ac && TCS.ac.banned()){ TCS.menu.open('profiles'); return; }   // banned: the ban screen, never the game
      // Play on a profile resumes the dimension it was last played in (its Shadow Realm save = slot + 3, Sky Isles = slot + 6)
      if (slot < 3){
        const last = +TCS.store.get('tcs_dim_' + String(username).toLowerCase() + '_' + slot) || 1;
        if (last > 1 && TCS.state.dimOpen(last) && TCS.state.slotInfo(username, slot + 3 * (last - 1))) slot += 3 * (last - 1);
      }
      TCS.accounts.current = username;
      TCS.state.load(username, slot);
      enterGame(username, slot);
    },
    // for the settings / pause panel
    switchProfile(){ if (TCS.state.loaded) TCS.state.save(); TCS.menu.open(TCS.accounts.current ? 'profiles' : 'auth'); },
    logout(){ if (TCS.state.loaded) TCS.state.save(); if (!root) build(); A_logout(); bus.emit('menuOpen'); }
  };
})();
