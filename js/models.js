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

  /* ---------- target: a towed-gun battery position ---------- */
  function truck(kind) {
    const g = new T.Group();
    box(6.4, 0.3, 0.9, M.dark, 0, 0.85, 0, g);
    [[2.3, 1], [2.3, -1], [-1.3, 1], [-1.3, -1], [-2.5, 1], [-2.5, -1]].forEach(function (w) {
      cyl(0.5, 0.5, 0.35, M.rubber, w[0], 0.5, w[1] * 1.05, g, 'z', 14);
    });
    prism([[1.6, 1.0], [3.3, 1.0], [3.3, 1.9], [3.0, 2.6], [1.6, 2.6]], 2.3, M.enemy, g);
    const w = box(0.05, 0.6, 1.9, M.glass, 3.17, 2.24, 0, g); w.rotation.z = 0.4;
    if (kind === 'radar') {
      box(4.2, 1.5, 2.4, M.enemy, -0.9, 1.75, 0, g);
      cyl(0.08, 0.08, 1.2, M.dark, -0.9, 3.1, 0, g, 'y', 8);
      const dish = cyl(1.3, 1.3, 0.12, M.grey, -0.9, 3.9, 0, g, 'x', 20); dish.rotation.z = 0.5; dish.scale.set(1, 1, 1.7);
    } else if (kind === 'fuel') {
      cyl(1.05, 1.05, 4.2, M.enemy, -0.9, 2.0, 0, g, 'x', 18);
      box(4.3, 0.2, 2.2, M.dark, -0.9, 1.0, 0, g);
    } else {
      box(4.2, 0.9, 2.4, M.enemy, -0.9, 1.45, 0, g);
      prism([[-3.0, 1.9], [1.2, 1.9], [1.2, 2.6], [0.9, 2.9], [-2.7, 2.9], [-3.0, 2.6]], 2.4, M.tan, g);
    }
    return g;
  }
  function towedGun() {
    const g = new T.Group();
    [1, -1].forEach(function (s) {
      cyl(0.55, 0.55, 0.3, M.rubber, 0, 0.55, s * 1.05, g, 'z', 14);
      const tr = box(4.2, 0.2, 0.25, M.enemy, -2.0, 0.35, s * 0.85, g); tr.rotation.y = s * 0.3; tr.position.z = s * 1.3;
      box(0.5, 0.25, 0.5, M.dark, -4.0, 0.12, s * 1.9, g);
    });
    box(1.4, 0.5, 1.6, M.enemy, 0, 0.9, 0, g);
    box(0.08, 1.2, 1.9, M.enemy, 0.5, 1.5, 0, g);
    const brl = new T.Group(); brl.position.set(0, 1.3, 0); brl.rotation.z = 0.5; g.add(brl);
    cyl(0.09, 0.12, 5.2, M.enemy, 2.4, 0, 0, brl, 'x', 12);
    cyl(0.15, 0.15, 0.5, M.enemy, 4.9, 0, 0, brl, 'x', 12);
    box(1.6, 0.4, 0.4, M.dark, 0.3, 0, 0, brl);
    return g;
  }
  function tent() {
    const g = new T.Group();
    prism([[-3, 0], [3, 0], [3, 1.3], [0, 2.9], [-3, 1.3]], 7, M.tan2, g);
    box(0.1, 1.9, 1.2, M.dark, 0, 0.95, 3.52, g);
    return g;
  }
  function crates() {
    const g = new T.Group();
    [[0, 0.3, 0], [1.3, 0.3, 0.1], [0.6, 0.9, 0], [-1.2, 0.3, 0.3], [0, 0.3, 1.0], [1.2, 0.3, 1.1], [0.6, 0.9, 1.0], [0.5, 1.5, 0.5]].forEach(function (p) {
      box(1.2, 0.58, 0.8, M.wood, p[0], p[1], p[2], g);
    });
    return g;
  }
  function sandbags(r, a0, a1) {
    const g = new T.Group(), n = Math.max(4, Math.round((a1 - a0) * r / 0.75));
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < n; i++) {
        const a = a0 + (a1 - a0) * (i + (row % 2) * 0.5) / n;
        const b = box(0.72, 0.26, 0.36, M.sand, Math.cos(a) * r, 0.13 + row * 0.25, Math.sin(a) * r, g);
        b.rotation.y = -a + Math.PI / 2;
      }
    }
    return g;
  }

  // Layout is relative to the aim point; x is downrange. `area` = side-on area in m2, `hard` = kPa to wreck by blast.
  // fragKill = expected fragment hits that wreck it (steel guns are only wrecked by a near-direct blast).
  const SITE = [
    { name: 'Gun 1', kind: 'gun', x: -9, z: -12, rot: 3.05, area: 6, hard: 100, fragKill: Infinity },
    { name: 'Gun 2', kind: 'gun', x: -6, z: 9, rot: 3.2, area: 6, hard: 100, fragKill: Infinity },
    { name: 'Gun 3', kind: 'gun', x: -12, z: 30, rot: 3.1, area: 6, hard: 100, fragKill: Infinity },
    { name: 'Radar truck', kind: 'radar', x: 16, z: -6, rot: 0.5, area: 22, hard: 50, fragKill: 4 },
    { name: 'Ammo truck', kind: 'cargo', x: 9, z: 18, rot: -0.8, area: 18, hard: 50, fragKill: 5 },
    { name: 'Fuel truck', kind: 'fuel', x: 24, z: 26, rot: 1.9, area: 18, hard: 50, fragKill: 5 },
    { name: 'Command tent', kind: 'tent', x: 30, z: 4, rot: 0.2, area: 20, hard: 20, fragKill: 8 },
    { name: 'Ammo stack', kind: 'crates', x: 2, z: -2, rot: 0.4, area: 4, hard: 70, fragKill: 3 }
  ];
  function buildSite() {
    const g = new T.Group(), objects = [];
    const dirt = mesh(new T.CircleGeometry(46, 40), new T.MeshStandardMaterial({ color: 0x6b5f45, roughness: 1, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12 }), 6, 0.1, 6, g);
    dirt.rotation.x = -Math.PI / 2; dirt.receiveShadow = true;
    SITE.forEach(function (d) {
      const o = d.kind === 'gun' ? towedGun() : d.kind === 'tent' ? tent() : d.kind === 'crates' ? crates() : truck(d.kind);
      o.position.set(d.x, 0, d.z); o.rotation.y = d.rot;
      g.add(o);
      objects.push({ name: d.name, kind: d.kind, x: d.x, z: d.z, area: d.area, hard: d.hard, fragKill: d.fragKill, group: o, rot: d.rot });
    });
    [[-9, -12], [-6, 9], [-12, 30]].forEach(function (p) {
      const s = sandbags(5.2, Math.PI * 0.55, Math.PI * 1.45); s.position.set(p[0], 0, p[1]); g.add(s);
    });
    const pole = cyl(0.04, 0.04, 5, M.dark, 0, 2.5, 0, g, 'y', 6);
    const flag = box(1.4, 0.8, 0.03, M.red, 0.72, 4.5, 0, g);
    shadows(g); pole.castShadow = false; flag.castShadow = false;
    return { group: g, objects: objects };
  }
  function wreck(obj) {
    obj.group.traverse(function (o) { if (o.isMesh) o.material = M.burnt; });
    obj.group.rotation.z = (obj.x % 2 ? 1 : -1) * 0.12;
    obj.group.rotation.x = 0.06;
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

  /* ---------- trees ---------- */
  function forest(n, cx, cz, rMin, rMax, seed) {
    const r = rng(seed), g = new T.Group();
    const cone = new T.ConeGeometry(1, 1, 7); cone.translate(0, 0.5, 0);
    const trunk = new T.CylinderGeometry(0.5, 0.5, 1, 6); trunk.translate(0, 0.5, 0);
    const a = new T.InstancedMesh(cone, M.leaf, n), b = new T.InstancedMesh(cone, M.leaf2, n), c = new T.InstancedMesh(trunk, M.trunk, n);
    const d = new T.Object3D();
    for (let i = 0; i < n; i++) {
      const ang = r() * Math.PI * 2, rad = Math.sqrt(rMin * rMin + r() * (rMax * rMax - rMin * rMin));
      const x = cx + Math.cos(ang) * rad, z = cz + Math.sin(ang) * rad, h = 9 + r() * 12, w = 1.8 + r() * 1.6;
      d.rotation.set(0, r() * 6, 0);
      d.position.set(x, h * 0.2, z); d.scale.set(w, h * 0.55, w); d.updateMatrix(); a.setMatrixAt(i, d.matrix);
      d.position.set(x, h * 0.52, z); d.scale.set(w * 0.72, h * 0.48, w * 0.72); d.updateMatrix(); b.setMatrixAt(i, d.matrix);
      d.position.set(x, 0, z); d.scale.set(0.38, h * 0.3, 0.38); d.updateMatrix(); c.setMatrixAt(i, d.matrix);
    }
    [a, b, c].forEach(function (m) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; g.add(m); });
    return g;
  }

  window.Models = { M: M, buildArcher: buildArcher, buildShell: buildShell, buildSite: buildSite, wreck: wreck, restore: restore, forest: forest, rng: rng, TRUNNION_H: TRUNNION_H, BARREL_FWD: BARREL_FWD };
})();
