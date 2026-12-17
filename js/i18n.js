/* i18n.js — LANGUAGE setting. Translates the live DOM from English to the chosen language without touching the other modules:
   a MutationObserver rewrites text nodes and placeholder / title / aria-label attributes (remembering the English originals, so
   switching back restores them exactly). Player-made content (names, chat, announcements, polls) is skipped: anything inside
   [data-i18n-skip], plus a few known selectors below. The choice is per device (localStorage 'tcs_lang'), never in the save.
   Dictionary (DICT at the bottom): one line per string:  english | es | pt | fr | de | ko | ja
     - lookup is case-insensitive (most UI text is uppercased by CSS); an all-caps original gets an all-caps translation
     - numbers (1.2K, 25%, 3h, x2 ...) become {} in the key and are put back in order; h/m/s time units are localised
     - {s} captures any text, translated again if it is a known string (names stay as they are)
     - a key containing <tags> matches a whole element's inner HTML (sentences with <b> bits); its translation keeps the tags
   API: TCS.i18n = { lang, LANGS, set(code), t(str), untranslated(root?) } */
(function(){
  const TCS = window.TCS = window.TCS || {};
  const LANGS = [['en', 'English'], ['es', 'Español'], ['pt', 'Português'], ['fr', 'Français'], ['de', 'Deutsch'], ['ko', '한국어'], ['ja', '日本語']];
  const CODES = LANGS.map(l => l[0]);
  const COL = { es: 1, pt: 2, fr: 3, de: 4, ko: 5, ja: 6 };
  const SKIP_SEL = '[data-i18n-skip],script,style,svg,#chat-panel .ch-txt,.ch-name,.lb-name,.fr-name,.dv-name,.vs-a,.vs-b,.dv-win-n,.ao-name,.pl-q,.pr-q,button.pl-opt,.pl-opt span,.an-txt,.menu-head h2,.mm-vs b,.dc-txt b';
  const ATTRS = ['placeholder', 'title', 'aria-label'];
  const UNITS = { ko: { h: '시간', m: '분', s: '초', d: '일' }, ja: { h: '時間', m: '分', s: '秒', d: '日' } };
  const NUM = /[+\-−]?\d+(?:[.,]\d+)*(?:e[+-]?\d+)?(?:UDc|DDc|TDc|QaDc|QiDc|SxDc|SpDc|OcDc|NoDc|Qa|Qi|Sx|Sp|Oc|No|Dc|Vg|K|M|B|T|h|m|s|d|H|%)?(?![A-Za-z\d])/g;

  let lang = 'en', exact = null, pats = [], htmlKeys = null, cache = new Map(), obs = null;
  const texts = new Set();               // text nodes we changed (to restore)
  const tRec = new WeakMap();            // text node -> { o: original, a: applied }
  const aRec = new WeakMap();            // element -> { attr: { o, a } }
  const hRec = new WeakMap();            // element -> { o: original innerHTML, a: applied innerHTML }
  const attrEls = new Set(), htmlEls = new Set();

  const norm = s => s.replace(/\s+/g, ' ').trim().toLowerCase();
  function pick(){
    let v = null; try { v = localStorage.getItem('tcs_lang'); } catch(e){}
    if (CODES.includes(v)) return v;
    try { const n = (navigator.language || 'en').slice(0, 2).toLowerCase(); if (CODES.includes(n)) return n; } catch(e){}
    return 'en';
  }

  function build(){
    exact = new Map(); pats = []; htmlKeys = new Map(); cache = new Map();
    const c = COL[lang]; if (!c) return;
    DICT.split('\n').forEach(line => {
      if (!line.trim() || line.startsWith('//')) return;
      const p = line.split('|').map(x => x.trim()); if (p.length < 7) return;
      const k = fixKey(norm(p[0])), v = fixKey(p[c]); if (!v) return;
      if (k.includes('<')) htmlKeys.set(normHtml(fixKey(p[0])), v);
      else if (k.includes('{s}')){
        const re = new RegExp('^' + k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\}/g, '(\u0001)').replace(/\{s\}/g, '(.+?)').replace(/\u0001/g, '\\u0002\\d+\\u0003') + '$');
        pats.push({ re, kinds: (k.match(/\{s?\}/g) || []), v });
      } else if (!(exact.has(k) && p[0] === p[0].toUpperCase())) exact.set(k, v);   // 'Logs' and 'LOGS': keep the mixed-case one
    });
  }
  // the sign and % belong to the number token, so '+{}' / '{}%' in the dictionary mean the same as '{}'
  const fixKey = s => s.replace(/[+\-−]\{\}/g, '{}').replace(/\{\}%/g, '{}');
  const normHtml = h => norm(h.replace(/\s*(<[^>]+>)\s*/g, ' $1 ')).replace(NUM_LOWER, '{}');
  const NUM_LOWER = /[+\-−]?\d+(?:[.,]\d+)*(?:e[+-]?\d+)?(?:udc|ddc|tdc|qadc|qidc|sxdc|spdc|ocdc|nodc|qa|qi|sx|sp|oc|no|dc|vg|k|m|b|t|h|s|d|%)?(?![a-z\d])/g;

  function unit(tok){
    const u = UNITS[lang]; if (!u) return tok;
    const m = /^([+\-−]?\d+)([hmsdH])$/.exec(tok); return m ? m[1] + u[m[2].toLowerCase()] : tok;
  }
  function fill(v, nums, strs){
    let ni = 0, si = 0;
    return v.replace(/\{s\}|\{\}/g, x => x === '{s}' ? (strs[si++] ?? '') : unit(nums[ni++] ?? ''));
  }
  function caseLike(orig, out){
    return /[a-z]/.test(orig) || !/[A-Z]/.test(orig) ? out : out.toLocaleUpperCase(lang);
  }

  // translate one string (no surrounding whitespace handling); returns null when unknown
  function tr(s, depth){
    const k = norm(s); if (!k || !/[a-z]/.test(k)) return null;
    let v = exact.get(k);
    if (v != null) return caseLike(s, v);
    const nums = []; const tk = norm(s.replace(NUM, m => { nums.push(m); return '{}'; }));
    if (nums.length && (v = exact.get(tk)) != null) return caseLike(s, fill(v, nums, []));
    // achievement info: 'Chop 100 times (5/100)' / '... ✔'
    const tail = /^(.*?\S)(\s*(?:\([\d.,\/A-Za-z ]+\)|✔))$/.exec(s);
    if (tail && !depth){ const h = tr(tail[1], 1); if (h != null) return h + tail[2]; }
    if ((depth || 0) > 2 || !pats.length) return null;
    // patterns with {s}: numbers are marked \u0002i\u0003 so the regex can tell them apart
    const marked = norm(s.replace(NUM, m => '\u0002' + nums.indexOf(m) + '\u0003'));
    for (const p of pats){
      const m = p.re.exec(marked); if (!m) continue;
      const ns = [], ss = [];
      p.kinds.forEach((kind, i) => {
        const g = m[i + 1];
        if (kind === '{}') ns.push(nums[+g.replace(/\D/g, '')]);
        else {
          const raw = restore(g, nums, s);
          const sub = tr(raw, (depth || 0) + 1);
          ss.push(sub != null ? sub : raw);
        }
      });
      return caseLike(s, fill(p.v, ns, ss));
    }
    return null;
  }
  // map a lowercased captured chunk back to the original-case text
  function restore(chunk, nums, orig){
    const plain = chunk.replace(/\u0002(\d+)\u0003/g, (x, i) => nums[+i]);
    const idx = orig.replace(/\s+/g, ' ').toLowerCase().indexOf(plain);
    return idx >= 0 ? orig.replace(/\s+/g, ' ').substr(idx, plain.length) : plain;
  }
  function t(s){
    if (lang === 'en' || s == null) return s;
    s = String(s);
    if (cache.has(s)) return cache.get(s);
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
    const r = tr(m[2]); const out = r == null ? s : m[1] + r + m[3];
    if (cache.size > 4000) cache.clear();
    cache.set(s, out); return out;
  }

  /* ---------- DOM ---------- */
  const skipped = el => !!(el && el.closest && el.closest(SKIP_SEL));
  function doText(n){
    const v = n.nodeValue, rec = tRec.get(n);
    if (rec && v === rec.a) return;
    const p = n.parentElement; if (!p || skipped(p)) return;
    const out = t(v);
    tRec.set(n, { o: v, a: out });
    if (out !== v){ texts.add(n); n.nodeValue = out; }
  }
  function doAttrs(el){
    for (const a of ATTRS){
      if (!el.hasAttribute(a)) continue;
      const v = el.getAttribute(a), r = aRec.get(el) || {};
      if (r[a] && r[a].a === v) continue;
      if (skipped(el)) return;
      const out = t(v); r[a] = { o: v, a: out }; aRec.set(el, r);
      if (out !== v){ attrEls.add(el); el.setAttribute(a, out); }
    }
  }
  function doHtml(el){
    if (!htmlKeys.size || !el.firstElementChild || el.childNodes.length > 24) return false;
    const h = el.innerHTML, rec = hRec.get(el);
    if (rec && h === rec.a) return true;
    if (h.length > 600 || skipped(el)) return false;
    const key = normHtml(h);
    const v = htmlKeys.get(key); if (v == null) return false;
    const textNums = []; (' ' + h).replace(/(^|>)([^<]*)/g, (x, a, txt) => { (txt.match(NUM) || []).forEach(m => textNums.push(m)); return x; });
    const out = fill(v, textNums, []);
    hRec.set(el, { o: h, a: out }); htmlEls.add(el); el.innerHTML = out;
    return true;
  }
  function walk(root){
    if (root.nodeType === 3){ doText(root); return; }
    if (root.nodeType !== 1 || skipped(root)) return;
    doAttrs(root);
    if (doHtml(root)) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: n => n.nodeType === 1 && n.matches(SKIP_SEL) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    let n = w.nextNode();
    while (n){
      if (n.nodeType === 3) doText(n);
      else { doAttrs(n); if (doHtml(n)){ n = w.nextSibling() || nextUp(w); continue; } }
      n = w.nextNode();
    }
  }
  function nextUp(w){ while (w.parentNode()){ const s = w.nextSibling(); if (s) return s; } return null; }

  function onMut(list){
    for (const m of list){
      if (m.type === 'characterData') doText(m.target);
      else if (m.type === 'attributes') doAttrs(m.target);
      else {
        const h = m.target.nodeType === 1 && m.target.firstElementChild && hRec.get(m.target);
        if (h && m.target.innerHTML === h.a) continue;
        if (m.target.nodeType === 1 && !skipped(m.target) && doHtml(m.target)) continue;
        m.addedNodes.forEach(walk);
      }
    }
  }
  function start(){
    if (obs || !document.body) return;
    walk(document.body);
    obs = new MutationObserver(onMut);
    obs.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  function revert(){
    if (obs){ obs.disconnect(); obs = null; }
    htmlEls.forEach(el => { const r = hRec.get(el); if (r && el.innerHTML === r.a) el.innerHTML = r.o; hRec.delete(el); });
    texts.forEach(n => { const r = tRec.get(n); if (r && n.nodeValue === r.a) n.nodeValue = r.o; tRec.delete(n); });
    attrEls.forEach(el => { const r = aRec.get(el); if (r) for (const a in r) if (el.getAttribute(a) === r[a].a) el.setAttribute(a, r[a].o); aRec.delete(el); });
    texts.clear(); attrEls.clear(); htmlEls.clear();
  }

  // CJK glyphs: Patrick Hand SC has none, so add a rounded Korean / Japanese web font behind it (loaded only when picked)
  const FONTS = { ko: ['Jua', 'family=Jua'], ja: ['M PLUS Rounded 1c', 'family=M+PLUS+Rounded+1c:wght@500;800'] };
  function fonts(){
    const f = FONTS[lang], root = document.documentElement;
    root.lang = lang;
    if (!f){ root.style.removeProperty('--font'); return; }
    const id = 'i18n-font-' + lang;
    if (!document.getElementById(id)){
      const l = document.createElement('link'); l.id = id; l.rel = 'stylesheet';
      l.href = 'https://fonts.googleapis.com/css2?' + f[1] + '&display=swap'; document.head.appendChild(l);
    }
    root.style.setProperty('--font', "'Patrick Hand SC','" + f[0] + "','Malgun Gothic','Meiryo','Hiragino Sans','Comic Sans MS',sans-serif");
  }

  function set(code, persist){
    if (!CODES.includes(code)) code = 'en';
    if (persist !== false) try { localStorage.setItem('tcs_lang', code); } catch(e){}
    if (code === lang && (obs || code === 'en')) return;
    revert();
    lang = code; build(); fonts();
    if (lang !== 'en'){ if (document.body) start(); else document.addEventListener('DOMContentLoaded', start, { once: true }); }
    document.querySelectorAll('select.lang-sel').forEach(s => { s.value = lang; });
    if (TCS.bus && TCS.bus.emit) try { TCS.bus.emit('lang', lang); } catch(e){}
  }

  // <select> for Settings / the title menu (native names, never translated)
  function select(){
    const s = document.createElement('select'); s.className = 'lang-sel'; s.setAttribute('data-i18n-skip', '');
    s.innerHTML = LANGS.map(([c, n]) => '<option value="' + c + '">' + n + '</option>').join('');
    s.value = lang;
    s.addEventListener('change', () => set(s.value));
    ['keydown', 'pointerdown'].forEach(e => s.addEventListener(e, ev => ev.stopPropagation()));
    return s;
  }

  const inHtml = el => { for (let e = el; e && e !== document.body; e = e.parentElement){ const r = hRec.get(e); if (r && e.innerHTML === r.a) return true; } return false; };
  // visible English text still shown (test / harvesting aid)
  function untranslated(root){
    const out = new Set();
    const w = document.createTreeWalker(root || document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())){
      const p = n.parentElement, v = n.nodeValue.trim();
      if (!p || !/[A-Za-z]{2,}/.test(v.replace(NUM, '')) || skipped(p)) continue;
      if (lang !== 'en' && inHtml(p)) continue;
      if (!p.getClientRects().length || getComputedStyle(p).visibility === 'hidden') continue;
      if (lang !== 'en'){ const r = tRec.get(n); if (r && r.a === n.nodeValue ? (r.a !== r.o || tr(r.o.trim()) != null) : tr(v) != null) continue; }
      out.add(v);
    }
    (root || document.body).querySelectorAll('[placeholder],[title]').forEach(el => {
      if (skipped(el) || !el.getClientRects().length) return;
      const r = aRec.get(el) || {};
      ['placeholder', 'title'].forEach(a => {
        const v = el.getAttribute(a); if (!v || !/[A-Za-z]{2,}/.test(v)) return;
        if (lang !== 'en' && (r[a] && r[a].a === v ? (r[a].a !== r[a].o || tr(r[a].o.trim()) != null) : tr(v.trim()) != null)) return;
        out.add('@' + a + ': ' + v);
      });
    });
    return [...out];
  }

  TCS.i18n = { LANGS, set, t, select, untranslated, get lang(){ return lang; }, _tr: s => { const r = tr(s); return r; } };
  /* ---------- dictionary ---------- */
  const DICT = `
// ---- title menu
players|jugadores|jogadores|joueurs|Spieler|명|人
online|en línea|online|en ligne|online|접속 중|オンライン
Season {}|Temporada {}|Temporada {}|Saison {}|Saison {}|시즌 {}|シーズン{}
DAYS|DÍAS|DIAS|JOURS|TAGE|일|日
HRS|HRS|HRS|H|STD|시간|時間
MIN|MIN|MIN|MIN|MIN|분|分
SEC|SEG|SEG|SEC|SEK|초|秒
IS HERE!|¡YA LLEGÓ!|CHEGOU!|EST LÀ !|IST DA!|시작!|開幕！
A <b>new dimension</b> is open! Everyone starts at <b>{}%</b>.|¡Hay una <b>nueva dimensión</b>! Todos empiezan en <b>{}%</b>.|Uma <b>nova dimensão</b> abriu! Todos começam em <b>{}%</b>.|Une <b>nouvelle dimension</b> est ouverte ! Tout le monde part de <b>{}%</b>.|Eine <b>neue Dimension</b> ist offen! Alle starten bei <b>{}%</b>.|<b>새로운 차원</b>이 열렸어요! 모두 <b>{}%</b>에서 시작해요.|<b>新しい次元</b>がオープン！みんな<b>{}%</b>からスタート。
A <b>new dimension</b> opens and everyone starts at <b>{}%</b>. Everyone on the leaderboards now, in every category, gets a <b>special cosmetic</b> no one else will ever have.|Se abre una <b>nueva dimensión</b> y todos empiezan en <b>{}%</b>. Quien esté ahora en las clasificaciones, en cualquier categoría, recibe un <b>accesorio especial</b> que nadie más tendrá.|Uma <b>nova dimensão</b> abre e todos começam em <b>{}%</b>. Quem estiver nos rankings agora, em qualquer categoria, ganha um <b>visual especial</b> que ninguém mais terá.|Une <b>nouvelle dimension</b> s'ouvre et tout le monde part de <b>{}%</b>. Tous ceux qui sont au classement maintenant, dans chaque catégorie, gagnent une <b>tenue spéciale</b> que personne d'autre n'aura.|Eine <b>neue Dimension</b> öffnet sich und alle starten bei <b>{}%</b>. Wer jetzt in einer Bestenliste steht, egal welche, bekommt ein <b>Spezial-Outfit</b>, das sonst niemand je haben wird.|<b>새로운 차원</b>이 열리고 모두 <b>{}%</b>에서 시작해요. 지금 순위표에 있는 모든 플레이어는 다른 누구도 가질 수 없는 <b>특별한 꾸미기</b>를 받아요.|<b>新しい次元</b>が開き、みんな<b>{}%</b>からスタート。今ランキングにのっている人は全員、ほかのだれも持てない<b>特別なアイテム</b>がもらえるよ。
Log In|Entrar|Entrar|Connexion|Einloggen|로그인|ログイン
Create Account|Crear cuenta|Criar conta|Créer un compte|Konto erstellen|계정 만들기|アカウント作成
Create|Crear|Criar|Créer|Erstellen|만들기|作成
Username|Usuario|Usuário|Pseudo|Name|아이디|ユーザー名
Password|Contraseña|Senha|Mot de passe|Passwort|비밀번호|パスワード
Repeat password|Repite la contraseña|Repita a senha|Répète le mot de passe|Passwort wiederholen|비밀번호 확인|パスワード確認
Back|Volver|Voltar|Retour|Zurück|뒤로|もどる
Close|Cerrar|Fechar|Fermer|Schließen|닫기|閉じる
Wrong username or password|Usuario o contraseña incorrectos|Usuário ou senha incorretos|Pseudo ou mot de passe incorrect|Falscher Name oder falsches Passwort|아이디나 비밀번호가 틀렸어요|ユーザー名かパスワードがちがいます
At least {} characters|Mínimo {} caracteres|Mínimo {} caracteres|Au moins {} caractères|Mindestens {} Zeichen|최소 {}글자|{}文字以上
At most {} characters|Máximo {} caracteres|Máximo {} caracteres|{} caractères maximum|Höchstens {} Zeichen|최대 {}글자|{}文字まで
Letters, numbers and _ only|Solo letras, números y _|Só letras, números e _|Lettres, chiffres et _ seulement|Nur Buchstaben, Zahlen und _|영문, 숫자, _만 가능|英数字と _ のみ
Username taken|Ese usuario ya existe|Usuário já existe|Pseudo déjà pris|Name schon vergeben|이미 있는 아이디예요|そのユーザー名は使われています
Passwords don't match|Las contraseñas no coinciden|As senhas não batem|Les mots de passe diffèrent|Passwörter sind verschieden|비밀번호가 달라요|パスワードが一致しません
Could not save (storage blocked)|No se pudo guardar (almacenamiento bloqueado)|Não deu para salvar (armazenamento bloqueado)|Sauvegarde impossible (stockage bloqué)|Speichern nicht möglich (Speicher blockiert)|저장할 수 없어요 (저장소 차단)|保存できません（ストレージがブロック）
Offline - try again later|Sin conexión: inténtalo luego|Sem conexão - tente depois|Hors ligne - réessaie plus tard|Offline - versuch es später|오프라인 - 나중에 다시 해 주세요|オフライン - あとでもう一度
Could not create account|No se pudo crear la cuenta|Não deu para criar a conta|Impossible de créer le compte|Konto konnte nicht erstellt werden|계정을 만들 수 없어요|アカウントを作れませんでした
Log Out|Salir|Sair|Déconnexion|Ausloggen|로그아웃|ログアウト
New Game|Nueva partida|Novo jogo|Nouvelle partie|Neues Spiel|새 게임|ニューゲーム
Wood|Madera|Madeira|Bois|Holz|나무|木材
Rebirths|Renaceres|Renascer|Renaissances|Neustarts|환생|転生
Tree|Árbol|Árvore|Arbre|Baum|나무 종류|木
Time|Tiempo|Tempo|Temps|Zeit|시간|時間
Play|Jugar|Jogar|Jouer|Spielen|플레이|プレイ
Delete|Borrar|Apagar|Supprimer|Löschen|삭제|削除
Your progress is safe and waiting for you when the ban ends.|Tu progreso está a salvo y te espera cuando termine el baneo.|Seu progresso está salvo e te espera quando o ban acabar.|Ta progression est en sécurité et t'attend à la fin du bannissement.|Dein Fortschritt ist sicher und wartet auf dich, wenn die Sperre endet.|진행 상황은 안전하게 보관되고 정지가 끝나면 그대로 있어요.|進行は安全に保存されていて、BANが終わったらそのまま遊べるよ。
Autoclicker detected|Autoclicker detectado|Autoclicker detectado|Autoclicker détecté|Autoclicker erkannt|오토클릭 감지됨|オートクリッカーを検出
Warning {} of 3|Advertencia {} de 3|Aviso {} de 3|Avertissement {} sur 3|Warnung {} von 3|경고 {}/3|警告 {}/3
Autoclickers are not allowed. Please chop with your own clicks.|Los autoclickers no están permitidos. Tala con tus propios clics.|Autoclickers não são permitidos. Corte com seus próprios cliques.|Les autoclickers sont interdits. Coupe avec tes propres clics.|Autoclicker sind verboten. Bitte hacke mit deinen eigenen Klicks.|오토클릭은 금지예요. 직접 클릭해서 나무를 베세요.|オートクリッカーは禁止だよ。自分のクリックで切ってね。
After 3 warnings you get banned for 24 hours, and after that, banned forever.|Tras 3 advertencias te banean 24 horas, y después, para siempre.|Depois de 3 avisos você é banido por 24 horas e, depois disso, para sempre.|Après 3 avertissements, tu es banni 24 heures, puis pour toujours.|Nach 3 Warnungen wirst du 24 Stunden gesperrt, danach für immer.|경고 3번 후에는 24시간 정지되고, 그 다음엔 영구 정지돼요.|警告3回で24時間BAN、その次は永久BANになるよ。
I understand|Entendido|Entendi|J'ai compris|Verstanden|알겠어요|わかった
Banned for 24 hours|Baneado por 24 horas|Banido por 24 horas|Banni pour 24 heures|24 Stunden gesperrt|24시간 정지|24時間BAN
Banned forever|Baneado para siempre|Banido para sempre|Banni pour toujours|Für immer gesperrt|영구 정지|永久BAN
Temporarily banned|Baneado temporalmente|Banido temporariamente|Banni temporairement|Vorübergehend gesperrt|일시 정지됨|一時的にBAN中
Why:|Motivo:|Motivo:|Raison :|Grund:|이유:|理由：
Using an autoclicker. Autoclickers are not allowed in Tree Chopping Simulator.|Usar un autoclicker. Los autoclickers no están permitidos en Tree Chopping Simulator.|Usar um autoclicker. Autoclickers não são permitidos no Tree Chopping Simulator.|Utilisation d'un autoclicker. Les autoclickers sont interdits dans Tree Chopping Simulator.|Benutzung eines Autoclickers. Autoclicker sind in Tree Chopping Simulator verboten.|오토클릭 사용. Tree Chopping Simulator에서는 오토클릭이 금지예요.|オートクリッカーの使用。Tree Chopping Simulatorではオートクリッカーは禁止です。
You used an autoclicker after 3 warnings.|Usaste un autoclicker después de 3 advertencias.|Você usou um autoclicker depois de 3 avisos.|Tu as utilisé un autoclicker après 3 avertissements.|Du hast nach 3 Warnungen einen Autoclicker benutzt.|경고 3번 후에도 오토클릭을 사용했어요.|警告3回のあともオートクリッカーを使ったよ。
You kept using an autoclicker after a 24 hour ban.|Seguiste usando un autoclicker después de un baneo de 24 horas.|Você continuou usando um autoclicker depois de um ban de 24 horas.|Tu as continué à utiliser un autoclicker après un bannissement de 24 heures.|Du hast nach einer 24-Stunden-Sperre weiter einen Autoclicker benutzt.|24시간 정지 후에도 오토클릭을 계속 사용했어요.|24時間BANのあともオートクリッカーを使い続けたよ。
You can play again in|Podrás jugar de nuevo en|Você pode jogar de novo em|Tu pourras rejouer dans|Du kannst wieder spielen in|다시 플레이할 수 있을 때까지|また遊べるまで
This account can no longer play.|Esta cuenta ya no puede jugar.|Esta conta não pode mais jogar.|Ce compte ne peut plus jouer.|Dieses Konto kann nicht mehr spielen.|이 계정은 더 이상 플레이할 수 없어요.|このアカウントはもう遊べないよ。
Using an autoclicker again after this ban means a permanent ban.|Si vuelves a usar un autoclicker después de este baneo, el baneo será permanente.|Usar um autoclicker de novo depois deste ban significa ban permanente.|Utiliser encore un autoclicker après ce bannissement, c'est un bannissement définitif.|Wer nach dieser Sperre wieder einen Autoclicker benutzt, wird für immer gesperrt.|이 정지 후에 다시 오토클릭을 쓰면 영구 정지예요.|このBANのあとにまたオートクリッカーを使うと永久BANだよ。
Delete profile?|¿Borrar perfil?|Apagar perfil?|Supprimer le profil ?|Profil löschen?|프로필을 삭제할까요?|プロフィールを削除する？
All of this progress will be gone forever.|Todo este progreso se perderá para siempre.|Todo esse progresso vai sumir para sempre.|Toute cette progression sera perdue pour toujours.|Dieser ganze Fortschritt ist für immer weg.|이 진행 상황이 영원히 사라져요.|この進行はすべて永久に消えるよ。
Your upgrades, pets, outfits and achievements on this profile are lost.|Se pierden las mejoras, mascotas, atuendos y logros de este perfil.|Os upgrades, pets, roupas e conquistas deste perfil serão perdidos.|Les améliorations, familiers, tenues et succès de ce profil seront perdus.|Upgrades, Haustiere, Outfits und Erfolge dieses Profils gehen verloren.|이 프로필의 업그레이드, 펫, 의상, 업적이 모두 사라져요.|このプロフィールのアップグレード、ペット、衣装、実績が消えるよ。
Your upgrades, pets, outfits and achievements on this profile are lost, and so is its Shadow Realm save.|Se pierden las mejoras, mascotas, atuendos y logros de este perfil, y también su partida del Reino Sombrío.|Os upgrades, pets, roupas e conquistas deste perfil serão perdidos, e o save do Reino Sombrio também.|Les améliorations, familiers, tenues et succès de ce profil seront perdus, ainsi que sa sauvegarde du Royaume des Ombres.|Upgrades, Haustiere, Outfits und Erfolge dieses Profils gehen verloren, ebenso sein Schattenreich-Spielstand.|이 프로필의 업그레이드, 펫, 의상, 업적과 그림자 왕국 저장 데이터까지 모두 사라져요.|このプロフィールのアップグレード、ペット、衣装、実績と、影の世界のセーブも消えるよ。
This can't be undone, not even by an admin.|No se puede deshacer, ni siquiera un admin puede.|Não dá para desfazer, nem um admin consegue.|Impossible d'annuler, même pour un admin.|Das kann niemand rückgängig machen, auch kein Admin.|되돌릴 수 없어요. 관리자도 못 해요.|元に戻せないよ。管理者でも無理。
Type DELETE to confirm:|Escribe DELETE para confirmar:|Digite DELETE para confirmar:|Tape DELETE pour confirmer :|Tippe DELETE zum Bestätigen:|확인하려면 DELETE를 입력하세요:|確認するには DELETE と入力してね：
Keep it|Conservarlo|Manter|Le garder|Behalten|유지하기|残す
Wait {}|Espera {}|Espere {}|Attends {}|Warte {}|{}초 대기|あと{}秒
Delete forever|Borrar para siempre|Apagar para sempre|Supprimer pour toujours|Für immer löschen|영원히 삭제|完全に削除
Delete forever?|¿Borrar para siempre?|Apagar para sempre?|Supprimer pour toujours ?|Für immer löschen?|영원히 삭제할까요?|完全に削除する？
Yes|Sí|Sim|Oui|Ja|네|はい
No|No|Não|Non|Nein|아니요|いいえ
Profile name|Nombre del perfil|Nome do perfil|Nom du profil|Profilname|프로필 이름|プロフィール名
Cloud save|Guardado en la nube|Salvo na nuvem|Sauvegarde en ligne|Cloud-Speicher|클라우드 저장|クラウド保存
Offline|Sin conexión|Offline|Hors ligne|Offline|오프라인|オフライン
// ---- leaderboard
Leaderboards|Clasificaciones|Rankings|Classements|Bestenlisten|순위표|ランキング
Boss Wins|Jefes vencidos|Chefes vencidos|Boss vaincus|Boss-Siege|보스 승리|ボス討伐数
boss win|jefe vencido|chefe vencido|boss vaincu|Boss-Sieg|보스 승리|ボス討伐
boss wins|jefes vencidos|chefes vencidos|boss vaincus|Boss-Siege|보스 승리|ボス討伐
No boss wins yet - beat the raid boss with friends!|Aún no hay jefes vencidos: ¡derrota al jefe con amigos!|Nenhum chefe vencido ainda: derrote o chefe com amigos!|Aucun boss vaincu pour l'instant : bats-le avec des amis !|Noch keine Boss-Siege - besiege den Boss mit Freunden!|아직 보스 승리가 없어요 - 친구와 함께 보스를 물리치세요!|まだボス討伐がありません。フレンドと倒そう！
Duel Wins|Duelos ganados|Duelos vencidos|Duels gagnés|Duellsiege|결투 승리|決闘の勝ち
New global regions are now being accounted for|Ahora se incluyen nuevas regiones globales|Novas regiões globais agora estão sendo contabilizadas|Les nouvelles régions du monde sont désormais prises en compte|Neue globale Regionen werden jetzt berücksichtigt|새로운 글로벌 지역이 이제 반영됩니다|新しい世界の地域が反映されるようになりました
Logs|Troncos|Toras|Bûches|Stämme|통나무|丸太
Acorns|Bellotas|Bolotas|Glands|Eicheln|도토리|どんぐり
Top {} · {s}|Top {} · {s}|Top {} · {s}|Top {} · {s}|Top {} · {s}|TOP {} · {s}|TOP{} · {s}
Bronze|Bronce|Bronze|Bronze|Bronze|브론즈|ブロンズ
Silver|Plata|Prata|Argent|Silber|실버|シルバー
Gold|Oro|Ouro|Or|Gold|골드|ゴールド
Platinum|Platino|Platina|Platine|Platin|플래티넘|プラチナ
Diamond|Diamante|Diamante|Diamant|Diamant|다이아몬드|ダイヤモンド
Master|Maestro|Mestre|Maître|Meister|마스터|マスター
Grandmaster|Gran maestro|Grão-mestre|Grand maître|Großmeister|그랜드마스터|グランドマスター
Champion|Campeón|Campeão|Champion|Champion|챔피언|チャンピオン
Elo|Elo|Elo|Elo|Elo|엘로|レート
Ranked · {s}|Clasificatoria · {s}|Ranqueada · {s}|Classé · {s}|Gewertet · {s}|랭크 · {s}|ランク戦 · {s}
Ranked just opened - play ranked duels to get on the board!|La clasificatoria acaba de abrir: ¡juega duelos clasificatorios para entrar en la tabla!|O ranqueado acabou de abrir: jogue duelos ranqueados para entrar no ranking!|Le mode classé vient d'ouvrir : joue des duels classés pour entrer au classement !|Gewertet ist gerade gestartet - spiel gewertete Duelle, um auf die Liste zu kommen!|랭크가 막 열렸어요 - 랭크 결투를 해서 순위표에 올라가세요!|ランク戦が始まりました - ランク決闘で順位表に載ろう！
Shadow Realm · {s}|Reino Sombrío · {s}|Reino Sombrio · {s}|Royaume des Ombres · {s}|Schattenreich · {s}|그림자 왕국 · {s}|影の世界 · {s}
Dimension {} final · {s}|Final dimensión {} · {s}|Final dimensão {} · {s}|Final dimension {} · {s}|Endstand Dimension {} · {s}|차원 {} 최종 · {s}|次元{} 最終 · {s}
You · {} {s} · not in top {} yet|Tú · {} {s} · aún fuera del top {}|Você · {} {s} · ainda fora do top {}|Toi · {} {s} · pas encore dans le top {}|Du · {} {s} · noch nicht in den Top {}|나 · {} {s} · 아직 TOP {} 밖|あなた · {} {s} · まだTOP{}圏外
log|tronco|tora|bûche|Stamm|통나무|丸太
logs|troncos|toras|bûches|Stämme|통나무|丸太
duel win|duelo ganado|duelo vencido|duel gagné|Duellsieg|결투 승리|勝利
duel wins|duelos ganados|duelos vencidos|duels gagnés|Duellsiege|결투 승리|勝利
rebirth|renacer|renascer|renaissance|Neustart|환생|転生
rebirths|renaceres|renasceres|renaissances|Neustarts|환생|転生
acorn|bellota|bolota|gland|Eichel|도토리|どんぐり
acorns|bellotas|bolotas|glands|Eicheln|도토리|どんぐり
No one here yet|Aún no hay nadie|Ninguém aqui ainda|Personne pour l'instant|Noch niemand hier|아직 아무도 없어요|まだだれもいません
The Shadow Realm just opened - be the first on the board!|¡El Reino Sombrío acaba de abrir: sé el primero!|O Reino Sombrio acabou de abrir - seja o primeiro!|Le Royaume des Ombres vient d'ouvrir - sois le premier !|Das Schattenreich ist neu - sei als Erster dabei!|그림자 왕국이 막 열렸어요 - 첫 번째가 되어 보세요!|影の世界がオープン！一番乗りをめざそう！
SHADOW|SOMBRA|SOMBRA|OMBRE|SCHATTEN|그림자|影
DIM {}|DIM {}|DIM {}|DIM {}|DIM {}|차원 {}|次元{}
Switch dimension|Cambiar dimensión|Trocar dimensão|Changer de dimension|Dimension wechseln|차원 바꾸기|次元を切りかえ
Dimension {} final standings|Clasificación final dimensión {}|Ranking final dimensão {}|Classement final dimension {}|Endstand Dimension {}|차원 {} 최종 순위|次元{} 最終順位
Shadow Realm|Reino Sombrío|Reino Sombrio|Royaume des Ombres|Schattenreich|그림자 왕국|影の世界
Top {} in Dimension {}!|¡Top {} en la dimensión {}!|Top {} na dimensão {}!|Top {} dans la dimension {} !|Top {} in Dimension {}!|차원 {} TOP {}!|次元{}でTOP{}！
Dimension {} leaderboard!|¡Clasificación de la dimensión {}!|Ranking da dimensão {}!|Classement dimension {} !|Bestenliste Dimension {}!|차원 {} 순위표!|次元{}ランキング入り！
You earned the Founder's Crown - no one else will ever have it.|Ganaste la Corona del Fundador: nadie más la tendrá.|Você ganhou a Coroa do Fundador - ninguém mais vai ter.|Tu as gagné la Couronne du Fondateur - personne d'autre ne l'aura.|Du hast die Gründerkrone - niemand sonst wird sie je haben.|창립자의 왕관을 얻었어요 - 다른 누구도 가질 수 없어요.|創設者の王冠をゲット！ほかのだれも持てないよ。
You earned the Shadow Champion Wings + the Founder's Crown - no one else will ever have them.|Ganaste las Alas del Campeón Sombrío y la Corona del Fundador: nadie más las tendrá.|Você ganhou as Asas do Campeão Sombrio + a Coroa do Fundador - ninguém mais vai ter.|Tu as gagné les Ailes du Champion des Ombres + la Couronne du Fondateur - personne d'autre ne les aura.|Du hast die Schattenchampion-Flügel + die Gründerkrone - niemand sonst wird sie je haben.|그림자 챔피언 날개와 창립자의 왕관을 얻었어요 - 다른 누구도 가질 수 없어요.|影のチャンピオンの翼と創設者の王冠をゲット！ほかのだれも持てないよ。
// ---- HUD / shop / panels
{}/click|{}/clic|{}/clique|{}/clic|{}/Klick|{}/클릭|{}/クリック
{}/second|{}/seg|{}/seg|{}/sec|{}/Sek|{}/초|{}/秒
SHOP|TIENDA|LOJA|BOUTIQUE|SHOP|상점|ショップ
ACHIEVEMENTS|LOGROS|CONQUISTAS|SUCCÈS|ERFOLGE|업적|実績
NEXT STAGE|SIGUIENTE ETAPA|PRÓXIMA FASE|ÉTAPE SUIVANTE|NÄCHSTE STUFE|다음 스테이지|次のステージ
SETTINGS|AJUSTES|OPÇÕES|RÉGLAGES|OPTIONEN|설정|設定
OUTFIT|ROPA|VISUAL|TENUE|OUTFIT|옷|服
HATS|GORROS|CHAPÉUS|CHAPEAUX|HÜTE|모자|帽子
FACE|CARA|ROSTO|VISAGE|GESICHT|얼굴|顔
BOOTS|BOTAS|BOTAS|BOTTES|STIEFEL|신발|ブーツ
WINGS|ALAS|ASAS|AILES|FLÜGEL|날개|翼
BACK|VOLVER|VOLTAR|RETOUR|ZURÜCK|뒤로|もどる
achievements|logros|conquistas|succès|Erfolge|업적|実績
coffee|café|café|café|Kaffee|커피|コーヒー
settings|ajustes|opções|réglages|Optionen|설정|設定
hat|gorro|chapéu|chapeau|Hut|모자|帽子
face|cara|rosto|visage|Gesicht|얼굴|顔
boots|botas|botas|bottes|Stiefel|신발|ブーツ
wings|alas|asas|ailes|Flügel|날개|翼
Total multiplier|Multiplicador total|Multiplicador total|Multiplicateur total|Gesamtmultiplikator|전체 배수|合計倍率
+{} PER CLICK EACH|+{} POR CLIC CADA UNO|+{} POR CLIQUE CADA|+{} PAR CLIC CHACUN|+{} PRO KLICK JE|개당 클릭마다 +{}|1つにつき クリックごと+{}
+{} PER SECOND EACH|+{} POR SEG CADA UNO|+{} POR SEG CADA|+{} PAR SEC CHACUN|+{} PRO SEK JE|개당 초당 +{}|1つにつき 毎秒+{}
MAX|MÁX|MÁX|MAX|MAX|최대|MAX
GO|IR|IR|GO|LOS|출발|GO
MAXED {}/{}|AL MÁX {}/{}|NO MÁX {}/{}|AU MAX {}/{}|MAXIMAL {}/{}|최대 {}/{}|MAX {}/{}
REWARD: {s}|PREMIO: {s}|PRÊMIO: {s}|RÉCOMPENSE : {s}|BELOHNUNG: {s}|보상: {s}|ほうび：{s}
MUSIC|MÚSICA|MÚSICA|MUSIQUE|MUSIK|음악|音楽
SFX|SONIDOS|SONS|SONS|SOUNDS|효과음|効果音
GRAPHICS|GRÁFICOS|GRÁFICOS|GRAPHISMES|GRAFIK|그래픽|画質
LOW|BAJO|BAIXO|BAS|NIEDRIG|낮음|低
HIGH|ALTO|ALTO|HAUT|HOCH|높음|高
NUMBERS|NÚMEROS|NÚMEROS|NOMBRES|ZAHLEN|숫자|数字
LANGUAGE|IDIOMA|IDIOMA|LANGUE|SPRACHE|언어|言語
CONTROLS|CONTROLES|CONTROLES|COMMANDES|STEUERUNG|조작|操作
CHOP|TALAR|CORTAR|COUPER|HACKEN|찍기|切る
RESET|REINICIAR|REDEFINIR|RÉINIT.|ZURÜCKSETZEN|초기화|リセット
SAVE|PARTIDA|SAVE|SAUVEGARDE|SPIELSTAND|저장|セーブ
PASTE SAVE HERE|PEGA LA PARTIDA AQUÍ|COLE O SAVE AQUI|COLLE LA SAUVEGARDE ICI|SPIELSTAND HIER EINFÜGEN|여기에 저장 코드 붙여넣기|ここにセーブを貼りつけ
EXPORT|EXPORTAR|EXPORTAR|EXPORTER|EXPORT|내보내기|書き出し
IMPORT|IMPORTAR|IMPORTAR|IMPORTER|IMPORT|불러오기|読み込み
COPIED|COPIADO|COPIADO|COPIÉ|KOPIERT|복사됨|コピーしました
SAVE LOADED|PARTIDA CARGADA|SAVE CARREGADO|SAUVEGARDE CHARGÉE|SPIELSTAND GELADEN|불러왔어요|読み込みました
INVALID SAVE|PARTIDA NO VÁLIDA|SAVE INVÁLIDO|SAUVEGARDE INVALIDE|UNGÜLTIGER SPIELSTAND|잘못된 저장 코드|無効なセーブ
SWITCH PROFILE|CAMBIAR PERFIL|TROCAR PERFIL|CHANGER DE PROFIL|PROFIL WECHSELN|프로필 변경|プロフィール変更
LOG OUT|SALIR|SAIR|DÉCONNEXION|AUSLOGGEN|로그아웃|ログアウト
PRESS A KEY...|PULSA UNA TECLA...|APERTE UMA TECLA...|APPUIE SUR UNE TOUCHE...|TASTE DRÜCKEN...|키를 누르세요...|キーを押してね...
{s} IS ALREADY USED|{s} YA ESTÁ EN USO|{s} JÁ ESTÁ EM USO|{s} EST DÉJÀ UTILISÉ|{s} IST SCHON BELEGT|{s}은(는) 이미 사용 중|{s}は使用中です
ESC TO CANCEL|ESC PARA CANCELAR|ESC PARA CANCELAR|ÉCHAP POUR ANNULER|ESC ZUM ABBRECHEN|ESC로 취소|ESCでキャンセル
LEFT CLICK|CLIC IZQ.|CLIQUE ESQ.|CLIC GAUCHE|LINKSKLICK|왼쪽 클릭|左クリック
MIDDLE CLICK|CLIC CENTRAL|CLIQUE MEIO|CLIC MOLETTE|MITTELKLICK|휠 클릭|中クリック
RIGHT CLICK|CLIC DER.|CLIQUE DIR.|CLIC DROIT|RECHTSKLICK|오른쪽 클릭|右クリック
SPACE|ESPACIO|ESPAÇO|ESPACE|LEERTASTE|스페이스|スペース
MOUSE {}|RATÓN {}|MOUSE {}|SOURIS {}|MAUS {}|마우스 {}|マウス{}
ADMIN|ADMIN|ADMIN|ADMIN|ADMIN|관리자|管理者
DISPLAY NAME|NOMBRE VISIBLE|NOME DE EXIBIÇÃO|NOM AFFICHÉ|ANZEIGENAME|표시 이름|表示名
SHOWN ON THE LEADERBOARD. YOU CAN CHANGE IT EVERY 2 DAYS.|SE VE EN LA CLASIFICACIÓN. PUEDES CAMBIARLO CADA 2 DÍAS.|APARECE NO RANKING. VOCÊ PODE MUDAR A CADA 2 DIAS.|AFFICHÉ DANS LE CLASSEMENT. MODIFIABLE TOUS LES 2 JOURS.|WIRD IN DER RANGLISTE GEZEIGT. ALLE 2 TAGE ÄNDERBAR.|순위표에 표시돼요. 2일마다 바꿀 수 있어요.|ランキングに表示されます。2日ごとに変更できます。
YOU CAN CHANGE IT AGAIN IN {}|PODRÁS CAMBIARLO DE NUEVO EN {}|VOCÊ PODE MUDAR DE NOVO EM {}|MODIFIABLE À NOUVEAU DANS {}|WIEDER ÄNDERBAR IN {}|{} 후에 다시 바꿀 수 있어요|あと{}で再変更できます
SAVED|GUARDADO|SALVO|ENREGISTRÉ|GESPEICHERT|저장됨|保存しました
AT LEAST 3 CHARACTERS|AL MENOS 3 CARACTERES|PELO MENOS 3 CARACTERES|AU MOINS 3 CARACTÈRES|MINDESTENS 3 ZEICHEN|최소 3자|3文字以上
AT MOST 16 CHARACTERS|COMO MÁXIMO 16 CARACTERES|NO MÁXIMO 16 CARACTERES|16 CARACTÈRES MAXIMUM|HÖCHSTENS 16 ZEICHEN|최대 16자|16文字まで
LETTERS, NUMBERS, SPACES AND _ ONLY|SOLO LETRAS, NÚMEROS, ESPACIOS Y _|SÓ LETRAS, NÚMEROS, ESPAÇOS E _|LETTRES, CHIFFRES, ESPACES ET _ SEULEMENT|NUR BUCHSTABEN, ZAHLEN, LEERZEICHEN UND _|영문, 숫자, 공백, _만 가능|英数字・スペース・_のみ
PICK A DIFFERENT NAME|ELIGE OTRO NOMBRE|ESCOLHA OUTRO NOME|CHOISIS UN AUTRE NOM|WÄHLE EINEN ANDEREN NAMEN|다른 이름을 골라 주세요|別の名前にしてください
THAT IS ALREADY YOUR DISPLAY NAME|YA ES TU NOMBRE VISIBLE|ESSE JÁ É SEU NOME DE EXIBIÇÃO|C'EST DÉJÀ TON NOM AFFICHÉ|DAS IST SCHON DEIN ANZEIGENAME|이미 지금 표시 이름이에요|すでにその表示名です
COULD NOT SAVE, TRY AGAIN LATER|NO SE PUDO GUARDAR, INTÉNTALO MÁS TARDE|NÃO FOI POSSÍVEL SALVAR, TENTE DEPOIS|IMPOSSIBLE D'ENREGISTRER, RÉESSAIE PLUS TARD|SPEICHERN FEHLGESCHLAGEN, SPÄTER NOCHMAL|저장하지 못했어요. 나중에 다시 해 주세요|保存できませんでした。後でもう一度お試しください
SEARCH USERNAME|BUSCAR USUARIO|BUSCAR USUÁRIO|CHERCHER UN PSEUDO|NAME SUCHEN|아이디 검색|ユーザー名を検索
AMOUNT (E.G. 5000 OR 2.5M)|CANTIDAD (P. EJ. 5000 O 2.5M)|QUANTIA (EX. 5000 OU 2.5M)|MONTANT (EX. 5000 OU 2.5M)|MENGE (Z. B. 5000 ODER 2.5M)|수량 (예: 5000 또는 2.5M)|量（例：5000 か 2.5M）
LOGS|TRONCOS|TORAS|BÛCHES|STÄMME|통나무|丸太
ACORNS|BELLOTAS|BOLOTAS|GLANDS|EICHELN|도토리|どんぐり
REBIRTHS|RENACERES|RENASCERES|RENAISSANCES|NEUSTARTS|환생|転生
REBIRTH|RENACER|RENASCER|RENAISSANCE|NEUSTART|환생|転生
GIVE|DAR|DAR|DONNER|GEBEN|주기|あげる
TAKE|QUITAR|TIRAR|RETIRER|NEHMEN|빼기|とる
ANNOUNCE|ANUNCIO|ANÚNCIO|ANNONCE|ANSAGE|공지|お知らせ
MESSAGE FOR EVERYONE (140 MAX)|MENSAJE PARA TODOS (MÁX. 140)|MENSAGEM PARA TODOS (MÁX. 140)|MESSAGE POUR TOUS (140 MAX)|NACHRICHT AN ALLE (MAX. 140)|모두에게 보낼 메시지 (최대 140)|全員へのメッセージ（最大140）
SEND TO EVERYONE|ENVIAR A TODOS|ENVIAR A TODOS|ENVOYER À TOUS|AN ALLE SENDEN|모두에게 보내기|全員に送る
PETS|MASCOTAS|PETS|ANIMAUX|HAUSTIERE|펫|ペット
LEVELS (1 TO 5)|NIVELES (1 A 5)|NÍVEIS (1 A 5)|NIVEAUX (1 À 5)|STUFEN (1 BIS 5)|레벨 (1~5)|レベル（1〜5）
PICK A PLAYER|ELIGE UN JUGADOR|ESCOLHA UM JOGADOR|CHOISIS UN JOUEUR|SPIELER WÄHLEN|플레이어를 고르세요|プレイヤーを選んで
ENTER AN AMOUNT|ESCRIBE UNA CANTIDAD|DIGITE UMA QUANTIA|ENTRE UN MONTANT|MENGE EINGEBEN|수량을 입력하세요|量を入力してね
GAVE {s}|DADO: {s}|DADO: {s}|DONNÉ : {s}|GEGEBEN: {s}|지급: {s}|あげた：{s}
TOOK {s}|QUITADO: {s}|TIRADO: {s}|RETIRÉ : {s}|GENOMMEN: {s}|회수: {s}|とった：{s}
FAILED|ERROR|FALHOU|ÉCHEC|FEHLER|실패|失敗
TYPE A MESSAGE|ESCRIBE UN MENSAJE|DIGITE UMA MENSAGEM|ÉCRIS UN MESSAGE|NACHRICHT EINGEBEN|메시지를 입력하세요|メッセージを入力
SENDING...|ENVIANDO...|ENVIANDO...|ENVOI...|SENDE...|보내는 중...|送信中...
SENT TO EVERYONE|ENVIADO A TODOS|ENVIADO A TODOS|ENVOYÉ À TOUS|AN ALLE GESENDET|모두에게 보냈어요|全員に送りました
ME|YO|EU|MOI|ICH|나|自分
ONLINE NOW|EN LÍNEA AHORA|ONLINE AGORA|EN LIGNE|JETZT ONLINE|지금 접속 중|オンライン中
No one else is playing right now|Nadie más está jugando ahora|Ninguém mais está jogando agora|Personne d'autre ne joue en ce moment|Gerade spielt sonst niemand|지금은 다른 플레이어가 없어요|今はほかにだれもいません
AUTOSELECT: ON|AUTOEQUIPAR: SÍ|AUTOEQUIPAR: SIM|AUTO : OUI|AUTOWAHL: AN|자동 장착: 켬|自動装備：オン
AUTOSELECT: OFF|AUTOEQUIPAR: NO|AUTOEQUIPAR: NÃO|AUTO : NON|AUTOWAHL: AUS|자동 장착: 끔|自動装備：オフ
None|Nada|Nada|Aucun|Nichts|없음|なし
EQUIPPED|EQUIPADO|EQUIPADO|ÉQUIPÉ|AN|장착 중|装備中
LOCKED|BLOQUEADO|BLOQUEADO|VERROUILLÉ|GESPERRT|잠김|ロック中
WELCOME BACK!|¡HOLA DE NUEVO!|BEM-VINDO DE VOLTA!|BON RETOUR !|WILLKOMMEN ZURÜCK!|다시 왔군요!|おかえり！
AWAY {s}|FUERA {s}|FORA {s}|ABSENT {s}|WEG {s}|자리 비움 {s}|留守 {s}
AWAY {} {}|FUERA {} {}|FORA {} {}|ABSENT {} {}|WEG {} {}|자리 비움 {} {}|留守 {} {}
AWAY {}|FUERA {}|FORA {}|ABSENT {}|WEG {}|자리 비움 {}|留守 {}
(MAX {})|(MÁX {})|(MÁX {})|(MAX {})|(MAX {})|(최대 {})|(最大{})
+{} MORE|+{} MÁS|+{} MAIS|+{} DE PLUS|+{} WEITERE|+{}개 더|ほか{}
COLLECT|RECOGER|COLETAR|RÉCUPÉRER|EINSAMMELN|받기|受け取る
// ---- upgrades
Whetstone|Piedra de afilar|Pedra de afiar|Pierre à aiguiser|Schleifstein|숫돌|砥石
Rookie Lumberjack|Leñador novato|Lenhador novato|Bûcheron débutant|Holzfäller-Neuling|신입 나무꾼|新人きこり
Steel Axe|Hacha de acero|Machado de aço|Hache en acier|Stahlaxt|강철 도끼|鋼のオノ
Log Hauler|Cargador de troncos|Carregador de toras|Porteur de bûches|Stammträger|통나무 운반꾼|丸太運び
Double-Bit Axe|Hacha doble|Machado duplo|Hache double|Doppelaxt|양날 도끼|両刃のオノ
Beaver Buddy|Castor amigo|Castor amigo|Copain castor|Biberfreund|비버 친구|ビーバーの相棒
Crosscut Saw|Sierra de tronzar|Serra traçadora|Scie passe-partout|Zugsäge|톱|横びきノコギリ
Mule Cart|Carro de mula|Carroça de mula|Charrette à mule|Maultierkarren|노새 수레|ラバの荷車
Gas Chainsaw|Motosierra|Motosserra|Tronçonneuse|Motorsäge|전기톱|チェーンソー
Sawmill Shack|Aserradero|Serraria|Scierie|Sägewerk|제재소|製材小屋
Timber Crew|Equipo leñador|Equipe de lenhadores|Équipe de bûcherons|Holzfällertrupp|벌목팀|きこりチーム
Hydraulic Splitter|Partidora hidráulica|Rachador hidráulico|Fendeuse hydraulique|Holzspalter|유압 쪼개기|油圧まき割り機
Skid Steer|Minicargadora|Minicarregadeira|Mini-chargeuse|Kompaktlader|소형 로더|小型ローダー
Feller Buncher|Taladora|Derrubadora|Abatteuse|Fällmaschine|벌목기|伐採マシン
Log Flume|Tobogán de troncos|Calha de toras|Glissière à bûches|Wildwasserbahn|통나무 수로|丸太すべり
Harvester Mech|Robot cosechador|Robô colhedor|Robot récolteur|Ernte-Mech|수확 로봇|収穫メカ
Logging Truck Fleet|Flota de camiones|Frota de caminhões|Flotte de camions|LKW-Flotte|트럭 부대|トラック軍団
Thunder Axe|Hacha del trueno|Machado do trovão|Hache tonnerre|Donneraxt|번개 도끼|雷のオノ
Sky Crane Helicopter|Helicóptero grúa|Helicóptero guindaste|Hélico-grue|Kranhubschrauber|크레인 헬기|クレーンヘリ
Robot Lumberjack Army|Ejército de robots|Exército de robôs|Armée de robots|Roboterarmee|로봇 나무꾼 군단|ロボきこり軍団
Tree Tunnel Drill|Taladro de túneles|Broca de túnel|Foreuse à tunnel|Tunnelbohrer|나무 굴착기|トンネルドリル
Lumber Megafactory|Megafábrica|Megafábrica|Méga-usine|Megafabrik|초대형 목재 공장|巨大木材工場
Orbital Saw Satellite|Satélite sierra|Satélite serra|Satellite scie|Sägesatellit|궤도 톱 위성|宇宙ノコ衛星
Legendary Giant's Axe|Hacha del gigante|Machado do gigante|Hache du géant|Riesenaxt|전설의 거인 도끼|伝説の巨人のオノ
Wood Dimension Portal|Portal de madera|Portal da madeira|Portail du bois|Holzportal|나무 차원 포털|木の次元ポータル
// ---- tech
Fine Grit|Grano fino|Grão fino|Grain fin|Feinkorn|고운 숫돌|細目
Diamond Grit|Grano de diamante|Grão de diamante|Grain diamant|Diamantkorn|다이아 숫돌|ダイヤ砥石
Laser Honing|Afilado láser|Afiação a laser|Affûtage laser|Laserschliff|레이저 연마|レーザー研ぎ
Hearty Breakfast|Gran desayuno|Café reforçado|Gros petit-déj|Kräftiges Frühstück|든든한 아침|がっつり朝ごはん
Training Camp|Campamento|Treinamento|Camp d'entraînement|Trainingslager|훈련소|トレーニング合宿
Lumber Academy|Academia leñadora|Academia lenhadora|Académie du bois|Holzakademie|나무꾼 학교|きこり学校
Sharper Blades|Filos afilados|Lâminas afiadas|Lames affûtées|Schärfere Klingen|더 날카로운 날|よく切れる刃
Tempered Steel|Acero templado|Aço temperado|Acier trempé|Gehärteter Stahl|담금질 강철|焼き入れ鋼
Damascus Edge|Filo damasco|Fio damasco|Tranchant damas|Damastklinge|다마스커스 날|ダマスカス刃
Padded Shoulders|Hombreras|Ombreiras|Épaulettes|Schulterpolster|어깨 패드|肩パッド
Wheelbarrows|Carretillas|Carrinhos de mão|Brouettes|Schubkarren|손수레|手押し車
Hauling Harness|Arnés de carga|Arnês de carga|Harnais|Tragegurt|운반 하네스|運搬ハーネス
Balanced Heads|Cabezas equilibradas|Cabeças equilibradas|Têtes équilibrées|Ausgewogene Köpfe|균형 잡힌 날|バランス刃
Twin Strike|Golpe doble|Golpe duplo|Double frappe|Doppelschlag|쌍둥이 일격|ダブル斬り
Mirror Polish|Pulido espejo|Polimento espelho|Poli miroir|Spiegelglanz|거울 광택|鏡みがき
Extra Teeth|Dientes extra|Dentes extras|Dents en plus|Extra Zähne|이빨 추가|歯がふえる
Dam Engineers|Ingenieros de presas|Engenheiros de represa|Ingénieurs barrage|Dammbauer|댐 기술자|ダム技師
Beaver Union|Sindicato castor|Sindicato castor|Syndicat castor|Bibergewerkschaft|비버 조합|ビーバー組合
Rhythm Lessons|Clases de ritmo|Aulas de ritmo|Cours de rythme|Rhythmusstunden|리듬 수업|リズム教室
Waxed Teeth|Dientes encerados|Dentes encerados|Dents cirées|Gewachste Zähne|왁스 칠한 톱니|ワックス歯
Saw Duet|Dúo de sierras|Dueto de serras|Duo de scies|Sägenduett|톱 듀엣|ノコのデュエット
Fresh Carrots|Zanahorias frescas|Cenouras frescas|Carottes fraîches|Frische Möhren|신선한 당근|新鮮ニンジン
Bigger Wheels|Ruedas grandes|Rodas maiores|Grandes roues|Größere Räder|큰 바퀴|大きな車輪
Mule Express|Mula exprés|Mula expressa|Mule express|Maultier-Express|노새 특급|ラバ特急
Premium Fuel|Gasolina premium|Combustível premium|Super carburant|Premium-Sprit|고급 연료|ハイオク燃料
Turbo Chain|Cadena turbo|Corrente turbo|Chaîne turbo|Turbokette|터보 체인|ターボチェーン
Twin Engine|Motor doble|Motor duplo|Bimoteur|Doppelmotor|트윈 엔진|ツインエンジン
Sharper Blade|Hoja afilada|Lâmina afiada|Lame affûtée|Schärferes Blatt|더 날카로운 톱날|よく切れる刃
Conveyor Belt|Cinta transportadora|Esteira|Tapis roulant|Förderband|컨베이어 벨트|ベルトコンベア
Steam Power|Vapor|Energia a vapor|Vapeur|Dampfkraft|증기 동력|蒸気パワー
Hard Hat Pride|Orgullo de casco|Orgulho do capacete|Fierté du casque|Helmstolz|안전모 자부심|ヘルメット魂
Shift Rotation|Turnos rotativos|Rodízio de turnos|Rotation d'équipes|Schichtwechsel|교대 근무|交代勤務
Crew Chant|Canto del equipo|Grito da equipe|Chant d'équipe|Truppgesang|팀 구호|チームのかけ声
High Pressure|Alta presión|Alta pressão|Haute pression|Hochdruck|고압|高圧
Quick Valves|Válvulas rápidas|Válvulas rápidas|Valves rapides|Schnellventile|빠른 밸브|高速バルブ
Mega Ram|Megapistón|Mega pistão|Méga vérin|Megastempel|메가 램|メガラム
Big Bucket|Pala grande|Caçamba grande|Grand godet|Große Schaufel|큰 버킷|大きなバケット
Nimble Tracks|Orugas ágiles|Esteiras ágeis|Chenilles agiles|Flinke Ketten|민첩한 바퀴|身軽なキャタピラ
Skid Pro|Pro de la pala|Pro da pá|Pro du godet|Lader-Profi|로더 프로|ローダーのプロ
Grippy Claws|Garras firmes|Garras firmes|Pinces solides|Griffige Klauen|단단한 집게|がっちりツメ
Fast Cut Head|Cabezal rápido|Cabeçote rápido|Tête rapide|Schnellschnittkopf|빠른 절단기|高速カッター
Claw Mastery|Maestría de garras|Mestre das garras|Maître des pinces|Klauenmeister|집게 달인|ツメの達人
Smoother Chute|Rampa lisa|Calha lisa|Glissière lisse|Glattere Rinne|매끄러운 수로|なめらか水路
Waterfall Boost|Impulso cascada|Impulso cachoeira|Coup de cascade|Wasserfall-Boost|폭포 부스트|滝ブースト
Rapids Mode|Modo rápidos|Modo corredeira|Mode rapides|Stromschnellen|급류 모드|急流モード
Servo Upgrade|Servos mejorados|Servos melhores|Servos améliorés|Servo-Upgrade|서보 강화|サーボ強化
Saw Arm Mk II|Brazo sierra Mk II|Braço serra Mk II|Bras scie Mk II|Sägearm Mk II|톱 팔 Mk II|ノコアーム Mk II
Mech Overdrive|Mech a tope|Mech turbinado|Mech surpuissant|Mech-Overdrive|메카 폭주|メカ全開
Diesel Engines|Motores diésel|Motores a diesel|Moteurs diesel|Dieselmotoren|디젤 엔진|ディーゼルエンジン
Night Routes|Rutas nocturnas|Rotas noturnas|Trajets de nuit|Nachtrouten|야간 노선|夜のルート
Convoy Lanes|Carriles de convoy|Faixas de comboio|Voies de convoi|Konvoispuren|호송 차선|車列レーン
Storm Clouds|Nubes de tormenta|Nuvens de tempestade|Nuages d'orage|Gewitterwolken|폭풍 구름|嵐の雲
Chain Lightning|Rayo en cadena|Raio em cadeia|Éclair en chaîne|Kettenblitz|연쇄 번개|連鎖イナズマ
Thunder God|Dios del trueno|Deus do trovão|Dieu du tonnerre|Donnergott|천둥의 신|雷神
Stronger Cables|Cables fuertes|Cabos fortes|Câbles solides|Stärkere Seile|튼튼한 케이블|強いケーブル
Twin Rotors|Rotores dobles|Rotores duplos|Double rotor|Doppelrotor|트윈 로터|ツインローター
Sky Highway|Autopista aérea|Rodovia aérea|Autoroute du ciel|Himmelsautobahn|하늘 고속도로|空のハイウェイ
Firmware Patch|Parche de firmware|Patch de firmware|Mise à jour|Firmware-Patch|펌웨어 패치|ファームウェア更新
Swarm Logic|Lógica de enjambre|Lógica de enxame|Logique d'essaim|Schwarmlogik|군집 지능|群れの知能
Robot Overtime|Horas extra robot|Hora extra robô|Heures sup robots|Roboter-Überstunden|로봇 야근|ロボ残業
Carbide Bits|Brocas de carburo|Brocas de carboneto|Forets carbure|Hartmetallbohrer|카바이드 비트|超硬ビット
Spiral Flutes|Espirales|Espirais|Spirales|Spiralnuten|나선 홈|らせん溝
Core Breaker|Rompenúcleos|Quebra-núcleo|Brise-cœur|Kernbrecher|코어 브레이커|コアブレイカー
Assembly Lines|Cadenas de montaje|Linhas de montagem|Chaînes de montage|Fließbänder|조립 라인|組み立てライン
Smokeless Stacks|Chimeneas limpias|Chaminés limpas|Cheminées propres|Rauchfreie Schlote|무연 굴뚝|けむりなし煙突
Mega Shifts|Megaturnos|Megaturnos|Méga-équipes|Megaschichten|메가 교대|メガシフト
Focused Beam|Rayo enfocado|Raio focado|Rayon concentré|Fokusstrahl|집중 광선|集中ビーム
Second Orbit|Segunda órbita|Segunda órbita|Deuxième orbite|Zweiter Orbit|두 번째 궤도|第2軌道
Death Star Saw|Sierra estelar|Serra estelar|Scie étoile noire|Todesstern-Säge|죽음의 별 톱|デススターノコ
Giant's Grip|Agarre gigante|Pegada gigante|Poigne du géant|Riesengriff|거인의 손아귀|巨人のにぎり
Titan Swing|Golpe titánico|Golpe titânico|Coup de titan|Titanenschwung|타이탄 스윙|タイタンスイング
Mythic Edge|Filo mítico|Fio mítico|Lame mythique|Mythische Klinge|신화의 날|神話の刃
Stable Rift|Grieta estable|Fenda estável|Faille stable|Stabiler Riss|안정된 균열|安定した裂け目
Wider Vortex|Vórtice amplio|Vórtice maior|Vortex élargi|Weiterer Wirbel|넓은 소용돌이|大きなうず
Infinite Forest|Bosque infinito|Floresta infinita|Forêt infinie|Unendlicher Wald|무한의 숲|無限の森
Union Lunch Breaks|Almuerzos sindicales|Almoço do sindicato|Pauses déj syndicales|Gewerkschaftspausen|조합 점심시간|組合のお昼休み
Diesel Generators|Generadores diésel|Geradores a diesel|Groupes diesel|Dieselgeneratoren|디젤 발전기|ディーゼル発電機
Iron Grip Gloves|Guantes de hierro|Luvas de ferro|Gants de fer|Eisengriff-Handschuhe|강철 장갑|鉄のグローブ
Forest Harmony|Armonía del bosque|Harmonia da floresta|Harmonie de la forêt|Waldharmonie|숲의 조화|森のハーモニー
{s} x{}|{s} x{}|{s} x{}|{s} x{}|{s} x{}|{s} x{}|{s} x{}
All workers x{}|Todos los trabajadores x{}|Todos os trabalhadores x{}|Tous les ouvriers x{}|Alle Arbeiter x{}|모든 일꾼 x{}|全作業員 x{}
All machines x{}|Todas las máquinas x{}|Todas as máquinas x{}|Toutes les machines x{}|Alle Maschinen x{}|모든 기계 x{}|全マシン x{}
All click upgrades x{}|Mejoras de clic x{}|Melhorias de clique x{}|Améliorations de clic x{}|Alle Klick-Upgrades x{}|모든 클릭 업그레이드 x{}|全クリック強化 x{}
Everything x{}|Todo x{}|Tudo x{}|Tout x{}|Alles x{}|전부 x{}|すべて x{}
// ---- species / stages
Oak|Roble|Carvalho|Chêne|Eiche|참나무|オーク
Birch|Abedul|Bétula|Bouleau|Birke|자작나무|シラカバ
Pine|Pino|Pinheiro|Pin|Kiefer|소나무|マツ
Redwood|Secuoya|Sequoia|Séquoia|Mammutbaum|삼나무|セコイア
Cherry Blossom|Cerezo|Cerejeira|Cerisier|Kirschblüte|벚나무|サクラ
Ice Spruce|Abeto de hielo|Abeto de gelo|Épicéa de glace|Eisfichte|얼음 가문비|氷のトウヒ
Crystal Tree|Árbol de cristal|Árvore de cristal|Arbre de cristal|Kristallbaum|수정 나무|クリスタルの木
Golden Tree|Árbol dorado|Árvore dourada|Arbre doré|Goldbaum|황금 나무|黄金の木
Oak Meadow|Prado de robles|Campo de carvalhos|Prairie des chênes|Eichenwiese|참나무 초원|オークの草原
Birch Lake|Lago de abedules|Lago das bétulas|Lac des bouleaux|Birkensee|자작나무 호수|シラカバの湖
Pine Mountains|Montes de pinos|Montanhas de pinheiros|Monts des pins|Kiefernberge|소나무 산|マツの山
Redwood Valley|Valle de secuoyas|Vale das sequoias|Vallée des séquoias|Mammutbaumtal|삼나무 계곡|セコイアの谷
Cherry Blossom Garden|Jardín de cerezos|Jardim das cerejeiras|Jardin des cerisiers|Kirschblütengarten|벚꽃 정원|サクラの庭
Ice Spruce Tundra|Tundra helada|Tundra gelada|Toundra glacée|Eisfichten-Tundra|얼음 툰드라|氷のツンドラ
Crystal Caverns|Cuevas de cristal|Cavernas de cristal|Grottes de cristal|Kristallhöhlen|수정 동굴|クリスタル洞窟
Golden Temple|Templo dorado|Templo dourado|Temple doré|Goldtempel|황금 신전|黄金の神殿
{s} II|{s} II|{s} II|{s} II|{s} II|{s} II|{s} II
{s} III|{s} III|{s} III|{s} III|{s} III|{s} III|{s} III
{s} IV|{s} IV|{s} IV|{s} IV|{s} IV|{s} IV|{s} IV
{s} V|{s} V|{s} V|{s} V|{s} V|{s} V|{s} V
Shadow {s}|{s} sombrío|{s} sombrio|{s} de l'ombre|Schatten-{s}|그림자 {s}|影の{s}
// ---- perks
Strong Arms|Brazos fuertes|Braços fortes|Bras costauds|Starke Arme|튼튼한 팔|力持ち
Click x{} per level|Clic x{} por nivel|Clique x{} por nível|Clic x{} par niveau|Klick x{} pro Stufe|레벨마다 클릭 x{}|レベルごとにクリック x{}
Lumber Yard|Aserradero|Serraria|Scierie|Holzlager|목재소|木材置き場
Workers +25% logs per level|Trabajadores +25% troncos por nivel|Trabalhadores +25% troncos por nível|Ouvriers +25% de bûches par niveau|Arbeiter +25% Holz pro Stufe|일꾼 레벨당 통나무 +25%|作業員 レベルごとに丸太+25%
Lucky Squirrel|Ardilla suertuda|Esquilo da sorte|Écureuil chanceux|Glückshörnchen|행운의 다람쥐|ラッキーリス
Squirrel {} more often|Ardilla {} más seguido|Esquilo {} mais vezes|Écureuil {} plus souvent|Hörnchen {} öfter|다람쥐 {} 더 자주|リスが{}よく出る
Auto-Swing|Auto-golpe|Golpe automático|Coup auto|Auto-Schlag|자동 휘두르기|オートスイング
Auto chop once per second|Tala sola una vez por seg|Corta sozinho 1x por seg|Coupe seul 1x par sec|Hackt 1x pro Sekunde|1초마다 자동 찍기|毎秒1回オートで切る
Union Contract|Contrato sindical|Contrato sindical|Contrat syndical|Tarifvertrag|조합 계약|組合契約
Workers {} cost|Trabajadores {} coste|Trabalhadores {} custo|Ouvriers {} coût|Arbeiter {} Kosten|일꾼 비용 {}|作業員コスト{}
Longer Frenzy|Frenesí largo|Frenesi longo|Frénésie longue|Längerer Rausch|더 긴 광란|フィーバー延長
Frenzy {}|Frenesí {}|Frenesi {}|Frénésie {}|Rausch {}|광란 {}|フィーバー{}
Night Shift|Turno de noche|Turno da noite|Équipe de nuit|Nachtschicht|야간 근무|夜勤
Offline {}, {} rate|Sin conexión {}, {} ritmo|Offline {}, {} ritmo|Hors ligne {}, {} rythme|Offline {}, {} Tempo|오프라인 {}, 속도 {}|オフライン{}、速度{}
Seed Bank|Banco de semillas|Banco de sementes|Banque de graines|Samenbank|씨앗 은행|種の銀行
{} acorns per stage|{} bellotas por etapa|{} bolotas por fase|{} glands par étape|{} Eicheln pro Stufe|스테이지당 도토리 {}|ステージごとにどんぐり{}
// ---- pets
Bunny|Conejito|Coelhinho|Lapin|Häschen|토끼|ウサギ
Fox|Zorro|Raposa|Renard|Fuchs|여우|キツネ
Dragon|Dragón|Dragão|Dragon|Drache|드래곤|ドラゴン
Phoenix|Fénix|Fênix|Phénix|Phönix|피닉스|フェニックス
Griffin|Grifo|Grifo|Griffon|Greif|그리핀|グリフィン
Moonlit Meadow|Prado lunar|Campo enluarado|Prairie au clair de lune|Mondscheinwiese|달빛 초원|月夜の草原
Glowtide Lake|Lago Marea Brillante|Lago da Maré Brilhante|Lac des Marées Lumineuses|Leuchtflutsee|빛물결 호수|光潮の湖
Amethyst Peaks|Picos de amatista|Picos de ametista|Pics d'améthyste|Amethystgipfel|자수정 봉우리|アメジストの峰
Ember Hollow|Hondonada de brasas|Vale das brasas|Creux des braises|Glutsenke|불씨 골짜기|残り火の窪地
Neon Blossom Garden|Jardín de flores de neón|Jardim de flores neon|Jardin des fleurs néon|Neonblütengarten|네온 꽃 정원|ネオンブロッサム庭園
Frostfire Tundra|Tundra de fuego helado|Tundra de fogo gelado|Toundra de feu glacé|Frostfeuer-Tundra|서리불 툰드라|霜炎のツンドラ
Void Caverns|Cavernas del vacío|Cavernas do vazio|Cavernes du néant|Leerenhöhlen|공허의 동굴|虚空の洞窟
Eclipse Temple|Templo del eclipse|Templo do eclipse|Temple de l'éclipse|Finsternistempel|일식 신전|日食の神殿
Void Whetstone|Piedra de afilar del vacío|Pedra de afiar do vazio|Pierre à aiguiser du néant|Leerenschleifstein|공허의 숫돌|虚空の砥石
Shade Apprentice|Aprendiz sombra|Aprendiz sombra|Apprenti de l'ombre|Schattenlehrling|그림자 견습생|影の見習い
Obsidian Axe|Hacha de obsidiana|Machado de obsidiana|Hache d'obsidienne|Obsidianaxt|흑요석 도끼|黒曜石の斧
Twin Shadow Axe|Hacha sombría gemela|Machado sombrio duplo|Hache d'ombre jumelle|Doppelte Schattenaxt|쌍둥이 그림자 도끼|双影の斧
Spectral Beaver|Castor espectral|Castor espectral|Castor spectral|Geisterbiber|유령 비버|幽霊ビーバー
Soulfire Chainsaw|Motosierra de fuego del alma|Motosserra de fogo da alma|Tronçonneuse de feu d'âme|Seelenfeuer-Kettensäge|영혼불 전기톱|魂炎のチェーンソー
Haunted Sawmill|Aserradero embrujado|Serraria assombrada|Scierie hantée|Spuk-Sägewerk|유령 제재소|呪われた製材所
Wraith Crew|Cuadrilla espectral|Equipe espectral|Équipe de spectres|Geistertrupp|망령 작업반|亡霊の作業班
Nightwater Flume|Canal de agua nocturna|Calha da água noturna|Canal d'eau nocturne|Nachtwasser-Rinne|밤물 수로|夜水の水路
Eclipse Axe|Hacha del eclipse|Machado do eclipse|Hache de l'éclipse|Finsternisaxt|일식 도끼|日食の斧
Phantom Lumberjack Army|Ejército de leñadores fantasma|Exército de lenhadores fantasmas|Armée de bûcherons fantômes|Phantom-Holzfällerarmee|유령 나무꾼 군단|ファントム木こり軍団
Shadow Forge|Forja sombría|Forja sombria|Forge de l'ombre|Schattenschmiede|그림자 대장간|影の鍛冶場
Dark Moon Satellite|Satélite de luna oscura|Satélite da lua escura|Satellite de la lune noire|Dunkelmond-Satellit|어둠의 달 위성|闇月の衛星
Void Titan's Axe|Hacha del titán del vacío|Machado do titã do vazio|Hache du titan du néant|Axt des Leerentitanen|공허 거인의 도끼|虚空の巨人の斧
Shadow Rift Portal|Portal de la grieta sombría|Portal da fenda sombria|Portail de la faille d'ombre|Schattenriss-Portal|그림자 균열 포털|影の裂け目ポータル
Shadow Wisp|Fuego fatuo sombrío|Fogo-fátuo sombrio|Feu follet de l'ombre|Schattenirrlicht|그림자 도깨비불|影のウィスプ
Void Cat|Gato del vacío|Gato do vazio|Chat du néant|Leerenkatze|공허 고양이|虚空の猫
Moon Bat|Murciélago lunar|Morcego lunar|Chauve-souris lunaire|Mondfledermaus|달 박쥐|月コウモリ
Void Wyrm|Sierpe del vacío|Serpe do vazio|Wyrm du néant|Leerenwurm|공허 비룡|虚空のワーム
Eclipse Spirit|Espíritu del eclipse|Espírito do eclipse|Esprit de l'éclipse|Finsternisgeist|일식의 정령|日食の精霊
Common|Común|Comum|Commun|Gewöhnlich|일반|ノーマル
Rare|Raro|Raro|Rare|Selten|레어|レア
Legendary|Legendario|Lendário|Légendaire|Legendär|전설|レジェンド
Mythic|Mítico|Mítico|Mythique|Mythisch|신화|ミシック
Secret|Secreto|Secreto|Secret|Geheim|비밀|シークレット
{s} · {}%|{s} · {}%|{s} · {}%|{s} · {}%|{s} · {}%|{s} · {}%|{s} · {}%
Eggs (E)|Huevos (E)|Ovos (E)|Œufs (E)|Eier (E)|알 (E)|タマゴ (E)
HATCH|ABRIR|CHOCAR|ÉCLORE|AUSBRÜTEN|부화|ふか
Lv {}|Nv {}|Nv {}|Nv {}|Lv {}|Lv {}|Lv {}
Lv {} MAX|Nv {} MÁX|Nv {} MÁX|Nv {} MAX|Lv {} MAX|Lv {} 최대|Lv {} MAX
Pets boost all logs|Las mascotas dan más troncos|Pets aumentam as toras|Les animaux boostent les bûches|Haustiere bringen mehr Stämme|펫이 통나무를 늘려 줘요|ペットで丸太アップ
SECRET!|¡SECRETO!|SECRETO!|SECRET !|GEHEIM!|비밀!|シークレット！
Max level · +{} acorns back|Nivel máx · +{} bellotas devueltas|Nível máx · +{} bolotas de volta|Niveau max · +{} glands rendus|Max. Stufe · +{} Eicheln zurück|최대 레벨 · 도토리 {}개 돌려받음|最大レベル・どんぐり{}個もどる
NEW! {s} · x{} logs|¡NUEVO! {s} · x{} troncos|NOVO! {s} · x{} toras|NOUVEAU ! {s} · x{} bûches|NEU! {s} · x{} Stämme|새 펫! {s} · 통나무 x{}|NEW！{s}・丸太 x{}
SECRET! {s} · x{} logs|¡SECRETO! {s} · x{} troncos|SECRETO! {s} · x{} toras|SECRET ! {s} · x{} bûches|GEHEIM! {s} · x{} Stämme|비밀! {s} · 통나무 x{}|シークレット！{s}・丸太 x{}
Level {}! x{} logs|¡Nivel {}! x{} troncos|Nível {}! x{} toras|Niveau {} ! x{} bûches|Stufe {}! x{} Stämme|레벨 {}! 통나무 x{}|レベル{}！丸太 x{}
// ---- cosmetics
Beanie|Gorro de lana|Gorro|Bonnet|Mütze|비니|ニット帽
Hard Hat|Casco|Capacete|Casque|Bauhelm|안전모|ヘルメット
Cowboy Hat|Sombrero vaquero|Chapéu de caubói|Chapeau de cowboy|Cowboyhut|카우보이 모자|カウボーイハット
Viking Helmet|Casco vikingo|Elmo viking|Casque viking|Wikingerhelm|바이킹 투구|バイキングかぶと
Propeller Cap|Gorra con hélice|Boné de hélice|Casquette à hélice|Propellermütze|프로펠러 모자|プロペラ帽
Crown|Corona|Coroa|Couronne|Krone|왕관|王冠
Founder's Crown|Corona del Fundador|Coroa do Fundador|Couronne du Fondateur|Gründerkrone|창립자의 왕관|創設者の王冠
Full Beard|Barba completa|Barba cheia|Grosse barbe|Vollbart|덥수룩한 수염|もじゃもじゃヒゲ
Braided Beard|Barba trenzada|Barba trançada|Barbe tressée|Zopfbart|땋은 수염|三つ編みヒゲ
Safety Goggles|Gafas de seguridad|Óculos de proteção|Lunettes de protection|Schutzbrille|보안경|保護メガネ
Sunglasses|Gafas de sol|Óculos de sol|Lunettes de soleil|Sonnenbrille|선글라스|サングラス
Moustache|Bigote|Bigode|Moustache|Schnurrbart|콧수염|口ヒゲ
Work Boots|Botas de trabajo|Botas de trabalho|Bottes de travail|Arbeitsstiefel|작업화|作業ブーツ
Rain Boots|Botas de lluvia|Galochas|Bottes de pluie|Gummistiefel|장화|長ぐつ
Rocket Boots|Botas cohete|Botas foguete|Bottes fusées|Raketenstiefel|로켓 부츠|ロケットブーツ
Golden Boots|Botas doradas|Botas douradas|Bottes dorées|Goldstiefel|황금 부츠|黄金ブーツ
Shadow Champion Wings|Alas del Campeón Sombrío|Asas do Campeão Sombrio|Ailes du Champion des Ombres|Schattenchampion-Flügel|그림자 챔피언 날개|影のチャンピオンの翼
Season {}: on a Dimension {} leaderboard|Temporada {}: en una clasificación de la dimensión {}|Temporada {}: em um ranking da dimensão {}|Saison {} : dans un classement dimension {}|Saison {}: in einer Bestenliste von Dimension {}|시즌 {}: 차원 {} 순위표 진입|シーズン{}：次元{}のランキング入り
Season {}: top {} on a Dimension {} leaderboard|Temporada {}: top {} en la dimensión {}|Temporada {}: top {} na dimensão {}|Saison {} : top {} dimension {}|Saison {}: Top {} in Dimension {}|시즌 {}: 차원 {} 순위표 TOP {}|シーズン{}：次元{}でTOP{}
// ---- achievements
Splinter|Astilla|Lasca|Écharde|Splitter|나뭇조각|木くず
Kindling|Leña menuda|Gravetos|Petit bois|Anmachholz|불쏘시개|たきつけ
Firewood|Leña|Lenha|Bois de chauffage|Brennholz|장작|まき
Woodpile|Pila de leña|Pilha de lenha|Tas de bois|Holzstapel|장작더미|まきの山
Lumber Yard|Almacén de madera|Depósito de madeira|Dépôt de bois|Holzlager|목재 창고|木材置き場
Timber Baron|Barón de la madera|Barão da madeira|Baron du bois|Holzbaron|목재 남작|木材男爵
Plank Tycoon|Magnate de tablas|Magnata das tábuas|Magnat des planches|Brettermagnat|판자 재벌|板の大富豪
Billion Board Feet|Mil millones de tablas|Bilhão de tábuas|Milliard de planches|Milliarde Bretter|10억 판자|10億枚の板
Forest Mogul|Rey del bosque|Rei da floresta|Roi de la forêt|Waldmogul|숲의 거물|森の大物
Wood Wizard|Mago de la madera|Mago da madeira|Sorcier du bois|Holzzauberer|나무 마법사|木の魔法使い
Trillion Twigs|Billón de ramitas|Trilhão de gravetos|Billion de brindilles|Billion Zweige|1조 개의 잔가지|1兆本の小枝
Log Legend|Leyenda del tronco|Lenda das toras|Légende des bûches|Stammlegende|통나무 전설|丸太の伝説
Sawdust Sultan|Sultán del serrín|Sultão da serragem|Sultan de la sciure|Sägemehlsultan|톱밥 술탄|おがくずスルタン
Wood Emperor|Emperador de madera|Imperador da madeira|Empereur du bois|Holzkaiser|나무 황제|木の皇帝
Cosmic Carpenter|Carpintero cósmico|Carpinteiro cósmico|Charpentier cosmique|Kosmischer Zimmerer|우주 목수|宇宙の大工
Wood Singularity|Singularidad de madera|Singularidade da madeira|Singularité du bois|Holz-Singularität|나무 특이점|木のシンギュラリティ
Chop {} wood total|Tala {} de madera en total|Corte {} de madeira no total|Coupe {} de bois au total|Hacke insgesamt {} Holz|나무 총 {}개 베기|木材を合計{}切る
First Swing|Primer golpe|Primeiro golpe|Premier coup|Erster Schlag|첫 휘두르기|はじめの一振り
Warmed Up|En calor|Aquecido|Échauffé|Aufgewärmt|몸 풀기 끝|ウォームアップ
Blistered|Con ampollas|Com bolhas|Ampoules|Blasen|물집 잡힘|マメだらけ
Thousand Chops|Mil hachazos|Mil cortes|Mille coups|Tausend Hiebe|천 번 찍기|千回切り
Arm Day|Día de brazos|Dia de braço|Jour des bras|Armtag|팔 운동의 날|腕の日
Iron Wrist|Muñeca de hierro|Pulso de ferro|Poignet d'acier|Eisenhandgelenk|강철 손목|鉄の手首
Chop Machine|Máquina de talar|Máquina de cortar|Machine à couper|Hackmaschine|찍기 기계|切りマシーン
Relentless|Implacable|Implacável|Acharné|Unermüdlich|멈추지 않는|容赦なし
Unstoppable|Imparable|Imparável|Inarrêtable|Unaufhaltsam|막을 수 없는|止まらない
Chop God|Dios de la tala|Deus do corte|Dieu de la coupe|Hackgott|찍기의 신|切りの神
Chop {} times|Tala {} veces|Corte {} vezes|Coupe {} fois|Hacke {}-mal|{}번 찍기|{}回切る
Own {} {s}|Ten {} {s}|Tenha {} {s}|Possède {} {s}|Besitze {} {s}|{s} {}개 보유|{s}を{}個持つ
Shiny!|¡Brilla!|Brilhante!|Ça brille !|Glänzend!|반짝!|キラキラ！
Squirrel Spotter|Buscador de ardillas|Caçador de esquilos|Guetteur d'écureuils|Hörnchenspäher|다람쥐 탐지기|リス発見名人
Nut Collector|Recolector de nueces|Coletor de nozes|Collecteur de noix|Nusssammler|도토리 수집가|木の実コレクター
Squirrel Whisperer|Encantador de ardillas|Encantador de esquilos|Ami des écureuils|Hörnchenflüsterer|다람쥐와 대화하는 자|リスとお話しする人
Golden Hoard|Tesoro dorado|Tesouro dourado|Trésor doré|Goldschatz|황금 보물|黄金のたくわえ
Catch {} golden squirrels|Atrapa {} ardillas doradas|Pegue {} esquilos dourados|Attrape {} écureuils dorés|Fange {} goldene Hörnchen|황금 다람쥐 {}마리 잡기|金のリスを{}匹つかまえる
Catch the golden squirrel|Atrapa la ardilla dorada|Pegue o esquilo dourado|Attrape l'écureuil doré|Fange das goldene Hörnchen|황금 다람쥐 잡기|金のリスをつかまえる
Timber!|¡Árbol va!|Madeira!|Timber !|Baum fällt!|나무 넘어간다!|倒れるぞー！
Frenzied|Frenético|Frenético|Frénétique|Im Rausch|광란|フィーバー中
Berserker|Berserker|Berserker|Berserker|Berserker|광전사|バーサーカー
Eternal Frenzy|Frenesí eterno|Frenesi eterno|Frénésie éternelle|Ewiger Rausch|영원한 광란|永遠のフィーバー
Trigger {} frenzies|Activa {} frenesís|Ative {} frenesis|Déclenche {} frénésies|Löse {} Räusche aus|광란 {}번 발동|フィーバーを{}回出す
Replanted|Replantado|Replantado|Replanté|Neu gepflanzt|다시 심기|植えなおし
Green Thumb|Buena mano|Mão verde|Main verte|Grüner Daumen|식물 박사|緑の指
Full Cycle|Ciclo completo|Ciclo completo|Cycle complet|Voller Zyklus|한 바퀴|ひとめぐり
Second Forest|Segundo bosque|Segunda floresta|Deuxième forêt|Zweiter Wald|두 번째 숲|2つめの森
Eternal Grove|Arboleda eterna|Bosque eterno|Bosquet éternel|Ewiger Hain|영원한 숲|永遠の林
Rebirth {} times|Renace {} veces|Renasça {} vezes|Renais {} fois|{}-mal neu starten|{}번 환생|{}回転生する
Knee High|A la rodilla|Na altura do joelho|À hauteur de genou|Kniehoch|무릎 높이|ひざの高さ
Treetop|Copa del árbol|Copa da árvore|Cime|Baumkrone|나무 꼭대기|木のてっぺん
Cloud Cutter|Cortanubes|Corta-nuvens|Coupe-nuages|Wolkenschneider|구름 자르기|雲切り
Stratosphere|Estratosfera|Estratosfera|Stratosphère|Stratosphäre|성층권|成層圏
Space Bark|Corteza espacial|Casca espacial|Écorce spatiale|Weltraumrinde|우주 나무껍질|宇宙の木の皮
Moon Timber|Madera lunar|Madeira lunar|Bois lunaire|Mondholz|달 나무|月の木材
Chop {} m of tree|Tala {} m de árbol|Corte {} m de árvore|Coupe {} m d'arbre|Hacke {} m Baum|나무 {}m 베기|木を{}m切る
Coffee Break|Pausa para café|Pausa pro café|Pause café|Kaffeepause|커피 타임|コーヒーブレイク
Caffeinated|Con cafeína|Cafeinado|Caféiné|Koffeiniert|카페인 충전|カフェイン全開
Take a coffee break|Toma una pausa para café|Faça uma pausa pro café|Prends une pause café|Mach eine Kaffeepause|커피 타임 갖기|コーヒーブレイクをとる
Take {} coffee breaks|Toma {} pausas para café|Faça {} pausas pro café|Prends {} pauses café|Mach {} Kaffeepausen|커피 타임 {}번|コーヒーブレイクを{}回とる
// ---- quests
Quests (Q)|Misiones (Q)|Missões (Q)|Quêtes (Q)|Quests (Q)|퀘스트 (Q)|クエスト (Q)
DAILY|DIARIAS|DIÁRIAS|DU JOUR|TÄGLICH|일일|デイリー
WEEKLY|SEMANALES|SEMANAIS|DE LA SEMAINE|WÖCHENTLICH|주간|ウィークリー
resets in {} {}|se renueva en {} {}|reinicia em {} {}|reset dans {} {}|neu in {} {}|{} {} 후 초기화|あと{} {}で更新
resets in {}|se renueva en {}|reinicia em {}|reset dans {}|neu in {}|{} 후 초기화|あと{}で更新
CLAIM|RECLAMAR|PEGAR|RÉCUPÉRER|HOLEN|받기|受け取る
All {} dailies: bonus chest|Las {} diarias: cofre extra|As {} diárias: baú bônus|Les {} du jour : coffre bonus|Alle {} täglichen: Bonustruhe|일일 {}개 완료: 보너스 상자|デイリー{}つ達成：ボーナス宝箱
Earn {} logs|Gana {} troncos|Ganhe {} toras|Gagne {} bûches|Verdiene {} Stämme|통나무 {}개 얻기|丸太を{}本ゲット
Buy {} upgrade levels|Compra {} niveles de mejora|Compre {} níveis de melhoria|Achète {} niveaux d'amélioration|Kaufe {} Upgrade-Stufen|업그레이드 {}레벨 구매|強化を{}レベル買う
Max out {} upgrades|Mejora al máx {} mejoras|Maximize {} melhorias|Mets {} améliorations au max|Maximiere {} Upgrades|업그레이드 {}개 최대로|強化を{}つMAXにする
Max out an upgrade|Mejora al máx una mejora|Maximize uma melhoria|Mets une amélioration au max|Maximiere ein Upgrade|업그레이드 1개 최대로|強化を1つMAXにする
Start Timber Frenzy {} times|Activa el Frenesí {} veces|Ative o Frenesi {} vezes|Lance la Frénésie {} fois|Starte den Holzrausch {}-mal|목재 광란 {}번 시작|フィーバーを{}回出す
Take {} Coffee Breaks|Toma {} pausas para café|Faça {} pausas pro café|Prends {} pauses café|Mach {} Kaffeepausen|커피 타임 {}번|コーヒーブレイクを{}回
Have {} logs at once|Ten {} troncos a la vez|Tenha {} toras de uma vez|Aie {} bûches d'un coup|Habe {} Stämme auf einmal|통나무 {}개 한 번에 갖기|丸太を一度に{}本持つ
Rebirth once|Renace una vez|Renasça uma vez|Renais une fois|Einmal neu starten|한 번 환생|1回転生する
Win {} duels|Gana {} duelos|Vença {} duelos|Gagne {} duels|Gewinne {} Duelle|결투 {}번 승리|決闘で{}回勝つ
Win a duel|Gana un duelo|Vença um duelo|Gagne un duel|Gewinne ein Duell|결투 1번 승리|決闘で1回勝つ
Claim the daily reward on {} days|Reclama el premio diario {} días|Pegue o prêmio diário em {} dias|Récupère la récompense du jour {} jours|Hole {} Tage die Tagesbelohnung|일일 보상 {}일 받기|デイリー報酬を{}日受け取る
Claim the daily reward|Reclama el premio diario|Pegue o prêmio diário|Récupère la récompense du jour|Hole die Tagesbelohnung|일일 보상 받기|デイリー報酬を受け取る
Play for {} minutes|Juega {} minutos|Jogue por {} minutos|Joue {} minutes|Spiele {} Minuten|{}분 플레이|{}分プレイする
Quest complete!|¡Misión cumplida!|Missão completa!|Quête terminée !|Quest geschafft!|퀘스트 완료!|クエスト達成！
Quest reward|Premio de misión|Prêmio da missão|Récompense de quête|Quest-Belohnung|퀘스트 보상|クエスト報酬
+{} logs · +{} acorns|+{} troncos · +{} bellotas|+{} toras · +{} bolotas|+{} bûches · +{} glands|+{} Stämme · +{} Eicheln|통나무 +{} · 도토리 +{}|丸太+{}・どんぐり+{}
// ---- daily reward
Daily reward|Premio diario|Prêmio diário|Récompense du jour|Tagesbelohnung|일일 보상|デイリー報酬
DAILY REWARD|PREMIO DIARIO|PRÊMIO DIÁRIO|RÉCOMPENSE DU JOUR|TAGESBELOHNUNG|일일 보상|デイリー報酬
DAY {}|DÍA {}|DIA {}|JOUR {}|TAG {}|{}일차|{}日目
STREAK RESET · DAY {}|RACHA REINICIADA · DÍA {}|SEQUÊNCIA ZERADA · DIA {}|SÉRIE PERDUE · JOUR {}|SERIE WEG · TAG {}|연속 초기화 · {}일차|連続リセット・{}日目
D{}|D{}|D{}|J{}|T{}|{}일|{}日
FRENZY|FRENESÍ|FRENESI|FRÉNÉSIE|RAUSCH|광란|フィーバー
COFFEE|CAFÉ|CAFÉ|CAFÉ|KAFFEE|커피|コーヒー
OUTFIT|ROPA|VISUAL|TENUE|OUTFIT|옷|服
COME BACK TOMORROW|VUELVE MAÑANA|VOLTE AMANHÃ|REVIENS DEMAIN|KOMM MORGEN WIEDER|내일 또 와요|また明日ね
OK|OK|OK|OK|OK|확인|OK
Day {} reward|Premio del día {}|Prêmio do dia {}|Récompense du jour {}|Belohnung Tag {}|{}일차 보상|{}日目の報酬
+{} logs|+{} troncos|+{} toras|+{} bûches|+{} Stämme|통나무 +{}|丸太+{}
+{} logs · Timber Frenzy|+{} troncos · Frenesí|+{} toras · Frenesi|+{} bûches · Frénésie|+{} Stämme · Holzrausch|통나무 +{} · 목재 광란|丸太+{}・フィーバー
+{} logs · Coffee Break|+{} troncos · Pausa café|+{} toras · Pausa café|+{} bûches · Pause café|+{} Stämme · Kaffeepause|통나무 +{} · 커피 타임|丸太+{}・コーヒーブレイク
+{} logs · +{} acorns · Timber Frenzy|+{} troncos · +{} bellotas · Frenesí|+{} toras · +{} bolotas · Frenesi|+{} bûches · +{} glands · Frénésie|+{} Stämme · +{} Eicheln · Holzrausch|통나무 +{} · 도토리 +{} · 목재 광란|丸太+{}・どんぐり+{}・フィーバー
+{} logs · +{} acorns · Coffee Break|+{} troncos · +{} bellotas · Pausa café|+{} toras · +{} bolotas · Pausa café|+{} bûches · +{} glands · Pause café|+{} Stämme · +{} Eicheln · Kaffeepause|통나무 +{} · 도토리 +{} · 커피 타임|丸太+{}・どんぐり+{}・コーヒーブレイク
+{} logs · +{} acorns · {s}|+{} troncos · +{} bellotas · {s}|+{} toras · +{} bolotas · {s}|+{} bûches · +{} glands · {s}|+{} Stämme · +{} Eicheln · {s}|통나무 +{} · 도토리 +{} · {s}|丸太+{}・どんぐり+{}・{s}
// ---- duels / friends / matchmaking
Find match (M)|Buscar rival (M)|Achar partida (M)|Trouver un match (M)|Gegner suchen (M)|매칭 찾기 (M)|対戦をさがす (M)
Searching for opponent…|Buscando rival…|Procurando oponente…|Recherche d'adversaire…|Suche Gegner…|상대를 찾는 중…|相手をさがし中…
Cancel (Esc)|Cancelar (Esc)|Cancelar (Esc)|Annuler (Échap)|Abbrechen (Esc)|취소 (Esc)|キャンセル (Esc)
Win|Gana|Vitória|Gain|Sieg|승리 시|勝ち
· Lose|· Pierde|· Derrota|· Perte|· Niederlage|· 패배 시|・負け
Record {}–{} · Streak {s}|Récord {}–{} · Racha {s}|Recorde {}–{} · Sequência {s}|Bilan {}–{} · Série {s}|Bilanz {}–{} · Serie {s}|전적 {}–{} · 연속 {s}|戦績 {}–{}・連続 {s}
Match found!|¡Rival encontrado!|Partida encontrada!|Match trouvé !|Gegner gefunden!|매칭 완료!|対戦相手が見つかった！
vs|vs|vs|vs|gegen|vs|vs
VS|VS|VS|VS|VS|VS|VS
READY|PREPARADOS|PRONTOS|PRÊTS|AUF DIE PLÄTZE|준비|よーい
SET|LISTOS|ATENÇÃO|À VOS MARQUES|FERTIG|하나 둘|せーの
GO!|¡YA!|JÁ!|PARTEZ !|LOS!|시작!|スタート！
WINNER|GANADOR|VENCEDOR|GAGNANT|SIEGER|승리|勝者
{} HP|{} PV|{} PV|{} PV|{} LP|{} HP|{} HP
opponent forfeited|el rival abandonó|o oponente desistiu|l'adversaire abandonne|Gegner hat aufgegeben|상대가 기권했어요|相手が棄権
forfeit|abandono|desistência|abandon|aufgegeben|기권|棄権
You|Tú|Você|Toi|Du|나|あなた
You won {s}|Ganaste {s}|Você ganhou {s}|Tu as gagné {s}|Du hast {s} gewonnen|{s} 획득!|{s} ゲット！
You lost {s}|Perdiste {s}|Você perdeu {s}|Tu as perdu {s}|Du hast {s} verloren|{s} 잃음|{s} 失った
Left a duel: counted as a loss|Saliste de un duelo: cuenta como derrota|Saiu do duelo: conta como derrota|Duel quitté : compté comme défaite|Duell verlassen: zählt als Niederlage|결투에서 나감: 패배로 처리|決闘をぬけた：負けになります
Left a match: counted as a loss|Saliste de una partida: cuenta como derrota|Saiu da partida: conta como derrota|Match quitté : compté comme défaite|Match verlassen: zählt als Niederlage|매치에서 나감: 패배로 처리|対戦をぬけた：負けになります
Friends (F)|Amigos (F)|Amigos (F)|Amis (F)|Freunde (F)|친구 (F)|フレンド (F)
ADD FRIEND|AÑADIR AMIGO|ADICIONAR AMIGO|AJOUTER UN AMI|FREUND HINZUFÜGEN|친구 추가|フレンド追加
AMOUNT|CANTIDAD|QUANTIA|MONTANT|MENGE|수량|量
Accept|Aceptar|Aceitar|Accepter|Annehmen|수락|承認
Decline|Rechazar|Recusar|Refuser|Ablehnen|거절|ことわる
Remove friend|Quitar amigo|Remover amigo|Retirer l'ami|Freund entfernen|친구 삭제|フレンド削除
Challenge|Retar|Desafiar|Défier|Herausfordern|도전|挑戦
Chat|Chat|Chat|Chat|Chat|채팅|チャット
No such player|Ese jugador no existe|Jogador não existe|Joueur introuvable|Spieler gibt es nicht|그런 플레이어가 없어요|そのプレイヤーはいません
Already sent|Ya enviado|Já enviado|Déjà envoyé|Schon gesendet|이미 보냈어요|送信ずみ
Enter a username|Escribe un usuario|Digite um usuário|Entre un pseudo|Name eingeben|아이디를 입력하세요|ユーザー名を入力
That's you!|¡Ese eres tú!|Esse é você!|C'est toi !|Das bist du!|그건 나예요!|それはあなたです！
Already friends|Ya son amigos|Já são amigos|Déjà amis|Schon befreundet|이미 친구예요|もうフレンドです
Could not send|No se pudo enviar|Não deu para enviar|Envoi impossible|Senden fehlgeschlagen|보낼 수 없어요|送れませんでした
No request|Sin solicitud|Sem pedido|Aucune demande|Keine Anfrage|요청이 없어요|リクエストなし
Could not accept|No se pudo aceptar|Não deu para aceitar|Impossible d'accepter|Annehmen fehlgeschlagen|수락할 수 없어요|承認できませんでした
Servers are full - try again later|Servidores llenos: inténtalo luego|Servidores cheios - tente depois|Serveurs saturés - réessaie plus tard|Server sind voll - versuch es später|서버가 꽉 찼어요 - 나중에 다시 해 주세요|サーバーが混雑中 - あとでもう一度
Failed|Error|Falhou|Échec|Fehler|실패|失敗
accepted your friend request|aceptó tu solicitud de amistad|aceitou seu pedido de amizade|a accepté ta demande d'ami|hat deine Anfrage angenommen|님이 친구 요청을 수락했어요|がフレンド申請を承認しました
Enter an amount|Escribe una cantidad|Digite uma quantia|Entre un montant|Menge eingeben|수량을 입력하세요|量を入力してね
Not enough {s}|No tienes suficientes {s}|{s} insuficientes|Pas assez de {s}|Nicht genug {s}|{s}이(가) 부족해요|{s}が足りません
Already in a duel|Ya estás en un duelo|Já está em um duelo|Déjà en duel|Schon im Duell|이미 결투 중이에요|すでに決闘中です
Duel with {s} cancelled|Duelo con {s} cancelado|Duelo com {s} cancelado|Duel avec {s} annulé|Duell mit {s} abgebrochen|{s}와(과)의 결투 취소|{s}との決闘は中止
Not a friend|No es tu amigo|Não é seu amigo|Pas ton ami|Kein Freund|친구가 아니에요|フレンドではありません
Already challenged|Ya lo retaste|Já desafiado|Déjà défié|Schon herausgefordert|이미 도전했어요|挑戦ずみ
{s} can't match that|{s} no puede igualarlo|{s} não pode cobrir|{s} ne peut pas suivre|{s} kann nicht mithalten|{s}은(는) 그만큼 없어요|{s}はそれを出せません
{s} can't pay that now|{s} no puede pagarlo ahora|{s} não pode pagar agora|{s} ne peut pas payer|{s} kann das nicht zahlen|{s}은(는) 지금 낼 수 없어요|{s}は今それを払えません
Gone|Ya no está|Sumiu|Disparu|Weg|사라졌어요|もうありません
Expired|Caducado|Expirado|Expiré|Abgelaufen|만료됨|期限切れ
Duel cancelled|Duelo cancelado|Duelo cancelado|Duel annulé|Duell abgebrochen|결투 취소|決闘は中止
Friends!|¡Amigos!|Amigos!|Amis !|Freunde!|친구!|フレンド！
Request sent|Solicitud enviada|Pedido enviado|Demande envoyée|Anfrage gesendet|요청을 보냈어요|申請しました
Challenge sent|Reto enviado|Desafio enviado|Défi envoyé|Herausforderung gesendet|도전을 보냈어요|挑戦を送りました
{s} is offline|{s} no está conectado|{s} está offline|{s} est hors ligne|{s} ist offline|{s} 오프라인|{s}はオフライン
// ---- chat
MESSAGE|MENSAJE|MENSAGEM|MESSAGE|NACHRICHT|메시지|メッセージ
Say hi to {s}!|¡Saluda a {s}!|Diga oi para {s}!|Dis bonjour à {s} !|Sag hallo zu {s}!|{s}에게 인사해 보세요!|{s}にあいさつしよう！
Can't load this chat|No se pudo cargar el chat|Não deu para abrir o chat|Chat indisponible|Chat lädt nicht|채팅을 불러올 수 없어요|チャットを読み込めません
Not in a chat|No estás en un chat|Fora do chat|Pas dans un chat|Nicht im Chat|채팅 중이 아니에요|チャット中ではありません
Type a message|Escribe un mensaje|Digite uma mensagem|Écris un message|Nachricht eingeben|메시지를 입력하세요|メッセージを入力
Not friends|No son amigos|Não são amigos|Pas amis|Nicht befreundet|친구가 아니에요|フレンドではありません
No cursing! That word was hidden.|¡Sin groserías! Esa palabra se ocultó.|Sem palavrões! A palavra foi escondida.|Pas de gros mots ! Le mot est caché.|Nicht fluchen! Das Wort wurde versteckt.|욕은 안 돼요! 그 단어는 가려졌어요.|悪口はダメ！その言葉はかくしました。
// ---- portal / season
The Shadow Realm is sealed|El Reino Sombrío está sellado|O Reino Sombrio está selado|Le Royaume des Ombres est scellé|Das Schattenreich ist versiegelt|그림자 왕국이 봉인되어 있어요|影の世界は封印中
It opens in {s} — Season {}|Se abre en {s} — Temporada {}|Abre em {s} — Temporada {}|Ouverture dans {s} — Saison {}|Öffnet in {s} — Saison {}|{s} 후 열려요 — 시즌 {}|あと{s}で開く — シーズン{}
Shadow Realm — opens in {s}|Reino Sombrío — se abre en {s}|Reino Sombrio — abre em {s}|Royaume des Ombres — dans {s}|Schattenreich — öffnet in {s}|그림자 왕국 — {s} 후 열림|影の世界 — あと{s}
Return to Dimension {}|Volver a la dimensión {}|Voltar à dimensão {}|Retour à la dimension {}|Zurück zu Dimension {}|차원 {}(으)로 돌아가기|次元{}にもどる
Enter the Shadow Realm|Entrar al Reino Sombrío|Entrar no Reino Sombrio|Entrer dans le Royaume des Ombres|Ins Schattenreich|그림자 왕국 입장|影の世界に入る
The Shadow Realm is open!|¡El Reino Sombrío está abierto!|O Reino Sombrio abriu!|Le Royaume des Ombres est ouvert !|Das Schattenreich ist offen!|그림자 왕국이 열렸어요!|影の世界がオープン！
Season {} has begun — tap the portal|Empezó la temporada {}: toca el portal|A temporada {} começou — toque no portal|La saison {} commence — touche le portail|Saison {} läuft — tipp aufs Portal|시즌 {} 시작 — 포털을 눌러요|シーズン{}開始 — ポータルをタップ
ENTER THE SHADOW REALM?|¿ENTRAR AL REINO SOMBRÍO?|ENTRAR NO REINO SOMBRIO?|ENTRER DANS LES OMBRES ?|INS SCHATTENREICH?|그림자 왕국에 들어갈까요?|影の世界に入る？
A new dimension: everything starts at <b>{}%</b>. Your Dimension {} progress stays safe — come back any time.|Una nueva dimensión: todo empieza en <b>{}%</b>. Tu progreso de la dimensión {} queda a salvo: vuelve cuando quieras.|Uma nova dimensão: tudo começa em <b>{}%</b>. Seu progresso da dimensão {} fica salvo — volte quando quiser.|Une nouvelle dimension : tout part de <b>{}%</b>. Ta progression de la dimension {} est gardée — reviens quand tu veux.|Eine neue Dimension: alles startet bei <b>{}%</b>. Dein Fortschritt in Dimension {} bleibt sicher — komm jederzeit zurück.|새로운 차원: 모든 것이 <b>{}%</b>에서 시작해요. 차원 {} 진행은 안전하게 남아 있어요 — 언제든 돌아와요.|新しい次元：すべて<b>{}%</b>からスタート。次元{}の進行はそのまま — いつでももどれるよ。
RETURN TO DIMENSION {}?|¿VOLVER A LA DIMENSIÓN {}?|VOLTAR À DIMENSÃO {}?|RETOUR DIMENSION {} ?|ZURÜCK ZU DIMENSION {}?|차원 {}(으)로 돌아갈까요?|次元{}にもどる？
Your Shadow Realm progress stays safe here.|Tu progreso del Reino Sombrío queda a salvo.|Seu progresso no Reino Sombrio fica salvo.|Ta progression des Ombres est gardée ici.|Dein Schattenreich-Fortschritt bleibt sicher.|그림자 왕국 진행은 여기 안전하게 남아요.|影の世界の進行はここに残ります。
ENTER|ENTRAR|ENTRAR|ENTRER|BETRETEN|입장|入る
RETURN|VOLVER|VOLTAR|RETOUR|ZURÜCK|돌아가기|もどる
CANCEL|CANCELAR|CANCELAR|ANNULER|ABBRECHEN|취소|キャンセル
SHADOW REALM|REINO SOMBRÍO|REINO SOMBRIO|ROYAUME DES OMBRES|SCHATTENREICH|그림자 왕국|影の世界
DIMENSION {}|DIMENSIÓN {}|DIMENSÃO {}|DIMENSION {}|DIMENSION {}|차원 {}|次元{}
// ---- Season 2: the Sky Isles
The <b>Sky Isles</b> are open! Everyone starts at <b>{}%</b>.|¡Las <b>Islas del Cielo</b> están abiertas! Todos empiezan en <b>{}%</b>.|As <b>Ilhas do Céu</b> abriram! Todos começam em <b>{}%</b>.|Les <b>Îles Célestes</b> sont ouvertes ! Tout le monde part de <b>{}%</b>.|Die <b>Himmelsinseln</b> sind offen! Alle starten bei <b>{}%</b>.|<b>하늘 섬</b>이 열렸어요! 모두 <b>{}%</b>에서 시작해요.|<b>天空の島</b>がオープン！みんな<b>{}%</b>からスタート。
The <b>Sky Isles</b> open and everyone starts at <b>{}%</b>. Everyone on a <b>Shadow Realm</b> leaderboard gets the <b>Sky Founder's Halo</b>, and the top {} also get <b>Sky Champion Wings</b>.|Se abren las <b>Islas del Cielo</b> y todos empiezan en <b>{}%</b>. Quien esté en una clasificación del <b>Reino Sombrío</b> recibe el <b>Halo del Fundador Celeste</b>, y el top {} también las <b>Alas del Campeón Celeste</b>.|As <b>Ilhas do Céu</b> abrem e todos começam em <b>{}%</b>. Quem estiver num ranking do <b>Reino Sombrio</b> ganha a <b>Auréola do Fundador Celeste</b>, e o top {} também ganha as <b>Asas do Campeão Celeste</b>.|Les <b>Îles Célestes</b> s'ouvrent et tout le monde part de <b>{}%</b>. Tous ceux qui sont dans un classement du <b>Royaume des Ombres</b> gagnent l'<b>Auréole du Fondateur Céleste</b>, et le top {} gagne aussi les <b>Ailes du Champion Céleste</b>.|Die <b>Himmelsinseln</b> öffnen sich und alle starten bei <b>{}%</b>. Wer in einer Bestenliste des <b>Schattenreichs</b> steht, bekommt den <b>Himmelsgründer-Heiligenschein</b>, die Top {} auch die <b>Himmelschampion-Flügel</b>.|<b>하늘 섬</b>이 열리고 모두 <b>{}%</b>에서 시작해요. <b>그림자 왕국</b> 순위표에 있는 모두가 <b>하늘 창립자의 후광</b>을 받고, TOP {}은 <b>하늘 챔피언 날개</b>도 받아요.|<b>天空の島</b>が開き、みんな<b>{}%</b>からスタート。<b>影の世界</b>のランキングにのっている人は<b>天空の創設者の光輪</b>、TOP{}は<b>天空のチャンピオンの翼</b>ももらえるよ。
Your upgrades, pets, outfits and achievements on this profile are lost, and so is its Sky Isles save.|Se pierden las mejoras, mascotas, atuendos y logros de este perfil, y también su partida de las Islas del Cielo.|Suas melhorias, pets, roupas e conquistas deste perfil serão perdidas, e o save das Ilhas do Céu também.|Les améliorations, familiers, tenues et succès de ce profil sont perdus, ainsi que sa partie des Îles Célestes.|Upgrades, Haustiere, Outfits und Erfolge dieses Profils gehen verloren, und auch sein Himmelsinsel-Spielstand.|이 프로필의 업그레이드, 펫, 의상, 업적이 사라지고, 하늘 섬 저장도 사라져요.|このプロフィールのアップグレード、ペット、衣装、実績が消え、天空の島のデータも消えます。
Your upgrades, pets, outfits and achievements on this profile are lost, and so are its Shadow Realm and Sky Isles saves.|Se pierden las mejoras, mascotas, atuendos y logros de este perfil, y también sus partidas del Reino Sombrío y las Islas del Cielo.|Suas melhorias, pets, roupas e conquistas deste perfil serão perdidas, e os saves do Reino Sombrio e das Ilhas do Céu também.|Les améliorations, familiers, tenues et succès de ce profil sont perdus, ainsi que ses parties du Royaume des Ombres et des Îles Célestes.|Upgrades, Haustiere, Outfits und Erfolge dieses Profils gehen verloren, und auch seine Spielstände im Schattenreich und auf den Himmelsinseln.|이 프로필의 업그레이드, 펫, 의상, 업적이 사라지고, 그림자 왕국과 하늘 섬 저장도 사라져요.|このプロフィールのアップグレード、ペット、衣装、実績が消え、影の世界と天空の島のデータも消えます。
TRAVEL|VIAJAR|VIAJAR|VOYAGER|REISEN|이동|移動
TRAVEL TO…|VIAJAR A…|VIAJAR PARA…|VOYAGER VERS…|REISEN NACH…|어디로 갈까요…|移動先…
You are in <b>{s}</b>. Progress in every dimension stays safe.|Estás en <b>{s}</b>. El progreso de cada dimensión queda a salvo.|Você está em <b>{s}</b>. O progresso de cada dimensão fica salvo.|Tu es dans <b>{s}</b>. La progression de chaque dimension est gardée.|Du bist in <b>{s}</b>. Der Fortschritt jeder Dimension bleibt sicher.|지금 <b>{s}</b>에 있어요. 모든 차원의 진행은 안전해요.|今は<b>{s}</b>にいるよ。どの次元の進行もそのまま。
Travel to another dimension|Viajar a otra dimensión|Viajar para outra dimensão|Voyager vers une autre dimension|In eine andere Dimension reisen|다른 차원으로 이동|別の次元へ移動
NEW · {}%|NUEVO · {}%|NOVO · {}%|NOUVEAU · {}%|NEU · {}%|새로 · {}%|新規 · {}%
Sky Isles|Islas del Cielo|Ilhas do Céu|Îles Célestes|Himmelsinseln|하늘 섬|天空の島
SKY ISLES|ISLAS DEL CIELO|ILHAS DO CÉU|ÎLES CÉLESTES|HIMMELSINSELN|하늘 섬|天空の島
SKY|CIELO|CÉU|CIEL|HIMMEL|하늘|天空
The Sky Isles are open!|¡Las Islas del Cielo están abiertas!|As Ilhas do Céu abriram!|Les Îles Célestes sont ouvertes !|Die Himmelsinseln sind offen!|하늘 섬이 열렸어요!|天空の島がオープン！
Sky Isles · {s}|Islas del Cielo · {s}|Ilhas do Céu · {s}|Îles Célestes · {s}|Himmelsinseln · {s}|하늘 섬 · {s}|天空の島 · {s}
Shadow Realm final · {s}|Final Reino Sombrío · {s}|Final Reino Sombrio · {s}|Final Royaume des Ombres · {s}|Endstand Schattenreich · {s}|그림자 왕국 최종 · {s}|影の世界 最終 · {s}
Shadow Realm final standings|Clasificación final del Reino Sombrío|Ranking final do Reino Sombrio|Classement final du Royaume des Ombres|Endstand Schattenreich|그림자 왕국 최종 순위|影の世界の最終順位
The Sky Isles just opened - be the first on the board!|¡Las Islas del Cielo acaban de abrir: sé el primero!|As Ilhas do Céu acabaram de abrir - seja o primeiro!|Les Îles Célestes viennent d'ouvrir - sois le premier !|Die Himmelsinseln haben gerade geöffnet - sei der Erste!|하늘 섬이 막 열렸어요 - 첫 번째로 올라가요!|天空の島がオープンしたばかり - 一番乗りしよう！
Top {} in the Shadow Realm!|¡Top {} en el Reino Sombrío!|Top {} no Reino Sombrio!|Top {} dans le Royaume des Ombres !|Top {} im Schattenreich!|그림자 왕국 TOP {}!|影の世界でTOP{}！
Shadow Realm leaderboard!|¡Clasificación del Reino Sombrío!|Ranking do Reino Sombrio!|Classement du Royaume des Ombres !|Bestenliste Schattenreich!|그림자 왕국 순위표!|影の世界ランキング！
You earned the Sky Founder's Halo - no one else will ever have it.|Ganaste el Halo del Fundador Celeste: nadie más lo tendrá.|Você ganhou a Auréola do Fundador Celeste - ninguém mais terá.|Tu as gagné l'Auréole du Fondateur Céleste - personne d'autre ne l'aura.|Du hast den Himmelsgründer-Heiligenschein bekommen - niemand sonst wird ihn je haben.|하늘 창립자의 후광을 받았어요 - 다른 누구도 가질 수 없어요.|天空の創設者の光輪をゲット - ほかのだれも持てないよ。
You earned the Sky Champion Wings + the Sky Founder's Halo - no one else will ever have them.|Ganaste las Alas del Campeón Celeste y el Halo del Fundador Celeste: nadie más los tendrá.|Você ganhou as Asas do Campeão Celeste + a Auréola do Fundador Celeste - ninguém mais terá.|Tu as gagné les Ailes du Champion Céleste + l'Auréole du Fondateur Céleste - personne d'autre ne les aura.|Du hast die Himmelschampion-Flügel + den Himmelsgründer-Heiligenschein bekommen - niemand sonst wird sie je haben.|하늘 챔피언 날개와 하늘 창립자의 후광을 받았어요 - 다른 누구도 가질 수 없어요.|天空のチャンピオンの翼と天空の創設者の光輪をゲット - ほかのだれも持てないよ。
Sky Founder's Halo|Halo del Fundador Celeste|Auréola do Fundador Celeste|Auréole du Fondateur Céleste|Himmelsgründer-Heiligenschein|하늘 창립자의 후광|天空の創設者の光輪
Sky Champion Wings|Alas del Campeón Celeste|Asas do Campeão Celeste|Ailes du Champion Céleste|Himmelschampion-Flügel|하늘 챔피언 날개|天空のチャンピオンの翼
Rootwarden Antlers|Astas del Guardián de Raíces|Chifres do Guardião das Raízes|Bois du Gardien des Racines|Wurzelwächter-Geweih|뿌리 수호자의 뿔|根の守護者の角
Elder Leafwings|Alas de Hoja Ancestrales|Asas de Folha Anciãs|Ailes de Feuilles Anciennes|Uralte Blattflügel|고대 나뭇잎 날개|古の葉の翼
Raid: 25% drop from the Elder Rootwarden|Incursión: 25% de probabilidad del Guardián de Raíces Anciano|Raide: 25% de chance do Guardião das Raízes Ancião|Raid : 25 % de chance sur le Gardien des Racines Ancien|Raid: 25 % Chance beim Uralten Wurzelwächter|레이드: 고대 뿌리 수호자에게서 25% 확률|レイド：古の根の守護者から25%の確率
Raid: 10% drop from the Elder Rootwarden|Incursión: 10% de probabilidad del Guardián de Raíces Anciano|Raide: 10% de chance do Guardião das Raízes Ancião|Raid : 10 % de chance sur le Gardien des Racines Ancien|Raid: 10 % Chance beim Uralten Wurzelwächter|레이드: 고대 뿌리 수호자에게서 10% 확률|レイド：古の根の守護者から10%の確率
Season {}: on a Shadow Realm leaderboard|Temporada {}: en una clasificación del Reino Sombrío|Temporada {}: num ranking do Reino Sombrio|Saison {} : dans un classement du Royaume des Ombres|Saison {}: in einer Bestenliste des Schattenreichs|시즌 {}: 그림자 왕국 순위표에 오르기|シーズン{}：影の世界のランキングにのる
Season {}: top {} on a Shadow Realm leaderboard|Temporada {}: top {} en el Reino Sombrío|Temporada {}: top {} no Reino Sombrio|Saison {} : top {} d'un classement du Royaume des Ombres|Saison {}: Top {} einer Bestenliste des Schattenreichs|시즌 {}: 그림자 왕국 순위표 TOP {}|シーズン{}：影の世界のランキングでTOP{}
Sky {s}|{s} celeste|{s} celeste|{s} céleste|Himmels-{s}|하늘 {s}|天空の{s}
Cloud Bunny|Conejo nube|Coelho nuvem|Lapin nuage|Wolkenhase|구름 토끼|くもウサギ
Kite Bird|Pájaro cometa|Pássaro pipa|Oiseau cerf-volant|Drachenvogel|연 새|たこバード
Griffin Chick|Polluelo de grifo|Filhote de grifo|Poussin griffon|Greifenküken|그리핀 병아리|グリフィンのひな
Sky Whale|Ballena celeste|Baleia celeste|Baleine céleste|Himmelswal|하늘 고래|空クジラ
Sun Sprite|Duende solar|Duende solar|Lutin solaire|Sonnengeist|태양 요정|おひさまスプライト
Breezy Meadow Isle|Isla del prado brisa|Ilha do campo ventoso|Île de la prairie venteuse|Windige Wieseninsel|산들바람 초원 섬|そよ風の草原島
Cloudfall Lake|Lago de las nubes|Lago das nuvens|Lac des nuages|Wolkenfall-See|구름폭포 호수|雲滝の湖
Windpeak Spires|Agujas del viento|Picos do vento|Pics du vent|Windgipfel|바람 봉우리|風の尖峰
Sunset Cliffs|Acantilados del ocaso|Penhascos do pôr do sol|Falaises du couchant|Abendrot-Klippen|노을 절벽|夕焼けの崖
Petal Drift Gardens|Jardines de pétalos|Jardins de pétalas|Jardins des pétales|Blütenwind-Gärten|꽃잎 정원|花びらの庭
Frostcloud Heights|Alturas de nube helada|Alturas da nuvem gelada|Hauteurs des nuages givrés|Frostwolken-Höhen|서리구름 고지|霜雲の高地
Aurora Archipelago|Archipiélago aurora|Arquipélago aurora|Archipel de l'aurore|Polarlicht-Archipel|오로라 군도|オーロラ諸島
Sun Temple Summit|Cumbre del templo del sol|Cume do templo do sol|Sommet du temple du soleil|Sonnentempel-Gipfel|태양 신전 정상|太陽神殿の頂
Cloudstone|Piedra nube|Pedra nuvem|Pierre-nuage|Wolkenstein|구름 숫돌|雲の砥石
Sky Apprentice|Aprendiz celeste|Aprendiz celeste|Apprenti céleste|Himmelslehrling|하늘 견습생|空の見習い
Skysteel Axe|Hacha de acero celeste|Machado de aço celeste|Hache d'acier céleste|Himmelsstahl-Axt|하늘강철 도끼|空鋼の斧
Twin Feather Axe|Hacha doble de plumas|Machado duplo de penas|Hache double à plumes|Doppelte Federaxt|쌍깃털 도끼|双羽の斧
Winged Beaver|Castor alado|Castor alado|Castor ailé|Geflügelter Biber|날개 달린 비버|羽ビーバー
Gale Chainsaw|Motosierra vendaval|Motosserra vendaval|Tronçonneuse tempête|Sturm-Kettensäge|돌풍 전기톱|疾風チェーンソー
Windmill Sawmill|Aserradero molino|Serraria moinho|Scierie moulin|Windmühlen-Sägewerk|풍차 제재소|風車の製材所
Aerie Crew|Equipo del nido|Equipe do ninho|Équipe de l'aire|Horst-Crew|둥지 크루|天空の仲間
Waterfall Flume|Canal cascada|Calha cascata|Glissière cascade|Wasserfall-Rinne|폭포 수로|滝の水路
Stormcloud Axe|Hacha nubarrón|Machado nuvem de tempestade|Hache nuage d'orage|Gewitterwolken-Axt|폭풍구름 도끼|雷雲の斧
Cloud Golem Army|Ejército de gólems de nube|Exército de golens de nuvem|Armée de golems de nuages|Wolkengolem-Armee|구름 골렘 군단|雲ゴーレム軍団
Sky Foundry|Fundición celeste|Fundição celeste|Fonderie céleste|Himmelsgießerei|하늘 주조소|空の鋳造所
Sun Satellite|Satélite solar|Satélite solar|Satellite solaire|Sonnensatellit|태양 위성|太陽衛星
Sky Titan's Axe|Hacha del titán celeste|Machado do titã celeste|Hache du titan céleste|Axt des Himmelstitanen|하늘 거인의 도끼|天空の巨人の斧
Rainbow Portal|Portal arcoíris|Portal arco-íris|Portail arc-en-ciel|Regenbogenportal|무지개 포털|虹のポータル
Season {}: the Sky Isles|Temporada {}: las Islas del Cielo|Temporada {}: as Ilhas do Céu|Saison {} : les Îles Célestes|Saison {}: die Himmelsinseln|시즌 {}: 하늘 섬|シーズン{}：天空の島
A third dimension is open - tap the portal. Everyone starts at {}%, your other progress stays safe|Hay una tercera dimensión: toca el portal. Todos empiezan en {}% y tu otro progreso queda a salvo|Uma terceira dimensão abriu - toque no portal. Todos começam em {}%, seu outro progresso fica salvo|Une troisième dimension est ouverte - touche le portail. Tout le monde part de {}%, ta progression est gardée|Eine dritte Dimension ist offen - tipp aufs Portal. Alle starten bei {}%, dein anderer Fortschritt bleibt|세 번째 차원이 열렸어요 - 포털을 눌러요. 모두 {}%에서 시작하고 다른 진행은 안전해요|3つ目の次元がオープン - ポータルをタップ。みんな{}%から、ほかの進行はそのまま
Sky Egg|Huevo celeste|Ovo celeste|Œuf céleste|Himmelsei|하늘 알|天空のたまご
Hatch the Cloud Bunny, Kite Bird, Griffin Chick, the Mythic Sky Whale... and something secret|Abre el Conejo nube, el Pájaro cometa, el Polluelo de grifo, la Ballena celeste mítica... y algo secreto|Choque o Coelho nuvem, o Pássaro pipa, o Filhote de grifo, a Baleia celeste mítica... e algo secreto|Fais éclore le Lapin nuage, l'Oiseau cerf-volant, le Poussin griffon, la Baleine céleste mythique... et un secret|Brüte Wolkenhase, Drachenvogel, Greifenküken, den mythischen Himmelswal... und etwas Geheimes aus|구름 토끼, 연 새, 그리핀 병아리, 신화 하늘 고래... 그리고 비밀의 펫을 부화해요|くもウサギ、たこバード、グリフィンのひな、ミシックの空クジラ…そしてヒミツのペットをふかしよう
Sky upgrades|Mejoras celestes|Melhorias celestes|Améliorations célestes|Himmels-Upgrades|하늘 업그레이드|天空のアップグレード
Upgrades get new Sky Isles names and looks, from the Cloudstone to the Rainbow Portal|Las mejoras tienen nombres y estilos nuevos en las Islas del Cielo, de la Piedra nube al Portal arcoíris|As melhorias ganham nomes e visuais novos nas Ilhas do Céu, da Pedra nuvem ao Portal arco-íris|Les améliorations ont de nouveaux noms et looks dans les Îles Célestes, de la Pierre-nuage au Portail arc-en-ciel|Upgrades bekommen neue Namen und Looks auf den Himmelsinseln, vom Wolkenstein bis zum Regenbogenportal|업그레이드가 하늘 섬에서 새 이름과 모습을 가져요 - 구름 숫돌부터 무지개 포털까지|アップグレードが天空の島で新しい名前と見た目に - 雲の砥石から虹のポータルまで
Everyone who was on a Shadow Realm leaderboard when Season {} started got an exclusive halo|Quien estaba en una clasificación del Reino Sombrío al empezar la temporada {} recibió un halo exclusivo|Quem estava num ranking do Reino Sombrio quando a temporada {} começou ganhou uma auréola exclusiva|Tous ceux qui étaient dans un classement du Royaume des Ombres au début de la saison {} ont reçu une auréole exclusive|Wer beim Start von Saison {} in einer Bestenliste des Schattenreichs stand, bekam einen exklusiven Heiligenschein|시즌 {} 시작 때 그림자 왕국 순위표에 있던 모두가 특별한 후광을 받았어요|シーズン{}開始時に影の世界のランキングにいた人は限定の光輪をゲット
The top {} of every Shadow Realm leaderboard also got golden-white wings no one else will ever have|El top {} de cada clasificación del Reino Sombrío también recibió alas blancas y doradas que nadie más tendrá|O top {} de cada ranking do Reino Sombrio também ganhou asas branco-douradas que ninguém mais terá|Le top {} de chaque classement du Royaume des Ombres a aussi reçu des ailes blanc et or que personne d'autre n'aura|Die Top {} jeder Bestenliste des Schattenreichs bekamen auch weiß-goldene Flügel, die sonst niemand je haben wird|그림자 왕국 각 순위표 TOP {}은 다른 누구도 가질 수 없는 금빛 흰 날개도 받았어요|影の世界の各ランキングTOP{}は、ほかのだれも持てない白金の翼ももらったよ
Ranked duels|Duelos clasificatorios|Duelos ranqueados|Duels classés|Gewertete Duelle|랭크 결투|ランク決闘
Play ranked duels and climb the Elo leaderboard|Juega duelos clasificatorios y sube en la clasificación de Elo|Jogue duelos ranqueados e suba no ranking de Elo|Joue des duels classés et grimpe au classement Elo|Spiel gewertete Duelle und steig in der Elo-Bestenliste auf|랭크 결투를 하고 엘로 순위표를 올라가요|ランク決闘でレートランキングを駆け上がろう
// ---- poll
Log in to vote|Entra para votar|Entre para votar|Connecte-toi pour voter|Zum Abstimmen einloggen|투표하려면 로그인|投票するにはログイン
POLL|ENCUESTA|ENQUETE|SONDAGE|UMFRAGE|투표|投票
{s} left|quedan {s}|faltam {s}|encore {s}|noch {s}|{s} 남음|残り{s}
ended|terminada|encerrada|terminé|beendet|종료|終了
{} vote · thanks for voting!|{} voto · ¡gracias por votar!|{} voto · obrigado por votar!|{} vote · merci d'avoir voté !|{} Stimme · danke fürs Abstimmen!|{}표 · 투표 고마워요!|{}票・投票ありがとう！
{} votes · thanks for voting!|{} votos · ¡gracias por votar!|{} votos · obrigado por votar!|{} votes · merci d'avoir voté !|{} Stimmen · danke fürs Abstimmen!|{}표 · 투표 고마워요!|{}票・投票ありがとう！
Thanks for voting!|¡Gracias por votar!|Obrigado por votar!|Merci d'avoir voté !|Danke fürs Abstimmen!|투표 고마워요!|投票ありがとう！
QUESTION|PREGUNTA|PERGUNTA|QUESTION|FRAGE|질문|質問
OPTION {}|OPCIÓN {}|OPÇÃO {}|OPTION {}|OPTION {}|선택지 {}|選択肢{}
OPTION {} (OPTIONAL)|OPCIÓN {} (OPCIONAL)|OPÇÃO {} (OPCIONAL)|OPTION {} (FACULTATIF)|OPTION {} (OPTIONAL)|선택지 {} (선택)|選択肢{}（任意）
{} MIN|{} MIN|{} MIN|{} MIN|{} MIN|{}분|{}分
{} HOURS|{} HORAS|{} HORAS|{} HEURES|{} STUNDEN|{}시간|{}時間
START POLL|INICIAR ENCUESTA|INICIAR ENQUETE|LANCER LE SONDAGE|UMFRAGE STARTEN|투표 시작|投票開始
TYPE A QUESTION|ESCRIBE UNA PREGUNTA|DIGITE UMA PERGUNTA|ÉCRIS UNE QUESTION|FRAGE EINGEBEN|질문을 입력하세요|質問を入力
NEED AT LEAST {} OPTIONS|FALTAN AL MENOS {} OPCIONES|PRECISA DE {} OPÇÕES|IL FAUT {} OPTIONS|MINDESTENS {} OPTIONEN|선택지가 최소 {}개 필요해요|選択肢が{}つ以上必要
STARTING...|INICIANDO...|INICIANDO...|LANCEMENT...|STARTE...|시작하는 중...|開始中...
POLL STARTED|ENCUESTA INICIADA|ENQUETE INICIADA|SONDAGE LANCÉ|UMFRAGE GESTARTET|투표 시작됨|投票を開始しました
POLL ENDED|ENCUESTA TERMINADA|ENQUETE ENCERRADA|SONDAGE TERMINÉ|UMFRAGE BEENDET|투표 종료됨|投票を終了しました
END POLL|TERMINAR ENCUESTA|ENCERRAR ENQUETE|FINIR LE SONDAGE|UMFRAGE BEENDEN|투표 끝내기|投票を終了
REAL PLAYERS|JUGADORES REALES|JOGADORES REAIS|VRAIS JOUEURS|ECHTE SPIELER|실제 플레이어|本物のプレイヤー
// ---- update / fx
NEW UPDATE!|¡NUEVA ACTUALIZACIÓN!|NOVA ATUALIZAÇÃO!|MISE À JOUR !|NEUES UPDATE!|새 업데이트!|アップデート！
after your duel|después del duelo|depois do duelo|après ton duel|nach deinem Duell|결투가 끝나면|決闘のあとで
saving your progress, then reloading|guardando tu progreso y recargando|salvando seu progresso e recarregando|sauvegarde puis rechargement|speichere Fortschritt, dann neu laden|진행 저장 후 새로고침해요|保存してから再読み込み
TIMBER!|¡ÁRBOL VA!|MADEIRA!|TIMBER !|BAUM FÄLLT!|나무 넘어간다!|倒れるぞー！
GOLDEN BIRD!|¡PÁJARO DORADO!|PÁSSARO DOURADO!|OISEAU DORÉ !|GOLDVOGEL!|황금 새!|金の鳥！
GOLDEN SQUIRREL!|¡ARDILLA DORADA!|ESQUILO DOURADO!|ÉCUREUIL DORÉ !|GOLDHÖRNCHEN!|황금 다람쥐!|金のリス！
REPLANTED!|¡REPLANTADO!|REPLANTADO!|REPLANTÉ !|NEU GEPFLANZT!|다시 심었어요!|植えなおし！
77x CLICKS! {}|¡CLICS x77! {}|CLIQUES x77! {}|CLICS x77 ! {}|77x KLICKS! {}|클릭 77배! {}|クリック77倍！{}
// ---- patch notes
What's new|Novedades|Novidades|Nouveautés|Was ist neu|새로운 소식|新着情報
Got it|¡Entendido!|Entendi|Compris|Alles klar|알겠어요|OK！
Season {}: the Shadow Realm|Temporada {}: el Reino Sombrío|Temporada {}: o Reino Sombrio|Saison {} : le Royaume des Ombres|Saison {}: das Schattenreich|시즌 {}: 그림자 왕국|シーズン{}：影の世界
A new dimension is open - tap the portal. Everyone starts at {}%, your old progress stays safe|Hay una nueva dimensión: toca el portal. Todos empiezan en {}% y tu progreso queda a salvo|Uma nova dimensão abriu - toque no portal. Todos começam em {}%, seu progresso fica salvo|Une nouvelle dimension est ouverte - touche le portail. Tout le monde part de {}%, ta progression est gardée|Eine neue Dimension ist offen - tipp aufs Portal. Alle starten bei {}%, dein Fortschritt bleibt|새로운 차원이 열렸어요 - 포털을 눌러요. 모두 {}%에서 시작하고 기존 진행은 안전해요|新しい次元がオープン - ポータルをタップ。みんな{}%から、今までの進行はそのまま
Everyone who was on a Dimension {} leaderboard when Season {} started got an exclusive crown|Quien estaba en una clasificación de la dimensión {} al empezar la temporada {} recibió una corona exclusiva|Quem estava num ranking da dimensão {} quando a temporada {} começou ganhou uma coroa exclusiva|Tous ceux qui étaient au classement de la dimension {} au début de la saison {} ont reçu une couronne exclusive|Wer bei Start von Saison {} in einer Bestenliste von Dimension {} war, bekam eine exklusive Krone|시즌 {} 시작 때 차원 {} 순위표에 있던 모두가 특별한 왕관을 받았어요|シーズン{}開始時に次元{}のランキングにいた全員が限定の王冠をゲット
The top {} of every Dimension {} leaderboard also got glowing wings no one else will ever have|El top {} de cada clasificación de la dimensión {} también recibió alas brillantes únicas|O top {} de cada ranking da dimensão {} também ganhou asas brilhantes únicas|Le top {} de chaque classement de la dimension {} a aussi reçu des ailes brillantes uniques|Die Top {} jeder Bestenliste in Dimension {} bekamen leuchtende Flügel, die sonst keiner hat|차원 {} 각 순위표 TOP {}는 다른 누구도 가질 수 없는 빛나는 날개도 받았어요|次元{}の各ランキングTOP{}には、ほかのだれも持てない光る翼も
Polls|Encuestas|Enquetes|Sondages|Umfragen|투표|投票
Vote in polls right from the top of your screen|Vota en encuestas desde arriba de la pantalla|Vote em enquetes no topo da tela|Vote aux sondages en haut de l'écran|Stimme oben am Bildschirm ab|화면 위에서 바로 투표해요|画面の上からすぐ投票できるよ
Settings button|Botón de ajustes|Botão de opções|Bouton réglages|Optionen-Knopf|설정 버튼|設定ボタン
Settings now has its own button (great on phones)|Los ajustes tienen su propio botón (genial en móviles)|As opções têm seu próprio botão (ótimo no celular)|Les réglages ont leur bouton (top sur mobile)|Optionen haben jetzt einen eigenen Knopf (super am Handy)|설정 전용 버튼이 생겼어요 (폰에서 편해요)|設定に専用ボタンができたよ（スマホで便利）
Friend chat|Chat con amigos|Chat com amigos|Chat entre amis|Freunde-Chat|친구 채팅|フレンドチャット
Tap the chat bubble next to a friend to message them — no cursing allowed!|Toca la burbuja junto a un amigo para escribirle: ¡sin groserías!|Toque no balão ao lado de um amigo para falar com ele — sem palavrões!|Touche la bulle à côté d'un ami pour lui écrire — pas de gros mots !|Tipp auf die Sprechblase neben einem Freund — fluchen verboten!|친구 옆 말풍선을 눌러 메시지를 보내요 — 욕은 안 돼요!|フレンドの横のふきだしをタップしてメッセージ — 悪口はダメ！
Mythic Phoenix|Fénix mítico|Fênix mítica|Phénix mythique|Mythischer Phönix|신화 피닉스|ミシックフェニックス
A {}% Mythic pet is now hiding in the eggs — x{} logs|Una mascota mítica del {}% se esconde en los huevos: x{} troncos|Um pet mítico de {}% está nos ovos — x{} toras|Un animal mythique à {}% se cache dans les œufs — x{} bûches|Ein mythisches {}%-Haustier steckt in den Eiern — x{} Stämme|{}% 확률의 신화 펫이 알 속에 숨어 있어요 — 통나무 x{}|{}%のミシックペットがタマゴにひそんでいるよ — 丸太 x{}
Custom controls|Controles a tu gusto|Controles personalizados|Commandes perso|Eigene Steuerung|조작 설정|操作カスタム
Pick your own two chop buttons in Settings — any key or mouse button|Elige tus dos botones de talar en Ajustes: cualquier tecla o botón del ratón|Escolha seus dois botões de corte nas Opções — qualquer tecla ou botão do mouse|Choisis tes deux boutons de coupe dans Réglages — touche ou souris|Wähle in den Optionen zwei Hack-Tasten — jede Taste oder Maustaste|설정에서 찍기 버튼 2개를 골라요 — 아무 키나 마우스 버튼|設定で切るボタンを2つ選べるよ — どのキーでもマウスでもOK
Pet eggs|Huevos de mascota|Ovos de pet|Œufs d'animaux|Haustier-Eier|펫 알|ペットのタマゴ
Spend acorns on eggs and hatch a Bunny, Fox or rare Dragon that multiply your logs — press E|Gasta bellotas en huevos y saca un Conejito, un Zorro o un Dragón raro que multiplican tus troncos: pulsa E|Gaste bolotas em ovos e choque um Coelhinho, Raposa ou Dragão raro que multiplicam suas toras — aperte E|Dépense des glands en œufs et fais éclore un Lapin, un Renard ou un rare Dragon qui multiplient tes bûches — touche E|Gib Eicheln für Eier aus und brüte Häschen, Fuchs oder seltenen Drachen aus, die deine Stämme vervielfachen — drück E|도토리로 알을 사서 통나무를 늘려 주는 토끼, 여우, 희귀 드래곤을 부화해요 — E 키|どんぐりでタマゴを買って、丸太をふやすウサギ・キツネ・レアなドラゴンをふか — Eキー
Matchmaking|Emparejamiento|Partidas rápidas|Matchs rapides|Matchmaking|매칭|マッチング
Queue up and duel {} rival lumberjacks — win big, lose some|Busca rival y enfréntate a {} leñadores: gana mucho, pierde poco|Entre na fila e duele com {} lenhadores rivais — ganhe muito, perca pouco|Fais la queue et affronte {} bûcherons rivaux — gagne gros, perds un peu|Stell dich an und duelliere {} rivalisierende Holzfäller — viel gewinnen, wenig verlieren|라이벌 나무꾼 {}명과 결투해요 — 이기면 크게, 지면 조금|ライバルきこり{}人と対戦 — 勝てば大きく、負けても少し
Quests|Misiones|Missões|Quêtes|Quests|퀘스트|クエスト
Daily and weekly quests with acorn rewards — press Q|Misiones diarias y semanales con bellotas de premio: pulsa Q|Missões diárias e semanais com bolotas de prêmio — aperte Q|Quêtes du jour et de la semaine avec des glands — touche Q|Tägliche und wöchentliche Quests mit Eicheln — drück Q|도토리를 주는 일일·주간 퀘스트 — Q 키|どんぐりがもらえるデイリー・ウィークリークエスト — Qキー
Daily rewards|Premios diarios|Prêmios diários|Récompenses du jour|Tagesbelohnungen|일일 보상|デイリー報酬
Log in every day for a bigger reward — day {} is huge|Entra cada día para un premio mayor: ¡el día {} es enorme!|Entre todo dia para um prêmio maior — o dia {} é enorme|Connecte-toi chaque jour pour plus de récompenses — le jour {} est énorme|Log dich täglich ein für mehr Belohnung — Tag {} ist riesig|매일 접속하면 보상이 커져요 — {}일차는 엄청나요|毎日ログインで報酬アップ — {}日目はすごいよ
See the top {} lumberjacks on the title screen|Mira el top {} de leñadores en la pantalla de inicio|Veja o top {} de lenhadores na tela inicial|Vois le top {} des bûcherons sur l'écran titre|Sieh die Top {} Holzfäller auf dem Titelbild|타이틀 화면에서 TOP {} 나무꾼을 확인해요|タイトル画面でTOP{}のきこりを見よう
Duel finale|Final de duelo|Final do duelo|Fin de duel|Duell-Finale|결투 피날레|決闘フィナーレ
Ready, Set, GO!, battle music while you duel, and a victory celebration for the winner|Preparados, listos, ¡ya!, música de batalla en el duelo y fiesta para el ganador|Prontos, atenção, já!, música de batalha no duelo e festa para o vencedor|Prêts, à vos marques, partez !, musique de combat et fête pour le gagnant|Auf die Plätze, fertig, los!, Kampfmusik im Duell und eine Siegesfeier|준비, 하나 둘, 시작!, 결투 중 배틀 음악, 승자를 위한 축하까지|よーい、スタート！対戦中のバトル音楽と勝者のお祝い
Friends|Amigos|Amigos|Amis|Freunde|친구|フレンド
Tap the friends button (or press F) to add friends by username|Toca el botón de amigos (o pulsa F) para añadir amigos por usuario|Toque no botão de amigos (ou aperte F) para adicionar amigos pelo usuário|Touche le bouton amis (ou F) pour ajouter des amis par pseudo|Tipp auf den Freunde-Knopf (oder F), um Freunde per Name hinzuzufügen|친구 버튼(또는 F)을 눌러 아이디로 친구를 추가해요|フレンドボタン（またはF）でユーザー名からフレンド追加
Duels|Duelos|Duelos|Duels|Duelle|결투|決闘
Wager logs or acorns, then race your friend's lumberjack to {} chops|Apuesta troncos o bellotas y compite con el leñador de tu amigo hasta {} hachazos|Aposte toras ou bolotas e dispute com o lenhador do seu amigo até {} cortes|Mise des bûches ou des glands et fais la course jusqu'à {} coups|Setze Stämme oder Eicheln und hacke um die Wette bis {} Hiebe|통나무나 도토리를 걸고 친구 나무꾼과 {}번 찍기 대결|丸太かどんぐりをかけて、フレンドと{}回切りレース
Easier rebirths|Renacer más fácil|Renascer mais fácil|Renaissances plus faciles|Leichtere Neustarts|더 쉬운 환생|転生しやすく
Later stages no longer get impossibly expensive|Las etapas avanzadas ya no son carísimas|Fases finais não ficam mais caras demais|Les étapes avancées ne coûtent plus une fortune|Spätere Stufen werden nicht mehr irre teuer|후반 스테이지가 더 이상 너무 비싸지 않아요|後半のステージが高すぎなくなったよ
Players online|Jugadores en línea|Jogadores online|Joueurs en ligne|Spieler online|접속 중인 플레이어|オンラインのプレイヤー
See how many lumberjacks are chopping right now|Mira cuántos leñadores están talando ahora|Veja quantos lenhadores estão cortando agora|Vois combien de bûcherons coupent en ce moment|Sieh, wie viele Holzfäller gerade hacken|지금 몇 명이 나무를 베고 있는지 봐요|今何人のきこりが切っているか見よう
Founder's Crown|Corona del Fundador|Coroa do Fundador|Couronne du Fondateur|Gründerkrone|창립자의 왕관|創設者の王冠
Leaderboards|Clasificaciones|Rankings|Classements|Bestenlisten|순위표|ランキング
`;

  const first = pick();
  if (first !== 'en') set(first, false);
})();
