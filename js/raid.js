/* raid.js — Boss Raids: 2-4 friends against the Elder Rootwarden (fight rules + tuning: js/raidcore.js).
   Entry: the raid button in #outfit-btns (R) -> lobby card: invite online friends (+), START when someone joined (host), × leaves.
   Real friends: Firestore raids/{id} (see firestore.rules) = {host, hostName, status: lobby|live|done|cancelled, createdAt, startAt, seed,
     invited: [uid], members: [uid], names: {uid: name}, looks: {uid: 'stage|hat|face|boots|back'}, bots: [{k, n, s}], botKeys: [k],
     dmg: {key: n}, runes: {key: bits}, seen: {key: time}, result, endAt}. key = uid or the bot key (b0..b2, simulated + written by the host).
     Invites show as cards next to the duel cards. Each member writes only its own dmg / runes / seen (the host also its bots').
   Bot-only parties never touch Firestore. Test flag ?raidbots (localhost, ?local or ?emu): three always-online test bots in the lobby.
   Fight: one full-screen 3D scene drawn by the main renderer (TCS.scene.setRenderOverride): the boss tree with a face and branch arms,
   the party's lumberjacks around it. HTML overlay: boss HP, timer, party damage, click targets (knot, my rune), big text, crit numbers.
   Reward (every member of a winning party, every win; saved in d.raid = {wins, clears, day, dayWins, paid: [ids]}): 3 h of logs
   (+50% for the top damage) + 150 acorns; Rootwarden Antlers ANTLER_CHANCE and Elder Leafwings WINGS_CHANCE per win until owned.
   Only a win is written to the raid doc, and a win seen late (another member killed the boss) still pays: a loss pays nothing.
   API (TCS.raid): open(), close(), toggle(), invite(uid), start(), leave(), live, party, _test {botSkill, fast} */
(function(){
  const TCS = window.TCS, THREE = window.THREE, bus = TCS.bus, D = TCS.data, U = TCS.util, M = TCS.model, RC = TCS.raidCore;
  if (!RC || !THREE) return;
  const CFG = RC.CFG, SC = () => TCS.scene;
  const RD = TCS.raid = { live: null, party: null, _test: { botSkill: null, fast: false } };
  const S = () => TCS.state;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const sfx = (n, o) => { try { TCS.audio.play(n, o); } catch(e){} };
  const COLORS = ['#ffd23f', '#5ec2ff', '#ff7a9c', '#8be05a'];
  const ANTLER_CHANCE = 0.25, WINGS_CHANCE = 0.10, GRACE = 4, NET_MS = 2000, LOBBY_MS = 5 * 60000, BOSS = 'ELDER ROOTWARDEN';
  const TEST = typeof location !== 'undefined' && /[?&]raidbots\b/.test(location.search) &&
    (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || /[?&](local|emu)\b/.test(location.search));
  const TEST_BOTS = 3;

  /* ---------- party (lobby) ---------- */
  const C = () => TCS.cloud;
  const FR = () => TCS.friends;
  const fbOk = () => { const c = C(); return !!(c && c.active && c.uid && TCS.fb); };
  let db = null;
  function getDb(){ if (db) return db; try { db = TCS.fb.F.getFirestore(TCS.fb.app); } catch(e){ db = null; } return db; }
  const F = () => TCS.fb.F;
  const myName = () => (C() && C().username) || (S().data && S().data.profileName) || 'You';
  const myKey = () => (C() && C().uid) || 'me';
  const lookStr = () => { const L = TCS.duelView && TCS.duelView.look ? TCS.duelView.look() : { stage: 0, cos: '' }; return L.stage + '|' + L.cos; };   // cos already has the back slot
  const parseLook = s => { const p = String(s || '0').split('|'); return { stage: (+p[0] | 0) % 8, cos: p.slice(1, 5).join('|') }; };
  function botSkill(name){
    if (RD._test.botSkill != null) return RD._test.botSkill;
    try { const st = FR() && FR()._botStyle ? FR()._botStyle(name) : null; if (st) return Math.max(0, Math.min(1, (st.skill + 1) / 2 * 0.8 + 0.15)); } catch(e){}
    return 0.6;
  }
  function testBots(){
    const LB = TCS.leaderboard, pool = LB && LB.bots ? LB.bots.filter(b => LB.isBot(b.name)) : [];
    const out = [];
    for (let i = 0; i < TEST_BOTS && pool.length; i++){ const b = pool[(i * 97 + 13) % pool.length]; out.push({ uid: 'test:' + b.name.toLowerCase(), username: b.name, bot: true, online: true, test: true }); }
    return out;
  }
  // friends I can invite: online real friends + online bot friends (+ test bots)
  function candidates(){
    const fr = FR(), list = fr && fr.active ? Object.values(fr.friends).filter(f => f.online) : [];
    return (TEST ? testBots() : []).concat(list);
  }
  function newParty(){
    return { id: null, host: myKey(), hostName: myName(), isHost: true, status: 'lobby', createdAt: Date.now(),
      members: [{ key: myKey(), uid: myKey(), name: myName(), me: true, look: lookStr(), joined: true }], invited: {}, doc: null, unsub: null };
  }
  function partySize(P){ return P.members.filter(m => m.joined).length; }
  RD.invite = function(uid){
    const P = RD.party; if (!P || !P.isHost || P.status !== 'lobby') return { ok: false, error: 'Not the host' };
    if (P.members.length >= 4) return { ok: false, error: 'Party full' };
    if (P.members.some(m => m.uid === uid)) return { ok: false, error: 'Already invited' };
    const f = candidates().find(x => x.uid === uid); if (!f) return { ok: false, error: 'Offline' };
    if (f.bot){
      const k = 'b' + [0, 1, 2].find(i => !P.members.some(m => m.key === 'b' + i));
      const m = { key: k, uid, name: f.username, bot: RC.botModel(hashStr(f.username), botSkill(f.username)), look: botLook(f.username), joined: false };
      P.members.push(m);
      const yes = f.test || (TEST && Math.random() < 0.85),   // live game: raids are real friends only (bot friends are always busy)
        wait = f.test ? 400 : 1500 + Math.random() * 2500;
      setTimeout(() => { if (RD.party !== P || P.status !== 'lobby') return;
        if (yes){ m.joined = true; sfx('toast'); syncBots(P); } else { P.members = P.members.filter(x => x !== m); toast('<b>' + esc(f.username) + '</b> is busy'); }
        render(); }, wait);
      render(); return { ok: true };
    }
    if (!fbOk() || !getDb()) return { ok: false, error: 'Offline' };
    P.members.push({ key: uid, uid, name: f.username, look: '0', joined: false, real: true });
    render();
    ensureDoc(P).then(() => P.id && F().updateDoc(F().doc(db, 'raids', P.id), { invited: F().arrayUnion(uid) })).catch(e => { console.warn('raid invite', e && e.code); toast('Invite failed'); });
    return { ok: true };
  };
  function botLook(name){
    try { const st = FR() && FR()._botStyle ? FR()._botStyle(name) : null; if (st) return st.stage + '|' + (st.cos || ''); } catch(e){}
    return String(hashStr(name) % 8);
  }
  function hashStr(s){ let h = 2166136261; for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  // the host's doc: created on the first real invite
  function ensureDoc(P){
    if (P.id || !fbOk() || !getDb()) return Promise.resolve();
    if (P.creating) return P.creating;
    const ref = F().doc(F().collection(db, 'raids'));
    const bots = P.members.filter(m => m.bot && m.joined);
    P.creating = F().setDoc(ref, { host: myKey(), hostName: myName(), status: 'lobby', createdAt: F().serverTimestamp(), invited: [],
      members: [myKey()], names: { [myKey()]: myName() }, looks: { [myKey()]: lookStr() },
      bots: bots.map(m => ({ k: m.key, n: m.name, s: m.look })), botKeys: bots.map(m => m.key), dmg: {}, runes: {}, seen: {} })
      .then(() => { P.id = ref.id; listen(P); });
    return P.creating;
  }
  function syncBots(P){
    if (!P.id) return;
    const bots = P.members.filter(m => m.bot && m.joined);
    F().updateDoc(F().doc(db, 'raids', P.id), { bots: bots.map(m => ({ k: m.key, n: m.name, s: m.look })), botKeys: bots.map(m => m.key) }).catch(e => console.warn('raid bots', e && e.code));
  }
  function listen(P){
    if (P.unsub || !P.id) return;
    P.unsub = F().onSnapshot(F().doc(db, 'raids', P.id), s => { if (RD.party === P && s.exists()) onDoc(P, s.data({ serverTimestamps: 'estimate' })); }, e => console.warn('raid doc', e && e.code));
  }
  // doc -> party: members (joined real friends), bots (non-hosts), status changes, live damage
  function onDoc(P, d){
    P.doc = d;
    if (!P.isHost){
      const keep = P.members.filter(m => m.me);
      d.members.forEach(uid => { if (uid !== myKey()) keep.push({ key: uid, uid, name: (d.names || {})[uid] || '?', look: (d.looks || {})[uid] || '0', joined: true, real: true }); });
      (d.bots || []).forEach(b => keep.push({ key: b.k, uid: 'bot:' + b.k, name: b.n, look: b.s || '0', joined: true, remoteBot: true }));
      const host = keep.find(m => m.uid === d.host); keep.sort((a, b) => (b === host) - (a === host));
      P.members = keep;
    } else {
      P.members.forEach(m => { if (m.real){ m.joined = d.members.indexOf(m.uid) >= 0; if (m.joined){ m.name = (d.names || {})[m.uid] || m.name; m.look = (d.looks || {})[m.uid] || m.look; } } });
      P.members = P.members.filter(m => !m.real || m.joined || (d.invited || []).indexOf(m.uid) >= 0);
    }
    if (d.status === 'cancelled' && !P.isHost){ toast('Raid cancelled'); dropParty(); return; }
    if (d.status === 'live' && P.status === 'lobby'){
      P.status = 'live';
      const st = d.startAt && d.startAt.toMillis ? d.startAt.toMillis() : Date.now();
      const age = Math.max(0, Math.min(CFG.INTRO * 1000, Date.now() - st));
      begin(P, d.seed >>> 0, age);
    }
    if (RD.live && RD.live.P === P) netIn(RD.live, d);
    render();
  }
  RD.start = function(){
    const P = RD.party; if (!P || !P.isHost || P.status !== 'lobby') return { ok: false };
    if (partySize(P) < 2) return { ok: false, error: 'Invite a friend' };
    if (TCS.duel || (TCS.mm && TCS.mm.state !== 'idle')) return { ok: false, error: 'Busy' };
    P.members = P.members.filter(m => m.joined);
    const seed = (Math.random() * 4294967296) >>> 0;
    P.status = 'live';
    if (P.id){
      F().updateDoc(F().doc(db, 'raids', P.id), { status: 'live', startAt: F().serverTimestamp(), seed })
        .then(() => begin(P, seed, 0), e => { console.warn('raid start', e && e.code); P.status = 'lobby'; toast('Could not start'); render(); });
    } else begin(P, seed, 0);
    return { ok: true };
  };
  RD.leave = function(){
    const P = RD.party; if (!P) return;
    if (P.id && P.status === 'lobby'){
      const ref = F().doc(db, 'raids', P.id);
      if (P.isHost) F().updateDoc(ref, { status: 'cancelled' }).catch(() => {});
      else F().updateDoc(ref, { members: F().arrayRemove(myKey()) }).catch(() => {});
    }
    dropParty();
  };
  function dropParty(){
    const P = RD.party; if (!P) return;
    if (P.unsub){ try { P.unsub(); } catch(e){} P.unsub = null; }
    RD.party = null; render();
  }

  /* ---------- invites (real friends) ---------- */
  const invites = {};
  let unInv = null;
  function watchInvites(){
    stopInvites();
    if (!fbOk() || !getDb()) return;
    const me = myKey();
    unInv = F().onSnapshot(F().query(F().collection(db, 'raids'), F().where('invited', 'array-contains', me)), qs => {
      Object.keys(invites).forEach(k => delete invites[k]);
      qs.forEach(s => { const d = s.data({ serverTimestamps: 'estimate' }); const at = d.createdAt && d.createdAt.toMillis ? d.createdAt.toMillis() : 0;
        if (d.status === 'lobby' && Date.now() - at < LOBBY_MS && d.members.indexOf(me) < 0) invites[s.id] = Object.assign({ id: s.id }, d); });
      renderCards();
    }, e => console.warn('raid invites', e && e.code));
  }
  function stopInvites(){ if (unInv){ try { unInv(); } catch(e){} unInv = null; } Object.keys(invites).forEach(k => delete invites[k]); renderCards(); }
  function acceptInvite(id){
    const d = invites[id]; if (!d) return;
    if (RD.party || RD.live || TCS.duel) return toast('Already busy');
    const me = myKey(), ref = F().doc(db, 'raids', id);
    F().updateDoc(ref, { members: F().arrayUnion(me), ['names.' + me]: myName(), ['looks.' + me]: lookStr() }).then(() => {
      const P = { id, host: d.host, hostName: d.hostName, isHost: false, status: 'lobby', createdAt: Date.now(), members: [{ key: me, uid: me, name: myName(), me: true, look: lookStr(), joined: true }], invited: {}, doc: null, unsub: null };
      RD.party = P; listen(P); delete invites[id]; renderCards(); RD.open();
      F().updateDoc(ref, { invited: F().arrayRemove(me) }).catch(() => {});   // joined: my invite list stops getting this raid's updates (each one is a database read)
    }, e => { console.warn('raid join', e && e.code); toast('Raid is full or gone'); delete invites[id]; renderCards(); });
  }
  function declineInvite(id){
    const me = myKey(); delete invites[id]; renderCards();
    F().updateDoc(F().doc(db, 'raids', id), { invited: F().arrayRemove(me) }).catch(() => {});
  }

  /* ---------- lobby UI ---------- */
  const BOSS_IC = '<svg viewBox="0 0 40 40"><g stroke="#1b1b1b" stroke-width="2.6" stroke-linejoin="round"><path d="M9 37V17c0-7 5-12 11-12s11 5 11 12v20z" fill="#6b4a2b"/>' +
    '<path d="M4 15l7 4M36 15l-7 4" stroke-linecap="round"/><path d="M13 17l5 2M27 17l-5 2" stroke-width="2.4" stroke-linecap="round"/>' +
    '<circle cx="15.5" cy="22" r="2.6" fill="#ffb84a"/><circle cx="24.5" cy="22" r="2.6" fill="#ffb84a"/><path d="M14 29l3-2 3 2 3-2 3 2v3H14z" fill="#2a1a10"/></g></svg>';
  let ui = null;
  function layer(){ return document.getElementById('ui-layer'); }
  function toast(html){ try { TCS.ui.toast(html, BOSS_IC); } catch(e){} }
  function available(){ return !!(S().loaded && ((FR() && FR().active) || TEST)); }
  function buildUi(){
    if (ui || !layer()) return ui;
    const box = document.getElementById('outfit-btns') || layer();
    const btn = document.createElement('button');
    btn.className = 'outfit-btn raid-btn'; btn.title = 'Raid (R)'; btn.innerHTML = BOSS_IC + '<i class="fr-dot"></i>';
    btn.addEventListener('click', e => { e.stopPropagation(); RD.toggle(); });
    btn.addEventListener('pointerdown', e => e.stopPropagation());
    box.appendChild(btn);
    const panel = document.createElement('div'); panel.id = 'raid-panel'; panel.className = 'card-panel'; panel.hidden = true;
    panel.addEventListener('pointerdown', e => e.stopPropagation());
    panel.addEventListener('click', onPanelClick);
    layer().appendChild(panel);
    const cards = document.createElement('div'); cards.id = 'raid-cards'; cards.addEventListener('pointerdown', e => e.stopPropagation());
    layer().appendChild(cards);
    ui = { btn, panel, cards };
    return ui;
  }
  function render(){
    if (!buildUi()) return;
    const vis = available();
    ui.btn.style.display = vis ? '' : 'none';
    ui.btn.classList.toggle('dot', vis && Object.keys(invites).length > 0);
    if (!vis || RD.live){ ui.panel.hidden = true; return; }
    if (ui.panel.hidden) return;
    const P = RD.party;
    const slots = [0, 1, 2, 3].map(i => {
      const m = P ? P.members[i] : i === 0 ? { name: myName(), joined: true, me: true } : null;
      if (!m) return '<div class="rp-slot empty"></div>';
      return '<div class="rp-slot' + (m.joined ? ' in' : ' wait') + '" style="--c:' + COLORS[i] + '"><i></i><span class="outlined outlined-sm">' + esc(m.name) + '</span>' +
        (P && P.isHost && !m.me && P.status === 'lobby' ? '<button class="rp-kick" data-act="kick" data-uid="' + esc(m.uid) + '">×</button>' : '') + '</div>';
    }).join('');
    const inParty = uid => P && P.members.some(m => m.uid === uid);
    const cand = (!P || P.isHost) ? candidates().filter(f => !inParty(f.uid)).slice(0, 12) : [];
    const list = cand.map(f => '<div class="rp-fr"><i class="fr-on on"></i><span class="fr-name">' + esc(f.username) + '</span><button class="fr-ic ok" data-act="inv" data-uid="' + esc(f.uid) + '">+</button></div>').join('');
    const canStart = P && P.isHost && partySize(P) >= 2 && P.status === 'lobby';
    ui.panel.innerHTML = '<div class="rp-head"><span class="rp-ic">' + BOSS_IC + '</span><b class="outlined outlined-sm">' + BOSS + '</b></div>' +
      '<div class="rp-slots">' + slots + '</div>' +
      (cand.length ? '<div class="rp-list">' + list + '</div>' : (!P || P.isHost ? '<div class="rp-none outlined outlined-sm">no friends online</div>' : '')) +
      '<div class="rp-btns">' + (P && P.isHost ? '<button class="rp-go' + (canStart ? '' : ' off') + '" data-act="go">START</button>' : P ? '<span class="rp-wait outlined outlined-sm">waiting for ' + esc(P.hostName) + '…</span>' : '') +
      (P ? '<button class="rp-leave" data-act="leave">' + (P.isHost ? 'DISBAND' : 'LEAVE') + '</button>' : '') + '</div>';
  }
  function onPanelClick(e){
    const b = e.target.closest('button'); if (!b) return;
    sfx('click');
    const act = b.dataset.act;
    if (act === 'inv'){ if (!RD.party) RD.party = newParty(); const r = RD.invite(b.dataset.uid); if (!r.ok) toast(esc(r.error)); }
    else if (act === 'kick'){ const P = RD.party; if (!P) return; const m = P.members.find(x => x.uid === b.dataset.uid); if (!m) return;
      P.members = P.members.filter(x => x !== m);
      if (m.real && P.id) F().updateDoc(F().doc(db, 'raids', P.id), { invited: F().arrayRemove(m.uid) }).catch(() => {});
      if (m.bot) syncBots(P); render(); }
    else if (act === 'go'){ const r = RD.start(); if (!r.ok && r.error) toast(esc(r.error)); }
    else if (act === 'leave') RD.leave();
  }
  function renderCards(){
    if (!buildUi()) return;
    const list = RD.live ? [] : Object.values(invites);
    const key = list.map(d => d.id).join(',');
    if (ui.cards._k !== key){
      ui.cards._k = key;
      ui.cards.innerHTML = list.map(d => '<div class="duel-card card-panel raid-card" data-id="' + esc(d.id) + '"><i class="dc-ic">' + BOSS_IC + '</i><span class="dc-txt outlined outlined-sm">' + esc(d.hostName) + '</span>' +
        '<button class="fr-ic ok" data-act="acc">✓</button><button class="fr-ic no" data-act="dec">✕</button></div>').join('');
      if (list.length) sfx('toast');
      ui.cards.onclick = e => { const b = e.target.closest('button'); if (!b) return; const id = b.closest('.raid-card').dataset.id; if (b.dataset.act === 'acc') acceptInvite(id); else declineInvite(id); };
    }
    if (ui.btn) ui.btn.classList.toggle('dot', available() && Object.keys(invites).length > 0);
  }
  RD.open = function(){
    if (!available() || RD.live || !buildUi()) return;
    try { FR() && FR().close && FR().close(); } catch(e){}
    try { FR() && FR().refreshPresence && FR().refreshPresence(); } catch(e){}
    clearInterval(RD._presT); RD._presT = setInterval(() => { if (!ui || ui.panel.hidden || RD.live){ clearInterval(RD._presT); return; } try { FR().refreshPresence(); } catch(e){} }, 60000);
    setTimeout(() => { if (ui && !ui.panel.hidden && !RD.live) render(); }, 1500);
    ui.panel.hidden = false; render();
  };
  RD.close = function(){ if (ui) ui.panel.hidden = true; };
  RD.toggle = () => (ui && !ui.panel.hidden ? RD.close() : RD.open());
  bus.on('menuOpen', () => RD.close());
  window.addEventListener('keydown', e => {
    if (e.code !== 'KeyR' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || RD.live) return;
    const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (!available() || TCS.duel || window.__fxCine || (TCS.scene && TCS.scene.mode !== 'play')) return;
    e.preventDefault(); RD.toggle();
  });

  /* ---------- the fight ---------- */
  // knot anchors on the boss's front: [angle around the trunk, height]
  const KNOTS = [[-0.7, 3.0], [0.6, 3.8], [-0.2, 4.9], [0.75, 5.9], [-0.8, 6.6], [0.25, 2.6], [0.05, 6.2]];
  const RUNES = [[-5.2, 8.6, 2.2], [5.2, 8.6, 2.2], [-3.6, 12.2, 1.2], [3.6, 12.2, 1.2]];
  const LJ_ANG = { 1: [-0.75], 2: [-0.75, 0.75], 3: [-0.75, 0.75, -1.5], 4: [-0.75, 0.75, -1.5, 1.5] };
  const ABIL_ICON = {
    heavy: '<svg viewBox="0 0 24 24"><path d="M5 20 15 10" stroke="#7a4a22" stroke-width="3.2" stroke-linecap="round"/><path d="M12 4c4-1 8 2 8 6l-4 1-5-5z" fill="#dfe6ee" stroke="#222" stroke-width="1.4"/></svg>',
    frenzy: '<svg viewBox="0 0 24 24"><path d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-5 3-6 0 2 1 3 2 3 0-3-1-6 1-9z" fill="#ff7a1a" stroke="#222" stroke-width="1.4"/><path d="M12 13c1 2 3 3 3 5a3 3 0 0 1-6 0c0-1 1-2 1-2 0 1 1 1 1 1 0-2 0-3 1-4z" fill="#ffd23f"/></svg>',
    shield: '<svg viewBox="0 0 24 24"><path d="M12 2 20 5v6c0 6-4 9-8 11-4-2-8-5-8-11V5z" fill="#8a5a32" stroke="#222" stroke-width="1.4"/><path d="M12 5v14M8 8c1 3 1 7 0 9M16 8c-1 3-1 7 0 9" stroke="#5a3a1e" stroke-width="1.3" fill="none"/></svg>'
  };
  const BS = 1.75, BR = 1.15 * BS;   // boss scale, trunk radius
  function begin(P, seed, age){
    if (RD.live) return;
    RD.close(); renderCards();
    const T = RC.timeline(seed), n = P.members.length;
    const L = RD.live = { P, T, n, seed, goAt: performance.now() + CFG.INTRO * 1000 - age, maxHp: RC.maxHp(n), mine: 0, runes: 0, stunUntil: -1,
      clicks: [], runeHits: {}, sent: { d: -1, r: -1 }, lastWrite: 0, done: false, result: null, others: {}, bots: [], last: {}, wardSeen: -1, slamSeen: -1, knotSeen: -1,
      ab: { ready: { heavy: 3, frenzy: 6, shield: 0 }, frenzyUntil: -1, shieldUntil: -1, shieldWard: -1 } };
    P.members.forEach((m, i) => { m.color = COLORS[i]; m.i = i; if (m.bot) L.bots.push({ m, B: m.bot, st: RC.botState(m.bot) }); });
    L.meIdx = P.members.findIndex(m => m.me);
    TCS.duel = true;
    try { TCS.audio.duelMusic(true); } catch(e){}
    openOverlay(L);
    try { build3d(L); } catch(e){ console.error('raid 3d', e); }
    L.lastT = performance.now();
    L.unUpd = SC().onUpdate(dt => frame(L, dt));
    L.timer = setInterval(() => tick(L), 50);
  }
  const fightT = L => (performance.now() - L.goAt) / 1000;
  function total(L){
    let s = L.mine;
    L.bots.forEach(b => { s += b.st.dmg; });
    Object.keys(L.others).forEach(k => { s += L.others[k].dmg || 0; });
    return s;
  }
  function bitsList(L){
    const out = [L.runes];
    L.bots.forEach(b => out.push(b.st.runes));
    L.P.members.forEach(m => { if (!m.me && !m.bot) out.push((L.others[m.key] || {}).runes || 0); });
    return out;
  }
  const left = L => RC.bossLeft(L.T, L.n, total(L), bitsList(L), fightT(L));
  // 20 Hz: bots (host or bot-only party), net writes, win / lose
  function tick(L){
    if (RD.live !== L || L.done) return;
    const t = fightT(L), now = performance.now(), dt = Math.max(0, Math.min(0.2, (now - (L.tickAt || now)) / 1000)); L.tickAt = now;
    if (t >= 0) L.bots.forEach(b => { const before = b.st.dmg; const c = RC.botStep(b.B, b.st, L.T, t - dt, dt); if (c > 0) swingSide(L, b.m.i, c, b.st.dmg - before > c); });
    if (L.P.id && t >= 0){ if ((L.mine !== L.sent.d || L.runes !== L.sent.r || L.bots.some(b => b.st.dmg !== b.sent || b.st.runes !== b.sentR)) ? now - L.lastWrite >= NET_MS : now - L.lastWrite >= 6000) netOut(L); }
    if (t >= 0 && left(L) <= 0) return finish(L, true);
    if (t >= CFG.FIGHT + (L.P.id ? GRACE : 0)) return finish(L, false);
  }
  function netOut(L){
    L.lastWrite = performance.now();
    const k = myKey(), upd = { ['dmg.' + k]: L.mine, ['runes.' + k]: L.runes, ['seen.' + k]: F().serverTimestamp() };
    if (L.P.isHost) L.bots.forEach(b => { upd['dmg.' + b.m.key] = b.st.dmg; upd['runes.' + b.m.key] = b.st.runes; b.sent = b.st.dmg; b.sentR = b.st.runes; });
    const d = L.mine, r = L.runes;
    F().updateDoc(F().doc(db, 'raids', L.P.id), upd).then(() => { L.sent.d = d; L.sent.r = r; }, e => console.warn('raid write', e && e.code));
  }
  function netIn(L, d){
    const dm = d.dmg || {}, rn = d.runes || {};
    L.P.members.forEach(m => {
      if (m.me || m.bot) return;
      const o = L.others[m.key] || (L.others[m.key] = { dmg: 0, runes: 0 });
      const nd = dm[m.key] | 0, add = nd - o.dmg;
      if (add > 0) swingSide(L, m.i, Math.max(1, Math.round(add / 1.8)), false);
      o.dmg = Math.max(o.dmg, nd); o.runes = rn[m.key] | 0;
    });
    if (d.status === 'done' && d.result === 'win'){ if (!L.done) finish(L, true); else if (!L.result) lateWin(L); }
  }

  /* ---------- input ---------- */
  function chop(L, x, y, viaKey){
    const t = fightT(L); if (L.done || t < 0 || t >= CFG.FIGHT) return;
    const now = performance.now();
    L.clicks = L.clicks.filter(c => now - c < 1000);
    if (L.clicks.length >= CFG.CPS || t < L.stunUntil) return;
    L.clicks.push(now);
    const A = RC.at(L.T, t);
    if (A.ward >= 0){
      if (viaKey || !hitRune(L, x, y)) return;
      const k = A.ward; if ((L.runes >> k) & 1) return;
      L.runeHits[k] = (L.runeHits[k] || 0) + 1; sfx('chip');
      runeHitFx(L, L.meIdx);
      if (L.runeHits[k] >= runeNeed(L, k)){ L.runes |= 1 << k; sfx('sprout'); runeBreakFx(L, L.meIdx); }
      return;
    }
    if (A.slam && A.slam.phase === 'hit' && t >= L.ab.shieldUntil){ L.stunUntil = t + CFG.STUN; sfx('denied'); stunFx(L, L.meIdx, CFG.STUN); big(L, 'STUNNED', 'stun', 900); return; }
    const crit = !viaKey && A.knot && hitKnot(L, x, y);
    const mult = t < L.ab.frenzyUntil ? RC.ABIL.frenzy.mult : 1, dd = (crit ? CFG.CRIT : 1) * mult;
    L.mine += dd;
    sfx('chop');
    if (crit){ sfx('chip'); critFx(L, x, y, dd); }
    swingSide(L, L.meIdx, 1, crit);
  }
  const runeNeed = (L, k) => L.ab.shieldWard === k ? RC.ABIL.shield.runeHits : CFG.RUNE_HITS;
  /* abilities: 1 Heavy Chop, 2 Frenzy, 3 Bark Shield (cooldowns + numbers: RC.ABIL) */
  function ability(L, k){
    const t = fightT(L), a = RC.ABIL[k], ab = L.ab; if (L.done || L.outro || t < 0 || t >= CFG.FIGHT) return;
    if (t < ab.ready[k] || t < L.stunUntil){ sfx('denied'); return; }
    const A = RC.at(L.T, t);
    if (k === 'heavy'){
      if (A.ward >= 0){ sfx('denied'); big(L, 'SHIELDED', 'ward', 600); return; }
      if (A.slam && A.slam.phase === 'hit' && t >= ab.shieldUntil){ ab.ready.heavy = t + a.cd; L.stunUntil = t + CFG.STUN; sfx('denied'); stunFx(L, L.meIdx, CFG.STUN); big(L, 'STUNNED', 'stun', 900); return; }
      const onKnot = !!A.knot, mult = t < ab.frenzyUntil ? RC.ABIL.frenzy.mult : 1, dd = a.dmg * (onKnot ? 2 : 1) * mult;
      L.mine += dd; sfx('timber'); if (L.g) L.g.shake = 0.35;
      const c = L.knotScreen && onKnot ? L.knotScreen : { x: innerWidth / 2, y: innerHeight * 0.55 };
      critFx(L, c.x, c.y, dd, true); swingSide(L, L.meIdx, 1, true);
    } else if (k === 'frenzy'){
      ab.frenzyUntil = t + a.dur; sfx('frenzy'); big(L, 'FRENZY!', 'frenzy', 800);
    } else {
      ab.shieldUntil = t + a.dur; sfx('coffee'); big(L, 'BARK SHIELD', 'ward', 800);
      if (A.ward >= 0 && !((L.runes >> A.ward) & 1)){ ab.shieldWard = A.ward;
        if ((L.runeHits[A.ward] || 0) >= a.runeHits){ L.runes |= 1 << A.ward; sfx('sprout'); runeBreakFx(L, L.meIdx); } }
    }
    ab.ready[k] = t + a.cd;
  }
  function hitKnot(L, x, y){ const k = L.knotScreen; return !!k && Math.hypot(x - k.x, y - k.y) <= k.r; }
  function hitRune(L, x, y){ const k = L.runeScreen; return !!k && Math.hypot(x - k.x, y - k.y) <= k.r; }

  /* ---------- overlay ---------- */
  function openOverlay(L){
    const ov = document.createElement('div'); ov.id = 'raid-ov';
    ov.innerHTML = '<div class="rd-top"><div class="rd-name outlined">' + BOSS + '</div><div class="rd-hp"><i></i><em></em><span class="outlined outlined-sm"></span></div></div>' +
      '<div class="rd-time outlined"></div><div class="rd-party"></div><div class="rd-big outlined"></div><div class="rd-fx"></div>' +
      '<div class="rd-abil">' + Object.keys(RC.ABIL).map(k => '<button class="rd-ab" data-ab="' + k + '"><i>' + ABIL_ICON[k] + '</i><s></s><kbd class="outlined outlined-sm">' + RC.ABIL[k].key + '</kbd><span class="outlined outlined-sm">' + RC.ABIL[k].name + '</span><b class="outlined"></b></button>').join('') + '</div>';
    ov.addEventListener('pointerdown', e => {
      e.stopPropagation(); e.preventDefault();
      const abBtn = e.target.closest && e.target.closest('.rd-ab'); if (abBtn && !L.outro){ ability(L, abBtn.dataset.ab); return; }
      if (L.outro){ if (performance.now() - L.outroAt > 1400) endRaid(L); return; }
      if (!TCS.binds || TCS.binds.pointer(e)) chop(L, e.clientX, e.clientY, false);
    });
    ov.addEventListener('contextmenu', e => e.preventDefault());
    layer().appendChild(ov);
    document.body.classList.add('raid-on');
    L.ov = ov;
    const q = c => ov.querySelector(c);
    L.el = { hp: q('.rd-hp i'), heal: q('.rd-hp em'), hpT: q('.rd-hp span'), hpBox: q('.rd-hp'), time: q('.rd-time'), party: q('.rd-party'), big: q('.rd-big'), fx: q('.rd-fx') };
    L.el.party.innerHTML = L.P.members.map(m => '<div class="rd-pm' + (m.me ? ' me' : '') + '" style="--c:' + m.color + '"><i></i><span class="outlined outlined-sm">' + esc(m.name) + '</span><b class="outlined outlined-sm">0</b></div>').join('');
    L.el.pm = [...L.el.party.querySelectorAll('.rd-pm b')];
    L.el.pr = [...L.el.party.querySelectorAll('.rd-pm')];
    L.el.ab = {}; ov.querySelectorAll('.rd-ab').forEach(b => { L.el.ab[b.dataset.ab] = { b, s: b.querySelector('s'), n: b.querySelector('b') }; });
    L.onKey = e => {
      if (RD.live !== L) return;
      const chopKey = TCS.binds ? TCS.binds.key(e) : e.code === 'Space';
      if (chopKey || e.code === 'Space' || e.key === 'Escape' || e.code === 'KeyF' || e.code === 'KeyM' || e.code === 'KeyR'){ e.preventDefault(); e.stopImmediatePropagation(); }
      if (L.outro){ if ((e.key === 'Escape' || chopKey) && performance.now() - L.outroAt > 1400) endRaid(L); return; }
      const abk = { Digit1: 'heavy', Numpad1: 'heavy', Digit2: 'frenzy', Numpad2: 'frenzy', Digit3: 'shield', Numpad3: 'shield' }[e.code];
      if (abk){ e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) ability(L, abk); return; }
      if (chopKey && !e.repeat) chop(L, 0, 0, true);
    };
    window.addEventListener('keydown', L.onKey, true);
  }
  function big(L, text, cls, ms){
    const b = L.el.big; b.textContent = text; b.className = 'rd-big outlined ' + (cls || ''); void b.offsetWidth; b.classList.add('pop');
    clearTimeout(L.bigT); L.bigT = setTimeout(() => { if (b.textContent === text){ b.textContent = ''; b.className = 'rd-big outlined'; } }, ms || 900);
  }
  function critFx(L, x, y, v, heavy){
    const n = document.createElement('span'); n.className = 'rd-crit outlined' + (heavy ? ' heavy' : ''); n.textContent = '+' + (v || CFG.CRIT);
    n.style.left = x + 'px'; n.style.top = y + 'px'; L.el.fx.appendChild(n); setTimeout(() => n.remove(), 700);
  }
  function hud(L){
    const t = fightT(L), lf = left(L), heal = RC.healAt(L.T, L.n, bitsList(L), Math.max(0, t));
    L.el.hp.style.width = (lf / L.maxHp * 100) + '%';
    L.el.heal.style.width = Math.min(100, heal / L.maxHp * 100) + '%';
    L.el.hpT.textContent = Math.ceil(lf).toLocaleString();
    const A = RC.at(L.T, Math.max(0, t));
    L.el.hpBox.classList.toggle('shield', A.ward >= 0 && t >= 0);
    L.el.hpBox.classList.toggle('rage', A.enraged && t >= 0);
    const rem = Math.max(0, Math.ceil(t < 0 ? CFG.FIGHT : CFG.FIGHT - t));
    L.el.time.textContent = Math.floor(rem / 60) + ':' + String(rem % 60).padStart(2, '0');
    L.el.time.classList.toggle('low', t >= 0 && rem <= 15);
    const dmgOf = m => m.me ? L.mine : m.bot ? (L.bots.find(b => b.m === m) || { st: { dmg: 0 } }).st.dmg : (L.others[m.key] || {}).dmg || 0;
    L.P.members.forEach((m, i) => { const v = dmgOf(m); if (L.el.pm[i]._v !== v){ L.el.pm[i]._v = v; L.el.pm[i].textContent = v.toLocaleString(); } });
    Object.keys(L.el.ab).forEach(k => { const e = L.el.ab[k], a = RC.ABIL[k], cd = Math.max(0, L.ab.ready[k] - Math.max(0, t));
      const on = (k === 'frenzy' && t < L.ab.frenzyUntil) || (k === 'shield' && t < L.ab.shieldUntil), rd = cd <= 0 && t >= 0;
      if (e._cd !== Math.ceil(cd) || e._rd !== rd || e._on !== on){ e._cd = Math.ceil(cd); e._rd = rd; e._on = on;
        e.n.textContent = cd > 0 ? Math.ceil(cd) : ''; e.b.classList.toggle('ready', rd); e.b.classList.toggle('on', on); }
      e.s.style.height = (Math.min(1, cd / a.cd) * 100) + '%'; });
    L.ov.classList.toggle('frenzy', t >= 0 && t < L.ab.frenzyUntil);
    L.ov.classList.toggle('shielded', t >= 0 && t < L.ab.shieldUntil);
    // READY / SET / GO
    if (t < 0){
      const s = -t, txt = s > 3 ? '' : s > 1.5 ? 'READY' : 'SET';
      if (L.el.big._rsg !== txt){ L.el.big._rsg = txt; if (txt){ big(L, txt, 'rsg', 1600); sfx('ready', { go: false }); } }
    } else if (!L.wentGo){ L.wentGo = true; big(L, 'GO!', 'rsg go', 800); sfx('ready', { go: true }); }
  }

  /* ---------- 3D ---------- */
  function build3d(L){
    const stage = S().data ? ((Math.floor(S().data.speciesIndex || 0)) % 8) : 0, dim = S().dim ? S().dim() : 1;
    const scene = new THREE.Scene();
    const vg = TCS.world.vignette(stage, dim); scene.add(vg.root);
    vg.root.scale.setScalar(2.2);
    const sky = new THREE.Color(vg.sky).lerp(new THREE.Color(0x1a1420), 0.5);
    scene.background = sky; scene.fog = new THREE.Fog(sky.getHex(), 30, 70);
    const bossSp = D.dimSpecies ? D.dimSpecies(D.SPECIES[stage], stage, 2) : D.SPECIES[stage];
    const pivot = new THREE.Group(); scene.add(pivot);
    const trunk = SC().makeTrunk(bossSp, 4); trunk.group.scale.setScalar(BS); pivot.add(trunk.group);
    // face: angry brows, glowing eyes in dark sockets, a jagged mouth
    const face = M.group(pivot, [0, 0, 0]), FZ = BR + 0.02;
    const eyeMat = U.toon(0xffc35a, { emissive: 0xff8a10, emissiveIntensity: 1.2 });
    const eyes = [-1, 1].map(sd => {
      const a = sd * 0.32, x = Math.sin(a) * FZ, z = Math.cos(a) * FZ;
      M.part('sphere', [0.5, 14, 10], 0x140c08, { parent: face, pos: [x, 9.1, z - 0.18], scale: [1, 0.75, 0.5], outline: false });
      const e = M.part('sphere', [0.3, 12, 10], eyeMat, { parent: face, pos: [x * 1.02, 9.1, z + 0.05], scale: [1, 0.8, 0.6], outline: 0.05 });
      M.part('box', [1.1, 0.26, 0.3, 0.08], 0x2a1a10, { parent: face, pos: [x * 1.03, 9.75, z + 0.1], rot: [0, a, sd * 0.38] });
      return e;
    });
    const mouth = M.group(face, [0, 7.6, FZ - 0.1]);
    M.part('box', [1.7, 0.7, 0.5, 0.15], 0x140c08, { parent: mouth, outline: 0.05 });
    const glow = M.part('box', [1.3, 0.3, 0.3, 0.1], U.toon(0xff6a10, { emissive: 0xff4a00, emissiveIntensity: 1 }), { parent: mouth, pos: [0, -0.05, 0.12], outline: false });
    for (let i = 0; i < 5; i++){ M.part('cone', [0.13, 0.32, 5], 0xe8dcc0, { parent: mouth, pos: [-0.6 + i * 0.3, 0.2, 0.24], rot: [Math.PI, 0, 0], outline: 0.04 }); }
    // branch arms (rest pose hanging out to the sides; raised for the slam wind-up)
    const barkMat = trunk.mats[1];
    const arms = [-1, 1].map(sd => {
      const sh = M.group(pivot, [sd * (BR - 0.2), 8.0, 0.25]);
      const a = M.group(sh, [0, 0, 0]);
      M.part('capsule', [0.42, 3.0], barkMat, { parent: a, pos: [sd * 1.8, 0, 0], rot: [0, 0, Math.PI / 2], outline: 0.08 });
      const f = M.group(a, [sd * 3.6, 0, 0]);
      [-0.6, 0, 0.6].forEach(k => M.part('capsule', [0.16, 1.0], barkMat, { parent: f, pos: [sd * 0.5, 0, k * 0.6], rot: [k * 0.5, 0, sd * (Math.PI / 2 + 0.3)], outline: 0.06 }));
      M.part('sphere', [0.7, 10, 8], bossSp.leaf || 0x4a7a2a, { parent: a, pos: [sd * 2.4, 0.55, 0], scale: [1.2, 0.8, 1], outline: 0.06 });
      a.rotation.z = -sd * 0.55; return { sh: a, sd };
    });
    // knot (glowing heartwood) and its pulse ring
    const knot = M.group(scene, [0, 0, 0]);
    M.part('sphere', [0.55, 16, 12], U.toon(0xfff0a0, { emissive: 0xffb020, emissiveIntensity: 1.6 }), { parent: knot, scale: [1, 1, 0.55], outline: 0.06 });
    const kRing = M.part('torus', [0.8, 0.09], U.toon(0xffd23f, { emissive: 0xffa000, emissiveIntensity: 1.4 }), { parent: knot, outline: false });
    knot.visible = false;
    // shield (rune ward) + runes
    const shieldMat = new THREE.MeshBasicMaterial({ color: 0x7ef0ff, transparent: true, opacity: 0, depthWrite: false });
    const shield = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20), shieldMat); shield.position.set(0, 7.2, 0); shield.scale.set(4.8, 8.4, 4.8); scene.add(shield);
    const runes = L.P.members.map((m, i) => {
      const p = RUNES[L.T.runeSpots[i] % 4], g = M.group(scene, p);
      const col = new THREE.Color(m.color).getHex();
      const ring = M.part('torus', [0.85, 0.12], U.toon(col, { emissive: col, emissiveIntensity: 0.9 }), { parent: g, outline: 0.05 });
      const core = M.part('cyl', [0.62, 0.62, 0.14, 6], U.toon(col, { emissive: col, emissiveIntensity: 0.5 }), { parent: g, rot: [Math.PI / 2, 0, 0], outline: 0.05 });
      const glyph = M.part('box', [0.18, 0.8, 0.2, 0.04], 0xffffff, { parent: g, pos: [0, 0, 0.12], outline: false });
      M.part('box', [0.6, 0.16, 0.2, 0.04], 0xffffff, { parent: glyph, pos: [0, 0.18, 0], rot: [0, 0, 0.6], outline: false });
      g.visible = false; g.userData.col = col; return { g, ring, core, base: p };
    });
    // slam ring on the ground
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xff3a2a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48), ringMat); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.06; scene.add(ring);
    const fillMat = new THREE.MeshBasicMaterial({ color: 0xff3a2a, transparent: true, opacity: 0, depthWrite: false });
    const fill = new THREE.Mesh(new THREE.CircleGeometry(1, 48), fillMat); fill.rotation.x = -Math.PI / 2; fill.position.y = 0.05; scene.add(fill);
    // the party
    const angs = LJ_ANG[Math.min(4, Math.max(1, L.n))];
    const ljs = L.P.members.map((m, i) => {
      const lj = SC().makeLumberjack(), a = angs[i] || 0, r = BR + (i >= 2 ? 2.7 : 2.0);
      lj.root.position.set(Math.sin(a) * r, 0, Math.cos(a) * r); lj.root.scale.setScalar(1.35); scene.add(lj.root);
      const lk = parseLook(m.look), parts = String(lk.cos).split('|'), byId = D.cosmeticById || {};
      ['hat', 'face', 'boots', 'back'].forEach((slot, k) => { const id = parts[k]; if (!id || !byId[id] || byId[id].slot !== slot || !TCS.fx || !TCS.fx.makeCosmetic) return;
        try { const mm = TCS.fx.makeCosmetic(id); if (mm) lj.attach(slot === 'back' ? 'body' : slot, mm, { pop: false }); } catch(e){} });
      const big = new THREE.Vector3(0, 0, 0), np = a;   // notch angle = toward this lumberjack, on the scaled trunk
      lj.root.rotation.y = Math.atan2(-lj.root.position.x, -lj.root.position.z) - 0.25;
      lj.root.updateMatrixWorld(true);
      const loc = lj.root.worldToLocal(new THREE.Vector3(Math.sin(np) * BR, 1.3 * 1.35, Math.cos(np) * BR));
      lj.aim(Math.atan2(loc.x, loc.z) + 0.12, -1.25);
      const disc = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.78, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(m.color), transparent: true, opacity: m.me ? 0.95 : 0.6, depthWrite: false }));
      disc.rotation.x = -Math.PI / 2; disc.position.set(lj.root.position.x, 0.07, lj.root.position.z); scene.add(disc);
      const stars = M.group(lj.root, [0, 3.05, 0]);
      for (let s = 0; s < 3; s++) M.part('sphere', [0.11, 8, 6], U.toon(0xffe25a, { emissive: 0xffc000, emissiveIntensity: 1 }), { parent: stars, pos: [Math.cos(s * 2.09) * 0.45, 0, Math.sin(s * 2.09) * 0.45], outline: 0.04 });
      stars.visible = false;
      const bub = new THREE.Mesh(new THREE.SphereGeometry(1.25, 20, 14), new THREE.MeshBasicMaterial({ color: 0xc89a5a, transparent: true, opacity: 0.35, depthWrite: false }));
      bub.position.y = 1.3; bub.visible = false; lj.root.add(bub);
      const fire = new THREE.Mesh(new THREE.RingGeometry(0.85, 1.15, 32), new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.8, depthWrite: false }));
      fire.rotation.x = -Math.PI / 2; fire.position.set(lj.root.position.x, 0.09, lj.root.position.z); fire.visible = false; scene.add(fire);
      const spin = []; lj.root.traverse(x => { if (x.userData.fxSpin) spin.push(x); });
      return { lj, a, stars, bub, fire, stunUntil: -1, queue: 0, qT: 0, crit: false, spin, big };
    });
    const cam = new THREE.PerspectiveCamera(42, 1, 0.1, 120);
    L.g = { scene, vg, pivot, trunk, face, eyes, eyeMat, glow, arms, knot, kRing, shield, shieldMat, runes, ring, ringMat, fill, fillMat, ljs, cam, shake: 0, chips: [], conf: null, fallT: -1, roarT: -1 };
    SC().setRenderOverride(r => draw(L, r));
  }
  function knotWorld(L, pos, out){ const k = KNOTS[pos % KNOTS.length]; return out.set(Math.sin(k[0]) * (BR + 0.15), k[1], Math.cos(k[0]) * (BR + 0.15)); }
  const v3 = new THREE.Vector3(), v3b = new THREE.Vector3();
  function toScreen(L, p, out){
    const cv = SC().renderer.domElement, rc = cv.getBoundingClientRect();
    v3b.copy(p).project(L.g.cam);
    out.x = rc.left + (v3b.x + 1) / 2 * rc.width; out.y = rc.top + (1 - v3b.y) / 2 * rc.height;
    return out;
  }
  function swingSide(L, i, n, crit){
    const s = L.g && L.g.ljs[i]; if (!s) return;
    if (i === L.meIdx && n === 1) hit(L, s, crit); else { s.queue = Math.min(10, s.queue + n); s.crit = s.crit || crit; }
  }
  function hit(L, s, crit){
    s.lj.swing();
    U.tween(0.075, () => {}, { done(){
      if (RD.live !== L || !L.g) return;
      U.squash(L.g.trunk.group, 0.02, 0.16);
      const low = S().data.settings && S().data.settings.graphics === 'low';
      const p = new THREE.Vector3(Math.sin(s.a) * (BR + 0.1), 1.9, Math.cos(s.a) * (BR + 0.1));
      try { SC().spawnChips(p, crit ? (low ? 3 : 7) : (low ? 1 : 3), false, { parent: L.g.scene, center: new THREE.Vector3(0, 0, 0), mats: L.g.trunk.mats }); } catch(e){}
    } });
  }
  function stunFx(L, i, dur){ const s = L.g && L.g.ljs[i]; if (s){ s.stunUntil = fightT(L) + dur; } }
  function runeHitFx(L, i){ const r = L.g && L.g.runes[i]; if (r){ r.hitT = 0.12; } }
  function runeBreakFx(L, i){
    const r = L.g && L.g.runes[i]; if (!r || r.broken) return;
    r.broken = true; r.burst = 0.35;
    try { SC().spawnChips(r.g.position.clone(), 6, false, { parent: L.g.scene, center: r.g.position.clone().setY(0), mats: [r.core.material, r.ring.material] }); } catch(e){}
  }
  function frame(L, dt){
    if (RD.live !== L) return;
    const g = L.g, t = fightT(L);
    hud(L);
    if (!g) return;
    const A = RC.at(L.T, Math.max(0, t)), live = t >= 0 && !L.done;
    // knot
    if (live && A.knot && A.ward < 0){
      knotWorld(L, A.knot.pos, g.knot.position); g.knot.visible = true;
      const k = (t - A.knot.t) / (A.knot.end - A.knot.t), pop = Math.min(1, (t - A.knot.t) / 0.12), fade = k > 0.82 ? 1 - (k - 0.82) / 0.18 : 1;
      g.knot.scale.setScalar(0.4 + 0.6 * pop * (0.85 + 0.15 * fade)); g.kRing.scale.setScalar(1 + 0.25 * Math.sin(t * 14));
      g.knot.lookAt(g.knot.position.x * 3, g.knot.position.y, g.knot.position.z * 3);
      const sc = toScreen(L, g.knot.position, {}), sc2 = toScreen(L, v3.copy(g.knot.position).setY(g.knot.position.y + 0.62 * g.knot.scale.y), {});
      L.knotScreen = { x: sc.x, y: sc.y, r: Math.max(26, Math.abs(sc2.y - sc.y) * 1.35) };
      if (L.knotSeen !== A.knot.t){ L.knotSeen = A.knot.t; }
    } else { g.knot.visible = false; L.knotScreen = null; }
    // slam: wind-up (arms raise, red ring grows) then the slam (arms down, shake, flash)
    let armT = 0;
    if (live && A.slam){
      const s = A.slam.s;
      if (A.slam.phase === 'warn'){
        const k = (t - s.t) / CFG.SLAM_WARN; armT = -Math.min(1, k * 1.6);
        g.ring.scale.setScalar(2 + k * 7.5); g.ringMat.opacity = 0.35 + 0.45 * k; g.fill.scale.setScalar(2 + k * 7.5); g.fillMat.opacity = 0.12 * k;
        g.eyeMat.emissive.setHex(0xff2a10); g.eyeMat.emissiveIntensity = 1.4 + Math.sin(t * 30) * 0.4;
      } else {
        const k = (t - s.hit) / CFG.SLAM_HIT; armT = Math.min(1, k * 6) * 1.35;
        g.ring.scale.setScalar(9.5); g.ringMat.opacity = 0.9 * (1 - k); g.fill.scale.setScalar(9.5); g.fillMat.opacity = 0.32 * (1 - k);
        if (L.slamSeen !== s.t){ L.slamSeen = s.t; g.shake = 0.45; sfx('timber'); }
      }
    } else { g.ringMat.opacity = 0; g.fillMat.opacity = 0; if (!L.done){ g.eyeMat.emissive.setHex(A.ward >= 0 && live ? 0x40d0ff : 0xff8a10); g.eyeMat.emissiveIntensity = 1.2; } }
    g.arms.forEach(a => { const rest = -a.sd * 0.55, up = a.sd * 0.9, down = -a.sd * 1.25;
      const target = armT < 0 ? U.lerp(rest, up, -armT) : U.lerp(rest, down, Math.min(1, armT));
      a.sh.rotation.z += (target - a.sh.rotation.z) * Math.min(1, dt * (armT > 0 ? 30 : 9)); });
    // ward: shield + runes
    const warded = live && A.ward >= 0;
    if (warded && L.wardSeen !== A.ward){ L.wardSeen = A.ward; sfx('frenzy'); big(L, 'WARD', 'ward', 1100); }
    g.shieldMat.opacity += ((warded ? 0.22 + 0.05 * Math.sin(t * 6) : 0) - g.shieldMat.opacity) * Math.min(1, dt * 8);
    g.shield.visible = g.shieldMat.opacity > 0.01;
    L.runeScreen = null;
    g.runes.forEach((r, i) => {
      const m = L.P.members[i];
      const broken = warded ? ((i === L.meIdx ? L.runes : m.bot ? (L.bots.find(b => b.m === m) || { st: { runes: 0 } }).st.runes : (L.others[m.key] || {}).runes || 0) >> A.ward) & 1 : 0;
      if (warded && broken && !r.broken) runeBreakFx(L, i);
      if (!warded){ r.broken = false; r.g.visible = false; return; }
      r.g.visible = !r.broken || r.burst > 0;
      if (r.burst > 0){ r.burst -= dt; r.g.scale.setScalar(1 + (0.35 - r.burst) * 2.5); r.core.material.opacity = 1; if (r.burst <= 0) r.g.visible = false; return; }
      const hitsK = i === L.meIdx ? (L.runeHits[A.ward] || 0) / CFG.RUNE_HITS : 0;
      r.g.position.set(r.base[0], r.base[1] + Math.sin(t * 2.2 + i) * 0.25, r.base[2]);
      r.g.rotation.z = t * (i % 2 ? 0.8 : -0.8);
      const s = (i === L.meIdx ? 1.25 : 0.9) * (1 - 0.35 * hitsK) * (r.hitT > 0 ? 1.15 : 1); r.hitT = Math.max(0, (r.hitT || 0) - dt);
      r.g.scale.setScalar(s);
      if (i === L.meIdx){
        const sc = toScreen(L, r.g.position, {}), sc2 = toScreen(L, v3.copy(r.g.position).setY(r.g.position.y + 0.95 * s), {});
        L.runeScreen = { x: sc.x, y: sc.y, r: Math.max(30, Math.abs(sc2.y - sc.y) * 1.3) };
      }
    });
    // lumberjacks: queued remote swings, stun stars
    g.ljs.forEach((s, i) => {
      s.lj.update(dt);
      s.spin.forEach(x => { x.rotation.y += x.userData.fxSpin * dt; });
      if (s.queue > 0){ s.qT -= dt; if (s.qT <= 0){ s.queue--; hit(L, s, s.crit); s.crit = false; s.qT = Math.max(0.07, 0.3 / Math.max(1, s.queue + 1)); } }
      const m = L.P.members[i], b = m.bot && L.bots.find(x => x.m === m);
      const stunned = i === L.meIdx ? t < L.stunUntil : b ? t < b.st.stunUntil : false;
      s.stars.visible = stunned && live; if (s.stars.visible) s.stars.rotation.y += dt * 6;
      const ab = i === L.meIdx ? L.ab : b ? b.st : null;
      s.bub.visible = !!ab && live && t < ab.shieldUntil; s.fire.visible = !!ab && live && t < ab.frenzyUntil;
      if (s.fire.visible){ const k = 1 + Math.sin(performance.now() / 70) * 0.08; s.fire.scale.set(k, k, k); }
      if (b && b.st.used.length){ b.st.used.length = 0; }
      if (L.done && !s.posed){ s.posed = true; if (L.result){ s.lj.root.position.y = 0; } else { s.lj.slots.head.rotation.x = 0.5; s.lj.armPivot.rotation.x = 0.55; } }
      if (L.result && L.done){ const k = performance.now() / 1000 * 6 + i; s.lj.root.position.y = Math.max(0, Math.sin(k)) * 0.5; }
    });
    // win: the boss topples backward; lose: he roars (swells, eyes flare)
    if (L.done && L.result && g.fallT >= 0){ g.fallT += dt; const k = Math.min(1, g.fallT / 1.4); g.pivot.rotation.z = -k * k * 1.45; g.eyeMat.emissiveIntensity = Math.max(0, 1.2 * (1 - k)); g.glow.material.emissiveIntensity = Math.max(0, 1 - k); }
    if (L.done && !L.result && g.roarT >= 0){ g.roarT += dt; const k = Math.min(1, g.roarT / 0.8); g.pivot.scale.setScalar(1 + Math.sin(k * Math.PI) * 0.08); g.eyeMat.emissive.setHex(0xff2a10); g.eyeMat.emissiveIntensity = 2; }
    if (g.conf) stepConfetti(g, dt);
    g.pivot.rotation.z = live ? Math.sin(t * 0.9) * 0.012 : g.pivot.rotation.z;
    if (g.shake > 0) g.shake = Math.max(0, g.shake - dt);
  }
  function draw(L, r){
    const g = L.g, cv = r.domElement, W = cv.clientWidth, H = cv.clientHeight;
    r.setScissorTest(false); r.setViewport(0, 0, W, H);
    const c = g.cam; c.aspect = W / Math.max(1, H); c.fov = c.aspect < 0.8 ? 60 : 40; c.updateProjectionMatrix();
    const dist = c.aspect < 0.8 ? 27 : 25, sh = g.shake > 0 ? g.shake * 0.5 : 0;
    c.position.set(Math.sin(performance.now() * 0.05) * sh, 9.5 + Math.cos(performance.now() * 0.06) * sh, dist);
    c.lookAt(0, 6.6, 0);
    r.render(g.scene, c);
  }
  function confetti(g, n){
    const geo = g.conf ? g.conf.geo : new THREE.PlaneGeometry(0.3, 0.2);
    const mats = g.conf ? g.conf.mats : COLORS.concat(['#ffffff', '#ffb84a']).map(cl => new THREE.MeshBasicMaterial({ color: new THREE.Color(cl), side: THREE.DoubleSide }));
    const c = g.conf || (g.conf = { geo, mats, bits: [], root: new THREE.Group() });
    if (!c.root.parent) g.scene.add(c.root);
    for (let i = 0; i < n; i++){
      const m = new THREE.Mesh(geo, mats[i % mats.length]);
      m.position.set(U.rand(-6, 6), U.rand(10, 14), U.rand(-2, 4));
      m.userData.v = new THREE.Vector3(U.rand(-2, 2), U.rand(-1, 3), U.rand(-1, 1)); m.userData.w = new THREE.Vector3(U.rand(-9, 9), U.rand(-9, 9), U.rand(-9, 9));
      c.root.add(m); c.bits.push(m);
    }
  }
  function stepConfetti(g, dt){
    g.conf.bits = g.conf.bits.filter(m => { const v = m.userData.v; v.y -= 5 * dt; if (v.y < -3) v.y = -3; m.position.addScaledVector(v, dt);
      m.rotation.x += m.userData.w.x * dt; m.rotation.y += m.userData.w.y * dt; if (m.position.y < 0.05){ g.conf.root.remove(m); return false; } return true; });
  }

  /* ---------- end + rewards ---------- */
  function finish(L, won){
    if (L.done) return;
    L.done = true; L.result = !!won;
    clearInterval(L.timer);
    if (L.P.id){
      netOut(L);
      if (won){   // a loss isn't written: a teammate whose game saw the boss die can still record the win for everyone
      const ref = F().doc(db, 'raids', L.P.id);
      F().runTransaction(db, async tx => { const s = await tx.get(ref); if (!s.exists() || s.data().status !== 'live') return; tx.update(ref, { status: 'done', result: won ? 'win' : 'lose', endAt: F().serverTimestamp() }); })
        .catch(e => console.warn('raid finish', e && e.code));
      }
    }
    if (L.g){ if (won){ L.g.fallT = 0; confetti(L.g, 40); setTimeout(() => { if (L.g) confetti(L.g, 30); }, 500); sfx('timber'); } else L.g.roarT = 0; L.g.knot.visible = false; L.g.ringMat.opacity = 0; L.g.fillMat.opacity = 0; }
    try { TCS.audio.duelSting(won); } catch(e){}
    const rw = won ? payout(L) : null;
    setTimeout(() => outro(L, won, rw), won ? 1500 : 900);
  }
  // my game called it lost, but a teammate's game saw the boss go down: it's a win for the whole party
  function lateWin(L){
    if (RD.live !== L || L.result) return;
    L.result = true;
    if (L.g){ L.g.roarT = -1; L.g.pivot.scale.setScalar(1); L.g.fallT = 0; confetti(L.g, 40); sfx('timber'); }
    try { TCS.audio.duelSting(true); } catch(e){}
    const rw = payout(L);
    if (L.ov){ const o = L.ov.querySelector('.rd-outro'); if (o) o.remove(); }
    clearTimeout(L.endT);
    if (L.outro) outro(L, true, rw); else setTimeout(() => outro(L, true, rw), 1500);
  }
  function rec(){
    const d = S().data; let r = d.raid;
    if (!r || typeof r !== 'object') r = d.raid = {};
    ['wins', 'clears', 'dayWins', 'pity', 'fails'].forEach(k => { if (!(typeof r[k] === 'number' && isFinite(r[k]))) r[k] = 0; });
    if (!Array.isArray(r.paid)) r.paid = [];
    const day = new Date().toISOString().slice(0, 10); if (r.day !== day){ r.day = day; r.dayWins = 0; }
    return r;
  }
  RD.record = () => rec();
  function payout(L){
    const s = S(), d = s.data, r = rec(), id = (L.P.id || 'local') + ':' + L.seed;
    if (r.paid.indexOf(id) >= 0) return null;
    r.paid.push(id); if (r.paid.length > 30) r.paid.splice(0, r.paid.length - 30);
    r.wins++; r.clears++;
    const dmg = L.P.members.map(m => m.me ? L.mine : m.bot ? (L.bots.find(b => b.m === m) || { st: { dmg: 0 } }).st.dmg : (L.others[m.key] || {}).dmg || 0);
    const mvp = L.mine >= Math.max.apply(null, dmg) && L.mine > 0;
    const out = { logs: 0, acorns: 0, mvp, items: [] };
    r.dayWins++;
    const mins = n => (TCS.daily && TCS.daily.minutesOfLogs) ? TCS.daily.minutesOfLogs(n) : Math.ceil(Math.max(s.perSecond() * 60 * n, s.perClick() * 30));
    out.logs = Math.floor(mins(180) * (mvp ? 1.5 : 1)); out.acorns = 150;
    if (out.logs > 0) s.addWood(out.logs);
    d.acorns = (d.acorns || 0) + out.acorns; d.acornsEarned = (d.acornsEarned || 0) + out.acorns;
    if (!d.cosmetics.antlers && Math.random() < ANTLER_CHANCE){ d.cosmetics.antlers = true; out.items.push('antlers'); }
    if (!d.cosmetics.barkwings && Math.random() < WINGS_CHANCE){ d.cosmetics.barkwings = true; out.items.push('barkwings'); }
    s.save();
    bus.emit('raidResult', { won: true, mvp, items: out.items });
    if (out.items.length) bus.emit('cosmeticsChanged', {});
    try { if (TCS.cloud && TCS.cloud.flush) TCS.cloud.flush(); } catch(e){}
    return out;
  }
  function outro(L, won, rw){
    if (RD.live !== L || !L.ov) return;
    L.outro = true; L.outroAt = performance.now();
    const byId = D.cosmeticById || {};
    const lines = [];
    if (rw){
      if (rw.logs > 0) lines.push('<span class="gain">+' + U.fmt(rw.logs) + ' logs' + (rw.mvp ? ' <em>MVP</em>' : '') + '</span>');
      if (rw.acorns > 0) lines.push('<span class="gain">+' + rw.acorns + ' acorns</span>');
      rw.items.forEach(id => lines.push('<span class="item">' + esc((byId[id] || { name: id }).name) + '</span>'));
    }
    const r = document.createElement('div'); r.className = 'rd-outro ' + (won ? 'won' : 'lost');
    r.innerHTML = '<div class="rd-res outlined">' + (won ? 'VICTORY' : 'DEFEATED') + '</div><div class="rd-lines outlined outlined-sm">' + lines.join('') + '</div>';
    L.ov.appendChild(r); L.ov.classList.add('outro');
    L.endT = setTimeout(() => endRaid(L), 9000);
  }
  function endRaid(L){
    if (RD.live !== L) return;
    clearTimeout(L.endT); clearInterval(L.timer); clearTimeout(L.bigT);
    if (L.unUpd){ L.unUpd(); L.unUpd = null; }
    window.removeEventListener('keydown', L.onKey, true);
    try { SC().setRenderOverride(null); } catch(e){}
    if (L.g){ try { U.disposeTree(L.g.scene); } catch(e){} if (L.g.conf){ L.g.conf.geo.dispose(); L.g.conf.mats.forEach(m => m.dispose()); } L.g.scene.clear(); L.g = null; }
    if (L.ov){ L.ov.remove(); L.ov = null; }
    document.body.classList.remove('raid-on');
    TCS.duel = false;
    try { TCS.audio.duelMusic(false); } catch(e){}
    RD.live = null;
    if (L.P.unsub){ try { L.P.unsub(); } catch(e){} L.P.unsub = null; }
    if (RD.party === L.P) RD.party = null;
    render(); renderCards();
  }
  RD._end = () => RD.live && endRaid(RD.live);
  RD._finish = won => RD.live && finish(RD.live, won);
  RD._chop = (x, y, key) => RD.live && chop(RD.live, x, y, key);
  RD._left = () => RD.live ? left(RD.live) : null;
  RD._t = () => RD.live ? fightT(RD.live) : null;
  RD._knot = () => RD.live ? RD.live.knotScreen : null;
  RD._rune = () => RD.live ? RD.live.runeScreen : null;

  /* ---------- lifecycle ---------- */
  bus.on('load', () => { buildUi(); render(); setTimeout(() => { if (fbOk()) watchInvites(); render(); }, 1500); });
  bus.on('unload', () => { if (RD.live) endRaid(RD.live); RD.leave(); stopInvites(); render(); });
  bus.on('logout', () => { RD.leave(); stopInvites(); });
  bus.on('ready', () => { buildUi(); render(); });
  setInterval(() => { if (ui && !ui.panel.hidden && !RD.live) render(); }, 5000);   // friends coming online / bot sessions
})();
