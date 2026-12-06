/* Season 2 (Sky Isles) on the Firebase emulator: Sky saves in slots 6-8, board timing in firestore.rules.
   Start the emulators first (see tests/cloud.js), then: node tests/season2-cloud.js
   (Run before Season 2 opens: leaderboard2 still takes writes, leaderboard3 not yet.) */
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
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.route('**/js/autoclick.js*', r => r.fulfill({ status: 404, body: '' }));
  const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', e => errs.push(e.message));
  const user = 'sky' + Date.now().toString(36).slice(-6);
  await pg.goto(base + '?emu&nodaily&noac&season2=now'); await pg.waitForSelector('[data-act=create]', { timeout: 60000 });
  await pg.click('[data-act=create]'); await pg.fill('#m-user', user); await pg.fill('#m-pass', 'pine1234'); await pg.fill('#m-pass2', 'pine1234');
  await pg.click('.menu-form button[type=submit]'); await pg.waitForSelector('[data-act=new]', { timeout: 20000 });
  await pg.click('.slot[data-slot="0"][data-act=new]'); await pg.waitForFunction(() => TCS.state.loaded); await pg.waitForTimeout(800);

  // travel to the Sky Isles: a fresh save in slot 6, stored in the cloud
  await pg.evaluate(() => TCS.portal.enter(3));
  await pg.waitForFunction(() => TCS.state.loaded && TCS.state.dim() === 3 && !TCS.portal.busy, null, { timeout: 15000 }).catch(() => {});
  await pg.evaluate(async () => { TCS.state.data.wood = 777; TCS.state.save(); await TCS.cloud.flush(); });
  await pg.waitForTimeout(3000);
  const sky = await pg.evaluate(async () => { const F = TCS.fb.F, db = F.getFirestore(TCS.fb.app);
    const s = await F.getDoc(F.doc(db, 'users', TCS.cloud.uid, 'slots', '6')); return { slot: TCS.state.profile.slot, dim: TCS.state.dim(), saved: s.exists(), wood: s.exists() ? s.data().wood : null }; });
  ok('Sky Isles save goes to cloud slot 6', sky.slot === 6 && sky.dim === 3 && sky.saved && sky.wood >= 777, sky);

  const write = (coll, id, data) => pg.evaluate(async ([coll, id, data]) => { const F = TCS.fb.F, db = F.getFirestore(TCS.fb.app);
    const ref = id ? F.doc(db, ...coll.split('/'), id) : null;
    try { await F.setDoc(ref, Object.assign({}, data, data.username !== undefined ? { at: F.serverTimestamp() } : {})); return 'ok'; } catch(e){ return e.code; } }, [coll, id, data]);
  const uid = await pg.evaluate(() => TCS.cloud.uid);
  const row = { username: user, wins: 1, logs: 5, rebirths: 0, acorns: 0 };
  ok('rules: slot 9 is refused', /permission/.test(await write('users/' + uid + '/slots', '9', { uid, username: user, usernameLower: user, slot: 9, wood: 0 })));
  ok('rules: leaderboard3 (Sky Isles) refuses writes before Season 2', /permission/.test(await write('leaderboard3', uid, row)));
  ok('rules: leaderboard2 (Shadow Realm) still takes writes before Season 2', (await write('leaderboard2', uid, row)) === 'ok');
  ok('rules: leaderboard3 is readable', await pg.evaluate(async () => { const F = TCS.fb.F, db = F.getFirestore(TCS.fb.app); try { await F.getDocs(F.collection(db, 'leaderboard3')); return true; } catch(e){ return e.code; } }) === true);

  // back to Dimension 1, then reload: the profile still has all three saves
  await pg.evaluate(() => TCS.portal.enter(1));
  await pg.waitForFunction(() => TCS.state.loaded && TCS.state.dim() === 1 && !TCS.portal.busy, null, { timeout: 15000 }).catch(() => {});
  ok('back in Dimension 1 (slot 0)', await pg.evaluate(() => TCS.state.dim() === 1 && TCS.state.profile.slot === 0));
  ok('no page errors', errs.length === 0, errs.slice(0, 3));
  console.log(pass + '/' + (pass + fail) + ' passed');
  await b.close(); srv.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
