/* Display names (js/leaderboard.js + firestore.rules displayNames) on the Firebase emulator. Start the emulators first
   (see tests/cloud.js), then: node tests/displayname-cloud.js */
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
  const userA = 'dna' + id, userB = 'dnb' + id;
  const A = await join(userA), B = await join(userB);
  const uidA = await A.evaluate(() => TCS.cloud.uid);

  // settings box: shows the username until a display name is set
  const box = await A.evaluate(async () => { TCS.ui.open('settings'); await new Promise(r => setTimeout(r, 600));
    const bx = document.querySelector('.dn-box'); return { shown: !bx.hidden, val: bx.querySelector('.dn-input').value, msg: bx.querySelector('.dn-msg').textContent }; });
  ok('settings: display name box shows the username', box.shown && box.val === userA && /EVERY 2 DAYS/.test(box.msg), box);

  const setVia = (pg, name) => pg.evaluate(async n => {
    const bx = document.querySelector('.dn-box'), i = bx.querySelector('.dn-input'), m = bx.querySelector('.dn-msg');
    i.value = n; m.textContent = ''; bx.querySelector('.dn-save').click();
    for (let k = 0; k < 40 && (!m.textContent || m.textContent === '...'); k++) await new Promise(r => setTimeout(r, 250));
    return m.textContent;
  }, name);
  ok('too short refused', /AT LEAST 3/.test(await setVia(A, 'ab')));
  ok('symbols refused', /LETTERS, NUMBERS/.test(await setVia(A, 'bad!name')));
  ok('curse refused', /DIFFERENT NAME/.test(await setVia(A, 'shit lord')));
  let m = await setVia(A, '  Tree   King ');
  ok('set "Tree King" (spaces tidied)', m === 'SAVED' && await A.evaluate(() => document.querySelector('.dn-input').value === 'Tree King'), m);
  m = await setVia(A, 'Axe Queen');
  ok('second change within 2 days waits', /AGAIN IN 2D 0H|AGAIN IN 1D 23H/.test(m), m);

  // the rules, not just the client: direct writes
  const direct = (pg, uid, data) => pg.evaluate(async ([uid, data]) => {
    const F = TCS.fb.F, db = F.getFirestore(TCS.fb.app);
    try { await F.setDoc(F.doc(db, 'displayNames', uid), Object.assign({}, data, { at: F.serverTimestamp() })); return 'ok'; } catch(e){ return e.code; }
  }, [uid, data]);
  ok('rules: changing again within 2 days is rejected', /permission/.test(await direct(A, uidA, { name: 'Sneaky Change' })));
  ok("rules: can't set another player's name", /permission/.test(await direct(B, uidA, { name: 'Hacked' })));
  const uidB = await B.evaluate(() => TCS.cloud.uid);
  ok('rules: bad characters rejected', /permission/.test(await direct(B, uidB, { name: 'x<script>' })));
  ok('rules: too long rejected', /permission/.test(await direct(B, uidB, { name: 'abcdefghijklmnopq' })));
  ok('rules: extra fields rejected', /permission/.test(await direct(B, uidB, { name: 'Fine Name', admin: true })));

  // leaderboard: A's Shadow Realm entry shows "Tree King" with a faint @username
  await A.evaluate(async u => { const F = TCS.fb.F, db = F.getFirestore(TCS.fb.app);
    await F.setDoc(F.doc(db, 'leaderboard2', TCS.cloud.uid), { username: u, wins: 0, logs: 9e30, rebirths: 0, acorns: 0, at: F.serverTimestamp() }); }, userA);
  await B.evaluate(() => TCS.menu.switchProfile()); await B.waitForTimeout(1500);
  await B.evaluate(async () => { const c = document.querySelector('.lb-card'); c.classList.add('open'); const t = c.querySelector('.lb-tab[data-stat=logs]'); t && t.click();
    await new Promise(r => setTimeout(r, 500)); const d = c.querySelector('.lb-dim'); if (d && !d.hidden && /SHADOW/.test(d.textContent)) d.click(); });
  let row = null;
  for (let k = 0; k < 40 && !(row && row.dn === 'Tree King'); k++){
    await B.waitForTimeout(250);
    row = await B.evaluate(u => { const r = [...document.querySelectorAll('.lb-row')].find(x => x.querySelector('.lb-at').textContent === '@' + u || x.querySelector('.lb-dn').textContent === u); if (!r) return null;
      const at = r.querySelector('.lb-at'); return { dn: r.querySelector('.lb-dn').textContent, at: at.textContent, op: +getComputedStyle(at).opacity, rank: r.querySelector('.lb-rank').textContent }; }, userA);
  }
  ok('leaderboard shows the display name with a faint @username', row && row.dn === 'Tree King' && row.at === '@' + userA && row.op < 0.6, row);
  const plain = await B.evaluate(() => [...document.querySelectorAll('.lb-row')].filter(x => x.querySelector('.lb-at').textContent).map(x => x.querySelector('.lb-dn').textContent));
  ok('players without a display name show no @', plain.length >= 1 && plain.every(n => n === 'Tree King' || /^GG_/.test(n)), plain);   // only test players set one (+ the GG_ board players)
  await B.evaluate(() => { const r = [...document.querySelectorAll('.lb-row')].find(x => /Tree King/.test(x.textContent)); r && r.scrollIntoView({ block: 'center' }); });
  await B.waitForTimeout(300);
  await B.screenshot({ path: path.join(ROOT, 'shots', 'displayname-board.png') });
  await A.screenshot({ path: path.join(ROOT, 'shots', 'displayname-settings.png') });
  ok('no page errors', errs.length === 0, errs.slice(0, 3));
  console.log(pass + '/' + (pass + fail) + ' passed');
  await b.close(); srv.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
