/* Boss wins leaderboard on the Firebase emulators (start them as in tests/cloud.js), then: node tests/boss-board-cloud.js   SHOTS=<dir> saves screenshots. */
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
    const A = await device(), p = A.page, name = 'Boss_' + Date.now().toString(36).slice(-5);
    await form(p, true, name, 'maple123');
    await p.waitForFunction(() => TCS.menu.screen === 'profiles', null, { timeout: 20000 });
    await p.click('.slot-empty[data-slot="0"]');
    await p.waitForFunction(() => TCS.state.loaded, null, { timeout: 20000 });
    const push = n => p.evaluate(async n => { TCS.raid.record().wins = n; TCS.state.save(); const ok = await TCS.leaderboard.push(true);
      const F = TCS.fb.F, s = await F.getDoc(F.doc(F.getFirestore(TCS.fb.app), 'leaderboard3', TCS.cloud.uid)); return { ok, v: s.exists() ? s.data().bosses : 'none' }; }, n);
    let r = await push(0); check('no wins: nothing boss-related stored', r.v === undefined || r.v === 'none', r);
    r = await push(250); check('raid wins reach the board entry', r.ok && r.v === 250, r);
    const bad = await p.evaluate(async () => { const F = TCS.fb.F, ref = F.doc(F.getFirestore(TCS.fb.app), 'leaderboard3', TCS.cloud.uid), out = [];
      for (const b of [5000, 7.5, -1, 'x']) try { await F.setDoc(ref, { username: TCS.cloud.username, wins: 0, logs: 0, rebirths: 0, acorns: 0, bosses: b, at: F.serverTimestamp() }); out.push('ok'); } catch (e) { out.push(e.code); } return out; });
    check('rules: jumps, fractions, negatives and text refused', bad.every(x => x === 'permission-denied'), bad);
    const bots = await p.evaluate(() => { const L = TCS.leaderboard, at = h => L.bossBoard(Math.floor((L.BOSS_AT + h * 36e5) / L.TICK_MS)), a = at(0), b = at(168);
      let down = 0, gap = 0, prev = {}; for (let h = 0; h < 336; h++) { const x = at(h); x.forEach(q => { if (prev[q.id] > q.value) down++; prev[q.id] = q.value; }); if (x[1]) gap = Math.max(gap, x[0].value - x[1].value); }
      return { start: a.length, week: b[0].value, n: b.length, down, gap }; });
    check('board players start at 0, only go up, top two within 2', bots.start === 0 && bots.n === 50 && bots.down === 0 && bots.gap <= 2 && bots.week > 50, bots);
    // a second player sees the first one's wins (clock moved on a day so the board is filled)
    for (const [w, h, tag] of [[1280, 720, 'desktop'], [390, 844, 'phone']]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } }), q = await ctx.newPage(); q.on('pageerror', e => errs.push(e.message));
      await q.addInitScript(() => { const N = Date.now; Date.now = () => N() + 864e5; });
      await q.goto(base + '?emu&noac'); await q.waitForFunction(() => window.TCS && TCS.ready && TCS.menu.screen, null, { timeout: 60000 });
      await q.evaluate(() => { TCS.leaderboard.open(); TCS.leaderboard.select('bosses'); });
      const seen = await q.waitForFunction(n => [...document.querySelectorAll('.lb-row')].some(x => x.textContent.includes(n) && x.querySelector('.lb-val').textContent === '250'), name, { timeout: 15000 }).then(() => true, () => false);
      const ui = await q.evaluate(() => ({ title: document.querySelector('.lb-title').textContent, dim: document.querySelector('.lb-dim').hidden, tabs: document.querySelectorAll('.lb-tab').length, over: document.querySelector('.lb-head').scrollWidth - document.querySelector('.lb-head').clientWidth }));
      check(tag + ': Boss Wins tab shows the real player', seen && /Boss Wins/.test(ui.title) && ui.dim && ui.tabs === 6 && ui.over <= 0, { seen, ui });
      await q.waitForTimeout(1500); if (SH) await q.screenshot({ path: path.join(SH, 'boss-' + tag + '.png') });
      await ctx.close();
    }
    check('no page errors', errs.length === 0, errs.slice(0, 4));
  } catch (e) { console.error(e); check('ran', false); }
  await browser.close(); srv.close();
  const n = results.filter(r => r.ok).length; console.log(n + '/' + results.length + ' passed'); process.exit(n === results.length ? 0 : 1);
})();
