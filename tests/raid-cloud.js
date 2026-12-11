/* Boss raids with real friends (js/raid.js + firestore.rules raids/) on the Firebase emulator. Start the emulators first (see tests/cloud.js),
   then: node tests/raid-cloud.js */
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
  const join = async (name, q) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.route('**/js/autoclick.js*', r => r.fulfill({ status: 404, body: '' }));
    const pg = await ctx.newPage(); pg.on('pageerror', e => errs.push(name + ': ' + e.message));
    await pg.goto(base + '?emu&nodaily&noac' + (q || '')); await pg.waitForSelector('[data-act=create]', { timeout: 60000 });
    await pg.click('[data-act=create]'); await pg.fill('#m-user', name); await pg.fill('#m-pass', 'pine1234'); await pg.fill('#m-pass2', 'pine1234');
    await pg.click('.menu-form button[type=submit]'); await pg.waitForSelector('[data-act=new]', { timeout: 20000 });
    await pg.click('.slot[data-slot="0"][data-act=new]'); await pg.waitForFunction(() => TCS.state.loaded && TCS.friends && TCS.friends.active, null, { timeout: 30000 });
    await pg.waitForTimeout(2000);
    return pg;
  };
  const sfx = Date.now().toString(36).slice(-4);
  const A = await join('raidhost' + sfx, '&raidbots'), B = await join('raidmate' + sfx);
  const ua = await A.evaluate(() => TCS.cloud.uid), ub = await B.evaluate(() => TCS.cloud.uid);
  // A and B are friends (and online)
  await A.evaluate(([u, n]) => { TCS.friends.friends[u] = { uid: u, username: n, online: true }; }, [ub, 'raidmate' + sfx]);

  await A.evaluate(() => TCS.raid.open()); await A.waitForTimeout(300);
  await A.click('#raid-panel .rp-fr:has-text("RAIDMATE") [data-act=inv], #raid-panel [data-uid="' + ub + '"]');
  await A.waitForTimeout(400);
  await A.click('#raid-panel [data-act=inv]');   // + one test bot teammate
  await B.waitForSelector('#raid-cards .raid-card', { timeout: 15000 });
  ok('the friend gets a raid invite card', true);
  await B.click('#raid-cards .raid-card [data-act=acc]');
  await A.waitForFunction(() => TCS.raid.party && TCS.raid.party.members.filter(m => m.joined).length === 3, null, { timeout: 15000 }).catch(() => {});
  const pa = await A.evaluate(() => TCS.raid.party.members.map(m => [m.name, m.joined, !!m.bot]));
  ok('the host sees the friend and the bot in the party', pa.length === 3 && pa.every(x => x[1]), pa);
  const pb = await B.evaluate(() => TCS.raid.party && TCS.raid.party.members.map(m => m.name));
  await B.waitForTimeout(800);
  const pb2 = await B.evaluate(() => TCS.raid.party && TCS.raid.party.members.map(m => m.name));
  ok('the friend sees the whole party', pb2 && pb2.length === 3, pb2);

  await A.click('#raid-panel [data-act=go]');
  await Promise.all([A, B].map(p => p.waitForFunction(() => TCS.raid.live, null, { timeout: 15000 })));
  ok('both enter the fight', true);
  await Promise.all([A, B].map(p => p.waitForFunction(() => TCS.raid._t() > 0.5, null, { timeout: 15000 })));
  // B chops ~40 times; A sees B's damage
  for (let i = 0; i < 40; i++){ await B.mouse.click(640, 430); await B.waitForTimeout(60); }
  const bd = await B.evaluate(() => TCS.raid.live.mine);
  await A.waitForFunction(n => { const L = TCS.raid.live; return L && Object.values(L.others).some(o => o.dmg >= n); }, bd, { timeout: 8000 }).catch(() => {});
  const seenB = await A.evaluate(() => Object.values(TCS.raid.live.others).map(o => o.dmg));
  ok('the host sees the friend\'s damage live', seenB.some(v => v >= bd && bd > 0), { bd, seenB });
  await B.waitForTimeout(1200);
  const botOnB = await B.evaluate(() => Object.keys(TCS.raid.live.others).map(k => [k, TCS.raid.live.others[k].dmg]));
  ok('the friend sees the host\'s bot teammate fight', botOnB.some(([k, v]) => k === 'b0' && v > 0), botOnB);

  // rules: B can't write A's damage or an impossible amount
  const r1 = await B.evaluate(async ([ua]) => { const F = TCS.fb.F, db = F.getFirestore(TCS.fb.app); try { await F.updateDoc(F.doc(db, 'raids', TCS.raid.live.P.id), { ['dmg.' + ua]: 5 }); return 'ok'; } catch(e){ return e.code; } }, [ua]);
  ok('a member can\'t write someone else\'s damage', r1 === 'permission-denied', r1);
  const r2 = await B.evaluate(async () => { const F = TCS.fb.F, db = F.getFirestore(TCS.fb.app); try { await F.updateDoc(F.doc(db, 'raids', TCS.raid.live.P.id), { ['dmg.' + TCS.cloud.uid]: 4999 }); return 'ok'; } catch(e){ return e.code; } });
  ok('impossible damage is refused', r2 === 'permission-denied', r2);

  // the friend's game runs out of time first (calls it lost, writes nothing), then the host's game sees the boss die:
  // both players still get the win, the logs and the acorns
  const before = await B.evaluate(() => ({ ac: TCS.state.data.acorns || 0, wood: TCS.state.data.wood }));
  await B.evaluate(() => TCS.raid._finish(false));
  await B.waitForTimeout(800);
  const docB = await B.evaluate(async () => { const F = TCS.fb.F, db = F.getFirestore(TCS.fb.app); return (await F.getDoc(F.doc(db, 'raids', TCS.raid.live.P.id))).data().status; });
  ok('a loss is not written to the raid', docB === 'live', docB);
  await A.evaluate(() => TCS.raid._finish(true));
  await B.waitForFunction(() => TCS.raid.live && TCS.raid.live.result === true, null, { timeout: 10000 }).catch(() => {});
  const ra = await A.evaluate(() => ({ w: TCS.raid.record().wins })), rb = await B.evaluate(() => ({ w: TCS.raid.record().wins, ac: TCS.state.data.acorns || 0, wood: TCS.state.data.wood, txt: (document.querySelector('.rd-outro') || {}).textContent || '' }));
  ok('both players get the win', ra.w === 1 && rb.w === 1, { ra, rb });
  ok('the friend whose game called it lost still gets logs + 150 acorns', rb.ac === before.ac + 150 && rb.wood > before.wood && /VICTORY/.test(rb.txt), { before, rb });
  ok('no page errors', errs.length === 0, errs.slice(0, 4));
  console.log(pass + '/' + (pass + fail) + ' passed');
  await b.close(); srv.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
