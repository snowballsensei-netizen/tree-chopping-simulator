/* friends.js — friends + friend duels (cloud accounts only; hidden in local mode / offline).
   Firestore (see firestore.rules):
     friendReqs/{from}_{to} = {from, to, fromName, at}         sender creates; recipient accepts (batch: both friends docs + delete) or declines
     friends/{uid}/list/{other} = {uid, username, at}         both sides written by the recipient on accept
     presence/{uid} = {username, lastSeen, wood, acorns}      every 60 s while playing (online dot + balances the duel rules check)
     duels/{id} = {a, b, aName, bName, kind:'logs'|'acorns', amount, status, createdAt, startAt, ta, tb, pa, pb, winner, endAt, paidA, paidB,
                   aStage, aCos (challenger's look, at create), bStage, bCos (challenged's look, at accept)}   stage 0..7, cos 'hat|face|boots|back'
   Duel: pending (2 min) -> accepted (VS intro + READY-SET-GO, then chop DUEL_HP times) -> done (winner via transaction). Each player writes only
   its own pa/ta (<= 4/s + 3 s heartbeat). Payout once per player: S.data.duelsPaid ids + paidA/paidB on the doc.
   UI: friends button next to the outfit buttons + F, one compact panel, incoming duel cards, duel overlay, winner outro.
   API (TCS.friends): active, friends, incoming, duels, live, request(name), accept(uid), decline(uid), remove(uid),
        challenge(uid, kind, amount), acceptDuel(id), declineDuel(id), chop(), toggle(), open(), close() */
(function(){
  const TCS = window.TCS, bus = TCS.bus, D = TCS.data, U = TCS.util;
  const FR = TCS.friends = { active: false, friends: {}, incoming: {}, duels: {}, live: null };

  /* ---------- duel presentation (TCS.duelView): shared by friend duels (below) and matchmaking bot duels (js/matchmaking.js) ----------
     Available in every mode (defined before the cloud-only early return). The caller owns the match logic and passes a live object
     L = { meName, opName, wagerHtml, goAt (performance.now ms), introAge (ms since the shared start), mine, opp,
           me:{stage,cos}, op:{stage,cos}, onChop(), onClose() }.
     API: open(L), draw(), tryChop() (player chop: DUEL_MAX_CPS cap, sfx, 3D, mine++), opChop(n), fall(side),
          result({won, line, forfeit, msg}) (winner outro, then close), close() (tears down, calls L.onClose once), resulting(), L */
  const DV = TCS.duelView = { L: null };
  {
    const HP = D.DUEL_HP || 100, CPS = D.DUEL_MAX_CPS || 20, INTRO = (D.DUEL_INTRO || 0) * 1000;
    const OUTRO = 3300, SKIP_AFTER = 1000;
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
    const sfx = n => { try { TCS.audio.play(n); } catch(e){} };
    let ov = null, dv = null, resT = 0;
    const slot = (cls, name) => '<div class="dv-slot ' + cls + '"><div class="dv-view"></div><div class="dv-name outlined outlined-sm">' + esc(name) + '</div>' +
      '<div class="dv-hp"><i></i><span class="outlined outlined-sm"></span></div></div>';
    DV.resulting = () => !!(ov && ov._res);
    // my look for the opponent's vignette: stage (speciesIndex % 8) + equipped cosmetic ids 'hat|face|boots'
    DV.look = function(){
      const d = (TCS.state && TCS.state.data) || {}, eq = d.equipped || {}, v = d.speciesIndex != null ? d.speciesIndex : (d.species || 0);
      return { stage: ((Math.floor(v) || 0) % 8 + 8) % 8, cos: ['hat', 'face', 'boots', 'back'].map(k => String(eq[k] || '').slice(0, 15)).join('|') };   // back = wings (Champion Wings...)
    };
    // overlay: wager (small), two 3D vignettes (js/duel3d.js draws them into .dv-view with the main renderer), each with
    // its name + HP bar, a short VS intro, READY / SET / GO!, then the winner outro (WINNER banner + wager line)
    DV.open = function(L){
      const layer = document.getElementById('ui-layer'); if (!layer) return false;
      if (DV.L) DV.close();
      DV.L = L; L.clicks = L.clicks || []; L.fellAt = 0;
      TCS.duel = true;
      try { TCS.audio.duelMusic(true); } catch(e){}
      ov = document.createElement('div');
      ov.id = 'duel-ov';
      ov.innerHTML = '<div class="dv-wager outlined outlined-sm">' + (L.wagerHtml || '') + '</div>' +
        '<div class="dv-arena">' + slot('me', L.meName) + slot('op', L.opName) + '</div>' +
        '<div class="dv-curtain"></div>' +
        '<div class="dv-vs"><span class="vs-a outlined">' + esc(L.meName) + '</span><b class="vs-x outlined">VS</b><span class="vs-b outlined">' + esc(L.opName) + '</span></div>' +
        '<div class="dv-big outlined"></div>';
      const me = ov;
      ov.addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); if (me._res){ if (me._shown) DV.close(); return; } if (L.onChop && (!TCS.binds || TCS.binds.pointer(e))) L.onChop(); });
      ov.addEventListener('contextmenu', e => e.preventDefault());
      layer.appendChild(ov);
      document.body.classList.add('duel-on');
      // VS intro, synced to the shared start (skipped when joining late)
      if (INTRO && L.introAge < INTRO){
        ov.classList.add('intro');
        ov.style.setProperty('--intro-age', (-L.introAge / 1000) + 's');
        setTimeout(() => { if (ov === me) me.classList.remove('intro'); }, INTRO - L.introAge + 50);
      }
      const q = c => me.querySelector(c);
      dv = { meHp: q('.dv-slot.me .dv-hp i'), meT: q('.dv-slot.me .dv-hp span'), opHp: q('.dv-slot.op .dv-hp i'), opT: q('.dv-slot.op .dv-hp span'), big: q('.dv-big') };
      const m = L.me || {}, o = L.op || {};
      try {
        if (TCS.duel3d) TCS.duel3d.start({ me: { el: q('.dv-slot.me .dv-view'), stage: m.stage | 0, cos: m.cos || '' },
          op: { el: q('.dv-slot.op .dv-view'), stage: o.stage | 0, cos: o.cos || '' } });
      } catch(e){ console.error('duel vignettes', e); }
      DV.draw();
      return true;
    };
    DV.draw = function(){
      const L = DV.L; if (!L || !dv || !ov || ov._res) return;
      const now = performance.now();
      const bar = (el, tx, n) => { const left = Math.max(0, HP - n); el.style.width = (left / HP * 100) + '%'; tx.textContent = left + ' HP'; };
      bar(dv.meHp, dv.meT, L.mine); bar(dv.opHp, dv.opT, L.opp);
      const left = L.goAt - now;
      // READY (3 s before GO) -> SET (1.5 s before) -> GO! exactly at goAt (chopping allowed), each with a tick SFX
      const t = left > 3000 ? '' : left > 1500 ? 'READY' : left > 0 ? 'SET' : now - L.goAt < 800 ? 'GO!' : '';
      const v = dv;
      if (v.big._t !== t){
        v.big._t = t; v.big.textContent = t; v.big.className = 'dv-big outlined' + (t ? ' rsg-' + (t === 'GO!' ? 'go' : t.toLowerCase()) : '');
        void v.big.offsetWidth; if (t){ v.big.classList.add('pop'); try { TCS.audio.play('ready', { go: t === 'GO!' }); } catch(e){} }
      }
    };
    // the player's chop: only after GO, at a plausible click rate (DUEL_MAX_CPS); returns true when it counted
    DV.tryChop = function(){
      const L = DV.L; if (!L || L.done || L.mine >= HP || DV.resulting()) return false;
      const now = performance.now(); if (now < L.goAt) return false;
      L.clicks = L.clicks.filter(t => now - t < 1000);
      if (L.clicks.length >= CPS || L.mine >= CPS * (now - L.goAt) / 1000 + 5) return false;   // anti-cheat: plausible click rate only
      L.clicks.push(now); L.mine++;
      sfx('chop');
      if (TCS.duel3d) TCS.duel3d.chop('me');
      if (L.mine >= HP) DV.fall('me');
      DV.draw();
      return true;
    };
    DV.opChop = function(n){ if (n > 0 && DV.L && TCS.duel3d) TCS.duel3d.chop('op', n); };
    DV.fall = function(side){
      const L = DV.L; if (!L || L['fell_' + side]) return;
      L['fell_' + side] = true; if (!L.fellAt) L.fellAt = performance.now();
      if (TCS.duel3d) TCS.duel3d.fall(side);
    };
    // winner outro (~3.3 s, skippable after 1 s): the winner's vignette takes focus (grows to the centre, camera pushes in,
    // victory hop + confetti), the loser's shrinks/darkens and slumps; banner WINNER + name + the result line
    DV.result = function(o){
      const L = DV.L; if (!L || !ov || ov._res) return false;
      const won = !!o.won, forfeit = !!o.forfeit;
      L.done = true;
      if (!won && !forfeit) DV.fall('op');
      DV.draw();
      // let the winner's tree finish falling first (no wait on a forfeit: nothing fell)
      const wait = L.fellAt && !forfeit ? Math.max(0, 1400 - (performance.now() - L.fellAt)) : 0;
      const me = ov; me._res = true;
      L.resWait = setTimeout(() => {
        if (ov !== me || DV.L !== L) return;
        const wSide = won ? 'me' : 'op', name = won ? L.meName : L.opName;
        me.classList.add('result', 'outro', won ? 'won' : 'lost', 'win-' + wSide);
        me.querySelector('.dv-slot.' + wSide).classList.add('dv-winner');
        me.querySelector('.dv-slot.' + (won ? 'op' : 'me')).classList.add('dv-loser');
        const big = me.querySelector('.dv-big'); if (big) big.textContent = '';
        const r = document.createElement('div'); r.className = 'dv-outro';
        r.innerHTML = '<div class="dv-win-t outlined">WINNER</div><div class="dv-win-n outlined">' + esc(name) + '</div>' +
          '<div class="dv-win-w outlined outlined-sm ' + (won ? 'gain' : 'loss') + '">' + esc(o.line || '') + '</div>' +
          (forfeit ? '<div class="dv-win-f outlined outlined-sm">' + (won ? 'opponent forfeited' : 'forfeit') + '</div>' : '');
        r.title = o.msg || '';
        me.appendChild(r);
        const light = window.innerWidth < 600 || Math.min(window.innerWidth, window.innerHeight) < 500;
        try { TCS.duel3d && TCS.duel3d.outro(wSide, { light }); } catch(e){ console.warn(e); }
        try { TCS.audio.duelSting(won); } catch(e){}
        setTimeout(() => { if (ov === me) me._shown = true; }, SKIP_AFTER);
        resT = setTimeout(() => { if (ov === me) DV.close(); }, OUTRO);
      }, wait);
      return true;
    };
    DV.close = function(){
      const L = DV.L; if (!L) return;
      clearTimeout(L.resWait); clearTimeout(resT); DV.L = null; TCS.duel = false;
      try { TCS.duel3d && TCS.duel3d.stop(); } catch(e){ console.warn(e); }
      document.body.classList.remove('duel-on');
      try { TCS.audio.duelMusic(false); } catch(e){}
      if (ov){ ov.remove(); ov = null; } dv = null;
      if (L.onClose) try { L.onClose(); } catch(e){ console.warn(e); }
    };
    // during a duel Space chops and nothing else reaches the game (capture phase, runs first); Esc only skips a shown outro
    window.addEventListener('keydown', e => {
      if (!DV.L) return;
      const chopKey = TCS.binds ? TCS.binds.key(e) : e.code === 'Space';
      if (chopKey || e.code === 'Space' || e.key === 'Escape' || e.code === 'KeyF' || e.code === 'KeyM'){ e.preventDefault(); e.stopImmediatePropagation(); }
      if (chopKey && !e.repeat && DV.L.onChop) DV.L.onChop();
      if (e.key === 'Escape' && ov && ov._shown) DV.close();
    }, true);
  }

  const C = TCS.cloud, fb = TCS.fb;
  if (!C || !C.active || !fb) return;
  const F = fb.F;
  let db; try { db = F.getFirestore(fb.app); } catch(e){ return; }

  const HP = D.DUEL_HP || 100, CPS = D.DUEL_MAX_CPS || 20, CD = (D.DUEL_COUNTDOWN || 3) * 1000;
    const EXPIRE = (D.DUEL_EXPIRE || 120) * 1000, FORFEIT = (D.DUEL_FORFEIT || 15) * 1000, ONLINE_MS = 330000;   // presence is written every 4 min
  const S = () => TCS.state;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const ms = t => t && t.toMillis ? t.toMillis() : 0;
  const err = e => ({ ok: false, error: e });
  const sfx = n => { try { TCS.audio.play(n); } catch(e){} };
  const icon = k => (TCS.ui && TCS.ui.ICONS && TCS.ui.ICONS[k === 'acorns' ? 'acorn' : 'log']) || '';
  const unit = (k, n) => k === 'acorns' ? (n === 1 ? 'acorn' : 'acorns') : 'logs';
  const bal = k => { const d = S().data; return k === 'acorns' ? d.acorns : d.wood; };
  const parseAmount = v => {
    v = String(v || '').trim().toLowerCase().replace(/[,\s]/g, '');
    const m = v.match(/^(\d*\.?\d+(?:e\d+)?)([a-z]*)$/); if (!m) return NaN;
    const suf = { '': 1, k: 1e3, m: 1e6, b: 1e9, t: 1e12, qa: 1e15, qi: 1e18, sx: 1e21, sp: 1e24, oc: 1e27, no: 1e30, dc: 1e33 }[m[2]];
    return suf ? Math.floor(parseFloat(m[1]) * suf) : NaN;
  };
  FR.parseAmount = parseAmount;
  // my look for the opponent's vignette: stage (speciesIndex % 8) + equipped cosmetic ids 'hat|face|boots'
  const look = DV.look;
  FR.look = look;
  FR.writePresence = () => writePresence();

  let me = null, unsubs = [], presTimer = null, botTimer = null, ui = null;
  const dref = id => F.doc(db, 'duels', id);

  /* ---------- lifecycle ---------- */
  function start(){
    stop();
    me = C.uid; FR.active = true;
    const L = (q, fn) => unsubs.push(F.onSnapshot(q, fn, e => console.warn('friends listener', e)));
    L(F.collection(db, 'friends', me, 'list'), qs => {
      const next = {};
      qs.forEach(d => { const o = FR.friends[d.id] || {}; next[d.id] = Object.assign(o, { uid: d.id, username: d.data().username }); });
      FR.friends = next; addBots(); refreshPresence(); render();
    });
    L(F.query(F.collection(db, 'friendReqs'), F.where('to', '==', me)), qs => {
      const next = {}; qs.forEach(d => { const r = d.data(); next[r.from] = { uid: r.from, username: r.fromName }; });
      const fresh = Object.keys(next).some(k => !FR.incoming[k]);
      FR.incoming = next; render();
      if (fresh) sfx('toast');
    });
    const onDuels = qs => qs.docChanges().forEach(ch => {
      const id = ch.doc.id;
      if (ch.type === 'removed'){ delete FR.duels[id]; renderCards(); return; }
      FR.duels[id] = Object.assign(ch.doc.data({ serverTimestamps: 'estimate' }), { id });
      if (!ch.doc.metadata.hasPendingWrites) process(FR.duels[id]);   // only act on server-confirmed state
    });
    L(F.query(F.collection(db, 'duels'), F.where('a', '==', me)), onDuels);
    L(F.query(F.collection(db, 'duels'), F.where('b', '==', me)), onDuels);
    writePresence();
    // Firestore free tier: presence written every 4 min; friends' presence read only while the friends list or raid menu is open
    let pt = 0;
    presTimer = setInterval(() => { if (++pt % 4 === 0) writePresence(); if (ui && !ui.panel.hidden) refreshPresence(); sweep(); }, 60000);
    loadBots(); botTimer = setInterval(botTick, 3000); settleBotDuel();
    render();
  }
  function stop(){
    if (FR.live) endLive(true);
    unsubs.forEach(u => { try { u(); } catch(e){} }); unsubs = [];
    if (presTimer){ clearInterval(presTimer); presTimer = null; }
    if (botTimer){ clearInterval(botTimer); botTimer = null; }
    // withdraw my own unanswered challenges
    Object.values(FR.duels).forEach(d => { if (d.a === me && d.status === 'pending') F.updateDoc(dref(d.id), { status: 'cancelled' }).catch(() => {}); });
    FR.active = false; FR.friends = {}; FR.incoming = {}; FR.duels = {}; me = null;
    close(); render(); renderCards();
  }
  bus.on('load', e => { if (C.uid && e && e.profile && e.profile.username === C.username && db) start(); });
  bus.on('unload', stop);
  bus.on('logout', stop);

  /* ---------- presence ---------- */
  function writePresence(){
    if (!FR.active || !S().loaded) return Promise.resolve();
    const d = S().data;
    return F.setDoc(F.doc(db, 'presence', me), { username: C.username, lastSeen: F.serverTimestamp(), wood: Math.floor(d.wood) || 0, acorns: Math.floor(d.acorns) || 0 }).catch(() => {});
  }
  async function presenceOf(uid){
    try { const s = await F.getDoc(F.doc(db, 'presence', uid)); return s.exists() ? s.data() : null; } catch(e){ return null; }
  }
  FR.refreshPresence = () => refreshPresence();
  const presAt = {};
  function refreshPresence(){
    const now = Date.now();
    Object.keys(FR.friends).filter(uid => !isBotUid(uid) && !(now - (presAt[uid] || 0) < 45000)).forEach(uid => { presAt[uid] = now; presenceOf(uid).then(p => {
      const f = FR.friends[uid]; if (!f) return;
      const on = !!p && Date.now() - ms(p.lastSeen) < ONLINE_MS;
      if (f.online !== on){ f.online = on; render(); }
    }); });
  }

  /* ---------- friends ---------- */
  // leaderboard players (bots) aren't real accounts: a request to one looks sent (and stays pending forever)
  function botRequest(lower){
    const LB = TCS.leaderboard;
    const mmBot = TCS.mmBots && TCS.mmBots.isBot(lower);   // matchmaking opponents (js/matchmaking.js) too
    if (!mmBot && (!LB || !LB.isBot || !LB.isBot(lower))) return err('No such player');
    if (!mmBot) return lbBotRequest(lower);
    const key = 'tcs_botreq_' + me, sent = TCS.store.getJSON(key, []);
    const list = Array.isArray(sent) ? sent : [];
    if (list.indexOf(lower) >= 0) return err('Already sent');
    list.push(lower); TCS.store.setJSON(key, list.slice(-200));
    return { ok: true, sent: true };
  }
  FR.request = async function(name){
    if (!FR.active) return err('Offline');
    const lower = String(name || '').trim().toLowerCase();
    if (!/^[a-z0-9_]{3,16}$/.test(lower)) return err('Enter a username');
    if (lower === String(C.username).toLowerCase()) return err("That's you!");
    let to;
    try {
      const s = await F.getDoc(F.doc(db, 'usernames', lower));
      if (!s.exists()) return botRequest(lower);
      to = s.data().uid;
    }
    catch(e){ return err('Offline'); }
    if (FR.friends[to]) return err('Already friends');
    if (FR.incoming[to]) return FR.accept(to);
    try {
      const ref = F.doc(db, 'friendReqs', me + '_' + to);
      if ((await F.getDoc(ref)).exists()) return err('Already sent');
      await F.setDoc(ref, { from: me, to, fromName: C.username, at: F.serverTimestamp() });
      return { ok: true, sent: true };
    } catch(e){ return err('Could not send'); }
  };
  FR.accept = async function(from){
    const r = FR.incoming[from]; if (!r) return err('No request');
    try {
      const b = F.writeBatch(db);
      b.set(F.doc(db, 'friends', me, 'list', from), { uid: from, username: r.username, at: F.serverTimestamp() });
      b.set(F.doc(db, 'friends', from, 'list', me), { uid: me, username: C.username, at: F.serverTimestamp() });
      b.delete(F.doc(db, 'friendReqs', from + '_' + me));
      // out of database quota: the write never settles (it is retried for hours), so say so instead of doing nothing
      if (!await Promise.race([b.commit().then(() => true), new Promise(r => setTimeout(r, 8000))])) return err('Servers are full - try again later');
      return { ok: true, accepted: true };
    } catch(e){ console.warn(e); return err('Could not accept'); }
  };
  FR.decline = function(from){ return F.deleteDoc(F.doc(db, 'friendReqs', from + '_' + me)).then(() => ({ ok: true }), () => err('Failed')); };
  FR.remove = async function(uid){
    if (isBotUid(uid)) return removeBot(uid);
    try {
      await Promise.all([F.deleteDoc(F.doc(db, 'friends', me, 'list', uid)), F.deleteDoc(F.doc(db, 'friends', uid, 'list', me))]);
      return { ok: true };
    } catch(e){ return err('Failed'); }
  };

  /* ---------- leaderboard bot friends (client-side only, never in Firestore) ----------
     A request to a leaderboard bot looks sent; ~12% accept after 30 s..10 min (decided at send), the rest stay pending forever.
     Stored per account: localStorage 'tcs_botfr_<uid>' + S.data.botFriends (syncs with the cloud save), merged per entry by newest t.
     entry {n: name, s: sentAt, a: acceptAt (0 = never), ok: accepted, t: last change, rm: removed}. Friend uid = 'bot:<lower>'.
     Online = LB.botOnline (inside the bot's daily play session). Duels: wager like friends, the bot accepts after 1.5-4 s and races
     with a matchmaking plan (TCS.mm.plan); payout +/- the wager, 'duelResult' {bot:true}. Bots never chat. */
  const BOT_ACCEPT = 0.12;
  FR._botAccept = null;     // test hooks: accept chance override (1 = always), accept delay ms, duel accept delay ms, bot cps
  FR._botDelay = null; FR._botDuelDelay = null; FR._botCps = null;
  const isBotUid = uid => String(uid || '').indexOf('bot:') === 0;
  const botKey = () => 'tcs_botfr_' + me;
  let bots = {};
  function mergeInto(dst, src){
    if (!src || typeof src !== 'object') return;
    Object.keys(src).forEach(k => { const e = src[k]; if (!e || typeof e !== 'object' || !e.n) return; if (!dst[k] || (+e.t || 0) > (+dst[k].t || 0)) dst[k] = Object.assign({}, e); });
  }
  function loadBots(){
    bots = {};
    mergeInto(bots, TCS.store.getJSON(botKey(), {}));
    if (S().loaded) mergeInto(bots, S().data.botFriends);
    // players renamed or removed from the leaderboard pool (e.g. the Nov 30 rename): drop quietly
    const LB = TCS.leaderboard;
    if (LB && LB.isBot) Object.keys(bots).forEach(k => { if (!LB.isBot(k)) delete bots[k]; else bots[k].n = LB.botName(k); });
    saveBots(true); botTick();
  }
  function saveBots(quiet){
    if (!me) return;
    TCS.store.setJSON(botKey(), bots);
    if (S().loaded){ S().data.botFriends = JSON.parse(JSON.stringify(bots)); if (!quiet) S().save(); }
  }
  const botOn = f => !!(TCS.leaderboard && TCS.leaderboard.botOnline && TCS.leaderboard.botOnline(f.username));
  function addBots(){
    Object.keys(FR.friends).forEach(k => { const e = bots[k.slice(4)]; if (isBotUid(k) && !(e && e.ok && !e.rm)) delete FR.friends[k]; });
    Object.keys(bots).forEach(k => {
      const e = bots[k]; if (!e.ok || e.rm) return;
      const uid = 'bot:' + k, f = FR.friends[uid] || (FR.friends[uid] = { uid, username: e.n, bot: true });
      f.online = botOn(f);
    });
  }
  const botSig = () => Object.values(FR.friends).filter(f => f.bot).map(f => f.uid + f.online).join(',');
  function botTick(){
    if (!FR.active) return;
    const now = Date.now(); let changed = false;
    Object.keys(bots).forEach(k => {
      const e = bots[k];
      if (!e.ok && !e.rm && e.a && now >= e.a){ e.ok = true; e.t = now; changed = true; toast('<b>' + esc(e.n) + '</b> accepted your friend request'); sfx('toast'); }
    });
    if (changed) saveBots();
    const before = botSig();
    addBots();
    if (changed || before !== botSig()) render();
  }
  FR._botTick = () => botTick();
  function lbBotRequest(lower){
    const e = bots[lower];
    if (e && !e.rm) return err(e.ok ? 'Already friends' : 'Already sent');
    const now = Date.now(), yes = Math.random() < (FR._botAccept != null ? FR._botAccept : BOT_ACCEPT);
    const delay = FR._botDelay != null ? FR._botDelay : 30000 + Math.random() * 570000;
    bots[lower] = { n: TCS.leaderboard.botName(lower), s: now, a: yes ? now + delay : 0, ok: false, t: now };
    saveBots();
    if (yes) setTimeout(botTick, delay + 50);
    return { ok: true, sent: true };
  }
  function removeBot(uid){
    const e = bots[uid.slice(4)];
    if (e){ e.rm = true; e.ok = false; e.a = 0; e.t = Date.now(); saveBots(); }
    delete FR.friends[uid]; render();
    return Promise.resolve({ ok: true });
  }
  // bot speed, seeded by bot id: ~10% 'slow', the rest streak-band, top-skill ones sometimes 'fast'
  function botStyle(name){
    const LB = TCS.leaderboard, n = LB.botName(name), b = LB.bots.find(x => x.name === n);
    const r = k => { let a = (Math.imul(b.i + 1, 2654435761) + k) >>> 0; a ^= a >>> 15; a = Math.imul(a, 0x2c1b3c6d); a ^= a >>> 12; a = Math.imul(a, 0x297a2d39); a ^= a >>> 15; return (a >>> 0) / 4294967296; };
    const s = b.skill, u = r(1);
    const style = r(5) < 0.01 ? 'insane' : r(4) < 0.1 ? 'slow' : s >= 0.85 && u < 0.5 ? 'fast' : 'streak';
    const rate = style === 'insane' ? 72 + 6 * r(2) : style === 'fast' ? 30 + 15 * r(2) : 4 + 5 * Math.min(1, Math.max(0, (s - 0.35) / 0.3));
    return { name: n, style, rate, skill: Math.max(-1, Math.min(1, (s - 0.65) / 0.3 * 2 - 1)), stage: Math.floor(r(3) * 8), cos: '' };
  }
  FR._botStyle = botStyle;
  async function challengeBot(f, kind, amount){
    kind = kind === 'acorns' ? 'acorns' : 'logs';
    amount = typeof amount === 'string' ? parseAmount(amount) : Math.floor(amount);
    if (!(amount > 0)) return err('Enter an amount');
    if (bal(kind) < amount) return err('Not enough ' + unit(kind));
    if (busy() || FR._botPending || (TCS.mm && TCS.mm.state !== 'idle')) return err('Already in a duel');
    if (!botOn(f)) return err(f.username + ' is offline');
    FR._botPending = true;
    const wait = FR._botDuelDelay != null ? FR._botDuelDelay : 1500 + Math.random() * 2500;
    setTimeout(() => { FR._botPending = false; startBotDuel(f, kind, amount); }, wait);
    return { ok: true, bot: true };
  }
  function startBotDuel(f, kind, amount){
    if (!FR.active || busy() || bal(kind) < amount || TCS.duel || !S().loaded) return toast('Duel with ' + esc(f.username) + ' cancelled');
    const MM = TCS.mm, bot = botStyle(f.username);
    const keep = MM._test.cps; if (FR._botCps != null) MM._test.cps = FR._botCps;
    const P = MM.plan(bot, 0, Math.floor(Math.random() * 4294967296));
    MM._test.cps = keep;
    sfx('toast');
    const id = 'bot' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    S().data.botDuel = { id, kind, amount }; S().save();   // closing the tab mid-duel = a loss next load
    close();
    const L = FR.live = { id, bot: true, name: bot.name, style: bot.style, kind, amount, plan: P, recent: [], mine: 0, opp: 0, goAt: performance.now() + CD, introAge: 0, done: false, paid: false,
      meName: C.username || 'You', opName: bot.name, wagerHtml: U.fmt(amount) + ' <i class="dc-ic">' + icon(kind) + '</i>',
      me: look(), op: { stage: bot.stage, cos: bot.cos }, onChop: () => FR.chop(), onClose: () => liveClosed(L) };
    if (!DV.open(L)){ FR.live = null; delete S().data.botDuel; S().save(); return; }
    L.timer = setInterval(() => botDuelTick(L), 40);
  }
  function botDuelTick(L){
    if (FR.live !== L || L.done) return;
    const now = performance.now();
    if (now >= L.goAt){
      const want = L.plan.want((now - L.goAt) / 1000);
      L.recent = L.recent.filter(x => now - x < 1000);
      let add = 0;
      while (L.opp + add < Math.min(want, HP) && L.recent.length < L.plan.max){ L.recent.push(now); add++; }
      if (add > 0){ L.opp += add; DV.opChop(add); if (L.opp >= HP){ DV.fall('op'); botFinish(L, false); } }
    }
    DV.draw();
  }
  function botPay(won, kind, amount, id){
    const s = S(), data = s.data;
    let delta = amount;
    if (kind === 'acorns'){ if (won) data.acorns += delta; else { delta = Math.min(delta, data.acorns); data.acorns -= delta; } }
    else { if (won) data.wood += delta; else { delta = Math.min(delta, data.wood); data.wood = Math.max(0, data.wood - delta); } }
    if (won) data.duelWins = (data.duelWins || 0) + 1;
    delete data.botDuel;
    s.save();
    bus.emit('duelResult', { id, won, kind, amount, bot: true });
    try { Promise.resolve(C.flush()).catch(() => {}); } catch(e){}
    writePresence();
  }
  function botFinish(L, won){
    if (L.paid) return;
    L.paid = true; L.done = true; clearInterval(L.timer);
    const m = S().data.botDuel; if (!m || m.id !== L.id) return;
    botPay(won, L.kind, L.amount, L.id);
    const line = (won ? '+' : '−') + U.fmt(L.amount) + ' ' + unit(L.kind, L.amount);
    DV.result({ won, line, msg: (won ? 'You won ' : 'You lost ') + line });
  }
  function settleBotDuel(){
    if (!S().loaded) return;
    const m = S().data.botDuel;
    if (!m || typeof m !== 'object'){ delete S().data.botDuel; return; }
    botPay(false, m.kind, m.amount, m.id);
    setTimeout(() => toast('Left a duel: counted as a loss'), 1200);
  }

  /* ---------- duels: send / answer ---------- */
  const busy = () => Object.values(FR.duels).some(d => d.status === 'accepted' && !d.winner && !stale(d)) || !!FR.live;
  FR.challenge = async function(uid, kind, amount){
    const f = FR.friends[uid];
    if (!FR.active || !f) return err('Not a friend');
    if (f.bot) return challengeBot(f, kind, amount);
    kind = kind === 'acorns' ? 'acorns' : 'logs';
    amount = typeof amount === 'string' ? parseAmount(amount) : Math.floor(amount);
    if (!(amount > 0)) return err('Enter an amount');
    if (bal(kind) < amount) return err('Not enough ' + unit(kind));
    if (busy()) return err('Already in a duel');
    if (Object.values(FR.duels).some(d => d.a === me && d.b === uid && d.status === 'pending')) return err('Already challenged');
    const p = await presenceOf(uid);
    if (!p || (kind === 'acorns' ? p.acorns : p.wood) < amount) return err(f.username + " can't match that");
    await writePresence();
    try {
      const ref = await F.addDoc(F.collection(db, 'duels'), { a: me, b: uid, aName: C.username, bName: f.username, kind, amount,
        status: 'pending', createdAt: F.serverTimestamp(), startAt: null, ta: null, tb: null, pa: 0, pb: 0, winner: '', endAt: null, paidA: false, paidB: false,
        aStage: look().stage, aCos: look().cos });
      return { ok: true, id: ref.id };
    } catch(e){ console.warn(e); return err('Could not send'); }
  };
  FR.acceptDuel = async function(id){
    const d = FR.duels[id];
    if (!d || d.b !== me || d.status !== 'pending') return err('Gone');
    if (Date.now() - ms(d.createdAt) > EXPIRE) return err('Expired');
    if (bal(d.kind) < d.amount) return err('Not enough ' + unit(d.kind));
    if (busy()) return err('Already in a duel');
    const p = await presenceOf(d.a);
    if (!p || (d.kind === 'acorns' ? p.acorns : p.wood) < d.amount) return err(d.aName + " can't pay that now");
    await writePresence();
    try { const st = F.serverTimestamp(); const lk = look(); await F.updateDoc(dref(id), { status: 'accepted', startAt: st, ta: st, tb: st, bStage: lk.stage, bCos: lk.cos }); return { ok: true }; }
    catch(e){ console.warn(e); return err('Could not accept'); }
  };
  FR.declineDuel = id => F.updateDoc(dref(id), { status: 'declined' }).then(() => ({ ok: true }), () => err('Failed'));

  // react to every duel doc change
  function process(d){
    const now = Date.now(), mine = d.a === me;
    if (d.status === 'pending'){
      if (now - ms(d.createdAt) > EXPIRE + 5000) F.deleteDoc(dref(d.id)).catch(() => {});
    } else if (d.status === 'declined'){
      if (mine){ toast(esc(d.bName) + ' declined'); F.deleteDoc(dref(d.id)).catch(() => {}); }
    } else if (d.status === 'cancelled'){
      if (FR.live && FR.live.id === d.id){ endLive(true); toast('Duel cancelled'); }
      F.deleteDoc(dref(d.id)).catch(() => {});
    } else if (d.status === 'accepted'){
      if (stale(d)) return dropStale(d);
      if (!FR.live) enterLive(d);
      else if (FR.live.id === d.id) liveSnap(d);
    } else if (d.status === 'done'){
      if (FR.live && FR.live.id === d.id) liveSnap(d);
      payout(d);
    }
    renderCards(); render();
  }
  function sweep(){ Object.values(FR.duels).forEach(process); }
  // a duel still running STALE ms after it started (a player's tab froze, an old-format doc...) is called off: nobody pays,
  // both players are free again (firestore.rules lets either player cancel it after 3 min)
  const STALE = 180000;
  const dropped = {};   // duels called off on this device (the server couldn't be reached): never re-entered
  const stale = d => dropped[d.id] || (ms(d.startAt) > 0 && Date.now() - ms(d.startAt) > STALE);
  function dropBroken(L){ dropped[L.id] = true; endLive(true); toast('Lost connection - duel called off'); render(); }
  function dropStale(d){
    if (FR.live && FR.live.id === d.id){ endLive(true); toast('Duel called off - no logs lost'); }
    if (d._dropping) return; d._dropping = true;
    F.updateDoc(dref(d.id), { status: 'cancelled' }).catch(e => { d._dropping = false; console.warn('stale duel', e && e.code); });
  }

  /* ---------- payout (exactly once per player) ---------- */
  const paying = {};
  async function payout(d){
    const side = d.a === me ? 'A' : 'B', flag = 'paid' + side;
    if (d[flag] || paying[d.id] || !S().loaded){ if (d[flag] && FR.live && FR.live.id === d.id && !DV.resulting()) endLive(); return maybeDelete(d); }
    paying[d.id] = true;
    // pay from the server's copy only (never from a local, unconfirmed write)
    try { const snap = await F.getDocFromServer(dref(d.id)); if (!snap.exists() || snap.data().status !== 'done' || snap.data()[flag]){ paying[d.id] = false; return; } d = Object.assign(snap.data(), { id: d.id }); }
    catch(e){ paying[d.id] = false; return; }
    if (!S().loaded || C.uid !== me){ paying[d.id] = false; return; }
    const s = S(), data = s.data;
    const list = data.duelsPaid = Array.isArray(data.duelsPaid) ? data.duelsPaid : [];
    const won = d.winner === me;
    if (list.indexOf(d.id) < 0){
      let delta = d.amount;
      if (d.kind === 'acorns'){ if (won) data.acorns += delta; else { delta = Math.min(delta, data.acorns); data.acorns -= delta; } }
      else { if (won) data.wood += delta; else { delta = Math.min(delta, data.wood); data.wood = Math.max(0, data.wood - delta); } }
      if (won) data.duelWins = (data.duelWins || 0) + 1;   // inside the once-per-duel guard (leaderboard)
      list.push(d.id); if (list.length > 50) list.splice(0, list.length - 50);
      s.save();
      try { await C.flush(); } catch(e){}
      const msg = (won ? 'You won +' : 'You lost −') + U.fmt(d.amount) + ' ' + unit(d.kind, d.amount);
      bus.emit('duelResult', { id: d.id, won, kind: d.kind, amount: d.amount });
      if (FR.live && FR.live.id === d.id) showResult(msg, won); else toast(esc(msg));
      writePresence();
    }
    try { await F.updateDoc(dref(d.id), { [flag]: true }); } catch(e){ paying[d.id] = false; return; }
    d[flag] = true;
    if (FR.live && FR.live.id === d.id && !DV.resulting()) endLive();
    maybeDelete(d);
  }
  function maybeDelete(d){ if (d.status === 'done' && d.paidA && d.paidB) F.deleteDoc(dref(d.id)).catch(() => {}); }

  /* ---------- live duel (presentation: TCS.duelView above) ---------- */
  function enterLive(d){
    const side = d.a === me ? 'a' : 'b', o = side === 'a' ? 'b' : 'a';
    const now = performance.now(), since = Math.max(0, Date.now() - ms(d.startAt));
    const L = FR.live = { id: d.id, d, side, p: 'p' + side, t: 't' + side, opP: 'p' + o, ot: 't' + o,
      opName: side === 'a' ? d.bName : d.aName, kind: d.kind, amount: d.amount,
      mine: d['p' + side] || 0, sent: d['p' + side] || 0, opp: d['p' + o] || 0, oppT: ms(d['t' + o]), oppSeen: now,
      goAt: now + Math.max(0, CD - since), introAge: since, clicks: [], lastWrite: 0, finishing: false, lastForfeit: 0, done: false, fellAt: 0,
      meName: C.username || 'You', wagerHtml: U.fmt(d.amount) + ' <i class="dc-ic">' + icon(d.kind) + '</i>',
      me: look(), op: { stage: d[o + 'Stage'] | 0, cos: d[o + 'Cos'] || '' },   // missing on old docs -> default look
      onChop: () => FR.chop(), onClose: () => liveClosed(L) };
    close();
    if (!DV.open(L)){ FR.live = null; return; }
    // challenger: re-check my balance now that it's on (abort during the countdown if it's gone)
    if (side === 'a' && bal(d.kind) < d.amount) F.updateDoc(dref(d.id), { status: 'cancelled' }).catch(() => {});
    L.timer = setInterval(liveTick, 100);
    liveTick();
  }
  function liveSnap(d){
    const L = FR.live; L.d = d;
    if (d[L.opP] !== L.opp || ms(d[L.ot]) !== L.oppT){
      const n = d[L.opP] || 0, add = n - L.opp;
      L.opp = n; L.oppT = ms(d[L.ot]); L.oppSeen = performance.now();
      if (add > 0) DV.opChop(add);
      if (n >= HP) DV.fall('op');
    }
    if (d.status === 'done') L.done = true;
    DV.draw();
  }
  function liveTick(){
    const L = FR.live; if (!L || L.done) return;
    if (!L.bot && stale(L.d)) return dropStale(L.d);
    const now = performance.now();
    if (now >= L.goAt){
      if (L.mine !== L.sent ? now - L.lastWrite >= 600 : now - L.lastWrite >= 5000) writeProgress();
      // the server hasn't taken a single write for 20 s (no connection, or the game's daily database quota ran out): call it off here
      if (now - L.goAt > 20000 && now - Math.max(L.okAt || 0, L.goAt) > 20000) return dropBroken(L);
      if (now - L.oppSeen > FORFEIT && now - L.goAt > FORFEIT && now - L.lastForfeit > 2000){ L.lastForfeit = now; finish(); }
    }
    DV.draw();
  }
  function writeProgress(){
    const L = FR.live; L.lastWrite = performance.now(); const n = L.mine;
    F.updateDoc(dref(L.id), { [L.p]: n, [L.t]: F.serverTimestamp() }).then(() => { L.okAt = performance.now(); if (FR.live === L && L.sent < n) L.sent = n; }, () => {});
  }
  // the first finisher (or a forfeit claim) wins: one transaction, so exactly one winner is recorded
  function finish(){
    const L = FR.live; if (!L || L.finishing || L.done) return;
    L.finishing = true;
    const ref = dref(L.id), n = L.mine;
    F.runTransaction(db, async tx => {
      const s = await tx.get(ref);
      if (!s.exists() || s.data().status !== 'accepted') return false;
      tx.update(ref, { status: 'done', winner: me, endAt: F.serverTimestamp(), [L.p]: n, [L.t]: F.serverTimestamp() });
      return true;
    }).catch(e => { console.warn('duel finish', e && e.code); })
      .then(() => { L.finishing = false; if (FR.live === L && !L.done && L.mine >= HP) setTimeout(finish, 500); });
  }
  FR.chop = function(){
    const L = FR.live; if (!L || DV.L !== L || L.done || L.mine >= HP) return false;
    if (L.bot){ if (!DV.tryChop()) return false; if (L.mine >= HP) botFinish(L, true); return true; }
    if (!DV.tryChop()) return false;
    if (L.mine >= HP) finish();
    return true;
  };
  function liveClosed(L){
    clearInterval(L.timer);
    if (FR.live === L){ FR.live = null; render(); }
  }
  function endLive(silent){
    const L = FR.live; if (!L) return;
    clearInterval(L.timer); FR.live = null;
    if (DV.L === L) DV.close();
    if (!silent) render();
  }

  /* ---------- UI ---------- */
  const PEOPLE = '<svg viewBox="0 0 40 40"><g stroke="#1b1b1b" stroke-width="3" stroke-linejoin="round"><circle cx="14" cy="14" r="6" fill="#ffc83a"/><path d="M3 33c0-8 5-11 11-11s11 3 11 11z" fill="#5ec2ff"/><circle cx="27" cy="12" r="5" fill="#ff8fb1"/><path d="M24 20c7-1 13 3 13 11h-9" fill="#6fd043"/></g></svg>';
  function toast(html){ try { TCS.ui.toast(html, PEOPLE); } catch(e){} }
  function layer(){ return document.getElementById('ui-layer'); }
  function stopP(e){ e.stopPropagation(); }
  function buildUi(){
    if (ui || !layer()) return ui;
    const box = document.getElementById('outfit-btns') || layer();
    const btn = document.createElement('button');
    btn.className = 'outfit-btn friends-btn'; btn.title = 'Friends (F)'; btn.innerHTML = PEOPLE + '<i class="fr-dot"></i>';
    btn.addEventListener('click', e => { e.stopPropagation(); FR.toggle(); });
    btn.addEventListener('pointerdown', stopP);
    box.appendChild(btn);
    const panel = document.createElement('div');
    panel.id = 'friends-panel'; panel.className = 'card-panel'; panel.hidden = true;
    panel.innerHTML = '<input class="fr-add" maxlength="16" placeholder="ADD FRIEND" spellcheck="false" autocomplete="off"><div class="fr-msg outlined outlined-sm"></div><div class="fr-list"></div>';
    panel.addEventListener('pointerdown', stopP);
    layer().appendChild(panel);
    const cards = document.createElement('div'); cards.id = 'duel-cards'; cards.addEventListener('pointerdown', stopP);
    layer().appendChild(cards);
    ui = { btn, panel, cards, input: panel.querySelector('.fr-add'), msg: panel.querySelector('.fr-msg'), list: panel.querySelector('.fr-list') };
    ui.input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape') return close();
      if (e.key !== 'Enter') return;
      const v = ui.input.value; say('...');
      FR.request(v).then(r => { say(r.ok ? (r.accepted ? 'Friends!' : 'Request sent') : r.error); if (r.ok) ui.input.value = ''; });
    });
    ui.list.addEventListener('click', onListClick);
    return ui;
  }
  function say(t){ if (ui){ ui.msg.textContent = t || ''; clearTimeout(say.t); if (t && t !== '...') say.t = setTimeout(() => { ui.msg.textContent = ''; }, 3500); } }
  let editing = null; // uid of the row showing the wager input
  function render(){
    if (!buildUi()) return;
    const vis = FR.active && S().loaded;
    ui.btn.style.display = vis ? '' : 'none';
    const pend = Object.keys(FR.incoming).length + Object.values(FR.duels).filter(incomingDuel).length;
    ui.btn.classList.toggle('dot', vis && pend > 0);
    if (!vis){ ui.panel.hidden = true; return; }
    if (ui.panel.hidden || editing) return;
    const req = Object.values(FR.incoming).map(r => '<div class="fr-row req" data-uid="' + esc(r.uid) + '"><span class="fr-name">' + esc(r.username) + '</span>' +
      '<button class="fr-ic ok" data-act="acc" title="Accept">✓</button><button class="fr-ic no" data-act="dec" title="Decline">✕</button></div>').join('');
    const fr = Object.values(FR.friends).sort((a, b) => (!!b.online - !!a.online) || a.username.localeCompare(b.username)).map(f =>
      '<div class="fr-row' + (f.bot ? ' bot' : '') + '" data-uid="' + esc(f.uid) + '"><i class="fr-on' + (f.online ? ' on' : '') + '"></i><span class="fr-name">' + esc(f.username) + '</span>' +
      '<button class="fr-x" data-act="rm" title="Remove friend">×</button><button class="fr-ic duel" data-act="duel" title="Challenge">⚔</button></div>').join('');
    ui.list.innerHTML = req + fr;
    ui.list.querySelectorAll('.fr-row:not(.req)').forEach(row => {   // long-press reveals the tiny remove ×
      let t = null;
      row.addEventListener('pointerdown', () => { t = setTimeout(() => row.classList.add('show-x'), 550); });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => row.addEventListener(ev, () => clearTimeout(t)));
    });
  }
  function onListClick(e){
    const b = e.target.closest('button'); if (!b) return;
    const row = b.closest('.fr-row'), uid = row && row.dataset.uid, act = b.dataset.act;
    sfx('click');
    if (act === 'acc') FR.accept(uid).then(r => say(r.ok ? 'Friends!' : r.error));
    else if (act === 'dec') FR.decline(uid);
    else if (act === 'rm') FR.remove(uid);
    else if (act === 'duel'){ const f = FR.friends[uid]; if (f && f.bot && !botOn(f)) say(f.username + ' is offline'); else wagerRow(row, uid); }
    else if (act === 'kind'){ row._kind = row._kind === 'acorns' ? 'logs' : 'acorns'; b.innerHTML = icon(row._kind); b.title = row._kind; row.querySelector('input').focus(); }
  }
  function wagerRow(row, uid){
    editing = uid; row._kind = 'logs'; row.classList.add('wager');
    row.innerHTML = '<span class="fr-name">' + esc(FR.friends[uid].username) + '</span><input class="fr-amt" placeholder="AMOUNT" maxlength="12" spellcheck="false" autocomplete="off">' +
      '<button class="fr-ic kind" data-act="kind" title="logs">' + icon('logs') + '</button>';
    const inp = row.querySelector('input'); inp.focus();
    const done = () => { editing = null; render(); };
    inp.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape') return done();
      if (e.key !== 'Enter') return;
      say('...');
      FR.challenge(uid, row._kind, inp.value).then(r => { say(r.ok ? 'Challenge sent' : r.error); if (r.ok) done(); });
    });
    inp.addEventListener('blur', () => setTimeout(() => { if (editing === uid && !row.contains(document.activeElement)) done(); }, 150));
  }
  const incomingDuel = d => d.b === me && d.status === 'pending' && Date.now() - ms(d.createdAt) < EXPIRE;
  function renderCards(){
    if (!buildUi()) return;
    const list = FR.active ? Object.values(FR.duels).filter(incomingDuel) : [];
    const key = list.map(d => d.id).join(',');
    if (ui.cards._k === key) return; ui.cards._k = key;
    ui.cards.innerHTML = list.map(d => '<div class="duel-card card-panel" data-id="' + esc(d.id) + '"><span class="dc-txt outlined outlined-sm">⚔ ' + esc(d.aName) +
      ' <b>' + U.fmt(d.amount) + '</b></span><i class="dc-ic">' + icon(d.kind) + '</i>' +
      '<button class="fr-ic ok" data-act="acc">✓</button><button class="fr-ic no" data-act="dec">✕</button></div>').join('');
    if (list.length) sfx('toast');
    ui.cards.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      const id = b.closest('.duel-card').dataset.id;
      if (b.dataset.act === 'acc') FR.acceptDuel(id).then(r => { if (!r.ok) toast(esc(r.error)); });
      else FR.declineDuel(id);
    };
  }
  setInterval(() => { if (FR.active && ui && ui.cards._k) { ui.cards._k = null; renderCards(); render(); } }, 5000); // expire old cards

  FR.open = function(){ if (!FR.active || FR.live || !buildUi()) return; ui.panel.hidden = false; editing = null; render(); refreshPresence(); setTimeout(() => ui.input.focus(), 0); };
  function close(){ if (ui){ ui.panel.hidden = true; editing = null; if (ui.panel.contains(document.activeElement)) document.activeElement.blur(); } }
  FR.close = close;
  FR.toggle = () => (ui && !ui.panel.hidden ? close() : FR.open());
  bus.on('menuOpen', close);

  // friend duel result -> shared winner outro (TCS.duelView.result); forfeit = the winner never reached DUEL_HP
  function showResult(msg, won){
    const L = FR.live; if (!L || DV.L !== L) return toast(esc(msg));
    clearInterval(L.timer);
    const forfeit = (won ? L.mine : L.opp) < HP;
    DV.result({ won, forfeit, msg, line: (won ? '+' : '−') + U.fmt(L.amount) + ' ' + unit(L.kind, L.amount) });
  }
  window.addEventListener('keydown', e => {
    if (e.code !== 'KeyF' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (!FR.active || !S().loaded || window.__fxCine || (TCS.scene && TCS.scene.mode !== 'play')) return;
    e.preventDefault(); FR.toggle();
  });
  bus.on('ready', () => { buildUi(); render(); });
})();
