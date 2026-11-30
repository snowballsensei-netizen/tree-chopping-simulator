/* Language setting check (js/i18n.js) for Tree Chopping Simulator.
   Run:  node tests/i18n.js   (playwright resolvable, e.g. NODE_PATH=<dir with node_modules/playwright>)
   Optional: SHOTS=<dir> to write screenshots there (default: tests/shots-i18n, created on demand).
   Starts its own static server on a free port and stops it at the end. Exit code 0 = all passed. */
const http = require('http');
const fs = require('fs');
const path = require('path');
let chromium;
try { ({ chromium } = require('playwright')); }
catch (e) { try { ({ chromium } = require('playwright-core')); } catch (e2) { console.error('playwright not found: run `npm i -D playwright && npx playwright install chromium`'); process.exit(2); } }

const ROOT = path.resolve(__dirname, '..');
const SHOTS = process.env.SHOTS || path.join(__dirname, 'shots-i18n');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml' };
const ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const LANGS = ['es', 'pt', 'fr', 'de', 'ko', 'ja'];
// expected translations for a few fixed labels
const EXPECT = {
  settings: { es: 'AJUSTES', pt: 'OPÇÕES', fr: 'RÉGLAGES', de: 'OPTIONEN', ko: '설정', ja: '設定' },
  music: { es: 'MÚSICA', pt: 'MÚSICA', fr: 'MUSIQUE', de: 'MUSIK', ko: '음악', ja: '音楽' },
  hatch: { es: 'ABRIR', pt: 'CHOCAR', fr: 'ÉCLORE', de: 'AUSBRÜTEN', ko: '부화', ja: 'ふか' },
  daily: { es: 'DIARIAS', pt: 'DIÁRIAS', fr: 'DU JOUR', de: 'TÄGLICH', ko: '일일', ja: 'デイリー' },
  shop: { es: 'TIENDA', pt: 'LOJA', fr: 'BOUTIQUE', de: 'SHOP', ko: '상점', ja: 'ショップ' },
  logout: { es: 'SALIR', pt: 'SAIR', fr: 'DÉCONNEXION', de: 'AUSLOGGEN', ko: '로그아웃', ja: 'ログアウト' }
};

const results = [];
function check(name, ok, info) { results.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? '  ' + (typeof info === 'string' ? info : JSON.stringify(info)) : '')); }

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
const benign = t => /fonts\.(googleapis|gstatic)\.com/.test(t);
function watch(page, errs) {
  page.on('console', m => { if (m.type() === 'error' && !benign(m.text() + ' ' + JSON.stringify(m.location()))) errs.push(m.text()); });
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
}

// fixed texts of the main screens (used to prove that switching back to English restores them exactly)
const snap = page => page.evaluate(async () => {
  const q = s => { const e = document.querySelector(s); return e ? e.textContent + '|' + [...e.querySelectorAll('[placeholder],[title]')].map(x => x.getAttribute('placeholder') + x.title).join(',') : null; };
  TCS.eggs.open(); await new Promise(r => setTimeout(r, 30));
  return { title: q('.shop-title'), settings: q('.panel-settings'), icons: [...document.querySelectorAll('#icon-col .icon-btn, .outfit-btn')].map(b => b.title).join('|'),
    hud: q('#hud'), eggs: q('#eggs-panel .eg-hatch') };
});
// buttons / labels whose text no longer fits
const overflow = page => page.evaluate(() => {
  const bad = [];
  document.querySelectorAll('#ui-layer button, #ui-layer .set-row, #ui-layer .sec-title, #ui-layer .shop-title, #ui-layer .qs-head, #ui-layer .dr-title, #ui-layer .menu-btn').forEach(e => {
    if (!e.getClientRects().length || getComputedStyle(e).visibility === 'hidden') return;
    if (e.scrollWidth > e.clientWidth + 2) bad.push((e.className || e.tagName) + ': ' + e.textContent.trim().slice(0, 40) + ' (' + e.scrollWidth + '>' + e.clientWidth + ')');
  });
  return bad;
});
async function scan(page, label, lang, open) {
  const all = new Set();
  for (const [name, fn] of open) {
    await page.evaluate(fn); await page.waitForTimeout(250);
    (await page.evaluate(() => TCS.i18n.untranslated())).forEach(s => all.add(name + ': ' + s));
  }
  const list = [...all];
  console.log('  untranslated [' + lang + ' ' + label + '] ' + (list.length ? '\n    ' + list.join('\n    ') : 'none'));
  return list;
}
const GAME_SCREENS = [
  ['hud+shop', () => { TCS.ui.open('shop'); }],
  ['achievements', () => TCS.ui.open('achievements')],
  ['rebirth', () => TCS.ui.open('rebirth')],
  ['outfit', () => TCS.ui.open('outfit')],
  ['settings', () => TCS.ui.open('settings')],
  ['eggs', () => { TCS.eggs.open(); }],
  ['quests', () => { TCS.eggs.close(); TCS.quests.open(); }],
  ['daily', () => { TCS.quests.close(); TCS.daily.open(); }],
  ['friends', () => { const c = document.getElementById('daily-card'); if (c) c.remove(); if (TCS.friends.open) TCS.friends.open(); }]
];

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const srv = await serve();
  const base = 'http://127.0.0.1:' + srv.address().port + '/';
  const browser = await chromium.launch({ args: ARGS });
  let failed = false;
  try {
    // ---------------- in game (guest) ----------------
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-US' });
    const page = await ctx.newPage();
    const errs = []; watch(page, errs);
    await page.goto(base + '?local&guest&nodaily');
    await page.waitForFunction(() => window.TCS && TCS.ready && TCS.state.loaded, null, { timeout: 30000 });
    await page.waitForTimeout(800);
    check('default language is English (no tcs_lang, en-US browser)', await page.evaluate(() => TCS.i18n.lang === 'en' && !localStorage.getItem('tcs_lang')));
    await page.evaluate(() => { TCS.state.data.acorns = 50; TCS.ui.open('settings'); });
    await page.waitForTimeout(200);
    const row = await page.evaluate(() => { const r = document.querySelector('.panel-settings .lang-row'), s = r && r.querySelector('select.lang-sel');
      return { row: !!r, label: r && r.firstChild.nodeValue, opts: s ? [...s.options].map(o => o.value + '=' + o.textContent) : [], value: s && s.value, vis: !!(r && r.getClientRects().length) }; });
    check('settings has a LANGUAGE row with 7 languages', row.row && row.vis && row.label === 'LANGUAGE' && row.opts.length === 7 && row.value === 'en', row);
    const en = await snap(page);
    await page.evaluate(() => TCS.eggs.close());
    const enScan = await page.evaluate(() => TCS.i18n.untranslated().length);

    for (const lang of LANGS) {
      await page.evaluate(() => { TCS.eggs.close(); TCS.quests.close(); TCS.ui.open('settings'); });
      await page.selectOption('.panel-settings select.lang-sel', lang);
      await page.waitForTimeout(250);
      const got = await page.evaluate(async () => {
        const tick = () => new Promise(r => setTimeout(r, 30));
        const t = s => { const e = document.querySelector(s); return e ? e.textContent.trim() : null; };
        const settings0 = t('.shop-title'); const music = document.querySelector('.panel-settings .set-row').firstChild.nodeValue.trim();
        await tick(); TCS.eggs.open(); await tick(); const hatch = t('#eggs-panel .eg-hatch'); TCS.eggs.close();
        TCS.quests.open(); await tick(); const daily = t('#quests-panel .qs-h'); TCS.quests.close();
        TCS.ui.open('shop'); await tick(); const shop = t('.shop-title'); TCS.ui.open('settings'); await tick();
        return { settings: settings0, lang: TCS.i18n.lang, stored: localStorage.getItem('tcs_lang'), htmlLang: document.documentElement.lang, music, hatch, daily, shop, logout: t('.b-logout'),
          font: getComputedStyle(document.body).fontFamily };
      });
      const want = k => EXPECT[k][lang];
      check(lang + ': switched live and stored per device', got.lang === lang && got.stored === lang && got.htmlLang === lang, got);
      check(lang + ': key UI texts translated (title, settings label, HATCH, quests, shop, button)',
        got.settings === want('settings') && got.music === want('music') && got.hatch.startsWith(want('hatch')) && got.daily === want('daily') && got.shop === want('shop') && got.logout === want('logout'), got);
      if (lang === 'ko' || lang === 'ja') check(lang + ': CJK font in the font stack', /Jua|M PLUS Rounded 1c/.test(got.font), got.font);
      const left = await scan(page, 'game', lang, GAME_SCREENS);
      check(lang + ': no untranslated English on the game screens', left.length === 0, left.length);
      await page.evaluate(() => { const c = document.getElementById('daily-card'); if (c) c.remove(); if (TCS.friends.close) TCS.friends.close(); TCS.ui.open('settings'); });
      for (const [name, fn] of [['settings', () => TCS.ui.open('settings')], ['shop', () => TCS.ui.open('shop')], ['eggs', () => TCS.eggs.open()], ['quests', () => { TCS.eggs.close(); TCS.quests.open(); }], ['daily', () => { TCS.quests.close(); TCS.daily.open(); }]]) {
        await page.evaluate(fn); await page.waitForTimeout(200);
        const ov = await overflow(page);
        check(lang + ': nothing overflows (' + name + ')', ov.length === 0, ov.length ? ov : undefined);
      }
      await page.evaluate(() => { const c = document.getElementById('daily-card'); if (c) c.remove(); TCS.ui.open('settings'); });
      if (['es', 'ko', 'ja'].includes(lang)) {
        await page.waitForTimeout(1200);   // web font
        await page.screenshot({ path: path.join(SHOTS, 'game-settings-' + lang + '.png') });
        await page.evaluate(() => { TCS.ui.open('shop'); TCS.eggs.open(); });
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(SHOTS, 'game-eggs-' + lang + '.png') });
        await page.evaluate(() => { TCS.eggs.close(); TCS.quests.open(); });
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(SHOTS, 'game-quests-' + lang + '.png') });
        await page.evaluate(() => { TCS.quests.close(); TCS.ui.open('settings'); });
      }
    }
    // back to English: identical texts
    await page.evaluate(() => { TCS.ui.open('settings'); });
    await page.selectOption('.panel-settings select.lang-sel', 'en');
    await page.waitForTimeout(250);
    await page.evaluate(() => TCS.eggs.close());
    const back = await snap(page);
    await page.evaluate(() => TCS.eggs.close());
    const diff = Object.keys(en).filter(k => k !== 'hud' && en[k] !== back[k]);
    check('switching back to English restores the original texts exactly', diff.length === 0 && back.title.startsWith('SETTINGS|'), diff.map(k => k + ': ' + String(back[k]).slice(0, 200)));
    check('English: same visible text count as before', (await page.evaluate(() => TCS.i18n.untranslated().length)) === enScan);
    check('English: observer off', await page.evaluate(() => TCS.i18n.lang === 'en' && document.documentElement.lang === 'en' && !document.documentElement.style.getPropertyValue('--font')));
    check('no console errors (game)', errs.length === 0, errs.slice(0, 5));

    // ---------------- title menu (stored choice applies on load; select there too) ----------------
    for (const lang of ['es', 'ko', 'ja', 'fr', 'de', 'pt']) {
      const c2 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      await c2.addInitScript(l => { try { if (!sessionStorage.getItem('i18n_seeded')) { localStorage.setItem('tcs_lang', l); sessionStorage.setItem('i18n_seeded', '1'); } } catch (e) {} }, lang);
      const p2 = await c2.newPage(); const e2 = []; watch(p2, e2);
      await p2.goto(base + '?local&nodaily');
      await p2.waitForFunction(() => window.TCS && TCS.ready, null, { timeout: 30000 });
      await p2.waitForSelector('.lb-card .lb-row', { timeout: 10000 }).catch(() => {});
      await p2.waitForTimeout(lang === 'ko' || lang === 'ja' ? 1500 : 500);
      const m = await p2.evaluate(() => ({ lang: TCS.i18n.lang, sel: (document.querySelector('#menu-root .menu-lang select') || {}).value, login: document.querySelector('[data-act=login]').textContent.trim() }));
      check(lang + ': title menu in the stored language with a picker', m.lang === lang && m.sel === lang && m.login !== 'Log In', m);
      const left = await scan(p2, 'title', lang, [['title', () => 0], ['create', () => document.querySelector('[data-act=create]').click()],
        ['errors', () => { document.querySelector('#m-user').value = 'ab'; document.querySelector('.menu-form button[type=submit]').click(); }]]);
      check(lang + ': no untranslated English on the title menu', left.length === 0, left.length);
      await p2.evaluate(() => document.querySelector('[data-act=back]') && document.querySelector('[data-act=back]').click());
      await p2.waitForTimeout(200);
      const ov = await overflow(p2);
      check(lang + ': nothing overflows (title menu)', ov.length === 0, ov.length ? ov : undefined);
      if (['es', 'ko', 'ja'].includes(lang)) await p2.screenshot({ path: path.join(SHOTS, 'title-' + lang + '.png') });
      if (lang === 'es') {
        // profiles screen via a real account, then switch to English from the title-menu picker
        await p2.click('[data-act=create]');
        await p2.fill('#m-user', 'i18n_' + Date.now().toString(36).slice(-5)); await p2.fill('#m-pass', 'pine1234'); await p2.fill('#m-pass2', 'pine1234');
        await p2.click('.menu-form button[type=submit]');
        await p2.waitForSelector('[data-act=new]');
        await p2.click('.slot[data-slot="0"][data-act=new]');
        await p2.waitForFunction(() => TCS.state.loaded && TCS.scene.mode === 'play', null, { timeout: 10000 });
        await p2.waitForTimeout(500);
        await p2.evaluate(() => { TCS.ui.open('settings'); document.querySelector('.b-switch').click(); });
        await p2.waitForSelector('.slot [data-act=play]');
        const pl = await scan(p2, 'profiles', lang, [['profiles', () => 0]]);
        check('es: no untranslated English on the profile select', pl.length === 0, pl.length);
        const nm = await p2.evaluate(() => document.querySelector('.menu-head h2').textContent);
        check('es: username left as is', /^i18n_/.test(nm), nm);
        await p2.selectOption('#menu-root .menu-lang select', 'en');
        await p2.waitForTimeout(200);
        const enMenu = await p2.evaluate(() => ({ play: document.querySelector('.slot [data-act=play]').textContent.trim(), out: document.querySelector('[data-act=logout]').textContent.trim(), stored: localStorage.getItem('tcs_lang') }));
        check('es -> English from the title menu picker restores text', enMenu.play === 'Play' && enMenu.out === 'Log Out' && enMenu.stored === 'en', enMenu);
      }
      check(lang + ': no console errors (title)', e2.length === 0, e2.slice(0, 5));
      await c2.close();
    }
    // reload keeps the choice
    {
      const c3 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const p3 = await c3.newPage();
      await p3.goto(base + '?local&guest&nodaily');
      await p3.waitForFunction(() => window.TCS && TCS.ready && TCS.state.loaded, null, { timeout: 30000 });
      await p3.evaluate(() => TCS.i18n.set('de'));
      await p3.reload();
      await p3.waitForFunction(() => window.TCS && TCS.ready && TCS.i18n, null, { timeout: 30000 });
      await p3.waitForTimeout(300);
      check('choice survives a reload (not in the save)', await p3.evaluate(() => TCS.i18n.lang === 'de' && !/tcs_lang|"lang"/.test(JSON.stringify(TCS.state.data || {}))));
      await c3.close();
    }
    {
      const c4 = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ko-KR' });
      const p4 = await c4.newPage();
      await p4.goto(base + '?local&nodaily');
      await p4.waitForFunction(() => window.TCS && TCS.ready, null, { timeout: 30000 });
      check('first run picks the browser language when supported (ko-KR)', await p4.evaluate(() => TCS.i18n.lang === 'ko' && !localStorage.getItem('tcs_lang')));
      await c4.close();
    }
  } catch (e) {
    console.error(e); failed = true;
  } finally {
    await browser.close(); srv.close();
  }
  const bad = results.filter(r => !r.ok);
  console.log('\n' + (results.length - bad.length) + '/' + results.length + ' passed' + (failed ? ' (crashed)' : ''));
  console.log('screenshots: ' + SHOTS);
  process.exit(bad.length || failed ? 1 : 0);
})();
