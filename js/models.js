/* models.js: procedural 3-D models built from primitives, in metres.
   Archer dimensions follow the BAE 6x6 brochure: 14.3 m long, 3.0 m wide, 3.4 m high,
   52-calibre (8.06 m) barrel. Vehicle frame: +X forward (line of fire), +Y up, +Z right. */
(function () {
  'use strict';
  const T = window.THREE;
  if (!T) return;

  function std(color, rough, metal) { return new T.MeshStandardMaterial({ color: color, roughness: rough, metalness: metal || 0 }); }
  const M = {
    green: std(0x586f33, 0.78, 0.05), green2: std(0x495d2a, 0.82, 0.05), green3: std(0x3b4c23, 0.86, 0.05),
    dark: std(0x1f2224, 0.9, 0.2), rubber: std(0x18191b, 0.97, 0), steel: std(0x4a4e52, 0.5, 0.65),
    glass: std(0x0f1c27, 0.12, 0.7), copper: std(0xb4703a, 0.4, 0.8), alu: std(0xb9bbb6, 0.4, 0.8),
    shell: std(0x4c5527, 0.7, 0.1), yellow: std(0xd9b521, 0.7, 0), tan: std(0x8d7f5c, 0.9, 0), tan2: std(0x73684c, 0.92, 0),
    wood: std(0x7a6140, 0.9, 0), sand: std(0xa3916a, 0.95, 0), grey: std(0x6b6f6a, 0.8, 0.1), enemy: std(0x5d5a3c, 0.85, 0.05),
    burnt: std(0x141312, 1, 0), trunk: std(0x4a3a28, 0.95, 0), leaf: std(0x2f4a26, 0.9, 0), leaf2: std(0x3d5a2c, 0.9, 0),
    lamp: new T.MeshBasicMaterial({ color: 0xd8ecff }), red: new T.MeshBasicMaterial({ color: 0xb02a22 })
  };

  function mesh(geo, m, x, y, z, parent) {
    const o = new T.Mesh(geo, m);
    o.position.set(x || 0, y || 0, z || 0);
    if (parent) parent.add(o);
    return o;
  }
  function box(w, h, d, m, x, y, z, parent) { return mesh(new T.BoxGeometry(w, h, d), m, x, y, z, parent); }
  // cylinder whose axis lies along 'x', 'y' or 'z'
  function cyl(r1, r2, len, m, x, y, z, parent, axis, seg) {
    const g = new T.CylinderGeometry(r1, r2, len, seg || 20);
    if (axis === 'x') g.rotateZ(-Math.PI / 2); else if (axis === 'z') g.rotateX(Math.PI / 2);
    return mesh(g, m, x, y, z, parent);
  }
  // side profile [[x,y]...] extruded across the vehicle (along z), centred on z0
  function prism(pts, width, m, parent, z0) {
    const s = new T.Shape();
    pts.forEach(function (p, i) { if (i) s.lineTo(p[0], p[1]); else s.moveTo(p[0], p[1]); });
    const g = new T.ExtrudeGeometry(s, { depth: width, bevelEnabled: false });
    g.translate(0, 0, -width / 2 + (z0 || 0));
    return mesh(g, m, 0, 0, 0, parent);
  }
  // Fewer draw calls: meshes that never move relative to each other and share a material become one mesh.
  // `movers` are the nodes that animate or that a wreck changes; each is merged on its own, and tagged
  // parts (tyres, tarps, nets, glass) are left as they are.
  const _inv = new T.Matrix4(), _rel = new T.Matrix4();
  function mergeStatic(root, movers) {
    root.updateMatrixWorld(true);
    const stop = new Set(movers); stop.add(root);
    stop.forEach(function (node) {
      const buckets = new Map();
      (function walk(o) {
        o.children.forEach(function (c) {
          if (stop.has(c) || c.userData.part) return;
          if (c.isMesh && !c.isInstancedMesh && !Array.isArray(c.material) && !c.material.map && !c.customDepthMaterial) {
            const k = c.material.uuid + (c.castShadow ? 's' : '');
            if (!buckets.has(k)) buckets.set(k, []);
            buckets.get(k).push(c);
          }
          walk(c);
        });
      })(node);
      _inv.copy(node.matrixWorld).invert();
      buckets.forEach(function (list) {
        if (list.length < 2) return;
        const parts = list.map(function (m) {
          const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
          g.applyMatrix4(_rel.multiplyMatrices(_inv, m.matrixWorld));
          return g;
        });
        let n = 0;
        parts.forEach(function (g) { n += g.attributes.position.count; });
        const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
        let o = 0;
        parts.forEach(function (g) { pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); o += g.attributes.position.count; g.dispose(); });
        const geo = new T.BufferGeometry();
        geo.setAttribute('position', new T.BufferAttribute(pos, 3)); geo.setAttribute('normal', new T.BufferAttribute(nor, 3));
        geo.computeBoundingSphere();
        const merged = new T.Mesh(geo, list[0].material);
        merged.castShadow = list[0].castShadow; merged.receiveShadow = true;
        list.forEach(function (m) { m.parent.remove(m); });
        node.add(merged);
      });
    });
  }
  function shadows(root) { root.traverse(function (o) { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } }); }
  function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  /* ---------- Archer ---------- */
  const TRUNNION_H = 3.0, BARREL_FWD = 6.9;

  let tireGeo = null;
  function wheel(x, side) {
    if (!tireGeo) {
      tireGeo = new T.LatheGeometry([[0.48, -0.31], [0.72, -0.31], [0.8, -0.23], [0.8, 0.23], [0.72, 0.31], [0.48, 0.31]].map(function (p) { return new T.Vector2(p[0], p[1]); }), 30);
      tireGeo.rotateX(Math.PI / 2);
    }
    const g = new T.Group();
    g.position.set(x, 0.8, side * 1.19);
    mesh(tireGeo, M.rubber, 0, 0, 0, g);
    cyl(0.5, 0.5, 0.5, M.green3, 0, 0, 0, g, 'z', 24);
    cyl(0.2, 0.24, 0.1, M.green2, 0, 0, side * 0.27, g, 'z', 12);
    for (let i = 0; i < 10; i++) {               // wheel nuts
      const a = i / 10 * Math.PI * 2;
      cyl(0.03, 0.03, 0.06, M.dark, Math.cos(a) * 0.33, Math.sin(a) * 0.33, side * 0.26, g, 'z', 6);
    }
    for (let i = 0; i < 22; i++) {               // tread blocks
      const a = i / 22 * Math.PI * 2, b = box(0.16, 0.05, 0.6, M.rubber, Math.cos(a) * 0.81, Math.sin(a) * 0.81, 0, g);
      b.rotation.z = a + Math.PI / 2;
    }
    return g;
  }

  function buildArcher() {
    const g = new T.Group();                     // origin: on the ground below the trunnions
    const body = new T.Group(); g.add(body);     // sprung mass, rocks when the gun fires

    // chassis, articulation, axles
    box(8.7, 0.45, 1.1, M.dark, 0.95, 1.12, 0, body);
    box(4.6, 0.45, 1.1, M.dark, 8.2, 1.12, 0, body);
    cyl(0.34, 0.34, 0.95, M.dark, 5.6, 1.15, 0, body, 'y');
    box(1.0, 0.3, 0.55, M.dark, 5.6, 1.15, 0, body);
    [8.3, 1.25, -0.5].forEach(function (x) {
      cyl(0.15, 0.15, 2.3, M.dark, x, 0.8, 0, g, 'z', 12);
      g.add(wheel(x, 1)); g.add(wheel(x, -1));
    });
    box(1.6, 0.25, 0.35, M.dark, 0.375, 0.95, 0.8, g); box(1.6, 0.25, 0.35, M.dark, 0.375, 0.95, -0.8, g);

    // fenders
    [1, -1].forEach(function (s) {
      box(2.1, 0.08, 0.7, M.green2, 8.3, 1.74, s * 1.17, body);
      const f1 = box(0.6, 0.08, 0.7, M.green2, 9.5, 1.56, s * 1.17, body); f1.rotation.z = -0.65;
      const f2 = box(0.6, 0.08, 0.7, M.green2, 7.1, 1.56, s * 1.17, body); f2.rotation.z = 0.65;
      box(3.9, 0.08, 0.7, M.green2, 0.375, 1.74, s * 1.17, body);
      const r1 = box(0.6, 0.08, 0.7, M.green2, 2.52, 1.56, s * 1.17, body); r1.rotation.z = -0.65;
      box(0.06, 0.55, 0.66, M.rubber, -1.62, 1.42, s * 1.17, body);       // mud flap
    });

    // nose and engine bay
    prism([[8.5, 1.35], [10.5, 1.35], [10.5, 2.0], [10.15, 2.3], [8.5, 2.55]], 2.3, M.green, body);
    box(0.06, 0.55, 1.5, M.dark, 10.52, 1.7, 0, body);
    for (let i = 0; i < 5; i++) box(0.08, 0.04, 1.5, M.green3, 10.54, 1.5 + i * 0.1, 0, body);
    box(0.3, 0.38, 2.95, M.green3, 10.6, 1.2, 0, body);                    // bumper
    [1, -1].forEach(function (s) {
      box(0.06, 0.14, 0.3, M.lamp, 10.76, 1.24, s * 1.1, body);
      box(0.06, 0.1, 0.16, M.lamp, 10.76, 1.24, s * 0.72, body);
      box(1.3, 0.5, 0.05, M.dark, 9.4, 1.85, s * 1.16, body);              // side grille
      box(0.5, 0.08, 0.08, M.green3, 10.3, 2.42, s * 1.0, body);           // lifting eye
    });

    // armoured cab
    prism([[6.2, 1.35], [8.6, 1.35], [8.6, 2.35], [8.25, 3.15], [6.45, 3.15], [6.2, 2.9]], 2.9, M.green, body);
    const ws = box(0.05, 0.7, 2.5, M.glass, 8.45, 2.77, 0, body); ws.rotation.z = 0.412;
    const post = box(0.07, 0.78, 0.1, M.green2, 8.46, 2.77, 0, body); post.rotation.z = 0.412;
    [1, -1].forEach(function (s) {
      box(0.95, 0.5, 0.05, M.glass, 7.62, 2.72, s * 1.45, body);
      box(0.6, 0.5, 0.05, M.glass, 6.72, 2.72, s * 1.45, body);
      box(0.04, 1.55, 0.04, M.green3, 7.1, 2.2, s * 1.46, body);           // door seam
      box(0.04, 1.0, 0.04, M.green3, 8.15, 1.9, s * 1.46, body);
      box(0.16, 0.04, 0.05, M.dark, 7.25, 2.3, s * 1.48, body);            // handle
      box(0.7, 0.05, 0.3, M.dark, 7.5, 1.05, s * 1.5, body);               // step
      box(0.7, 0.05, 0.3, M.dark, 7.5, 0.7, s * 1.55, body);
      box(0.05, 0.05, 0.4, M.dark, 8.62, 2.85, s * 1.62, body);            // mirror arm
      box(0.06, 0.42, 0.22, M.dark, 8.66, 2.72, s * 1.84, body);
      box(0.1, 0.08, 0.2, M.red, 6.19, 1.6, s * 1.25, body);
    });
    box(1.4, 0.06, 1.2, M.green2, 7.0, 3.18, 0, body);                     // roof hatch plate
    cyl(0.09, 0.09, 1.7, M.dark, 6.0, 2.55, -1.25, body, 'y', 10);         // exhaust
    box(0.5, 1.1, 1.9, M.green2, 5.98, 1.95, 0.15, body);                  // box behind cab

    // remote weapon station on the cab roof
    const rws = new T.Group(); rws.position.set(7.45, 3.18, 0.35); body.add(rws);
    cyl(0.3, 0.32, 0.14, M.green3, 0, 0.07, 0, rws, 'y', 16);
    box(0.5, 0.42, 0.34, M.green2, 0, 0.36, 0, rws);
    box(0.3, 0.26, 0.2, M.dark, 0.05, 0.4, -0.3, rws);                     // sight
    box(0.34, 0.26, 0.2, M.green3, -0.02, 0.32, 0.3, rws);                 // ammunition box
    cyl(0.035, 0.035, 1.15, M.dark, 0.7, 0.42, 0.14, rws, 'x', 8);
    cyl(0.055, 0.055, 0.5, M.dark, 0.22, 0.42, 0.14, rws, 'x', 8);

    // rear unit: deck and equipment boxes
    box(3.5, 0.12, 2.9, M.green3, 3.55, 1.5, 0, body);
    box(1.6, 1.25, 2.8, M.green, 4.4, 2.19, 0, body);
    box(1.45, 1.0, 2.8, M.green2, 2.82, 2.06, 0, body);
    [1, -1].forEach(function (s) {
      for (let i = 0; i < 2; i++) {
        box(0.66, 0.95, 0.03, M.green3, 4.02 + i * 0.76, 2.2, s * 1.41, body);
        box(0.12, 0.03, 0.04, M.dark, 4.02 + i * 0.76, 2.2, s * 1.43, body);
      }
      box(1.2, 0.7, 0.03, M.green3, 2.82, 2.06, s * 1.41, body);
      cyl(0.02, 0.02, 1.4, M.dark, 4.4, 2.95, s * 1.3, body, 'x', 6);      // hand rail
      cyl(0.02, 0.02, 0.14, M.dark, 3.75, 2.88, s * 1.3, body, 'y', 6);
      cyl(0.02, 0.02, 0.14, M.dark, 5.05, 2.88, s * 1.3, body, 'y', 6);
    });

    // rear stabiliser (lowered)
    [1, -1].forEach(function (s) {
      const arm = box(0.22, 1.5, 0.22, M.green3, -3.45, 0.85, s * 1.0, body); arm.rotation.z = -0.5;
      cyl(0.07, 0.07, 1.2, M.steel, -3.2, 1.15, s * 0.78, body, 'y', 10).rotation.z = -0.5;
    });
    box(0.7, 0.1, 2.7, M.green3, -3.85, 0.05, 0, g);
    const blade = box(0.1, 0.6, 2.7, M.green2, -4.12, 0.3, 0, g); blade.rotation.z = 0.25;

    // turntable and gun module
    cyl(1.2, 1.25, 0.22, M.dark, 0, 1.78, 0, body, 'y', 28);
    const turret = new T.Group(); turret.position.set(0, 0, 0); body.add(turret);
    const side = [[-3.6, 1.9], [0.9, 1.9], [1.2, 2.5], [0.65, 3.36], [-3.25, 3.4], [-3.7, 2.9]];
    prism(side, 0.94, M.green, turret, 0.98);
    prism(side, 0.94, M.green, turret, -0.98);
    box(2.0, 0.55, 1.1, M.green2, -2.6, 2.18, 0, turret);
    box(1.9, 0.5, 1.02, M.green3, -2.65, 3.1, 0, turret);                  // roof bridge over the breech
    [1, -1].forEach(function (s) {
      box(2.6, 0.04, 0.7, M.green3, -1.5, 3.4, s * 0.98, turret);           // roof plates
      box(1.5, 0.7, 0.03, M.green3, -1.9, 2.55, s * 1.455, turret);         // access panels
      box(1.2, 0.5, 0.03, M.green3, -0.2, 2.5, s * 1.455, turret);
      box(0.1, 0.03, 0.04, M.dark, -1.9, 2.55, s * 1.47, turret);
      cyl(0.012, 0.02, 2.4, M.dark, -3.0, 4.6, s * 1.25, turret, 'y', 6);   // whip antennas
      cyl(0.05, 0.05, 0.2, M.dark, -3.0, 3.5, s * 1.25, turret, 'y', 8);
      box(0.3, 0.2, 0.18, M.green3, 0.55, 3.2, s * 1.2, turret);            // smoke dischargers
    });
    box(0.5, 0.3, 0.4, M.green3, -3.55, 2.4, 0, turret);

    // elevating mass: pivots on the trunnions
    const cradle = new T.Group(); cradle.position.set(0, TRUNNION_H, 0); turret.add(cradle);
    cyl(0.15, 0.15, 1.06, M.steel, 0, 0, 0, cradle, 'z', 16);
    box(2.6, 0.56, 0.72, M.green2, 0.35, 0, 0, cradle);
    box(0.35, 0.2, 0.3, M.green3, 1.2, 0.38, 0, cradle);                    // muzzle velocity radar
    cyl(0.075, 0.075, 2.3, M.steel, 1.7, 0.3, 0.2, cradle, 'x', 12);        // recuperator
    cyl(0.075, 0.075, 2.3, M.steel, 1.7, -0.3, -0.2, cradle, 'x', 12);      // recoil brake
    box(0.14, 0.75, 0.6, M.green3, 2.8, 0, 0, cradle);

    const recoil = new T.Group(); cradle.add(recoil);                       // slides back when fired
    box(0.62, 0.52, 0.52, M.steel, -0.86, 0, 0, recoil);                    // breech
    cyl(0.15, 0.168, 2.0, M.green, 0.45, 0, 0, recoil, 'x', 24);
    cyl(0.106, 0.132, 4.65, M.green, 3.775, 0, 0, recoil, 'x', 24);
    cyl(0.118, 0.118, 0.12, M.green3, 1.5, 0, 0, recoil, 'x', 24);
    cyl(0.17, 0.17, 0.8, M.green2, BARREL_FWD - 0.4, 0, 0, recoil, 'x', 20); // multi-baffle muzzle brake
    for (let i = 0; i < 3; i++) box(0.15, 0.16, 0.37, M.dark, BARREL_FWD - 0.66 + i * 0.26, 0, 0, recoil);
    cyl(0.078, 0.078, 0.02, M.dark, BARREL_FWD + 0.001, 0, 0, recoil, 'x', 16);
    const muzzle = new T.Object3D(); muzzle.position.set(BARREL_FWD, 0, 0); recoil.add(muzzle);

    shadows(g);
    mergeStatic(g, [body, turret, cradle, recoil]);
    return { group: g, body: body, turret: turret, cradle: cradle, recoil: recoil, muzzle: muzzle, trunnionH: TRUNNION_H, barrelFwd: BARREL_FWD };
  }

  /* ---------- 155 mm shell (L15 proportions, 874 mm with fuze), nose along +X ---------- */
  let shellParts = null;
  function buildShell() {
    if (!shellParts) {
      const v = function (a) { return a.map(function (p) { return new T.Vector2(p[0], p[1]); }); };
      const bodyG = new T.LatheGeometry(v([[0, 0], [0.064, 0], [0.0775, 0.085], [0.0775, 0.47], [0.071, 0.56], [0.058, 0.65], [0.04, 0.735], [0.031, 0.765]]), 20);
      const fuzeG = new T.LatheGeometry(v([[0.031, 0.765], [0.028, 0.8], [0.016, 0.86], [0.006, 0.874], [0, 0.874]]), 16);
      const bandG = new T.CylinderGeometry(0.0797, 0.0797, 0.036, 20); bandG.translate(0, 0.118, 0);
      const ringG = new T.CylinderGeometry(0.0768, 0.0752, 0.02, 20); ringG.translate(0, 0.5, 0);
      [bodyG, fuzeG, bandG, ringG].forEach(function (g) { g.translate(0, -0.36, 0); g.rotateZ(-Math.PI / 2); });
      shellParts = [[bodyG, M.shell], [fuzeG, M.alu], [bandG, M.copper], [ringG, M.yellow]];
    }
    const g = new T.Group(), spin = new T.Group();
    g.add(spin);
    shellParts.forEach(function (p) { mesh(p[0], p[1], 0, 0, 0, spin); });
    box(0.12, 0.004, 0.03, M.yellow, 0.02, 0.0778, 0, spin);                // stencil stripe, shows the spin
    return { group: g, spin: spin };
  }

  /* ---------- target: a towed-gun battery position ----------
     Generic equipment of the other side, in a darker, worn olive. Parts are tagged so a wreck
     can lose its tyres, tarps, nets and glass, and a damaged one can scorch. */
  const E = {
    body: std(0x4a4f35, 0.8, 0.1), body2: std(0x3d422c, 0.84, 0.1), cab: std(0x50553a, 0.78, 0.12),
    tarp: std(0x6b664a, 0.96, 0), tarp2: std(0x5d5940, 0.96, 0), tank: std(0x545a3d, 0.55, 0.3),
    metal: std(0x2f312b, 0.55, 0.55), barrel: std(0x3f4430, 0.6, 0.35), earth: std(0x5b4d37, 1, 0),
    crate: std(0x5a5434, 0.9, 0), crate2: std(0x4a452b, 0.9, 0), brass: std(0x9a8443, 0.4, 0.75),
    cloth: std(0x5f6143, 0.97, 0), cloth2: std(0x4c4f37, 0.97, 0), canister: std(0x3d4a35, 0.6, 0.3),
    burnt: std(0x161412, 1, 0), burnt2: std(0x221b16, 1, 0.1), rust: std(0x2c2019, 0.95, 0.2)
  };
  function tag(o, part) { o.userData.part = part; return o; }

  let netTex = null;
  function netMaterial() {
    if (!netTex) {
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const g = c.getContext('2d'), r = rng(9), cols = ['#4b5233', '#5d6140', '#6d6847', '#3f4530', '#55583a'];
      for (let i = 0; i < 2600; i++) {                      // garnish: leaf-shaped scraps tied to the mesh
        const x = r() * 256, y = r() * 256, w = 3 + r() * 9, h = 2 + r() * 5;
        g.save(); g.translate(x, y); g.rotate(r() * 6.28); g.fillStyle = cols[(r() * cols.length) | 0];
        g.beginPath(); g.ellipse(0, 0, w, h, 0, 0, 6.28); g.fill(); g.restore();
      }
      g.globalCompositeOperation = 'destination-out';         // holes, so light falls through in spots
      for (let i = 0; i < 260; i++) { g.beginPath(); g.arc(r() * 256, r() * 256, 2 + r() * 6, 0, 6.28); g.fill(); }
      netTex = new T.CanvasTexture(c); netTex.wrapS = netTex.wrapT = T.RepeatWrapping; netTex.repeat.set(2, 2);
    }
    return new T.MeshStandardMaterial({ map: netTex, alphaTest: 0.5, side: T.DoubleSide, roughness: 1 });
  }
  // a net draped over poles: height falls off from each pole top
  function camoNet(w, d, poles) {
    const geo = new T.PlaneGeometry(w, d, 18, 18); geo.rotateX(-Math.PI / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      let h = 0.25;
      poles.forEach(function (q) { h = Math.max(h, q[2] - 0.32 * Math.hypot(x - q[0], z - q[1])); });
      p.setY(i, h + Math.sin(x * 2.1) * Math.cos(z * 1.7) * 0.06);
    }
    geo.computeVertexNormals();
    const mat = netMaterial(), net = tag(new T.Mesh(geo, mat), 'net');
    net.customDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map: mat.map, alphaTest: 0.5 });
    const g = new T.Group(); g.add(net);
    poles.forEach(function (q) { tag(cyl(0.04, 0.05, q[2], E.metal, q[0], q[2] / 2, q[1], g, 'y', 6), 'net'); });
    return g;
  }

  function truckWheel(x, side, g) {
    const w = new T.Group(); w.position.set(x, 0.56, side * 1.06); g.add(w);
    if (!tireGeo) wheel(0, 1);
    const t = tag(mesh(tireGeo, M.rubber, 0, 0, 0, w), 'tire'); t.scale.set(0.7, 0.7, 0.85);
    cyl(0.3, 0.3, 0.42, E.body2, 0, 0, 0, w, 'z', 16);
    cyl(0.12, 0.15, 0.08, E.metal, 0, 0, side * 0.22, w, 'z', 10);
    return w;
  }
  // generic 6x6 army truck, about 7.6 m long; +X forward
  function truck(kind) {
    const g = new T.Group(), body = new T.Group(); g.add(body);
    box(6.8, 0.26, 0.92, M.dark, -0.3, 0.98, 0, body);                       // frame
    [2.55, -1.35, -2.75].forEach(function (x) { truckWheel(x, 1, g); truckWheel(x, -1, g); });
    [1, -1].forEach(function (s) {
      box(1.1, 0.07, 0.62, E.body2, 2.55, 1.22, s * 1.06, body);             // front fender
      box(2.6, 0.07, 0.62, E.body2, -2.05, 1.22, s * 1.06, body);            // rear fender
      box(0.9, 0.42, 0.05, E.metal, 0.9, 1.25, s * 0.98, body);              // fuel tank / step box
    });
    // bonnet, grille, bumper, lamps
    prism([[2.25, 1.1], [4.0, 1.1], [4.0, 1.78], [3.8, 1.98], [2.25, 2.04]], 1.9, E.cab, body);
    box(0.05, 0.6, 1.3, E.metal, 4.02, 1.5, 0, body);
    for (let i = 0; i < 6; i++) box(0.06, 0.03, 1.3, E.body2, 4.05, 1.27 + i * 0.09, 0, body);
    box(0.24, 0.26, 2.4, E.body2, 4.12, 1.0, 0, body);
    [1, -1].forEach(function (s) { tag(box(0.05, 0.12, 0.2, M.lamp, 4.04, 1.86, s * 0.78, body), 'glass'); });
    // cab
    prism([[0.55, 1.1], [2.3, 1.1], [2.3, 2.06], [2.12, 2.8], [0.55, 2.84]], 2.36, E.cab, body);
    const ws = tag(box(0.05, 0.62, 2.0, M.glass, 2.22, 2.42, 0, body), 'glass'); ws.rotation.z = 0.24;
    [1, -1].forEach(function (s) {
      tag(box(0.85, 0.5, 0.05, M.glass, 1.6, 2.4, s * 1.19, body), 'glass');
      box(0.04, 1.3, 0.04, E.body2, 1.0, 1.8, s * 1.19, body);              // door seam
      box(0.05, 0.36, 0.2, M.dark, 2.42, 2.32, s * 1.42, body);              // mirror
      box(0.4, 0.04, 0.04, M.dark, 2.32, 2.48, s * 1.3, body);
    });
    box(0.7, 0.08, 0.7, E.body2, 1.3, 2.88, 0, body);                        // roof hatch
    // load
    if (kind === 'radar') {
      box(3.9, 2.1, 2.36, E.body, -1.75, 2.21, 0, body);                     // equipment shelter
      [1, -1].forEach(function (s) { box(0.6, 1.5, 0.03, E.body2, -2.6, 2.05, s * 1.19, body); });
      for (let i = 0; i < 4; i++) box(0.5, 0.05, 0.03, M.dark, -0.7, 2.6 + i * 0.12, 1.19, body);
      const mast = tag(new T.Group(), 'antenna'); mast.position.set(-1.6, 3.26, 0); body.add(mast);
      cyl(0.32, 0.4, 0.3, E.metal, 0, 0.15, 0, mast, 'y', 14);
      cyl(0.08, 0.1, 1.6, E.metal, 0, 1.05, 0, mast, 'y', 8);
      const arr = new T.Group(); arr.position.set(0, 2.2, 0); arr.rotation.z = 0.28; mast.add(arr);
      box(0.12, 1.6, 2.9, E.body2, 0, 0, 0, arr);
      for (let i = 0; i < 7; i++) box(0.14, 1.5, 0.03, M.dark, 0.01, 0, -1.3 + i * 0.43, arr);
      box(0.4, 0.3, 0.6, E.metal, -0.25, -0.5, 0, arr);
    } else if (kind === 'fuel') {
      const tank = cyl(1.0, 1.0, 4.1, E.tank, -1.6, 2.15, 0, body, 'x', 22); tank.scale.set(1, 0.92, 1.12);
      [0.45, -3.65].forEach(function (x) { const c = mesh(new T.SphereGeometry(1.0, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), E.tank, x, 2.15, 0, body); c.rotation.z = x > 0 ? -Math.PI / 2 : Math.PI / 2; c.scale.set(0.92, 0.22, 1.12); });
      [-0.6, -1.6, -2.6].forEach(function (x) { cyl(0.22, 0.22, 0.16, E.metal, x, 3.08, 0, body, 'y', 12); });
      box(4.0, 0.04, 0.4, M.dark, -1.6, 3.1, 0.55, body);                    // walkway
      box(0.6, 0.9, 2.1, E.body2, -3.95, 1.55, 0, body);                     // pump cabinet
      cyl(0.3, 0.3, 0.5, M.dark, -3.95, 1.4, 1.2, body, 'z', 12);            // hose reel
    } else {
      box(4.2, 0.12, 2.4, E.body2, -1.55, 1.18, 0, body);                    // cargo bed
      [1, -1].forEach(function (s) { box(4.2, 0.6, 0.06, E.body, -1.55, 1.54, s * 1.2, body); });
      box(0.06, 0.6, 2.4, E.body, -3.62, 1.54, 0, body);
      const sh = new T.Shape(); sh.moveTo(-1.18, 0); sh.lineTo(1.18, 0); sh.lineTo(1.18, 0.9); sh.quadraticCurveTo(1.18, 1.45, 0, 1.5); sh.quadraticCurveTo(-1.18, 1.45, -1.18, 0.9); sh.lineTo(-1.18, 0);
      const tg = new T.ExtrudeGeometry(sh, { depth: 4.1, bevelEnabled: false }); tg.rotateY(Math.PI / 2); tg.translate(-3.6, 1.84, 0);
      tag(mesh(tg, E.tarp, 0, 0, 0, body), 'tarp');
      for (let i = 0; i < 4; i++) tag(box(0.05, 0.05, 2.38, E.tarp2, -3.1 + i * 1.05, 3.36, 0, body), 'tarp');
    }
    return g;
  }

  // generic towed 152/155 mm gun on its firing platform, trails split; +X is the muzzle direction
  function towedGun() {
    const g = new T.Group();
    cyl(1.05, 1.15, 0.14, E.metal, 0, 0.07, 0, g, 'y', 18);                 // firing platform
    box(1.4, 0.5, 1.4, E.body, 0, 0.8, 0, g);                               // lower carriage
    [1, -1].forEach(function (s) {
      const w = new T.Group(); w.position.set(0.25, 0.62, s * 1.18); g.add(w);
      const t = tag(mesh(tireGeo || (wheel(0, 1), tireGeo), M.rubber, 0, 0, 0, w), 'tire'); t.scale.set(0.76, 0.76, 0.9);
      cyl(0.32, 0.32, 0.46, E.body2, 0, 0, 0, w, 'z', 16);
      const tr = new T.Group(); tr.position.set(-0.5, 0.62, s * 0.4); tr.rotation.y = -s * 0.42; tr.rotation.z = 0.1; g.add(tr);
      box(4.5, 0.3, 0.3, E.body, -2.25, 0, 0, tr);                          // trail
      box(0.1, 0.75, 0.95, E.metal, -4.45, -0.28, 0, tr);                    // spade, dug in
    });
    const top = new T.Group(); top.position.set(0, 1.1, 0); g.add(top);
    box(1.6, 0.35, 1.3, E.body2, -0.1, 0.12, 0, top);
    const cradle = tag(new T.Group(), 'cradle'); cradle.position.set(0.15, 0.6, 0); cradle.rotation.z = 0.32; top.add(cradle);
    cyl(0.18, 0.18, 1.7, E.barrel, 0.6, 0, 0, cradle, 'x', 14);               // jacket
    cyl(0.12, 0.095, 4.4, E.barrel, 3.6, 0, 0, cradle, 'x', 14);              // tube
    box(0.5, 0.3, 0.42, E.metal, 5.95, 0, 0, cradle);                        // muzzle brake
    box(0.08, 0.34, 0.46, M.dark, 5.82, 0, 0, cradle); box(0.08, 0.34, 0.46, M.dark, 6.06, 0, 0, cradle);
    box(0.62, 0.46, 0.46, E.metal, -0.45, 0, 0, cradle);                     // breech
    [0.2, -0.2].forEach(function (z) { cyl(0.07, 0.07, 1.9, E.body2, 0.5, -0.24, z, cradle, 'x', 8); }); // recoil cylinders
    [1, -1].forEach(function (s) {
      const eq = cyl(0.07, 0.07, 1.2, E.body2, 0.2, 0.45, s * 0.55, top, 'x', 8); eq.rotation.z = -0.9;   // equilibrators
      const sh = box(0.06, 1.15, 1.0, E.body, 0.85, 0.75, s * 0.68, top); sh.rotation.y = s * 0.18;     // shield
    });
    box(0.06, 0.35, 2.2, E.body, 0.85, 0.05, 0, top);
    box(0.25, 0.25, 0.2, M.dark, 0.1, 0.75, 0.5, top);                        // sight
    return g;
  }
  function emplacement() {
    const g = new T.Group();
    const berm = mesh(new T.TorusGeometry(5.6, 0.9, 6, 30, Math.PI * 1.2), E.earth, 0, 0, 0, g);
    berm.rotation.x = Math.PI / 2; berm.rotation.z = Math.PI * 0.4; berm.scale.set(1, 1, 0.55);
    for (let i = 0; i < 26; i++) {
      const a = Math.PI * 0.4 + Math.PI * 1.2 * (i + 0.5) / 26;
      const b = box(0.7, 0.24, 0.36, M.sand, Math.cos(a) * 5.6, 0.58, Math.sin(a) * 5.6, g); b.rotation.y = -a + Math.PI / 2;
    }
    g.add(camoNet(13, 12, [[0, 0, 3.6], [-3.5, -2.5, 2.4], [-3.5, 2.5, 2.4], [3, 3, 2.2], [3, -3, 2.2]]));
    // ready rounds by the gun
    for (let i = 0; i < 5; i++) { const sh = shellProp(); sh.position.set(-2.5, 0.09, -2.4 + i * 0.22); sh.rotation.z = Math.PI / 2; g.add(sh); }
    for (let i = 0; i < 4; i++) box(1.1, 0.26, 0.3, i % 2 ? E.crate2 : E.crate, -3.1, 0.13 + Math.floor(i / 2) * 0.27, 1.6 + (i % 2) * 0.32, g);
    return g;
  }
  function shellProp() {
    const g = new T.Group();
    cyl(0.078, 0.078, 0.5, E.canister, 0, 0.25, 0, g, 'y', 10);
    cyl(0.078, 0.02, 0.32, E.canister, 0, 0.66, 0, g, 'y', 10);
    cyl(0.08, 0.08, 0.04, M.copper, 0, 0.08, 0, g, 'y', 10);
    return g;
  }
  function commandPost() {
    const g = new T.Group();
    const cloth = tag(new T.Group(), 'cloth'); g.add(cloth);
    box(6.2, 1.8, 4.4, E.cloth, 0, 0.9, 0, cloth);                                       // walls
    prism([[-3.25, 1.75], [3.25, 1.75], [0, 3.0]], 4.6, E.cloth2, cloth).rotation.y = Math.PI / 2;
    tag(box(0.05, 1.5, 1.1, M.dark, 3.11, 0.75, 0.6, cloth), 'cloth');                   // door
    [-1.5, 0, 1.5].forEach(function (z) { box(0.04, 0.4, 0.7, M.glass, -3.11, 1.3, z, cloth); });
    tag(cyl(0.035, 0.05, 9, E.metal, 4.6, 4.5, -2.6, g, 'y', 6), 'wire');
    const lines = new T.BufferGeometry().setFromPoints([
      new T.Vector3(4.6, 8.6, -2.6), new T.Vector3(7.2, 0, -2.6), new T.Vector3(4.6, 8.6, -2.6), new T.Vector3(2.4, 0, -4.0),
      new T.Vector3(4.6, 8.6, -2.6), new T.Vector3(4.2, 0, 0.2)]);
    g.add(tag(new T.LineSegments(lines, new T.LineBasicMaterial({ color: 0x2b2b26 })), 'wire'));
    const gen = new T.Group(); gen.position.set(-4.4, 0, 2.2); g.add(gen);           // generator on skids
    box(1.6, 0.9, 0.9, E.body, 0, 0.6, 0, gen); box(1.8, 0.1, 0.1, M.dark, 0, 0.1, 0.35, gen); box(1.8, 0.1, 0.1, M.dark, 0, 0.1, -0.35, gen);
    cyl(0.05, 0.05, 0.5, M.dark, 0.6, 1.25, 0.2, gen, 'y', 6);
    g.add(camoNet(10, 8, [[0, 0, 3.6], [-3.6, 0, 3.0], [3.6, 0, 3.0]]));
    return g;
  }
  function ammoStack() {
    const g = new T.Group(), r = rng(3);
    [[-1.4, -0.6], [0, -0.6], [1.4, -0.6], [-0.7, 0.8], [0.7, 0.8]].forEach(function (p, k) {
      box(1.2, 0.14, 1.0, M.wood, p[0], 0.07, p[1], g);                                  // pallet
      if (k === 4) { for (let i = 0; i < 12; i++) { const sh = shellProp(); sh.position.set(p[0] - 0.4 + (i % 4) * 0.26, 0.14, p[1] - 0.3 + Math.floor(i / 4) * 0.3); g.add(sh); } return; }
      const layers = 2 + Math.floor(r() * 3);
      for (let y = 0; y < layers; y++) for (let i = 0; i < 3; i++) {
        const c = box(1.1, 0.26, 0.3, y % 2 ? E.crate2 : E.crate, p[0], 0.27 + y * 0.27, p[1] - 0.32 + i * 0.32, g);
        c.rotation.y = (r() - 0.5) * 0.04;
      }
    });
    for (let i = 0; i < 6; i++) cyl(0.17, 0.17, 0.75, E.canister, 2.4 + (i % 3) * 0.38, 0.38, -0.4 + Math.floor(i / 3) * 0.4, g, 'y', 12);   // propellant containers
    return g;
  }

  // light 4x4 command vehicle, about 4.7 m long
  function jeep() {
    const g = new T.Group();
    box(4.2, 0.22, 0.8, M.dark, 0, 0.62, 0, g);
    [1.45, -1.35].forEach(function (x) { [1, -1].forEach(function (s) { const w = truckWheel(x, s, g); w.scale.setScalar(0.82); w.position.y = 0.46; w.position.z = s * 0.86; }); });
    prism([[0.7, 0.7], [2.35, 0.7], [2.35, 1.2], [2.2, 1.32], [0.7, 1.36]], 1.85, E.cab, g);           // bonnet
    prism([[-2.1, 0.7], [0.75, 0.7], [0.75, 1.45], [-2.1, 1.45]], 1.9, E.body, g);                      // tub
    tag(box(2.4, 0.75, 1.86, E.tarp, -0.7, 1.82, 0, g), 'tarp');                                         // canvas top
    const ws = tag(box(0.04, 0.5, 1.6, M.glass, 0.78, 1.72, 0, g), 'glass'); ws.rotation.z = 0.15;
    const spare = tag(mesh(tireGeo, M.rubber, -2.18, 1.1, 0, g), 'tire'); spare.rotation.y = Math.PI / 2; spare.scale.set(0.55, 0.55, 0.6);
    cyl(0.012, 0.012, 2.6, M.dark, -1.8, 2.6, 0.7, g, 'y', 4);                                           // whip antenna
    return g;
  }
  function drums() {
    const g = new T.Group(), r = rng(17), mats = [E.canister, E.tank, E.body2];
    for (let i = 0; i < 14; i++) {
      const m = mats[(r() * 3) | 0];
      if (i < 11) cyl(0.29, 0.29, 0.88, m, (i % 4) * 0.62 - 0.9, 0.44, Math.floor(i / 4) * 0.62 - 0.6, g, 'y', 14);
      else { const d = cyl(0.29, 0.29, 0.88, m, 1.9 + (i - 11) * 0.1, 0.29, (i - 11) * 0.62 - 0.6, g, 'z', 14); d.rotation.y = r() * 0.4; }
    }
    box(0.12, 0.9, 0.12, M.dark, -1.5, 0.45, 0.9, g);                                                   // hand pump
    return g;
  }
  function trench(len) {
    const g = new T.Group();
    const floor = box(len, 0.02, 0.8, std(0x2a2219, 1, 0), 0, 0.012, 0, g); floor.receiveShadow = true;
    const spoil = prism([[-0.9, 0], [0.9, 0], [0.45, 0.42], [-0.45, 0.42]], len, E.earth, g);   // earth thrown up beside it
    spoil.rotation.y = Math.PI / 2; spoil.position.z = -1.05;
    for (let i = 0; i < Math.round(len / 0.75); i++) box(0.7, 0.22, 0.34, M.sand, -len / 2 + 0.4 + i * 0.75, 0.32, -0.62, g);
    return g;
  }

  // Layout is relative to the aim point, the centre of the battery; x is downrange. `area` = side-on area in m2, `hard` = kPa to wreck by blast.
  // fragKill = expected fragment hits that wreck it (steel guns are only wrecked by a near-direct blast).
  const SITE = [
    { name: 'Gun 1', kind: 'gun', x: -14, z: -24, rot: 3.08, area: 6, hard: 100, fragKill: Infinity },
    { name: 'Gun 2', kind: 'gun', x: -10, z: -8, rot: 3.18, area: 6, hard: 100, fragKill: Infinity },
    { name: 'Gun 3', kind: 'gun', x: -15, z: 8, rot: 3.12, area: 6, hard: 100, fragKill: Infinity },
    { name: 'Gun 4', kind: 'gun', x: -11, z: 24, rot: 3.22, area: 6, hard: 100, fragKill: Infinity },
    { name: 'Ammo stack', kind: 'crates', x: 2, z: -12, rot: 0.4, area: 4, hard: 70, fragKill: 3 },
    { name: 'Ammo truck', kind: 'cargo', x: 6, z: 12, rot: -0.8, area: 18, hard: 50, fragKill: 5 },
    { name: 'Radar truck', kind: 'radar', x: 18, z: -22, rot: 0.5, area: 22, hard: 50, fragKill: 4 },
    { name: 'Command tent', kind: 'tent', x: 22, z: 4, rot: 0.2, area: 20, hard: 20, fragKill: 8 },
    { name: 'Command vehicle', kind: 'jeep', x: 14, z: 15, rot: 2.4, area: 8, hard: 40, fragKill: 3 },
    { name: 'Fuel truck', kind: 'fuel', x: 27, z: 25, rot: 1.9, area: 18, hard: 50, fragKill: 5 },
    { name: 'Fuel drums', kind: 'drums', x: 16, z: 30, rot: 0.3, area: 3, hard: 30, fragKill: 2 },
    { name: 'Prime mover 1', kind: 'cargo', x: 37, z: -10, rot: 1.62, area: 18, hard: 50, fragKill: 5, net: true },
    { name: 'Prime mover 2', kind: 'cargo', x: 38, z: 10, rot: 1.5, area: 18, hard: 50, fragKill: 5, net: true }
  ];
  function buildSite() {
    const g = new T.Group(), objects = [];
    SITE.forEach(function (d) {
      const o = d.kind === 'gun' ? towedGun() : d.kind === 'tent' ? commandPost() : d.kind === 'crates' ? ammoStack() :
        d.kind === 'jeep' ? jeep() : d.kind === 'drums' ? drums() : truck(d.kind);
      if (d.net) o.add(camoNet(10, 5.4, [[-1.6, 0, 4.0], [1.8, 0, 3.9], [-3.6, 0, 3.0]]));
      o.position.set(d.x, 0, d.z); o.rotation.y = d.rot;
      g.add(o);
      if (d.kind === 'gun') { const e = emplacement(); e.position.set(d.x, 0, d.z); e.rotation.y = d.rot; g.add(e); }
      objects.push({ name: d.name, kind: d.kind, x: d.x, z: d.z, area: d.area, hard: d.hard, fragKill: d.fragKill, group: o, rot: d.rot });
    });
    [[-4, -16, 10, 0.1], [-5, 16, 11, -0.08], [10, -2, 8, 1.4]].forEach(function (t) {           // slit trenches
      const tr = trench(t[2]); tr.position.set(t[0], 0, t[1]); tr.rotation.y = Math.PI / 2 + t[3]; g.add(tr);
    });
    const pole = cyl(0.04, 0.04, 4, M.dark, 0, 2, 0, g, 'y', 6);              // aim point marker
    const flag = box(1.1, 0.65, 0.03, M.red, 0.57, 3.6, 0, g);
    shadows(g); pole.castShadow = false; flag.castShadow = false;
    const movers = objects.map(function (o) { return o.group; });
    g.traverse(function (o) { if (o.userData.part && !o.isMesh && !o.isLineSegments) movers.push(o); });
    mergeStatic(g, movers);
    return { group: g, objects: objects };
  }
  // A wreck burns out: tyres, tarps, nets and glass go, paint chars, and the hulk slumps.
  function wreck(obj) {
    const r = rng(Math.round(obj.x * 7 + obj.z * 13));
    obj.group.traverse(function (o) {
      const p = o.userData.part;
      if (p === 'tire' || p === 'tarp' || p === 'glass' || p === 'net' || p === 'wire') { o.visible = false; return; }
      if (o.isMesh) o.material = r() < 0.7 ? E.burnt : r() < 0.6 ? E.burnt2 : E.rust;
      if (p === 'cradle') o.rotation.z = -0.06;
      if (p === 'antenna') { o.rotation.z = 1.1; o.position.y -= 0.5; }
      if (p === 'cloth') { o.scale.y = 0.22; }
    });
    const side = obj.x % 2 ? 1 : -1;
    obj.group.position.y = obj.kind === 'gun' || obj.kind === 'crates' || obj.kind === 'tent' ? 0 : -0.3;
    obj.group.rotation.z = side * (obj.kind === 'gun' ? 0.28 : 0.07);
    obj.group.rotation.x = obj.kind === 'gun' ? 0.12 : 0.05;
    if (obj.kind === 'crates') obj.group.scale.y = 0.45;
  }
  // Damaged but not destroyed: scorched paint.
  function damage(obj) {
    obj.group.traverse(function (o) {
      if (!o.isMesh || o.userData.scorched || o.userData.part === 'glass') return;
      o.material = o.material.clone(); o.material.color.multiplyScalar(0.55); o.userData.scorched = true;
    });
  }
  function restore(site) {
    // rebuild is simpler than tracking original materials
    const parent = site.group.parent, pos = site.group.position.clone();
    if (parent) parent.remove(site.group);
    const fresh = buildSite();
    fresh.group.position.copy(pos);
    if (parent) parent.add(fresh.group);
    return fresh;
  }

  window.Models = { M: M, buildArcher: buildArcher, buildShell: buildShell, buildSite: buildSite, wreck: wreck, damage: damage, restore: restore, rng: rng, TRUNNION_H: TRUNNION_H, BARREL_FWD: BARREL_FWD };
})();
