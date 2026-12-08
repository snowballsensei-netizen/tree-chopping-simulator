/* solucky's account + season-item clean-up (js/leaderboard.js) on the Firebase emulator. Start the emulators first (see tests/cloud.js),
   then: node tests/solucky-cloud.js   (needs a fresh emulator: it signs up "solucky") */
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
let pass = 0, fail = 0;
const ok = (n, v, x) => { v ? pass++ : fail++; console.log((v ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  ' + JSON.stringify(x) : '')); };
(async () => {
  const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html';
    fs.readFile(path.join(ROOT, p), (e, b) => { if (e){ r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(b); }); });
  await new Promise(res => srv.listen(0, res));
  const base = 'http://127.0.0.1:' + srv.address().port + '/';
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const errs = [];
  const join = async (name, ctx) => {
    ctx = ctx || await b.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.route('**/js/autoclick.js*', r => r.fulfill({ status: 404, body: '' }));
    const pg = await ctx.newPage(); pg.on('pageerror', e => errs.push(e.message));
    await pg.goto(base + '?emu&nodaily&noac'); await pg.waitForSelector('[data-act=create]', { timeout: 60000 });
    await pg.click('[data-act=create]'); await pg.fill('#m-user', name); await pg.fill('#m-pass', 'pine1234'); await pg.fill('#m-pass2', 'pine1234');
    await pg.click('.menu-form button[type=submit]'); await pg.waitForSelector('[data-act=new]', { timeout: 20000 });
    return pg;
  };
  const playSlot = async (pg, s) => { await pg.waitForSelector('.slot[data-slot="' + s + '"]', { timeout: 30000 });
    await pg.click('.slot[data-slot="' + s + '"] [data-act=play], .slot[data-slot="' + s + '"][data-act=new], .slot[data-slot="' + s + '"] button');
    await pg.waitForFunction(() => window.TCS && TCS.state.loaded, null, { timeout: 30000 }); };

  // ---- solucky: the first load of a save takes over the board player's stats (then one reload)
  const P = await join('solucky');
  const want1 = await P.evaluate(() => TCS.leaderboard.statsOfBot('solucky', 1));   // null: the board player joined after Dimension 1 froze
  const r1 = want1 ? P.waitForEvent('load', { timeout: 30000 }) : null;
  await P.click('.slot[data-slot="0"][data-act=new]');
  if (r1){ await r1; await P.waitForFunction(() => window.TCS && TCS.ready, null, { timeout: 30000 }); await P.waitForTimeout(2500); if (!(await P.evaluate(() => TCS.state.loaded))) await playSlot(P, 0); }
  await P.waitForFunction(() => TCS.state.loaded, null, { timeout: 30000 }); await P.waitForTimeout(2000);
  const got1 = await P.evaluate(() => ({ user: TCS.cloud.username, slot: TCS.state.profile.slot, rb: TCS.state.data.stats.rebirths, sp: TCS.state.data.speciesIndex, wood: TCS.state.data.wood, wins: TCS.state.data.duelWins, ac: TCS.state.data.acornsEarned, seed: !!TCS.state.data.soluckySeed }));
  ok('solucky Dimension 1 save = the board player\'s frozen stats (none: a fresh save)', got1.slot === 0 && got1.seed && (want1 ? got1.rb === want1.rebirths && got1.sp === want1.rebirths && got1.wood >= want1.logs * 0.999 && got1.wins === want1.wins && got1.ac === want1.acorns : got1.rb === 0), { want1, got1 });
  const want2 = await P.evaluate(() => TCS.leaderboard.statsOfBot('solucky', 2));
  const reload2 = P.waitForEvent('load', { timeout: 30000 });
  await P.evaluate(() => TCS.portal.enter(2)); await reload2;
  await P.waitForFunction(() => window.TCS && TCS.ready, null, { timeout: 30000 }); await P.waitForTimeout(2500);
  if (!(await P.evaluate(() => TCS.state.loaded))) await playSlot(P, 0);
  await P.waitForTimeout(1500);
  const got2 = await P.evaluate(() => ({ slot: TCS.state.profile.slot, dim: TCS.state.dim(), rb: TCS.state.data.stats.rebirths, wins: TCS.state.data.duelWins, ac: TCS.state.data.acornsEarned }));
  ok('solucky Shadow Realm save = the board player\'s live stats', got2.dim === 2 && got2.slot === 3 && got2.rb >= want2.rebirths && got2.wins >= want2.wins && got2.ac >= want2.acorns, { want2, got2 });
  const again = await P.evaluate(async () => { const r = TCS.state.data.stats.rebirths; TCS.state.data.stats.rebirths += 1; TCS.leaderboard._seedSolucky(); await new Promise(z => setTimeout(z, 500)); return TCS.state.data.stats.rebirths === r + 1; });
  ok('seeding happens once per save (progress is kept)', again);
  ok('solucky is a friendable player, not a bot', await P.evaluate(() => !TCS.leaderboard.isBot('solucky') && !(TCS.mmBots && TCS.mmBots.isBot('solucky'))));

  // ---- Season 1 items are never taken; Sky items go before Season 2 opens
  const Q = await join('crowntest' + Date.now().toString(36).slice(-4));
  await Q.click('.slot[data-slot="0"][data-act=new]'); await Q.waitForFunction(() => TCS.state.loaded); await Q.waitForTimeout(800);
  await Q.evaluate(() => { const d = TCS.state.data; ['founder', 'shadowwings', 'skyhalo', 'skywings'].forEach(id => d.cosmetics[id] = true); d.equipped.hat = 'founder'; d.equipped.back = 'shadowwings'; d.cosmetics.beanie = true; TCS.state.save(); });
  await Q.reload(); await Q.waitForFunction(() => window.TCS && TCS.ready, null, { timeout: 30000 }); await Q.waitForTimeout(1500);
  if (!(await Q.evaluate(() => TCS.state.loaded))) await playSlot(Q, 0);
  await Q.waitForFunction(() => !TCS.state.data.cosmetics.skyhalo, null, { timeout: 15000 }).catch(() => {}); await Q.waitForTimeout(3000);
  const c = await Q.evaluate(() => ({ cos: Object.keys(TCS.state.data.cosmetics).filter(k => TCS.state.data.cosmetics[k]), eq: TCS.state.data.equipped }));
  ok("Founder's Crown and Shadow Wings are kept (and stay equipped), Sky items are taken before Season 2", c.cos.includes('founder') && c.cos.includes('shadowwings') && !c.cos.includes('skyhalo') && !c.cos.includes('skywings') && c.eq.hat === 'founder' && c.eq.back === 'shadowwings', c);
  // ---- a Season 1 holder who lost them gets them back on load
  const W = await join('crochet');
  await W.click('.slot[data-slot="0"][data-act=new]'); await W.waitForFunction(() => TCS.state.loaded);
  await W.waitForFunction(() => TCS.state.data.cosmetics.founder && TCS.state.data.cosmetics.shadowwings, null, { timeout: 15000 }).catch(() => {});
  ok('a Season 1 top-3 holder (crochet) gets the crown and wings back', await W.evaluate(() => !!(TCS.state.data.cosmetics.founder && TCS.state.data.cosmetics.shadowwings)));
  const N = await join('notaholder' + Date.now().toString(36).slice(-4));
  await N.click('.slot[data-slot="0"][data-act=new]'); await N.waitForFunction(() => TCS.state.loaded); await N.waitForTimeout(4000);
  ok('nobody else is given them', await N.evaluate(() => !TCS.state.data.cosmetics.founder && !TCS.state.data.cosmetics.shadowwings));
  ok('no page errors', errs.length === 0, errs.slice(0, 3));
  console.log(pass + '/' + (pass + fail) + ' passed');
  await b.close(); srv.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
