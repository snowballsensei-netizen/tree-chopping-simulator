/* eggs.js — buy eggs with acorns, hatch pets that multiply production (TCS.eggs).
   Save: S.data.pets = { bunny|fox|dragon|phoenix: level 0..PET_MAX } (0 = not hatched), S.data.pet = id shown next to the lumberjack (null = best one).
   An egg costs D.EGG_COST acorns and rolls a pet by D.PETS[].chance. A new pet starts at level 1, a duplicate levels it up,
   a duplicate of a maxed pet refunds half the egg. The multiplier itself is S.petMult() (state.js).
   UI: egg button in #outfit-btns (key E) -> #eggs-panel (hatch button + the 3 pets, tap one to show it); hatch plays a centred egg-crack reveal.
   API: hatch() -> {id, level, isNew, refund} | null, open(), close(), toggle(), equip(id), roll(r) */
(function(){
  const TCS = window.TCS, bus = TCS.bus, D = TCS.data, U = TCS.util;
  const S = () => TCS.state;
  const byId = Object.fromEntries(D.PETS.concat(D.SHADOW_PETS || [], D.SKY_PETS || []).map(p => [p.id, p]));
  const LIST = () => S().petList ? S().petList() : D.PETS;   // the Shadow Realm hatches its own pets (D.SHADOW_PETS)
  const shadowDim = () => { try { return S().loaded && S().dim() === 2; } catch(e){ return false; } };
  const skyDim = () => { try { return S().loaded && S().dim() === 3; } catch(e){ return false; } };   // the Sky Isles hatch D.SKY_PETS

  /* ---------- logic ---------- */
  const pets = () => { const d = S().data; if (!d.pets || typeof d.pets !== 'object') d.pets = {}; return d.pets; };
  const level = id => pets()[id] || 0;
  const petMultOf = id => { const p = byId[id], l = level(id); return l > 0 ? p.mult + p.per * (l - 1) : 1; };
  function roll(r){
    if (r === undefined) r = Math.random();
    let acc = 0;
    const L = LIST();
    for (const p of L){ acc += p.chance; if (r < acc) return p.id; }
    return L[L.length - 1].id;
  }
  // the pet shown next to the lumberjack: the chosen one, else the rarest hatched
  function shownPet(){
    const d = S().data;
    const L = LIST();
    if (d.pet && level(d.pet) > 0 && L.some(p => p.id === d.pet)) return d.pet;
    for (let i = L.length - 1; i >= 0; i--) if (level(L[i].id) > 0) return L[i].id;
    return null;
  }
  function hatch(){
    const s = S();
    if (!s.loaded || s.data.acorns < D.EGG_COST) return null;
    s.data.acorns -= D.EGG_COST;
    const id = roll(), p = pets(), before = p[id] || 0;
    let refund = 0;
    if (before >= D.PET_MAX){ refund = Math.floor(D.EGG_COST / 2); s.data.acorns += refund; }
    else p[id] = before + 1;
    const res = { id, level: p[id], isNew: before === 0, refund };
    bus.emit('petHatch', res);
    try { s.save(); } catch(e){}
    return res;
  }
  function equip(id){
    if (!byId[id] || level(id) < 1 || !LIST().some(p => p.id === id)) return false;
    S().data.pet = id; show3d(); render();
    try { S().save(); } catch(e){}
    return true;
  }

  /* ---------- art ---------- */
  const INK = '#1b1b1b';
  const g = p => '<svg viewBox="0 0 40 40"><g stroke="' + INK + '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round">' + p + '</g></svg>';
  const eyes = (y, c) => '<circle cx="15" cy="' + y + '" r="2.2" fill="' + INK + '" stroke="none"/><circle cx="25" cy="' + y + '" r="2.2" fill="' + INK + '" stroke="none"/>' +
    (c ? '<circle cx="11" cy="' + (y + 4) + '" r="2" fill="#ff9fb0" stroke="none"/><circle cx="29" cy="' + (y + 4) + '" r="2" fill="#ff9fb0" stroke="none"/>' : '');
  const ART = {
    egg: g('<path d="M20 4c8 0 14 11 14 20a14 12 0 0 1-28 0C6 15 12 4 20 4z" fill="#fff6dc"/><path d="M11 21l4 3 5-4 5 4 4-3" fill="none" stroke-width="2"/><circle cx="15" cy="13" r="2.4" fill="#8fd3ff" stroke="none"/><circle cx="26" cy="15" r="3" fill="#ffb3c7" stroke="none"/><circle cx="22" cy="29" r="2.6" fill="#b5e87a" stroke="none"/>'),
    bunny: g('<path d="M13 19C10 10 11 3 14 3s5 7 4 16M27 19c3-9 2-16-1-16s-5 7-4 16" fill="#fff"/><path d="M14 17c-1-5 0-10 0-10M26 17c1-5 0-10 0-10" stroke="#ffb3c7" stroke-width="2.5"/><ellipse cx="20" cy="26" rx="12" ry="10" fill="#fff"/>' + eyes(25, 1) + '<path d="M18.5 29h3l-1.5 1.5z" fill="#ff7a9a" stroke-width="1.5"/>'),
    fox: g('<path d="M7 7l9 7-6 6zM33 7l-9 7 6 6z" fill="#ff8a2a"/><path d="M7 16c0-4 6-6 13-6s13 2 13 6c0 9-7 17-13 17S7 25 7 16z" fill="#ff8a2a"/><path d="M9 20c4 1 7 3 11 11 4-8 7-10 11-11-2 7-6 13-11 13S11 27 9 20z" fill="#fff"/>' + eyes(19) + '<circle cx="20" cy="29" r="2" fill="' + INK + '" stroke="none"/>'),
    dragon: g('<path d="M11 13L8 3l8 7M29 13l3-10-8 7" fill="#ffc83a"/><path d="M6 21c0-8 6-12 14-12s14 4 14 12-6 14-14 14S6 29 6 21z" fill="#5ccf6a"/><ellipse cx="20" cy="28" rx="8" ry="5" fill="#b8f08a"/>' + eyes(19) + '<circle cx="17" cy="27" r="1.2" fill="' + INK + '" stroke="none"/><circle cx="23" cy="27" r="1.2" fill="' + INK + '" stroke="none"/><path d="M4 15l-2-5 6 3M36 15l2-5-6 3" fill="#3fae52"/>'),
    phoenix: g('<path d="M20 2c3 4 1 6 4 8 2-3 5-4 7-3-3 2-2 5-5 7M20 2c-3 4-1 6-4 8-2-3-5-4-7-3 3 2 2 5 5 7" fill="#ffc83a"/><path d="M7 22c0-8 6-12 13-12s13 4 13 12-6 13-13 13S7 30 7 22z" fill="#ff5a3a"/>' +
      '<ellipse cx="20" cy="29" rx="7" ry="4.5" fill="#ffc83a" stroke-width="2"/>' + eyes(19) + '<path d="M17 23l3-2 3 2-3 4z" fill="#ff9a3a" stroke-width="2"/><path d="M5 17l-3-4 6 1M35 17l3-4-6 1" fill="#ff9a3a"/>'),
    griffin: g('<path d="M3 18c4-6 9-7 12-4-3 1-5 4-6 8zM37 18c-4-6-9-7-12-4 3 1 5 4 6 8z" fill="#ffc83a"/><path d="M8 24c0-7 5-11 12-11s12 4 12 11-5 12-12 12S8 31 8 24z" fill="#d9a05b"/>' +
      '<path d="M11 12l-2-9 9 5zM29 12l2-9-9 5z" fill="#fff6dc"/><path d="M10 19c0-7 4-11 10-11s10 4 10 11-4 9-10 9-10-2-10-9z" fill="#fff6dc"/>' + eyes(17) + '<path d="M16 21h8l-4 6z" fill="#ff9a2a"/>'),
    shadowEgg: g('<path d="M20 4c8 0 14 11 14 20a14 12 0 0 1-28 0C6 15 12 4 20 4z" fill="#3a2470"/><path d="M11 21l4 3 5-4 5 4 4-3" fill="none" stroke="#9ff3ff" stroke-width="2"/><circle cx="15" cy="13" r="2.4" fill="#9ff3ff" stroke="none"/><circle cx="26" cy="15" r="3" fill="#ff7ae0" stroke="none"/><circle cx="22" cy="29" r="2.6" fill="#b87bff" stroke="none"/>'),
    wisp: g('<path d="M20 5c-2 5-9 8-9 17a9 9 0 0 0 18 0c0-9-7-12-9-17z" fill="#9ff3ff"/><path d="M20 14c-1 3-5 5-5 9a5 5 0 0 0 10 0c0-4-4-6-5-9z" fill="#e6fdff" stroke="none"/>' + eyes(24)),
    voidcat: g('<path d="M8 6l8 8-7 4zM32 6l-8 8 7 4z" fill="#5b3a9e"/><path d="M6 21c0-7 6-10 14-10s14 3 14 10-6 13-14 13S6 28 6 21z" fill="#5b3a9e"/><circle cx="14" cy="20" r="3.2" fill="#7ef0ff" stroke-width="1.5"/><circle cx="26" cy="20" r="3.2" fill="#7ef0ff" stroke-width="1.5"/><path d="M14 18v4M26 18v4" stroke-width="1.5"/><path d="M18.5 26h3l-1.5 1.5z" fill="#ff7ae0" stroke-width="1.5"/>'),
    moonbat: g('<path d="M14 18C9 10 3 12 2 19c3-2 5-1 6 2 1-3 4-3 6-3zM26 18c5-8 11-6 12 1-3-2-5-1-6 2-1-3-4-3-6-3z" fill="#ff7ae0"/><path d="M13 11l-1-7 5 5M27 11l1-7-5 5" fill="#4a2a7a"/><ellipse cx="20" cy="21" rx="9" ry="10" fill="#4a2a7a"/>' + eyes(19) + '<path d="M17 25l1.5 2 1.5-2M20 25l1.5 2 1.5-2" fill="#fff" stroke-width="1.2"/>'),
    voidwyrm: g('<path d="M11 13L7 3l8 7M29 13l4-10-8 7" fill="#7ef0ff"/><path d="M6 21c0-8 6-12 14-12s14 4 14 12-6 14-14 14S6 29 6 21z" fill="#6a3fd0"/><ellipse cx="20" cy="28" rx="8" ry="5" fill="#b8a8ff"/><circle cx="15" cy="19" r="2.4" fill="#7ef0ff" stroke="none"/><circle cx="25" cy="19" r="2.4" fill="#7ef0ff" stroke="none"/><path d="M4 15l-2-5 6 3M36 15l2-5-6 3" fill="#ff7ae0"/>'),
    eclipse: g('<circle cx="20" cy="20" r="16" fill="#ffd23f"/><circle cx="20" cy="20" r="12" fill="#1e0838"/><path d="M8 14c-4-4-6-2-6 2 2-1 4 0 6 2zM32 14c4-4 6-2 6 2-2-1-4 0-6 2z" fill="#ffb020"/><circle cx="15" cy="19" r="2.4" fill="#ffd23f" stroke="none"/><circle cx="25" cy="19" r="2.4" fill="#ffd23f" stroke="none"/><path d="M17 25q3 2 6 0" fill="none" stroke="#ffd23f" stroke-width="1.8"/>'),
    skyEgg: g('<path d="M20 4c8 0 14 11 14 20a14 12 0 0 1-28 0C6 15 12 4 20 4z" fill="#bfe6ff"/><path d="M9 25c3-3 6-3 8 0 2-3 6-3 8 0 2-2 5-2 7 0" fill="none" stroke="#fff" stroke-width="3"/><circle cx="15" cy="14" r="3" fill="#fff" stroke="none"/><circle cx="25" cy="17" r="2.4" fill="#ffd23f" stroke="none"/><path d="M20 30l1.4 2.8 3 .4-2.2 2.1.5 3-2.7-1.4-2.7 1.4.5-3-2.2-2.1 3-.4z" fill="#ffd23f" stroke-width="1.4"/>'),
    cloudbunny: g('<path d="M13 18C10 9 11 3 14 3s5 7 4 15M27 18c3-9 2-15-1-15s-5 7-4 15" fill="#fff"/><path d="M14 16c-1-5 0-10 0-10M26 16c1-5 0-10 0-10" stroke="#9fd8ff" stroke-width="2.5"/><path d="M7 26a6 6 0 0 1 5-8 9 8 0 0 1 16 0 6 6 0 0 1 5 8 5 5 0 0 1-4 8H11a5 5 0 0 1-4-8z" fill="#fff"/>' + eyes(25, 1) + '<path d="M18.5 28.5h3l-1.5 1.5z" fill="#ff9ab8" stroke-width="1.5"/>'),
    kitebird: g('<path d="M20 3l13 15-13 15L7 18z" fill="#ff8a5c"/><path d="M20 3v30M7 18h26" stroke="#ffd23f" stroke-width="2"/><path d="M20 33c-2 3 1 4 0 6M20 33c3 2 4 0 6 2" fill="none" stroke-width="2"/>' + eyes(16) + '<path d="M18 20h4l-2 3z" fill="#ffd23f" stroke-width="1.5"/>'),
    griffchick: g('<path d="M5 20c3-6 7-7 10-4-3 1-4 4-5 7zM35 20c-3-6-7-7-10-4 3 1 4 4 5 7z" fill="#fff6dc"/><path d="M8 24c0-8 5-13 12-13s12 5 12 13-5 12-12 12S8 32 8 24z" fill="#ffd23f"/><path d="M15 9l2-5 3 4 3-4 2 5" fill="#ffb020" stroke-width="2"/>' + eyes(21) + '<path d="M17 25h6l-3 4z" fill="#ff8a2a" stroke-width="1.8"/>'),
    skywhale: g('<path d="M4 22c0-8 7-13 16-13 9 0 14 5 15 11l3-5c1 4 0 8-3 10 1 4-1 8-6 10H12C7 35 4 30 4 22z" fill="#5fb8ff"/><path d="M6 27c4 5 12 7 22 4" fill="none" stroke="#e6f6ff" stroke-width="3"/><circle cx="14" cy="21" r="2.2" fill="' + INK + '" stroke="none"/><path d="M17 6c-1-3 2-4 2-2M21 6c1-3 4-2 3 0" fill="none" stroke="#fff" stroke-width="2"/>'),
    sunsprite: g('<g stroke="none" fill="#ffd23f">' + [0, 45, 90, 135, 180, 225, 270, 315].map(a => '<path d="M20 1l2.5 6h-5z" transform="rotate(' + a + ' 20 20)"/>').join('') + '</g><circle cx="20" cy="20" r="11" fill="#ffb020"/><circle cx="20" cy="20" r="7.5" fill="#fff1b0" stroke="none"/><ellipse cx="20" cy="4" rx="8" ry="2.4" fill="none" stroke="#fff" stroke-width="2"/>' + eyes(19) + '<path d="M17 23q3 2 6 0" fill="none" stroke-width="1.8"/>'),
    lock: g('<rect x="9" y="18" width="22" height="16" rx="4" fill="#bbb"/><path d="M14 18v-4a6 6 0 0 1 12 0v4" fill="none"/>')
  };
  const eggArt = () => shadowDim() ? ART.shadowEgg : skyDim() ? ART.skyEgg : ART.egg;
  const uiIc = k => (TCS.ui && TCS.ui.ICONS && TCS.ui.ICONS[k]) || '';
  const xFmt = m => 'x' + (Math.round(m * 100) / 100);

  /* ---------- 3D pet next to the lumberjack ---------- */
  const M = TCS.model, THREE = window.THREE;
  function makePet(id){
    const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
    const P = (t, s, c, o) => M.part(t, s, c, Object.assign({ parent: body }, o));
    const eye = (x, y, z, r) => { [-1, 1].forEach(sd => { P('sphere', [r || 0.05, 10, 8], 0x1b1b1b, { pos: [sd * x, y, z], scale: [1, 1.3, 0.6], outline: false });
      P('sphere', [(r || 0.05) * 0.35, 6, 6], 0xffffff, { pos: [sd * x + 0.015, y + 0.03, z + 0.02], outline: false }); }); };
    let wings = null, tail = null;
    if (id === 'bunny'){
      P('sphere', [0.28, 18, 14], 0xffffff, { pos: [0, 0.26, 0], scale: [1, 0.9, 1.05] });
      P('sphere', [0.22, 18, 14], 0xffffff, { pos: [0, 0.58, 0.12] });
      [-1, 1].forEach(sd => { P('capsule', [0.06, 0.32], 0xffffff, { pos: [sd * 0.09, 0.9, 0.08], rot: [-0.15, 0, sd * -0.15] });
        P('capsule', [0.03, 0.22], 0xffb3c7, { pos: [sd * 0.09, 0.9, 0.125], rot: [-0.15, 0, sd * -0.15], outline: false }); });
      eye(0.08, 0.62, 0.31); P('sphere', [0.035, 8, 6], 0xff7a9a, { pos: [0, 0.55, 0.335], outline: false });
      tail = P('sphere', [0.1, 10, 8], 0xffffff, { pos: [0, 0.25, -0.3] });
    } else if (id === 'fox'){
      P('sphere', [0.27, 18, 14], 0xff8a2a, { pos: [0, 0.3, 0], scale: [0.9, 0.85, 1.25] });
      P('sphere', [0.17, 14, 10], 0xffffff, { pos: [0, 0.33, 0.2], scale: [1, 1, 0.8], outline: false });
      P('sphere', [0.23, 18, 14], 0xff8a2a, { pos: [0, 0.62, 0.2] });
      P('cone', [0.1, 0.22, 10], 0xffffff, { pos: [0, 0.56, 0.44], rot: [Math.PI / 2, 0, 0] });
      P('sphere', [0.035, 8, 6], 0x1b1b1b, { pos: [0, 0.57, 0.55], outline: false });
      [-1, 1].forEach(sd => P('cone', [0.08, 0.2, 4], 0xff8a2a, { pos: [sd * 0.13, 0.86, 0.17], rot: [0, 0, sd * -0.25] }));
      eye(0.09, 0.67, 0.39, 0.045);
      tail = new THREE.Group(); tail.position.set(0, 0.32, -0.3); body.add(tail);
      M.part('capsule', [0.11, 0.3], 0xff8a2a, { parent: tail, pos: [0, 0.12, -0.12], rot: [-0.9, 0, 0] });
      M.part('sphere', [0.1, 10, 8], 0xffffff, { parent: tail, pos: [0, 0.27, -0.28] });
    } else if (id === 'phoenix'){                       // mythic: flame-red bird with golden crest, wings and tail feathers
      P('sphere', [0.27, 18, 14], 0xff5a3a, { pos: [0, 0.36, 0], scale: [0.9, 1, 1.1] });
      P('sphere', [0.17, 14, 10], 0xffc83a, { pos: [0, 0.32, 0.14], scale: [1, 1.1, 0.7], outline: false });
      P('sphere', [0.21, 18, 14], 0xff5a3a, { pos: [0, 0.72, 0.12] });
      P('cone', [0.07, 0.18, 8], 0xffc83a, { pos: [0, 0.68, 0.36], rot: [Math.PI / 2, 0, 0] });
      [-0.25, 0, 0.25].forEach((a, k) => P('cone', [0.05, k === 1 ? 0.3 : 0.22, 6], k === 1 ? 0xffc83a : 0xff9a3a, { pos: [Math.sin(a) * 0.12, 0.95, 0.06 - Math.abs(a) * 0.1], rot: [-0.35, 0, -a * 1.6] }));
      eye(0.09, 0.78, 0.3, 0.045);
      wings = [-1, 1].map(sd => { const w = new THREE.Group(); w.position.set(sd * 0.18, 0.5, -0.02); body.add(w);
        M.part('box', [0.48, 0.03, 0.24, 0.02], 0xff9a3a, { parent: w, pos: [sd * 0.24, 0.05, 0], rot: [0, 0, sd * 0.35] });
        M.part('box', [0.28, 0.035, 0.18, 0.02], 0xffc83a, { parent: w, pos: [sd * 0.5, 0.15, -0.03], rot: [0, 0, sd * 0.6] }); w.userData.sd = sd; return w; });
      tail = new THREE.Group(); tail.position.set(0, 0.3, -0.25); body.add(tail);
      [-0.4, 0, 0.4].forEach((a, k) => M.part('cone', [0.06, 0.45, 6], k === 1 ? 0xffc83a : 0xff5a3a, { parent: tail, pos: [Math.sin(a) * 0.12, -0.05, -0.2], rot: [-Math.PI / 2 - 0.45, a, 0] }));
    } else if (id === 'griffin'){                       // secret: eagle head on a lion body, golden wings, tufted tail
      P('sphere', [0.28, 18, 14], 0xd9a05b, { pos: [0, 0.34, -0.02], scale: [0.95, 0.9, 1.2] });
      P('sphere', [0.17, 14, 10], 0xfff6dc, { pos: [0, 0.4, 0.17], scale: [1, 1.1, 0.7], outline: false });
      [-1, 1].forEach(sd => [0.14, -0.16].forEach(z => P('capsule', [0.055, 0.1], 0xd9a05b, { pos: [sd * 0.13, 0.1, z] })));
      P('sphere', [0.22, 18, 14], 0xfff6dc, { pos: [0, 0.72, 0.14] });
      P('cone', [0.075, 0.2, 8], 0xff9a2a, { pos: [0, 0.66, 0.4], rot: [Math.PI / 2 + 0.35, 0, 0] });
      [-1, 1].forEach(sd => P('cone', [0.05, 0.16, 6], 0xfff6dc, { pos: [sd * 0.12, 0.94, 0.08], rot: [-0.3, 0, sd * -0.45] }));
      eye(0.09, 0.78, 0.32, 0.045);
      wings = [-1, 1].map(sd => { const w = new THREE.Group(); w.position.set(sd * 0.18, 0.5, -0.04); body.add(w);
        M.part('box', [0.46, 0.035, 0.26, 0.02], 0xffc83a, { parent: w, pos: [sd * 0.23, 0.05, 0], rot: [0, 0, sd * 0.35] });
        M.part('box', [0.28, 0.035, 0.2, 0.02], 0xffe27a, { parent: w, pos: [sd * 0.48, 0.15, -0.03], rot: [0, 0, sd * 0.6] }); w.userData.sd = sd; return w; });
      tail = new THREE.Group(); tail.position.set(0, 0.32, -0.32); body.add(tail);
      M.part('capsule', [0.04, 0.3], 0xd9a05b, { parent: tail, pos: [0, 0.08, -0.12], rot: [-0.8, 0, 0] });
      M.part('sphere', [0.08, 10, 8], 0x9a6a32, { parent: tail, pos: [0, 0.2, -0.24] });
    } else if (id === 'wisp'){                          // shadow common: a glowing flame-shaped spirit that hovers
      const G = (c, k) => U.toon(c, { emissive: c, emissiveIntensity: k });
      P('sphere', [0.26, 18, 14], G(0x9ff3ff, 0.55), { pos: [0, 0.4, 0], scale: [1, 1.05, 1] });
      P('cone', [0.2, 0.42, 12], G(0x9ff3ff, 0.55), { pos: [0, 0.78, -0.02], rot: [-0.25, 0, 0] });
      P('sphere', [0.15, 14, 10], G(0xe6fdff, 0.8), { pos: [0, 0.38, 0.14], outline: false });
      eye(0.09, 0.48, 0.24, 0.045);
      wings = [];
    } else if (id === 'voidcat'){                       // shadow rare: purple cat with glowing cyan eyes
      P('sphere', [0.27, 18, 14], 0x5b3a9e, { pos: [0, 0.3, 0], scale: [0.9, 0.85, 1.2] });
      P('sphere', [0.23, 18, 14], 0x5b3a9e, { pos: [0, 0.62, 0.18] });
      [-1, 1].forEach(sd => { P('cone', [0.08, 0.18, 4], 0x5b3a9e, { pos: [sd * 0.13, 0.86, 0.15], rot: [0, 0, sd * -0.2] });
        P('sphere', [0.055, 10, 8], U.toon(0x7ef0ff, { emissive: 0x7ef0ff, emissiveIntensity: 0.9 }), { pos: [sd * 0.09, 0.66, 0.38], scale: [1, 1.3, 0.6], outline: false }); });
      P('sphere', [0.03, 8, 6], 0xff7ae0, { pos: [0, 0.58, 0.41], outline: false });
      tail = new THREE.Group(); tail.position.set(0, 0.32, -0.28); body.add(tail);
      M.part('capsule', [0.05, 0.38], 0x5b3a9e, { parent: tail, pos: [0, 0.18, -0.08], rot: [-0.4, 0, 0] });
      M.part('sphere', [0.06, 10, 8], U.toon(0xff7ae0, { emissive: 0xff7ae0, emissiveIntensity: 0.6 }), { parent: tail, pos: [0, 0.4, -0.16] });
    } else if (id === 'moonbat'){                       // shadow legendary: round bat, pink glowing wings
      P('sphere', [0.27, 18, 14], 0x4a2a7a, { pos: [0, 0.5, 0], scale: [1, 1.05, 0.95] });
      P('sphere', [0.16, 14, 10], 0x8a6ad0, { pos: [0, 0.45, 0.16], scale: [1, 1.1, 0.6], outline: false });
      [-1, 1].forEach(sd => P('cone', [0.07, 0.2, 4], 0x4a2a7a, { pos: [sd * 0.13, 0.8, 0.02], rot: [0, 0, sd * -0.3] }));
      eye(0.09, 0.56, 0.24, 0.045);
      [-1, 1].forEach(sd => P('cone', [0.02, 0.06, 4], 0xffffff, { pos: [sd * 0.04, 0.42, 0.26], rot: [Math.PI, 0, 0], outline: false }));
      wings = [-1, 1].map(sd => { const w = new THREE.Group(); w.position.set(sd * 0.2, 0.55, -0.02); body.add(w);
        M.part('box', [0.5, 0.03, 0.3, 0.02], U.toon(0xff7ae0, { emissive: 0xff7ae0, emissiveIntensity: 0.35 }), { parent: w, pos: [sd * 0.26, 0.04, 0], rot: [0, 0, sd * 0.25] });
        M.part('cone', [0.08, 0.16, 4], 0x4a2a7a, { parent: w, pos: [sd * 0.5, 0.1, 0], rot: [0, 0, sd * -1.2] }); w.userData.sd = sd; return w; });
    } else if (id === 'voidwyrm'){                      // shadow mythic: violet dragon with cyan crystal horns and spines
      const cy = U.toon(0x7ef0ff, { emissive: 0x7ef0ff, emissiveIntensity: 0.7 });
      P('sphere', [0.3, 18, 14], 0x6a3fd0, { pos: [0, 0.34, 0], scale: [0.95, 0.9, 1.15] });
      P('sphere', [0.2, 14, 10], 0xb8a8ff, { pos: [0, 0.3, 0.17], scale: [1, 1.1, 0.7], outline: false });
      P('sphere', [0.25, 18, 14], 0x6a3fd0, { pos: [0, 0.7, 0.18] });
      P('sphere', [0.13, 12, 10], 0x6a3fd0, { pos: [0, 0.63, 0.38], scale: [1.1, 0.8, 1] });
      [-1, 1].forEach(sd => { P('cone', [0.05, 0.24, 6], cy, { pos: [sd * 0.12, 0.98, 0.1], rot: [-0.4, 0, sd * -0.3] });
        P('sphere', [0.055, 10, 8], cy, { pos: [sd * 0.1, 0.77, 0.4], scale: [1, 1.3, 0.6], outline: false }); });
      [0.15, -0.05, -0.25].forEach(z => P('cone', [0.05, 0.14, 4], cy, { pos: [0, 0.62 + z * 0.3, z], rot: [-0.3, 0, 0] }));
      wings = [-1, 1].map(sd => { const w = new THREE.Group(); w.position.set(sd * 0.2, 0.5, -0.05); body.add(w);
        M.part('box', [0.46, 0.03, 0.28, 0.02], U.toon(0xff7ae0, { emissive: 0xff7ae0, emissiveIntensity: 0.3 }), { parent: w, pos: [sd * 0.22, 0.05, 0], rot: [0, 0, sd * 0.3] }); w.userData.sd = sd; return w; });
      tail = new THREE.Group(); tail.position.set(0, 0.26, -0.3); body.add(tail);
      M.part('cone', [0.1, 0.42, 8], 0x6a3fd0, { parent: tail, pos: [0, 0, -0.18], rot: [-Math.PI / 2 - 0.3, 0, 0] });
      M.part('cone', [0.07, 0.16, 4], cy, { parent: tail, pos: [0, 0.08, -0.4], rot: [-0.3, 0, 0] });
    } else if (id === 'eclipse'){                       // shadow secret: a dark orb inside a golden corona ring, golden wings
      const gold = U.toon(0xffd23f, { emissive: 0xffb020, emissiveIntensity: 0.6 });
      P('sphere', [0.27, 20, 16], 0x2a1050, { pos: [0, 0.5, 0] });
      P('torus', [0.36, 0.045, 10, 36], gold, { pos: [0, 0.5, 0] });
      [-1, 1].forEach(sd => P('sphere', [0.06, 10, 8], gold, { pos: [sd * 0.1, 0.56, 0.24], scale: [1, 1.3, 0.6], outline: false }));
      for (let k = 0; k < 8; k++){ const a = k / 8 * Math.PI * 2; P('cone', [0.04, 0.14, 4], gold, { pos: [Math.cos(a) * 0.45, 0.5 + Math.sin(a) * 0.45, 0], rot: [0, 0, a - Math.PI / 2], outline: false }); }
      wings = [-1, 1].map(sd => { const w = new THREE.Group(); w.position.set(sd * 0.3, 0.5, -0.06); body.add(w);
        M.part('box', [0.46, 0.035, 0.26, 0.02], gold, { parent: w, pos: [sd * 0.23, 0.05, 0], rot: [0, 0, sd * 0.35] });
        M.part('box', [0.28, 0.035, 0.2, 0.02], U.toon(0xb87bff, { emissive: 0xb87bff, emissiveIntensity: 0.4 }), { parent: w, pos: [sd * 0.48, 0.15, -0.03], rot: [0, 0, sd * 0.6] }); w.userData.sd = sd; return w; });
    } else if (id === 'cloudbunny'){                    // sky common: a white bunny sitting in a little cloud
      const cl = U.toon(0xffffff, { emissive: 0xdff2ff, emissiveIntensity: 0.25 });
      [[0, 0.16, 0, 0.26], [0.22, 0.12, 0.04, 0.18], [-0.22, 0.12, 0.02, 0.19], [0.08, 0.14, -0.2, 0.18]].forEach(([x, y, z, r]) => P('sphere', [r, 14, 10], cl, { pos: [x, y, z], scale: [1, 0.75, 1] }));
      P('sphere', [0.22, 18, 14], 0xffffff, { pos: [0, 0.45, 0.04] });
      P('sphere', [0.19, 18, 14], 0xffffff, { pos: [0, 0.7, 0.12] });
      [-1, 1].forEach(sd => { P('capsule', [0.055, 0.3], 0xffffff, { pos: [sd * 0.08, 0.98, 0.08], rot: [-0.15, 0, sd * -0.15] });
        P('capsule', [0.028, 0.2], 0x9fd8ff, { pos: [sd * 0.08, 0.98, 0.12], rot: [-0.15, 0, sd * -0.15], outline: false }); });
      eye(0.07, 0.74, 0.28); P('sphere', [0.03, 8, 6], 0xff9ab8, { pos: [0, 0.67, 0.305], outline: false });
      wings = [];
    } else if (id === 'kitebird'){                      // sky rare: a diamond kite with a bird face and a ribbon tail
      const kite = new THREE.Group(); kite.position.set(0, 0.55, 0); kite.scale.set(0.85, 1.2, 1); body.add(kite);
      M.part('box', [0.48, 0.48, 0.1, 0.03], 0xff8a5c, { parent: kite, rot: [0, 0, Math.PI / 4] });
      P('box', [0.04, 0.82, 0.05], 0xffd23f, { pos: [0, 0.55, 0.11], outline: false });
      P('box', [0.62, 0.04, 0.05], 0xffd23f, { pos: [0, 0.6, 0.11], outline: false });
      eye(0.08, 0.66, 0.14, 0.04);
      P('cone', [0.04, 0.1, 6], 0xffd23f, { pos: [0, 0.55, 0.16], rot: [Math.PI / 2, 0, 0], outline: false });
      tail = new THREE.Group(); tail.position.set(0, 0.12, -0.02); body.add(tail);
      [0x5fb8ff, 0xffd23f, 0xff5f8f].forEach((c, k) => M.part('box', [0.14, 0.05, 0.03], c, { parent: tail, pos: [Math.sin(k) * 0.06, -k * 0.13, 0], rot: [0, 0, k * 0.6] }));
      wings = [-1, 1].map(sd => { const w = new THREE.Group(); w.position.set(sd * 0.26, 0.6, 0); body.add(w);
        M.part('box', [0.26, 0.03, 0.14, 0.02], 0x5fb8ff, { parent: w, pos: [sd * 0.12, 0, 0], rot: [0, 0, sd * 0.2] }); w.userData.sd = sd; return w; });
    } else if (id === 'griffchick'){                    // sky legendary: a round golden chick with white wings and a tiny crest
      P('sphere', [0.3, 18, 14], 0xffd23f, { pos: [0, 0.4, 0], scale: [1, 0.95, 1] });
      P('sphere', [0.18, 14, 10], 0xfff1b0, { pos: [0, 0.36, 0.17], scale: [1, 1.1, 0.6], outline: false });
      [-0.08, 0, 0.08].forEach((x, k) => P('cone', [0.04, 0.14 + (k === 1 ? 0.04 : 0), 5], 0xffb020, { pos: [x, 0.74, 0.04], rot: [-0.3, 0, x * -3] }));
      eye(0.1, 0.48, 0.26, 0.05);
      P('cone', [0.06, 0.13, 6], 0xff8a2a, { pos: [0, 0.4, 0.31], rot: [Math.PI / 2, 0, 0], outline: false });
      wings = [-1, 1].map(sd => { const w = new THREE.Group(); w.position.set(sd * 0.26, 0.45, -0.04); body.add(w);
        M.part('box', [0.36, 0.035, 0.22, 0.02], 0xfff6dc, { parent: w, pos: [sd * 0.17, 0.04, 0], rot: [0, 0, sd * 0.35] });
        M.part('box', [0.2, 0.035, 0.16, 0.02], 0xffffff, { parent: w, pos: [sd * 0.36, 0.12, -0.02], rot: [0, 0, sd * 0.6] }); w.userData.sd = sd; return w; });
    } else if (id === 'skywhale'){                      // sky mythic: a little blue whale that swims through the air, with a cloud spout
      P('sphere', [0.3, 18, 14], 0x5fb8ff, { pos: [0, 0.48, 0], scale: [1, 0.85, 1.35] });
      P('sphere', [0.24, 16, 12], 0xe6f6ff, { pos: [0, 0.4, 0.06], scale: [1, 0.6, 1.25], outline: false });
      eye(0.2, 0.52, 0.22, 0.04);
      tail = new THREE.Group(); tail.position.set(0, 0.5, -0.38); body.add(tail);
      [-1, 1].forEach(sd => M.part('box', [0.24, 0.04, 0.14, 0.02], 0x5fb8ff, { parent: tail, pos: [sd * 0.1, 0.03, -0.08], rot: [0, sd * 0.5, sd * 0.25] }));
      const cl = U.toon(0xffffff, { emissive: 0xdff2ff, emissiveIntensity: 0.3 });
      [[0, 0.86, 0.05, 0.08], [0.07, 0.95, 0.05, 0.06], [-0.07, 0.95, 0.05, 0.06]].forEach(([x, y, z, r]) => P('sphere', [r, 10, 8], cl, { pos: [x, y, z], outline: false }));
      wings = [-1, 1].map(sd => { const w = new THREE.Group(); w.position.set(sd * 0.27, 0.4, 0.08); body.add(w);
        M.part('box', [0.22, 0.03, 0.12, 0.02], 0x4aa0e8, { parent: w, pos: [sd * 0.1, 0, 0], rot: [0, 0, sd * -0.3] }); w.userData.sd = sd; return w; });
    } else if (id === 'sunsprite'){                     // sky secret: a smiling little sun with rays, a white halo and golden wings
      const sun = U.toon(0xffb020, { emissive: 0xffa000, emissiveIntensity: 0.6 }), core = U.toon(0xfff1b0, { emissive: 0xffe080, emissiveIntensity: 0.7 });
      P('sphere', [0.25, 20, 16], sun, { pos: [0, 0.5, 0] });
      P('sphere', [0.17, 16, 12], core, { pos: [0, 0.5, 0.1], scale: [1, 1, 0.6], outline: false });
      for (let k = 0; k < 10; k++){ const a = k / 10 * Math.PI * 2; P('cone', [0.05, 0.16, 4], sun, { pos: [Math.cos(a) * 0.34, 0.5 + Math.sin(a) * 0.34, 0], rot: [0, 0, a - Math.PI / 2], outline: false }); }
      P('torus', [0.2, 0.03, 8, 28], U.toon(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.6 }), { pos: [0, 0.92, 0], rot: [Math.PI / 2, 0, 0], outline: false });
      eye(0.08, 0.54, 0.24, 0.04);
      wings = [-1, 1].map(sd => { const w = new THREE.Group(); w.position.set(sd * 0.3, 0.5, -0.06); body.add(w);
        M.part('box', [0.42, 0.035, 0.24, 0.02], U.toon(0xffd23f, { emissive: 0xffb020, emissiveIntensity: 0.5 }), { parent: w, pos: [sd * 0.21, 0.05, 0], rot: [0, 0, sd * 0.35] });
        M.part('box', [0.24, 0.035, 0.18, 0.02], U.toon(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.3 }), { parent: w, pos: [sd * 0.44, 0.15, -0.03], rot: [0, 0, sd * 0.6] }); w.userData.sd = sd; return w; });
    } else {
      P('sphere', [0.3, 18, 14], 0x5ccf6a, { pos: [0, 0.34, 0], scale: [0.95, 0.9, 1.15] });
      P('sphere', [0.2, 14, 10], 0xb8f08a, { pos: [0, 0.3, 0.17], scale: [1, 1.1, 0.7], outline: false });
      P('sphere', [0.25, 18, 14], 0x5ccf6a, { pos: [0, 0.7, 0.18] });
      P('sphere', [0.13, 12, 10], 0x5ccf6a, { pos: [0, 0.63, 0.38], scale: [1.1, 0.8, 1] });
      [-1, 1].forEach(sd => { P('cone', [0.05, 0.18, 8], 0xffc83a, { pos: [sd * 0.12, 0.95, 0.12], rot: [-0.4, 0, sd * -0.3] });
        P('sphere', [0.02, 6, 6], 0x1b1b1b, { pos: [sd * 0.05, 0.66, 0.5], outline: false }); });
      eye(0.1, 0.76, 0.39, 0.05);
      wings = [-1, 1].map(sd => { const w = new THREE.Group(); w.position.set(sd * 0.2, 0.5, -0.05); body.add(w);
        M.part('box', [0.42, 0.03, 0.26, 0.02], 0x3fae52, { parent: w, pos: [sd * 0.2, 0.05, 0], rot: [0, 0, sd * 0.3] }); w.userData.sd = sd; return w; });
      tail = new THREE.Group(); tail.position.set(0, 0.26, -0.3); body.add(tail);
      M.part('cone', [0.1, 0.4, 8], 0x5ccf6a, { parent: tail, pos: [0, 0, -0.18], rot: [-Math.PI / 2 - 0.3, 0, 0] });
      M.part('cone', [0.06, 0.12, 4], 0xffc83a, { parent: tail, pos: [0, 0.08, -0.38], rot: [-0.3, 0, 0] });
    }
    try { root.add(U.blobShadow(0.32, 0.25)); } catch(e){}
    return { root, body, wings, tail, id, t: Math.random() * 6, pop: 0 };
  }
  let pet3d = null;
  function show3d(){
    const sc = TCS.scene; if (!sc || !sc.lumberjack) return;
    const id = S().loaded ? shownPet() : null;
    if (pet3d && pet3d.id === id) return;
    if (pet3d){ sc.lumberjack.root.remove(pet3d.root); try { U.forgetOutlines(pet3d.root); } catch(e){} pet3d = null; }
    if (!id) return;
    pet3d = makePet(id);
    pet3d.root.position.set(-0.9, 0, -0.9);           // lumberjack-local: at his side, on the screen-left of him
    pet3d.root.scale.setScalar(0.001);
    sc.lumberjack.root.add(pet3d.root);
  }
  function update3d(dt){
    const p = pet3d; if (!p) return;
    p.t += dt; p.pop = Math.min(1, p.pop + dt * 2.5);
    const k = p.pop < 1 ? U.ease.outBack(p.pop) : 1;
    p.root.scale.setScalar(Math.max(0.001, k * 1.15));
    if (p.wings){                                        // dragon hovers and flaps
      p.body.position.y = 0.25 + Math.sin(p.t * 3) * 0.08;
      p.wings.forEach(w => { w.rotation.z = w.userData.sd * Math.sin(p.t * 12) * 0.5; });
    } else {                                             // little hops
      const h = Math.max(0, Math.sin(p.t * 4.5));
      p.body.position.y = h * h * 0.14;
      p.body.scale.set(1 + (1 - h) * 0.06, 1 - (1 - h) * 0.06, 1);
    }
    if (p.tail) p.tail.rotation.y = Math.sin(p.t * 6) * 0.4;
    // stand on the screen-left of the lumberjack (camera-relative, so it never hides behind him) and face the camera
    const par = p.root.parent, cam = TCS.scene.camera;
    if (par && cam){
      par.getWorldPosition(tmpA); cam.getWorldDirection(tmpB); tmpB.y = 0; tmpB.normalize();   // ground-plane view direction
      tmpC.set(-tmpB.z, 0, tmpB.x);                                                            // screen-right on the ground (y-up)
      tmpA.addScaledVector(tmpC, -1.3).addScaledVector(tmpB, -0.35); tmpA.y = par.getWorldPosition(tmpD).y;
      p.root.position.copy(par.worldToLocal(tmpA));
      par.worldToLocal(camLocal.copy(cam.position));
      p.root.rotation.y = Math.atan2(camLocal.x - p.root.position.x, camLocal.z - p.root.position.z) - 0.3;
    }
  }
  const camLocal = new THREE.Vector3(), tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3(), tmpD = new THREE.Vector3();

  /* ---------- UI ---------- */
  let btn = null, panel = null, reveal = null;
  function ensureBtn(){
    if (btn && btn.isConnected) return btn;
    const box = document.getElementById('outfit-btns'); if (!box) return null;
    btn = document.createElement('button');
    btn.className = 'outfit-btn eggs-btn'; btn.title = 'Eggs (E)';
    btn.innerHTML = ART.egg;
    btn.addEventListener('pointerdown', e => e.stopPropagation());
    btn.addEventListener('click', e => { e.stopPropagation(); toggle(); });
    const qb = box.querySelector('.quests-btn');
    if (qb && qb.nextSibling) box.insertBefore(btn, qb.nextSibling); else box.appendChild(btn);
    return btn;
  }
  function render(){
    if (!panel) return;
    const s = S(), d = s.data, can = d.acorns >= D.EGG_COST, shown = shownPet();
    panel.innerHTML =
      '<div class="eg-top"><span class="eg-egg">' + eggArt() + '</span>' +
      '<button class="eg-hatch' + (can ? '' : ' off') + '"><span class="outlined outlined-sm">HATCH</span><span class="eg-cost"><i>' + uiIc('acorn') + '</i>' + D.EGG_COST + '</span></button>' +
      '<span class="eg-have"><i>' + uiIc('acorn') + '</i>' + U.fmt(Math.floor(d.acorns)) + '</span></div>' +
      LIST().filter(p => !p.secret || level(p.id) > 0).map(p => {          // secret pets stay invisible until hatched

        const l = level(p.id), has = l > 0;
        return '<div class="eg-pet' + (has ? ' has' : '') + (shown === p.id ? ' on' : '') + '" data-id="' + p.id + '" style="--rc:' + p.color + '">' +
          '<span class="eg-ic">' + (has ? ART[p.id] : ART.lock) + '</span>' +
          '<span class="eg-mid"><span class="eg-name">' + (has ? p.name : '???') + (has ? ' <small>Lv ' + l + (l >= D.PET_MAX ? ' MAX' : '') + '</small>' : '') + '</span>' +
          '<span class="eg-rar">' + p.rarity + ' · ' + (Math.round(p.chance * 1000) / 10) + '%</span></span>' +
          '<span class="eg-mult outlined outlined-sm">' + xFmt(has ? petMultOf(p.id) : p.mult) + '</span></div>';
      }).join('') +
      '<div class="eg-foot">Pets boost all logs <b>' + xFmt(s.petMult()) + '</b></div>';
  }
  function onTap(e){
    e.stopPropagation();
    if (e.target.closest('.eg-hatch')){
      if (reveal) return;
      const r = hatch();
      if (!r){ try { TCS.audio.play('denied'); } catch(err){} const b = panel.querySelector('.eg-hatch'); if (b){ b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake'); } return; }
      playReveal(r); render(); return;
    }
    const row = e.target.closest('.eg-pet.has'); if (row) equip(row.dataset.id);
  }
  function playReveal(r){
    const p = byId[r.id];
    reveal = document.createElement('div'); reveal.id = 'egg-reveal';
    if (p.rarity === 'Mythic') reveal.classList.add('mythic');
    if (p.secret) reveal.classList.add('secret');
    reveal.innerHTML = '<div class="er-glow" style="--rc:' + p.color + '"></div><div class="er-egg">' + eggArt() + '</div>' +
      '<div class="er-pet">' + ART[r.id] + '</div>' +
      (p.secret ? '<div class="er-secret outlined">SECRET!</div>' : '') + '<div class="er-txt"><div class="er-name outlined" style="color:' + p.color + '">' + p.name + '</div>' +
      '<div class="er-sub outlined outlined-sm">' + (r.refund ? 'Max level · +' + r.refund + ' acorns back' : r.isNew ? (p.secret ? 'SECRET! ' : 'NEW! ') + p.rarity + ' · ' + xFmt(petMultOf(r.id)) + ' logs' : 'Level ' + r.level + '! ' + xFmt(petMultOf(r.id)) + ' logs') + '</div></div>';
    reveal.addEventListener('pointerdown', e => e.stopPropagation());
    reveal.addEventListener('click', e => { e.stopPropagation(); if (reveal && reveal.classList.contains('done')) endReveal(); });
    (document.getElementById('ui-layer') || document.body).appendChild(reveal);
    try { TCS.audio.play('click'); } catch(e){}
    setTimeout(() => { try { TCS.audio.play('click'); } catch(e){} }, 450);
    setTimeout(() => { if (!reveal) return; reveal.classList.add('open'); try { TCS.audio.play(p.chance < 0.1 ? 'achievement' : 'buy'); } catch(e){}
      if (r.isNew && !S().data.pet || p.chance < 0.1) S().data.pet = r.id;
      show3d(); if (pet3d && pet3d.id === r.id) pet3d.pop = 0; render(); }, 1300);
    setTimeout(() => { if (reveal) reveal.classList.add('done'); }, 1900);
    setTimeout(endReveal, 4200);
  }
  function endReveal(){ if (reveal){ reveal.remove(); reveal = null; } }
  function canShow(){
    const s = S();
    return s && s.loaded && !TCS.duel && !(TCS.friends && TCS.friends.live) && !window.__fxCine && TCS.scene && TCS.scene.mode === 'play' &&
      (!TCS.menu || !TCS.menu.screen) && !!document.getElementById('hud') && getComputedStyle(document.getElementById('hud')).display !== 'none';
  }
  function open(){
    if (!canShow()) return false;
    try { if (TCS.friends && TCS.friends.close) TCS.friends.close(); } catch(e){}
    try { if (TCS.quests && TCS.quests.close) TCS.quests.close(); } catch(e){}
    if (!panel){
      panel = document.createElement('div'); panel.id = 'eggs-panel'; panel.className = 'card-panel';
      panel.addEventListener('pointerdown', e => e.stopPropagation());
      panel.addEventListener('click', onTap);
      (document.getElementById('ui-layer') || document.body).appendChild(panel);
    }
    render(); return true;
  }
  function close(){ if (panel){ panel.remove(); panel = null; } }
  function toggle(){ return panel ? (close(), false) : open(); }

  document.addEventListener('keydown', e => {
    if (panel && (e.key === 'Escape' || e.code === 'Escape')){ e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
    if (e.code !== 'KeyE' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (!panel && !canShow()) return;
    e.preventDefault(); toggle();
  }, true);
  // the friends / quests panels share the bottom-left spot: opening one closes ours
  document.addEventListener('click', e => { if (panel && e.target.closest && e.target.closest('.friends-btn,.quests-btn')) close(); }, true);
  document.addEventListener('keydown', e => { if (panel && (e.code === 'KeyQ' || e.code === 'KeyF') && !(e.target && e.target.tagName === 'INPUT')) close(); }, true);

  let lastAcorns = -1;
  bus.on('load', () => { ensureBtn(); if (btn) btn.innerHTML = eggArt(); show3d(); });
  bus.on('gameStart', () => { ensureBtn(); show3d(); });
  bus.on('unload', () => { close(); endReveal(); show3d(); if (btn) btn.innerHTML = ART.egg; });
  bus.on('logout', () => { close(); endReveal(); show3d(); });
  bus.on('menuOpen', close);
  bus.on('rebirth', () => setTimeout(show3d, 0));
  bus.on('adminGrant', () => { show3d(); render(); });   // the admin may have given or taken a pet
  try { TCS.scene.onUpdate(update3d); } catch(e){ console.warn('eggs: no scene update hook', e); }
  setInterval(() => {
    ensureBtn();
    if (panel && !canShow()) close();
    const a = S().loaded ? Math.floor(S().data.acorns) : -1;
    if (btn) btn.classList.toggle('can', a >= D.EGG_COST);
    if (panel && a !== lastAcorns) render();
    lastAcorns = a;
  }, 500);

  TCS.eggs = { hatch, roll, equip, open, close, toggle, shownPet, petMult: id => petMultOf(id), ART,
    get panel(){ return panel; }, get btn(){ return ensureBtn(); }, get pet3d(){ return pet3d; } };
})();
