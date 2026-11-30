/* leaderboard.js — title-screen leaderboards (top 50) for 4 stats: duel wins, logs, rebirths, acorns.
   Boards = deterministic bot players merged with real cloud players (leaderboard/{uid}) that beat the 50th entry.
   Bots: a fixed pool of BOT_N names (hand-written parts + seeded RNG). Each bot's stats are a pure function of
   (bot id, tick = floor(Date.now()/30000)), so every client shows the same values at the same moment and values never
   decrease: a bot joins on some day, plays one session a day (random start hour + length, slowly fading as it "quits"),
   and its played hours turn into rebirths -> acorns / logs / duel wins with per-bot skill factors.
   Real players (cloud accounts only): leaderboard/{uid} = {username, wins, logs, rebirths, acorns, at}, written by the owner
   (on load, every 60 s of saves, after a duel win). Values = max over this account's slots known to this client.
   API: TCS.leaderboard = { init(), at(tick) -> {wins,logs,rebirths,acorns: [{id,name,value}] (bots only, sorted, 50)},
        board(stat) (merged rows on screen), tick(), refresh(), open(), close(), select(stat), push(), STATS, bots } */
(function(){
  const TCS = window.TCS = window.TCS || {};
  const bus = TCS.bus;
  const TICK_MS = 10000, TOP = 50, BOT_N = 450, OLD_N = 190;   // bots 190+ (added Nov 30) are heavy grinders
  const STATS = ['wins', 'logs', 'rebirths', 'acorns'];
  const TITLES = { wins: 'Duel Wins', logs: 'Logs', rebirths: 'Rebirths', acorns: 'Acorns' };
  const EPOCH = Date.UTC(2026, 9, 1);   // day 0 of the bot timeline (2026-10-01)
  // Dimension 1 bots speed up in steps (no jumps: each step only multiplies the hours played after it):
  // x2.5 from 8 AM Eastern Nov 30, x5 from 11:30 AM Eastern Nov 30
  const SPEED_STEPS = [[(Date.UTC(2026, 10, 30, 13, 0, 0) - EPOCH) / 3600000, 2.5], [(Date.UTC(2026, 10, 30, 16, 30, 0) - EPOCH) / 3600000, 5]];
  const SPEED_FROM_H = SPEED_STEPS[0][0];
  // Season 1 (data.js SEASON_AT): Dimension 1 boards freeze at that moment; the Shadow Realm boards (leaderboard2) start from 0
  const SEASON_AT = (TCS.data && TCS.data.SEASON_AT) || Date.UTC(2026, 11, 2, 2, 0, 0);
  const seasonOpen = () => Date.now() >= SEASON_AT;
  const SHADOW_SHIFT_H = 13;
  const DAY_H = 24;

  /* ---------- seeded PRNG ---------- */
  function hash(a, b){   // two ints -> uint32
    let h = (Math.imul(a | 0, 0x9E3779B1) ^ Math.imul((b | 0) + 0x7F4A7C15, 0x85EBCA77)) >>> 0;
    h ^= h >>> 16; h = Math.imul(h, 0x7FEB352D) >>> 0; h ^= h >>> 15; h = Math.imul(h, 0x846CA68B) >>> 0; h ^= h >>> 16;
    return h >>> 0;
  }
  const h01 = (a, b) => hash(a, b) / 4294967296;
  function mulberry(seed){ return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  /* ---------- names: hand-written parts, fixed by seed ---------- */
  const FIRST = ['Jake','Noah','Liam','Mason','Ethan','Owen','Lucas','Leo','Max','Sam','Ben','Eli','Finn','Kai','Ryan','Tyler','Logan','Caleb','Dylan','Jack',
    'Emma','Mia','Ava','Lily','Zoe','Ella','Maddie','Chloe','Ruby','Nora','Grace','Ivy','Hailey','Sophie','Abby','Luna','Jess','Kayla','Mila','Rosie',
    'Marco','Diego','Mateo','Luca','Jonas','Felix','Arjun','Ravi','Kenji','Hugo','Theo','Oscar','Milo','Nico','Omar','Yusuf','Ana','Sofia','Elena','Freya'];
  const WORD = ['Timber','Lumber','Oak','Pine','Maple','Birch','Cedar','Spruce','Willow','Acorn','Sawdust','Splinter','Stump','Bark','Log','Axe','Chop','Forest','Woody','Twig',
    'Shadow','Pixel','Frost','Storm','Blaze','Turbo','Ninja','Ghost','Rocket','Thunder','Cosmic','Lucky','Sneaky','Mega','Ultra','Hyper','Lazy','Crazy','Happy','Silent',
    'Wolf','Bear','Fox','Hawk','Tiger','Panda','Otter','Beaver','Moose','Raven','Falcon','Badger','Dragon','Shark','Goose','Llama','Squirrel','Owl','Lynx','Bison'];
  const SUFFIX = ['Lord','King','Queen','Master','Pro','God','Boss','Hunter','Slayer','Jack','Chopper','Smith','Man','Girl','Boy','Beast','Legend','Main','Gamer','Plays',
    'TTV','YT','HD','XD','Fan','Pro','Guy','Kid','Dude','Wizard'];
  const SOLO = ['kaii','zyro','vexx','nyx','jinx','ozzy','echo','bloop','miko','tofu','yuki','pip','juno','koda','remy','sage','zeke','nova','rio','fizz',
    'mochi','pogo','jojo','loki','taco','bean','waffle','pickle','noodle','biscuit','sprocket','gizmo','bonk','zap','ziggy','dino','nugget','cosmo','benny','peaches'];
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  function makeNames(){
    const r = mulberry(20261120), pick = a => a[Math.floor(r() * a.length)], num = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
    const styles = [
      () => pick(FIRST) + '_' + String.fromCharCode(65 + num(0, 25)),                 // Jake_M
      () => 'xX' + pick(WORD) + pick(SUFFIX) + 'Xx',                                   // xXShadowSlayerXx
      () => pick(WORD).toLowerCase() + pick(['wolf','bear','fox','hawk','jack','guy','kid','man']) + num(1, 99),  // timberwolf22
      () => pick(FIRST).toLowerCase() + '_plays',                                      // maddie_plays
      () => pick(WORD) + pick(SUFFIX),                                                 // LumberLord
      () => pick(SOLO),                                                                // kaii
      () => pick(FIRST) + 'The' + pick(['Great','Brave','Chopper','Mighty','Bold','Quick','Strong','Wise']),  // NoahTheGreat
      () => pick(WORD) + pick(['Suey','Chop','Stack','Pile','Swing','Snap']) + num(10, 99),               // ChopSuey88
      () => pick(FIRST).toLowerCase() + num(1990, 2014),                               // ella2009
      () => pick(SOLO) + '_' + pick(WORD).toLowerCase(),                               // tofu_pine
      () => pick(FIRST) + pick(WORD),                                                  // MiaFrost
      () => pick(WORD).toUpperCase().slice(0, 5) + num(1, 999),                        // TIMBE77 style shout names
      () => 'its' + pick(FIRST) + pick(['', '', 'x', 'yy', '_']),                      // itsLeo
      () => 'Not' + pick(FIRST),                                                       // NotJess
      () => pick(SOLO) + num(1, 999),                                                  // pickle42
      () => cap(pick(SOLO)) + pick(SUFFIX)                                             // WaffleKing
    ];
    const out = [], seen = {};
    while (out.length < BOT_N){
      const n = pick(styles)();
      if (!/^[A-Za-z0-9_]{4,16}$/.test(n) || seen[n.toLowerCase()]) continue;
      seen[n.toLowerCase()] = 1; out.push(n);
    }
    return out;
  }

  /* ---------- bot model ----------
     Calibrated on tests/sim.js (greedy player, 4 clicks/s, current economy incl. the late-game production boost),
     per completed rebirth R: SIM_H[R] = hours played, SIM_LG[R] = log10(lifetime logs), SIM_AC[R] = acorns earned.
     The sim covers 60 stages with no stalls; past that the table continues the last 10 stages' trend
     (about 0.8 h, x2.45 logs and +340 acorns per stage, slowly growing). */
  const SIM_H = [0,0.65,1.19,2.08,3.02,3.57,4.02,4.58,5.24,5.6,6,6.54,7.24,7.73,8.39,9.28,10.54,11.3,12.41,13.96,15.07,16.4,17.76,19.18,20.63,21.42,22.21,23.02,23.87,24.76,25.21,25.66,26.16,26.63,27.16,27.67,28.21,28.76,29.32,29.88,30.47,31.07,31.69,32.32,32.97,33.62,34.28,34.97,35.65,36.38,37.09,37.82,38.59,39.34,40.12,40.91,41.71,42.53,43.36,44.21,45.05];
  const SIM_LG = [6,12.91,13.39,13.96,14.39,14.86,15.29,15.71,16.13,16.21,16.37,16.58,16.87,17.22,17.6,18,18.41,18.81,19.2,19.56,19.93,20.33,20.74,21.15,21.56,21.97,22.37,22.72,23.09,23.49,23.9,24.31,24.72,25.14,25.53,25.89,26.26,26.66,27.06,27.48,27.89,28.3,28.69,29.05,29.42,29.82,30.23,30.64,31.05,31.47,31.86,32.21,32.58,32.99,33.39,33.8,34.22,34.63,35.02,35.38,35.75];
  const SIM_AC = [0,8,20,36,56,82,112,147,190,238,290,347,414,486,564,647,735,828,934,1046,1163,1286,1424,1568,1718,1874,2036,2204,2378,2558,2744,2936,3134,3338,3548,3764,3986,4214,4448,4688,4934,5186,5444,5708,5978,6254,6536,6824,7118,7418,7724,8036,8354,8678,9008,9344,9686,10034,10388,10748,11114];
  (function extend(){
    for (let R = SIM_H.length; R <= 400; R++) SIM_H.push(SIM_H[R - 1] + 0.85 * Math.pow(1.004, R - 60));
    for (let R = SIM_LG.length; R <= 401; R++) SIM_LG.push(SIM_LG[R - 1] + 0.39);
    for (let R = SIM_AC.length; R <= 401; R++) SIM_AC.push(SIM_AC[R - 1] + 340 + 6 * (R - 60));
  })();
  const acornsAt = R => SIM_AC[Math.min(R, SIM_AC.length - 1)];
  // effective hours -> rebirths (fractional: progress through the current stage)
  function rebirthsOf(T){
    if (T <= 0) return 0;
    for (let R = 1; R < SIM_H.length; R++) if (T < SIM_H[R]) return R - 1 + (T - SIM_H[R - 1]) / (SIM_H[R] - SIM_H[R - 1]);
    return SIM_H.length - 1;
  }
  // lifetime logs after Rf rebirths: log-interpolated between table points (logs climb steadily through a stage)
  function log10LogsAt(Rf){ const R = Math.min(Math.floor(Rf), SIM_LG.length - 2), k = Rf - R; return SIM_LG[R] + (SIM_LG[R + 1] - SIM_LG[R]) * k; }
  function makeBots(){
    return makeNames().map((name, i) => {
      const r = mulberry(hash(i, 7) || 1);
      const lo = r(), r2 = r(), r3 = r(), r4 = r(), r5 = r(), r6 = r();
      if (i >= OLD_N) return {   // grinders: start from 0 between Nov 30 and Dec 9 (day 60 = Nov 30), play hours a day, barely slow down
        id: 'b' + i, i, name,
        join: 60 + Math.floor(Math.pow(r2, 1.5) * 10),
        hpd: 1.2 + 3.3 * Math.pow(lo, 1.3),
        life: 30 + 60 * r3,
        floor: 0.25 + 0.3 * r6,
        skill: 0.6 + 0.35 * r4,
        logK: Math.pow(10, (r5 - 0.5) * 0.8),
        acK: 0.9 + 0.3 * r(),
        duel: 0.8 + 10 * Math.pow(r(), 2.2)
      };
      return {
        id: 'b' + i, i, name,
        join: Math.floor(-110 + Math.pow(r2, 1.4) * 520),   // join day (most already joined; a trickle keeps arriving)
        hpd: 0.15 + 1.7 * Math.pow(lo, 2.4),                 // hours a day at the start (few grinders, many casuals)
        life: 8 + 45 * r3,                                // days until the habit fades (e-folding)
        floor: 0.02 + 0.08 * r6,                            // fraction of play that never fades
        skill: 0.35 + 0.6 * r4,                             // efficiency vs the sim's optimal player (0.35..0.95)
        logK: Math.pow(10, (r5 - 0.5) * 0.8),               // logs factor (x0.4 .. x2.5)
        acK: 0.85 + 0.3 * r(),                              // acorns (Seed Bank etc.)
        duel: 0.6 + 16 * Math.pow(r(), 2.6)               // duel wins per played hour (few duel addicts)
      };
    });
  }
  const BOTS = makeBots();
  // the same players in the Shadow Realm: everyone starts at 0 when it opens and joins over the first week
  const SBOTS = BOTS.map(b => Object.assign({}, b, { id: 's' + b.i, join: Math.floor(Math.pow(h01(b.i, 4242), 2) * 8), life: b.life * 0.8,
    hpd: b.hpd * (0.7 + 0.8 * h01(b.i, 4343)), skill: Math.min(0.95, b.skill * (0.9 + 0.2 * h01(b.i, 4444))) }));
  // cumulative played hours at the start of day d (d days since join): integral of hpd*(floor + (1-floor) e^{-x/life})
  function cumDays(b, d){ return d <= 0 ? 0 : b.hpd * (b.floor * d + (1 - b.floor) * b.life * (1 - Math.exp(-d / b.life))); }
  function hoursAt(b, tHours){
    const dayAbs = Math.floor(tHours / DAY_H), d = dayAbs - b.join;
    if (d < 0) return 0;
    const base = cumDays(b, d), inc = cumDays(b, d + 1) - base;
    // today's play happens in one session: random start hour, 1..4 h long (spread over the session)
    const start = 8 + 15 * h01(b.i * 7919, dayAbs), len = 1 + 3 * h01(b.i * 104729 + 3, dayAbs);
    const k = Math.min(1, Math.max(0, (tHours - dayAbs * DAY_H - start) / len));
    return base + inc * k;
  }
  // smooth per-bot noise in [0,1): random points every ~3 min, eased between (so values drift, not jump)
  function drift(seed, tHours){
    const x = tHours * 20, i = Math.floor(x), f = x - i, e = f * f * (3 - 2 * f);
    return h01(seed, i) * (1 - e) + h01(seed, i + 1) * e;
  }
  // logs a bot HOLDS right now (the logs board shows current logs, like real players): a share of what it has
  // earned this stage. It climbs while chopping, drops when it buys upgrades, and starts near 0 after a rebirth.
  function heldLogs(b, Rf, tHours){
    const R = Math.min(Math.floor(Rf), SIM_LG.length - 2), k = Rf - R;
    const slope = SIM_LG[R + 1] - SIM_LG[R];
    const earnedThisStage = Math.pow(10, log10LogsAt(Rf)) * (1 - Math.pow(10, -slope * k));
    const share = 0.04 + 0.56 * drift(b.i * 31 + 11, tHours) * (0.97 + 0.06 * h01(b.i * 977 + 5, Math.floor(tHours * 360)));
    return b.logK * earnedThisStage * share;
  }
  function botStats(b, tHours, dim){
    let H = hoursAt(b, tHours);
    // Shadow Realm bot days start 13 h before the opening (8 AM ET), so evening players start right away; only hours after it count
    if (dim === 2) H = tHours <= SHADOW_SHIFT_H ? 0 : H - hoursAt(b, SHADOW_SHIFT_H);
    if (dim !== 2 && tHours > SPEED_FROM_H){
      let out = hoursAt(b, SPEED_STEPS[0][0]);
      SPEED_STEPS.forEach(([from, k], j) => {
        if (tHours <= from) return;
        const to = j + 1 < SPEED_STEPS.length ? Math.min(tHours, SPEED_STEPS[j + 1][0]) : tHours;
        out += k * (hoursAt(b, to) - hoursAt(b, from));
      });
      H = out;
    }
    if (H <= 0) return null;
    const Rf = rebirthsOf(H * b.skill), R = Math.floor(Rf);
    return {
      wins: Math.floor(H * b.duel),
      logs: Math.floor(heldLogs(b, Rf, tHours)),
      rebirths: R,
      acorns: Math.floor(acornsAt(R) * b.acK)
    };
  }
  // bots-only top 50 per stat at a tick. dim 1: frozen at the Season 1 start; dim 2: hours since the Shadow Realm opened
  const seasonTick = () => Math.floor(SEASON_AT / TICK_MS);
  function at(tick, dim){
    if (dim !== 2) tick = Math.min(tick, seasonTick());
    const t = (tick * TICK_MS - (dim === 2 ? SEASON_AT - SHADOW_SHIFT_H * 3600000 : EPOCH)) / 3600000, out = {};
    const all = (dim === 2 ? (t > SHADOW_SHIFT_H ? SBOTS : []) : BOTS).map(b => ({ b, s: botStats(b, t, dim) })).filter(x => x.s);
    STATS.forEach(st => {
      out[st] = all.filter(x => x.s[st] > 0).map(x => ({ id: x.b.id, name: x.b.name, value: x.s[st] }))
        .sort((a, b) => b.value - a.value || (a.id < b.id ? -1 : 1)).slice(0, TOP);
    });
    return out;
  }
  const nowTick = () => Math.floor(Date.now() / TICK_MS);

  const LB = TCS.leaderboard = { STATS, TICK_MS, TOP, bots: BOTS, shadowBots: SBOTS, at, tick: nowTick, SEASON_AT, seasonOpen, seasonTick, _botStats: botStats, _hoursAt: hoursAt, _rebirthsOf: rebirthsOf, _log10LogsAt: log10LogsAt, _acornsAt: acornsAt, EPOCH };
  // every bot name (lower-case), so nobody can sign up as one and friend requests to them look normal
  const BOT_NAMES = {}; BOTS.forEach(b => { BOT_NAMES[b.name.toLowerCase()] = b.name; });
  LB.isBot = name => Object.prototype.hasOwnProperty.call(BOT_NAMES, String(name || '').trim().toLowerCase());
  LB.botName = name => BOT_NAMES[String(name || '').trim().toLowerCase()] || null;
  // online = inside today's play session (the window where hoursAt advances), once the bot has joined
  LB._onlineTest = null;   // test hook: {name(lower): true|false}
  LB.botOnline = function(name, now){
    const low = String(name || '').trim().toLowerCase();
    if (LB._onlineTest && Object.prototype.hasOwnProperty.call(LB._onlineTest, low)) return !!LB._onlineTest[low];
    const n = BOT_NAMES[low]; if (!n) return false;
    const b = BOTS.find(x => x.name === n);
    const t = ((now == null ? Date.now() : now) - EPOCH) / 3600000, dayAbs = Math.floor(t / DAY_H);
    if (dayAbs - b.join < 0) return false;
    const start = 8 + 15 * h01(b.i * 7919, dayAbs), len = 1 + 3 * h01(b.i * 104729 + 3, dayAbs), x = t - dayAbs * DAY_H;
    return x >= start && x < start + len;
  };
  if (typeof document === 'undefined' || !bus) return;   // node (tuning / tests): model only

  /* ---------- real players (cloud) ---------- */
  const C = () => (TCS.cloud && TCS.cloud.active && TCS.fb) ? TCS.cloud : null;
  const fb = () => TCS.fb;
  let dbRef = null;
  function db(){ if (!dbRef && fb()) { try { dbRef = fb().F.getFirestore(fb().app); } catch(e){ dbRef = null; } } return dbRef; }
  const n0 = v => (typeof v === 'number' && isFinite(v) && v > 0) ? v : 0;
  // logs = logs held right now (goes down when spent or taken); rebirths / acorns / wins are lifetime totals
  function statsOf(d){ return d ? { wins: Math.floor(n0(d.duelWins)), logs: n0(d.wood), rebirths: Math.floor(n0(d.stats && d.stats.rebirths)), acorns: Math.floor(n0(d.acornsEarned)) } : null; }
  // per account and dimension: max over the slots this client knows (the cached cloud slots + the live one).
  // dim 1 = slots 0-2 (board 'leaderboard'), dim 2 = slots 3-5 (the Shadow Realm saves, board 'leaderboard2')
  const COLL = dim => dim === 2 ? 'leaderboard2' : 'leaderboard';
  function myStats(dim){
    const cl = C(); if (!cl || !cl.uid) return null;
    dim = dim === 2 ? 2 : 1;
    const S = TCS.state, best = { wins: 0, logs: 0, rebirths: 0, acorns: 0 }, s0 = dim === 2 ? 3 : 0;
    const add = s => { if (s) STATS.forEach(k => { if (s[k] > best[k]) best[k] = s[k]; }); };
    const live = S.loaded && S.profile && S.profile.username === cl.username ? S.profile.slot : -1;
    for (let s = s0; s < s0 + 3; s++) if (s !== live) add(statsOf(TCS.store.getJSON('tcs_csave_' + cl.uid + '_' + s, null)));
    if (live >= s0 && live < s0 + 3) add(statsOf(S.data));   // the live slot's current values, not its (older) cached copy
    return best;
  }
  // rules caps: whole numbers, rebirths <= 1000, acorns <= 1e8, wins <= 1e6
  function clampStats(s){
    return { wins: Math.min(1e6, Math.floor(s.wins)), logs: s.logs, rebirths: Math.min(1000, Math.floor(s.rebirths)), acorns: Math.min(1e8, Math.floor(s.acorns)) };
  }
  let lastPush = 0, lastSent = null, pushing = null, retry = null;
  // uploads to the live board: Dimension 1 until the season starts (then it's frozen), the Shadow Realm after
  LB.push = function(force){
    const cl = C(), d = db(); if (!cl || !cl.uid || !cl.username || !d) return Promise.resolve(false);
    const dim = seasonOpen() ? 2 : 1;
    let s = myStats(dim); if (!s) return Promise.resolve(false);
    if (dim === 2 && !STATS.some(k => s[k] > 0)) return Promise.resolve(true);   // not in the Shadow Realm yet
    s = clampStats(s);
    const key = JSON.stringify(s) + cl.uid + dim;
    if (!force && key === lastSent) return Promise.resolve(true);
    lastPush = Date.now();
    const F = fb().F;
    pushing = F.setDoc(F.doc(d, COLL(dim), cl.uid), Object.assign({ username: cl.username }, s, { at: F.serverTimestamp() }))
      .then(() => { lastSent = key; clearTimeout(retry); retry = null; return true; }, e => {
        console.warn('leaderboard write', e && e.code);
        if (!retry) retry = setTimeout(() => { retry = null; LB.push(true); }, 20000);   // e.g. offline: try again
        return false;
      });
    return pushing;
  };
  // while playing: upload at most every 20 s (only when something changed), so the board stays close to live
  bus.on('save', () => { if (Date.now() - lastPush >= 20000) LB.push(); });
  setInterval(() => { if (TCS.state && TCS.state.loaded && Date.now() - lastPush >= 20000) LB.push(); }, 5000);
  bus.on('load', () => setTimeout(() => LB.push(), 0));
  bus.on('adminGrant', () => setTimeout(() => LB.push(true), 0));    // admin gave/took: show it right away
  bus.on('rebirth', () => setTimeout(() => LB.push(true), 0));
  // logging in (even without opening a save) uploads the stats of the cached slots, so the board knows you
  bus.on('cloudUser', () => setTimeout(() => LB.push(), 1500));
  bus.on('menuOpen', () => setTimeout(() => LB.push(), 500));
  bus.on('duelResult', e => { if (e && e.won) setTimeout(() => LB.push(true), 0); });
  bus.on('logout', () => { lastSent = null; });

  /* admin backfill: Shiv can read every save, so while Shiv is on the menu, every player's entry is brought in line
     with their cloud saves (e.g. players who haven't played since leaderboards came out). Logs are set to what the
     save holds now (can go down); lifetime stats are never lowered. */
  let lastFill = 0;
  async function adminBackfill(){
    const cl = C(), d = db(); if (!cl || !cl.admin || !d || Date.now() - lastFill < 2 * 60000) return 0;
    lastFill = Date.now();
    const F = fb().F, best = {}, dim = seasonOpen() ? 2 : 1, coll = COLL(dim);
    try {
      (await F.getDocs(F.query(F.collectionGroup(d, 'slots'), F.limit(1000)))).forEach(doc => {
        const v = doc.data(); if (!v || !v.uid || !v.username) return;
        if ((v.slot >= 3 ? 2 : 1) !== dim) return;   // only the live board's dimension (Dimension 1 is frozen once the season starts)
        let data = null; try { data = JSON.parse(v.data); } catch(e){}
        const s = statsOf(data) || { wins: 0, logs: n0(v.wood), rebirths: Math.floor(n0(v.rebirths)), acorns: 0 };
        const b = best[v.uid] || (best[v.uid] = { username: v.username, wins: 0, logs: 0, rebirths: 0, acorns: 0 });
        STATS.forEach(k => { if (s[k] > b[k]) b[k] = s[k]; });
      });
      const have = {};
      (await F.getDocs(F.query(F.collection(d, coll), F.limit(1000)))).forEach(doc => { have[doc.id] = doc.data(); });
      let n = 0;
      for (const uid of Object.keys(best)){
        if (uid === cl.uid) continue;                 // own entry comes from push()
        const b = clampStats(best[uid]), h = have[uid] || {};
        const next = {}; let raise = !have[uid];
        STATS.forEach(k => {
          const cur = typeof h[k] === 'number' ? h[k] : 0;
          next[k] = k === 'logs' ? b[k] : Math.max(cur, b[k]);
          if (next[k] !== cur) raise = true;
        });
        if (!raise) continue;
        if (have[uid]) next.wins = Math.min(next.wins, (h.wins || 0) + 20);   // rules cap per write
        try { await F.setDoc(F.doc(d, coll, uid), Object.assign({ username: best[uid].username }, next, { at: F.serverTimestamp() })); n++; }
        catch(e){ console.warn('leaderboard backfill', uid, e && e.code); }
      }
      return n;
    } catch(e){ console.warn('leaderboard backfill', e && e.code); return 0; }
  }
  LB.adminBackfill = (force) => { if (force) lastFill = 0; return adminBackfill(); };
  // admin gave/took logs or acorns from another player: update their entry now, even if they're offline
  // (their own game re-uploads exact numbers once it applies the grant)
  LB.adminAdjusted = async function(uid, kind, n, slot){
    const cl = C(), d = db(); if (!cl || !cl.admin || !d || !uid || uid === cl.uid) return false;
    const dim = slot >= 3 ? 2 : 1;
    if ((dim === 2) !== seasonOpen()) return false;   // only the live board (Dimension 1 is frozen after the season starts)
    const F = fb().F, ref = F.doc(d, COLL(dim), uid);
    try {
      const snap = await F.getDoc(ref); if (!snap.exists()) { LB.adminBackfill(true); return false; }
      const h = snap.data(), next = { wins: h.wins || 0, logs: h.logs || 0, rebirths: h.rebirths || 0, acorns: h.acorns || 0 };
      if (kind === 'acorns') next.acorns = Math.max(0, Math.floor(next.acorns + n));
      else if (kind === 'rebirths'){ next.rebirths = Math.max(0, Math.floor(next.rebirths + n)); next.logs = 0; }   // a rebirth starts the stage at 0 logs
      else next.logs = Math.max(0, next.logs + n);
      await F.setDoc(ref, Object.assign({ username: h.username }, clampStats(next), { at: F.serverTimestamp() }));
      return true;
    } catch(e){ console.warn('leaderboard adjust', e && e.code); return false; }
  };
  bus.on('menuOpen', () => setTimeout(adminBackfill, 2000));
  bus.on('cloudStatus', e => { if (e && e.online) setTimeout(adminBackfill, 2000); });

  // real players: a live Firestore listener on the shown board (top 50 by that stat) while the menu is visible.
  // After the first read it only receives the entries that change, so a 10 s refresh stays cheap.
  const realCache = {};   // stat -> {t, rows} (last known rows, also used while the listener warms up)
  let live = null;        // {stat, unsub, ready: Promise}
  function rowsOf(qs, stat){
    const rows = [];
    qs.forEach(doc => { const v = doc.data(); if (typeof v[stat] === 'number' && v[stat] > 0) rows.push({ id: 'u_' + doc.id, uid: doc.id, name: String(v.username || '?').slice(0, 16), value: v[stat] }); });
    return rows;
  }
  function stopLive(){ if (live){ try { live.unsub(); } catch(e){} live = null; } }
  LB._stopLive = stopLive;
  async function fetchReal(stat, dim){
    const cl = C(), d = db(); if (!cl || !d) return [];
    const key = stat + dim;
    if (!live || live.key !== key){
      stopLive();
      const F = fb().F; let first;
      const ready = new Promise(r => first = r);
      const unsub = F.onSnapshot(F.query(F.collection(d, COLL(dim)), F.orderBy(stat, 'desc'), F.limit(TOP)),
        qs => { realCache[key] = { t: Date.now(), rows: rowsOf(qs, stat) }; first(); },
        e => { console.warn('leaderboard listen', e && e.code); first(); stopLive(); });
      live = { key, unsub, ready };
      await Promise.race([ready, new Promise(r => setTimeout(r, 4000))]);
    }
    return (realCache[key] && realCache[key].rows) || [];
  }
  // frozen: Dimension 1 after the season start shows the final standings (stored entries only, no live override)
  function merge(bots, real, stat, dim, frozen){
    const cl = C(), meUid = cl && cl.uid;
    const names = {}; real.forEach(r => names[r.name.toLowerCase()] = 1);
    let rows = bots.filter(b => !names[b.name.toLowerCase()]).concat(real);
    // my own value: use the live one (fresher than the doc)
    const mine = meUid && !frozen ? myStats(dim) : null;
    if (frozen && meUid) rows.forEach(r => { if (r.uid === meUid) r.me = true; });
    if (mine){
      rows = rows.filter(r => r.uid !== meUid);
      if (mine[stat] > 0) rows.push({ id: 'u_' + meUid, uid: meUid, name: cl.username, value: mine[stat], me: true });
    }
    rows.sort((a, b) => b.value - a.value || (a.id < b.id ? -1 : 1));
    const top = rows.slice(0, TOP);
    const meIdx = rows.findIndex(r => r.me);
    return { rows: top, me: mine ? { rank: meIdx >= 0 && meIdx < TOP ? meIdx + 1 : 0, value: mine[stat] } : null };
  }
  LB._merge = merge;

  /* ---------- Season 1 awards ----------
     Everyone on a Dimension 1 board (top 50, any stat) when the season starts gets the Founder's Crown; the top 3 also get the
     Shadow Champion Wings. Ranks come from the frozen boards (bots at the season tick + stored entries, which the rules stop
     updating at that moment), so every client computes the same result. Stored per account: localStorage tcs_s1_<uid>. */
  const AWARD_KEY = uid => 'tcs_s1_' + uid;
  LB.awardsFor = function(uid, realByStat){   // pure: {stat: rows} -> {founder, champion, ranks: {stat: rank}}
    const out = { founder: false, champion: false, ranks: {} }, bots = at(seasonTick(), 1);
    STATS.forEach(st => {
      const real = (realByStat[st] || []).map(r => Object.assign({}, r));
      const m = merge(bots[st], real, st, 1, true);
      const i = m.rows.findIndex(r => r.uid === uid);
      if (i >= 0){ out.ranks[st] = i + 1; out.founder = true; if (i < 3) out.champion = true; }
    });
    return out;
  };
  let awardBusy = null;
  LB.checkAwards = function(){
    const cl = C(), d = db();
    if (!cl || !cl.uid || !d || !seasonOpen()) return Promise.resolve(null);
    const have = TCS.store.getJSON(AWARD_KEY(cl.uid), null);
    if (have) return Promise.resolve(have);
    if (awardBusy) return awardBusy;
    const F = fb().F, uid = cl.uid, real = {};
    awardBusy = Promise.all(STATS.map(st => F.getDocs(F.query(F.collection(d, 'leaderboard'), F.orderBy(st, 'desc'), F.limit(TOP)))
      .then(qs => { real[st] = rowsOf(qs, st); })))
      .then(() => { const a = LB.awardsFor(uid, real); a.at = Date.now(); TCS.store.setJSON(AWARD_KEY(uid), a); return a; })
      .catch(e => { console.warn('season awards', e && e.code); return null; })
      .finally(() => { awardBusy = null; });
    return awardBusy;
  };
  // put the earned cosmetics into the loaded save (every profile, both dimensions) and celebrate once
  function applyAwards(a){
    const S = TCS.state, cl = C();
    if (!a || !S || !S.loaded || !(a.founder || a.champion)) return;
    const c = S.data.cosmetics; let fresh = false;
    if (a.founder && !c.founder){ c.founder = true; fresh = true; }
    if (a.champion && !c.shadowwings){ c.shadowwings = true; fresh = true; }
    if (!fresh) return;
    S.save();
    bus.emit('seasonAward', a);
    const seen = 'tcs_s1toast_' + (cl ? cl.uid : 'local');
    if (TCS.store.get(seen)) return;
    TCS.store.set(seen, '1');
    try { TCS.ui.toast('<b>' + (a.champion ? 'Top 3 in Dimension 1!' : 'Dimension 1 leaderboard!') + '</b><br><small>You earned ' +
      (a.champion ? "the Shadow Champion Wings + the Founder's Crown" : "the Founder's Crown") + ' - no one else will ever have ' + (a.champion ? 'them' : 'it') + '.</small>'); } catch(e){}
    try { TCS.audio.play('achievement'); } catch(e){}
  }
  LB._applyAwards = applyAwards;
  const awardsNow = () => { if (seasonOpen()) LB.checkAwards().then(applyAwards); };
  bus.on('load', () => setTimeout(awardsNow, 1500));
  setInterval(() => { if (TCS.state && TCS.state.loaded) awardsNow(); }, 60000);   // a game left open across the season start

  /* ---------- UI ---------- */
  const INK = '#1b1b1b';
  const g = inner => '<svg viewBox="0 0 40 40"><g stroke="' + INK + '" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">' + inner + '</g></svg>';
  const SWORDS = g('<path d="M8 6l18 18M32 6L14 24" fill="none" stroke-width="5"/><path d="M8 6l18 18M32 6L14 24" fill="none" stroke="#dfe7ee" stroke-width="2.4"/><path d="M22 26l6-6M18 26l-6-6" fill="none"/><path d="M27 28l5 5M13 28l-5 5" fill="none" stroke="#a8693a" stroke-width="4"/>');
  const ICON = st => {
    const I = (TCS.ui && TCS.ui.ICONS) || {};
    return { wins: SWORDS, logs: I.log, rebirths: I.sprout, acorns: I.acorn }[st] || '';
  };
  const TROPHY = () => ((TCS.ui && TCS.ui.ICONS) || {}).trophy || '🏆';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const fmt = v => (TCS.util && TCS.util.fmt) ? TCS.util.fmt(v) : String(Math.floor(v));

  let card, listEl, titleEl, meEl, btn, dimBtn, tab = 'logs', view = 0, shown = {}, timer = null, lastScroll = 0, pending = false, curTick = null, rowEls = {};
  // which dimension's boards are shown: before the season only Dimension 1; after it the Shadow Realm by default, Dimension 1 = final standings
  const viewDim = () => !seasonOpen() ? 1 : (view || 2);
  try { const t = localStorage.getItem('tcs_lb_tab'); if (STATS.indexOf(t) >= 0) tab = t; } catch(e){}

  function menuVisible(){ const m = document.getElementById('menu-root'); return !!(m && m.style.display !== 'none' && card && card.isConnected); }
  const isPhone = () => window.matchMedia('(max-width:820px)').matches;

  function build(){
    const root = document.getElementById('menu-root'); if (!root) return false;
    if (card && card.isConnected) return true;
    btn = document.createElement('button');
    btn.className = 'lb-btn btn card-panel'; btn.title = 'Leaderboards'; btn.setAttribute('aria-label', 'Leaderboards');
    btn.innerHTML = TROPHY();
    card = document.createElement('div');
    card.className = 'lb-card card-panel'; card.setAttribute('role', 'region'); card.setAttribute('aria-label', 'Leaderboards');
    card.innerHTML = '<div class="lb-head"><div class="lb-tabs" role="tablist">' +
      STATS.map(s => '<button class="lb-tab" role="tab" data-stat="' + s + '" title="' + TITLES[s] + '" aria-label="' + TITLES[s] + '">' + ICON(s) + '</button>').join('') +
      '</div><button class="lb-dim" title="Switch dimension" hidden></button><button class="lb-x" aria-label="Close">×</button></div><div class="lb-title outlined"></div><ol class="lb-list"></ol><div class="lb-me" hidden></div>';
    root.appendChild(btn); root.appendChild(card);
    listEl = card.querySelector('.lb-list'); titleEl = card.querySelector('.lb-title'); meEl = card.querySelector('.lb-me');
    card.addEventListener('pointerdown', e => e.stopPropagation());
    btn.addEventListener('pointerdown', e => e.stopPropagation());
    card.querySelectorAll('.lb-tab').forEach(b => b.onclick = () => { click(); LB.select(b.dataset.stat); });
    card.querySelector('.lb-x').onclick = () => { click(); LB.close(); };
    dimBtn = card.querySelector('.lb-dim');
    dimBtn.onclick = () => { click(); view = viewDim() === 2 ? 1 : 2; rowEls = {}; listEl.innerHTML = ''; listEl.scrollTop = 0; LB.refresh(true); };
    btn.onclick = () => { click(); LB.open(); };
    listEl.addEventListener('scroll', () => { lastScroll = performance.now(); }, { passive: true });
    listEl.addEventListener('pointerdown', () => { lastScroll = performance.now(); });
    return true;
  }
  const click = () => { try { TCS.audio.play('click'); } catch(e){} };

  LB.select = function(stat){
    if (STATS.indexOf(stat) < 0) return;
    tab = stat;
    try { localStorage.setItem('tcs_lb_tab', stat); } catch(e){}
    rowEls = {}; listEl.innerHTML = ''; listEl.scrollTop = 0;
    LB.refresh(true);
  };
  LB.open = function(){ if (!build()) return; card.classList.add('open'); document.body.classList.add('lb-open'); LB.refresh(); };
  LB.close = function(){ if (card) card.classList.remove('open'); document.body.classList.remove('lb-open'); };
  Object.defineProperty(LB, 'stat', { get: () => tab });

  // count a number up from its shown value
  function countTo(el, from, to){
    if (from === to || !(from > 0)){ el.textContent = fmt(to); el._v = to; return; }
    const t0 = performance.now(), D = 1200; el._v = to;
    const step = now => {
      if (el._v !== to) return;
      const k = Math.min(1, (now - t0) / D), e = 1 - Math.pow(1 - k, 3);
      el.textContent = fmt(from + (to - from) * e);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  let gen = 0, current = null;
  LB.board = () => current;
  LB.refresh = async function(force){
    if (!build()) return;
    const my = ++gen;
    const tk = nowTick() + (LB._offset || 0);
    const stat = tab, dim = viewDim(), frozen = dim === 1 && seasonOpen();
    const bots = at(tk, dim)[stat];
    const real = await fetchReal(stat, dim);
    if (my !== gen) return;
    const m = merge(bots, real, stat, dim, frozen);
    // don't move rows under a scrolling finger: retry shortly
    if (!force && performance.now() - lastScroll < 1500 && listEl.children.length){ if (!pending){ pending = true; setTimeout(() => { pending = false; LB.refresh(); }, 1600); } return; }
    curTick = tk; current = { stat, dim, frozen, tick: tk, rows: m.rows, me: m.me };
    render(m, stat, dim, frozen);
  };

  function render(m, stat, dim, frozen){
    card.dataset.stat = stat; card.dataset.dim = dim;
    dimBtn.hidden = !seasonOpen();
    dimBtn.textContent = dim === 2 ? 'DIM 1' : 'SHADOW';
    dimBtn.title = dim === 2 ? 'Dimension 1 final standings' : 'Shadow Realm';
    card.querySelectorAll('.lb-tab').forEach(b => { const on = b.dataset.stat === stat; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    titleEl.innerHTML = '<i>' + ICON(stat) + '</i>' + (dim === 2 ? 'Shadow Realm · ' : frozen ? 'Dimension 1 final · ' : 'Top 50 · ') + TITLES[stat];
    // FLIP: remember old positions
    const before = {}; Object.keys(rowEls).forEach(id => { before[id] = rowEls[id].offsetTop; });
    const oldRank = {}; Object.keys(rowEls).forEach(id => oldRank[id] = +rowEls[id].dataset.rank);
    const scroll = listEl.scrollTop;
    const keep = {};
    m.rows.forEach((r, i) => {
      let el = rowEls[r.id];
      if (!el){
        el = document.createElement('li');
        el.className = 'lb-row';
        el.innerHTML = '<span class="lb-rank"></span><span class="lb-name"></span><span class="lb-val"></span>';
        el.querySelector('.lb-name').textContent = r.name;
        rowEls[r.id] = el;
      }
      el.dataset.id = r.id; el.dataset.rank = i + 1;
      el.classList.toggle('me', !!r.me);
      el.classList.remove('g1', 'g2', 'g3'); if (i < 3) el.classList.add('g' + (i + 1));
      el.querySelector('.lb-rank').textContent = i + 1;
      const v = el.querySelector('.lb-val');
      countTo(v, v._v, r.value);
      keep[r.id] = 1;
      listEl.appendChild(el);   // moves into order
    });
    Object.keys(rowEls).forEach(id => { if (!keep[id]){ rowEls[id].remove(); delete rowEls[id]; } });
    listEl.scrollTop = scroll;
    // animate moves + flash climbers
    m.rows.forEach(r => {
      const el = rowEls[r.id], was = before[r.id];
      if (was === undefined){ if (Object.keys(before).length){ el.classList.remove('new'); void el.offsetWidth; el.classList.add('new'); } return; }
      const dy = was - el.offsetTop;
      if (dy){
        el.style.transition = 'none'; el.style.transform = 'translateY(' + dy + 'px)';
        requestAnimationFrame(() => { el.style.transition = ''; el.style.transform = ''; });
      }
      if (oldRank[r.id] > +el.dataset.rank){ el.classList.remove('up'); void el.offsetWidth; el.classList.add('up'); }
    });
    if (!m.rows.length){ meEl.hidden = false; meEl.textContent = dim === 2 ? 'The Shadow Realm just opened - be the first on the board!' : 'No one here yet'; return; }
    if (m.me && !m.me.rank && m.me.value > 0){
      const v = m.me.value, one = v === 1, unit = { wins: one ? 'duel win' : 'duel wins', logs: one ? 'log' : 'logs', rebirths: one ? 'rebirth' : 'rebirths', acorns: one ? 'acorn' : 'acorns' }[stat] || '';
      meEl.hidden = false; meEl.textContent = 'You · ' + fmt(v) + ' ' + unit + ' · not in top 50 yet';
    }
    else meEl.hidden = true;
  }

  function loop(){
    if (timer) return;
    let last = null;
    timer = setInterval(() => {
      if (!menuVisible()){ last = null; stopLive(); return; }
      const tk = nowTick();
      if (tk !== last){ last = tk; if (tk !== curTick) LB.refresh(); }
    }, 1000);
  }

  LB.init = function(){
    if (!build()) return;
    LB.refresh(true);
    loop();
    bus.on('menuOpen', () => { build(); LB.close(); LB.refresh(true); });
    bus.on('gameStart', () => LB.close());
    bus.on('cloudUser', () => LB.refresh(true));
    bus.on('logout', () => LB.refresh(true));
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && card && card.classList.contains('open')) LB.close(); });
  };
})();
