/* world.js â€” per-stage environments. Every rebirth (state.data.speciesIndex, cycles after 8) moves the player to a new place:
   ground checker colours, sky/fog, light tint, decor props (merged per material, popped in per prop by a vertex-shader
   scale-bounce), ambient particles, and on the title screen a few idle workers and animals.
   API: TCS.world.setStage(i, {fade=true, banner=false}), TCS.world.stage, TCS.world.STAGES (local defs), TCS.world.drawCalls()
   Decor keeps clear of the tree, the lumberjack and every upgrades3d zone (see ZONES). */
(function(){
  const THREE = window.THREE;
  const TCS = window.TCS;
  const U = TCS.util, M = TCS.model, bus = TCS.bus, SC = TCS.scene;
  const PI = Math.PI;

  const NAMES = ['Oak Meadow', 'Birch Lake', 'Pine Mountains', 'Redwood Valley', 'Cherry Blossom Garden', 'Ice Spruce Tundra', 'Crystal Caverns', 'Golden Temple'];
  const stageName = i => { try { if (TCS.state && TCS.state.loaded && TCS.state.dim() === 2) return TCS.data.SHADOW_STAGES[i]; if (TCS.state && TCS.state.loaded && TCS.state.dim() === 3) return TCS.data.SKY_STAGES[i]; } catch(e){} try { const s = TCS.data.STAGES && TCS.data.STAGES[i]; if (s && s.name) return s.name; } catch(e){} return NAMES[i]; };
  const low = () => { try { return !!TCS.lowParticles || TCS.state.data.settings.graphics === 'low'; } catch(e){ return false; } };

  /* ---------- keep-out zones (upgrades3d layout + tree + lumberjack) ---------- */
  const ZONES = [[0, 0, 3.6], [-3, 0.35, 2.2], [-4.5, -1.3, 1.5], [-6, 2.5, 2.4], [0.7, 4.4, 3.0], [-6.8, -4.6, 2.4], [2.35, 1.1, 1.6],
    [3.2, 2.8, 1.3], [-5.3, 0.6, 1.3], [-4.7, 3.3, 1.3], [4.2, 2.0, 1.3], [-6.2, -1.2, 1.3], [-2.5, 4.6, 2.2], [4.2, -2.8, 1.9], [4.6, -4.1, 1.9], [5.0, -5.4, 1.9],
    [3.8, 0, 1.8], [-4.4, -2.9, 1.7], [-1.6, 2.2, 1.5], [2.95, -2.1, 1.5], [-0.8, -14, 6], [2.7, -4, 1.8], [3.4, -9.4, 3], [-20, -8.6, 3]];
  [270, 288, 252, 276, 282, 296, 262].forEach((d, k) => { const r = [5.4, 5.6, 5.6, 8.6, 7.2, 7.6, 7.2][k], a = d * PI / 180; ZONES.push([Math.cos(a) * r, Math.sin(a) * r, 1.4]); });
  function clear(x, z, r){
    for (const q of ZONES){ const dx = x - q[0], dz = z - q[1], rr = q[2] + r; if (dx * dx + dz * dz < rr * rr) return false; }
    if (z > -11.5 - r && z < -5.8 + r && x < 7 + r) return false;   // truck road + log flume band
    if (Math.hypot(x, z) < 4.2 + r) return false;                    // never crowd the tree
    return true;
  }

  /* ---------- seeded random ---------- */
  let seed = 1;
  const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const R = (a, b) => a + rnd() * (b - a);
  const pickOf = arr => arr[(rnd() * arr.length) | 0];

  /* ---------- geometry ---------- */
  const extra = new Map();
  function geo(type, size){
    if (type === 'oct'){ const k = 'oct' + size[0]; if (!extra.has(k)) extra.set(k, new THREE.OctahedronGeometry(size[0], 0)); extra.get(k).userData.shared = true; return extra.get(k); }
    if (type === 'disc'){ const k = 'disc' + size.join(); if (!extra.has(k)) extra.set(k, new THREE.CylinderGeometry(size[0], size[0], 0.04, size[1] || 40)); extra.get(k).userData.shared = true; return extra.get(k); }
    return M.geo(type, size);
  }

  /* ---------- prop builder: collects parts, merges them per material with a per-prop pop-in attribute ---------- */
  const _m = new THREE.Matrix4(), _l = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
  function Builder(){
    const parts = []; let prop = null;
    return {
      parts,
      // prop(x, z, rotY, scale, delay): subsequent part() calls are in this prop's local space
      prop(x, z, ry, s, delay, y){ prop = { m: new THREE.Matrix4().compose(_p.set(x, y || 0, z), _q.setFromEuler(_e.set(0, ry || 0, 0)), _s.set(s || 1, s || 1, s || 1)), o: [x, y || 0, z], d: delay || 0 }; return this; },
      part(type, size, color, o){
        o = o || {};
        const sc = o.scale == null ? [1, 1, 1] : typeof o.scale === 'number' ? [o.scale, o.scale, o.scale] : o.scale;
        _l.compose(_p.set(...(o.pos || [0, 0, 0])), _q.setFromEuler(_e.set(...(o.rot || [0, 0, 0]))), _s.set(sc[0], sc[1], sc[2]));
        parts.push({ g: geo(type, size), mat: new THREE.Matrix4().multiplyMatrices(prop.m, _l), key: color + '|' + (o.emissive || 0) + '|' + (o.ei || 0),
          color, emissive: o.emissive, ei: o.ei, outline: o.outline === false ? 0 : (o.outline || 0.06), o: prop.o, d: prop.d });
        return this;
      }
    };
  }
  const POP_GLSL = `#include <begin_vertex>
    float pk = clamp((uPopT - aPop.w) / 0.55, 0.0, 1.0);
    float pq = pk - 1.0; float pe = max(1.0 + 3.2 * pq * pq * pq + 2.2 * pq * pq, 0.0001);
    pe = max(pe * smoothstep(7.0, 11.0, distance(aPop.xz, cameraPosition.xz)), 0.0001); // props right beside the camera shrink away (title orbit)
    if (uIsle > 0.0){ vec2 pd = aPop.xz - vec2(-2.0, -1.0); float pa = atan(pd.y, pd.x); if (length(pd) > uIsle * (1.0 + 0.06 * sin(3.0 * pa + 1.0) + 0.04 * sin(7.0 * pa)) - 1.8) pe = 0.0001; }   // Sky Isles: nothing past the island's edge
    transformed = aPop.xyz + (transformed - aPop.xyz) * pe;`;
  // Sky Isles island (radius sized so its edge shows in the play camera; centre nudged left so the stage ponds stay on it).
  // ISLE.value = radius while in the Sky Isles, 0 elsewhere; isleEdge(angle) is the same wobble as the shader above
  const ISLE = { value: 0 }, ISLE_R = 16, ISLE_C = [-2, -1];
  const isleEdge = a => ISLE_R * (1 + 0.06 * Math.sin(3 * a + 1) + 0.04 * Math.sin(7 * a));
  const onIsle = (x, z, m) => { const dx = x - ISLE_C[0], dz = z - ISLE_C[1]; return Math.hypot(dx, dz) < isleEdge(Math.atan2(dz, dx)) - (m || 0); };
  function popPatch(mat, uni){
    mat.onBeforeCompile = sh => {
      sh.uniforms.uPopT = uni; sh.uniforms.uIsle = ISLE;
      sh.vertexShader = 'attribute vec4 aPop;\nuniform float uPopT;\nuniform float uIsle;\n' + sh.vertexShader.replace('#include <begin_vertex>', POP_GLSL);
    };
    mat.customProgramCacheKey = () => 'tcsPop';
    return mat;
  }
  function mergeList(list, hull){
    let nv = 0, ni = 0;
    for (const p of list){ nv += p.g.attributes.position.count; ni += p.g.index ? p.g.index.count : p.g.attributes.position.count; }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), pop = new Float32Array(nv * 4);
    const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    let vo = 0, io = 0; const v = new THREE.Vector3(), nm = new THREE.Matrix3(), hm = new THREE.Matrix4();
    for (const p of list){
      const ga = p.g.attributes.position, na = p.g.attributes.normal;
      const mat = hull ? hm.multiplyMatrices(p.mat, _l.makeScale(1 + p.outline, 1 + p.outline, 1 + p.outline)) : p.mat;
      nm.getNormalMatrix(mat);
      for (let i = 0; i < ga.count; i++){
        v.fromBufferAttribute(ga, i).applyMatrix4(mat); pos.set([v.x, v.y, v.z], (vo + i) * 3);
        v.fromBufferAttribute(na, i).applyMatrix3(nm).normalize(); nor.set([v.x, v.y, v.z], (vo + i) * 3);
        pop.set([p.o[0], p.o[1], p.o[2], p.d], (vo + i) * 4);
      }
      if (p.g.index){ const a = p.g.index.array; for (let i = 0; i < a.length; i++) idx[io++] = a[i] + vo; }
      else for (let i = 0; i < ga.count; i++) idx[io++] = vo + i;
      vo += ga.count;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('aPop', new THREE.BufferAttribute(pop, 4));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    return g;
  }
  function bake(b, uni){
    const root = new THREE.Group(); root.name = 'worldDecor';
    const byKey = new Map();
    for (const p of b.parts){ if (!byKey.has(p.key)) byKey.set(p.key, []); byKey.get(p.key).push(p); }
    for (const list of byKey.values()){
      const f = list[0];
      const mat = popPatch(U.toon(f.color, { emissive: f.emissive, emissiveIntensity: f.ei, nocache: true }), uni);
      const mesh = new THREE.Mesh(mergeList(list), mat); mesh.raycast = () => {}; mesh.matrixAutoUpdate = false; root.add(mesh);
    }
    const ol = b.parts.filter(p => p.outline > 0);
    if (ol.length){
      const om = popPatch(new THREE.MeshBasicMaterial({ color: 0x1b1b1b, side: THREE.BackSide }), uni);
      const h = new THREE.Mesh(mergeList(ol, true), om); h.userData.isOutline = true; h.raycast = () => {}; h.matrixAutoUpdate = false; root.add(h);
    }
    return root;
  }

  /* ---------- prop library (local space, base at y=0) ---------- */
  const C = { bark: 0x8a5a33, barkDk: 0x6b4226, rock: 0x9aa3a8, rockDk: 0x7c868c, wood: 0x9a5b2c, woodLt: 0xd9a066, white: 0xf7f7f7, dark: 0x3a3f47 };
  const P = {
    oak(b, lf){ lf = lf || [0x4fb83a, 0x3e9a2c, 0x5fc94a];
      b.part('cyl', [0.32, 0.46, 2.4, 8], C.bark, { pos: [0, 1.2, 0] });
      b.part('ico', [1.5, 1], lf[0], { pos: [0, 3.2, 0] }).part('ico', [1.1, 1], lf[1], { pos: [0.9, 2.7, 0.3] }).part('ico', [1.0, 1], lf[2], { pos: [-0.8, 2.9, -0.2] }); },
    birch(b){ b.part('cyl', [0.22, 0.28, 3.8, 8], 0xf1ede2, { pos: [0, 1.9, 0] });
      [[0.7, 0], [1.5, 2], [2.4, 4], [3.1, 1]].forEach(([y, a]) => b.part('box', [0.2, 0.08, 0.06], 0x3a3a3a, { pos: [Math.cos(a) * 0.24, y, Math.sin(a) * 0.24], rot: [0, -a, 0], outline: false }));
      b.part('ico', [1.05, 1], 0x9ad94a, { pos: [0, 4.0, 0], scale: [1, 1.25, 1] }).part('ico', [0.75, 1], 0x7cc23a, { pos: [0.5, 3.4, 0.3] }); },
    pine(b, c1, c2, cap){ c1 = c1 || 0x2f8f4e; c2 = c2 || 0x23703c;
      b.part('cyl', [0.25, 0.32, 1.4, 7], 0x7a4b2a, { pos: [0, 0.7, 0] });
      b.part('cone', [1.7, 2.0, 8], c2, { pos: [0, 2.0, 0] }).part('cone', [1.35, 1.8, 8], c1, { pos: [0, 3.1, 0] }).part('cone', [0.95, 1.6, 8], c2, { pos: [0, 4.1, 0] });
      if (cap) b.part('cone', [0.55, 0.8, 8], cap, { pos: [0, 4.65, 0], outline: false }); },
    redwood(b){ b.part('cyl', [0.45, 0.65, 6.5, 9], 0xa8452a, { pos: [0, 3.25, 0] });
      b.part('cone', [1.9, 2.4, 8], 0x2f7d2d, { pos: [0, 5.2, 0] }).part('cone', [1.5, 2.2, 8], 0x3f9b3a, { pos: [0, 6.6, 0] }).part('cone', [1.0, 1.8, 8], 0x2f7d2d, { pos: [0, 7.9, 0] }); },
    giant(b, h){ h = h || 34; b.part('cyl', [1.7, 2.3, h, 12], 0x9a3f26, { pos: [0, h / 2, 0], outline: 0.02 });
      b.part('cyl', [0.5, 0.9, 2.2, 7], 0x7d311d, { pos: [2.1, 0.5, 0.3], rot: [0, 0, 1.0], outline: 0.04 }).part('cyl', [0.5, 0.9, 2.2, 7], 0x7d311d, { pos: [-1.9, 0.5, -0.6], rot: [0.3, 0, -1.0], outline: 0.04 });
      b.part('box', [0.35, 6, 0.2], 0x7d311d, { pos: [0, 8, 2.1], outline: false }).part('box', [0.3, 5, 0.2], 0x7d311d, { pos: [1.3, 14, 1.7], rot: [0, 0.6, 0], outline: false }); },
    cherry(b){ b.part('cyl', [0.28, 0.4, 2.3, 8], 0x5e3a35, { pos: [0, 1.15, 0], rot: [0, 0, 0.08] });
      b.part('cyl', [0.12, 0.18, 1.3, 6], 0x5e3a35, { pos: [0.55, 2.4, 0], rot: [0, 0, -0.7] });
      b.part('ico', [1.4, 1], 0xffb3d1, { pos: [0.1, 3.1, 0] }).part('ico', [1.0, 1], 0xff8fbd, { pos: [1.1, 2.8, 0.3] }).part('ico', [0.95, 1], 0xffc7dd, { pos: [-0.9, 2.8, -0.3] }); },
    crystalTree(b){ b.part('cyl', [0.22, 0.38, 2.6, 6], 0x8a5ee8, { pos: [0, 1.3, 0], emissive: 0x2a1060, ei: 1 });
      [[0, 3.2, 0, 0x7ef0ff, 1.0], [0.8, 2.6, 0.2, 0xff8ff3, 0.7], [-0.7, 2.7, -0.2, 0xb48cff, 0.75]].forEach(([x, y, z, c, r]) => b.part('oct', [r], c, { pos: [x, y, z], scale: [1, 1.4, 1], emissive: c, ei: 0.45 })); },
    goldTree(b){ b.part('cyl', [0.3, 0.42, 2.4, 8], 0xd99a14, { pos: [0, 1.2, 0], emissive: 0x332200, ei: 1 });
      b.part('ico', [1.4, 1], 0xfff07a, { pos: [0, 3.1, 0], emissive: 0x554400, ei: 1 }).part('ico', [1.0, 1], 0xffd84a, { pos: [0.9, 2.7, 0.3], emissive: 0x443300, ei: 1 }); },
    bush(b, c){ c = c || 0x46a837; b.part('ico', [0.7, 1], c, { pos: [0, 0.45, 0], scale: [1.2, 0.8, 1] }).part('ico', [0.5, 1], c, { pos: [0.65, 0.35, 0.1], scale: [1, 0.8, 1] }); },
    rock(b, c){ c = c || C.rock; b.part('dodeca', [0.7, 0], c, { pos: [0, 0.35, 0], scale: [1.3, 0.8, 1] }).part('dodeca', [0.38, 0], c, { pos: [0.75, 0.2, 0.25], rot: [0.5, 0.3, 0] }); },
    boulder(b, c){ b.part('dodeca', [1.6, 0], c || C.rockDk, { pos: [0, 0.9, 0], scale: [1.2, 0.85, 1], rot: [0.2, 0.5, 0.1] }); },
    flowers(b, cols){ cols = cols || [0xff5a5a, 0xffd23f, 0xffffff, 0xb07cff];
      for (let i = 0; i < 5; i++){ const x = R(-0.8, 0.8), z = R(-0.8, 0.8), c = pickOf(cols);
        b.part('cyl', [0.03, 0.03, 0.4, 4], 0x3e9a2c, { pos: [x, 0.2, z], outline: false }).part('sphere', [0.13, 7, 5], c, { pos: [x, 0.42, z], outline: 0.12 }); } },
    fence(b, n){ n = n || 4;
      for (let i = 0; i <= n; i++) b.part('box', [0.18, 1.0, 0.18, 0.03], C.wood, { pos: [i * 1.2, 0.5, 0] });
      [0.35, 0.75].forEach(y => b.part('box', [n * 1.2 + 0.2, 0.14, 0.08], C.woodLt, { pos: [n * 0.6, y, 0.08] })); },
    cabin(b, roof){ roof = roof || 0xc0392b;
      b.part('box', [3.2, 2.0, 2.6, 0.08], 0xa0663a, { pos: [0, 1.0, 0] });
      for (let i = 0; i < 4; i++) b.part('cyl', [0.12, 0.12, 2.7, 6], 0x7d4a26, { pos: [0, 0.3 + i * 0.5, 1.33], rot: [0, 0, PI / 2], outline: false });
      b.part('box', [3.7, 0.18, 1.85], roof, { pos: [0, 2.4, 0.66], rot: [0.62, 0, 0] }).part('box', [3.7, 0.18, 1.85], roof, { pos: [0, 2.4, -0.66], rot: [-0.62, 0, 0] });
      b.part('box', [0.7, 1.2, 0.1], 0x5a3418, { pos: [0.6, 0.6, 1.33] }).part('box', [0.6, 0.55, 0.1], 0xffe082, { pos: [-0.8, 1.15, 1.33], emissive: 0xffb300, ei: 0.35 });
      b.part('box', [0.45, 1.3, 0.45], 0x8c939b, { pos: [-1.0, 2.6, -0.4] }); },
    pond(b, r, water, rim){ b.part('disc', [r + 0.7, 40], rim || 0xe8d6a0, { pos: [0, 0.03, 0], outline: false }).part('disc', [r, 40], water || 0x4fb6ef, { pos: [0, 0.05, 0], outline: false })
      .part('disc', [r * 0.6, 32], 0x7fd0ff, { pos: [0.2 * r, 0.065, -0.15 * r], scale: [1, 1, 0.5], outline: false }); },
    patch(b, c){ b.part('disc', [R(0.9, 1.8), 18], c, { pos: [0, 0.02, 0], scale: [1, 1, R(0.6, 1)], outline: false }); },
    tuft(b, c){ for (let i = 0; i < 3; i++) b.part('cone', [0.09, R(0.35, 0.55), 4], c, { pos: [R(-0.25, 0.25), 0.2, R(-0.25, 0.25)], rot: [R(-.3, .3), 0, R(-.3, .3)], outline: false }); },
    lily(b){ b.part('cyl', [0.42, 0.42, 0.05, 10], 0x5cbf4a, { pos: [0, 0.07, 0], outline: 0.08 }).part('sphere', [0.12, 6, 5], 0xffb3d1, { pos: [0.1, 0.15, 0], outline: false }); },
    reeds(b){ for (let i = 0; i < 5; i++){ const x = R(-0.4, 0.4), z = R(-0.4, 0.4), h = R(0.9, 1.5);
      b.part('cyl', [0.035, 0.045, h, 4], 0x6aa84f, { pos: [x, h / 2, z], rot: [R(-.15, .15), 0, R(-.15, .15)], outline: false }).part('capsule', [0.07, 0.25], 0x7b4a26, { pos: [x, h, z], outline: false }); } },
    dock(b){ b.part('box', [1.4, 0.14, 3.6, 0.03], C.woodLt, { pos: [0, 0.35, 0] });
      [[-0.6, -1.6], [0.6, -1.6], [-0.6, 1.6], [0.6, 1.6]].forEach(([x, z]) => b.part('cyl', [0.1, 0.1, 0.8, 6], C.wood, { pos: [x, 0.2, z] })); },
    mountain(b, h, c, cap){ b.part('cone', [h * 0.9, h, 7], c, { pos: [0, h / 2, 0], outline: 0.012 });
      if (cap) b.part('cone', [h * 0.32, h * 0.36, 7], cap, { pos: [0, h * 0.82, 0], scale: 1.02, outline: false }); },
    fern(b){ for (let i = 0; i < 5; i++){ const a = i / 5 * PI * 2; b.part('cone', [0.22, 1.2, 4], 0x3a9a35, { pos: [Math.cos(a) * 0.35, 0.4, Math.sin(a) * 0.35], rot: [Math.sin(a) * 0.9, 0, -Math.cos(a) * 0.9], outline: 0.08 }); } },
    mushroom(b, cap, glow){ b.part('cyl', [0.12, 0.16, 0.5, 6], 0xf3e6cf, { pos: [0, 0.25, 0] }).part('sphere', [0.36, 10, 6], cap, { pos: [0, 0.5, 0], scale: [1, 0.6, 1], emissive: glow ? cap : null, ei: glow ? 0.5 : 0 });
      if (!glow) [[0.15, 0.68, 0.12], [-0.18, 0.62, -0.1], [0.05, 0.66, -0.2]].forEach(p => b.part('sphere', [0.06, 5, 4], 0xffffff, { pos: p, outline: false })); },
    log(b){ b.part('cyl', [0.4, 0.4, 3.0, 10], 0x8a4a2b, { pos: [0, 0.4, 0], rot: [0, 0, PI / 2] }).part('cyl', [0.3, 0.3, 0.04, 10], 0xe7a77a, { pos: [1.51, 0.4, 0], rot: [0, 0, PI / 2], outline: false }); },
    lantern(b){ b.part('box', [0.6, 0.2, 0.6, 0.04], 0x9aa3a8, { pos: [0, 0.1, 0] }).part('cyl', [0.12, 0.16, 0.8, 6], 0x9aa3a8, { pos: [0, 0.6, 0] })
      .part('box', [0.5, 0.42, 0.5, 0.04], 0xfff3c4, { pos: [0, 1.2, 0], emissive: 0xffc46b, ei: 0.5 }).part('cone', [0.55, 0.4, 4], 0x7c868c, { pos: [0, 1.6, 0], rot: [0, PI / 4, 0] }); },
    torii(b){ [-1.6, 1.6].forEach(x => b.part('cyl', [0.22, 0.26, 4.0, 10], 0xe0402e, { pos: [x, 2.0, 0] }));
      b.part('box', [4.8, 0.35, 0.5, 0.06], 0x3a2626, { pos: [0, 4.15, 0] }).part('box', [4.0, 0.28, 0.38], 0xe0402e, { pos: [0, 3.4, 0] }); },
    snowman(b){ b.part('sphere', [0.7, 12, 9], 0xffffff, { pos: [0, 0.6, 0] }).part('sphere', [0.5, 12, 9], 0xffffff, { pos: [0, 1.55, 0] }).part('sphere', [0.36, 12, 9], 0xffffff, { pos: [0, 2.3, 0] })
      .part('cone', [0.07, 0.4, 6], 0xff8a1c, { pos: [0, 2.3, 0.45], rot: [PI / 2, 0, 0], outline: false })
      .part('torus', [0.33, 0.08], 0xe53935, { pos: [0, 2.02, 0], rot: [PI / 2, 0, 0], outline: false })
      .part('sphere', [0.05, 5, 4], 0x1b1b1b, { pos: [-0.12, 2.4, 0.31], outline: false }).part('sphere', [0.05, 5, 4], 0x1b1b1b, { pos: [0.12, 2.4, 0.31], outline: false }); },
    igloo(b){ b.part('sphere', [1.6, 16, 8], 0xf4fbff, { pos: [0, 0, 0], scale: [1, 0.85, 1] }).part('cyl', [0.6, 0.6, 1.0, 12], 0xe6f4fc, { pos: [0, 0.45, 1.45], rot: [PI / 2, 0, 0] })
      .part('box', [0.7, 0.75, 0.1], 0x5a7f99, { pos: [0, 0.4, 1.96], outline: false }); },
    iceBlock(b){ b.part('box', [1.1, 1.1, 1.1, 0.08], 0xbfeaff, { pos: [0, 0.55, 0], rot: [0, 0.4, 0], emissive: 0x3aa0d8, ei: 0.15 }).part('box', [0.7, 0.7, 0.7, 0.06], 0xd9f4ff, { pos: [0.9, 0.35, 0.3], rot: [0, 1.1, 0] }); },
    crystals(b, cols){ cols = cols || [0x7ef0ff, 0xff8ff3, 0xb48cff];
      for (let i = 0; i < 4; i++){ const c = pickOf(cols), h = R(0.8, 1.9);
        b.part('oct', [0.45], c, { pos: [R(-0.6, 0.6), h * 0.45, R(-0.6, 0.6)], scale: [0.7, h, 0.7], rot: [R(-.35, .35), R(0, 3), R(-.35, .35)], emissive: c, ei: 0.55, outline: 0.07 }); } },
    stalag(b, h, c){ b.part('cone', [h * 0.35, h, 6], c || 0x3a2858, { pos: [0, h / 2, 0], outline: 0.03 }).part('cone', [h * 0.18, h * 0.5, 6], c || 0x3a2858, { pos: [h * 0.35, h * 0.25, 0.2] }); },
    caveWall(b, h){ b.part('dodeca', [h, 0], 0x2a1c44, { pos: [0, h * 0.4, 0], scale: [1.4, 1, 1], rot: [0.3, R(0, 3), 0], outline: 0.015 }); },
    pillar(b, h, broken){ h = h || 4.2; b.part('box', [1.0, 0.35, 1.0, 0.05], 0xe2c271, { pos: [0, 0.17, 0] }).part('cyl', [0.36, 0.4, h, 12], 0xf2dc9b, { pos: [0, h / 2 + 0.3, 0] });
      for (let i = 0; i < 6; i++){ const a = i / 6 * PI * 2; b.part('box', [0.06, h, 0.06], 0xd9bd72, { pos: [Math.cos(a) * 0.39, h / 2 + 0.3, Math.sin(a) * 0.39], outline: false }); }
      if (!broken) b.part('box', [1.05, 0.4, 1.05, 0.05], 0xf5c033, { pos: [0, h + 0.5, 0], emissive: 0x332200, ei: 1 }); },
    temple(b){ for (let i = 0; i < 4; i++) b.part('box', [12 - i * 2, 0.8, 7 - i * 1.1, 0.05], i % 2 ? 0xe2c271 : 0xf0d48a, { pos: [0, 0.4 + i * 0.8, 0], outline: 0.02 });
      for (let i = 0; i < 5; i++) b.part('cyl', [0.4, 0.45, 3.6, 12], 0xf2dc9b, { pos: [-3 + i * 1.5, 5.0, 1.0], outline: 0.03 });
      b.part('box', [8.0, 0.6, 3.6, 0.05], 0xf5c033, { pos: [0, 7.1, 0.2], emissive: 0x332200, ei: 1, outline: 0.02 });
      b.part('cone', [4.8, 2.0, 4], 0xf5c033, { pos: [0, 8.4, 0.2], rot: [0, PI / 4, 0], scale: [1.2, 1, 0.55], emissive: 0x332200, ei: 1, outline: 0.02 });
      b.part('box', [2.0, 2.8, 0.2], 0x5a3a14, { pos: [0, 4.6, -0.5], outline: false }); },
    urn(b){ b.part('lathe', [[0, 0], [0.4, 0.05], [0.55, 0.5], [0.35, 0.95], [0.42, 1.15], [0, 1.15]], 0xf5c033, { pos: [0, 0, 0], emissive: 0x443300, ei: 1 }); },
    palm(b){ b.part('cyl', [0.2, 0.3, 4.2, 7], 0xb88a4a, { pos: [0.3, 2.1, 0], rot: [0, 0, -0.14] });
      for (let i = 0; i < 6; i++){ const a = i / 6 * PI * 2; b.part('box', [2.2, 0.08, 0.6, 0.03], 0x5fae3a, { pos: [0.6 + Math.cos(a) * 0.9, 4.1, Math.sin(a) * 0.9], rot: [0, -a, -0.45], outline: 0.06 }); } },
    stump(b){ b.part('cyl', [0.55, 0.65, 0.6, 10], 0x8a5a33, { pos: [0, 0.3, 0] }).part('cyl', [0.48, 0.48, 0.04, 10], 0xf2cf8c, { pos: [0, 0.61, 0], outline: false }); },
    hay(b){ b.part('cyl', [0.7, 0.7, 1.2, 12], 0xf0c75a, { pos: [0, 0.7, 0], rot: [0, 0, PI / 2] }); },
    /* small low accents for the visible play area (all under ~0.6 tall) */
    posy(b, cols){ for (let i = 0; i < 3; i++){ const x = R(-0.35, 0.35), z = R(-0.3, 0.3), h = R(0.22, 0.34);
      b.part('cyl', [0.025, 0.025, h, 4], 0x3e9a2c, { pos: [x, h / 2, z], outline: false }).part('sphere', [0.1, 7, 5], pickOf(cols), { pos: [x, h, z], outline: 0.14 }); }
      b.part('cone', [0.07, 0.3, 4], 0x4fae36, { pos: [0.05, 0.12, 0.05], outline: false }); },
    pebbles(b, c){ b.part('dodeca', [0.24, 0], c, { pos: [0, 0.1, 0], scale: [1.3, 0.7, 1] }).part('dodeca', [0.15, 0], c, { pos: [0.34, 0.06, 0.12], rot: [0.4, 0.2, 0] })
      .part('dodeca', [0.11, 0], c, { pos: [-0.26, 0.05, 0.2], rot: [0.2, 0.7, 0] }); },
    shroom(b, cap, glow){ [[0, 0, 1], [0.24, 0.1, 0.7]].forEach(([x, z, k]) => b.part('cyl', [0.06 * k, 0.08 * k, 0.24 * k, 6], 0xf3e6cf, { pos: [x, 0.12 * k, z] })
      .part('sphere', [0.18 * k, 10, 6], cap, { pos: [x, 0.24 * k, z], scale: [1, 0.6, 1], emissive: glow ? cap : null, ei: glow ? 0.5 : 0 })); },
    shards(b, cols){ for (let i = 0; i < 3; i++){ const c = pickOf(cols), h = R(0.35, 0.6);
      b.part('oct', [0.2], c, { pos: [R(-0.25, 0.25), h * 0.42, R(-0.2, 0.2)], scale: [0.7, h * 2.2, 0.7], rot: [R(-.35, .35), R(0, 3), R(-.35, .35)], emissive: c, ei: 0.55, outline: 0.09 }); } },
    petals(b){ [[0, 0, 0.42, 0xffb3d1], [0.3, 0.15, 0.26, 0xff8fbd], [-0.25, 0.2, 0.22, 0xffc7dd]].forEach(([x, z, r, c]) =>
      b.part('sphere', [r, 10, 6], c, { pos: [x, 0, z], scale: [1, 0.28, 1], outline: 0.05 })); },
    snowPile(b){ b.part('sphere', [0.42, 10, 6], 0xffffff, { pos: [0, 0, 0], scale: [1, 0.45, 0.8], outline: 0.05 }).part('sphere', [0.26, 10, 6], 0xf2f9ff, { pos: [0.34, 0, 0.12], scale: [1, 0.5, 1], outline: 0.06 }); },
    iceShard(b){ b.part('box', [0.36, 0.36, 0.36, 0.04], 0xbfeaff, { pos: [0, 0.18, 0], rot: [0, 0.5, 0], emissive: 0x3aa0d8, ei: 0.15 }).part('box', [0.22, 0.22, 0.22, 0.03], 0xd9f4ff, { pos: [0.32, 0.11, 0.1], rot: [0, 1.2, 0] }); },
    pinecones(b){ [[0, 0], [0.26, 0.14], [-0.2, 0.18]].forEach(([x, z]) => b.part('cone', [0.09, 0.24, 6], 0x8a5a33, { pos: [x, 0.09, z], rot: [PI / 2, R(0, 3), 0] })); },
    coins(b){ for (let i = 0; i < 5; i++) b.part('cyl', [0.12, 0.12, 0.05, 10], 0xffd23f, { pos: [R(-0.15, 0.15) + (i > 2 ? 0.3 : 0), 0.03 + (i % 3) * 0.055, R(-0.1, 0.1)], emissive: 0x554400, ei: 1, outline: 0.1 }); },
    sprout(b, c){ for (let i = 0; i < 4; i++){ const a = i / 4 * PI * 2 + 0.4; b.part('cone', [0.08, 0.42, 4], c, { pos: [Math.cos(a) * 0.08, 0.17, Math.sin(a) * 0.08], rot: [Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6], outline: 0.1 }); } }
  };
  // accent spots: inside the visible play area left of the shop (1280x720 and up), clear of the tree, the lumberjack,
  // the rolling-log arc (behind-left of the tree) and the footprint of every maxed upgrades3d model.
  const ACCENT_SPOTS = [[-5.5, 4.6], [-4.3, 4.4], [-1.2, 4.5], [2.6, 4.4], [3.8, 3.6], [2.2, 3.0], [-0.6, 2.9], [-3.6, 3.0], [1.0, -4.6], [2.8, -4.4], [-7.4, -2.3], [-6.8, -0.3]];
  const ACCENTS = [
    [b => P.posy(b, [0xff5a5a, 0xffd23f, 0xffffff]), b => P.pebbles(b, C.rock), b => P.sprout(b, 0x4fae36), b => P.shroom(b, 0xe53935)],
    [b => P.posy(b, [0xffffff, 0xffe46b, 0x9fd8ff]), b => P.pebbles(b, 0xb7bfc4), b => P.sprout(b, 0x6fb84a)],
    [b => P.pinecones(b), b => P.pebbles(b, 0x8c969c), b => P.sprout(b, 0x5e8a52)],
    [b => P.shroom(b, 0xe53935), b => P.sprout(b, 0x2f7d2d), b => P.pebbles(b, 0x7c8a78)],
    [b => P.petals(b), b => P.posy(b, [0xffffff, 0xff6fae, 0xffd1e3]), b => P.petals(b), b => P.sprout(b, 0x6fbf5a)],
    [b => P.snowPile(b), b => P.iceShard(b), b => P.pebbles(b, 0xdfeef7)],
    [b => P.shards(b, [0x7ef0ff, 0xff8ff3, 0xb48cff]), b => P.shroom(b, pickOf([0x7ef0ff, 0xff8ff3]), true), b => P.shards(b, [0xb48cff, 0x7ef0ff])],
    [b => P.coins(b), b => P.pebbles(b, 0xd9bd72), b => P.posy(b, [0xffd23f, 0xffffff, 0xff8a1c])]
  ];

  /* ---------- stage definitions ---------- */
  // env: ground [a, b], sky, fog [near, far], hemi [sky, ground, intensity], sun [color, intensity]; fx: particle kind
  const STAGES = [
    { env: { ground: ['#8EE05C', '#6FD043'], sky: 0x9fe3ff, fog: [50, 120], hemi: [0xffffff, 0x8fcf6a, 1.1], sun: [0xffffff, 1.9] }, fx: 'leaf',
      build(d){ d.at(-12.5, -1.5, 0, 1, b => P.pond(b, 2.6), 3.6); d.ground([0x7fd64e, 0x9be86a], 0x4fae36, (x, z) => Math.hypot(x + 12.5, z + 1.5) > 4);
        d.at(-13, -8, 1.2, 1, b => P.cabin(b), 3); d.at(-10, 6.5, 0.15, 1, b => P.fence(b, 4), 1); d.at(8.5, -14.5, 0.8, 1, b => P.hay(b));
        d.ring(18, 10, 15, b => P.oak(b), 2.4); d.ring(30, 15, 34, b => P.oak(b), 2.6);
        d.ring(10, 6, 12, b => P.bush(b), 1.1); d.ring(12, 5, 12, b => P.flowers(b), 0.9); d.ring(7, 6, 18, b => P.rock(b), 1.1); d.ring(3, 6, 12, b => P.stump(b), 0.9); } },
    { env: { ground: ['#A6E070', '#93D25E'], sky: 0xbfeaff, fog: [50, 125], hemi: [0xffffff, 0x9fd8a0, 1.1], sun: [0xfff6e0, 1.85] }, fx: 'fluff',
      build(d){ d.at(-15, -4, 0, 1, b => P.pond(b, 6.2, 0x45aee8, 0xecd9a0), 7.4); d.at(10, -16, 0, 1, b => P.pond(b, 5.5, 0x45aee8, 0xecd9a0), 6.6);
        d.ground([0x9ad864, 0xb4ea80], 0x6fb84a, (x, z) => !inLake(x, z, 0.8));
        d.at(-8.4, -3.2, 1.45, 1, b => P.dock(b), 1); [[-17, -6], [-14, -1.5], [-18, -2], [9, -14], [12, -18]].forEach(([x, z]) => d.at(x, z, R(0, 6), 1, b => P.lily(b), 0.05));
        d.ring(18, 9, 15, b => P.birch(b), 2.0, (x, z) => !inLake(x, z)); d.ring(26, 15, 34, b => P.birch(b), 2.2, (x, z) => !inLake(x, z));
        d.ring(12, 6, 20, b => P.reeds(b), 0.6, (x, z) => !inLake(x, z, 0) && inLake(x, z, 1.8)); d.ring(10, 5, 13, b => P.flowers(b, [0xffffff, 0xffe46b, 0x9fd8ff]), 0.9, (x, z) => !inLake(x, z));
        d.ring(6, 6, 16, b => P.rock(b, 0xb7bfc4), 1.1, (x, z) => !inLake(x, z)); d.ring(5, 6, 12, b => P.bush(b, 0x7cc23a), 1.1, (x, z) => !inLake(x, z)); } },
    { env: { ground: ['#93B97C', '#80A86C'], sky: 0xc6e2f2, fog: [60, 150], hemi: [0xf2f8ff, 0x8aa080, 1.05], sun: [0xfff2e0, 1.8] }, fx: 'snowLight',
      build(d){ for (let i = 0; i < 16; i++){ const a = i / 16 * PI * 2 + R(-0.1, 0.1), r = R(48, 66); d.at(Math.cos(a) * r, Math.sin(a) * r, R(0, 6), 1, b => P.mountain(b, R(20, 32), pickOf([0x8a9aa6, 0x7d8e9b, 0x9aa8b2]), 0xffffff), 0.6); }
        d.ground([0x88ad72, 0xa3c48c], 0x5e8a52);
        d.at(-12.5, -6, 0.9, 1, b => P.cabin(b, 0x5d4037), 3); d.at(-10.5, 3.8, 0.4, 1, b => P.log(b), 1.6);
        d.ring(20, 9, 15, b => P.pine(b), 2.0); d.ring(30, 15, 36, b => P.pine(b), 2.2); d.ring(6, 9, 20, b => P.boulder(b), 2); d.ring(9, 5, 14, b => P.rock(b, 0x8c969c), 1.1);
        d.ring(6, 6, 13, b => P.bush(b, 0x3d7f45), 1.1); d.ring(4, 6, 12, b => P.stump(b), 0.9); } },
    { env: { ground: ['#4F9E3C', '#438C33'], sky: 0xa8d8bf, fog: [32, 95], hemi: [0xf4fff0, 0x5c8c4a, 1.05], sun: [0xffe8c0, 1.8] }, fx: 'dust',
      build(d){ d.ground([0x3f8a30, 0x5aa846], 0x2f7d2d);
        d.at(-13, -3, 0.3, 1, b => P.giant(b), 3.4); d.at(9, -15, 0, 1, b => P.giant(b), 3.4); d.ring(12, 15, 34, b => P.giant(b), 4); d.ring(14, 9, 16, b => P.redwood(b), 2.0); d.ring(10, 16, 26, b => P.redwood(b), 2.2);
        d.ring(18, 5, 14, b => P.fern(b), 0.8); d.ring(8, 5, 12, b => P.mushroom(b, 0xe53935), 0.5); d.at(-9.5, 6.2, 0.5, 1, b => P.log(b), 1.6);
        d.ring(5, 7, 16, b => P.rock(b, 0x7c8a78), 1.1); } },
    { env: { ground: ['#F7BCD5', '#EFA6C6'], sky: 0xffe3ef, fog: [50, 120], hemi: [0xffffff, 0xf0a3c4, 1.1], sun: [0xfff0f4, 1.85] }, fx: 'petal',
      build(d){ d.at(-12.5, -2, 0, 1, b => P.pond(b, 3.0, 0x5cc0f0, 0xd9d2c8), 4); d.ground([0xffc8de, 0xffa9cb], 0xe887b0, (x, z) => Math.hypot(x + 12.5, z + 2) > 4.2);
        d.at(-2, -17, 0, 1.25, b => P.torii(b), 3); d.ring(16, 9, 15, b => P.cherry(b), 2.2); d.ring(24, 15, 32, b => P.cherry(b), 2.4); d.ring(7, 6, 13, b => P.lantern(b), 0.9);
        d.ring(10, 5, 13, b => P.bush(b, 0xff9cc6), 1.1); d.ring(10, 5, 13, b => P.flowers(b, [0xffffff, 0xff6fae, 0xffd1e3]), 0.9); d.ring(5, 7, 18, b => P.rock(b, 0xb3aaa8), 1.1); } },
    { env: { ground: ['#EEF8FF', '#D6EBF7'], sky: 0xd4ecfb, fog: [45, 120], hemi: [0xffffff, 0xbfdff0, 1.0], sun: [0xf0f8ff, 1.75] }, fx: 'snow',
      build(d){ for (let i = 0; i < 14; i++){ const a = i / 14 * PI * 2 + 0.2, r = R(48, 64); d.at(Math.cos(a) * r, Math.sin(a) * r, 0, 1, b => P.mountain(b, R(18, 28), 0xc4dcea, 0xffffff), 0.6); }
        d.at(-13, -2.5, 0, 1, b => P.pond(b, 3.4, 0xa9dcf5, 0xffffff), 4.4); d.ground([0xffffff, 0xcfe6f4], 0xb8e6fb, (x, z) => Math.hypot(x + 13, z + 2.5) > 4.5);
        d.at(-9.5, 6, 0.6, 1, b => P.snowman(b), 1.2); d.at(9.5, -14, -0.7, 1, b => P.igloo(b), 2.2);
        d.ring(18, 9, 15, b => P.pine(b, 0xe6f8ff, 0xb8e6fb, 0xffffff), 2.0); d.ring(26, 15, 34, b => P.pine(b, 0xe6f8ff, 0xb8e6fb, 0xffffff), 2.2);
        d.ring(9, 5, 14, b => P.iceBlock(b), 1.1); d.ring(8, 6, 18, b => P.rock(b, 0xdfeef7), 1.1); } },
    { env: { ground: ['#4C3170', '#3E2660'], sky: 0x1d1333, fog: [26, 80], hemi: [0xd6c4ff, 0x3a2a5a, 1.0], sun: [0xe0d0ff, 1.5] }, fx: 'sparkle',
      build(d){ d.ground(null, 0x7ef0ff); d.tiles([0x37225a, 0x331f54], 0x7ef0ff); d.ring(26, 20, 34, b => P.caveWall(b, R(4, 7)), 5); d.ring(12, 10, 20, b => P.stalag(b, R(3, 6)), 1.8);
        d.ring(18, 5, 14, b => P.crystals(b), 1.1); d.ring(12, 9, 18, b => P.crystalTree(b), 1.8); d.ring(10, 5, 13, b => P.mushroom(b, pickOf([0x7ef0ff, 0xff8ff3]), true), 0.5); } },
    { env: { ground: ['#F0D48A', '#E2C271'], sky: 0xffe8b5, fog: [50, 125], hemi: [0xffffff, 0xd9b45f, 1.1], sun: [0xfff0c8, 1.9] }, fx: 'gold',
      build(d){ d.at(-12.5, -2, 0, 1, b => P.pond(b, 2.8, 0x4fd0e0, 0xf5c033), 3.8); d.ground([0xe9c977, 0xf7e0a0], 0xc9a64f, (x, z) => Math.hypot(x + 12.5, z + 2) > 4);
        d.at(3, -21, 0, 1.3, b => P.temple(b), 8); for (let i = 0; i < 6; i++) d.at(-7.5 + i * 3.2, -13.5, 0, 1, b => P.pillar(b, 4.2, i === 1), 1.2);
        d.ring(10, 7, 15, b => P.pillar(b, R(3, 5), rnd() < 0.4), 1.3); d.ring(12, 10, 16, b => rnd() < 0.5 ? P.palm(b) : P.goldTree(b), 2.0); d.ring(20, 16, 34, b => rnd() < 0.5 ? P.palm(b) : P.goldTree(b), 2.4);
        d.ring(9, 5, 13, b => P.urn(b), 0.7); d.ring(6, 7, 20, b => P.rock(b, 0xd9bd72), 1.1); } }
  ];
  function inLake(x, z, pad){ pad = pad == null ? 1.2 : pad; return Math.hypot(x + 15, z + 4) < 6.9 + pad || Math.hypot(x - 10, z + 16) < 6.2 + pad; }

  function buildStage(i){
    seed = 1000 + i * 7919;
    const b = Builder(), placed = [];
    const ok = (x, z, r) => clear(x, z, r) && placed.every(p => Math.hypot(p[0] - x, p[1] - z) > p[2] + r);
    const delayAt = (x, z) => 0.05 + Math.min(1, Math.hypot(x, z) / 40) * 0.7 + R(0, 0.15);
    const d = {
      at(x, z, ry, s, fn, r){ b.prop(x, z, ry, s, delayAt(x, z)); fn(b); placed.push([x, z, r == null ? 1.5 : r]); },
      ground(cols, tuft, filter){
        for (let k = 0, t = 0; cols && k < 26 && t < 400; t++){ const a = rnd() * PI * 2, rr = R(3.2, 20), x = Math.cos(a) * rr, z = Math.sin(a) * rr;
          if (filter && !filter(x, z)) continue; b.prop(x, z, R(0, 6), 1, delayAt(x, z) * 0.5); P.patch(b, pickOf(cols)); k++; }
        for (let k = 0, t = 0; k < 30 && t < 600; t++){ const a = rnd() * PI * 2, rr = R(4.5, 16), x = Math.cos(a) * rr, z = Math.sin(a) * rr;
          if (!clear(x, z, 0.3) || (filter && !filter(x, z))) continue; b.prop(x, z, R(0, 6), R(0.8, 1.2), delayAt(x, z)); P.tuft(b, tuft); k++; }
      },
      // crisp darker floor tiles snapped to the 2-unit ground checker (tile centres sit on odd coordinates)
      tiles(cols, glow){
        const used = new Set();
        for (let k = 0, t = 0; k < 22 && t < 400; t++){
          const x = 2 * Math.round(R(-12, 10) / 2) + 1, z = 2 * Math.round(R(-14, 8) / 2) + 1, key = x + ',' + z;
          if (used.has(key) || Math.hypot(x, z) < 2.5) continue; used.add(key); k++;
          b.prop(x, z, 0, 1, delayAt(x, z) * 0.5);
          b.part('box', [1.86, 0.02, 1.86], pickOf(cols), { pos: [0, 0.012, 0], outline: false });
          if (rnd() < 0.35) b.part('box', [1.5, 0.022, 1.5], 0x2a1846, { pos: [0, 0.016, 0], outline: false }).part('box', [0.12, 0.024, 1.2], glow, { pos: [0, 0.02, 0], rot: [0, PI / 4, 0], emissive: glow, ei: 0.4, outline: false });
        }
      },
      ring(n, rMin, rMax, fn, r, filter){
        let tries = 0;
        for (let k = 0; k < n && tries < n * 30; tries++){
          const a = rnd() * PI * 2, rr = Math.sqrt(R(rMin * rMin, rMax * rMax)), x = Math.cos(a) * rr, z = Math.sin(a) * rr;
          if (!ok(x, z, r) || (filter && !filter(x, z))) continue;
          b.prop(x, z, R(0, PI * 2), R(0.8, 1.2), delayAt(x, z)); fn(b); placed.push([x, z, r]); k++;
        }
      }
    };
    STAGES[i].build(d);
    ACCENT_SPOTS.forEach(([x, z], k) => { if (rnd() < 0.2) return; x += R(-0.2, 0.2); z += R(-0.2, 0.2);
      b.prop(x, z, R(0, PI * 2), R(1.35, 1.6), 0.1 + k * 0.03); pickOf(ACCENTS[i])(b); });
    const st = { uni: { value: 99 } };
    st.root = bake(b, st.uni);
    U.trackOutlines(st.root);
    st.parts = b.parts.length;
    return st;
  }

  /* ---------- duel vignette: a small, light copy of a stage (ground checker disc, a few accent props, lights) ---------- */
  // vignette(i) -> {root (Group: ground + props + lights), env, sky (hex), dispose()}; the tree sits at the origin, the lumberjack at (-3, 0, 0.35)
  const VIG_SPOTS = [[-5.4, -1.6], [-4.8, 2.4], [-1.6, 2.6], [1.9, 2.3], [3.6, 0.6], [2.6, -2.4], [-1.2, -2.6], [5.2, -1.2]];
  function vignette(i, look){   // look: 1 | 2 (Shadow Realm) | 3 (Sky Isles) (true = 2, false = 1, null = the loaded save's): palette remap, lights, gradient sky
    i = ((Math.floor(i) % 8) + 8) % 8;
    if (look == null) look = curDim(); else if (look === true) look = 2; else if (look === false) look = 1;
    const shadow = look === 2, skyL = look === 3;
    const env = shadow ? shadowEnv(i) : skyL ? skyEnv(i) : STAGES[i].env, root = new THREE.Group();
    seed = 5000 + i * 131;
    const b = Builder();
    VIG_SPOTS.forEach(([x, z], k) => { b.prop(x + R(-0.3, 0.3), z + R(-0.3, 0.3), R(0, PI * 2), R(1.3, 1.6), 0); pickOf(ACCENTS[i])(b); });
    const props = bake(b, { value: 99 });
    if (shadow || skyL){
      tintStage(props, i, look);
      const s = skyL ? SKY[i] : SH[i], sky = new THREE.Mesh(new THREE.SphereGeometry(70, 32, 16), new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, fog: false,
        uniforms: { top: { value: new THREE.Color(s.top) }, hor: { value: new THREE.Color(s.hor) } },
        vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform vec3 top; uniform vec3 hor; varying vec3 vP; void main(){ float h = clamp(normalize(vP).y, 0.0, 1.0); gl_FragColor = vec4(mix(hor, top, pow(h, 0.55)), 1.0); }'
      }));
      sky.renderOrder = -10; sky.raycast = () => {}; root.add(sky);
    }
    root.add(props);
    const c = document.createElement('canvas'); c.width = c.height = 2;
    const x = c.getContext('2d'); x.fillStyle = env.ground[0]; x.fillRect(0, 0, 2, 2); x.fillStyle = env.ground[1]; x.fillRect(0, 0, 1, 1); x.fillRect(1, 1, 1, 1);
    const tex = new THREE.CanvasTexture(c); tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace; tex.repeat.set(10, 10);
    const g = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshBasicMaterial({ map: tex }));
    g.rotation.x = -PI / 2; g.position.set(1, 0, 1); root.add(g);
    root.add(new THREE.HemisphereLight(env.hemi[0], env.hemi[1], env.hemi[2]));
    const sun = new THREE.DirectionalLight(env.sun[0], env.sun[1]); sun.position.set(-6, 12, 8); root.add(sun);
    return { root, env, sky: env.sky, shadow, look, dispose(){ U.disposeTree(root); } };
  }

  /* ---------- environment (ground / sky / lights) ---------- */
  let ground = null;
  function applyEnv(env){
    const s = SC.scene;
    if (!ground) ground = s.getObjectByName('ground');
    if (ground && ground.material.map){
      const c = ground.material.map.image, x = c.getContext('2d');
      x.fillStyle = env.ground[0]; x.fillRect(0, 0, 2, 2); x.fillStyle = env.ground[1]; x.fillRect(0, 0, 1, 1); x.fillRect(1, 1, 1, 1);
      ground.material.map.needsUpdate = true;
    }
    s.background.setHex(env.sky); SC.renderer.setClearColor(env.sky);
    s.fog.color.setHex(env.sky); s.fog.near = env.fog[0]; s.fog.far = env.fog[1];
    const L = SC.lights; L.hemi.color.setHex(env.hemi[0]); L.hemi.groundColor.setHex(env.hemi[1]); L.hemi.intensity = env.hemi[2]; L.hemi.userData.fxBase = env.hemi[2];   /* fx.js frenzy glow scales from this */
    L.sun.color.setHex(env.sun[0]); L.sun.intensity = env.sun[1];
  }

  /* ---------- ambient particles ---------- */
  const FX = {
    leaf: { color: 0x8fd14f, size: 0.32, n: 60, fall: 0.7, sway: 1.0, shape: 'leaf' },
    fluff: { color: 0xffffff, size: 0.22, n: 70, fall: 0.25, sway: 0.8, shape: 'dot' },
    snowLight: { color: 0xffffff, size: 0.22, n: 70, fall: 1.0, sway: 0.5, shape: 'dot' },
    dust: { color: 0xffe79a, size: 0.2, n: 80, fall: -0.08, sway: 0.4, shape: 'dot' },
    petal: { color: 0xff9cc6, size: 0.36, n: 110, fall: 0.8, sway: 1.3, shape: 'leaf' },
    snow: { color: 0xffffff, size: 0.28, n: 160, fall: 1.4, sway: 0.6, shape: 'dot' },
    sparkle: { color: 0x9ff3ff, size: 0.3, n: 90, fall: -0.3, sway: 0.5, shape: 'star', add: true },
    gold: { color: 0xffe066, size: 0.28, n: 80, fall: -0.25, sway: 0.5, shape: 'star', add: true },
    shadow: { color: 0xb98bff, size: 0.34, n: 120, fall: -0.22, sway: 0.8, shape: 'star', add: true },  // Shadow Realm fireflies
    sky: { color: 0xffffff, size: 0.3, n: 90, fall: 0.18, sway: 1.1, shape: 'dot' }                     // Sky Isles drifting fluff
  };

  /* ---------- Shadow Realm (Season 1, dimension 2): each stage gets its own glowing night look ----------
     Same stage layouts, re-lit per stage (SH below): a colourful twilight sky dome (dark top -> bright horizon, fog matches the
     horizon), saturated ground, a light per-stage tint on the props, coloured fireflies, a moon (or an eclipse), a star dome,
     floating crystals in the stage's colours, and one signature set piece per stage (glowing mushrooms, lily pads, amethyst
     clusters, ember braziers, blossom lanterns, ice spikes, rune rings, golden obelisks). Only in the scene while a Shadow Realm save is loaded. */
  const isShadow = () => curDim() === 2;
  const curDim = () => { try { return TCS.state && TCS.state.loaded && TCS.state.dim ? TCS.state.dim() : 1; } catch(e){ return 1; } };
  // ground [a, b], top / horizon sky, hemi [sky, ground, intensity], sun [colour, intensity], tint (multiplies prop colours),
  // fx (firefly colour), crys (crystal colours), moon colour, piece (signature set piece)
  const SH = [
    { ground: ['#6d4fd1', '#5f43bd'], top: 0x1d0b4a, hor: 0xb062e0, hemi: [0xd9c8ff, 0x4a2f8c, 1.15], sun: [0xf0e4ff, 1.5], tint: 0xc7b6ff, fx: 0xd6a6ff, crys: [0xb87bff, 0x7ef0ff, 0xff7ae0], moon: 0xf4ecff, piece: 'mushrooms' },
    { ground: ['#1fa3a8', '#1a9096'], top: 0x061f4a, hor: 0x2fd0d8, hemi: [0xc0fbff, 0x1d5f7a, 1.15], sun: [0xd8fbff, 1.5], tint: 0x9fe9ff, fx: 0x7ff6ff, crys: [0x5fe3ff, 0x8a7bff, 0x7dffc8], moon: 0xe6fdff, piece: 'lilies' },
    { ground: ['#7a4cd6', '#6a3fc0'], top: 0x170a45, hor: 0x8f6bff, hemi: [0xdcc8ff, 0x3d2680, 1.1], sun: [0xeadcff, 1.5], tint: 0xc2a8ff, fx: 0xc8a8ff, crys: [0x9b5cff, 0xd59bff, 0x6f7bff], moon: 0xf1eaff, piece: 'amethyst' },
    { ground: ['#a8357c', '#93306d'], top: 0x2a0630, hor: 0xff6a6a, hemi: [0xffd0e6, 0x6a1f4a, 1.15], sun: [0xffd6c8, 1.55], tint: 0xffb0d0, fx: 0xff9a6a, crys: [0xff5fa8, 0xffa04f, 0xff7ae0], moon: 0xffe2d6, piece: 'braziers' },
    { ground: ['#c94aa8', '#b43f96'], top: 0x330a52, hor: 0xff7ad0, hemi: [0xffd4f4, 0x6a2a6a, 1.2], sun: [0xffe6f6, 1.55], tint: 0xffc0ee, fx: 0xff9ce0, crys: [0xff7ae0, 0xffb3f0, 0x9b7bff], moon: 0xfff0fa, piece: 'lanterns' },
    { ground: ['#4a86e0', '#3f78cc'], top: 0x0a1a52, hor: 0x5fb8ff, hemi: [0xdcefff, 0x2a4a8a, 1.2], sun: [0xeaf6ff, 1.6], tint: 0xb4d8ff, fx: 0xe6f8ff, crys: [0x9ff3ff, 0x6fa8ff, 0xc8b0ff], moon: 0xf0faff, piece: 'icespikes' },
    { ground: ['#3d2fa0', '#33278c'], top: 0x08042a, hor: 0x5a3fd0, hemi: [0xc8c0ff, 0x241a60, 1.15], sun: [0xd8d0ff, 1.45], tint: 0xa898ff, fx: 0x7dffb0, crys: [0x7ef0ff, 0x7dffb0, 0xb87bff], moon: 0xe8e4ff, piece: 'runes' },
    { ground: ['#7b52c8', '#6a46b0'], top: 0x1e0838, hor: 0xffa64f, hemi: [0xffe6c8, 0x4a2a6a, 1.2], sun: [0xffe8c0, 1.65], tint: 0xffd8b0, fx: 0xffd36a, crys: [0xffd23f, 0xb87bff, 0xffa64f], moon: 0x1a0d2e, piece: 'obelisks', eclipse: true }
  ];
  function shadowEnv(i){
    const s = SH[i];
    return { ground: s.ground, sky: s.hor, fog: [34, 110], hemi: s.hemi, sun: s.sun };
  }
  const glow = c => new THREE.MeshBasicMaterial({ color: c });
  const dressings = {};
  let dressing = null;
  function makeDressing(i){
    const s = SH[i], g = new THREE.Group(); g.name = 'shadowDressing';
    g.userData.spin = []; g.userData.bob = [];
    // sky dome: vertical gradient top -> horizon (fog colour), drawn behind everything
    const sky = new THREE.Mesh(new THREE.SphereGeometry(140, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(s.top) }, hor: { value: new THREE.Color(s.hor) } },
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 hor; varying vec3 vP; void main(){ float h = clamp(normalize(vP).y, 0.0, 1.0); gl_FragColor = vec4(mix(hor, top, pow(h, 0.55)), 1.0); }'
    }));
    sky.renderOrder = -10; sky.raycast = () => {}; g.add(sky);
    // moon (or, at the Eclipse Temple, a dark disc with a golden corona) + soft halo
    const moon = new THREE.Mesh(new THREE.SphereGeometry(7, 32, 24), new THREE.MeshBasicMaterial({ color: s.moon, fog: false }));
    moon.position.set(28, 36, -85); g.add(moon);
    const hc = document.createElement('canvas'); hc.width = hc.height = 128;
    const hx = hc.getContext('2d'), gr = hx.createRadialGradient(64, 64, 8, 64, 64, 64), hcol = new THREE.Color(s.eclipse ? 0xffc04f : s.crys[0]);
    const rgba = a => 'rgba(' + Math.round(hcol.r * 255) + ',' + Math.round(hcol.g * 255) + ',' + Math.round(hcol.b * 255) + ',' + a + ')';
    gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(s.eclipse ? 0.42 : 0.3, rgba(s.eclipse ? 0.95 : 0.45)); gr.addColorStop(1, rgba(0));
    hx.fillStyle = gr; hx.fillRect(0, 0, 128, 128);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(hc), transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
    halo.scale.set(s.eclipse ? 40 : 46, s.eclipse ? 40 : 46, 1); halo.position.copy(moon.position).add(new THREE.Vector3(0, 0, -2)); g.add(halo);
    if (s.eclipse) halo.renderOrder = -5;
    // star dome
    const n = 420, pos = new Float32Array(n * 3);
    for (let k = 0; k < n; k++){
      const a = Math.random() * PI * 2, e = 0.25 + Math.random() * 1.2, r = 110;
      pos[k * 3] = Math.cos(a) * Math.cos(e) * r; pos[k * 3 + 1] = Math.sin(e) * r * 0.8 + 6; pos[k * 3 + 2] = Math.sin(a) * Math.cos(e) * r;
    }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.9 })));
    // floating crystals in the stage colours
    for (let k = 0; k < 14; k++){
      const a = k / 14 * PI * 2 + Math.random() * 0.3, rr = 11 + Math.random() * 9;
      const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.45 + Math.random() * 0.5, 0), glow(s.crys[k % 3]));
      m.scale.y = 1.7; m.position.set(Math.cos(a) * rr, 2.2 + Math.random() * 3, Math.sin(a) * rr);
      m.userData.base = m.position.y; m.userData.ph = Math.random() * 6;
      g.add(m); g.userData.bob.push(m); g.userData.spin.push(m);
    }
    piece(s, g);
    return g;
  }
  // places n set pieces on free ground (seeded per stage so they never move), between radius r0 and r1
  function spots(n, r0, r1, rad, sd){
    seed = sd; const out = [];
    for (let k = 0, tries = 0; k < n && tries < 600; tries++){
      const a = R(0, PI * 2), r = R(r0, r1), x = Math.cos(a) * r, z = Math.sin(a) * r * 0.85;
      if (!clear(x, z, rad) || out.some(p => Math.hypot(p[0] - x, p[1] - z) < rad * 2.2)) continue;
      out.push([x, z, a]); k++;
    }
    return out;
  }
  const toonGlow = (c, k) => U.toon(c, { emissive: c, emissiveIntensity: k == null ? 0.6 : k });
  function piece(s, g){
    const add = (geom, mat, x, y, z, o) => { const m = new THREE.Mesh(geom, mat); m.position.set(x, y, z); if (o && o.rot) m.rotation.set(o.rot[0], o.rot[1], o.rot[2]); if (o && o.scale) m.scale.set(o.scale[0], o.scale[1], o.scale[2]); m.raycast = () => {}; g.add(m); return m; };
    const c = s.crys;
    if (s.piece === 'mushrooms'){
      spots(16, 5.5, 17, 0.7, 901).forEach(([x, z], k) => {
        const h = R(0.35, 0.9), col = c[k % 3];
        add(new THREE.CylinderGeometry(0.09 * h * 2, 0.12 * h * 2, h, 8), toonGlow(0xe8dcff, 0.25), x, h / 2, z);
        add(new THREE.SphereGeometry(0.42 * h * 1.6, 14, 8, 0, PI * 2, 0, PI / 2), toonGlow(col, 0.75), x, h, z);
      });
    } else if (s.piece === 'lilies'){
      spots(18, 5, 17, 0.6, 902).forEach(([x, z], k) => {
        add(new THREE.CylinderGeometry(R(0.45, 0.75), R(0.45, 0.75), 0.05, 14, 1, false, 0.3, PI * 1.85), toonGlow(0x2fd6a8, 0.35), x, 0.04, z, { rot: [0, R(0, 6), 0] });
        const b = add(new THREE.SphereGeometry(0.16, 10, 8), glow(c[k % 3]), x + 0.1, 0.18, z);
        g.userData.bob.push(Object.assign(b, { userData: { base: 0.18, ph: k, amp: 0.05 } }));
      });
    } else if (s.piece === 'amethyst'){
      spots(9, 6, 17, 1.1, 903).forEach(([x, z]) => {
        for (let q = 0; q < 4; q++){
          const h = R(0.9, 2.1);
          add(new THREE.CylinderGeometry(0, 0.28 * h * 0.6, h, 6), toonGlow(c[q % 3], 0.55), x + R(-0.4, 0.4), h / 2 - 0.05, z + R(-0.4, 0.4), { rot: [R(-0.35, 0.35), 0, R(-0.35, 0.35)] });
        }
      });
    } else if (s.piece === 'braziers'){
      spots(8, 6, 16, 0.8, 904).forEach(([x, z], k) => {
        add(new THREE.CylinderGeometry(0.12, 0.18, 1.2, 8), U.toon(0x3a1f3a), x, 0.6, z);
        add(new THREE.CylinderGeometry(0.42, 0.22, 0.32, 10), U.toon(0x5a2f50), x, 1.3, z);
        const f = add(new THREE.ConeGeometry(0.3, 0.8, 8), glow(k % 2 ? 0xff7a3f : 0xff4fa8), x, 1.82, z);
        g.userData.flame = (g.userData.flame || []).concat(f);
      });
    } else if (s.piece === 'lanterns'){
      spots(12, 5.5, 16, 0.6, 905).forEach(([x, z], k) => {
        const h = R(1.8, 2.8);
        add(new THREE.CylinderGeometry(0.04, 0.05, h, 6), U.toon(0x5e2a5a), x, h / 2, z);
        const l = add(new THREE.SphereGeometry(0.32, 14, 10), glow(c[k % 3]), x, h + 0.2, z, { scale: [1, 1.2, 1] });
        g.userData.bob.push(Object.assign(l, { userData: { base: h + 0.2, ph: k, amp: 0.08 } }));
      });
    } else if (s.piece === 'icespikes'){
      spots(14, 5.5, 17, 0.7, 906).forEach(([x, z], k) => {
        const h = R(1.0, 2.6);
        add(new THREE.ConeGeometry(0.32 * Math.sqrt(h), h, 5), toonGlow(c[k % 3], 0.5), x, h / 2, z, { rot: [R(-0.2, 0.2), R(0, 6), R(-0.2, 0.2)] });
      });
    } else if (s.piece === 'runes'){
      spots(6, 7, 17, 1.2, 907).forEach(([x, z], k) => {
        const ring = add(new THREE.TorusGeometry(0.9, 0.07, 8, 32), glow(c[k % 3]), x, 1.6, z, { rot: [PI / 2, 0, 0] });
        const ring2 = add(new THREE.TorusGeometry(0.6, 0.05, 8, 24), glow(c[(k + 1) % 3]), x, 1.6, z);
        add(new THREE.OctahedronGeometry(0.28, 0), glow(0xffffff), x, 1.6, z);
        ring.userData.base = 1.6; ring2.userData.base = 1.6; g.userData.spin.push(ring, ring2);
      });
    } else if (s.piece === 'obelisks'){
      spots(6, 7, 17, 1.0, 908).forEach(([x, z], k) => {
        add(new THREE.BoxGeometry(0.7, 3.2, 0.7), U.toon(0x3a2560), x, 1.6, z);
        add(new THREE.ConeGeometry(0.5, 0.7, 4), toonGlow(0xffd23f, 0.6), x, 3.55, z, { rot: [0, PI / 4, 0] });
        add(new THREE.BoxGeometry(0.74, 0.12, 0.74), toonGlow(0xffb020, 0.5), x, 2.6, z);
        add(new THREE.BoxGeometry(0.74, 0.12, 0.74), toonGlow(0xb87bff, 0.6), x, 0.9, z);
      });
    }
  }
  function setDressing(look, i){
    const key = look + ':' + i;
    const want = look === 2 ? (dressings[key] || (dressings[key] = makeDressing(i))) : look === 3 ? (dressings[key] || (dressings[key] = makeSkyDressing(i))) : null;
    if (dressing && dressing !== want && dressing.parent) SC.scene.remove(dressing);
    dressing = want;
    if (want && !want.parent) SC.scene.add(want);
    const gr = SC.scene.getObjectByName('ground'); if (gr) gr.visible = look !== 3;
    ISLE.value = look === 3 ? ISLE_R : 0;
  }
  // per-stage recolour of a stage's baked materials (cached stages are shared by both dimensions, so it is set on every swap):
  // hues are remapped into the stage's glowing palette (greens -> crys[1], wood / reds -> deep violet, blues -> crys[0],
  // pinks / purples -> crys[2]), saturation boosted; near-greys pick up a light wash of the stage colour
  const _c1 = new THREE.Color(), _h1 = {}, _h2 = {};
  const hueOf = c => { _c1.setHex(c).getHSL(_h2); return _h2.h; };
  function shadeFor(s){
    const hg = hueOf(s.crys[1]), hb = hueOf(s.crys[0]), hp = hueOf(s.crys[2]), ht = hueOf(s.tint);
    return col => {
      col.getHSL(_h1); const h = _h1.h, sat = _h1.s, l = _h1.l;
      if (sat < 0.12) return col.setHSL(ht, 0.35, Math.min(0.85, l * 0.95 + 0.04));
      if (h > 0.17 && h < 0.45) return col.setHSL(hg, Math.max(0.55, sat), Math.min(0.62, Math.max(0.34, l * 1.05 + 0.06)));   // greens
      if (h < 0.17 || h > 0.95) return col.setHSL(l > 0.6 ? hp : 0.76, Math.max(0.5, sat * 0.9), Math.min(0.66, l * 0.95 + 0.04));   // wood, red, yellow
      if (h < 0.72) return col.setHSL(hb, Math.max(0.55, sat), Math.min(0.7, Math.max(0.36, l + 0.05)));   // blues
      return col.setHSL(hp, Math.max(0.6, sat), Math.min(0.7, Math.max(0.3, l + 0.04)));                 // purples, pinks
    };
  }
  function tintStage(root, i, look){
    const f = i == null ? null : look === 3 ? shadeSky(SKY[i]) : shadeFor(SH[i]);
    root.traverse(o => {
      const m = o.isMesh && !o.userData.isOutline && o.material; if (!m || !m.color) return;
      if (!m.userData.dayColor) m.userData.dayColor = m.color.clone();
      m.color.copy(m.userData.dayColor); if (f) f(m.color);
    });
  }
  function updateDressing(dt){
    if (!dressing || !dressing.parent) return;
    const t = performance.now() / 1000, u = dressing.userData;
    u.bob.forEach(m => { m.position.y = m.userData.base + Math.sin(t * 0.8 + m.userData.ph) * (m.userData.amp || 0.35); });
    u.spin.forEach((m, k) => { if (m.geometry.type === 'TorusGeometry'){ m.rotation.z += dt * (k % 2 ? -0.9 : 0.6); m.rotation.y += dt * 0.3; } else m.rotation.y += dt * 0.6; });
    (u.flame || []).forEach((f, k) => { const s = 1 + Math.sin(t * 9 + k * 2) * 0.12; f.scale.set(1 / s, s, 1 / s); });
    (u.whirl || []).forEach((m, k) => { m.rotation.z += dt * (2.2 + (k % 3) * 0.6); });
    (u.sway || []).forEach((m, k) => { m.rotation.z = Math.sin(t * 1.3 + k) * 0.12; m.rotation.x = Math.cos(t * 1.1 + k * 0.7) * 0.06; });
    (u.drift || []).forEach(m => { m.position.x = m.userData.x0 + Math.sin(t * 0.05 + m.userData.ph) * 3; });
    (u.wave || []).forEach((m, k) => { m.material.opacity = 0.32 + Math.sin(t * 0.7 + k * 1.7) * 0.14; m.rotation.y = m.userData.ry + Math.sin(t * 0.2 + k) * 0.15; });
  }
  /* ---------- Sky Isles (Season 2, dimension 3): every stage is an island above the clouds ----------
     Same stage layouts, re-lit per stage (SKY below): a bright gradient sky dome (deep blue top -> pale / warm horizon), pastel
     ground, a light pastel remap of the props, drifting fluff, a sun with a soft glow, puffy clouds overhead, a sea of clouds
     below the island's edge, distant floating islands with waterfalls, and one set piece per stage (pinwheels, hot-air balloons,
     kites, wind chimes, rainbows, cloud pillars, aurora ribbons, golden sun arches). Only while a Sky Isles save is loaded. */
  const SKY = [
    { ground: ['#8fe07a', '#7fd06a'], top: 0x2f8ff0, hor: 0xd6f2ff, hemi: [0xffffff, 0x7fbf6a, 1.25], sun: [0xfff6e0, 1.7], tint: 0xf4fff0, fx: 0xffffff, cl: [0xffffff, 0xf2f8ff, 0xffffff], acc: [0xff6b5e, 0xffd23f, 0x5fb8ff], piece: 'pinwheels' },
    { ground: ['#7fe0c8', '#70d0b8'], top: 0x3a9cff, hor: 0xdff6ff, hemi: [0xffffff, 0x6abfa8, 1.25], sun: [0xf4fbff, 1.7], tint: 0xeefcff, fx: 0xeaf8ff, cl: [0xffffff, 0xeaf6ff, 0xffffff], acc: [0xff8a5c, 0x5fb8ff, 0xffd23f], piece: 'balloons' },
    { ground: ['#a6dc8a', '#96cc7a'], top: 0x2a84e6, hor: 0xc8e8ff, hemi: [0xf4fbff, 0x6a9f5a, 1.2], sun: [0xffffff, 1.7], tint: 0xf0f8ff, fx: 0xffffff, cl: [0xffffff, 0xe6f2ff, 0xf6fbff], acc: [0xff5f8f, 0x63dccb, 0xffd23f], piece: 'kites' },
    { ground: ['#f2c890', '#e6b880'], top: 0x5a7cf0, hor: 0xffc49a, hemi: [0xfff0e0, 0xa8784a, 1.2], sun: [0xffd8a8, 1.65], tint: 0xfff0dc, fx: 0xffe2c8, cl: [0xfff2e6, 0xffd8c8, 0xffe8d8], acc: [0xffd23f, 0xffb020, 0xfff1b0], piece: 'bells', warm: true },
    { ground: ['#ffcadf', '#f5bad2'], top: 0x7fa8ff, hor: 0xffe4f2, hemi: [0xfff4fa, 0xc88aa8, 1.25], sun: [0xfff0f6, 1.7], tint: 0xfff0f8, fx: 0xffc8e4, cl: [0xffffff, 0xffeef8, 0xfff6fb], acc: [0xff6b5e, 0xffd23f, 0x5fb8ff], piece: 'rainbow' },
    { ground: ['#eaf5ff', '#dbeeff'], top: 0x4a98ff, hor: 0xf2f9ff, hemi: [0xffffff, 0x9ab8d8, 1.3], sun: [0xffffff, 1.75], tint: 0xf6fbff, fx: 0xffffff, cl: [0xffffff, 0xf0f6ff, 0xe6f0ff], acc: [0x9ff3ff, 0xc8e6ff, 0xffffff], piece: 'cloudpillars' },
    { ground: ['#b8aef0', '#a89ee0'], top: 0x23409e, hor: 0xa8f0e6, hemi: [0xf0f0ff, 0x6a6ab0, 1.2], sun: [0xe8fff8, 1.6], tint: 0xf0eeff, fx: 0xc8fff0, cl: [0xf4f2ff, 0xe0f8ff, 0xffffff], acc: [0x7dffc8, 0x9f8fff, 0x7ef0ff], piece: 'aurora' },
    { ground: ['#ffe08a', '#f5d07a'], top: 0x4a90ff, hor: 0xfff2c8, hemi: [0xfffaf0, 0xc8a050, 1.25], sun: [0xfff2c0, 1.8], tint: 0xfff8e6, fx: 0xffe8a0, cl: [0xffffff, 0xfff6dc, 0xffffff], acc: [0xffd23f, 0xffb020, 0xffffff], piece: 'arches' }
  ];
  function skyEnv(i){ const s = SKY[i]; return { ground: s.ground, sky: s.hor, fog: [40, 130], hemi: s.hemi, sun: s.sun }; }
  // pastel remap of a stage's props: greys -> soft white, greens -> fresh light green, wood / reds -> warm cream-gold, blues -> sky blue,
  // purples / pinks -> the stage's tint hue
  function shadeSky(s){
    const ht = hueOf(s.tint), warm = s.warm;
    return col => {
      col.getHSL(_h1); const h = _h1.h, sat = _h1.s, l = _h1.l;
      if (sat < 0.12) return col.setHSL(ht, 0.25, Math.min(0.93, l * 0.75 + 0.25));
      if (h > 0.17 && h < 0.45) return col.setHSL(warm ? 0.22 : 0.3, Math.max(0.45, sat * 0.9), Math.min(0.72, Math.max(0.5, l * 0.9 + 0.18)));
      if (h < 0.17 || h > 0.95) return col.setHSL(0.1, Math.max(0.5, sat * 0.85), Math.min(0.8, Math.max(0.55, l * 0.8 + 0.25)));
      if (h < 0.72) return col.setHSL(0.56, Math.max(0.6, sat), Math.min(0.8, Math.max(0.55, l + 0.14)));
      return col.setHSL(ht === 0 ? 0.9 : ht, Math.max(0.5, sat * 0.8), Math.min(0.85, Math.max(0.6, l + 0.15)));
    };
  }
  // a puffy cloud: a few overlapping soft spheres
  function cloud(g, x, y, z, sc, col){
    const c = new THREE.Group(); c.position.set(x, y, z); c.scale.setScalar(sc);
    const mat = U.toon(col, { emissive: col, emissiveIntensity: 0.35 });
    [[0, 0, 0, 1.3], [1.3, -0.2, 0.2, 1.0], [-1.3, -0.25, -0.1, 1.05], [0.5, 0.6, -0.2, 0.9], [-0.6, 0.5, 0.3, 0.8], [2.2, -0.45, 0, 0.7], [-2.2, -0.45, 0.1, 0.65]]
      .forEach(([a, b, d, r]) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), mat); m.position.set(a, b, d); m.scale.y = 0.75; m.raycast = () => {}; c.add(m); });
    g.add(c); return c;
  }
  function makeSkyDressing(i){
    const s = SKY[i], g = new THREE.Group(); g.name = 'skyDressing';
    g.userData.spin = []; g.userData.bob = []; g.userData.whirl = []; g.userData.sway = []; g.userData.drift = []; g.userData.wave = [];
    const sky = new THREE.Mesh(new THREE.SphereGeometry(150, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(s.top) }, hor: { value: new THREE.Color(s.hor) } },
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 hor; varying vec3 vP; void main(){ float h = clamp(normalize(vP).y, 0.0, 1.0); gl_FragColor = vec4(mix(hor, top, pow(h, 0.6)), 1.0); }'
    }));
    sky.renderOrder = -10; sky.raycast = () => {}; g.add(sky);
    // sun + soft glow
    const sunM = new THREE.Mesh(new THREE.SphereGeometry(6, 28, 20), new THREE.MeshBasicMaterial({ color: s.warm ? 0xffe2a8 : 0xfffbe8, fog: false }));
    sunM.position.set(-34, 40, -90); g.add(sunM);
    const hc = document.createElement('canvas'); hc.width = hc.height = 128;
    const hx = hc.getContext('2d'), gr = hx.createRadialGradient(64, 64, 6, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,240,1)'); gr.addColorStop(0.3, 'rgba(255,240,190,.55)'); gr.addColorStop(1, 'rgba(255,240,190,0)');
    hx.fillStyle = gr; hx.fillRect(0, 0, 128, 128);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(hc), transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
    halo.scale.set(52, 52, 1); halo.position.copy(sunM.position).add(new THREE.Vector3(0, 0, -2)); g.add(halo);
    seed = 7100 + i * 17;
    // clouds overhead (slowly drifting) and a sea of clouds around the island's edge
    for (let k = 0; k < 9; k++){
      const a = R(0, PI * 2), r = R(55, 95), c = cloud(g, Math.cos(a) * r, R(16, 34), Math.sin(a) * r - 10, R(2.2, 4.2), s.cl[k % 3]);
      c.userData.x0 = c.position.x; c.userData.ph = R(0, 6); g.userData.drift.push(c);
    }
    for (let k = 0; k < 30; k++){
      const a = k / 30 * PI * 2 + R(-0.1, 0.1), r = R(40, 85);
      cloud(g, Math.cos(a) * r, R(-22, -12), Math.sin(a) * r, R(4.5, 7), s.cl[k % 3]);
    }
    for (let k = 0; k < 14; k++){ const a = k / 14 * PI * 2 + R(-0.15, 0.15), r = R(20, 34); cloud(g, ISLE_C[0] + Math.cos(a) * r, R(-16, -9), ISLE_C[1] + Math.sin(a) * r, R(3, 4.5), s.cl[k % 3]); }
    makeIsland(s, g, i);
    // distant floating islands: rock cone under a grass cap, a little tree, a waterfall pouring off the edge
    const rock = U.toon(0xc9b28a), grass = U.toon(new THREE.Color(s.ground[0]).getHex()), fallM = new THREE.MeshBasicMaterial({ color: 0xdff6ff, transparent: true, opacity: 0.7, fog: true });
    for (let k = 0; k < 6; k++){
      const a = -PI / 2 + (k - 2.5) * 0.42 + R(-0.12, 0.12), r = R(58, 78), isl = new THREE.Group(), sc = R(1.8, 3);
      isl.position.set(Math.cos(a) * r, R(12, 22), Math.sin(a) * r - 8); isl.scale.setScalar(sc);
      const m1 = new THREE.Mesh(new THREE.ConeGeometry(2.2, 3.4, 7), rock); m1.rotation.x = PI; m1.position.y = -1.7; isl.add(m1);
      const m2 = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.2, 0.45, 12), grass); isl.add(m2);
      const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.9, 6), U.toon(0xf2e8d8)); tr.position.set(0.6, 0.65, 0.2); isl.add(tr);
      const lf = new THREE.Mesh(new THREE.SphereGeometry(0.6, 10, 8), U.toon(TCS.data.SKY_LEAVES[(i + k) % 8][0])); lf.position.set(0.6, 1.3, 0.2); isl.add(lf);
      if (k % 2 === 0){ const wf = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 6), fallM); wf.position.set(-1.2, -2.8, 1.6); isl.add(wf); }
      isl.traverse(o => { o.raycast = () => {}; });
      isl.userData.base = isl.position.y; isl.userData.ph = R(0, 6); isl.userData.amp = 0.5;
      g.add(isl); g.userData.bob.push(isl);
    }
    skyPiece(s, g);
    return g;
  }
  // the island the player stands on: jagged grass top (shares the ground's checker texture), grass lip, dirt band, a rock
  // cone tapering far below, hanging roots, a waterfall pouring off the back edge, and pebbles floating underneath
  function makeIsland(s, g, i){
    const isl = new THREE.Group(); isl.name = 'skyIsland'; g.add(isl);
    const N = 72, ring = (k, f, y, jit) => { const a = k / N * PI * 2, r = isleEdge(a) * f + (jit ? jit[k % N] : 0); return [ISLE_C[0] + Math.cos(a) * r, y, ISLE_C[1] + Math.sin(a) * r]; };
    // top: a fan whose UVs match the big ground plane (240 wide, centred at (1, 0, 1)) so the checker lines up exactly
    const gnd = SC.scene.getObjectByName('ground'), pos = [ISLE_C[0], 0, ISLE_C[1]], uv = [(ISLE_C[0] - 1 + 120) / 240, (1 - ISLE_C[1] + 120) / 240], idx = [];
    for (let k = 0; k < N; k++){ const [x, , z] = ring(k, 1, 0); pos.push(x, 0, z); uv.push((x - 1 + 120) / 240, (1 - z + 120) / 240); idx.push(0, ((k + 1) % N) + 1, k + 1); }
    const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); tg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); tg.setIndex(idx); tg.computeVertexNormals();
    const top = new THREE.Mesh(tg, gnd ? gnd.material : U.toon(new THREE.Color(s.ground[0]).getHex())); isl.add(top);
    // side bands: rings of vertices stitched into strips
    seed = 8300 + i * 31;
    const jit = Array.from({ length: N }, () => R(-0.9, 0.9));
    const strip = (rings, mat) => {
      const p = [], ix = [];
      rings.forEach(([f, y, j]) => { for (let k = 0; k < N; k++) p.push(...ring(k, f, y, j)); });
      for (let r = 0; r < rings.length - 1; r++) for (let k = 0; k < N; k++){ const a = r * N + k, b = r * N + (k + 1) % N, c = a + N, d = b + N; ix.push(a, b, c, b, d, c); }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); geo.setIndex(ix);
      const m = new THREE.Mesh(geo.toNonIndexed(), mat); m.geometry.computeVertexNormals(); isl.add(m); return m;
    };
    const grassC = new THREE.Color(s.ground[1]).multiplyScalar(0.82).getHex();
    const j2 = jit.map(v => v * 1.6), j3 = jit.map((v, k) => v * 2.4 + Math.sin(k * 1.7) * 1.2), j4 = jit.map((v, k) => v * 3 + Math.cos(k * 2.3) * 1.5);
    strip([[1, 0.02], [1.005, -0.7], [0.99, -1.1, jit]], U.toon(grassC));
    strip([[0.99, -1.1, jit], [0.975, -2.6, j2], [0.94, -3.6, j2]], U.toon(0xb3784a));
    strip([[0.94, -3.6, j2], [0.8, -6.5, j3], [0.6, -10.5, j4], [0.38, -15, j3], [0.18, -20, j2], [0.03, -25]], U.toon(0xcdb38c));
    // darker rock streaks
    for (let k = 0; k < 14; k++){
      const a = R(0, PI * 2), r = isleEdge(a) * 0.8, rk = new THREE.Mesh(new THREE.DodecahedronGeometry(R(1.4, 2.6), 0), U.toon(k % 2 ? 0xa88f6c : 0xbfa37c));
      rk.position.set(ISLE_C[0] + Math.cos(a) * r, R(-10, -5), ISLE_C[1] + Math.sin(a) * r); rk.rotation.set(R(0, 3), R(0, 3), 0); isl.add(rk);
    }
    // hanging roots
    const rootM = U.toon(0x8a5a33);
    for (let k = 0; k < 26; k++){
      const a = R(0, PI * 2), r = isleEdge(a) * R(0.9, 0.97), h = R(2.5, 6);
      const rt = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.03, h, 5), rootM); rt.position.set(ISLE_C[0] + Math.cos(a) * r, -3 - h / 2, ISLE_C[1] + Math.sin(a) * r); rt.rotation.z = R(-0.15, 0.15); isl.add(rt);
    }
    // waterfall off the back edge (the side the camera looks at), with a foam lip and spray clouds below
    const wa = -PI / 2 + 0.35, wr = isleEdge(wa), wx = Math.cos(wa) * wr, wz = Math.sin(wa) * wr, cx = ISLE_C[0], cz = ISLE_C[1];
    const water = U.toon(0x8fd8ff, { emissive: 0x4fb0ff, emissiveIntensity: 0.2 });
    const pool = new THREE.Mesh(new THREE.CircleGeometry(2.4, 20), water); pool.rotation.x = -PI / 2; pool.position.set(cx + wx * 0.88, 0.03, cz + wz * 0.88); pool.scale.set(1, 1.6, 1); pool.rotation.z = -wa; isl.add(pool);
    const fall = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 30), new THREE.MeshBasicMaterial({ color: 0xdff6ff, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
    fall.position.set(cx + wx * 1.02, -15, cz + wz * 1.02); fall.rotation.y = -wa + PI / 2; isl.add(fall); g.userData.wave.push(fall); fall.userData.ry = fall.rotation.y;
    cloud(g, cx + wx * 1.06, -28, cz + wz * 1.06, 3.2, 0xffffff);
    // pebbles floating under the island
    for (let k = 0; k < 9; k++){
      const a = R(0, PI * 2), r = R(19, 32), pb = new THREE.Group(), sc = R(0.6, 1.6);
      pb.position.set(ISLE_C[0] + Math.cos(a) * r, R(-12, -4), ISLE_C[1] + Math.sin(a) * r); pb.scale.setScalar(sc);
      const m1 = new THREE.Mesh(new THREE.ConeGeometry(1, 1.6, 6), U.toon(0xcdb38c)); m1.rotation.x = PI; m1.position.y = -0.8; pb.add(m1);
      const m2 = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1, 0.3, 6), U.toon(grassC)); pb.add(m2);
      pb.userData.base = pb.position.y; pb.userData.ph = R(0, 6); pb.userData.amp = 0.4; g.add(pb); g.userData.bob.push(pb);
    }
    isl.traverse(o => { o.raycast = () => {}; });
  }
  function skyPiece(s, g){
    const ispots = (n, r0, r1, rad, sd) => spots(n + 4, r0, r1, rad, sd).filter(([x, z]) => onIsle(x, z, 1.2 + rad)).slice(0, n);
    const add = (geom, mat, x, y, z, o) => { const m = new THREE.Mesh(geom, mat); m.position.set(x, y, z); if (o && o.rot) m.rotation.set(o.rot[0], o.rot[1], o.rot[2]); if (o && o.scale) m.scale.set(o.scale[0], o.scale[1], o.scale[2]); m.raycast = () => {}; (o && o.parent || g).add(m); return m; };
    const grp = (x, y, z) => { const q = new THREE.Group(); q.position.set(x, y, z); g.add(q); return q; };
    const c = s.acc, white = U.toon(0xffffff), gold = U.toon(0xffd23f, { emissive: 0xffb020, emissiveIntensity: 0.35 });
    if (s.piece === 'pinwheels'){
      ispots(12, 5.5, 17, 0.6, 1901).forEach(([x, z], k) => {
        const h = R(1.4, 2.2);
        add(new THREE.CylinderGeometry(0.04, 0.05, h, 6), white, x, h / 2, z);
        const w = grp(x, h, z + 0.06); w.rotation.y = R(-0.6, 0.6);
        const hub = new THREE.Group(); w.add(hub);
        for (let q = 0; q < 4; q++){ const b = add(new THREE.ConeGeometry(0.22, 0.5, 3), U.toon(c[(k + q) % 3]), 0, 0.25, 0, { parent: new THREE.Group() }); b.parent.rotation.z = q * PI / 2; hub.add(b.parent); }
        add(new THREE.SphereGeometry(0.07, 8, 6), gold, 0, 0, 0.02, { parent: hub });
        g.userData.whirl.push(hub);
      });
    } else if (s.piece === 'balloons'){
      for (let k = 0; k < 6; k++){
        const a = R(0, PI * 2), r = R(9, 22), b = grp(Math.cos(a) * r, R(6, 13), Math.sin(a) * r * 0.8 - 4);
        add(new THREE.SphereGeometry(1, 16, 12), U.toon(c[k % 3]), 0, 0, 0, { parent: b, scale: [1, 1.15, 1] });
        add(new THREE.TorusGeometry(0.98, 0.07, 6, 24), white, 0, 0, 0, { parent: b, rot: [PI / 2, 0, 0] });
        add(new THREE.CylinderGeometry(0.45, 0.2, 0.6, 10), U.toon(c[(k + 1) % 3]), 0, -1.15, 0, { parent: b });
        add(new THREE.BoxGeometry(0.42, 0.34, 0.42), U.toon(0xc9955a), 0, -1.75, 0, { parent: b });
        b.userData.base = b.position.y; b.userData.ph = k; b.userData.amp = 0.6; g.userData.bob.push(b);
      }
    } else if (s.piece === 'kites'){
      ispots(7, 7, 17, 0.8, 1903).forEach(([x, z], k) => {
        const h = R(5, 8), kt = grp(x + R(-1, 1), h, z - 1.5);
        add(new THREE.OctahedronGeometry(0.7, 0), U.toon(c[k % 3], { emissive: c[k % 3], emissiveIntensity: 0.15 }), 0, 0, 0, { parent: kt, scale: [0.8, 1.2, 0.12] });
        for (let q = 0; q < 4; q++) add(new THREE.BoxGeometry(0.22, 0.08, 0.04), U.toon(c[(k + q + 1) % 3]), Math.sin(q) * 0.15, -1 - q * 0.38, 0, { parent: kt, rot: [0, 0, q * 0.5] });
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, 0.1, z), new THREE.Vector3(kt.position.x, h - 0.6, kt.position.z)]), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 }));
        line.raycast = () => {}; g.add(line);
        g.userData.sway.push(kt);
      });
    } else if (s.piece === 'bells'){
      ispots(7, 6, 16, 0.8, 1904).forEach(([x, z], k) => {
        add(new THREE.CylinderGeometry(0.07, 0.09, 2.6, 8), U.toon(0xf2e8d8), x, 1.3, z);
        add(new THREE.BoxGeometry(1.2, 0.1, 0.1), gold, x, 2.6, z);
        const ch = grp(x, 2.55, z);
        [-0.45, 0, 0.45].forEach((dx, q) => { add(new THREE.CylinderGeometry(0.012, 0.012, 0.4, 4), white, dx, -0.2, 0, { parent: ch }); add(new THREE.ConeGeometry(0.16, 0.32, 10, 1, true), gold, dx, -0.5, 0, { parent: ch }); });
        g.userData.sway.push(ch);
      });
    } else if (s.piece === 'rainbow'){
      const cols = [0xff6b6b, 0xffa94f, 0xffe066, 0x7fe08a, 0x6fb8ff, 0xb48cff];
      [[-16, -20, 13], [14, -22, 10]].forEach(([x, z, r]) => cols.forEach((cc, q) => {
        add(new THREE.TorusGeometry(r - q * 0.42, 0.22, 8, 40, PI), U.toon(cc, { emissive: cc, emissiveIntensity: 0.3 }), x, -6, z);
      }));
      ispots(8, 6, 15, 0.6, 1905).forEach(([x, z]) => cloud(g, x, 0.4, z, 0.4, 0xffffff));
    } else if (s.piece === 'cloudpillars'){
      ispots(7, 7, 17, 1.0, 1906).forEach(([x, z], k) => {
        const n = 3 + (k % 3);
        for (let q = 0; q < n; q++) cloud(g, x, 0.5 + q * 1.1, z, 0.45 - q * 0.04, s.cl[q % 3]);
        const st = add(new THREE.OctahedronGeometry(0.35, 0), U.toon(0x9ff3ff, { emissive: 0x9ff3ff, emissiveIntensity: 0.6 }), x, 0.9 + n * 1.1, z, { scale: [1, 1.5, 1] });
        st.userData.base = st.position.y; st.userData.ph = k; st.userData.amp = 0.2; g.userData.bob.push(st); g.userData.spin.push(st);
      });
    } else if (s.piece === 'aurora'){
      const cols = [0x7dffc8, 0x9f8fff, 0x7ef0ff, 0xff9ce0];
      for (let k = 0; k < 5; k++){
        const m = add(new THREE.PlaneGeometry(60, 9, 1, 1), new THREE.MeshBasicMaterial({ color: cols[k % 4], transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }),
          R(-20, 20), R(24, 36), -70 + k * 6);
        m.userData.ry = R(-0.3, 0.3); m.rotation.y = m.userData.ry; g.userData.wave.push(m);
      }
      ispots(9, 6, 17, 0.8, 1907).forEach(([x, z], k) => {
        const h = R(0.8, 1.8);
        add(new THREE.ConeGeometry(0.3 * Math.sqrt(h), h, 6), U.toon(c[k % 3], { emissive: c[k % 3], emissiveIntensity: 0.45 }), x, h / 2, z, { rot: [R(-0.2, 0.2), 0, R(-0.2, 0.2)] });
      });
    } else if (s.piece === 'arches'){
      ispots(5, 8, 17, 1.4, 1908).forEach(([x, z, a]) => {
        const ar = grp(x, 0, z); ar.rotation.y = -a + PI / 2;
        [-1, 1].forEach(sd => add(new THREE.CylinderGeometry(0.22, 0.26, 3.2, 10), U.toon(0xfff6dc), sd * 1.1, 1.6, 0, { parent: ar }));
        add(new THREE.TorusGeometry(1.1, 0.2, 8, 24, PI), gold, 0, 3.2, 0, { parent: ar });
        const sun = add(new THREE.SphereGeometry(0.32, 14, 10), new THREE.MeshBasicMaterial({ color: 0xffe066 }), 0, 3.6, 0, { parent: ar });
        sun.userData.base = 3.6; sun.userData.ph = x; sun.userData.amp = 0.12; g.userData.bob.push(sun);
      });
    }
  }
  const texCache = {};
  function ptex(shape){
    if (texCache[shape]) return texCache[shape];
    const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
    x.fillStyle = '#fff';
    if (shape === 'leaf'){ x.translate(32, 32); x.rotate(0.6); x.beginPath(); x.ellipse(0, 0, 26, 14, 0, 0, PI * 2); x.fill(); x.strokeStyle = 'rgba(0,0,0,.35)'; x.lineWidth = 4; x.stroke(); }
    else if (shape === 'star'){ const g = x.createRadialGradient(32, 32, 0, 32, 32, 30); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,.8)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, 0, 64, 64); x.fillStyle = '#fff'; x.fillRect(30, 4, 4, 56); x.fillRect(4, 30, 56, 4); }
    else { x.beginPath(); x.arc(32, 32, 24, 0, PI * 2); x.fill(); x.strokeStyle = 'rgba(80,110,140,.35)'; x.lineWidth = 4; x.stroke(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return texCache[shape] = t;
  }
  let parts = null;
  const BOX = { x: [-18, 14], y: [0, 14], z: [-22, 12] };
  function makeParticles(kind){
    if (parts){ SC.scene.remove(parts.pts); parts.pts.geometry.dispose(); parts.pts.material.dispose(); parts = null; }
    const f = FX[kind]; if (!f) return;
    const n = Math.round(f.n * (low() ? 0.3 : 1));
    const pos = new Float32Array(n * 3), ph = new Float32Array(n);
    for (let i = 0; i < n; i++){ pos[i * 3] = U.rand(BOX.x[0], BOX.x[1]); pos[i * 3 + 1] = U.rand(BOX.y[0], BOX.y[1]); pos[i * 3 + 2] = U.rand(BOX.z[0], BOX.z[1]); ph[i] = Math.random() * 6.28; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ color: f.color, size: f.size, map: ptex(f.shape), transparent: true, depthWrite: false, alphaTest: f.add ? 0 : 0.3,
      blending: f.add ? THREE.AdditiveBlending : THREE.NormalBlending, fog: true });
    const pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.raycast = () => {}; pts.name = 'worldParticles';
    SC.scene.add(pts);
    parts = { pts, f, ph, n, t: 0 };
  }
  function updateParticles(dt){
    if (!parts) return;
    const p = parts.pts.geometry.attributes.position, a = p.array, f = parts.f; parts.t += dt;
    for (let i = 0; i < parts.n; i++){
      const k = i * 3, ph = parts.ph[i];
      a[k + 1] -= (f.fall * (0.7 + (ph % 1) * 0.6)) * dt;
      a[k] += Math.sin(parts.t * 0.9 + ph) * f.sway * dt + 0.15 * dt;
      a[k + 2] += Math.cos(parts.t * 0.7 + ph * 1.3) * f.sway * 0.6 * dt;
      if (a[k + 1] < 0 || a[k + 1] > BOX.y[1] || a[k] > BOX.x[1]){
        a[k] = U.rand(BOX.x[0], BOX.x[1]); a[k + 2] = U.rand(BOX.z[0], BOX.z[1]); a[k + 1] = f.fall > 0 ? BOX.y[1] : U.rand(0, 2);
      }
    }
    p.needsUpdate = true;
    if (f.add) parts.pts.material.opacity = 0.75 + Math.sin(parts.t * 3) * 0.25;
  }

  /* ---------- title-screen life: idle workers + animals ---------- */
  let life = null;
  function buildLife(){
    const g = new THREE.Group(); g.name = 'titleLife'; const items = [];
    const worker = (x, z, ry, shirt, hat) => {
      const w = M.group(g, [x, 0, z]); w.rotation.y = ry;
      M.part('box', [0.5, 0.55, 0.36, 0.12], shirt, { parent: w, pos: [0, 0.75, 0], abs: 0.035 });
      [-1, 1].forEach(sd => M.part('capsule', [0.11, 0.25], 0x3866c9, { parent: w, pos: [sd * 0.13, 0.27, 0], abs: 0.03 }));
      const head = M.part('sphere', [0.27, 12, 9], 0xffc9a0, { parent: w, pos: [0, 1.28, 0], abs: 0.035 });
      M.part('sphere', [0.29, 12, 8], hat, { parent: head, pos: [0, 0.1, 0], scale: [1, 0.7, 1], abs: 0.03 });
      [-1, 1].forEach(sd => M.part('sphere', [0.045, 6, 5], 0x1b1b1b, { parent: head, pos: [sd * 0.09, 0.02, 0.24], outline: false }));
      const arm = M.group(w, [0, 0.95, 0.12]);
      M.part('capsule', [0.09, 0.3], shirt, { parent: arm, pos: [0.28, 0, 0.12], rot: [PI / 2, 0, 0], abs: 0.03 });
      M.part('cyl', [0.04, 0.045, 0.9, 6], 0xd9a066, { parent: arm, pos: [0.28, 0, 0.55], rot: [PI / 2, 0, 0], abs: 0.025 });
      M.part('box', [0.08, 0.22, 0.24, 0.03], 0xc8d3dc, { parent: arm, pos: [0.28, -0.08, 0.95], abs: 0.03 });
      const st = M.group(g, [x + Math.sin(ry) * 1.05, 0, z + Math.cos(ry) * 1.05]);
      M.part('cyl', [0.42, 0.5, 0.5, 10], 0x8a5a33, { parent: st, pos: [0, 0.25, 0], abs: 0.035 });
      M.part('cyl', [0.36, 0.36, 0.03, 10], 0xf2cf8c, { parent: st, pos: [0, 0.51, 0], outline: false });
      w.add(U.blobShadow(0.55, 0.25));
      items.push({ kind: 'worker', w, arm, ph: Math.random() * 6 });
    };
    worker(4.6, 3.2, -2.3, 0x2f7de1, 0xffc928); worker(-4.4, -3.6, 0.9, 0x3bb54a, 0xff8a1c);
    const bunny = (cx, cz, r, col) => {
      const b = M.group(g);
      M.part('sphere', [0.28, 10, 8], col, { parent: b, pos: [0, 0.28, 0], scale: [0.9, 0.85, 1.15], abs: 0.03 });
      M.part('sphere', [0.18, 10, 8], col, { parent: b, pos: [0, 0.5, 0.26], abs: 0.03 });
      [-1, 1].forEach(sd => M.part('capsule', [0.05, 0.22], col, { parent: b, pos: [sd * 0.07, 0.78, 0.22], rot: [-0.2, 0, sd * 0.15], abs: 0.02 }));
      M.part('sphere', [0.09, 6, 5], 0xffffff, { parent: b, pos: [0, 0.32, -0.3], outline: false });
      [-1, 1].forEach(sd => M.part('sphere', [0.03, 5, 4], 0x1b1b1b, { parent: b, pos: [sd * 0.08, 0.55, 0.41], outline: false }));
      b.add(U.blobShadow(0.35, 0.22));
      items.push({ kind: 'hop', o: b, cx, cz, r, ph: Math.random() * 6, sp: U.rand(0.25, 0.4) });
    };
    bunny(6.5, -1, 1.2, 0xf4efe8); bunny(-6.5, 3.5, 1.0, 0xc8a27a); bunny(1.5, 6.2, 1.1, 0xf4efe8);
    const bird = (r, y, sp, col) => {
      const b = M.group(g);
      M.part('sphere', [0.22, 10, 8], col, { parent: b, scale: [0.9, 0.8, 1.3], abs: 0.025 });
      M.part('cone', [0.06, 0.16, 5], 0xffb300, { parent: b, pos: [0, 0, 0.32], rot: [PI / 2, 0, 0], outline: false });
      const wings = [-1, 1].map(sd => { const p = M.group(b, [sd * 0.12, 0.05, 0]); M.part('box', [0.4, 0.04, 0.22, 0.02], col, { parent: p, pos: [sd * 0.2, 0, 0], abs: 0.02 }); return p; });
      items.push({ kind: 'bird', o: b, wings, r, y, sp, ph: Math.random() * 6 });
    };
    bird(15, 10, 0.3, 0xff6b5e); bird(18, 12, -0.25, 0x2f7de1);
    return { g, items, t: 0 };
  }
  function updateLife(dt){
    if (!life || !life.g.visible) return;
    const t = life.t += dt;
    for (const it of life.items){
      if (it.kind === 'worker'){ const s = (t * 1.3 + it.ph) % 1; it.arm.rotation.x = s < 0.25 ? -1.3 + s * 4 * 1.9 : 0.6 - (s - 0.25) / 0.75 * 1.9; it.w.position.y = Math.max(0, Math.sin(t * 2.6 + it.ph)) * 0.03; }
      else if (it.kind === 'hop'){ const a = t * it.sp + it.ph, hop = Math.abs(Math.sin(t * 5 + it.ph));
        it.o.position.set(it.cx + Math.cos(a) * it.r, hop * 0.25, it.cz + Math.sin(a) * it.r); it.o.rotation.y = -a; }
      else { const a = t * it.sp + it.ph; it.o.position.set(Math.cos(a) * it.r, it.y + Math.sin(t * 1.7 + it.ph) * 0.4, Math.sin(a) * it.r);
        it.o.rotation.y = -a + (it.sp > 0 ? 0 : PI); it.wings.forEach((w, k) => { w.rotation.z = (k ? -1 : 1) * Math.sin(t * 12 + it.ph) * 0.7; }); }
    }
  }

  /* ---------- stage switching + transition ---------- */
  const cache = {};
  let current = null, stage = -1, fadeEl = null, popT = 99;
  function overlay(){
    if (fadeEl && fadeEl.isConnected) return fadeEl;
    fadeEl = document.createElement('div'); fadeEl.id = 'world-fade'; fadeEl.className = 'passthrough';
    fadeEl.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:45;opacity:0;background:radial-gradient(circle at 45% 50%,#ffffff 0%,#ffffff 45%,#fff6dc 100%)';
    (document.getElementById('ui-layer') || document.body).appendChild(fadeEl);
    return fadeEl;
  }
  function banner(text){
    const L = document.getElementById('ui-layer'); if (!L) return;
    const el = document.createElement('div'); el.className = 'outlined passthrough world-banner'; el.textContent = text;
    // centre it over the play area left of the icon column + shop (mirrors scene.js / ui.css --shop-w, --ib) and size it to fit
    const W = window.innerWidth, H = window.innerHeight, phone = W < 600;
    const playW = phone ? W : Math.max(200, W - U.clamp(W * 0.36, 290, 540) - U.clamp(H * 0.064, 50, 64) - 48);
    const fs = Math.max(22, Math.min(64, W * 0.08, playW * 0.9 / (text.length * 0.52)));
    el.style.cssText = 'position:absolute;left:' + (phone ? W / 2 : playW / 2 + 12) + 'px;top:40%;transform:translate(-50%,-50%) scale(0);font-size:' + fs + 'px;--stroke:6px;z-index:44;pointer-events:none;white-space:nowrap';
    L.appendChild(el);
    U.tween(0.45, k => { el.style.transform = 'translate(-50%,-50%) scale(' + k + ')'; }, { ease: 'outBack' });
    U.tween(0.5, k => { el.style.opacity = String(1 - k); }, { delay: 2.0, done(){ el.remove(); } });
  }
  let shownDim = 1;
  const fxKind = (look, i) => look === 2 ? 'shadow' : look === 3 ? 'sky' : STAGES[i].fx;
  function swapNow(i){
    if (current) SC.scene.remove(current.root);
    current = cache[i] || (cache[i] = buildStage(i));
    SC.scene.add(current.root);
    const look = curDim();
    applyEnv(look === 2 ? shadowEnv(i) : look === 3 ? skyEnv(i) : STAGES[i].env);
    if (look === 2) FX.shadow.color = SH[i].fx;
    if (look === 3) FX.sky.color = SKY[i].fx;
    makeParticles(fxKind(look, i));
    setDressing(look, i); shownDim = look; tintStage(current.root, look > 1 ? i : null, look);
    stage = i; popT = 0; current.uni.value = 0;
  }
  let fading = null;
  function setStage(i, opts){
    opts = opts || {};
    i = ((Math.floor(i) % 8) + 8) % 8;
    if (i === stage && !opts.force && shownDim === curDim()) return;
    if (fading){ fading.cancel(); fading = null; }
    const el = overlay();
    if (opts.fade === false || stage < 0){ el.style.opacity = '0'; swapNow(i); if (opts.banner) banner(stageName(i)); return; }
    const from = parseFloat(el.style.opacity) || 0;
    fading = U.tween(0.22 * (1 - from), k => { el.style.opacity = String(from + (1 - from) * k); }, { ease: 'linear', done(){
      swapNow(i);
      if (opts.species){ try { SC.tree.setSpecies(TCS.data.SPECIES[i]); } catch(e){} }
      fading = U.tween(0.5, k => { el.style.opacity = String(1 - k); }, { ease: 'outQuad', delay: 0.06, done(){ fading = null; if (opts.banner) banner(stageName(i)); } });
    } });
  }
  function stateStage(){ try { const d = TCS.state.data; const v = d.speciesIndex != null ? d.speciesIndex : (d.species || 0); return ((v % 8) + 8) % 8; } catch(e){ return 0; } }

  // title showcase: start on Oak Meadow, then tour every stage
  const SHOWCASE_EVERY = 16;
  let showT = 0;
  function titleTick(dt){
    if (SC.mode !== 'orbit' || (TCS.state && TCS.state.loaded)) return;
    showT += dt;
    if (showT > SHOWCASE_EVERY){ showT = 0; setStage(stage + 1, { species: true }); }
  }

  SC.onUpdate(dt => {
    if (current && popT < 3){ popT += dt; current.uni.value = popT; }
    updateParticles(dt); updateLife(dt); titleTick(dt); updateDressing(dt);
  });
  bus.on('sceneMode', m => {
    if (!life){ life = buildLife(); SC.addToWorld(life.g); }
    life.g.visible = m === 'orbit';
    if (life.g.visible) for (const it of life.items) if (it.o) U.popIn(it.o, 1, 0.5);
    if (m === 'orbit'){ showT = 0; }
  });
  bus.on('menuOpen', () => { showT = 0; });
  bus.on('load', () => setStage(stateStage(), { fade: stage >= 0 }));
  bus.on('rebirth', () => setStage(stateStage()));                    // tree is hidden mid-cinematic: swap under a white flash
  bus.on('rebirthCinematicEnd', () => { if (stateStage() !== stage) setStage(stateStage()); banner(stageName(stage)); });
  bus.on('settings', s => { if (s && current && parts && Math.round(parts.f.n * (s.graphics === 'low' ? 0.3 : 1)) !== parts.n) makeParticles(fxKind(shownDim, stage)); });
  bus.on('unload', () => { if (shownDim > 1 && stage >= 0) setTimeout(() => { if (curDim() === 1 && shownDim > 1) setStage(stage, { force: true, fade: false }); }, 0); });   // left the Shadow Realm / Sky Isles for the menu

  swapNow(0);

  TCS.world = {
    setStage, get stage(){ return stage; }, STAGES, NAMES, stageName, clear, vignette,
    get life(){ return life; },
    drawCalls(){ return current ? current.root.children.length : 0; }
  };
})();
