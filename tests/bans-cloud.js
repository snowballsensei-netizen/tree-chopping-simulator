/* Admin bans (js/bans.js) on the Firebase emulator, without the autoclicker detector. Start the emulators first
   (see tests/cloud.js), then: node tests/bans-cloud.js */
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
  await ctx.route('**/js/autoclick.js*', r => r.fulfill({ status: 404, body: '' }));   // the live site ships without the detector for now
  const errs = [];
  const join = async (name) => {
    const pg = await ctx.newPage(); pg.on('pageerror', e => errs.push(e.message));
    await pg.goto(base + '?emu&nodaily'); await pg.waitForSelector('[data-act=create]', { timeout: 60000 });
    await pg.click('[data-act=create]'); await pg.fill('#m-user', name); await pg.fill('#m-pass', 'pine1234'); await pg.fill('#m-pass2', 'pine1234');
    await pg.click('.menu-form button[type=submit]'); await pg.waitForSelector('[data-act=new]', { timeout: 20000 });
    await pg.click('.slot[data-slot="0"][data-act=new]'); await pg.waitForFunction(() => TCS.state.loaded); await pg.waitForTimeout(800);
    return pg;
  };
  const shiv = await join('shiv');
  await shiv.waitForFunction(() => TCS.cloud.admin, null, { timeout: 15000 });
  const user = 'bn' + Date.now().toString(36).slice(-6);
  // separate browser context for the player (own storage + login)
  const ctx2 = await b.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx2.route('**/js/autoclick.js*', r => r.fulfill({ status: 404, body: '' }));
  const pl = await ctx2.newPage(); pl.on('pageerror', e => errs.push(e.message));
  await pl.goto(base + '?emu&nodaily'); await pl.waitForSelector('[data-act=create]', { timeout: 60000 });
  await pl.click('[data-act=create]'); await pl.fill('#m-user', user); await pl.fill('#m-pass', 'pine1234'); await pl.fill('#m-pass2', 'pine1234');
  await pl.click('.menu-form button[type=submit]'); await pl.waitForSelector('[data-act=new]', { timeout: 20000 });
  await pl.click('.slot[data-slot="0"][data-act=new]'); await pl.waitForFunction(() => TCS.state.loaded); await pl.waitForTimeout(800);
  const uid = await pl.evaluate(() => TCS.cloud.uid);
  ok('bans loaded, detector not loaded', await pl.evaluate(() => !!TCS.ac && !TCS.ac._feed));
  // machine-perfect clicking does nothing without the detector
  const pt = await pl.evaluate(() => { const p = TCS.scene.worldToScreen(new THREE.Vector3(0, 1.4, 1.0)); return { x: Math.round(p.x), y: Math.round(p.y) }; });
  for (let i = 0; i < 80; i++){ await pl.mouse.click(pt.x, pt.y); await pl.waitForTimeout(40); }
  ok('no warning without the detector', await pl.evaluate(() => !document.querySelector('.ac-modal') && TCS.ac.record().strikes === 0));
  // admin panel: ban 2 hours for autoclicking
  const panel = async (fn, arg) => { await shiv.evaluate(() => TCS.ui.open('settings')); await shiv.waitForTimeout(500); return shiv.evaluate(fn, arg); };
  const banVia = (o) => panel(async o => {
    const p = document.querySelector('.admin-box'); if (!p || p.hidden) return 'no admin box';
    p.querySelector('.ban-user').value = o.user;   // typed username, not the GIVE list (which starts on ME)
    p.querySelector('.ban-reason').value = o.reason; p.querySelector('.ban-num').value = o.n;
    p.querySelector('.ban-unit [data-v="' + o.unit + '"]').click(); p.querySelector('.ban-auto').checked = o.auto;
    p.querySelector('.ban-msg').textContent = ''; p.querySelector(o.btn).click();
    for (let i = 0; i < 40 && !/BANNED|FAILED|TYPE|ENTER|NO PLAYER|YOURSELF/.test(p.querySelector('.ban-msg').textContent); i++) await new Promise(r => setTimeout(r, 250));
    return p.querySelector('.ban-msg').textContent;
  }, o);
  let m = await banVia({ user, uid, reason: 'Using an autoclicker. Autoclickers are not allowed in Tree Chopping Simulator.', n: '24', unit: '3600000', auto: true, btn: '.b-ban' });
  ok('panel: 24 h autoclick ban', /FOR 24H/.test(m), m);
  await pl.waitForTimeout(6500);
  let scr = await pl.evaluate(() => ({ loaded: TCS.state.loaded, t: (document.querySelector('#menu-root .ac-ban') || {}).innerText || '' }));
  ok('player kicked mid-game to the ban screen', !scr.loaded && /23h 5\dm/i.test(scr.t) && /Autoclickers are not allowed/.test(scr.t) && /permanent ban/i.test(scr.t), scr.t.split('\n').join(' / '));
  await pl.screenshot({ path: path.join(ROOT, 'shots', 'bans-24h.png') });
  ok('player cannot play while banned', await pl.evaluate(() => { TCS.menu.startGame(TCS.accounts.current, 0); return !TCS.state.loaded; }));
  m = await banVia({ user, uid, reason: 'Being rude in chat.', n: '30', unit: '60000', auto: false, btn: '.b-ban' });
  await pl.waitForTimeout(2500);
  scr = await pl.evaluate(() => (document.querySelector('#menu-root .ac-ban') || {}).innerText || '');
  ok('30 minute ban, own reason, screen updates', /FOR 30MIN/.test(m) && /0h 29m/i.test(scr) && scr.includes('Being rude in chat.'), [m, scr.split('\n').join(' / ')]);
  m = await banVia({ user, uid, reason: 'x', n: '1', unit: '60000', auto: false, btn: '.b-unban' });
  await pl.waitForTimeout(2500);
  ok('unban gives the profiles back', /UNBANNED/.test(m) && await pl.evaluate(() => !document.querySelector('#menu-root .ac-ban') && !!document.querySelector('[data-act=play]')), m);
  m = await banVia({ user, uid, reason: 'Cheating.', n: '1', unit: '60000', auto: false, btn: '.b-banperm' });
  await pl.waitForTimeout(2500);
  scr = await pl.evaluate(() => (document.querySelector('#menu-root .ac-ban') || {}).innerText || '');
  ok('ban forever', /FOREVER/.test(m) && /forever/i.test(scr) && scr.includes('Cheating.'), scr.split('\n').join(' / '));
  m = await banVia({ user, uid, reason: '', n: '2', unit: '3600000', auto: false, btn: '.b-ban' });
  ok('reason required', /ENTER A REASON/.test(m), m);
  await banVia({ user, uid, reason: 'x', n: '1', unit: '60000', auto: false, btn: '.b-unban' });
  m = await banVia({ user: 'shiv', uid: '', reason: 'test', n: '1', unit: '60000', auto: false, btn: '.b-ban' });
  ok("can't ban yourself", /YOURSELF/.test(m) && await shiv.evaluate(() => !TCS.ac.banned() && TCS.state.loaded), m);
  m = await banVia({ user: 'nobody_here_x', uid: '', reason: 'test', n: '1', unit: '60000', auto: false, btn: '.b-ban' });
  ok('unknown username', /NO PLAYER NAMED NOBODY_HERE_X/.test(m), m);
  m = await banVia({ user: user.toUpperCase(), uid, reason: 'Caps test.', n: '5', unit: '60000', auto: false, btn: '.b-ban' });
  ok('username is not case sensitive', /BANNED .* FOR 5MIN/.test(m), m);
  await shiv.evaluate(() => { const u = document.querySelector('.ban-user'); u.scrollIntoView({ block: 'center' }); });
  await shiv.waitForTimeout(300); await shiv.screenshot({ path: path.join(ROOT, 'shots', 'bans-admin.png') });
  await banVia({ user, uid, reason: 'x', n: '1', unit: '60000', auto: false, btn: '.b-unban' });
  ok('no page errors', errs.length === 0, errs.slice(0, 3));
  console.log(pass + '/' + (pass + fail) + ' passed');
  await b.close(); srv.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
