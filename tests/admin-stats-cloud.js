/* Admin gifts of duel wins, boss wins and Elo on the Firebase emulators (start them as in tests/cloud.js), then: node tests/admin-stats-cloud.js   SHOTS=<dir> saves screenshots. */
const http = require("http");
const fs = require('fs');
const path = require('path');
let chromium;
try { ({ chromium } = require('playwright')); }
catch (e) { try { ({ chromium } = require('playwright-core')); } catch (e2) { console.error('playwright not found'); process.exit(2); } }

const ROOT = path.resolve(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml' };
const ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const PROJECT = 'demo-tcs';
const results = [];
function check(name, ok, info) { results.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? '  ' + JSON.stringify(info) : '')); }

function serve() {
  return new Promise(res => {
    const srv = http.createServer((req, resp) => {
      let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
      const f = path.join(ROOT, p);
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { resp.writeHead(404); resp.end(); return; }
      resp.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(resp);
    });
    srv.listen(0, '127.0.0.1', () => res(srv));
  });
}
function req(method, url) {
  return new Promise((res, rej) => {
    const r = http.request(url, { method, headers: { Authorization: 'Bearer owner' } }, resp => { resp.resume(); resp.on('end', () => res(resp.statusCode)); });
    r.on('error', rej); r.end();
  });
}
const benign = t => /fonts\.(googleapis|gstatic)\.com|ERR_INTERNET|permission|PERMISSION_DENIED|Could not reach Cloud Firestore backend|firebasejs|net::ERR_FAILED|insufficient permissions|400 \(Bad Request\)/i.test(t);

(async () => {
  try {
    await req('DELETE', `http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`);
    await req('DELETE', `http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`);
  } catch (e) { console.error('Emulators not reachable on 127.0.0.1:9099 / :8080. Start them first (see header).'); process.exit(2); }

  const srv = await serve();
  const base = 'http://127.0.0.1:' + srv.address().port + '/';
  const browser = await chromium.launch({ args: ARGS });
  const errs = [];
  async function device(url) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    page.on('console', m => { if (m.type() === 'error' && !benign(m.text())) errs.push(m.text()); });
    page.on('pageerror', e => errs.push('pageerror: ' + e.message));
    await page.goto(base + (url || '?emu&noac'));
    await page.waitForFunction(() => window.TCS && TCS.ready && TCS.menu.screen, null, { timeout: 60000 });
    return { ctx, page };
  }
  async function form(page, isCreate, user, pass) {
    if (await page.evaluate(() => TCS.menu.screen) !== 'auth') await page.evaluate(() => TCS.menu.open('auth'));
    await page.click(isCreate ? '[data-act=create]' : '[data-act=login]');
    await page.fill('#m-user', user); await page.fill('#m-pass', pass);
    if (isCreate) await page.fill('#m-pass2', pass);
    await page.click('button[type=submit]');
  }
  const SH = process.env.SHOTS;
  try {
    const start = async (page, name) => {
      await form(page, true, name, 'maple123');
      await page.waitForFunction(() => TCS.menu.screen === 'profiles', null, { timeout: 20000 });
      await page.click('.slot-empty[data-slot="0"]');
      await page.waitForFunction(() => TCS.state.loaded, null, { timeout: 20000 });
      await page.evaluate(async () => { TCS.state.save(); await TCS.cloud.flush(); });
    };
    const name = 'Gift_' + Date.now().toString(36).slice(-5);
    const B = await device(), b = B.page; await start(b, name);
    const uid = await b.evaluate(() => TCS.cloud.uid);
    const Z = await device(), z = Z.page; await start(z, 'Shiv');
    await z.waitForFunction(() => TCS.state.isAdmin(), null, { timeout: 10000 });
    const entry = () => z.evaluate(async u => { const F = TCS.fb.F, s = await F.getDoc(F.doc(F.getFirestore(TCS.fb.app), 'leaderboard3', u)); if (!s.exists()) return null; const v = s.data(); return { wins: v.wins, bosses: v.bosses, elo: v.elo }; }, uid);
    const give = (kind, n) => z.evaluate(([u, k, n]) => TCS.state.adminAdjust(u, 0, k, n), [uid, kind, n]);
    const mine = () => b.evaluate(() => { const d = TCS.state.data; return { wins: d.duelWins || 0, bosses: (d.raid && d.raid.wins) || 0, elo: d.mm && d.mm.elo, wood: d.wood }; });
    const until = (f, a) => b.waitForFunction(f, a, { timeout: 12000 }).then(() => true, () => false);

    // boss wins + Elo: count from every save
    const w0 = (await mine()).wood;
    check('give 500 boss wins', await give('bosses', 500)); check('reach the running game', await until(() => TCS.raid.record().wins === 500), await mine());
    check('give 600 Elo', await give('elo', 600)); check('Elo reaches the running game (400 + 600)', await until(() => TCS.state.data.mm && TCS.state.data.mm.elo === 1000), await mine());
    check('give 250 duel wins', await give('wins', 250)); check('duel wins reach the running game', await until(() => TCS.state.data.duelWins === 250), await mine());
    const w1 = (await mine()).wood; check('no logs paid out', w1 - w0 < 400, { w0, w1 });
    await b.waitForTimeout(1500);
    check('own upload accepted after the gifts', await b.evaluate(() => TCS.leaderboard.push(true))); let e = await entry();
    check('board entry: 500 boss wins, 1000 Elo', e.bosses === 500 && e.elo === 1000, e);

    // taking, never below 0 / 100
    await give('bosses', -120); await give('elo', -5000); await give('wins', -9999);
    check('taken, floors at 0 wins and 100 Elo', await until(() => TCS.raid.record().wins === 380 && TCS.state.data.mm.elo === 100 && TCS.state.data.duelWins === 0), await mine());

    // offline player: board changes at once, the save when they come back; two gifts in a row add up
    await b.evaluate(async () => { TCS.state.save(); await TCS.cloud.flush(); await TCS.leaderboard.push(true); });
    await b.goto('about:blank');
    await give('bosses', 1000); await give('bosses', 1000); await give('elo', 300); e = await entry();
    check('offline: board shows it at once', e.bosses === 2380 && e.elo === 400, e);
    await b.goto(base + '?emu&noac'); await b.waitForFunction(() => window.TCS && TCS.ready && TCS.cloud && TCS.cloud.uid, null, { timeout: 60000 });
    await b.evaluate(() => TCS.menu.open('profiles')); await b.waitForTimeout(1500);
    await b.click('.slot[data-slot="0"] [data-act=play]'); await b.waitForFunction(() => TCS.state.loaded, null, { timeout: 20000 });
    check('offline gifts arrive on the next visit', await until(() => TCS.raid.record().wins === 2380 && TCS.state.data.mm.elo === 400), await mine());
    await b.waitForTimeout(1500); check('upload accepted', await b.evaluate(() => TCS.leaderboard.push(true))); e = await entry();
    check('board unchanged after it', e.bosses === 2380 && e.elo === 400, e);

    // rules: duel-win gifts raise the limit, players can't do any of it themselves
    const stat = await z.evaluate(async u => { const r = await TCS.leaderboard.adminStat(u, 'wins', 300, 6); return r; }, uid); e = await entry();
    check('Sky Isles duel wins: board entry raised', stat && e.wins === 300, e);
    const R = await b.evaluate(async () => {
      const F = TCS.fb.F, db = F.getFirestore(TCS.fb.app), u = TCS.cloud.uid, ref = F.doc(db, 'leaderboard3', u), out = {};
      const t = async (k, f) => { try { await f(); out[k] = 'ok'; } catch (e) { out[k] = e.code; } };
      const put = w => F.updateDoc(ref, { wins: w, at: F.serverTimestamp() });
      await t('lower', () => put(50)); await t('backToGift', () => put(310)); await t('above', () => put(5000));
      await t('cap', () => F.setDoc(F.doc(db, 'users', u, 'given', 'board'), { wins: 9999, bosses: 9999 }));
      for (const k of ['wins', 'bosses', 'elo']) await t('grant_' + k, () => F.addDoc(F.collection(db, 'users', u, 'grants'), { slot: 10, amount: 5, kind: k, by: u, at: F.serverTimestamp() }));
      return out; });
    check('rules: owner may return to the gifted number only', R.lower === 'ok' && R.backToGift === 'ok' && R.above === 'permission-denied', R);
    check('rules: players cannot gift themselves', ['cap', 'grant_wins', 'grant_bosses', 'grant_elo'].every(k => R[k] === 'permission-denied'), R);
    // an entry that fell far behind climbs by 20 instead of being stuck
    const C2 = await b.evaluate(async () => { const r = TCS.raid.record(); r.wins = 3000; const ok = await TCS.leaderboard.push(true); return ok; }); e = await entry();
    check('entry far behind climbs by 20', C2 && e.bosses === 2400, e);
    // the admin's own save
    const own = await z.evaluate(async () => { const S = TCS.state; S.adminAdjust(TCS.cloud.uid, 0, 'wins', 40); S.adminAdjust(TCS.cloud.uid, 0, 'bosses', 777); S.adminAdjust(TCS.cloud.uid, 0, 'elo', 50);
      await new Promise(r => setTimeout(r, 1500)); const F = TCS.fb.F, v = (await F.getDoc(F.doc(F.getFirestore(TCS.fb.app), 'leaderboard3', TCS.cloud.uid))).data(); return { d: S.data.duelWins, b: v.bosses, e: v.elo }; });
    check('gifts to yourself', own.d === 40 && own.b === 777 && own.e === 450, own);

    // pets: levels 0..5, only pets of that save's dimension, the pet shows up in the running game
    const pet = id => b.evaluate(id => ({ l: (TCS.state.data.pets || {})[id] || 0, mult: TCS.state.petMult(), wood: TCS.state.data.wood }), id);
    const p0 = await pet('phoenix');
    check('give a Phoenix', await give('pet:phoenix', 2) && await until(() => TCS.state.data.pets.phoenix === 2), await pet('phoenix'));
    const p1 = await pet('phoenix'); check('it boosts logs and pays no logs', p1.mult > p0.mult && p1.wood - p0.wood < 400, { p0, p1 });
    await give('pet:phoenix', 5); check('stops at level 5', await until(() => TCS.state.data.pets.phoenix === 5));
    await give('pet:phoenix', -5); check('taken away', await until(() => TCS.state.data.pets.phoenix === 0));
    check('pets of another dimension refused', await give('pet:skywhale', 1) === false && await give('pet:nope', 1).then(() => b.evaluate(() => !('nope' in TCS.state.data.pets))));
    const PR = await z.evaluate(async u => { const F = TCS.fb.F, db = F.getFirestore(TCS.fb.app), out = [];
      for (const [slot, kind, amount] of [[0, 'pet:fox', 1], [10, 'pet:fox', 1], [20, 'pet:fox', 99], [20, 'wins', 5], [0, 'zzz', 5], [20, 5, 1]]) try { await F.addDoc(F.collection(db, 'users', u, 'grants'), { slot, amount, kind, by: TCS.cloud.uid, at: F.serverTimestamp() }); out.push('ok'); } catch (e) { out.push(e.code); } return out; }, uid);
    check('rules: malformed gifts refused', PR.every(x => x === 'permission-denied'), PR);
    const PB = await b.evaluate(async () => { const F = TCS.fb.F, db = F.getFirestore(TCS.fb.app), u = TCS.cloud.uid; try { await F.addDoc(F.collection(db, 'users', u, 'grants'), { slot: 20, amount: 1, kind: 'pet:griffin', by: u, at: F.serverTimestamp() }); return 'ok'; } catch (e) { return e.code; } });
    check('rules: players cannot gift themselves a pet', PB === 'permission-denied', PB);
    const le = await entry(); check('pets leave wins and Elo on the board alone', le.wins === 0 && le.elo === 400, le);

    // the panel itself
    for (const [w, h, tag] of [[1280, 720, 'desktop'], [390, 844, 'phone']]) {
      await z.setViewportSize({ width: w, height: h });
      await z.evaluate(() => TCS.ui.openPanel ? TCS.ui.openPanel('settings') : TCS.ui.open('settings')); await z.waitForTimeout(800);
      await z.evaluate(() => document.querySelector('.adm-what').scrollIntoView({ block: 'center' }));
      const fit = await z.evaluate(() => [...document.querySelectorAll('.adm-what button')].map(x => x.scrollWidth - x.clientWidth));
      check(tag + ': seven choices fit', fit.length === 7 && fit.every(x => x <= 0), fit);
      await z.click('.adm-what [data-v=pet]'); await z.waitForTimeout(200);
      if (SH) await z.screenshot({ path: path.join(SH, 'adm-' + tag + '.png') });
    }
    await z.evaluate(u => { const t = document.querySelector('.adm-target'); t.value = u + '|0'; }, uid);
    await z.click('.adm-what [data-v=bosses]'); await z.fill('.adm-amt', '1'); await z.click('.b-give');
    check('GIVE button', await z.waitForFunction(() => document.querySelector('.adm-msg').textContent === 'GAVE 1 BOSS WIN', null, { timeout: 8000 }).then(() => true, () => false), await z.evaluate(() => document.querySelector('.adm-msg').textContent));
    const msg = t => z.waitForFunction(t => document.querySelector('.adm-msg').textContent === t, t, { timeout: 8000 }).then(() => true, () => false);
    await z.click('.adm-what [data-v=pet]'); await z.selectOption('.adm-pet', 'griffin'); await z.fill('.adm-amt', ''); await z.click('.b-give');
    check('GIVE a pet from the panel (empty amount = 1 level)', await msg('GAVE 1 GRIFFIN LEVEL') && await until(() => TCS.state.data.pets.griffin === 1));
    const opts = await z.evaluate(() => { const t = document.querySelector('.adm-target'), o = document.createElement('option'); o.value = 'x|6'; t.appendChild(o); t.value = 'x|6'; t.dispatchEvent(new Event('change')); return [...document.querySelectorAll('.adm-pet option')].map(x => x.value).join(); });
    check('a Sky save lists the Sky pets', opts === 'cloudbunny,kitebird,griffchick,skywhale,sunsprite', opts);
    check('no page errors', errs.length === 0, errs.slice(0, 4));
  } catch (e) { console.error(e); check('ran', false); }
  await browser.close(); srv.close();
  const n = results.filter(r => r.ok).length; console.log(n + '/' + results.length + ' passed'); process.exit(n === results.length ? 0 : 1);
})();
