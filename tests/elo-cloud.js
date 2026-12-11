/* Ranked Elo leaderboard (js/leaderboard.js eloBoard + firestore.rules leaderboard elo) on the Firebase emulator. Start the emulators first
   (see tests/cloud.js), then: node tests/elo-cloud.js */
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
  const join = async (name) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.route('**/js/autoclick.js*', r => r.fulfill({ status: 404, body: '' }));
    const pg = await ctx.newPage(); pg.on('pageerror', e => errs.push(e.message));
    await pg.goto(base + '?emu&nodaily'); await pg.waitForSelector('[data-act=create]', { timeout: 60000 });
    await pg.click('[data-act=create]'); await pg.fill('#m-user', name); await pg.fill('#m-pass', 'pine1234'); await pg.fill('#m-pass2', 'pine1234');
    await pg.click('.menu-form button[type=submit]'); await pg.waitForSelector('[data-act=new]', { timeout: 20000 });
    await pg.click('.slot[data-slot="0"][data-act=new]'); await pg.waitForFunction(() => TCS.state.loaded); await pg.waitForTimeout(800);
    return pg;
  };
  const id = Date.now().toString(36).slice(-5);
  const userA = "elo" + id, userB = "elq" + id;
  const A = await join(userA), B = await join(userB);
  const uidA = await A.evaluate(() => TCS.cloud.uid);


  // bot model: nobody before the opening, a full board a few hours in, climbing fast
  const model = await A.evaluate(() => { const L = TCS.leaderboard, H = 3600e3, b = h => L.eloBoard(Math.floor((L.RANKED_AT + h * H) / L.TICK_MS));
    return { pre: b(-1).length, h6: b(6).length, top6: b(6)[0].value, top48: b(48)[0].value, last24: b(24)[49].value, tabs: L.TABS }; });
  ok('bots: none before ranked opens, 50 within 6 h', model.pre === 0 && model.h6 === 50, model);
  ok('bots: climb fast (top >1000 at 6 h, higher at 48 h)', model.top6 > 1000 && model.top48 > model.top6, model);

  // a player who has played ranked: their Elo is uploaded with the board entry
  const up = await A.evaluate(async () => { const S = TCS.state; S.data.mm = Object.assign(S.data.mm || {}, { elo: 612, peak: 612, rw: 18, rl: 4 });
    const okp = await TCS.leaderboard.push(true); const F = TCS.fb.F, db = F.getFirestore(TCS.fb.app);
    const d = (await F.getDoc(F.doc(db, 'leaderboard3', TCS.cloud.uid))).data(); return { okp, elo: d && d.elo }; });
  ok('push: Elo saved on the board entry', up.okp && up.elo === 612, up);
  const noRank = await B.evaluate(async () => { await TCS.leaderboard.push(true); const F = TCS.fb.F, db = F.getFirestore(TCS.fb.app);
    const s = await F.getDoc(F.doc(db, 'leaderboard3', TCS.cloud.uid)); return s.exists() ? ('elo' in s.data()) : 'none'; });
  ok("push: players who never played ranked get no Elo", noRank === false || noRank === 'none', noRank);

  // rules
  const direct = (pg, elo) => pg.evaluate(async elo => { const F = TCS.fb.F, db = F.getFirestore(TCS.fb.app);
    try { await F.setDoc(F.doc(db, 'leaderboard3', TCS.cloud.uid), { username: TCS.cloud.username, wins: 0, logs: 0, rebirths: 0, acorns: 0, elo, at: F.serverTimestamp() }); return 'ok'; } catch(e){ return e.code; } }, elo);
  ok('rules: Elo 9999 rejected', /permission/.test(await direct(B, 9999)));
  ok('rules: fractional Elo rejected', /permission/.test(await direct(B, 450.5)));
  ok('rules: Elo 450 accepted', (await direct(B, 450)) === 'ok');

  // the Elo tab: A (612) on the board; bots at +24 h
  await A.evaluate(() => TCS.menu.switchProfile()); await A.waitForTimeout(1500);
  await A.evaluate(() => { const L = TCS.leaderboard; L._offset = Math.floor((L.RANKED_AT + 3 * 3600e3 - Date.now()) / L.TICK_MS); L.open(); L.select('elo'); });
  let st = null;
  for (let k = 0; k < 30 && !(st && st.me); k++){ await A.waitForTimeout(250);
    st = await A.evaluate(() => { const c = document.querySelector('.lb-card'), me = [...c.querySelectorAll('.lb-row.me')][0];
      return { title: c.querySelector('.lb-title').textContent, rows: c.querySelectorAll('.lb-row').length, dimHidden: c.querySelector('.lb-dim').hidden,
        me: me && me.querySelector('.lb-val').textContent, vals: [...c.querySelectorAll('.lb-val')].slice(0, 3).map(x => x.textContent), on: c.querySelector('.lb-tab.on').dataset.stat }; }); }
  ok('Elo tab: title, rows, dimension button hidden', st.on === 'elo' && /Ranked · Elo/.test(st.title) && st.rows >= 10 && st.dimHidden, st);
  ok('Elo tab: my row shows 612 as a whole number', st.me === '612', st);
  await A.waitForTimeout(1300);
  await A.evaluate(() => { const r = document.querySelector('.lb-row.me'); r && r.scrollIntoView({ block: 'center' }); });
  await A.screenshot({ path: path.join(ROOT, 'shots', 'elo-board.png') });
  ok('no page errors', errs.length === 0, errs.slice(0, 3));
  console.log(pass + '/' + (pass + fail) + ' passed');
  await b.close(); srv.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
