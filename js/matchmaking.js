/* matchmaking.js — "Find match": queue up and duel one of 800 bot lumberjacks in the friend-duel race (every mode, no friends needed).
   Flow: crossed-swords button in #outfit-btns or M -> searching card (spinner, elapsed time, ×, stakes, record) for 3-9 s -> "Match found!"
   -> the shared duel overlay (TCS.duelView in js/friends.js: VS intro, READY/SET/GO, both 3D vignettes, battle music, DUEL_HP race, outro).
   Nothing touches Firestore. Bots 0-299 ('streak' style): speed follows the player's matchmaking streak (cpsFor), ±1.5 CPS jitter, bursty rhythm.
   Bots 300-799 have a fixed seeded style (all rates below are before EASE = 1.5):
     'streak' (~72%): same as bots 0-299.
     'insane' (~1% of all 800): 72-78 taps/s (±2 per match), not eased -> the duel is over in ~3.5 s.
     'fast' (~10%): 30-45 taps/s per bot (±1.5 per match), same bursty rhythm -> 20-30 eased, above every streak band.
     'slow' (~9%): 4-9 taps/s per bot (±0.5 per match), steady with jitter -> 2.7-6 eased.
     'afk'  (~7%): per match one of: short bursts with long pauses / bursts then quits for good / a few taps then nothing.
                    Its chop count is always capped at AFK_CAP*t (1.6 eased/s, below the slowest slow bot), so it never outruns one.
   Stakes: win = WIN_MIN = 33.75 min of production (45 min cut 25%) (TCS.daily.minutesOfLogs, with its new-player floor) + duelWins++ + 'duelResult' {won:true};
           lose = 15 min of production, capped at 50% of the logs held. Save: data.mm = {wins, losses, streak, best, live}; live is the
           in-progress marker (closing the tab mid-match = a loss on the next load). Esc / × cancels a search for free.
   Bot names: their own 800 humanized handles (TCS.leaderboard.makeHandles, own seed, never a leaderboard name; kinds in TCS.mmBots.kinds); TCS.mmBots.isBot(name) makes them
   "taken" for sign-up (accounts.js) and friend requests to them look sent (friends.js).
   API (TCS.mm): bots, cpsFor(streak), plan(bot, streak, seed) -> {cps, max, want(t)}, stakes(), available(), find(opts), cancel(), toggle(), chop(), state, live, _test {searchMs, cps} */
(function(){
  const TCS = window.TCS, bus = TCS.bus, D = TCS.data, U = TCS.util;
  const HP = D.DUEL_HP || 250, CD = (D.DUEL_COUNTDOWN || 4.5) * 1000;
  // bots click EASE x slower than the streak bands below (user: ease by 1.5x): 10-18 -> 6.7-12, 19-26 -> 12.7-17.3, 27-40 -> 18-26.7
  const EASE = 1.5, MAX_BOT = 40 / EASE;
  const S = () => TCS.state;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const sfx = n => { try { TCS.audio.play(n); } catch(e){} };

  /* ---------- the 800 bots (deterministic) ---------- */
  function rng(seed){ let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const ADJ = ['Sneaky','Lazy','Silent','Rapid','Frosty','Mighty','Crispy','Fuzzy','Wild','Lucky','Salty','Sleepy','Turbo','Hyper','Cosmic','Pixel','Rusty',
    'Shadow','Golden','Tiny','Swift','Grumpy','Happy','Spicy','Chill','Noble','Brave','Clever','Dizzy','Epic','Jolly','Mystic','Neon','Quick','Royal','Sunny',
    'Stormy','Bouncy','Sly','Zesty','Mellow','Feral','Dapper','Snowy','Misty','Rowdy','Sassy','Witty','Giga','Mega','Ultra','Retro','Lunar','Solar'];
  const NOUN = ['Badger','Fox','Otter','Moose','Beaver','Raccoon','Owl','Falcon','Wolf','Bear','Panda','Lynx','Ferret','Squirrel','Acorn','Pine','Maple',
    'Cedar','Birch','Oak','Axe','Timber','Log','Stump','Sawdust','Chopper','Ranger','Nomad','Knight','Wizard','Ninja','Pirate','Goblin','Toast','Waffle',
    'Pickle','Noodle','Taco','Muffin','Biscuit','Nugget','Potato','Comet','Rocket','Blaze','Storm','Thunder','Frost','Ember','Spark','Yeti','Gecko','Hawk',
    'Bison','Elk','Walrus','Turtle','Pancake','Pretzel','Lumber','Splinter','Hatchet','Woody','Bark','Twig','Sprout','Mossy','Cobra','Raptor','Golem'];
  const SLOTS = ['hat', 'face', 'boots'];
  const BOTS = [], BYLOW = {};
  let KINDS = [];
  (function build(){
    const r = rng(0x7c5e11), pick = a => a[Math.floor(r() * a.length)], num = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
    const LB = TCS.leaderboard, cos = SLOTS.map(s => ((D.COSMETICS && D.COSMETICS[s]) || []).filter(c => !c.special).map(c => c.id));
    const forms = [
      () => pick(ADJ) + pick(NOUN),
      () => pick(NOUN) + '_' + num(1, 99),
      () => pick(ADJ) + pick(NOUN) + num(1, 999),
      () => pick(ADJ) + '_' + pick(NOUN),
      () => 'x' + pick(NOUN) + 'x',
      () => pick(NOUN).toLowerCase() + num(10, 9999),
      () => 'itz' + pick(NOUN),
      () => pick(NOUN) + pick(NOUN),
      () => 'The' + pick(ADJ) + pick(NOUN),
      () => pick(ADJ).toLowerCase() + '_' + pick(NOUN).toLowerCase(),
      () => pick(NOUN) + 'Main' + num(1, 9),
      () => 'Mr' + pick(NOUN) + num(1, 99),
      () => pick(ADJ) + pick(NOUN) + '_',
      () => pick(NOUN) + 'Gamer' + num(1, 99)
    ];
    // looks / stage / skill / style come from the original seeded stream (the old generated names are only consumed, never shown,
    // so every index keeps its looks); the shown names come from the shared humanized generator (leaderboard.js makeHandles)
    const OLD = {};
    let guard = 0;
    while (BOTS.length < 300 && guard++ < 20000){
      const name = forms[Math.floor(r() * forms.length)]();
      const low = name.toLowerCase();
      if (!/^[A-Za-z0-9_]{4,16}$/.test(name) || OLD[low]) continue;
      const look = SLOTS.map((s, k) => cos[k].length && r() < 0.6 ? pick(cos[k]) : '').join('|');
      const bot = { name, stage: Math.min(7, Math.floor(Math.pow(r(), 0.8) * 8)), cos: look, skill: r() * 2 - 1, style: 'streak' };   // skill -> ±1.5 CPS jitter
      BOTS.push(bot); OLD[low] = 1;
      if (BOTS.length === 300) break;
    }
    // 500 more from the same name stream (so the first 300 never change); styles/rates from their own seed
    const rs = rng(0x51e5b07);
    guard = 0;
    while (BOTS.length < 800 && guard++ < 60000){
      const name = forms[Math.floor(r() * forms.length)]();
      const low = name.toLowerCase();
      if (!/^[A-Za-z0-9_]{4,16}$/.test(name) || OLD[low]) continue;
      const look = SLOTS.map((s, k) => cos[k].length && r() < 0.6 ? pick(cos[k]) : '').join('|');
      const bot = { name, stage: Math.min(7, Math.floor(Math.pow(r(), 0.8) * 8)), cos: look, skill: r() * 2 - 1 };
      const k = rs();
      bot.style = k < 0.1 ? 'fast' : k < 0.19 ? 'slow' : k < 0.26 ? 'afk' : k < 0.276 ? 'insane' : 'streak';   // slow+afk ~10% of all 800, insane ~1%
      bot.rate = bot.style === 'insane' ? 72 + rs() * 6 : bot.style === 'fast' ? 30 + rs() * 15 : bot.style === 'slow' ? 4 + rs() * 5 : 4 + rs() * 4;   // taps/s before EASE
      BOTS.push(bot); OLD[low] = 1;
    }
    const H = LB.makeHandles(0x7c5e12, BOTS.length, LB.bots.map(b => b.name));
    BOTS.forEach((b, i) => { b.name = H.names[i]; BYLOW[b.name.toLowerCase()] = b; });
    // Season 1 looks: ~8% wear the Founder's (shadow) crown; two champions also have the Shadow Champion Wings and click fast
    // (cos gets a 4th 'back' part, read by duel3d.js parseCos)
    const rc = rng(0x5ad0c0);
    BOTS.forEach(b => { if (rc() < 0.08){ const p = b.cos.split('|'); p[0] = 'founder'; b.cos = p.join('|'); } });
    [137, 611].forEach(k => { const b = BOTS[k], p = b.cos.split('|'); p[0] = 'founder'; p[3] = 'shadowwings'; b.cos = p.join('|'); b.style = 'fast'; b.rate = 42; b.champion = true; });
    // Season 2 looks (once it starts): ~7% wear the Sky Founder's Halo instead; two Shadow Realm champions have the Sky Champion Wings
    if (TCS.data.SEASON2_AT && Date.now() >= TCS.data.SEASON2_AT){
      const r2 = rng(0x5ad0c2);
      BOTS.forEach(b => { if (r2() < 0.07){ const p = b.cos.split('|'); p[0] = 'skyhalo'; b.cos = p.join('|'); } });
      [42, 388].forEach(k => { const b = BOTS[k], p = b.cos.split('|'); p[0] = 'skyhalo'; p[3] = 'skywings'; b.cos = p.join('|'); b.style = 'fast'; b.rate = 42; b.champion = true; });
    }
    KINDS = H.kinds;
  })();
  TCS.mmBots = {
    list: BOTS, kinds: KINDS,
    isBot: name => Object.prototype.hasOwnProperty.call(BYLOW, String(name || '').trim().toLowerCase()),
    byName: name => BYLOW[String(name || '').trim().toLowerCase()] || null
  };

  const MM = TCS.mm = { bots: BOTS, state: 'idle', live: null, _test: { searchMs: null, cps: null, bot: null } };

  /* ---------- bot speed ---------- */
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  // streak: + consecutive wins / − consecutive losses. Losing big -> 10-18, default/winning some -> 19-26, massive win streak -> 27-40
  function cpsFor(streak){
    streak = Math.round(+streak || 0);
    let band;
    if (streak <= -2) band = clamp(18 - 2 * (-streak - 2), 10, 18);
    else if (streak <= 5) band = clamp(19 + (streak + 1) * 1.2, 19, 26);
    else band = clamp(27 + (streak - 6) * 2, 27, 40);
    return band / EASE;
  }
  MM.cpsFor = cpsFor;
  const AFK_CAP = 1.6;   // eased chops/s an AFK bot can never exceed on average (slowest slow bot: 4/1.5 = 2.67)
  // per-match plan: cps (nominal eased rate), max (taps in any 1 s), want(t) = target cumulative chops t s after GO.
  // band (ranked): the bot's taps/s before EASE, from its Elo (rankedBand); replaces the style / streak rate.
  function plan(bot, streak, seed, band){
    const r = rng(seed >>> 0), style = band != null ? 'streak' : (bot.style || 'streak');
    let cps;
    if (band != null) cps = Math.max(1, band + (r() * 2 - 1) * 1.5) / EASE;
    else if (style === 'insane') cps = bot.rate + (r() * 2 - 1) * 2;   // ~75 taps/s, no EASE
    else if (style === 'fast') cps = (bot.rate + (r() * 2 - 1) * 1.5) / EASE;
    else if (style === 'slow') cps = clamp(bot.rate + (r() * 2 - 1) * 0.5, 4, 9) / EASE;
    else if (style === 'afk') cps = bot.rate / EASE;
    else cps = Math.min(MAX_BOT, cpsFor(streak) + 1.5 * bot.skill / EASE);
    if (MM._test.cps != null) cps = MM._test.cps;
    const max = Math.max(MAX_BOT, Math.ceil(cps * 1.3));
    cps = Math.max(0.1, Math.min(max, cps));
    const ph = r() * 6.28, per = 1.6 + r() * 1.2;
    if (style === 'afk' && MM._test.cps == null){
      // timeline of [start, end] tapping windows at rate cps
      const mode = ['bursts', 'quits', 'never'][Math.floor(r() * 3)], win = [];
      let t = r() * 4;
      const stopAt = mode === 'quits' ? 8 + r() * 30 : mode === 'never' ? r() * 3 : 1e9;
      while (t < Math.min(stopAt, 600)){
        const len = 0.6 + r() * 2;
        win.push([t, Math.min(t + len, stopAt)]);
        t += len + 4 + r() * 8;
      }
      return { style, mode, cps, max, want: tt => {
        let c = 0;
        for (const w of win){ if (tt <= w[0]) break; c += (Math.min(tt, w[1]) - w[0]) * cps; }
        return Math.floor(Math.min(c, AFK_CAP * tt));
      } };
    }
    const steady = style === 'slow';
    const amp = steady ? 0.05 * cps * per / (2 * Math.PI) : Math.min(0.3 * cps, Math.max(0, max - cps)) * per / (2 * Math.PI);
    return { style, cps, max, want: tt => {
      const wobble = Math.sin(tt * 7.3 + ph * 2) * 0.6 + Math.sin(tt * 13.1 + ph) * 0.4;
      return Math.floor(cps * tt + amp * Math.sin(2 * Math.PI * tt / per + ph) - amp * Math.sin(ph) + wobble - 0.4);
    } };
  }
  MM.plan = plan;

  /* ---------- save record + stakes ---------- */
  function rec(){
    const d = S().data; let m = d.mm;
    if (!m || typeof m !== 'object') m = d.mm = {};
    ['wins', 'losses', 'streak', 'best'].forEach(k => { if (!(typeof m[k] === 'number' && isFinite(m[k]))) m[k] = 0; });
    if (m.live === undefined) m.live = null;
    return m;
  }
  MM.record = () => rec();
  const WIN_MIN = 45 * 0.75;   // logs for a win: 25% less than the original 45 min
  function minutes(n){
    if (TCS.daily && TCS.daily.minutesOfLogs) return TCS.daily.minutesOfLogs(n);
    const s = S(); return Math.ceil(Math.max((s.perSecond() + 3 * s.perClick()) * 60 * n, 0));
  }
  function stakes(){
    const wood = Math.max(0, Math.floor(S().data.wood || 0));
    return { win: minutes(WIN_MIN), lose: Math.max(0, Math.min(minutes(15), Math.floor(wood * 0.5))) };
  }
  MM.stakes = stakes;
  const streakTxt = s => s > 0 ? 'W' + s : s < 0 ? 'L' + (-s) : '—';

  /* ---------- ranked ----------
     Elo starts at 400 (data.mm.elo, per profile; peak, rw / rl = ranked record). Opponents are rated near you (±70).
     Win +5..+20 / lose −5..−20: more for beating a stronger bot, less for losing to one. Ranked pays Elo only (no logs);
     a win still counts as a duel win (leaderboard, quests). Bot speed by Elo (taps/s before EASE, like the streak bands):
     <600: 10-18 · 600-800: 18-30 · 800+: 26-34, still rising above 1100 (cap 40).
     Opponents under 600 are mostly the matchmaking bots (random handles) with a few leaderboard names; from 600 most are
     leaderboard players and many wear the Shadow crown (from 800 some also have the Shadow Champion Wings). */
  const ELO0 = 400, ELO_MIN = 100;
  function rk(){
    const m = rec();
    if (!(typeof m.elo === 'number' && isFinite(m.elo))) m.elo = ELO0;
    if (!(typeof m.peak === 'number' && isFinite(m.peak))) m.peak = m.elo;
    ['rw', 'rl'].forEach(k => { if (!(typeof m[k] === 'number' && isFinite(m[k]))) m[k] = 0; });
    if (m.mode !== 'ranked') m.mode = 'casual';
    return m;
  }
  function rankedBand(e){
    if (e < 600) return clamp(10 + 8 * (e - 400) / 200, 7, 18);
    if (e < 800) return 18 + 12 * (e - 600) / 200;
    return Math.min(40, 26 + 8 * (e - 800) / 300);   // eased: 17.3 at 800, 22.7 at 1100 (was 30-48 taps/s, cap 60)
  }
  // Elo change for me vs opp: win +5..+20, loss −5..−20
  function eloDelta(me, opp, won){
    const d = opp - me;
    return won ? clamp(Math.round(12.5 + d / 16), 5, 20) : -clamp(Math.round(12.5 - d / 16), 5, 20);
  }
  function rankedOpponent(myElo, r){
    r = r || Math.random;
    const e = Math.max(250, Math.round(myElo + (r() * 2 - 1) * 70));
    const LB = TCS.leaderboard, lbShare = e < 600 ? 0.1 : clamp(0.55 + (e - 600) / 1000, 0.55, 0.85);
    let bot;
    const lbPool = LB && LB.bots ? LB.bots.filter(b => LB.isBot(b.name)) : [];
    if (lbPool.length && r() < lbShare){
      const cos = SLOTS.map(s => ((D.COSMETICS && D.COSMETICS[s]) || []).filter(c => !c.special).map(c => c.id));
      const b = lbPool[Math.floor(r() * lbPool.length)];
      bot = { name: b.name, stage: Math.floor(r() * 8), cos: SLOTS.map((s, k) => cos[k].length && r() < 0.6 ? cos[k][Math.floor(r() * cos[k].length)] : '').join('|'), lb: true };
    } else {
      const b = BOTS[Math.floor(r() * BOTS.length)];
      bot = { name: b.name, stage: b.stage, cos: b.cos.split('|').slice(0, 3).join('|') };   // their own looks, minus any wings
    }
    if (e >= 600){
      const p = bot.cos.split('|'), s2 = TCS.data.SEASON2_AT && Date.now() >= TCS.data.SEASON2_AT;
      if (r() < clamp(0.5 + (e - 600) / 800, 0.5, 0.85)) p[0] = s2 && r() < 0.5 ? 'skyhalo' : 'founder';   // Season 2: half the crowns are Sky halos
      if (e >= 800 && p[0] && r() < 0.25) p[3] = p[0] === 'skyhalo' ? 'skywings' : 'shadowwings';
      bot.cos = p.join('|');
    }
    return Object.assign(bot, { elo: e, skill: r() * 2 - 1, style: 'streak' });
  }
  MM.ranked = { ELO0, band: rankedBand, delta: eloDelta, opponent: rankedOpponent, record: () => rk(),
    setMode: mode => { const m = rk(); m.mode = mode === 'ranked' ? 'ranked' : 'casual'; S().save(); if (card && MM.state === 'searching') showCard(); return m.mode; } };
  function applyRanked(won, R){
    const s = S(), d = s.data, m = rk();
    const delta = won ? R.win : R.loss;
    m.elo = Math.max(ELO_MIN, m.elo + delta); m.peak = Math.max(m.peak, m.elo);
    if (won){ m.rw++; d.duelWins = (d.duelWins || 0) + 1; } else m.rl++;
    m.live = null;
    s.save();
    bus.emit('duelResult', { id: 'mm', won, kind: 'elo', amount: delta, bot: true, ranked: true });
    if (TCS.cloud && TCS.cloud.flush) try { TCS.cloud.flush(); } catch(e){}
    return delta;
  }

  function applyResult(won, loseCap){
    const s = S(), d = s.data, m = rec();
    let amount;
    if (won){
      amount = minutes(WIN_MIN);
      d.wood += amount;
      d.duelWins = (d.duelWins || 0) + 1;   // inside the once-per-match guard (leaderboard)
      m.wins++; m.streak = m.streak > 0 ? m.streak + 1 : 1; m.best = Math.max(m.best, m.streak);
    } else {
      amount = Math.max(0, Math.min(loseCap != null ? loseCap : minutes(15), Math.floor(Math.max(0, d.wood) * 0.5)));
      d.wood = Math.max(0, d.wood - amount);
      m.losses++; m.streak = m.streak < 0 ? m.streak - 1 : -1;
    }
    m.live = null;
    s.save();
    bus.emit('duelResult', { id: 'mm', won, kind: 'logs', amount, bot: true });
    if (TCS.cloud && TCS.cloud.flush) try { TCS.cloud.flush(); } catch(e){}
    return amount;
  }
  // left mid-match last time (tab closed): counts as a loss now
  bus.on('load', () => {
    const s = S(); if (!s.loaded) return;
    const m = rec();
    if (m.live && typeof m.live === 'object' && m.live.ranked){
      const dl = applyRanked(false, m.live.ranked);
      setTimeout(() => toast('Left a ranked match: counted as a loss <b>' + dl + '</b> Elo'), 1200);
    } else if (m.live && typeof m.live === 'object'){
      const amt = applyResult(false, m.live.lose);
      setTimeout(() => toast('Left a match: counted as a loss <b>−' + U.fmt(amt) + '</b> logs'), 1200);
    } else if (m.live) m.live = null;
  });

  /* ---------- availability ---------- */
  MM.available = function(){
    const s = S();
    return !!(s && s.loaded && !TCS.duel && !(TCS.friends && TCS.friends.live) && !window.__fxCine && TCS.scene && TCS.scene.mode === 'play' &&
      !(TCS.menu && TCS.menu.screen));
  };

  /* ---------- UI ---------- */
  const SWORDS = '<svg viewBox="0 0 40 40"><g stroke="#1b1b1b" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">' +
    '<path d="M7 5l3 0 17 17-3 3L7 8z" fill="#dfe6ee"/><path d="M33 5l-3 0-17 17 3 3 17-17z" fill="#dfe6ee"/>' +
    '<path d="M22 24l6-6M18 24l-6-6" fill="none"/><path d="M27 27l6 6M13 27l-6 6" stroke-width="5"/>' +
    '<path d="M27 27l6 6M13 27l-6 6" stroke="#a8693a" stroke-width="2.4"/></g></svg>';
  let btn = null, card = null, tick = null;
  function toast(html){ try { TCS.ui.toast(html, SWORDS); } catch(e){} }
  function layer(){ return document.getElementById('ui-layer'); }
  function ensureBtn(){
    if (btn && btn.isConnected) return btn;
    const box = document.getElementById('outfit-btns'); if (!box) return null;
    btn = document.createElement('button');
    btn.className = 'outfit-btn mm-btn'; btn.title = 'Find match (M)'; btn.innerHTML = SWORDS;
    btn.addEventListener('click', e => { e.stopPropagation(); MM.toggle(); });
    btn.addEventListener('pointerdown', e => e.stopPropagation());
    box.appendChild(btn);
    return btn;
  }
  function drawCard(){
    if (!card) return;
    const el = card.querySelector('.mm-time');
    if (MM.state !== 'searching' || !el) return;
    const sec = Math.floor((performance.now() - MM.t0) / 1000);
    el.textContent = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  }
  // Elo rank (TCS.leaderboard.rank / rankBadge): badge beside names
  const badge = e => (TCS.leaderboard && TCS.leaderboard.rankBadge) ? TCS.leaderboard.rankBadge(e) : '';
  const tierName = e => (TCS.leaderboard && TCS.leaderboard.rank) ? TCS.leaderboard.rank(e).name : '';
  function showCard(){
    const L = layer(); if (!L) return;
    if (!card){ card = document.createElement('div'); card.id = 'mm-card'; card.className = 'card-panel'; card.addEventListener('pointerdown', e => e.stopPropagation()); L.appendChild(card); }
    const m = rk(), st = MM.stakes_, ranked = m.mode === 'ranked';
    const time = card.querySelector('.mm-time'), t0 = time ? time.textContent : '0:00';
    card.classList.remove('found'); card.classList.toggle('ranked', ranked);
    card.innerHTML = '<div class="mm-top"><i class="mm-spin"></i><span class="mm-t outlined outlined-sm">Searching for opponent…</span>' +
      '<span class="mm-time outlined outlined-sm">' + t0 + '</span><button class="mm-x" title="Cancel (Esc)">×</button></div>' +
      '<div class="mm-mode"><button data-m="casual" class="' + (ranked ? '' : 'on') + '">CASUAL</button><button data-m="ranked" class="' + (ranked ? 'on' : '') + '">RANKED</button></div>' +
      (ranked
        ? '<div class="mm-stakes outlined outlined-sm">' + badge(m.elo) + '<span class="mm-tier">' + tierName(m.elo) + '</span> · Elo <b class="mm-elo">' + m.elo + '</b> · Win <b class="gain">+5–20</b> · Lose <b class="loss">−5–20</b></div>' +
          '<div class="mm-rec outlined outlined-sm">Ranked ' + m.rw + '–' + m.rl + ' · Peak ' + m.peak + '</div>'
        : '<div class="mm-stakes outlined outlined-sm">Win <b class="gain">+' + U.fmt(st.win) + '</b> · Lose <b class="loss">−' + U.fmt(st.lose) + '</b></div>' +
          '<div class="mm-rec outlined outlined-sm">Record ' + m.wins + '–' + m.losses + ' · Streak ' + streakTxt(m.streak) + '</div>');
    card.querySelector('.mm-x').addEventListener('click', e => { e.stopPropagation(); MM.cancel(); });
    card.querySelector('.mm-mode').addEventListener('click', e => { e.stopPropagation(); const b = e.target.closest('button'); if (!b || MM.state !== 'searching') return; sfx('click'); MM.ranked.setMode(b.dataset.m); });
  }
  // ranked card styles (kept here while ranked is being tested)
  (function(){
    const st = document.createElement('style');
    st.textContent = '#mm-card .mm-mode{display:flex;gap:0;margin:3px 0 1px;border:3px solid #1b1b1b;border-radius:10px;overflow:hidden}' +
      '#mm-card .mm-mode button{font:inherit;font-size:15px;padding:2px 12px;border:none;background:#fff;color:#1b1b1b;cursor:pointer}' +
      '#mm-card .mm-mode button+button{border-left:3px solid #1b1b1b}' +
      '#mm-card .mm-mode button.on{background:#ffc83a}' +
      '#mm-card .mm-elo{color:#ffe25a}' +
      '#mm-card .mm-opelo{color:#ffe25a;font-size:.85em;margin-left:4px}' +
      '#mm-card .rk-badge{margin-right:4px;filter:drop-shadow(0 1px 0 rgba(0,0,0,.35))}';
    document.head.appendChild(st);
  })();
  function hideCard(){ if (card){ card.remove(); card = null; } clearInterval(tick); tick = null; }

  /* ---------- queue ---------- */
  let searchT = 0, foundT = 0;
  MM.find = function(opts){
    opts = opts || {};
    if (MM.state !== 'idle' || !MM.available()) return false;
    MM.state = 'searching'; MM.t0 = performance.now(); MM.stakes_ = stakes();
    const wait = opts.searchMs != null ? opts.searchMs : MM._test.searchMs != null ? MM._test.searchMs : 3000 + Math.random() * 6000;
    showCard(); sfx('click');
    tick = setInterval(drawCard, 250);
    searchT = setTimeout(found, wait);
    return true;
  };
  MM.cancel = function(){
    if (MM.state !== 'searching' && MM.state !== 'found') return false;
    clearTimeout(searchT); clearTimeout(foundT); MM.state = 'idle'; MM.stakes_ = null; MM.ranked_ = null; hideCard(); sfx('click');
    return true;
  };
  MM.toggle = () => (MM.state === 'idle' ? MM.find() : MM.cancel());
  function found(){
    if (MM.state !== 'searching') return;
    if (!MM.available()){ MM.cancel(); return; }
    clearInterval(tick); tick = null;
    const m = rk(), ranked = m.mode === 'ranked';
    const bot = ranked ? (MM._test.rankedBot || rankedOpponent(m.elo))
      : MM._test.bot != null ? BOTS[MM._test.bot] : BOTS[Math.floor(Math.random() * BOTS.length)];
    MM.state = 'found'; MM.opponent = bot;
    MM.ranked_ = ranked ? { opp: bot.elo, win: eloDelta(m.elo, bot.elo, true), loss: eloDelta(m.elo, bot.elo, false) } : null;
    if (card){
      card.classList.add('found');
      const mode = card.querySelector('.mm-mode'); if (mode) mode.remove();
      card.querySelector('.mm-top').innerHTML = '<span class="mm-t outlined outlined-sm">Match found!</span><span class="mm-vs outlined outlined-sm">vs ' + (ranked ? badge(bot.elo) : '') + '<b>' + esc(bot.name) + '</b>' +
        (ranked ? '<span class="mm-opelo">' + bot.elo + '</span>' : '') + '</span>';
      if (ranked){ const sk = card.querySelector('.mm-stakes'); if (sk) sk.innerHTML = 'Win <b class="gain">+' + MM.ranked_.win + '</b> · Lose <b class="loss">' + MM.ranked_.loss + '</b> Elo'; }
    }
    sfx('toast');
    foundT = setTimeout(() => start(bot), 1300);
  }

  /* ---------- the match ---------- */
  function start(bot){
    if (MM.state !== 'found') return;
    hideCard();
    if (!MM.available()){ MM.state = 'idle'; return; }
    const m = rk(), st = MM.stakes_ || stakes(), R = MM.ranked_;
    const P = plan(bot, m.streak, Math.floor(Math.random() * 4294967296), R ? rankedBand(bot.elo) : null), cps = P.cps;
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    m.live = { id, bot: bot.name, at: Date.now(), lose: st.lose };   // closing the tab from here on = a loss next load
    if (R) m.live.ranked = R;
    S().save();
    const now = performance.now();
    const L = MM.live = { id, bot, cps, stakes: st, ranked: R, mine: 0, opp: 0, goAt: now + CD, introAge: 0, done: false, paid: false,
      meName: (() => { const u = (S().profile && S().profile.username) || ''; return u && !/^guest$/i.test(u) ? u : 'You'; })(),
      opName: bot.name, wagerHtml: R ? 'RANKED +' + R.win + ' / ' + R.loss + ' ELO'
        : '+' + U.fmt(st.win) + ' / −' + U.fmt(st.lose) + ' <i class="dc-ic">' + ((TCS.ui && TCS.ui.ICONS && TCS.ui.ICONS.log) || '') + '</i>',
      me: TCS.duelView.look(), op: { stage: bot.stage, cos: bot.cos },
      // rhythm from plan(): cps*t + burst wave + wobble (AFK: tapping windows), never above P.max taps/s
      plan: P, recent: [],
      onChop: () => MM.chop(), onClose: () => closed(L) };
    MM.state = 'live';
    if (!TCS.duelView.open(L)){ MM.state = 'idle'; MM.live = null; m.live = null; S().save(); return; }
    L.timer = setInterval(() => botTick(L), 40);
  }
  function botTick(L){
    if (MM.live !== L || L.done) return;
    const now = performance.now();
    if (now >= L.goAt){
      const t = (now - L.goAt) / 1000;
      const want = L.plan.want(t);
      L.recent = L.recent.filter(x => now - x < 1000);
      let add = 0;
      while (L.opp + add < Math.min(want, HP) && L.recent.length < L.plan.max){ L.recent.push(now); add++; }
      if (add > 0){
        L.opp += add; TCS.duelView.opChop(add);
        if (L.opp >= HP){ TCS.duelView.fall('op'); finish(L, false); }
      }
    }
    TCS.duelView.draw();
  }
  MM.chop = function(){
    const L = MM.live; if (!L || L.done || TCS.duelView.L !== L) return false;
    if (!TCS.duelView.tryChop()) return false;
    if (L.mine >= HP) finish(L, true);
    return true;
  };
  function finish(L, won){
    if (L.paid || L.done) return;
    L.paid = true; clearInterval(L.timer);
    const m = rec();
    if (!m.live || m.live.id !== L.id) return;   // already settled (exactly once)
    if (L.ranked){
      const was = rk().elo, dl = applyRanked(won, L.ranked), elo = rk().elo;
      const t0 = TCS.leaderboard && TCS.leaderboard.rank ? TCS.leaderboard.rank(was) : null, t1 = t0 && TCS.leaderboard.rank(elo);
      const move = t0 && t1.i !== t0.i ? (t1.i > t0.i ? 'up' : 'down') : '';
      L.result = { won, amount: dl, elo, rank: t1 ? t1.name : '', move };
      const line = (dl > 0 ? '+' : '') + dl + ' Elo (' + elo + ')' + (move === 'up' ? ' · ' + t1.name + '!' : move === 'down' ? ' · ' + t1.name : '');
      TCS.duelView.result({ won, line, msg: (won ? 'You won ' : 'You lost ') + line });
      return;
    }
    const amt = applyResult(won, L.stakes.lose);
    L.result = { won, amount: amt };
    const line = (won ? '+' : '−') + U.fmt(amt) + ' logs';
    TCS.duelView.result({ won, line, msg: (won ? 'You won ' : 'You lost ') + line });
  }
  function closed(L){
    clearInterval(L.timer);
    if (MM.live === L){ MM.live = null; MM.state = 'idle'; MM.stakes_ = null; MM.ranked_ = null; }
  }
  bus.on('unload', () => { MM.cancel(); if (MM.live && TCS.duelView.L === MM.live) TCS.duelView.close(); });   // marker stays: loss next load
  bus.on('menuOpen', () => MM.cancel());

  /* ---------- keys: M finds / cancels; Esc cancels a search ---------- */
  window.addEventListener('keydown', e => {
    if ((MM.state === 'searching' || MM.state === 'found') && e.key === 'Escape'){ e.preventDefault(); e.stopImmediatePropagation(); MM.cancel(); }
  }, true);
  window.addEventListener('keydown', e => {
    if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (MM.state === 'idle' && !MM.available()) return;
    e.preventDefault(); MM.toggle();
  });
  bus.on('ready', ensureBtn);
  bus.on('load', () => setTimeout(ensureBtn, 0));
  setInterval(() => { if (MM.state === 'searching' && !MM.available()) MM.cancel(); }, 500);
})();
