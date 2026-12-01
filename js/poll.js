/* poll.js — admin polls (TCS.poll). Shiv starts a poll from Settings > Admin (POLL, under ANNOUNCE); every open game shows it.
   Cloud: meta/poll = {id, q (1-100 chars), opts (2-4 strings, 1-40 chars), at, by, ends} written only by Shiv;
          polls/{id}/votes/{uid} = {opt, at}: one vote per signed-in account, only while the poll is open (firestore.rules).
          Results = count queries per option (getCountFromServer), refreshed every RESULTS_MS while shown.
   Local mode (?local): meta in localStorage 'tcs_poll', votes in 'tcs_poll_votes' (for tests / offline).
   Player card #poll-card (top centre, title menu too): question + option buttons; after voting, live % bars. Closing it (✕) or voting
   is remembered per device (localStorage tcs_poll_<id>).
   API: start(q, opts, minutes) -> Promise<bool>, end(), vote(i) -> Promise<bool>, results() -> Promise<number[]>, current() */
(function(){
  const TCS = window.TCS, bus = TCS.bus;
  const RESULTS_MS = 8000, MAXQ = 100, MAXO = 40;
  const store = TCS.store;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const S = () => TCS.state;
  let F = null, db = null, poll = null, card = null, resT = 0, counts = null, real = null, unPoll = null;
  const cloud = () => !!(TCS.cloud && TCS.cloud.active && TCS.fb);
  const open = p => !!p && Date.now() < p.ends;
  const mineKey = p => 'tcs_poll_' + p.id;
  const myVote = p => { const v = store.get(mineKey(p)); return v && v[0] === 'v' ? +v.slice(1) : null; };
  const clean = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const chatClean = s => (TCS.chat && TCS.chat.clean) ? TCS.chat.clean(s) : s;

  /* ---------- crowd: everyone else playing votes too ----------
     crowd(p, now) -> votes per option on top of the real ones. Same on every client (pure function of poll id, options and time):
     a few thousand votes per poll that pour in fast at the start then level off, never go down, freeze when the poll ends.
     Most go to the positive-sounding answer(s), a minority to the negative one(s); with no clear sentiment the first answer leads. */
  const hs = (str, k) => { let h = 2166136261 ^ k; for (let i = 0; i < str.length; i++){ h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; return (h >>> 0) / 4294967296; };
  const POS = /\b(yes|yeah|yep|yup|ya|sure|love|like|good|great|awesome|amazing|cool|nice|keep|add|more|definitely|absolutely|of course|best|fun|want|please|totally|yay|ofc)\b|👍|❤|😍|🔥/i;
  const NEG = /\b(no|nope|nah|not|don'?t|dont|hate|bad|worse|worst|remove|less|never|boring|trash|stop|delete|dislike|meh)\b|👎|💩/i;
  function sentiment(o){ const t = String(o); return NEG.test(t) ? -1 : POS.test(t) ? 1 : 0; }
  function crowd(p, now){
    if (now == null) now = Date.now();
    if (!p || !p.opts || !p.at) return p && p.opts ? p.opts.map(() => 0) : [];
    const key = p.id + '|' + p.opts.join('|');
    const sent = p.opts.map(sentiment), anyPos = sent.some(x => x > 0), anyNeg = sent.some(x => x < 0);
    const w = p.opts.map((o, i) => {
      const r = hs(key, 10 + i), s = sent[i];
      if (s > 0) return 6 + 3 * r;                               // positive answers: the big majority
      if (s < 0) return 0.6 + 0.9 * r;                           // negative answers: some
      if (!anyPos && !anyNeg) return i === 0 ? 5 + 2 * r : 1.2 + 2.3 * r;   // no sentiment: first answer leads, the rest spread out
      return 1.2 + 1.8 * r;                                      // neutral beside positive/negative ones
    });
    const W = w.reduce((a, b) => a + b, 0);
    const dur = Math.max(60000, (p.ends || p.at + 1800000) - p.at), mins = dur / 60000;
    const N = (1700 + 2600 * hs(key, 1)) * Math.min(1, 0.4 + 0.6 * mins / 30);   // ~1-4k voters
    const tau = Math.min(40, Math.max(1.5, mins * 0.3)) * 60000;
    const t = Math.max(0, Math.min(now, p.ends || now) - p.at);
    return w.map((x, i) => { const k = 0.85 + 0.3 * hs(key, 30 + i); return Math.floor(N * x / W * (1 - Math.exp(-t * k / tau))); });
  }
  const withCrowd = (p, n) => { const c = crowd(p, Date.now()); return n.map((x, i) => x + (c[i] || 0)); };

  /* ---------- data ---------- */
  function setPoll(p){ poll = p; counts = null; real = null; render(); adminRender(); }
  function listen(){
    try { F = TCS.fb.F; db = F.getFirestore(TCS.fb.app); } catch(e){ return; }
    unPoll = F.onSnapshot(F.doc(db, 'meta', 'poll'), snap => {
      if (!snap.exists()){ setPoll(null); return; }
      const d = snap.data({ serverTimestamps: 'estimate' });
      const ms = t => t && t.toMillis ? t.toMillis() : 0;
      setPoll({ id: String(d.id), q: String(d.q || ''), opts: (d.opts || []).map(String).slice(0, 4), at: ms(d.at), ends: ms(d.ends) });
    }, e => console.warn('poll listener', e && e.code));
  }
  function readLocal(){ const p = store.getJSON('tcs_poll', null); setPoll(p && p.id ? p : null); }
  async function results(){
    const p = poll; if (!p) return null;
    if (!cloud()){ const v = store.getJSON('tcs_poll_votes', {})[p.id] || []; return p.opts.map((_, i) => v[i] || 0); }
    if (!TCS.cloud.uid) return null;   // counting votes needs a signed-in account (firestore.rules)
    try {
      const col = F.collection(db, 'polls', p.id, 'votes');
      const n = await Promise.all(p.opts.map((_, i) => F.getCountFromServer(F.query(col, F.where('opt', '==', i))).then(s => s.data().count)));
      return n;
    } catch(e){ console.warn('poll results', e && e.code); return null; }
  }
  async function vote(i){
    const p = poll; if (!open(p) || myVote(p) !== null || !(i >= 0 && i < p.opts.length)) return false;
    if (cloud()){
      if (!TCS.cloud.uid) return false;
      try { await F.setDoc(F.doc(db, 'polls', p.id, 'votes', TCS.cloud.uid), { opt: i, at: F.serverTimestamp() }); }
      catch(e){ console.warn('poll vote', e && e.code); if (e && e.code === 'permission-denied') store.set(mineKey(p), 'x'); return false; }   // already voted on another device
    } else {
      const all = store.getJSON('tcs_poll_votes', {}), v = all[p.id] || (all[p.id] = []); v[i] = (v[i] || 0) + 1; store.setJSON('tcs_poll_votes', all);
    }
    store.set(mineKey(p), 'v' + i);
    try { TCS.audio.play('buy'); } catch(e){}
    refreshCounts(true);
    return true;
  }
  // admin
  async function start(q, opts, minutes){
    q = clean(q, MAXQ); opts = (opts || []).map(o => clean(o, MAXO)).filter(Boolean).slice(0, 4);
    if (!q || opts.length < 2 || !S().isAdmin || !S().isAdmin()) return false;
    const mins = Math.max(1, Math.min(1440, +minutes || 30)), id = 'p' + Date.now().toString(36);
    if (cloud()){
      try { await F.setDoc(F.doc(db, 'meta', 'poll'), { id, q, opts, at: F.serverTimestamp(), by: TCS.cloud.uid, ends: F.Timestamp.fromMillis(Date.now() + mins * 60000) }); return true; }
      catch(e){ console.warn('poll start', e && e.code); return false; }
    }
    store.setJSON('tcs_poll', { id, q, opts, at: Date.now(), ends: Date.now() + mins * 60000 }); readLocal(); return true;
  }
  async function end(){
    if (!poll || !S().isAdmin || !S().isAdmin()) return false;
    if (cloud()){
      try { await F.setDoc(F.doc(db, 'meta', 'poll'), { id: poll.id, q: poll.q, opts: poll.opts, at: F.serverTimestamp(), by: TCS.cloud.uid, ends: F.Timestamp.fromMillis(Date.now() + 1000) }); return true; }
      catch(e){ console.warn('poll end', e && e.code); return false; }
    }
    const p = Object.assign({}, poll, { ends: Date.now() - 1 }); store.setJSON('tcs_poll', p); readLocal(); return true;
  }

  /* ---------- player card ---------- */
  const ICON = '<svg viewBox="0 0 40 40"><g stroke="#1b1b1b" stroke-width="3" stroke-linejoin="round"><rect x="6" y="6" width="28" height="28" rx="5" fill="#fff"/><rect x="11" y="20" width="5" height="9" fill="#5ec2ff"/><rect x="18" y="13" width="5" height="16" fill="#ffc83a"/><rect x="25" y="17" width="5" height="12" fill="#ff7ae0"/></g></svg>';
  const left = p => { const s = Math.max(0, Math.round((p.ends - Date.now()) / 1000)); return s >= 3600 ? Math.floor(s / 3600) + 'h ' + Math.floor(s / 60) % 60 + 'm' : s >= 60 ? Math.floor(s / 60) + 'm' : s + 's'; };
  function shouldShow(){
    const p = poll; if (!open(p)) return false;
    const v = store.get(mineKey(p));
    if (v === 'x') return false;
    if (v && v[0] === 'v' && card && card._doneAt && Date.now() - card._doneAt > 12000) return false;   // results stay up a while after voting
    if (v && v[0] === 'v' && !card) return false;
    return !TCS.duel;
  }
  function render(){
    if (!shouldShow()){ if (card){ card.remove(); card = null; } return; }
    const p = poll, mine = myVote(p);
    if (!card){
      card = document.createElement('div'); card.id = 'poll-card'; card.className = 'card-panel';
      card.addEventListener('pointerdown', e => e.stopPropagation());
      card.addEventListener('click', e => {
        e.stopPropagation();
        if (e.target.closest('.pl-x')){ if (myVote(poll) === null) store.set(mineKey(poll), 'x'); card.remove(); card = null; return; }
        const b = e.target.closest('.pl-opt[data-i]'); if (!b || myVote(poll) !== null) return;
        if (cloud() && !TCS.cloud.uid){ const m = card.querySelector('.pl-msg'); if (m) m.textContent = 'Log in to vote'; return; }
        vote(+b.dataset.i).then(ok => { if (ok && card){ card._doneAt = Date.now(); render(); } });
      });
      (document.getElementById('ui-layer') || document.body).appendChild(card);
      try { TCS.audio.play('toast'); } catch(e){}
    }
    const total = counts ? counts.reduce((a, b) => a + b, 0) : 0;
    card.innerHTML = '<div class="pl-head"><span class="pl-ic">' + ICON + '</span><b class="outlined outlined-sm">POLL</b><span class="pl-left">' + left(p) + ' left</span><button class="pl-x" title="Close">✕</button></div>' +
      '<div class="pl-q">' + esc(chatClean(p.q)) + '</div>' +
      p.opts.map((o, i) => {
        if (mine === null) return '<button class="pl-opt" data-i="' + i + '">' + esc(chatClean(o)) + '</button>';
        const n = counts ? counts[i] || 0 : 0, pct = total ? Math.round(100 * n / total) : 0;
        return '<div class="pl-opt res' + (i === mine ? ' mine' : '') + '"><b style="width:' + pct + '%"></b><span>' + esc(chatClean(o)) + '</span><em>' + pct + '%</em></div>';
      }).join('') +
      '<div class="pl-msg">' + (mine !== null ? (counts ? total + (total === 1 ? ' vote' : ' votes') + ' · thanks for voting!' : 'Thanks for voting!') : '') + '</div>';
  }
  async function refreshCounts(force){
    if (!poll || !((card && myVote(poll) !== null) || (abox && abox.isConnected))) return;   // counts are only shown after voting, or in the admin panel
    if (!force && Date.now() - resT < RESULTS_MS) return;
    resT = Date.now();
    const n = await results(); if (n){ real = n; counts = withCrowd(poll, n); render(); adminRender(); }
  }

  /* ---------- admin panel (Settings > Admin, under ANNOUNCE) ---------- */
  let abox = null;
  function adminVisible(){ const p = document.querySelector('.panel-settings'), h = p && p.querySelector('.admin-box'); return !!(h && !h.hidden && p.offsetParent && abox && abox.isConnected); }
  function ensureAdmin(){
    const host = document.querySelector('.panel-settings .admin-box');
    if (!host || !(S().isAdmin && S().isAdmin())) return null;
    if (abox && abox.isConnected) return abox;
    abox = document.createElement('div'); abox.className = 'adm-poll';
    abox.innerHTML = '<div class="sec-title outlined">POLL</div>' +
      '<input class="poll-q" maxlength="' + MAXQ + '" placeholder="QUESTION" spellcheck="true">' +
      [1, 2, 3, 4].map(i => '<input class="poll-o" maxlength="' + MAXO + '" placeholder="OPTION ' + i + (i > 2 ? ' (OPTIONAL)' : '') + '">').join('') +
      '<div class="adm-row"><select class="poll-dur"><option value="5">5 MIN</option><option value="30" selected>30 MIN</option><option value="120">2 HOURS</option><option value="1440">24 HOURS</option></select>' +
      '<button class="btn b-poll">START POLL</button></div><div class="poll-res"></div><div class="poll-msg outlined outlined-sm"></div>';
    abox.querySelectorAll('input').forEach(i => i.addEventListener('keydown', e => e.stopPropagation()));
    abox.querySelector('.b-poll').addEventListener('click', () => {
      const msg = abox.querySelector('.poll-msg'), q = abox.querySelector('.poll-q').value, opts = [...abox.querySelectorAll('.poll-o')].map(i => i.value);
      if (!q.trim()){ msg.textContent = 'TYPE A QUESTION'; return; }
      if (opts.filter(o => o.trim()).length < 2){ msg.textContent = 'NEED AT LEAST 2 OPTIONS'; return; }
      msg.textContent = 'STARTING...';
      start(q, opts, abox.querySelector('.poll-dur').value).then(ok => {
        msg.textContent = ok ? 'POLL STARTED' : 'FAILED';
        if (ok){ abox.querySelector('.poll-q').value = ''; abox.querySelectorAll('.poll-o').forEach(i => i.value = ''); }
      });
    });
    abox.addEventListener('click', e => { if (e.target.closest('.b-pollend')) end().then(ok => { abox.querySelector('.poll-msg').textContent = ok ? 'POLL ENDED' : 'FAILED'; }); });
    const ann = host.querySelector('.ann-msg');
    if (ann && ann.nextSibling) host.insertBefore(abox, ann.nextSibling); else host.appendChild(abox);
    adminRender();
    return abox;
  }
  function adminRender(){
    if (!abox || !abox.isConnected) return;
    const el = abox.querySelector('.poll-res'), p = poll;
    if (!p){ el.innerHTML = ''; return; }
    const total = counts ? counts.reduce((a, b) => a + b, 0) : 0, live = open(p);
    el.innerHTML = '<div class="pr-q">' + esc(p.q) + ' <small>' + (live ? left(p) + ' left' : 'ended') + ' · ' + total + ' votes</small></div>' +
      p.opts.map((o, i) => { const n = counts ? counts[i] || 0 : 0, pct = total ? Math.round(100 * n / total) : 0;
        return '<div class="pl-opt res"><b style="width:' + pct + '%"></b><span>' + esc(o) + '</span><em>' + n + ' · ' + pct + '%</em></div>'; }).join('') +
      '<div class="pr-real"><b>REAL PLAYERS</b> ' + (real ? p.opts.map((o, i) => esc(o) + ' ' + (real[i] || 0)).join(' · ') : '...') + '</div>' +
      (live ? '<button class="btn red b-pollend">END POLL</button>' : '');
  }

  setInterval(() => {
    if (S() && S().isAdmin && S().isAdmin()) ensureAdmin(); else if (abox){ abox.remove(); abox = null; }
    if (poll && !open(poll) && card){ card.remove(); card = null; }
    if (!card && shouldShow()) render();
    if (card) { const l = card.querySelector('.pl-left'); if (l) l.textContent = left(poll) + ' left'; if (card._doneAt && Date.now() - card._doneAt > 12000){ card.remove(); card = null; } }
    refreshCounts(false);
  }, 1000);
  window.addEventListener('storage', e => { if (e.key === 'tcs_poll' || e.key === 'tcs_poll_votes') { readLocal(); refreshCounts(true); } });
  bus.on('ready', () => { if (cloud()) listen(); else readLocal(); });
  bus.on('logout', () => { if (card){ card.remove(); card = null; } });

  TCS.poll = { start, end, vote, results, crowd, current: () => poll, get card(){ return card; } };
})();
