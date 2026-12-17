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
  const TICK_MS = 10000, TOP = 50, BOT_N = 470, OLD_N = 190;   // bots 190-449 (added Nov 30) are heavy grinders, 450-469 elite (see ELITE_N)
  const STATS = ['wins', 'logs', 'rebirths', 'acorns'];
  const TITLES = { wins: 'Duel Wins', logs: 'Logs', rebirths: 'Rebirths', acorns: 'Acorns', elo: 'Elo', bosses: 'Boss Wins' };
  const GLOBAL = { elo: 1, bosses: 1 };   // one board for all dimensions
  const TABS = STATS.concat(['elo', 'bosses']);   // + the ranked Elo board (Shadow Realm timeline only, never frozen, no awards)
  const EPOCH = Date.UTC(2026, 9, 1);   // day 0 of the bot timeline (2026-10-01)
  // Dimension 1 bots speed up in steps (no jumps: each step only multiplies the hours played after it):
  // x2.5 from 8 AM Eastern Nov 30, x5 from 11:30 AM Eastern Nov 30
  const SPEED_STEPS = [[(Date.UTC(2026, 10, 30, 13, 0, 0) - EPOCH) / 3600000, 2.5], [(Date.UTC(2026, 10, 30, 16, 30, 0) - EPOCH) / 3600000, 5]];
  const SPEED_FROM_H = SPEED_STEPS[0][0];
  // elite players (last ELITE_N bots) enter the Dimension 1 boards at 12:30 PM Eastern Nov 30
  const ELITE_H = (Date.UTC(2026, 10, 30, 17, 30, 0) - EPOCH) / 3600000;
  // Season 1 (data.js SEASON_AT): Dimension 1 boards freeze at that moment; the Shadow Realm boards (leaderboard2) start from 0
  const SEASON_AT = (TCS.data && TCS.data.SEASON_AT) || Date.UTC(2026, 11, 2, 2, 0, 0);
  const seasonOpen = () => Date.now() >= SEASON_AT;
  // Season 2 (data.js SEASON2_AT): the Shadow Realm boards freeze, the Sky Isles boards (leaderboard3) start from 0
  const SEASON2_AT = (TCS.data && TCS.data.SEASON2_AT) || Date.UTC(2026, 11, 10, 2, 0, 0);
  const season2Open = () => Date.now() >= SEASON2_AT;
  const liveDim = () => season2Open() ? 3 : seasonOpen() ? 2 : 1;   // the board players write to now; older ones are final standings
  const DIM_AT = { 2: SEASON_AT, 3: SEASON2_AT };
  const SLOW_AT = Date.UTC(2026, 11, 15, 13, 30), SLOW = 0.65;   // Sky Isles board players: from Dec 15 2026 13:30 UTC they gain 35% slower (no drop)
  const FAST_AT = Date.UTC(2026, 11, 7, 18, 0), FAST = 2;   // Shadow Realm / Sky Isles board players: 2x pace from Dec 7 2026 18:00 UTC
  const SHADOW_SHIFT_H = 13;
  const DAY_H = 24;
  const LOG_BOOST = 4;   // logs board: bots hold 4x more (see swing)

  /* ---------- seeded PRNG ---------- */
  function hash(a, b){   // two ints -> uint32
    let h = (Math.imul(a | 0, 0x9E3779B1) ^ Math.imul((b | 0) + 0x7F4A7C15, 0x85EBCA77)) >>> 0;
    h ^= h >>> 16; h = Math.imul(h, 0x7FEB352D) >>> 0; h ^= h >>> 15; h = Math.imul(h, 0x846CA68B) >>> 0; h ^= h >>> 16;
    return h >>> 0;
  }
  const h01 = (a, b) => hash(a, b) / 4294967296;
  function mulberry(seed){ return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  /* ---------- names: hand-written word lists, fixed by seed ----------
     makeHandles(seed, n, taken, plan) -> {names, kinds}: Roblox-style handles (lily2011, maple_drift, NotMarcus, benjii_ ...),
     ~2.5% trash-talk style (kind 'toxic', all pass the chat filter), ~4% romanized Korean/Japanese (kind 'kj'), the rest 'normal'.
     plan(i) can force a kind for index i. taken = lower-case names to skip (other pool, real players). Shared with matchmaking.js. */
  const GIVEN = ['jake','noah','liam','mason','ethan','owen','lucas','leo','max','sam','ben','eli','finn','kai','ryan','tyler','logan','caleb','dylan','jack',
    'jaxon','marcus','carl','dan','aiden','brody','carter','colton','easton','gavin','hudson','hunter','isaac','jayden','jonah','kaden','landon','levi','miles','nate',
    'parker','reid','ryder','silas','tanner','tristan','wyatt','zane','cody','derek','devin','evan','grant','jesse','kyle','luke','malik','nolan','oliver','riley',
    'emma','mia','ava','lily','zoey','ella','maddie','chloe','ruby','nora','grace','gracie','ivy','hailey','sophie','abby','luna','jess','kayla','mila','rosie',
    'addison','aubrey','bella','brooke','callie','claire','daisy','eden','elise','emily','harper','hazel','jade','josie','katie','kenzie','layla','lexi','lucy','macy',
    'maya','molly','nina','paige','piper','quinn','reese','sadie','sienna','skye','stella','tessa','violet','willow','ava','amara','aria','cami','dani','evie',
    'marco','diego','mateo','luca','jonas','felix','arjun','ravi','hugo','theo','oscar','milo','nico','omar','yusuf','ana','sofia','elena','freya','santi',
    'benji','tommy','danny','bobby','charlie','georgie','teddy','frankie','alex','jordan','casey','jamie','robin','sky','rowan','sage','emery','blake','drew'];
  const ADJ = ['maple','frosty','peachy','sleepy','sneaky','lazy','salty','spicy','chill','cozy','fuzzy','lucky','turbo','hyper','mega','tiny','silly','sunny','misty','dusty',
    'crispy','toasty','rusty','swift','quiet','wild','mossy','foggy','snowy','stormy','golden','silver','minty','cloudy','happy','grumpy','bouncy','soggy','crunchy','mellow',
    'red','blue','green','purple','pink','neon','pixel','cosmic','lunar','solar','shadow','ghost','echo','frozen','faded','lost','super','ultra','retro','baby'];
  const NOUN = ['drift','pine','elm','oak','axe','twig','stump','acorn','bark','log','cedar','birch','spruce','willow','sap','sprout','moss','leaf','fern','branch',
    'fox','bear','wolf','otter','owl','hawk','moose','raccoon','panda','frog','duck','goose','bunny','kitty','pup','tiger','shark','dragon','dino','gecko',
    'toast','waffle','pickle','noodle','taco','muffin','nugget','potato','cookie','donut','mango','kiwi','peach','berry','boba','ramen','sushi','pretzel','churro','bean',
    'storm','comet','rocket','blaze','spark','ember','cloud','rain','wave','star','moon','sky','ninja','pirate','knight','wizard','gamer','queen','king','legend'];
  const TREEY = ['Redwood','Timber','Lumber','Chop','Oak','Pine','Maple','Birch','Cedar','Acorn','Sawdust','Splinter','Stump','Bark','Twig','Axe','Logjam','Woody','Sappy','Hatchet'];
  const ALLIT = ['Turbo','Rocket','Mighty','Sneaky','Lucky','Crazy','Captain','Silly','Big','Lil','Dino','Ninja','Pixel','Funky','Jolly','Mega','Happy','Grumpy','Baby','Wacky',
    'Frosty','Kooky','Noodle','Pickle','Disco','Soggy','Chunky','Zippy','Chop','Bouncy','Goofy','Hyper','Toasty','Rusty','Dizzy','Peppy','Bubbly','Sleepy','Speedy','Tiny'];
  const TOXIC = ['HAHAEZNOOB','EZclap','urSoSlow','getRektLOL','uMadBro','tooEZ4me','cryMoreLOL','ImBetterThanU','uR_trash','ezpz_noob','LOLurBad','sitDownKid',
    'noobDestroyer','2EZ4U','GGnoRe','cantTouchMe','crybaby_lol','uCantChop','stayMad','ratioLOL','skillIssue','getGoodKid','ur_so_bad','EZWIN_LOL','noob_slayer',
    'LMAOurSlow','imTooGood','byeNoob','trashTier','YouLostLOL','bozo_lol','keepCrying','ggEZ','ClapOnSight','eZgame','noobsOnly','sweatLord','uLostAgain','tryHarderLOL','RIPnoobs'];
  const KJ = ['minjun','jiwoo','hyunwoo','seojun','jihoon','doyun','haeun','seoyeon','jiho','yejin','sumin','minji','taeyang','eunbi','jisoo','junho','sungmin','yuna',
    'haruto','sakura','kenta','sora','aoi','daiki','ren','yuto','hina','riku','mei','kaito','sota','yui','takumi','hiro','akira','yuki','rin','koharu','ichika','nanami',
    'kenji','shun','emi','haru','ryota','misaki','tsubasa','kazu'];
  const KR = new Set(KJ.slice(0, 18));
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  // REAL_TAKEN: usernames real players already use on the live leaderboard (fetched 2026-11-30); bots never take them
  const REAL_TAKEN = ['crochet','luke','masteroftiki','theyluv_luciaaa','lilsquirt','limmm','ehhhhhhhh123','bananas','aayu','dewalikestraykid','st0atlov3r',
    'azsilly3','cube1234','something_','charlieboiboi','shiv','justawasd','yatzy7521','kaboom_67','tree'];
  function makeHandles(seed, n, taken, plan){
    const r = mulberry(seed), pick = a => a[Math.floor(r() * a.length)], num = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
    const two = () => String(num(0, 99)).padStart(2, '0'), yr = () => r() < 0.6 ? String(num(2008, 2016)) : String(num(8, 16)).padStart(2, '0');
    const dbl = s => s + s.slice(-1);                                   // lily -> lilyy
    const g = () => { const x = pick(GIVEN); return r() < 0.15 ? dbl(x) : x; };
    const normal = [
      [6, () => g() + yr()],                                            // lilyy2011
      [5, () => pick(GIVEN) + '_' + String.fromCharCode(97 + num(0, 25))],   // gracie_g
      [5, () => { const x = pick(GIVEN); return pick([cap(x) + 'Plays', x + '_plays', x + 'yt', x + '_ttv', 'ttv_' + x, cap(x) + 'YT', x + 'plays' + two()]); }],
      [7, () => pick(ADJ) + '_' + pick(NOUN)],                          // maple_drift
      [5, () => cap(pick(ADJ)) + cap(pick(NOUN))],                      // FrostyFox
      [4, () => 'its' + cap(g()) + pick(['', '', 'x', '_', 'a'])],     // itsKaylaa
      [3, () => 'Not' + cap(pick(GIVEN))],                              // NotMarcus
      [6, () => pick(ADJ) + pick(NOUN) + pick(['', two(), String(num(1, 9)), '_'])],   // frostyaxe, logjam99
      [5, () => { const a = pick(NOUN), b = pick(GIVEN); return r() < 0.5 ? a + '_' + b : b + '_' + a; }],   // kiwi_kai
      [4, () => dbl(pick(GIVEN)) + '_'],                                // benjii_
      [4, () => { const f = pick(GIVEN), w = ALLIT.concat(TREEY).filter(x => x[0].toLowerCase() === f[0]); return (w.length ? pick(w) : pick(ALLIT)) + cap(f); }],   // RedwoodRex
      [4, () => { const f = pick(GIVEN); return pick(NOUN.filter(x => x[0] === f[0]).concat([pick(NOUN)])) + '_' + f + '_' + two(); }],   // dino_dan_08
      [3, () => pick(TREEY) + cap(pick(NOUN)) + pick(['', '', two()])], // TimberWolf, LogjamToast12
      [3, () => pick(TREEY).toLowerCase() + pick(['', '_', '']) + pick(GIVEN)],   // oakmila
      [3, () => g() + pick(['lol', 'xd', 'irl', '_official', 'gaming', 'z', '_x', 'boo', 'bear'])],
      [3, () => cap(pick(GIVEN)) + pick(['', '', '_']) + cap(pick(NOUN))],   // JaxonBlaze
      [2, () => pick(GIVEN) + pick(GIVEN)],                              // lilyjack (twins / BFF)
      [2, () => pick(['real', 'the', 'just', 'lil', 'big', 'im', 'only']) + pick([cap(g()), '_' + g(), cap(pick(NOUN))])],
      [3, () => pick(ADJ) + pick(GIVEN) + pick(['', two()])]            // sleepyzoey
    ];
    const total = normal.reduce((a, x) => a + x[0], 0);
    const normalName = () => { let k = r() * total; for (const [w, f] of normal){ if ((k -= w) < 0) return f(); } return normal[0][1](); };
    const kjName = () => { const x = pick(KJ), jp = !KR.has(x);
      return pick([x + '_' + x[0], cap(x) + two(), x + yr(), x + '_x', x + two(), cap(x) + '_' + (jp ? 'JP' : 'KR'), x + (jp ? pick(['_chan', '_desu', '_kun']) : pick(['_k', 'ie', '_ssi'])), x + '_' + pick(NOUN)]); };
    const toxicName = () => { const t = pick(TOXIC); return r() < 0.45 ? t : t + pick([two(), String(num(1, 9)), '_', 'x', 'XD']); };
    const xx = () => 'xX' + cap(pick(ADJ)) + cap(pick(NOUN)) + 'Xx';
    const names = [], kinds = [], seen = {};
    REAL_TAKEN.forEach(x => { seen[x] = 1; });
    (taken || []).forEach(x => { seen[String(x).toLowerCase()] = 1; });
    for (let i = 0; i < n; i++){
      const forced = plan ? plan(i) : null;
      for (;;){
        const k = r(), kind = forced || (k < 0.022 ? 'toxic' : k < 0.062 ? 'kj' : 'normal');
        const nm = kind === 'toxic' ? toxicName() : kind === 'kj' ? kjName() : (r() < 0.006 ? xx() : normalName());
        const low = nm.toLowerCase();
        if (!/^[A-Za-z0-9_]{4,16}$/.test(nm) || seen[low]) continue;
        seen[low] = 1; names.push(nm); kinds.push(kind); break;
      }
    }
    return { names, kinds };
  }
  // 450 players (0-189 original, 190-449 grinders) + ELITE_N elite players at the end: normal names, exactly one trash-talker
  const ELITE_N = 20, ELITE_TOXIC = 13;
  // returning players: the old top 10 keep their original names (index -> name) and grow fast from BOOST_H (see boost below)
  const RETURNING = { 76: 'Ben_N', 86: 'ziggy_bear', 96: 'caleb_plays', 85: 'LogSnap27', 30: 'GOOSE562', 106: 'milo_plays', 34: 'cosmicguy73', 113: 'Tyler_I', 13: 'freya_plays' };
  const BOOST_H = (Date.UTC(2026, 10, 30, 21, 30, 0) - EPOCH) / 3600000;   // 4:30 PM Eastern Nov 30
  const NAMES = makeHandles(20261130, BOT_N, null, i => i < BOT_N - ELITE_N ? null : i === BOT_N - ELITE_N + ELITE_TOXIC ? 'toxic' : 'normal');
  // (passing them to makeHandles as taken would shift every later name, so a clash is renamed afterwards instead)
  (function(){ const back = {}; Object.values(RETURNING).forEach(n => { back[n.toLowerCase()] = 1; });
    NAMES.names.forEach((n, i) => { if (!RETURNING[i] && back[n.toLowerCase()]) NAMES.names[i] = n.slice(0, 15) + '_'; }); })();
  Object.keys(RETURNING).forEach(i => { NAMES.names[i] = RETURNING[i]; NAMES.kinds[i] = 'normal'; });
  // players from other regions: ~7% of names (plus 3 elite players) in Korean / Chinese / Japanese script (kind 'native'; never the returning top 10)
  (function natives(){
    const KO = ['민준','서연','지훈','하은','도윤','지우','예준','수아','시우','하준','김민수','나무꾼','도끼왕','별빛','하늘','감자','토끼','곰돌이','초코','민지','태양','은비','준호','유나'];
    const ZH = ['小龙','阿杰','小明','伐木王','大熊猫','星辰','王者归来','小雨','李伟','张浩','天天砍树','森林之王','橙子','小鱼儿','风之子','陈晨','阿宝','小飞侠','老王','月亮'];
    const JA = ['さくら','はると','ゆいちゃん','木こり太郎','ひなた','そうた','りく','みお','たくみ','あおい','ハルト','ユウキ','斧の達人','こはる','もちもち','ねこまる','ソラ','れん'];
    const r = mulberry(4646), pick = a => a[Math.floor(r() * a.length)], seen = {}, usedBase = {};
    NAMES.names.forEach(n => { seen[n.toLowerCase()] = 1; });
    NAMES.names.forEach((n, i) => {
      const eliteNative = [2, 7, 16].indexOf(i - (BOT_N - ELITE_N)) >= 0;
      if (RETURNING[i] || NAMES.kinds[i] === 'toxic' || (!eliteNative && h01(i, 4747) >= 0.07)) return;
      for (;;){
        const k = r(), base = pick(k < 0.4 ? KO : k < 0.7 ? ZH : JA), tail = r() < 0.5 ? '' : r() < 0.5 ? String(Math.floor(r() * 99) + 1) : '_' + String(Math.floor(r() * 99) + 1).padStart(2, '0');
        const nm = base + tail; if (seen[nm.toLowerCase()] || usedBase[base]) continue;
        seen[nm.toLowerCase()] = 1; usedBase[base] = 1; NAMES.names[i] = nm; NAMES.kinds[i] = 'native'; break;
      }
    });
  })();
  // solucky: a leaderboard player whose username is also a real account (the owner plays it), so it is NOT a bot name
  // (isBot is false: it can be signed up and friended like anyone). Its board row is the bot's; a real solucky entry is hidden.
  const SOLUCKY = 'solucky';
  (function(){ const i = NAMES.names.indexOf('cosmicchurro_'); if (i >= 0){ NAMES.names[i] = SOLUCKY; NAMES.kinds[i] = 'normal'; } })();
  // the #1 duel wins player: username gg_parker (was parker2008), display name BANTHEWG
  (function(){ const i = NAMES.names.indexOf('parker2008'); if (i >= 0) NAMES.names[i] = 'gg_parker'; })();
  // display names some board players use ("GG_" + their username); the board shows them with a faint @username
  const BOT_DISPLAY = {}; ['solucky', 'green_pirate', 'dustyknight6', 'SuperRocket'].forEach(n => { BOT_DISPLAY[n.toLowerCase()] = 'GG_' + n; });
  BOT_DISPLAY.gg_parker = 'BANTHEWG';
  // ~10% of board players use a LOG_ / log_ / LOG display name (fixed per name, so every client shows the same)
  NAMES.names.forEach((n, i) => { const low = String(n).toLowerCase(); if (BOT_DISPLAY[low] || low === SOLUCKY || h01(i, 9191) >= 0.10) return;
    const pre = ['LOG_', 'log_', 'LOG'][Math.floor(h01(i, 9292) * 3)]; BOT_DISPLAY[low] = (pre + n).slice(0, 16); });
  function makeNames(){ return NAMES.names; }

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
  const BOTS = makeBots(), BASE_PARAMS = BOTS.map(b => Object.assign({}, b));   // BASE_PARAMS: before the elite calibration (Shadow Realm uses these)
  /* elite players (the last ELITE_N): appear at ELITE_H already inside the Dimension 1 top 25 of every board (just below the top 4-5,
     calibrated against everyone else at that moment) and then gain effective hours ~10x faster than the top normal players.
     In the Shadow Realm they are ordinary grinders (their regular params above). */
  (function elites(){
    const base = BOTS.slice(0, BOT_N - ELITE_N), at = s => base.map(b => botStats(b, ELITE_H, 1)).filter(Boolean).map(x => x[s]).sort((a, b) => b - a);
    const V = {}; STATS.forEach(s => { V[s] = at(s); });
    const top = base.map(b => ({ b, R: (botStats(b, ELITE_H, 1) || { rebirths: 0 }).rebirths })).sort((a, b) => b.R - a.R).slice(0, 25);
    const pace = top.reduce((a, x) => a + (effHours(x.b, ELITE_H + 24, 1) - effHours(x.b, ELITE_H, 1)) / 24, 0) / top.length;
    // slot k (0..19) -> value between the non-elite players ranked p and p+1 (p = 4 or 5): elite ranks ~5-25 on each board
    const target = (s, k) => { const p = k < 10 ? 4 : 5, j = k < 10 ? k : k - 10, hi = V[s][p - 1], lo = V[s][p];
      return lo + (hi - lo) * (1 - (j + 0.5) / 10); };
    const order = s => { const r = mulberry(hash(ELITE_N, STATS.indexOf(s) + 99)), a = [...Array(ELITE_N).keys()];
      for (let i = a.length - 1; i > 0; i--){ const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const O = {}; STATS.forEach(s => { O[s] = order(s); });
    BOTS.slice(BOT_N - ELITE_N).forEach((b, k) => {
      const skill = 0.9, R = Math.max(1, Math.round(target('rebirths', O.rebirths[k])));
      const T = SIM_H[R] + 0.5 * (SIM_H[R + 1] - SIM_H[R]), H0 = T / skill;
      const Rf = rebirthsOf(T), Rs = R - 1 >= 0 ? R : 1, slope = SIM_LG[R + 1] - SIM_LG[R];
      const earned = Math.pow(10, log10LogsAt(Rf)) * (1 - Math.pow(10, -slope * (Rf - R)));
      Object.assign(b, { skill, join: Math.floor(ELITE_H / DAY_H),
        duel: (target('wins', O.wins[k]) + 0.5) / H0,
        acK: (target('acorns', O.acorns[k]) + 0.5) / acornsAt(Rs),
        logK: target('logs', O.logs[k]) / (earned * 0.3),
        elite: { H0, G: pace * 10 * (0.85 + 0.3 * h01(b.i, 5151)) } });
    });
  })();
  /* returning players: from BOOST_H they gain effective hours at about the elite pace (no jump: they continue from where they are) */
  (function boost(){
    const elites = BOTS.slice(BOT_N - ELITE_N), G = elites.reduce((a, b) => a + b.elite.G, 0) / elites.length;
    Object.keys(RETURNING).forEach(i => { const b = BOTS[i]; b.boost = { H0: effHours(b, BOOST_H, 1), G: G * (0.9 + 0.25 * h01(b.i, 6161)) }; });
  })();
  // the same players in the Shadow Realm: everyone starts at 0 when it opens and joins over the first week
  const SBOTS = BASE_PARAMS.map(b => Object.assign({}, b, { id: 's' + b.i, join: Math.floor(Math.pow(h01(b.i, 4242), 2) * 8), life: b.life * 0.8,
    hpd: b.hpd * (0.7 + 0.8 * h01(b.i, 4343)), skill: Math.min(0.95, b.skill * (0.9 + 0.2 * h01(b.i, 4444))) }));
  // ... and in the Sky Isles (Season 2): again from 0, joining over the first week, with their own fresh pace
  const KBOTS = BASE_PARAMS.map(b => Object.assign({}, b, { id: 'k' + b.i, join: Math.floor(Math.pow(h01(b.i, 5252), 2) * 8), life: b.life * 0.8,
    hpd: b.hpd * (0.7 + 0.8 * h01(b.i, 5353)), skill: Math.min(0.95, b.skill * (0.9 + 0.2 * h01(b.i, 5454))) }));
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
  // logs board swings: every 2 minutes a player may have spent a pile on upgrades (drop to lo..x0.5) or won a duel (x2..x4.5)
  function swing(b, tHours, lo){
    const slot = Math.floor(tHours * 30), e = h01(b.i * 53 + 7, slot), v = h01(b.i * 59 + 3, slot);
    return e < 0.25 ? lo + (0.5 - lo) * v : e > 0.85 ? 2 + 2.5 * v : 1;
  }
  // logs a bot HOLDS right now (the logs board shows current logs, like real players): a share of what it has
  // earned this stage. It climbs while chopping, drops when it buys upgrades, and starts near 0 after a rebirth.
  function heldLogs(b, Rf, tHours){
    const R = Math.min(Math.floor(Rf), SIM_LG.length - 2), k = Rf - R;
    const slope = SIM_LG[R + 1] - SIM_LG[R];
    const earnedThisStage = Math.pow(10, log10LogsAt(Rf)) * (1 - Math.pow(10, -slope * k));
    if (b.elite) return LOG_BOOST * swing(b, tHours, 0.5) * b.logK * earnedThisStage * (0.26 + 0.08 * drift(b.i * 31 + 11, tHours));   // elite: steadier hoard
    const share = 0.04 + 0.56 * drift(b.i * 31 + 11, tHours * 3) * (0.97 + 0.06 * h01(b.i * 977 + 5, Math.floor(tHours * 360)));
    return LOG_BOOST * swing(b, tHours, 0.15) * b.logK * earnedThisStage * share;
  }
  // effective played hours (Dimension 1 includes the speed steps; elite players: their own steady pace from ELITE_H)
  function effHours(b, tHours, dim){
    dim = dim === 3 ? 3 : dim === 2 ? 2 : 1;
    if (b.elite && dim < 2) return tHours < ELITE_H ? 0 : b.elite.H0 + b.elite.G * (tHours - ELITE_H);
    if (b.boost && dim < 2 && tHours > BOOST_H) return b.boost.H0 + b.boost.G * (tHours - BOOST_H);
    let H = hoursAt(b, tHours);
    // Shadow Realm bot days start 13 h before the opening (8 AM ET), so evening players start right away; only hours after it count
    if (dim >= 2){
      const base = x => x <= SHADOW_SHIFT_H ? 0 : hoursAt(b, x) - hoursAt(b, SHADOW_SHIFT_H);
      // from FAST_AT the live boards' players play twice as fast (the Sky Isles: from their opening)
      const t0 = DIM_AT[dim] - SHADOW_SHIFT_H * 3600000, tF = (FAST_AT - t0) / 3600000;
      const fast = x => { const h = base(x); return x > tF ? h + (FAST - 1) * (h - base(Math.max(tF, SHADOW_SHIFT_H))) : h; };
      H = fast(tHours);
      // from SLOW_AT (Sky Isles) only 65% of the hours after it count: values keep climbing from where they were, just slower
      const tS = (SLOW_AT - t0) / 3600000;
      if (dim === 3 && tHours > tS){ const hS = fast(tS); H = hS + SLOW * (H - hS); }
    }
    if (dim < 2 && tHours > SPEED_FROM_H){
      let out = hoursAt(b, SPEED_STEPS[0][0]);
      SPEED_STEPS.forEach(([from, k], j) => {
        if (tHours <= from) return;
        const to = j + 1 < SPEED_STEPS.length ? Math.min(tHours, SPEED_STEPS[j + 1][0]) : tHours;
        out += k * (hoursAt(b, to) - hoursAt(b, from));
      });
      H = out;
    }
    return H;
  }
  function botStats(b, tHours, dim){
    const H = effHours(b, tHours, dim);
    if (H <= 0) return null;
    const Rf = rebirthsOf(H * b.skill), R = Math.floor(Rf);
    return {
      wins: Math.floor(H * b.duel),
      logs: Math.floor(heldLogs(b, Rf, tHours)),
      rebirths: R,
      acorns: Math.floor(acornsAt(R) * b.acK)
    };
  }
  // bots-only top 50 per stat at a tick. dim 1: frozen at the Season 1 start; dim 2: hours since the Shadow Realm opened (frozen at
  // the Season 2 start); dim 3: hours since the Sky Isles opened
  const seasonTick = () => Math.floor(SEASON_AT / TICK_MS);
  const season2Tick = () => Math.floor(SEASON2_AT / TICK_MS);
  function at(tick, dim){
    dim = dim === 3 ? 3 : dim === 2 ? 2 : 1;
    if (dim === 1) tick = Math.min(tick, seasonTick());
    if (dim === 2) tick = Math.min(tick, season2Tick());
    const t = (tick * TICK_MS - (dim >= 2 ? DIM_AT[dim] - SHADOW_SHIFT_H * 3600000 : EPOCH)) / 3600000, out = {};
    const all = (dim >= 2 ? (t > SHADOW_SHIFT_H ? (dim === 3 ? KBOTS : SBOTS) : []) : BOTS).map(b => ({ b, s: botStats(b, t, dim) })).filter(x => x.s);
    STATS.forEach(st => {
      out[st] = all.filter(x => x.s[st] > 0).map(x => ({ id: x.b.id, name: x.b.name, value: x.s[st] }))
        .sort((a, b) => b.value - a.value || (a.id < b.id ? -1 : 1)).slice(0, TOP);
    });
    return out;
  }
  const nowTick = () => Math.floor(Date.now() / TICK_MS);
  // Season 2: about half of the Shadow Realm's final top 50 (any board) carry on into the Sky Isles: they play there from day one
  // at their Shadow Realm pace (a little faster), so familiar names show up on the Sky boards
  (function carryOver(){
    const fin = at(season2Tick(), 2), seen = {};
    STATS.forEach(st => (fin[st] || []).forEach(r => { seen[r.name] = 1; }));
    KBOTS.forEach((k, i) => { if (!seen[k.name] || h01(k.i, 6262) >= 0.55) return; const s = SBOTS[i];
      Object.assign(k, { join: 0, hpd: s.hpd * (1 + 0.25 * h01(k.i, 6363)), skill: s.skill, life: s.life, floor: s.floor, carried: true }); });
  })();
  // one board player's stats at a tick (same clock as at()); null if they haven't played yet
  function statsOfBot(name, dim, tick){
    dim = dim === 3 ? 3 : dim === 2 ? 2 : 1; tick = tick == null ? nowTick() : tick;
    if (dim === 1) tick = Math.min(tick, seasonTick());
    if (dim === 2) tick = Math.min(tick, season2Tick());
    const b = (dim === 3 ? KBOTS : dim === 2 ? SBOTS : BOTS).find(x => x.name === name); if (!b) return null;
    const t = (tick * TICK_MS - (dim >= 2 ? DIM_AT[dim] - SHADOW_SHIFT_H * 3600000 : EPOCH)) / 3600000;
    return dim >= 2 && t <= SHADOW_SHIFT_H ? null : botStats(b, t, dim);
  }

  /* ranked Elo board (bots). Ranked opened RANKED_AT: everyone starts at 400. About 3 in 4 Shadow Realm players play
     ranked (a share of their play time). Each has a level E* (skill + luck: most settle 400-800, a few reach 1100-1500,
     some sink below 400) and gets there fast: e = 400 + (E* - 400)(1 - e^{-ranked hours / 1.2 h}), so a bot's first
     session already moves it most of the way. Only bots that have played ranked since the opening are listed. */
  const RANKED_AT = Date.UTC(2026, 11, 4, 20, 30);
  function botElo(b, t2, tL){   // t2 / tL: hours on the Shadow Realm timeline (now / ranked opening)
    if (h01(b.i, 7771) >= 0.75) return 0;
    const P = (hoursAt(b, t2) - hoursAt(b, tL)) * (0.3 + 0.5 * h01(b.i, 7772));
    if (!(P > 0)) return 0;
    const u = h01(b.i, 7773), top = b.i >= BOT_N - ELITE_N ? 350 : 0;
    const E = 340 + top + 1150 * Math.pow(u, 2.2) * (0.55 + 0.5 * b.skill);
    const e = 400 + (E - 400) * (1 - Math.exp(-P / 1.2)) + 14 * (drift(b.i * 17 + 5, t2) - 0.5) * Math.min(1, P);
    return Math.max(100, Math.round(e));
  }
  function eloBoard(tick){
    const z = SEASON_AT - SHADOW_SHIFT_H * 3600000, t2 = (tick * TICK_MS - z) / 3600000, tL = (RANKED_AT - z) / 3600000;
    if (t2 <= tL) return [];
    return SBOTS.map(b => ({ id: b.id, name: b.name, value: botElo(b, t2, tL) })).filter(r => r.value > 0)
      .sort((a, b) => b.value - a.value || (a.id < b.id ? -1 : 1)).slice(0, TOP);
  }

  /* boss wins board (co-op raids): everyone starts at 0 at BOSS_AT. Most board players raid with a fixed party (2-4), so party
     members win together and stay within a few wins of each other. A party's pace = the duel wins gained since BOSS_AT by one Sky
     Isles player, BOSS_DIV times slower. The top two are a pair that always raids together: BOSS_LEAD above the best other
     party (so ~5.5x slower than the top duel wins), never more than 2 wins apart. Every count only goes up. */
  const BOSS_AT = Date.UTC(2026, 11, 16, 3, 0), BOSS_DIV = 6, BOSS_LEAD = 1.1;
  const bossZ = SEASON2_AT - SHADOW_SHIFT_H * 3600000, bossH0 = (BOSS_AT - bossZ) / 3600000;
  const bossPace = (b, t) => Math.max(0, effHours(b, t, 3) - effHours(b, bossH0, 3)) * b.duel / BOSS_DIV;
  let bossCast = null;
  function bossParties(){
    if (bossCast) return bossCast;
    const refs = KBOTS.map(b => ({ b, g: bossPace(b, bossH0 + 14 * DAY_H) })).sort((a, b) => b.g - a.g || a.b.i - b.b.i).map(x => x.b);
    const names = refs.filter(b => b.name !== SOLUCKY);   // solucky is a real account: only their own wins count here
    const pair = names.slice(2, 4), shuf = (l, k) => l.map(b => ({ b, r: h01(b.i, k) })).sort((a, b) => a.r - b.r).map(x => x.b);
    const same = shuf(names.slice(0, 2).concat(names.slice(4, 50)), 6161), other = shuf(names.slice(150, 300), 6262).slice(0, 12);   // faces from the other boards + a few new ones
    const crowd = []; same.forEach((b, i) => { crowd.push(b); if (i % 4 === 1 && other.length) crowd.push(other.pop()); });
    const parties = [];
    for (let i = 0, j = 0; i < crowd.length; j++){
      const u = h01(j, 6363), n = u < 0.35 ? 1 : u < 0.7 ? 2 : u < 0.88 ? 3 : 4;
      parties.push({ ref: refs[j * 3], who: crowd.slice(i, i + n) }); i += n;
    }
    return bossCast = { pair, parties };
  }
  function bossBoard(tick){
    const t = (tick * TICK_MS - bossZ) / 3600000; if (t <= bossH0) return [];
    const c = bossParties(), rows = []; let best = 0;
    const add = (b, v) => { if (v > 0) rows.push({ id: 'r' + b.i, name: b.name, value: v }); };
    c.parties.forEach(p => {
      const x = bossPace(p.ref, t), n = Math.floor(x); best = Math.max(best, x);
      p.who.forEach((b, k) => { let v = n; if (k) for (let w = 1; w <= n; w++) if (h01(b.i * 61 + 9, w) < 0.02 + 0.04 * h01(b.i, 6464)) v--; add(b, v); });   // missed a raid now and then
    });
    const top = Math.floor(best * BOSS_LEAD);
    add(c.pair[0], top); add(c.pair[1], top - Math.min(2, Math.floor(top / 25)));
    const lead = id => id === 'r' + c.pair[0].i ? 0 : id === 'r' + c.pair[1].i ? 1 : 2;
    return rows.sort((a, b) => b.value - a.value || lead(a.id) - lead(b.id) || (a.id < b.id ? -1 : 1)).slice(0, TOP);
  }

  const LB = TCS.leaderboard = { STATS, TABS, RANKED_AT, eloBoard, BOSS_AT, bossBoard, _bossParties: bossParties, TICK_MS, TOP, bots: BOTS, shadowBots: SBOTS, skyBots: KBOTS, at, tick: nowTick, SEASON_AT, seasonOpen, seasonTick,
    SEASON2_AT, season2Open, season2Tick, liveDim, _botStats: botStats, _hoursAt: hoursAt, _rebirthsOf: rebirthsOf, _log10LogsAt: log10LogsAt, _acornsAt: acornsAt, EPOCH, ELITE_N, ELITE_H, makeHandles, kinds: NAMES.kinds, REAL_TAKEN };
  // every bot name (lower-case), so nobody can sign up as one and friend requests to them look normal
  const BOT_NAMES = {}; BOTS.forEach(b => { BOT_NAMES[b.name.toLowerCase()] = b.name; });
  delete BOT_NAMES[SOLUCKY];   // a real account (see SOLUCKY)
  LB.botDisplay = name => BOT_DISPLAY[String(name || '').toLowerCase()] || null;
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
  /* Elo ranks: Bronze under 500, then a new rank every 100 (Silver 500 ... Master 900, Grandmaster 1000), Champion 1200+.
     rankBadge(elo) = a small shield in the rank's colour (Bronze/Silver/Gold: 1-3 chevrons, Platinum a star, Diamond a gem,
     Master a purple gem, Grandmaster / Champion a crown), shown beside names on the Elo board and in ranked matchmaking. */
  const RANKS = [
    { at: 0, name: 'Bronze', c: '#d08a52' }, { at: 500, name: 'Silver', c: '#cfd8e0' }, { at: 600, name: 'Gold', c: '#ffd23f' },
    { at: 700, name: 'Platinum', c: '#63dccb' }, { at: 800, name: 'Diamond', c: '#5fb8ff' }, { at: 900, name: 'Master', c: '#b47cff' },
    { at: 1000, name: 'Grandmaster', c: '#ff5f5f' }, { at: 1200, name: 'Champion', c: '#ffcf33' }];
  LB.RANKS = RANKS;
  LB.rank = elo => { let i = 0; while (i + 1 < RANKS.length && elo >= RANKS[i + 1].at) i++; return Object.assign({ i }, RANKS[i]); };
  const CHEV = y => '<path d="M13 ' + y + 'l7 5 7-5" fill="none" stroke="#1b1b1b" stroke-width="3.2"/>';
  const STAR = f => '<path d="M20 10l2.6 5.2 5.8.9-4.2 4.1 1 5.7-5.2-2.7-5.2 2.7 1-5.7-4.2-4.1 5.8-.9z" fill="' + f + '" stroke="#1b1b1b" stroke-width="2"/>';
  const GEM = f => '<path d="M13 15l3-4h8l3 4-7 11z" fill="' + f + '" stroke="#1b1b1b" stroke-width="2"/><path d="M13 15h14" stroke="#1b1b1b" stroke-width="1.6"/>';
  const CROWN = f => '<path d="M11 25l-1-12 5.5 5L20 10l4.5 8 5.5-5-1 12z" fill="' + f + '" stroke="#1b1b1b" stroke-width="2"/>';
  const EMBLEM = [CHEV(17), CHEV(13) + CHEV(20), CHEV(11) + CHEV(17) + CHEV(23), STAR('#fff'), GEM('#e9f6ff'), GEM('#ffe7ff'), CROWN('#ffd23f'), CROWN('#fff6c2')];
  LB.rankBadge = function(elo){
    const r = LB.rank(elo), champ = r.i === RANKS.length - 1;
    return '<span class="rk-badge rk-' + r.i + '" title="' + r.name + '" aria-label="' + r.name + '"><svg viewBox="0 0 40 40">' +
      (champ ? '<path d="M20 0l19 7v12c0 12-8 19-19 21C9 38 1 31 1 19V7z" fill="#ff5f5f" stroke="#1b1b1b" stroke-width="2.4" stroke-linejoin="round"/>' +
        '<path d="M1.5 12l-3-5 6 2M38.5 12l3-5-6 2" fill="#ffd23f" stroke="#1b1b1b" stroke-width="1.8" stroke-linejoin="round"/>' : '') +
      '<path d="M20 4l13 5v10c0 9-6 14-13 17C13 33 7 28 7 19V9z" fill="' + r.c + '" stroke="#1b1b1b" stroke-width="3" stroke-linejoin="round"/>' +
      '<path d="M20 7.5l10 4v7.5c0 7-4.5 11-10 13.5" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="2.4"/>' +
      EMBLEM[r.i] + '</svg></span>';
  };
  if (typeof document === 'undefined' || !bus) return;   // node (tuning / tests): model only

  /* ---------- real players (cloud) ---------- */
  const C = () => (TCS.cloud && TCS.cloud.active && TCS.fb) ? TCS.cloud : null;
  const fb = () => TCS.fb;
  let dbRef = null;
  function db(){ if (!dbRef && fb()) { try { dbRef = fb().F.getFirestore(fb().app); } catch(e){ dbRef = null; } } return dbRef; }
  const n0 = v => (typeof v === 'number' && isFinite(v) && v > 0) ? v : 0;
  // logs = logs held right now (goes down when spent or taken); rebirths / acorns / wins are lifetime totals
  function eloOf(d){ const m = d && d.mm; return m && ((n0(m.rw) + n0(m.rl)) > 0 || m.given) && n0(m.elo) ? Math.round(m.elo) : 0; }
  function statsOf(d){ return d ? { wins: Math.floor(n0(d.duelWins)), logs: n0(d.wood), rebirths: Math.floor(n0(d.stats && d.stats.rebirths)), acorns: Math.floor(n0(d.acornsEarned)) } : null; }
  // per account and dimension: max over the slots this client knows (the cached cloud slots + the live one).
  // dim 1 = slots 0-2 (board 'leaderboard'), dim 2 = slots 3-5 (the Shadow Realm saves, board 'leaderboard2')
  // dim 3 = slots 6-8 (the Sky Isles saves, board 'leaderboard3')
  const COLL = dim => dim === 3 ? 'leaderboard3' : dim === 2 ? 'leaderboard2' : 'leaderboard';
  const dimOfSlot = slot => slot >= 6 ? 3 : slot >= 3 ? 2 : 1;
  function myStats(dim){
    const cl = C(); if (!cl || !cl.uid) return null;
    dim = dim === 3 ? 3 : dim === 2 ? 2 : 1;
    const S = TCS.state, best = { wins: 0, logs: 0, rebirths: 0, acorns: 0 }, s0 = 3 * (dim - 1);
    const add = s => { if (s) STATS.forEach(k => { if (s[k] > best[k]) best[k] = s[k]; }); };
    const live = S.loaded && S.profile && S.profile.username === cl.username ? S.profile.slot : -1;
    for (let s = s0; s < s0 + 3; s++) if (s !== live) add(statsOf(TCS.store.getJSON('tcs_csave_' + cl.uid + '_' + s, null)));
    if (live >= s0 && live < s0 + 3) add(statsOf(S.data));   // the live slot's current values, not its (older) cached copy
    // Elo: any slot (both dimensions) that has played ranked; the best one counts
    best.elo = 0;
    for (let s = 0; s < 9; s++){ const e = eloOf(s === live ? S.data : TCS.store.getJSON('tcs_csave_' + cl.uid + '_' + s, null)); if (e > best.elo) best.elo = e; }
    // boss wins: all raid wins of the account, every slot added up
    best.bosses = 0;
    for (let s = 0; s < 9; s++){ const d = s === live ? S.data : TCS.store.getJSON('tcs_csave_' + cl.uid + '_' + s, null); best.bosses += Math.floor(n0(d && d.raid && d.raid.wins)); }
    return best;
  }
  // rules caps: whole numbers, rebirths <= 1000, acorns <= 1e8, wins <= 1e6
  function clampStats(s){
    const o = { wins: Math.min(1e6, Math.floor(s.wins)), logs: s.logs, rebirths: Math.min(1000, Math.floor(s.rebirths)), acorns: Math.min(1e8, Math.floor(s.acorns)) };
    if (s.elo > 0) o.elo = Math.max(100, Math.min(5000, Math.round(s.elo)));   // rules: optional, whole number 100..5000
    if (s.bosses > 0) o.bosses = Math.min(100000, Math.floor(s.bosses));   // optional too
    return o;
  }
  let lastPush = 0, lastSent = null, pushing = null, retry = null;
  // uploads to the live board: Dimension 1 until the season starts (then it's frozen), the Shadow Realm after
  LB.push = function(force){
    const cl = C(), d = db(); if (!cl || !cl.uid || !cl.username || !d) return Promise.resolve(false);
    const dim = liveDim();
    let s = myStats(dim); if (!s) return Promise.resolve(false);
    if (dim >= 2 && !STATS.some(k => s[k] > 0) && !(s.elo > 0) && !(s.bosses > 0)) return Promise.resolve(true);   // not in the Shadow Realm yet
    s = clampStats(s);
    const key = JSON.stringify(s) + cl.uid + dim;
    if (!force && key === lastSent) return Promise.resolve(true);
    lastPush = Date.now();
    const F = fb().F;
    pushing = F.setDoc(F.doc(d, COLL(dim), cl.uid), Object.assign({ username: cl.username }, s, { at: F.serverTimestamp() }))
      .then(() => { lastSent = key; clearTimeout(retry); retry = null; return true; }, e => {
        console.warn('leaderboard write', e && e.code);
        if (!retry) retry = setTimeout(() => { retry = null; LB.push(true); }, 120000);   // e.g. offline: try again
        if (e && e.code === 'permission-denied') return climb(F, d, dim, cl, s);
        return false;
      });
    return pushing;
  };
  // the rules let duel and boss wins grow by at most 20 an upload. An entry that fell further behind (the admin took wins from
  // another save, long offline play) climbs in steps of 20 instead of being refused for good; the retry above does the next step
  async function climb(F, d, dim, cl, s){
    try {
      const ref = F.doc(d, COLL(dim), cl.uid), snap = await F.getDoc(ref), h = snap.exists() ? snap.data() : null; if (!h) return false;
      const next = Object.assign({}, s); next.wins = Math.min(s.wins, n0(h.wins) + 20);
      if (s.bosses > 0) next.bosses = Math.min(s.bosses, (typeof h.bosses === 'number' ? h.bosses : 280) + 20);
      if (next.wins === s.wins && next.bosses === s.bosses) return false;   // refused for another reason
      await F.setDoc(ref, Object.assign({ username: cl.username }, next, { at: F.serverTimestamp() }));
      return true;
    } catch(e){ return false; }
  }
  // while playing: upload at most every 10 min (only when something changed), so the board stays close to live
  const PUSH_MS = 600000;   // Firestore free tier (20K writes/day shared by everyone): the board updates every 10 min while playing
  bus.on('save', () => { if (Date.now() - lastPush >= PUSH_MS) LB.push(); });
  setInterval(() => { if (TCS.state && TCS.state.loaded && Date.now() - lastPush >= PUSH_MS) LB.push(); }, 5000);
  bus.on('load', () => setTimeout(() => LB.push(), 0));
  bus.on('adminGrant', () => setTimeout(() => LB.push(true), 0));    // admin gave/took: show it right away
  bus.on('rebirth', () => setTimeout(() => LB.push(true), 0));
  // logging in (even without opening a save) uploads the stats of the cached slots, so the board knows you
  bus.on('cloudUser', () => setTimeout(() => LB.push(), 1500));
  bus.on('menuOpen', () => setTimeout(() => LB.push(), 500));
  bus.on('duelResult', e => { if (e && e.won) setTimeout(() => LB.push(true), 0); else if (e && e.ranked) setTimeout(() => LB.push(), 0); });
  bus.on('logout', () => { lastSent = null; });

  /* admin backfill: Shiv can read every save, so while Shiv is on the menu, every player's entry is brought in line
     with their cloud saves (e.g. players who haven't played since leaderboards came out). Logs are set to what the
     save holds now (can go down); lifetime stats are never lowered. */
  let lastFill = 0;
  async function adminBackfill(){
    const cl = C(), d = db(); if (!cl || !cl.admin || !d) return 0;
    // up to 2000 reads a run: at most once a day (Firestore free tier: 50K reads/day for the whole game)
    lastFill = Math.max(lastFill, +(TCS.store.get('tcs_lb_fill') || 0));
    if (Date.now() - lastFill < 24 * 3600000) return 0;
    lastFill = Date.now(); TCS.store.set('tcs_lb_fill', String(lastFill));
    const F = fb().F, best = {}, dim = liveDim(), coll = COLL(dim);
    try {
      (await F.getDocs(F.query(F.collectionGroup(d, 'slots'), F.limit(1000)))).forEach(doc => {
        const v = doc.data(); if (!v || !v.uid || !v.username) return;
        if (dimOfSlot(v.slot) !== dim) return;   // only the live board's dimension (Dimension 1 is frozen once the season starts)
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
        if (typeof h.elo === 'number') next.elo = h.elo;   // only the player's own game knows their Elo
        if (typeof h.bosses === 'number') next.bosses = h.bosses;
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
    const dim = dimOfSlot(slot);
    if (dim !== liveDim()) return false;   // only the live board (Dimension 1 is frozen after the season starts)
    const F = fb().F, ref = F.doc(d, COLL(dim), uid);
    try {
      const snap = await F.getDoc(ref); if (!snap.exists()) { LB.adminBackfill(true); return false; }
      const h = snap.data(), next = { wins: h.wins || 0, logs: h.logs || 0, rebirths: h.rebirths || 0, acorns: h.acorns || 0 };
      if (kind === 'acorns') next.acorns = Math.max(0, Math.floor(next.acorns + n));
      else if (kind === 'rebirths'){ next.rebirths = Math.max(0, Math.floor(next.rebirths + n)); next.logs = 0; }   // a rebirth starts the stage at 0 logs
      else next.logs = Math.max(0, next.logs + n);
      if (typeof h.elo === 'number') next.elo = h.elo;
      if (typeof h.bosses === 'number') next.bosses = h.bosses;
      await F.setDoc(ref, Object.assign({ username: h.username }, clampStats(next), { at: F.serverTimestamp() }));
      return true;
    } catch(e){ console.warn('leaderboard adjust', e && e.code); return false; }
  };
  // admin gives / takes duel wins, boss wins or Elo: BEFORE the grant is sent. Raises what the rules let this player upload
  // (users/{uid}/given/board) and changes their entry right away. Boss wins and Elo count from every save, duel wins only from
  // the live board's dimension. Resolves false when the server refused.
  LB.adminStat = async function(uid, kind, n, slot){
    const cl = C(), d = db(); if (!cl || !cl.admin || !d || !uid) return false;
    const dim = liveDim(); if (kind === 'wins' && dimOfSlot(slot) !== dim) return true;
    const F = fb().F, ref = F.doc(d, COLL(dim), uid), capRef = F.doc(d, 'users', uid, 'given', 'board');
    try {
      const snap = await F.getDoc(ref);
      let h = snap.exists() ? snap.data() : null, fresh = null;
      if (!h){   // not on the board yet: start the entry from the save
        const v = (await F.getDoc(F.doc(d, 'users', uid, 'slots', String(slot)))).data(); if (!v) return false;
        let data = null; try { data = JSON.parse(v.data); } catch(e){}
        fresh = dimOfSlot(slot) === dim && statsOf(data) || { wins: 0, logs: 0, rebirths: 0, acorns: 0 };
        fresh.elo = eloOf(data); fresh.bosses = Math.floor(n0(data && data.raid && data.raid.wins));
        h = Object.assign({ username: v.username }, fresh);
      }
      const val = kind === 'elo' ? Math.max(100, Math.min(5000, (n0(h.elo) || 400) + n)) : Math.max(0, Math.min(kind === 'wins' ? 1e6 : 1e5, Math.floor(n0(h[kind])) + n));
      if (n > 0 && kind !== 'elo'){
        const c = (await F.getDoc(capRef)).data() || {}, top = kind === 'wins' ? 1e6 : 1e5;
        const cap = { wins: n0(c.wins), bosses: n0(c.bosses) };
        cap[kind] = Math.min(top, Math.max(cap[kind], Math.floor(n0(h[kind]))) + n);
        await F.setDoc(capRef, cap);
      }
      if (kind === 'elo' && n < 0 && !n0(h.elo)) return true;   // never ranked: nothing on the board to lower
      if (fresh){ fresh[kind] = val; await F.setDoc(ref, Object.assign({ username: h.username }, clampStats(fresh), { at: F.serverTimestamp() })); }
      else await F.updateDoc(ref, { [kind]: val, at: F.serverTimestamp() });
      return true;
    } catch(e){ console.warn('leaderboard admin stat', e && e.code); return false; }
  };
  bus.on('menuOpen', () => setTimeout(adminBackfill, 2000));
  bus.on('cloudStatus', e => { if (e && e.online) setTimeout(adminBackfill, 2000); });

  const realCache = {};   // stat + dim -> {t, rows}
  function rowsOf(qs, stat){
    const rows = [];
    qs.forEach(doc => { const v = doc.data(); if (typeof v[stat] === 'number' && v[stat] > 0) rows.push({ id: 'u_' + doc.id, uid: doc.id, name: String(v.username || '?').slice(0, 16), value: v[stat] }); });
    return rows;
  }
  // Firestore free tier (50K reads/day shared by everyone): no live listener. One read per board every 10 min (also across
  // reloads), and only of the players who can make the top 50: those at or above the 50th board player. Final boards never
  // change, so they are kept for good.
  const REAL_TTL = 600000;
  function stopLive(){}
  LB._stopLive = stopLive;
  const realBusy = {};
  const ttlOf = (stat, dim) => !GLOBAL[stat] && dim < liveDim() ? Infinity : REAL_TTL;
  const lsOf = (stat, dim) => 'tcs_lbc_' + stat + dim + (ttlOf(stat, dim) === Infinity ? 'f' : '');
  // the real players of a board that can be in its top 50, next to these bot rows
  function readBoard(stat, dim, bots){
    const F = fb().F, vals = (bots || []).map(b => b.value).sort((a, b) => b - a), min = vals.length >= TOP ? vals[TOP - 1] : 0;
    const q = [F.collection(db(), COLL(dim))]; if (min > 0) q.push(F.where(stat, '>=', min));
    return F.getDocs(F.query(...q, F.orderBy(stat, 'desc'), F.limit(TOP))).then(qs => {
      if (qs.metadata && qs.metadata.fromCache) throw { code: 'unavailable' };   // offline / quota: not a real answer
      const c = { t: Date.now(), rows: rowsOf(qs, stat) };
      realCache[stat + dim] = c; TCS.store.setJSON(lsOf(stat, dim), c);
      return c.rows;
    });
  }
  function cachedBoard(stat, dim){
    const key = stat + dim, ttl = ttlOf(stat, dim);
    if (!realCache[key]){ const c = TCS.store.getJSON(lsOf(stat, dim), null); if (c && c.rows) realCache[key] = c; }
    const c = realCache[key];
    return { c, fresh: !!c && Date.now() - c.t < ttl };
  }
  const readFail = {};
  async function fetchReal(stat, dim, bots){
    const cl = C(), d = db(); if (!cl || !d) return [];
    const key = stat + dim, { c, fresh } = cachedBoard(stat, dim);
    if (fresh) return c.rows;
    if (!realBusy[key] && !(Date.now() - (readFail[key] || 0) < 60000)){   // after a failed read: wait a minute
      realBusy[key] = readBoard(stat, dim, bots).catch(e => { console.warn('leaderboard read', e && e.code); readFail[key] = Date.now(); })
        .then(() => { delete realBusy[key]; });
    }
    if (!c && realBusy[key]) await Promise.race([realBusy[key], new Promise(r => setTimeout(r, 4000))]);
    return (realCache[key] && realCache[key].rows) || [];
  }
  /* ---------- display names ----------
     displayNames/{uid} = {name, at}: public, set by the owner, changed at most once every 2 days (firestore.rules enforces it).
     The board shows the display name with a faint @username beside it (only when they differ). */
  const DN_COLL = 'displayNames', DN_WAIT = 48 * 3600 * 1000;
  let dnMap = {}, dnFirst = null;
  const DN_RE = /^[A-Za-z0-9_]+( [A-Za-z0-9_]+)*$/;
  // only the names of the players on screen (and my own) are read, each one at most every 30 min (kept across reloads)
  const DN_TTL = 1800000, DN_LS = 'tcs_dnc';
  let dnAt = {};   // uid -> when its name was last read (also when it has none)
  function watchNames(uids, force){
    const d = db(); if (!d) return Promise.resolve();
    if (!dnFirst){
      dnFirst = true; const c = TCS.store.getJSON(DN_LS, null);
      if (c && c.m && c.a){ dnMap = c.m; dnAt = c.a; bus.emit('displayName'); }
    }
    const cl = C(), now = Date.now(), want = {};
    (uids || []).concat(cl && cl.uid ? [cl.uid] : []).forEach(u => { if (u && (force || !(now - (dnAt[u] || 0) < DN_TTL))) want[u] = 1; });
    const list = Object.keys(want); if (!list.length) return Promise.resolve();
    list.forEach(u => { dnAt[u] = now; });
    const F = fb().F, jobs = [];
    for (let i = 0; i < list.length; i += 30){
      const part = list.slice(i, i + 30);
      jobs.push(F.getDocs(F.query(F.collection(d, DN_COLL), F.where(F.documentId(), 'in', part))).then(qs => {
        if (qs.metadata && qs.metadata.fromCache) throw { code: 'unavailable' };
        part.forEach(u => { delete dnMap[u]; });
        qs.forEach(doc => { const v = doc.data(); if (v && typeof v.name === 'string') dnMap[doc.id] = { name: v.name.slice(0, 16), at: v.at && v.at.toMillis ? v.at.toMillis() : Date.now() }; });
      }).catch(e => { console.warn('display names', e && e.code); part.forEach(u => { dnAt[u] = now - DN_TTL + 60000; }); }));   // retry in 1 min
    }
    return Promise.all(jobs).then(() => { TCS.store.setJSON(DN_LS, { m: dnMap, a: dnAt }); bus.emit('displayName'); });
  }
  LB.validateDisplayName = function(n){
    n = String(n || '').replace(/\s+/g, ' ').trim();
    if (n.length < 3) return { err: 'At least 3 characters' };
    if (n.length > 16) return { err: 'At most 16 characters' };
    if (!DN_RE.test(n)) return { err: 'Letters, numbers, spaces and _ only' };
    if (TCS.chat && TCS.chat.hasCurse && TCS.chat.hasCurse(n)) return { err: 'Pick a different name' };
    return { name: n };
  };
  // {name, at, wait (ms until it can change again, 0 = now)} for the signed-in account
  LB.myDisplayName = function(){
    const cl = C(); if (!cl || !cl.uid) return null;
    watchNames();
    const v = dnMap[cl.uid];
    return { name: v ? v.name : cl.username, set: !!v, wait: v ? Math.max(0, v.at + DN_WAIT - Date.now()) : 0 };
  };
  LB.setDisplayName = async function(raw){
    const cl = C(), d = db(); if (!cl || !cl.uid || !d) return { ok: false, err: 'Sign in to set a display name' };
    await watchNames();
    const v = LB.validateDisplayName(raw); if (v.err) return { ok: false, err: v.err };
    const me = LB.myDisplayName();
    if (me.set && me.name === v.name) return { ok: false, err: 'That is already your display name' };
    if (me.wait > 0) return { ok: false, err: 'wait', wait: me.wait };
    const F = fb().F;
    try { await F.setDoc(F.doc(d, DN_COLL, cl.uid), { name: v.name, at: F.serverTimestamp() }); }
    catch(e){ console.warn('display name', e && e.code); return { ok: false, err: 'Could not save, try again later' }; }
    dnMap[cl.uid] = { name: v.name, at: Date.now() }; dnAt[cl.uid] = Date.now(); TCS.store.setJSON(DN_LS, { m: dnMap, a: dnAt }); if (current) LB.refresh(true);
    return { ok: true, name: v.name };
  };
  LB._dn = () => dnMap;
  LB._flushCache = () => { for (const k in realCache) delete realCache[k]; for (const k in readFail) delete readFail[k]; dnFirst = null; dnAt = {}; Object.keys(localStorage).forEach(k => { if (k.startsWith('tcs_lbc_') || k === DN_LS) localStorage.removeItem(k); }); };   // tests

  // frozen: Dimension 1 after the season start shows the final standings (stored entries only, no live override)
  function merge(bots, real, stat, dim, frozen){
    const cl = C(), meUid = cl && cl.uid;
    const bossTab = stat === 'bosses';   // no board player for solucky there: the account's own wins show
    if (!bossTab) real = real.filter(r => String(r.name).toLowerCase() !== SOLUCKY);   // solucky's row is always the board player's
    const names = {}; real.forEach(r => names[r.name.toLowerCase()] = 1);
    let rows = bots.filter(b => !names[b.name.toLowerCase()]).concat(real);
    // my own value: use the live one (fresher than the doc)
    const meSolucky = !bossTab && !!(cl && String(cl.username).toLowerCase() === SOLUCKY);
    const mine = meUid && !frozen && !meSolucky ? myStats(dim) : null;
    if (frozen && meUid) rows.forEach(r => { if (r.uid === meUid) r.me = true; });
    if (meSolucky) rows.forEach(r => { if (!r.uid && r.name === SOLUCKY) r.me = true; });
    if (mine){
      rows = rows.filter(r => r.uid !== meUid);
      if (mine[stat] > 0) rows.push({ id: 'u_' + meUid, uid: meUid, name: cl.username, value: mine[stat], me: true });
    }
    rows.sort((a, b) => b.value - a.value || (a.id < b.id ? -1 : 1));
    const top = rows.slice(0, TOP);
    top.forEach(r => { const v = r.uid && dnMap[r.uid]; if (v) r.display = v.name; else if (!r.uid && BOT_DISPLAY[String(r.name).toLowerCase()]) r.display = BOT_DISPLAY[String(r.name).toLowerCase()]; });
    const meIdx = rows.findIndex(r => r.me);
    return { rows: top, me: mine ? { rank: meIdx >= 0 && meIdx < TOP ? meIdx + 1 : 0, value: mine[stat] } : null };
  }
  LB._merge = merge;

  /* ---------- season awards ----------
     Season 1: everyone on a Dimension 1 board (top 50, any stat) when the season starts gets the Founder's Crown; the top 3 also get
     the Shadow Champion Wings. Season 2: the same from the Shadow Realm boards -> the Sky Founder's Halo / Sky Champion Wings.
     Ranks come from the frozen boards (bots at the season tick + stored entries, which the rules stop updating at that moment),
     so every client computes the same result. Stored per account: localStorage tcs_s1_<uid> / tcs_s2_<uid>. */
  const SEASONS = {
    1: { open: seasonOpen, tick: seasonTick, dim: 1, coll: 'leaderboard', key: 'tcs_s1_', toast: 'tcs_s1toast_', crown: 'founder', wings: 'shadowwings',
      champTitle: 'Top 3 in Dimension 1!', founderTitle: 'Dimension 1 leaderboard!',
      champBody: "You earned the Shadow Champion Wings + the Founder's Crown - no one else will ever have them.", founderBody: "You earned the Founder's Crown - no one else will ever have it." },
    2: { open: season2Open, tick: season2Tick, dim: 2, coll: 'leaderboard2', key: 'tcs_s2_', toast: 'tcs_s2toast_', crown: 'skyhalo', wings: 'skywings',
      champTitle: 'Top 3 in the Shadow Realm!', founderTitle: 'Shadow Realm leaderboard!',
      champBody: "You earned the Sky Champion Wings + the Sky Founder's Halo - no one else will ever have them.", founderBody: "You earned the Sky Founder's Halo - no one else will ever have it." }
  };
  LB.SEASONS = SEASONS;
  LB.awardsFor = function(uid, realByStat, season){   // pure: {stat: rows} -> {founder, champion, season, ranks: {stat: rank}}
    const Z = SEASONS[season || 1], out = { founder: false, champion: false, season: season || 1, ranks: {} }, bots = at(Z.tick(), Z.dim);
    STATS.forEach(st => {
      const real = (realByStat[st] || []).map(r => Object.assign({}, r));
      const m = merge(bots[st], real, st, Z.dim, true);
      const i = m.rows.findIndex(r => r.uid === uid);
      if (i >= 0){ out.ranks[st] = i + 1; out.founder = true; if (i < 3) out.champion = true; }
    });
    return out;
  };
  const awardBusy = {}, awardFail = {};
  LB.checkAwards = function(season){
    season = season || 1;
    const Z = SEASONS[season], cl = C(), d = db();
    if (!cl || !cl.uid || !d || !Z.open()) return Promise.resolve(null);
    const have = TCS.store.getJSON(Z.key + cl.uid, null);
    if (have) return Promise.resolve(Object.assign({ season }, have));
    if (awardBusy[season]) return awardBusy[season];
    if (Date.now() - (awardFail[season] || 0) < 600000) return Promise.resolve(null);   // the last check failed (quota / offline): not every minute
    const F = fb().F, uid = cl.uid, real = {}, bots = at(Z.tick(), Z.dim);
    // not on that season's boards at all = nothing to award (1 read); else the final boards, which are kept on this device
    awardBusy[season] = F.getDocFromServer(F.doc(d, Z.coll, uid)).then(s => s.exists() && Promise.all(STATS.map(async st => {
      const { c, fresh } = cachedBoard(st, Z.dim); real[st] = fresh ? c.rows : await readBoard(st, Z.dim, bots[st]); })))
      .then(() => { const a = LB.awardsFor(uid, real, season); a.at = Date.now(); TCS.store.setJSON(Z.key + uid, a); return a; })
      .catch(e => { console.warn('season awards', e && e.code); awardFail[season] = Date.now(); return null; })
      .finally(() => { awardBusy[season] = null; });
    return awardBusy[season];
  };
  // put the earned cosmetics into the loaded save (the profile's every dimension gets them through the portal) and celebrate once
  function applyAwards(a){
    const S = TCS.state, cl = C();
    if (!a || !S || !S.loaded || !(a.founder || a.champion)) return;
    const Z = SEASONS[a.season || 1], c = S.data.cosmetics; let fresh = false;
    if (a.founder && !c[Z.crown]){ c[Z.crown] = true; fresh = true; }
    if (a.champion && !c[Z.wings]){ c[Z.wings] = true; fresh = true; }
    if (!fresh) return;
    S.save();
    bus.emit('seasonAward', a);
    const seen = Z.toast + (cl ? cl.uid : 'local');
    if (TCS.store.get(seen)) return;
    TCS.store.set(seen, '1');
    try { TCS.ui.toast('<b>' + (a.champion ? Z.champTitle : Z.founderTitle) + '</b><br><small>' + (a.champion ? Z.champBody : Z.founderBody) + '</small>'); } catch(e){}
    try { TCS.audio.play('achievement'); } catch(e){}
  }
  LB._applyAwards = applyAwards;
  // Season 1 award holders by account username: the players on the frozen Dimension 1 boards when Season 1 started (top 3 = wings).
  // Re-applied on every load, so a crown or wings that went missing comes back; nobody else gets them.
  const S1W = { founder: true, champion: true, season: 1 }, S1F = { founder: true, champion: false, season: 1 };
  const GRANTED = { yatzy7521: S1W, crochet: S1W, cube1234: S1W, masteroftiki: S1F, theyluv_luciaaa: S1F, shiv: S1F };
  // take back the Sky Isles items (the old daily gift could hand out the Sky halo) while Season 2 is not open yet. Earned season items
  // are never taken: the Season 1 check is not used for this (re-checking the frozen boards later missed real holders)
  function revoke(season, a){
    const S = TCS.state; if (!S || !S.loaded) return;
    const Z = SEASONS[season], d = S.data, c = d.cosmetics, cl = C(), g = cl && cl.username && GRANTED[String(cl.username).toLowerCase()];
    const ok = { crown: !!(a && a.founder) || !!(g && g.season === season && g.founder), wings: !!(a && a.champion) || !!(g && g.season === season && g.champion) };
    let changed = false;
    [['crown', Z.crown], ['wings', Z.wings]].forEach(([k, id]) => {
      if (!c[id] || ok[k]) return;
      delete c[id]; changed = true;
      Object.keys(d.equipped || {}).forEach(sl => { if (d.equipped[sl] === id){ d.equipped[sl] = null; bus.emit('equip', { slot: sl, id: null }); } });
    });
    if (changed) S.save();
  }
  LB._revoke = revoke;
  const awardsNow = () => {
    const cl = C(), signedIn = !!(cl && cl.uid && db());
    if (!season2Open()) revoke(2, null);   // nobody has the Sky items before Season 2
    if (!seasonOpen()) return;
    const g = cl && cl.username && GRANTED[String(cl.username).toLowerCase()];
    if (g) applyAwards(g);
    if (!signedIn) return;
    LB.checkAwards(1).then(applyAwards);
    if (season2Open()) LB.checkAwards(2).then(applyAwards);
  };
  bus.on('load', () => setTimeout(awardsNow, 1500));

  /* solucky: the owner's account for the board player of that name. Each of its saves takes over the board player's stats for that
     dimension the first time it loads (d.soluckySeed), then plays on normally; the board keeps showing the board player's row. */
  LB.statsOfBot = statsOfBot;
  function seedSolucky(){
    const S = TCS.state, cl = C();
    if (!S || !S.loaded || !cl || String(cl.username || '').toLowerCase() !== SOLUCKY) return;
    const d = S.data, dim = S.dim(); if (d.soluckySeed) return;
    const st = statsOfBot(SOLUCKY, dim); d.soluckySeed = Date.now();
    if (st && st.rebirths >= ((d.stats && d.stats.rebirths) || 0)){
      d.wood = Math.max(d.wood || 0, st.logs); d.lifetimeWood = Math.max(d.lifetimeWood || 0, st.logs);
      d.stats.rebirths = st.rebirths; d.speciesIndex = d.species = st.rebirths;
      d.duelWins = Math.max(d.duelWins || 0, st.wins);
      d.acornsEarned = Math.max(d.acornsEarned || 0, st.acorns); d.acorns = Math.max(d.acorns || 0, st.acorns);
    }
    S.save();
    Promise.resolve(TCS.cloud && TCS.cloud.flush && TCS.cloud.flush()).catch(() => {}).then(() => { if (st) location.reload(); });
  }
  LB._seedSolucky = seedSolucky;
  bus.on('load', () => setTimeout(seedSolucky, 600));
  setInterval(() => { if (TCS.state && TCS.state.loaded) awardsNow(); }, 60000);   // a game left open across the season start

  /* ---------- UI ---------- */
  const INK = '#1b1b1b';
  const g = inner => '<svg viewBox="0 0 40 40"><g stroke="' + INK + '" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">' + inner + '</g></svg>';
  const SWORDS = g('<path d="M8 6l18 18M32 6L14 24" fill="none" stroke-width="5"/><path d="M8 6l18 18M32 6L14 24" fill="none" stroke="#dfe7ee" stroke-width="2.4"/><path d="M22 26l6-6M18 26l-6-6" fill="none"/><path d="M27 28l5 5M13 28l-5 5" fill="none" stroke="#a8693a" stroke-width="4"/>');
  const BOSS = g('<path d="M13 14C8 13 5 9 6 3c3 4 6 5 10 6M27 14c5-1 8-5 7-11-3 4-6 5-10 6" fill="#c98a4b"/><path d="M10 12c6-4 14-4 20 0l2 12-5 10H13L8 24z" fill="#8a5a34"/><path d="M13 19l6 3-5 3zM27 19l-6 3 5 3z" fill="#ffb02e" stroke-width="1.8"/><path d="M15 29l2.5-2 2.5 2 2.5-2 2.5 2" fill="none" stroke-width="2.4"/>');
  const MEDAL = g('<path d="M20 4l13 5v10c0 9-6 14-13 17C13 33 7 28 7 19V9z" fill="#5fb8ff"/><path d="M20 11l2.7 5.4 6 .9-4.35 4.2 1 5.9L20 24.6l-5.35 2.8 1-5.9-4.35-4.2 6-.9z" fill="#ffd23f" stroke-width="2.2"/>');
  const ICON = st => {
    const I = (TCS.ui && TCS.ui.ICONS) || {};
    return { wins: SWORDS, logs: I.log, rebirths: I.sprout, acorns: I.acorn, elo: MEDAL, bosses: BOSS }[st] || '';
  };
  const TROPHY = () => ((TCS.ui && TCS.ui.ICONS) || {}).trophy || '🏆';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const fmt = v => (TCS.util && TCS.util.fmt) ? TCS.util.fmt(v) : String(Math.floor(v));

  let card, listEl, titleEl, meEl, btn, dimBtn, tab = 'logs', view = 0, shown = {}, timer = null, lastScroll = 0, pending = false, curTick = null, rowEls = {};
  // which dimension's boards are shown: before the season only Dimension 1; after it the Shadow Realm by default, Dimension 1 = final standings
  // which dimension's boards are shown: the live one by default; the switch cycles through the older (frozen) ones
  const viewDim = () => view && view <= liveDim() ? view : liveDim();
  const nextDim = () => { const d = viewDim(), L = liveDim(); return d === L ? L - 1 : d === 1 ? L : d - 1; };
  const DIM_SHORT = { 1: 'DIM 1', 2: 'SHADOW', 3: 'SKY' }, DIM_NAME = { 1: 'Dimension 1', 2: 'Shadow Realm', 3: 'Sky Isles' };
  try { const t = localStorage.getItem('tcs_lb_tab'); if (TABS.indexOf(t) >= 0) tab = t; } catch(e){}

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
      TABS.map(s => '<button class="lb-tab" role="tab" data-stat="' + s + '" title="' + TITLES[s] + '" aria-label="' + TITLES[s] + '">' + ICON(s) + '</button>').join('') +
      '</div><button class="lb-dim" title="Switch dimension" hidden></button><button class="lb-x" aria-label="Close">×</button></div><div class="lb-title outlined"></div><div class="lb-note">New global regions are now being accounted for</div><ol class="lb-list"></ol><div class="lb-me" hidden></div>';
    root.appendChild(btn); root.appendChild(card);
    listEl = card.querySelector('.lb-list'); titleEl = card.querySelector('.lb-title'); meEl = card.querySelector('.lb-me');
    card.addEventListener('pointerdown', e => e.stopPropagation());
    btn.addEventListener('pointerdown', e => e.stopPropagation());
    card.querySelectorAll('.lb-tab').forEach(b => b.onclick = () => { click(); LB.select(b.dataset.stat); });
    card.querySelector('.lb-x').onclick = () => { click(); LB.close(); };
    dimBtn = card.querySelector('.lb-dim');
    dimBtn.onclick = () => { click(); view = nextDim(); rowEls = {}; listEl.innerHTML = ''; listEl.scrollTop = 0; LB.refresh(true); };
    btn.onclick = () => { click(); LB.open(); };
    listEl.addEventListener('scroll', () => { lastScroll = performance.now(); }, { passive: true });
    listEl.addEventListener('pointerdown', () => { lastScroll = performance.now(); });
    return true;
  }
  const click = () => { try { TCS.audio.play('click'); } catch(e){} };

  LB.select = function(stat){
    if (TABS.indexOf(stat) < 0) return;
    tab = stat;
    try { localStorage.setItem('tcs_lb_tab', stat); } catch(e){}
    rowEls = {}; listEl.innerHTML = ''; listEl.scrollTop = 0;
    LB.refresh(true);
  };
  LB.open = function(){ if (!build()) return; card.classList.add('open'); document.body.classList.add('lb-open'); LB.refresh(); };
  LB.close = function(){ if (card) card.classList.remove('open'); document.body.classList.remove('lb-open'); };
  Object.defineProperty(LB, 'stat', { get: () => tab });

  // count a number up from its shown value
  const fmtV = v => tab === 'elo' ? String(Math.round(v)) : fmt(v);
  function countTo(el, from, to){
    if (from === to || !(from > 0)){ el.textContent = fmtV(to); el._v = to; return; }
    const t0 = performance.now(), D = 1200; el._v = to;
    const step = now => {
      if (el._v !== to) return;
      const k = Math.min(1, (now - t0) / D), e = 1 - Math.pow(1 - k, 3);
      el.textContent = fmtV(from + (to - from) * e);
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
    const stat = tab, elo = !!GLOBAL[stat], dim = elo ? liveDim() : viewDim(), frozen = !elo && dim < liveDim();
    const bots = stat === 'bosses' ? bossBoard(tk) : elo ? eloBoard(tk) : at(tk, dim)[stat];
    const real = await fetchReal(stat, dim, bots);
    if (C()) await Promise.race([watchNames(merge(bots, real, stat, dim, frozen).rows.map(r => r.uid)), new Promise(r => setTimeout(r, 2000))]);
    if (my !== gen) return;
    const m = merge(bots, real, stat, dim, frozen);
    // don't move rows under a scrolling finger: retry shortly
    if (!force && performance.now() - lastScroll < 1500 && listEl.children.length){ if (!pending){ pending = true; setTimeout(() => { pending = false; LB.refresh(); }, 1600); } return; }
    curTick = tk; current = { stat, dim, frozen, tick: tk, rows: m.rows, me: m.me };
    render(m, stat, dim, frozen);
  };

  function render(m, stat, dim, frozen){
    card.dataset.stat = stat; card.dataset.dim = dim;
    dimBtn.hidden = !seasonOpen() || !!GLOBAL[stat];   // one ranked board for both dimensions
    const nd = nextDim();
    dimBtn.textContent = DIM_SHORT[nd];
    dimBtn.title = nd < liveDim() ? DIM_NAME[nd] + ' final standings' : DIM_NAME[nd];
    dimBtn.dataset.to = nd;
    card.querySelectorAll('.lb-tab').forEach(b => { const on = b.dataset.stat === stat; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    titleEl.innerHTML = '<i>' + ICON(stat) + '</i>' + (stat === 'elo' ? 'Ranked · ' : stat === 'bosses' ? 'Top 50 · ' : dim === 3 ? 'Sky Isles · ' : dim === 2 ? (frozen ? 'Shadow Realm final · ' : 'Shadow Realm · ') : frozen ? 'Dimension 1 final · ' : 'Top 50 · ') + TITLES[stat];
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
        el.innerHTML = '<span class="lb-rank"></span><span class="lb-name"><span class="lb-rk"></span><span class="lb-dn"></span><span class="lb-at"></span></span><span class="lb-val"></span>';
        rowEls[r.id] = el;
      }
      // display name + faint @username (only when they differ)
      const dn = r.display || r.name, handle = r.display && r.display.toLowerCase() !== r.name.toLowerCase() ? '@' + r.name : '';
      const dnEl = el.querySelector('.lb-dn'), atEl = el.querySelector('.lb-at');
      if (dnEl.textContent !== dn) dnEl.textContent = dn;
      if (atEl.textContent !== handle) atEl.textContent = handle;
      const rkEl = el.querySelector('.lb-rk'), tier = stat === 'elo' ? String(LB.rank(r.value).i) : '';   // rank badge beside the name (Elo board)
      if (rkEl.dataset.tier !== tier){ rkEl.dataset.tier = tier; rkEl.innerHTML = tier ? LB.rankBadge(r.value) : ''; }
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
    if (!m.rows.length){ meEl.hidden = false; meEl.textContent = stat === 'elo' ? 'Ranked just opened - play ranked duels to get on the board!' : stat === 'bosses' ? 'No boss wins yet - beat the raid boss with friends!' : dim === 3 ? 'The Sky Isles just opened - be the first on the board!' : dim === 2 ? 'The Shadow Realm just opened - be the first on the board!' : 'No one here yet'; return; }
    if (m.me && !m.me.rank && m.me.value > 0){
      const v = m.me.value, one = v === 1, unit = { wins: one ? 'duel win' : 'duel wins', logs: one ? 'log' : 'logs', rebirths: one ? 'rebirth' : 'rebirths', acorns: one ? 'acorn' : 'acorns', elo: 'Elo', bosses: one ? 'boss win' : 'boss wins' }[stat] || '';
      meEl.hidden = false; meEl.textContent = 'You · ' + fmtV(v) + ' ' + unit + ' · not in top 50 yet';
    }
    else meEl.hidden = true;
  }

  function loop(){
    if (timer) return;
    let last = null;
    timer = setInterval(() => {
      if (!menuVisible() || document.hidden){ last = null; stopLive(); return; }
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
