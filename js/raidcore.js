/* raidcore.js — the Elder Rootwarden boss raid: tuning, the shared fight timeline and the bot teammate model.
   Pure (no DOM / THREE), so every client builds the same fight from the same seed and tests/raid-sim.js can balance it in node.
   Fight (t = seconds after GO, FIGHT long):
     Heartknot: a glowing knot shows on the trunk for KNOT_ON s every KNOT_PERIOD s; a click ON it deals CRIT, any other chop 1.
     Root Slam: the boss winds up for SLAM_WARN s (red ring), then slams for SLAM_HIT s: a chop during the slam stuns you STUN s.
     Rune Ward: at each WARDS time the boss is shielded for WARD_LEN s (no damage) and every member gets a rune of their colour;
       RUNE_HITS clicks on your own rune breaks it. Each rune still whole when the ward ends heals the boss HEAL of its max HP.
     Enrage: the last ENRAGE s the knot shows shorter and slams come faster.
   Abilities: see ABIL. Boss HP = HP_PER x party size. Win = HP 0 before the timer runs out. */
(function(root){
  const CFG = {
    HP_PER: 1170, FIGHT: 90, INTRO: 5, CPS: 20,
    KNOT_PERIOD: 2.4, KNOT_ON: 1.4, KNOT_PERIOD_ENRAGE: 1.9, KNOT_ON_ENRAGE: 0.85, CRIT: 4, NPOS: 7,
    SLAM_FIRST: 9, SLAM_GAP: [10, 13], SLAM_GAP_ENRAGE: [6, 7.5], SLAM_WARN: 1.3, SLAM_HIT: 0.7, STUN: 2.5,
    WARDS: [31, 60], WARD_LEN: 7, RUNE_HITS: 6, HEAL: 0.08, ENRAGE: 25
  };
  function rng(seed){ let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  /* player abilities (keys 1 / 2 / 3), each on its own cooldown:
       heavy  - one big chop for dmg (double on the Heartknot)
       frenzy - for dur s every chop deals mult x
       shield - for dur s a Root Slam can't stun you, and during a Rune Ward your rune breaks in runeHits clicks */
  const ABIL = {
    heavy: { key: '1', name: 'HEAVY CHOP', cd: 8, dmg: 30 },
    frenzy: { key: '2', name: 'FRENZY', cd: 24, dur: 6, mult: 2 },
    shield: { key: '3', name: 'BARK SHIELD', cd: 18, dur: 4, runeHits: 2 }
  };
  const enraged = t => t >= CFG.FIGHT - CFG.ENRAGE;

  function timeline(seed){
    const r = rng(seed), knots = [], slams = [];
    const wards = CFG.WARDS.map(t => ({ t, end: t + CFG.WARD_LEN }));
    const clash = (a, b) => wards.some(w => b > w.t - 0.3 && a < w.end + 0.3);
    let t = 1.0, last = -1;
    while (t < CFG.FIGHT){
      const on = enraged(t) ? CFG.KNOT_ON_ENRAGE : CFG.KNOT_ON;
      let pos = Math.floor(r() * CFG.NPOS); if (pos === last) pos = (pos + 1 + Math.floor(r() * (CFG.NPOS - 1))) % CFG.NPOS;
      if (!clash(t, t + on)){ knots.push({ t, end: t + on, pos }); last = pos; }
      t += enraged(t) ? CFG.KNOT_PERIOD_ENRAGE : CFG.KNOT_PERIOD;
    }
    t = CFG.SLAM_FIRST;
    while (t < CFG.FIGHT - 2){
      const end = t + CFG.SLAM_WARN + CFG.SLAM_HIT, w = wards.find(x => end > x.t - 1 && t < x.end + 1);
      if (w){ t = w.end + 2.5; continue; }
      slams.push({ t, hit: t + CFG.SLAM_WARN, end });
      const g = enraged(t) ? CFG.SLAM_GAP_ENRAGE : CFG.SLAM_GAP;
      t += g[0] + (g[1] - g[0]) * r();
    }
    const runeSpots = [0, 1, 2, 3]; for (let i = 3; i > 0; i--){ const j = Math.floor(r() * (i + 1)); [runeSpots[i], runeSpots[j]] = [runeSpots[j], runeSpots[i]]; }
    return { seed, knots, slams, wards, runeSpots };
  }
  // what is happening at t: {knot, slam: {phase:'warn'|'hit', s}, ward (index or -1), enraged, over}
  function at(T, t){
    const knot = T.knots.find(k => t >= k.t && t < k.end) || null;
    const s = T.slams.find(x => t >= x.t && t < x.end) || null;
    const ward = T.wards.findIndex(w => t >= w.t && t < w.end);
    return { knot, slam: s ? { phase: t < s.hit ? 'warn' : 'hit', s } : null, ward, enraged: enraged(t), over: t >= CFG.FIGHT };
  }
  const maxHp = n => CFG.HP_PER * Math.max(1, n);
  // heal from wards already over: each member (bits = their broken-rune bitmask) whose rune survived heals HEAL x max HP
  function healAt(T, n, bitsList, t){
    let h = 0;
    T.wards.forEach((w, i) => { if (t >= w.end) bitsList.forEach(b => { if (!((b >> i) & 1)) h += CFG.HEAL * maxHp(n); }); });
    return h;
  }
  function bossLeft(T, n, dmgTotal, bitsList, t){ return Math.max(0, Math.min(maxHp(n), maxHp(n) - dmgTotal + healAt(T, n, bitsList, t))); }

  /* bot teammates (and the sim's players): skill 0..1 sets clicks/s, knot accuracy, slam discipline, rune success and reaction */
  function botModel(seed, skill){
    const r = rng(seed ^ 0x5eed);
    skill = Math.max(0, Math.min(1, skill));
    return { cps: 5 + 5 * skill + 1.5 * r(), acc: 0.4 + 0.45 * skill, disc: 0.55 + 0.4 * skill, rune: 0.72 + 0.26 * skill, react: 2.3 - 1.2 * skill, seed };
  }
  function botState(B){ return { dmg: 0, runes: 0, stunUntil: -1, carry: 0, slams: {}, wards: {}, r: rng(B.seed ^ 0xb07), chops: 0, crits: 0, stuns: 0,
    ready: { heavy: 3, frenzy: 6, shield: 0 }, frenzyUntil: -1, shieldUntil: -1, used: [] }; }
  const ready = (st, k, t) => t >= st.ready[k];
  function useAbility(st, k, t){ const a = ABIL[k]; st.ready[k] = t + a.cd; if (a.dur){ st[k + 'Until'] = t + a.dur; } st.used.push(k); }
  // advance one bot from t to t + dt; returns how many chops it made (for the swing animation); abilities used go to st.used
  function botStep(B, st, T, t, dt){
    const r = st.r, A = at(T, t);
    if (A.over || t < 0) return 0;
    if (A.ward >= 0){
      const w = T.wards[A.ward], k = A.ward;
      if (st.wards[k] == null){
        let hits = CFG.RUNE_HITS, at0 = w.t + B.react;
        if (ready(st, 'shield', at0) && r() < B.disc){ useAbility(st, 'shield', at0); hits = ABIL.shield.runeHits; }
        st.wards[k] = r() < B.rune || hits < CFG.RUNE_HITS ? at0 + hits / B.cps * (1 + r() * 0.5) : Infinity;
      }
      if (!((st.runes >> k) & 1) && t + dt >= st.wards[k] && st.wards[k] < w.end) st.runes |= 1 << k;
      return 0;
    }
    if (t < st.stunUntil) return 0;
    const shielded = () => t < st.shieldUntil;
    if (A.slam && A.slam.phase === 'warn' && ready(st, 'shield', t) && st.slams['s' + A.slam.s.t] == null){
      st.slams['s' + A.slam.s.t] = true;
      if (t - A.slam.s.t > B.react * 0.4 && r() < B.disc * 0.8) useAbility(st, 'shield', t);
    }
    if (ready(st, 'frenzy', t) && r() < dt * 1.5) useAbility(st, 'frenzy', t);
    const mult = t < st.frenzyUntil ? ABIL.frenzy.mult : 1;
    if (ready(st, 'heavy', t) && r() < dt * 1.2 && !(A.slam && A.slam.phase === 'hit' && !shielded())){
      useAbility(st, 'heavy', t);
      const crit = A.knot && r() < B.acc;
      st.dmg += ABIL.heavy.dmg * (crit ? 2 : 1); if (crit) st.crits++;
    }
    st.carry += B.cps * dt * (0.8 + 0.4 * r());
    let n = 0;
    while (st.carry >= 1){
      st.carry -= 1;
      if (A.slam && A.slam.phase === 'hit' && !shielded()){
        const id = A.slam.s.t;
        if (st.slams[id] == null) st.slams[id] = r() >= B.disc;   // true = keeps chopping into the slam
        if (!st.slams[id]) continue;
        st.stunUntil = t + CFG.STUN; st.stuns++; st.carry = 0; break;
      }
      const crit = A.knot && r() < B.acc;
      st.dmg += (crit ? CFG.CRIT : 1) * mult; st.chops++; if (crit) st.crits++; n++;
    }
    return n;
  }
  // a whole fight with n players of the given skills (tests/raid-sim.js): {won, t, left, dmg}
  function simulate(seed, skills, dt){
    dt = dt || 0.05;
    const T = timeline(seed), n = skills.length, Bs = skills.map((s, i) => botModel(seed * 31 + i * 977 + 1, s)), Ss = Bs.map(botState);
    for (let t = 0; t < CFG.FIGHT; t += dt){
      Bs.forEach((B, i) => botStep(B, Ss[i], T, t, dt));
      const left = bossLeft(T, n, Ss.reduce((a, s) => a + s.dmg, 0), Ss.map(s => s.runes), t + dt);
      if (left <= 0) return { won: true, t, left: 0, dmg: Ss.map(s => s.dmg) };
    }
    return { won: false, t: CFG.FIGHT, left: bossLeft(T, n, Ss.reduce((a, s) => a + s.dmg, 0), Ss.map(s => s.runes), CFG.FIGHT), dmg: Ss.map(s => s.dmg) };
  }

  const RC = { CFG, ABIL, ready, useAbility, rng, timeline, at, maxHp, healAt, bossLeft, botModel, botState, botStep, simulate, enraged };
  if (typeof module !== 'undefined' && module.exports) module.exports = RC;
  if (root && root.TCS) root.TCS.raidCore = RC;
})(typeof window !== 'undefined' ? window : null);
