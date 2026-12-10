/* A friend duel where one player loses the connection must not trap anyone (js/friends.js dropBroken / stale).
   Start the emulators first (see tests/cloud.js), then: node tests/duel-stuck-cloud.js */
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
  const join = async name => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.route('**/js/autoclick.js*', r => r.fulfill({ status: 404, body: '' }));
    const pg = await ctx.newPage(); pg.on('pageerror', e => errs.push(name + ': ' + e.message)); pg.ctx = ctx;
    await pg.goto(base + '?emu&nodaily&noac'); await pg.waitForSelector('[data-act=create]', { timeout: 60000 });
    await pg.click('[data-act=create]'); await pg.fill('#m-user', name); await pg.fill('#m-pass', 'pine1234'); await pg.fill('#m-pass2', 'pine1234');
    await pg.click('.menu-form button[type=submit]'); await pg.waitForSelector('[data-act=new]', { timeout: 20000 });
    await pg.click('.slot[data-slot="0"][data-act=new]'); await pg.waitForFunction(() => TCS.state.loaded && TCS.friends && TCS.friends.active, null, { timeout: 30000 });
    await pg.evaluate(() => { TCS.state.data.wood = 5000; TCS.state.save(); return TCS.friends.writePresence(); });
    return pg;
  };
  const sfx = Date.now().toString(36).slice(-4), an = 'stuckA' + sfx, bn = 'stuckB' + sfx;
  const A = await join(an), B = await join(bn);
  const ub = await B.evaluate(() => TCS.cloud.uid);
  const rq = await A.evaluate(n => TCS.friends.request(n), bn);
  await B.waitForFunction(() => Object.keys(TCS.friends.incoming).length > 0, null, { timeout: 10000 });
  await B.evaluate(() => TCS.friends.accept(Object.keys(TCS.friends.incoming)[0]));
  await A.waitForFunction(u => !!TCS.friends.friends[u], ub, { timeout: 10000 });
  const ch = await A.evaluate(u => TCS.friends.challenge(u, 'logs', 100), ub);
  ok('duel sent', ch && ch.ok, ch);
  await B.waitForFunction(id => TCS.friends.duels[id], ch.id, { timeout: 10000 });
  await B.evaluate(id => TCS.friends.acceptDuel(id), ch.id);
  await Promise.all([A, B].map(p => p.waitForFunction(() => !!TCS.friends.live, null, { timeout: 10000 })));
  ok('both players are in the duel', true);
  await A.waitForTimeout(6000);
  await A.ctx.setOffline(true);                     // A's connection drops (same as the database refusing every write)
  await A.waitForFunction(() => !TCS.friends.live && !document.querySelector('#duel-ov'), null, { timeout: 40000 }).catch(() => {});
  const a = await A.evaluate(() => ({ live: !!TCS.friends.live, ov: !!document.querySelector('#duel-ov'), duelFlag: !!TCS.duel }));
  ok('the player who lost the connection is let out of the duel', !a.live && !a.ov && !a.duelFlag, a);
  await B.waitForFunction(() => !TCS.friends.live, null, { timeout: 40000 }).catch(() => {});
  const bb = await B.evaluate(() => ({ live: !!TCS.friends.live, wood: TCS.state.data.wood }));
  ok('the other player wins by forfeit and is free too', !bb.live && bb.wood >= 5100, bb);
  await A.ctx.setOffline(false); await A.waitForTimeout(4000);
  const a2 = await A.evaluate(() => ({ live: !!TCS.friends.live, ov: !!document.querySelector('#duel-ov') }));
  ok('coming back online does not pull the player back into it', !a2.live && !a2.ov, a2);
  ok('no page errors', errs.length === 0, errs.slice(0, 4));
  console.log(pass + '/' + (pass + fail) + ' passed');
  await b.close(); srv.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
