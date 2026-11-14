/* app.js: 3-D scene, animation, effects, cameras, sound timing, charts and data panels. */
(function () {
  'use strict';
  const B = window.Ballistics, T = window.THREE, MD = window.Models, SND = window.Sound;
  const $ = function (id) { return document.getElementById(id); };
  // one hue family, light to dark in firing order (validated as an ordinal ramp on the card surface)
  const COLORS = ['#f6d2a0', '#f0b277', '#e8914f', '#d87236', '#bb5629', '#97432a'];
  const INK = { text: '#ededed', text2: '#a1a1a6', text3: '#85858b', grid: 'rgba(237,237,237,0.07)', surface: '#19191b', accent: '#f5c518', bad: '#e5484d' };
  const MONO = '"IBM Plex Mono", ui-monospace, Consolas, monospace', SANS = '"IBM Plex Sans", system-ui, sans-serif';
  const Q = new URLSearchParams(location.search);
  const TSTART = -6, SOUND_C = 340.294;
  const has3D = !!(T && MD);

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function ease(u) { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); }
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function zoneLabel(z) { return z % 1 ? Math.floor(z) + '½' : String(z); }
  function modsHtml(z) {
    let h = '<span class="mods">';
    for (let i = 0; i < Math.floor(z); i++) h += '<i></i>';
    if (z % 1) h += '<i class="h"></i>';
    return h + '</span>';
  }
  function num(v, d) { return v.toLocaleString('en-US', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 }); }

  const S = {
    t: TSTART, playing: false, started: false, speed: 'smart', factor: 1, res: null, opt: null, fx: null,
    viewMode: 'auto', view: 'gun', ev: [], sounds: [], shake: 0, follow: 0, targets: [], siteDirty: false,
    banner: false, wx: 0, wz: 0, orbit: false, sel: 0, caption: '', vpVisible: true, chartsVisible: true, chartsDirty: true
  };

  /* ================= inputs ================= */
  function readOpts() {
    return {
      R: +$('range').value * 1000, rounds: +$('rounds').value, cycle: +$('cycle').value,
      mode: document.querySelector('input[name=mode]:checked').value, sheaf: document.querySelector('input[name=sheaf]:checked').value, scatter: $('scatter').checked,
      lat: +$('lat').value, bearing: +$('bearing').value, wind: +$('wind').value, windFrom: +$('windFrom').value,
      coriolis: $('coriolis').checked
    };
  }
  function labels() {
    $('rangeVal').textContent = (+$('range').value).toFixed(1) + ' km';
    $('roundsVal').textContent = $('rounds').value;
    $('bearingVal').textContent = $('bearing').value + '°';
    const la = +$('lat').value;
    $('latVal').textContent = Math.abs(la) + '° ' + (la >= 0 ? 'N' : 'S');
    $('windVal').textContent = $('wind').value + ' m/s';
    $('windFromVal').textContent = $('windFrom').value + '°';
    $('reroll').disabled = !$('scatter').checked;
    document.querySelectorAll('input[type=range]').forEach(function (el) {
      el.style.setProperty('--p', ((el.value - el.min) / (el.max - el.min) * 100) + '%');
    });
  }
  let timer = 0;
  function schedule(ms) {
    clearTimeout(timer);
    $('note').className = 'note'; $('note').textContent = 'Calculating firing solutions…';
    timer = setTimeout(recompute, ms == null ? 240 : ms);
  }
  function recompute() {
    S.opt = readOpts();
    S.res = B.plan(S.opt);
    S.fx = B.effects();
    const rel = B.rad(S.opt.windFrom - S.opt.bearing);
    S.wx = -S.opt.wind * Math.cos(rel); S.wz = -S.opt.wind * Math.sin(rel);
    if (S.res.ok) S.res.tEnd = S.res.lastImpact + 3;           // the run stops 3 s after the last burst
    buildMission();
    warmUp();
    fillPanels();
    S.chartsDirty = true;
    resetMission(S.started);
    sizeCharts();
  }

  /* ================= 3-D scene ================= */
  let renderer = null, scene, camera, sun, land, archer, site, puffTex, glowTex, labelGun, labelTgt;
  const lights = []; let lightNext = 0;
  const puffs = []; let puffNext = 0;
  let debris = [], flashes = [], rings = [], decals = [], fires = [], clods = [], shellObjs = [];
  let ejectaTex = null, craterTex = null, earthMat = null, clodGeo = null, smokeLayer = null, fireLayer = null;
  const tmpObj = T ? new T.Object3D() : null, tmpCol = T ? new T.Color() : null;

  // Camera-facing quads drawn in one call per layer: smoke (sorted, normal blending) and flame (additive).
  function particleLayer(n, add) {
    const geo = new T.InstancedBufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    const off = new T.InstancedBufferAttribute(new Float32Array(n * 4), 4), col = new T.InstancedBufferAttribute(new Float32Array(n * 4), 4), rot = new T.InstancedBufferAttribute(new Float32Array(n), 1);
    [off, col, rot].forEach(function (a) { a.setUsage(T.DynamicDrawUsage); });
    geo.setAttribute('iOff', off); geo.setAttribute('iCol', col); geo.setAttribute('iRot', rot);
    geo.instanceCount = 0;
    const mat = new T.ShaderMaterial({
      uniforms: T.UniformsUtils.merge([T.UniformsLib.fog, { map: { value: null } }]),
      vertexShader: [
        '#include <common>',
        'attribute vec4 iOff; attribute vec4 iCol; attribute float iRot; varying vec2 vUv; varying vec4 vCol;',
        '#include <fog_pars_vertex>',
        '#include <logdepthbuf_pars_vertex>',
        'void main() {',
        '  vUv = uv; vCol = iCol;',
        '  vec4 mvPosition = modelViewMatrix * vec4(iOff.xyz, 1.0);',
        '  float c = cos(iRot), s = sin(iRot);',
        '  mvPosition.xy += mat2(c, s, -s, c) * position.xy * iOff.w;',
        '  gl_Position = projectionMatrix * mvPosition;',
        '#include <logdepthbuf_vertex>',
        '#include <fog_vertex>',
        '}'
      ].join('\n'),
      fragmentShader: [
        '#include <common>',
        'uniform sampler2D map; varying vec2 vUv; varying vec4 vCol;',
        '#include <fog_pars_fragment>',
        '#include <logdepthbuf_pars_fragment>',
        'void main() {',
        '#include <logdepthbuf_fragment>',
        '  gl_FragColor = vec4(vCol.rgb, texture2D(map, vUv).a * vCol.a);',
        '#include <fog_fragment>',
        '}'
      ].join('\n'),
      transparent: true, depthWrite: false, fog: !add, blending: add ? T.AdditiveBlending : T.NormalBlending
    });
    mat.uniforms.map.value = puffTex;
    const mesh = new T.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = add ? 3 : 2;
    return { mesh: mesh, geo: geo, off: off, col: col, rot: rot, n: n, mat: mat };
  }
  const liveSmoke = [], liveFire = [];
  function writeLayers() {
    liveSmoke.length = 0; liveFire.length = 0;
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    for (let i = 0; i < puffs.length; i++) {
      const p = puffs[i];
      if (!p.live) continue;
      p.d = (p.x - cx) * (p.x - cx) + (p.y - cy) * (p.y - cy) + (p.z - cz) * (p.z - cz);
      (p.add ? liveFire : liveSmoke).push(p);
    }
    liveSmoke.sort(function (a, b) { return b.d - a.d; });               // far to near
    [[smokeLayer, liveSmoke], [fireLayer, liveFire]].forEach(function (pair) {
      const L = pair[0], list = pair[1], n = Math.min(list.length, L.n), o = L.off.array, c = L.col.array, r = L.rot.array;
      for (let i = 0; i < n; i++) {
        const p = list[i];
        o[i * 4] = p.x; o[i * 4 + 1] = p.y; o[i * 4 + 2] = p.z; o[i * 4 + 3] = p.sz;
        c[i * 4] = p.r; c[i * 4 + 1] = p.g; c[i * 4 + 2] = p.b; c[i * 4 + 3] = p.a; r[i] = p.rot;
      }
      L.geo.instanceCount = n;
      L.off.needsUpdate = true; L.col.needsUpdate = true; L.rot.needsUpdate = true;
    });
  }
  const v1 = T ? new T.Vector3() : null, v2 = T ? new T.Vector3() : null, focus = T ? new T.Vector3() : null;
  const XAXIS = T ? new T.Vector3(1, 0, 0) : null;
  const V = {
    gun: { az: 62, el: 7, dist: 28, min: 8, max: 260, fov: 40 },
    shell: { az: 150, el: 10, dist: 4.6, min: 2, max: 600, fov: 55 },
    arc: { az: 82, el: 7, dist: 1, min: 0.35, max: 3, fov: 40 },
    target: { az: 75, el: 8, dist: 80, min: 25, max: 1200, fov: 40 }
  };
  const V0 = JSON.parse(JSON.stringify(V));            // defaults, for "reset view"
  const CAM = { view: '', key: '', az: 0, el: 0, dist: 0 };   // what the camera shows, eased toward V

  function canvasTex(size, draw) {
    const c = document.createElement('canvas'); c.width = c.height = size;
    draw(c.getContext('2d'), size);
    return new T.CanvasTexture(c);
  }
  function label(text) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 128;
    const g = c.getContext('2d');
    const paint = function () {
      g.clearRect(0, 0, 512, 128);
      g.font = '500 54px ' + SANS; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineWidth = 10; g.lineJoin = 'round'; g.strokeStyle = 'rgba(15,15,16,0.85)'; g.strokeText(text, 256, 64);
      g.fillStyle = INK.text; g.fillText(text, 256, 64);
    };
    paint();
    const tex = new T.CanvasTexture(c);
    if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(function () { paint(); tex.needsUpdate = true; });
    const sp = new T.Sprite(new T.SpriteMaterial({ map: tex, transparent: true, depthTest: false, sizeAttenuation: false, fog: false }));
    sp.scale.set(0.2, 0.05, 1); sp.renderOrder = 10;
    return sp;
  }

  function init3D() {
    try { renderer = new T.WebGLRenderer({ canvas: $('view'), antialias: true, logarithmicDepthBuffer: true }); }
    catch (e) { renderer = null; return false; }
    PR.cur = Math.min(PR.max, 1.5); renderer.setPixelRatio(PR.cur);
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap; renderer.shadowMap.autoUpdate = false;
    scene = new T.Scene();
    camera = new T.PerspectiveCamera(40, 16 / 9, 0.25, 700000);
    land = window.Scenery.build(scene);

    scene.add(new T.HemisphereLight(0xd6e2ea, 0x4a4f36, 0.62));
    sun = new T.DirectionalLight(0xffeccc, 1.05);
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006;
    const sc = sun.shadow.camera; sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 10; sc.far = 900;
    scene.add(sun); scene.add(sun.target);
    for (let i = 0; i < 3; i++) {
      const l = new T.PointLight(0xffc27a, 0, 500, 2); scene.add(l);
      lights.push({ l: l, age: 1, dur: 1, peak: 0 });
    }

    archer = MD.buildArcher(); scene.add(archer.group);
    site = MD.buildSite(); scene.add(site.group);

    puffTex = canvasTex(128, function (g, n) {
      for (let i = 0; i < 9; i++) {
        const x = n / 2 + rnd(-18, 18), y = n / 2 + rnd(-18, 18), rr = rnd(26, 44);
        const gr = g.createRadialGradient(x, y, 0, x, y, rr);
        gr.addColorStop(0, 'rgba(255,255,255,0.42)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.fillRect(0, 0, n, n);
      }
    });
    glowTex = canvasTex(64, function (g, n) {
      const gr = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.75)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, n, n);
    });
    for (let i = 0; i < 1100; i++) puffs.push({ live: false, add: false, r: 1, g: 1, b: 1, rot: 0, sz: 1, a: 0 });
    smokeLayer = particleLayer(1100, false); fireLayer = particleLayer(500, true);
    scene.add(smokeLayer.mesh, fireLayer.mesh);
    // the ground after a burst: a scorched centre, rays of thrown soil and loose clods
    ejectaTex = canvasTex(256, function (g, n) {
      const c = n / 2;
      const gr = g.createRadialGradient(c, c, 0, c, c, c * 0.45);
      gr.addColorStop(0, 'rgba(16,12,9,0.95)'); gr.addColorStop(0.6, 'rgba(28,22,16,0.7)'); gr.addColorStop(1, 'rgba(40,31,21,0)');
      g.fillStyle = gr; g.fillRect(0, 0, n, n);
      for (let i = 0; i < 80; i++) {
        const a = Math.random() * 6.283, L = c * (0.45 + Math.random() * 0.53), w = 2 + Math.random() * 8;
        g.save(); g.translate(c, c); g.rotate(a);
        const lg = g.createLinearGradient(0, 0, L, 0);
        lg.addColorStop(0, 'rgba(42,32,21,0.75)'); lg.addColorStop(1, 'rgba(58,45,30,0)');
        g.fillStyle = lg; g.beginPath(); g.moveTo(c * 0.12, -w / 2); g.lineTo(L, 0); g.lineTo(c * 0.12, w / 2); g.fill(); g.restore();
      }
      for (let i = 0; i < 320; i++) {
        const a = Math.random() * 6.283, d = c * (0.2 + Math.pow(Math.random(), 0.7) * 0.78);
        g.fillStyle = 'rgba(36,27,18,' + (0.4 + Math.random() * 0.5).toFixed(2) + ')';
        g.beginPath(); g.arc(c + Math.cos(a) * d, c + Math.sin(a) * d, 0.6 + Math.random() * 2.4, 0, 6.283); g.fill();
      }
    });
    craterTex = canvasTex(128, function (g, n) {
      const c = n / 2, gr = g.createRadialGradient(c, c, 0, c, c, c);
      gr.addColorStop(0, '#0d0a07'); gr.addColorStop(0.7, '#241b13'); gr.addColorStop(1, '#3a2d1f');
      g.fillStyle = gr; g.fillRect(0, 0, n, n);
      for (let i = 0; i < 500; i++) { g.fillStyle = 'rgba(' + (Math.random() < 0.5 ? '70,55,38' : '12,9,6') + ',0.35)'; g.fillRect(Math.random() * n, Math.random() * n, 2, 2); }
    });
    earthMat = new T.MeshStandardMaterial({ color: 0x4a3a28, roughness: 1, flatShading: true });
    clodGeo = new T.DodecahedronGeometry(1, 0);
    labelGun = label('Archer'); labelTgt = label('Target'); scene.add(labelGun, labelTgt);
    resize3D();
    return true;
  }
  // Resolution follows the frame rate: down a step after a slow second, back up after a few smooth ones.
  const PR = { max: Math.min(window.devicePixelRatio || 1, 2), min: 0.75, cur: 1, slow: 0, fast: 0 };
  function adaptResolution(dt) {
    if (dt >= 0.024) { PR.slow += dt; PR.fast = 0; } else if (dt < 0.0175) { PR.fast += dt; PR.slow = Math.max(0, PR.slow - dt); }
    let next = PR.cur;
    if (PR.slow > 0.9 && PR.cur > PR.min) next = Math.max(PR.min, PR.cur - 0.25);
    else if (PR.fast > 4 && PR.cur < PR.max) next = Math.min(PR.max, PR.cur + 0.25);
    if (next !== PR.cur) { PR.cur = next; PR.slow = 0; PR.fast = 0; renderer.setPixelRatio(next); resize3D(); }
  }
  function resize3D() {
    if (!renderer) return;
    const el = $('viewport'), w = el.clientWidth, h = el.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }

  /* ---------- per-mission objects ---------- */
  function buildChips() {
    const r = S.res, el = $('roundPick');
    if (!r || !r.ok || !renderer) { el.innerHTML = ''; el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = '<span class="lbl">Follow</span>' + r.shells.map(function (s, i) {
      return '<button type="button" data-i="' + i + '" aria-label="Follow round ' + (i + 1) + '"><i style="background:' + COLORS[i % 6] + '"></i>' + (i + 1) + '</button>';
    }).join('');
    S.sel = Math.min(S.sel, r.shells.length - 1); updateHud.sig = '';
  }
  function buildMission() {
    buildChips();
    if (!renderer) return;
    shellObjs.forEach(function (o) {
      scene.remove(o.trail, o.planLine, o.model.group, o.glow);
      o.geo.dispose(); o.planGeo.dispose(); o.trail.material.dispose(); o.planLine.material.dispose(); o.glow.material.dispose();
    });
    shellObjs = [];
    const r = S.res;
    if (!r.ok) return;
    site.group.position.set(r.R, 0, 0); land.setTarget(r.R);
    labelTgt.position.set(r.R, Math.max(60, r.apex * 0.07), 0); labelGun.position.set(0, Math.max(60, r.apex * 0.07), 0);
    r.shells.forEach(function (s, i) {
      const n = s.n, pos = new Float32Array(n * 3), L = MD.BARREL_FWD, ct = Math.cos(s.th);
      const mx = L * ct * Math.cos(s.psi), my = MD.TRUNNION_H + L * Math.sin(s.th), mz = L * ct * Math.sin(s.psi);
      for (let k = 0; k < n; k++) {                 // start the path at the muzzle, blend to the ballistic path
        const tau = k === n - 1 ? s.T : k * B.DT, w = 1 - ease(tau / 3);
        pos[k * 3] = s.pts[k * 4] + mx * w; pos[k * 3 + 1] = s.pts[k * 4 + 1] + my * w; pos[k * 3 + 2] = s.pts[k * 4 + 2] + mz * w;
      }
      s.pos = pos; s.muzzle = [mx, my, mz];
      const col = new T.Color(COLORS[i % 6]), attr = new T.BufferAttribute(pos, 3);
      const geo = new T.BufferGeometry(); geo.setAttribute('position', attr); geo.setDrawRange(0, 0);
      const planGeo = new T.BufferGeometry(); planGeo.setAttribute('position', attr);
      const trail = new T.Line(geo, new T.LineBasicMaterial({ color: col, transparent: true, opacity: 0.95, fog: false }));
      const planLine = new T.Line(planGeo, new T.LineBasicMaterial({ color: col, transparent: true, opacity: 0.2, fog: false }));
      trail.frustumCulled = false; planLine.frustumCulled = false;
      const model = MD.buildShell(); model.group.visible = false;
      const glow = new T.Sprite(new T.SpriteMaterial({ map: glowTex, color: col, transparent: true, depthWrite: false, sizeAttenuation: false, fog: false, blending: T.AdditiveBlending }));
      glow.visible = false;
      scene.add(trail, planLine, model.group, glow);
      shellObjs.push({ trail: trail, planLine: planLine, model: model, glow: glow, geo: geo, planGeo: planGeo });
    });
  }

  // position of a shell `tau` seconds after firing; returns fractional sample index
  function shellAt(s, tau, out) {
    const n = s.n, p = s.pos;
    if (tau >= s.T) { out.set(p[(n - 1) * 3], p[(n - 1) * 3 + 1], p[(n - 1) * 3 + 2]); return n - 1; }
    const k = Math.min(Math.floor(tau / B.DT), n - 2);
    const t0 = k * B.DT, t1 = k === n - 2 ? s.T : (k + 1) * B.DT, f = clamp((tau - t0) / (t1 - t0), 0, 1), a = k * 3;
    out.set(p[a] + f * (p[a + 3] - p[a]), p[a + 1] + f * (p[a + 4] - p[a + 1]), p[a + 2] + f * (p[a + 5] - p[a + 2]));
    return k + f;
  }
  function speedAt(s, kf) {
    const k = Math.min(Math.floor(kf), s.n - 2), f = kf - k;
    return s.pts[k * 4 + 3] + f * (s.pts[k * 4 + 7] - s.pts[k * 4 + 3]);
  }

  /* ---------- gun motion ---------- */
  function gunPose(t) {
    const sh = S.res.shells;
    let prevT = TSTART, prevE = B.rad(10), prevA = 0;
    for (let i = 0; i < sh.length; i++) {
      const s = sh[i];
      if (t < s.fireAt) {
        const start = prevT + (i ? 0.9 : 0.5);
        const dur = Math.max(0.8, Math.min(Math.abs(s.th - prevE) / B.rad(8), s.fireAt - start - 0.6));
        const u = (t - start) / dur, e = ease(u);
        return { elev: prevE + (s.th - prevE) * e, az: prevA + (s.psi - prevA) * e, slew: u > 0 && u < 1 && Math.abs(s.th - prevE) > 0.002 };
      }
      prevT = s.fireAt; prevE = s.th; prevA = s.psi;
    }
    return { elev: prevE, az: prevA, slew: false };
  }
  function sinceShot(t) {
    let d = Infinity;
    S.res.shells.forEach(function (s) { if (t >= s.fireAt) d = Math.min(d, t - s.fireAt); });
    return d;
  }

  /* ---------- particles and effects ---------- */
  function puff(o) {
    if (!renderer) return;
    const p = puffs[puffNext]; puffNext = (puffNext + 1) % puffs.length;
    p.live = true; p.age = 0; p.x = o.x; p.y = o.y; p.z = o.z; p.vx = o.vx || 0; p.vy = o.vy || 0; p.vz = o.vz || 0;
    p.drag = o.drag || 1; p.rise = o.rise || 0; p.life = o.life; p.s0 = o.s0; p.s1 = o.s1; p.op = o.op; p.wind = o.add ? 0 : 1;
    tmpCol.set(o.color); p.r = tmpCol.r; p.g = tmpCol.g; p.b = tmpCol.b; p.add = !!o.add;
    p.rot = Math.random() * 6.28; p.a = 0; p.sz = o.s0;
  }
  function pulse(x, y, z, peak, dur, reach) {
    const L = lights[lightNext]; lightNext = (lightNext + 1) % lights.length;
    L.l.position.set(x, y, z); L.l.distance = reach; L.peak = peak; L.dur = dur; L.age = 0;
  }
  function flash(x, y, z, radius, dur) {
    const mk = function () {
      const sp = new T.Sprite(new T.SpriteMaterial({ map: glowTex, color: 0xfff4cf, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false, fog: false }));
      sp.position.set(x, y, z); scene.add(sp); return sp;
    };
    flashes.push({ core: mk(), halo: mk(), age: 0, dur: dur, radius: radius });
  }
  function decal(x, z, radius, color, opacity) {
    const m = new T.Mesh(new T.CircleGeometry(1, 28), new T.MeshBasicMaterial({ color: color, transparent: true, opacity: opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -20 }));
    m.rotation.x = -Math.PI / 2; m.rotation.z = Math.random() * 6; m.position.set(x, 0.14 + decals.length * 0.004, z); m.scale.set(radius, radius * rnd(0.8, 1), 1);
    scene.add(m); decals.push(m);
  }
  function spawnDebris(x, z, n, speed, o) {
    o = o || {};
    const pos = new Float32Array(n * 3), vel = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const phi = Math.random() * Math.PI * 2, ct = (o.flat ? 0.1 : 0.3) + 0.7 * Math.random(), st = Math.sqrt(1 - ct * ct), v = speed * (0.2 + 0.8 * Math.pow(Math.random(), 1.6));
      pos[i * 3] = x + rnd(-1, 1); pos[i * 3 + 1] = o.y0 || 0.3; pos[i * 3 + 2] = z + rnd(-1, 1);
      vel[i * 3] = Math.cos(phi) * st * v; vel[i * 3 + 1] = ct * v; vel[i * 3 + 2] = Math.sin(phi) * st * v;
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3));
    const pts = new T.Points(g, new T.PointsMaterial({ color: o.color || 0x2b2219, size: o.size || 0.55, sizeAttenuation: true, transparent: true, depthWrite: false, map: glowTex,
      alphaTest: o.add ? 0 : 0.25, blending: o.add ? T.AdditiveBlending : T.NormalBlending, fog: !o.add }));
    pts.frustumCulled = false; scene.add(pts);
    debris.push({ pts: pts, pos: pos, vel: vel, n: n, age: 0, life: o.life || 8 });
  }

  // One hidden frame with one of everything a shot or a burst creates, so no shader compiles mid-mission.
  let warmed = false;
  function warmUp() {
    if (warmed || !renderer || !S.res || !S.res.ok) return;
    warmed = true;
    const keep = decals.length, f = archer.group.position;
    crater(f.x + 30, f.z + 30); throwClods(f.x + 30, f.z + 30, 2);
    spawnDebris(f.x + 30, f.z + 30, 4, 1); spawnDebris(f.x + 30, f.z + 30, 4, 1, { add: true, color: 0xffc070 });
    flash(f.x + 30, 2, f.z + 30, 1, 0.1);
    const rg = new T.Mesh(new T.RingGeometry(0.93, 1, 8), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, side: T.DoubleSide, depthWrite: false }));
    rg.rotation.x = -Math.PI / 2; rg.position.set(f.x + 30, 0.3, f.z + 30); scene.add(rg);
    puff({ x: 30, y: 2, z: 30, life: 0.1, s0: 1, s1: 1, op: 0.5, color: 0xffffff }); puff({ x: 30, y: 2, z: 30, life: 0.1, s0: 1, s1: 1, op: 0.5, color: 0xffffff, add: true });
    writeLayers();
    const sv = shellObjs.map(function (o) { return o.model.group.visible; });
    shellObjs.forEach(function (o) { o.model.group.visible = true; o.glow.visible = true; });
    camera.position.set(60, 25, 60); camera.lookAt(30, 0, 30);
    renderer.shadowMap.needsUpdate = true; renderer.render(scene, camera);
    shellObjs.forEach(function (o, i) { o.model.group.visible = sv[i]; o.glow.visible = false; });
    scene.remove(rg); rg.geometry.dispose(); rg.material.dispose();
    decals.splice(keep).forEach(function (m) { scene.remove(m); });
    clods = []; debris.forEach(function (d) { scene.remove(d.pts); }); debris = [];
    flashes.forEach(function (fl) { scene.remove(fl.core, fl.halo); }); flashes = [];
    puffs.forEach(function (p) { p.live = false; }); smokeLayer.geo.instanceCount = 0; fireLayer.geo.instanceCount = 0;
    CAM.key = '';
  }
  function crater(x, z) {
    const fx = S.fx, c = Math.max(1.1, fx.craterDiameter / 2 * 1.15), spin = Math.random() * 6.283;
    const ej = new T.Mesh(new T.CircleGeometry(Math.max(6, fx.fireballRadius * 2.4), 40),
      new T.MeshLambertMaterial({ map: ejectaTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 }));
    ej.rotation.x = -Math.PI / 2; ej.rotation.z = spin; ej.position.set(x, 0.06 + decals.length * 0.002, z); ej.receiveShadow = true;
    const prof = [[0.5, 0.03], [0.72, 0.18], [0.92, 0.34], [1.08, 0.3], [1.3, 0.16], [1.75, 0.02]].map(function (p) { return new T.Vector2(p[0] * c, p[1] * c * 0.9); });
    const rimG = new T.LatheGeometry(prof, 22), rp = rimG.attributes.position;
    for (let i = 0; i < rp.count; i++) if (rp.getY(i) > 0.05) rp.setY(i, rp.getY(i) * (0.75 + Math.random() * 0.5));   // a ragged lip
    rimG.computeVertexNormals();
    const rim = new T.Mesh(rimG, earthMat); rim.position.set(x, 0, z); rim.rotation.y = spin; rim.castShadow = true; rim.receiveShadow = true;
    const pit = new T.Mesh(new T.CircleGeometry(0.62 * c, 20), new T.MeshLambertMaterial({ map: craterTex, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -24 }));
    pit.rotation.x = -Math.PI / 2; pit.position.set(x, 0.07, z);
    scene.add(ej, rim, pit); decals.push(ej, rim, pit);
  }
  function throwClods(x, z, n) {
    const m = new T.InstancedMesh(clodGeo, earthMat, n), list = [];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, up = rnd(0.5, 1.35), sp = rnd(7, 24);
      list.push({ p: [x + rnd(-1, 1), 0.5, z + rnd(-1, 1)], v: [Math.cos(a) * Math.cos(up) * sp, Math.sin(up) * sp, Math.sin(a) * Math.cos(up) * sp],
        r: [rnd(0, 6), rnd(0, 6), rnd(0, 6)], w: [rnd(-9, 9), rnd(-9, 9), rnd(-9, 9)], s: rnd(0.12, 0.42), rest: false });
    }
    m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; scene.add(m);
    clods.push({ m: m, list: list, settled: false }); decals.push(m);
  }
  function updateClods(dt) {
    const d = tmpObj;
    clods.forEach(function (c) {
      if (c.settled) return;
      let moving = 0;
      c.list.forEach(function (k, i) {
        if (!k.rest) {
          moving++;
          k.v[1] -= 9.81 * dt; k.p[0] += k.v[0] * dt; k.p[1] += k.v[1] * dt; k.p[2] += k.v[2] * dt;
          k.r[0] += k.w[0] * dt; k.r[1] += k.w[1] * dt; k.r[2] += k.w[2] * dt;
          if (k.p[1] <= k.s * 0.4) {                  // lands, bounces once if it is going fast, then stays
            k.p[1] = k.s * 0.4;
            if (Math.abs(k.v[1]) > 6) { k.v[1] *= -0.25; k.v[0] *= 0.4; k.v[2] *= 0.4; } else k.rest = true;
          }
        }
        d.position.set(k.p[0], k.p[1], k.p[2]); d.rotation.set(k.r[0], k.r[1], k.r[2]); d.scale.set(k.s, k.s * 0.7, k.s * 0.85);
        d.updateMatrix(); c.m.setMatrixAt(i, d.matrix);
      });
      c.m.instanceMatrix.needsUpdate = true;
      if (!moving) c.settled = true;
    });
  }

  function fireFx(s, i) {
    const ct = Math.cos(s.th), dx = ct * Math.cos(s.psi), dy = Math.sin(s.th), dz = ct * Math.sin(s.psi);
    const mx = s.muzzle[0], my = s.muzzle[1], mz = s.muzzle[2];
    S.sounds.push({ type: 'gun', x: mx, y: my, z: mz, t0: s.fireAt });
    if (!renderer) return;
    flash(mx + dx * 1.2, my + dy * 1.2, mz + dz * 1.2, 1.5, 0.11);
    pulse(mx + dx * 2, my + dy * 2, mz, 1.5, 0.16, 90);
    for (let k = 0; k < 4; k++) puff({ x: mx + dx * k, y: my + dy * k, z: mz + dz * k, vx: dx * 30, vy: dy * 30, vz: dz * 30, drag: 6, life: 0.16, s0: 1.6, s1: 5, op: 0.9, color: 0xffc66e, add: true });
    for (let k = 0; k < 7; k++) {                    // forward blast
      const v = rnd(25, 85);
      puff({ x: mx, y: my, z: mz, vx: dx * v + rnd(-4, 4), vy: dy * v + rnd(-4, 4), vz: dz * v + rnd(-4, 4), drag: 3.2, rise: 0.4, life: rnd(4, 7.5), s0: 1.3, s1: rnd(6, 10), op: 0.5, color: 0xcfc9bd });
    }
    for (let k = 0; k < 5; k++) {                    // cloud that hangs around the muzzle
      puff({ x: mx + rnd(-1, 1), y: my + rnd(-1, 1), z: mz + rnd(-1, 1), vx: dx * rnd(3, 12) + rnd(-3, 3), vy: dy * rnd(3, 12) + rnd(-2, 2), vz: rnd(-4, 4), drag: 1.8, rise: 0.5, life: rnd(5, 8), s0: 1.5, s1: rnd(6, 9), op: 0.55, color: 0xd6d0c4 });
    }
    [1, -1].forEach(function (sd) {                  // muzzle brake vents sideways
      puff({ x: mx, y: my, z: mz + sd, vx: 0, vy: 0, vz: sd * 30, drag: 7, life: 0.14, s0: 1.2, s1: 3.6, op: 0.85, color: 0xffb85c, add: true });
      for (let k = 0; k < 4; k++) puff({ x: mx, y: my, z: mz, vx: dx * 8 - dx * rnd(0, 14), vy: dy * 6 + rnd(-3, 3), vz: sd * rnd(16, 40), drag: 3.4, rise: 0.4, life: rnd(3.5, 6.5), s0: 1.1, s1: rnd(5, 8), op: 0.45, color: 0xcfc9bd });
    });
    for (let k = 0; k < 12; k++) {                   // dust kicked up around the vehicle
      const a = k / 12 * Math.PI * 2, rr = rnd(3.5, 7);
      puff({ x: 2 + Math.cos(a) * rr * 1.6, y: 0.5, z: Math.sin(a) * rr, vx: Math.cos(a) * rnd(3, 7), vy: rnd(0.5, 1.6), vz: Math.sin(a) * rnd(3, 7), drag: 1.6, rise: 0.15, life: rnd(4, 8), s0: 2, s1: rnd(6, 9), op: 0.34, color: 0x9a8c70 });
    }
  }

  function impact(s, i, live) {
    const x = s.impactX, z = s.impactZ, fx = S.fx, r = S.res;
    const crowd = r.shells.filter(function (q) { return Math.abs(q.impactAt - s.impactAt) < 0.6; }).length, q = crowd > 3 ? 0.65 : 1;
    const N = function (n) { return Math.max(1, Math.round(n * q)); };
    if (renderer) crater(x, z);
    if (live) {
      S.sounds.push({ type: 'explosion', x: x, y: 1, z: z, t0: s.impactAt });
      if (renderer) {
        const R0 = fx.fireballRadius;
        flash(x, R0 * 0.55, z, R0, 0.45);
        pulse(x, 5, z, 2.8, 0.4, 240);
        const rg = new T.Mesh(new T.RingGeometry(0.93, 1, 72), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, side: T.DoubleSide, depthWrite: false }));
        rg.rotation.x = -Math.PI / 2; rg.position.set(x, 0.25, z); scene.add(rg);
        rings.push({ m: rg, r: R0 });
        spawnDebris(x, z, N(220), 52);                                                   // soil and stones
        spawnDebris(x, z, N(80), 85, { color: 0xffc070, size: 0.32, add: true, life: 0.9, y0: 1, flat: true });   // sparks
        throwClods(x, z, N(28));
        puff({ x: x, y: 2, z: z, life: 0.18, s0: 4, s1: 10, op: 1, color: 0xfff1cc, add: true });                  // white-hot core
        for (let k = 0; k < N(9); k++) puff({ x: x + rnd(-1.5, 1.5), y: rnd(1, 3.5), z: z + rnd(-1.5, 1.5), vx: rnd(-7, 7), vy: rnd(3, 11), vz: rnd(-7, 7), drag: 2.4, life: rnd(0.35, 0.8), s0: 3, s1: rnd(7, 12), op: 0.95, color: k % 3 ? 0xff9a3c : 0xffc46b, add: true });
        for (let k = 0; k < N(16); k++) {                                                // earth thrown up in columns that fall back
          const a = rnd(0, 6.283), sp = rnd(0, 9);
          puff({ x: x + Math.cos(a), y: 1.5, z: z + Math.sin(a), vx: Math.cos(a) * sp, vy: rnd(16, 36), vz: Math.sin(a) * sp, drag: 0.55, rise: -8, life: rnd(2.6, 4.2), s0: 1.8, s1: rnd(5, 8), op: 0.9, color: k % 2 ? 0x3a2e22 : 0x2c241b });
        }
        for (let k = 0; k < N(12); k++) puff({ x: x + rnd(-1.5, 1.5), y: rnd(1, 3), z: z + rnd(-1.5, 1.5), vx: rnd(-3, 3), vy: rnd(9, 24), vz: rnd(-3, 3), drag: 0.95, rise: 1.3, life: rnd(11, 18), s0: 3.5, s1: rnd(13, 20), op: 0.75, color: 0x3a342c });
        for (let k = 0; k < N(18); k++) {                                                // dust skirt along the ground
          const a = k / 18 * Math.PI * 2 + rnd(-0.2, 0.2), v = rnd(10, 19);
          puff({ x: x + Math.cos(a) * 2, y: 0.9, z: z + Math.sin(a) * 2, vx: Math.cos(a) * v, vy: rnd(1, 3), vz: Math.sin(a) * v, drag: 1.3, rise: 0.3, life: rnd(6, 11), s0: 3, s1: rnd(9, 15), op: 0.42, color: 0x8b7b62 });
        }
      }
    }
    S.targets.forEach(function (tg) {
      const d = Math.hypot(x - (r.R + tg.o.x), z - tg.o.z), dm = B.damageAt(d, tg.o.area);
      tg.hits += dm.hits; tg.dp = Math.max(tg.dp, dm.dp); tg.near = Math.min(tg.near, d);
      const st = (tg.dp >= tg.o.hard * 1000 || tg.hits >= tg.o.fragKill) ? 'destroyed' : (tg.hits >= 1 || tg.dp >= 20e3) ? 'damaged' : 'intact';
      if (st === 'destroyed' && tg.state !== 'destroyed' && renderer) {
        MD.wreck(tg.o); S.siteDirty = true;
        if (tg.o.kind !== 'gun') fires.push({ x: r.R + tg.o.x, z: tg.o.z, acc: 0, big: tg.o.kind === 'fuel' || tg.o.kind === 'crates' });
      } else if (st === 'damaged' && tg.state === 'intact' && renderer) {
        MD.damage(tg.o); S.siteDirty = true;
      }
      tg.state = st;
    });
    fillBda();
  }

  function updateEffects(dt) {
    if (!renderer || dt <= 0) return;
    for (let i = 0; i < puffs.length; i++) {
      const p = puffs[i];
      if (!p.live) continue;
      p.age += dt;
      if (p.age >= p.life) { p.live = false; continue; }
      const k = Math.exp(-p.drag * dt), u = p.age / p.life;
      p.vx *= k; p.vz *= k; p.vy = p.vy * k + p.rise * dt;
      p.x += (p.vx + S.wx * p.wind) * dt; p.y += p.vy * dt; p.z += (p.vz + S.wz * p.wind) * dt;
      const sz = p.s0 + (p.s1 - p.s0) * (1 - Math.pow(1 - u, 2.4));
      if (p.y < sz * 0.22) p.y = sz * 0.22;
      p.sz = sz; p.a = p.op * Math.min(1, p.age / 0.06) * Math.pow(1 - u, 1.4);
    }
    writeLayers();
    for (let i = debris.length - 1; i >= 0; i--) {
      const d = debris[i], pos = d.pos, vel = d.vel, dr = 1 - 0.3 * dt;
      d.age += dt;
      for (let j = 0; j < d.n; j++) {
        const a = j * 3;
        if (pos[a + 1] <= 0 && vel[a + 1] <= 0) continue;
        vel[a] *= dr; vel[a + 2] *= dr; vel[a + 1] = vel[a + 1] * dr - 9.81 * dt;
        pos[a] += vel[a] * dt; pos[a + 1] += vel[a + 1] * dt; pos[a + 2] += vel[a + 2] * dt;
        if (pos[a + 1] < 0) { pos[a + 1] = 0; vel[a + 1] = 0; }
      }
      d.pts.geometry.attributes.position.needsUpdate = true;
      d.pts.material.opacity = clamp((d.life - d.age) / 2, 0, 1);
      if (d.age >= d.life) { scene.remove(d.pts); d.pts.geometry.dispose(); d.pts.material.dispose(); debris.splice(i, 1); }
    }
    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i]; f.age += dt;
      const u = f.age / f.dur, grow = 0.35 + 0.65 * Math.min(1, f.age / 0.035), fade = Math.pow(Math.max(0, 1 - u), 1.5);
      const a = f.radius * 2.2 * grow, b = f.radius * 4.6 * grow;      // bright core about the fireball size, plus a soft halo
      f.core.scale.set(a, a, 1); f.core.material.opacity = fade; f.core.material.color.setRGB(1, 0.97 - 0.3 * u, 0.85 - 0.55 * u);
      f.halo.scale.set(b, b, 1); f.halo.material.opacity = 0.55 * fade; f.halo.material.color.setRGB(1, 0.72 - 0.3 * u, 0.36 - 0.2 * u);
      if (u >= 1) { scene.remove(f.core, f.halo); f.core.material.dispose(); f.halo.material.dispose(); flashes.splice(i, 1); }
    }
    for (let i = rings.length - 1; i >= 0; i--) {    // blast wave: front speed from the local overpressure
      const g = rings[i], dp = B.overpressure(g.r, S.fx.tntSurface);
      g.r += B.shockSpeed(dp) * dt;
      g.m.scale.set(g.r, g.r, 1); g.m.material.opacity = clamp(dp / 70e3, 0, 0.55);
      if (dp < 2500) { scene.remove(g.m); g.m.geometry.dispose(); g.m.material.dispose(); rings.splice(i, 1); }
    }
    lights.forEach(function (L) {
      if (L.age >= L.dur) { L.l.intensity = 0; return; }
      L.age += dt; L.l.intensity = L.peak * Math.pow(Math.max(0, 1 - L.age / L.dur), 2);
    });
    updateClods(dt);
    fires.forEach(function (f) {
      f.acc += dt;
      const every = f.big ? 0.1 : 0.2;
      while (f.acc > every) {
        f.acc -= every;
        puff({ x: f.x + rnd(-1.5, 1.5), y: 1.5, z: f.z + rnd(-1, 1), vy: rnd(2, 4), drag: 0.4, rise: 1.2, life: rnd(6, 10), s0: 2, s1: rnd(7, 11), op: 0.55, color: 0x1c1a18 });
        puff({ x: f.x + rnd(-1.2, 1.2), y: 1.6, z: f.z + rnd(-0.8, 0.8), vy: rnd(2, 5), drag: 1, life: rnd(0.4, 0.8), s0: 1.6, s1: 3.2, op: 0.8, color: 0xff8a2a, add: true });
      }
    });
  }
  function clearEffects() {
    if (!renderer) return;
    puffs.forEach(function (p) { p.live = false; });
    if (smokeLayer) { smokeLayer.geo.instanceCount = 0; fireLayer.geo.instanceCount = 0; }
    clods = [];
    debris.forEach(function (d) { scene.remove(d.pts); d.pts.geometry.dispose(); d.pts.material.dispose(); });
    flashes.forEach(function (f) { scene.remove(f.core, f.halo); f.core.material.dispose(); f.halo.material.dispose(); });
    rings.forEach(function (f) { scene.remove(f.m); f.m.geometry.dispose(); f.m.material.dispose(); });
    decals.forEach(function (m) { scene.remove(m); m.geometry.dispose(); m.material.dispose(); });
    debris = []; flashes = []; rings = []; decals = []; fires = [];
    lights.forEach(function (L) { L.age = L.dur; L.l.intensity = 0; });
  }

  /* ================= mission clock and events ================= */
  function resetMission(play) {
    S.t = TSTART; S.playing = !!play && !!(S.res && S.res.ok); S.banner = false; S.sounds = []; S.shake = 0;
    $('banner').hidden = true; $('play').textContent = S.playing ? 'Pause' : 'Play';
    S.ev = S.res && S.res.ok ? S.res.shells.map(function () { return { fired: false, hit: false, load: false }; }) : [];
    clearEffects();
    if (renderer && S.siteDirty) { site = MD.restore(site); S.siteDirty = false; }
    S.targets = (renderer ? site.objects : []).map(function (o) { return { o: o, hits: 0, dp: 0, near: Infinity, state: 'intact' }; });
    fillBda();
  }
  function processEvents(t) {
    const r = S.res;
    r.shells.forEach(function (s, i) {
      const e = S.ev[i], loadAt = i ? r.shells[i - 1].fireAt + 1 : TSTART + 1.5;
      if (!e.load && t >= loadAt) { e.load = true; if (t - loadAt < 1) S.sounds.push({ type: 'loader', x: -1, y: 2.5, z: 0, t0: loadAt }); }
      if (!e.fired && t >= s.fireAt) { e.fired = true; if (t - s.fireAt < 1.2) fireFx(s, i); }
      if (!e.hit && t >= s.impactAt) { e.hit = true; impact(s, i, t - s.impactAt < 4); }
    });
    if (!S.banner && t >= r.lastImpact) {
      S.banner = true;
      const n = r.shells.length;
      $('bannerTitle').textContent = S.opt.mode === 'mrsi' ? 'Time on target' : 'Staggered impacts';
      $('bannerSub').textContent = n + (n === 1 ? ' shell landed' : ' shells landed within ' + r.spreadT.toFixed(2) + ' s') +
        (S.opt.scatter ? ', widest miss ' + r.maxMiss.toFixed(0) + ' m' : '');
      $('banner').hidden = false;
    }
  }
  function processSounds() {
    const due = S.sounds.filter(function (e) {
      const d = renderer ? camera.position.distanceTo(v1.set(e.x, e.y, e.z)) : 60;
      return e.type === 'explosion' && S.t - e.t0 - d / SOUND_C >= 0;
    }).length;
    for (let i = S.sounds.length - 1; i >= 0; i--) {
      const e = S.sounds[i], d = renderer ? camera.position.distanceTo(v1.set(e.x, e.y, e.z)) : 60, late = S.t - e.t0 - d / SOUND_C;
      if (late < 0) continue;                        // the sound has not reached the camera yet
      S.sounds.splice(i, 1);
      if (late > 3) continue;
      if (e.type === 'gun') { SND.gun(d); S.shake = Math.max(S.shake, clamp(5 / d, 0, 0.22)); }
      else if (e.type === 'explosion') { SND.explosion(d, due); S.shake = Math.max(S.shake, clamp(26 / d, 0, 0.5)); }
      else SND.loader(d);
    }
  }
  function distTo(t, a, b) { return t < a ? a - t : t > b ? t - b : 0; }
  function speedFactor(t) {
    if (S.speed !== 'smart') return +S.speed;
    const r = S.res;
    let d = distTo(t, r.firstImpact - 5, r.lastImpact + 9);
    r.shells.forEach(function (s) { d = Math.min(d, distTo(t, s.fireAt - 1.3, s.fireAt + 2.2)); });
    const f = 1 + 7 * ease(d / 2.5);
    if (S.viewMode === 'auto' && guidedView() === 'arc') return Math.min(f, 2.2);
    return f;
  }

  /* ================= per-frame 3-D update ================= */
  // Guided: for a first viewing. The gun while it fires, then the arcs from the side, then a ride on
  // round 1, then the target before the impacts. Normal fire cuts to the target as soon as rounds land.
  function guidedView() {
    const r = S.res, t = S.t, a = r.lastFire + 2.5, tgt = r.firstImpact - 7;
    if (t >= tgt) return 'target';
    if (t < a) return 'gun';
    if (t < a + 9) return 'arc';
    return 'shell';
  }
  function pickView() { return S.viewMode === 'auto' ? guidedView() : S.viewMode; }
  function guidedCaption(view) {
    const r = S.res, t = S.t, sh = r.shells, n = sh.length, mrsi = S.opt.mode === 'mrsi', OF = B.OFFICIAL;
    if (t < 0) return mrsi && n > 1 ? 'The fire-control computer has found ' + n + ' firing solutions. Round 1 goes up steepest and flies longest' : 'Normal fire: every round leaves with the same charge at the same angle';
    if (view === 'gun') {
      let k = 0;
      sh.forEach(function (s, i) { if (t >= s.fireAt) k = i; });
      if (k === 0 && n > 1 && t < sh[1].fireAt - 1.5) return 'Round 1 is away with ' + sh[0].T.toFixed(0) + ' s to fly, and the loader is already ramming round 2';
      if (!mrsi) return 'Same arc every time, so each round lands ' + S.opt.cycle.toFixed(1) + ' s after the one before';
      if (k < n - 1) return 'Each later round flies a lower arc with a shorter flight time, so it can leave later and still arrive with the others';
      return 'All ' + n + ' rounds are in the air' + (r.firstImpact - r.lastFire >= OF.outOfAction ? ', and the Archer can drive off before the first one lands' : '');
    }
    if (view === 'arc') return 'From the side: ' + n + ' arcs of different heights, all ending on the battery';
    if (view === 'shell') return 'Riding with round 1, the first fired and the highest, ' + num(sh[0].cur ? sh[0].cur.y : 0) + ' m up';
    if (t < r.firstImpact) return mrsi && n > 1 ? 'No warning for the battery: all ' + n + ' rounds arrive within ' + r.spreadT.toFixed(2) + ' s' : 'Watch the target: the first round is about to land';
    return '';
  }
  function setCaption(txt) {
    if (txt === S.caption) return;
    S.caption = txt;
    const c = $('caption');
    c.classList.remove('on');
    clearTimeout(setCaption.t);
    setCaption.t = setTimeout(function () { c.textContent = txt; c.classList.toggle('on', !!txt); }, txt && c.textContent ? 180 : 0);
  }
  function setViewMode(m) {
    S.viewMode = m;
    document.querySelectorAll('.views button').forEach(function (q) { q.classList.toggle('on', q.dataset.view === m); });
    if (m !== 'auto') setCaption('');
  }
  function follow(i) {
    if (!S.res || !S.res.ok || i < 0 || i >= S.res.shells.length) return;
    S.sel = i; setViewMode('shell');
  }
  function update3D(dtSim, dtReal) {
    const r = S.res, t = S.t;
    if (!renderer) return;
    if (!r || !r.ok) { if (S.vpVisible) { renderer.shadowMap.needsUpdate = true; renderer.render(scene, camera); } return; }

    // gun
    const pose = gunPose(t), since = sinceShot(t);
    archer.turret.rotation.y = -pose.az;
    archer.cradle.rotation.z = pose.elev;
    archer.recoil.position.x = since < 0.06 ? -0.95 * since / 0.06 : -0.95 * Math.pow(Math.max(0, 1 - (since - 0.06) / 1.3), 2);
    const rock = since < 3 ? Math.exp(-2.6 * since) * Math.sin(10 * since) : 0;
    archer.body.rotation.z = -0.011 * rock; archer.body.position.y = -0.03 * Math.abs(rock);

    // shells
    let nAir = 0;
    r.shells.forEach(function (s, i) {
      const o = shellObjs[i], tau = t - s.fireAt, air = tau >= 0 && t < s.impactAt;
      o.planLine.visible = $('paths').checked;
      o.model.group.visible = air; o.glow.visible = air;
      if (tau < 0) { o.geo.setDrawRange(0, 0); return; }
      const kf = shellAt(s, tau, v1);
      o.geo.setDrawRange(0, Math.min(s.n, Math.floor(kf) + 1 + (air ? 0 : 1)));
      if (!air) return;
      nAir++;
      s.cur = { x: v1.x, y: v1.y, z: v1.z, kf: kf };
      const k = Math.min(Math.floor(kf), s.n - 2), a = k * 3;
      v2.set(s.pos[a + 3] - s.pos[a], s.pos[a + 4] - s.pos[a + 1], s.pos[a + 5] - s.pos[a + 2]).normalize();
      o.model.group.position.copy(v1);
      o.model.group.quaternion.setFromUnitVectors(XAXIS, v2);
      o.model.spin.rotation.x += s.v0 / (B.GUN.twistCalibres * B.GUN.calibre) * 6.2832 * dtSim;   // true spin rate
      o.glow.position.copy(v1);
    });
    S.nAir = nAir;

    updateEffects(dtSim || (t >= r.tEnd ? dtReal : 0));

    // camera
    const view = pickView(), sel = S.viewMode === 'auto' ? 0 : Math.min(S.sel, r.shells.length - 1);
    if (view !== S.view) {
      S.view = view;
      document.querySelectorAll('.views button').forEach(function (b) { b.classList.toggle('live', b.dataset.view === view); });
    }
    const v = V[view];
    let dist = v.dist, el = v.el, az = v.az, mode = '';
    if (view === 'gun') { focus.set(2.2, 4.6, 0); if (S.viewMode === 'auto') az += 10 * Math.sin((t - TSTART) / 14); }
    else if (view === 'target') focus.set(r.R + 6, 5, 2);
    else if (view === 'arc') {
      focus.set(r.R / 2, r.apex * 0.42, 0);
      dist = v.dist * 1.06 * Math.max(0.6 * r.R / Math.tan(B.rad(v.fov) / 2 * camera.aspect), 0.66 * r.apex / Math.tan(B.rad(v.fov) / 2));
    } else {                                         // shell: waiting at the muzzle, in flight, or where it landed
      const s = r.shells[sel];
      if (t < s.fireAt) { mode = 'wait'; focus.set(s.muzzle[0], s.muzzle[1], s.muzzle[2]); dist = Math.max(dist, 9); }
      else if (t < s.impactAt) { mode = 'air'; focus.set(s.cur.x, s.cur.y, s.cur.z); }
      else { mode = 'down'; focus.set(s.impactX, 2, s.impactZ); dist = Math.max(dist * 8, 45); el = Math.max(el, 12); }
    }
    S.followIdx = view === 'shell' ? sel : -1; S.followMode = mode;
    const key = view + ':' + (view === 'shell' ? sel : '');
    const k = 1 - Math.exp(-12 * dtReal), kd = 1 - Math.exp(-(CAM.key === key ? 3 : 12) * dtReal);
    if (CAM.key !== key) { CAM.key = key; CAM.az = az; CAM.el = el; CAM.dist = dist; CAM.cut = true; }   // a cut, not a sweep across kilometres
    CAM.az += (az - CAM.az) * k; CAM.el += (el - CAM.el) * k; CAM.dist += (dist - CAM.dist) * kd;
    const ra = B.rad(CAM.az), re = B.rad(CAM.el);
    camera.position.set(focus.x + CAM.dist * Math.cos(re) * Math.cos(ra), Math.max(0.6, focus.y + CAM.dist * Math.sin(re)), focus.z + CAM.dist * Math.cos(re) * Math.sin(ra));
    if (camera.fov !== v.fov) { camera.fov = v.fov; camera.updateProjectionMatrix(); }
    camera.lookAt(focus);
    if (S.shake > 0.002) {
      camera.position.x += rnd(-1, 1) * S.shake; camera.position.y += rnd(-1, 1) * S.shake; camera.position.z += rnd(-1, 1) * S.shake;
      S.shake *= Math.exp(-5 * dtReal);
    }
    setCaption(S.viewMode === 'auto' && S.started ? guidedCaption(view) : '');
    land.update(camera);
    const sf = view === 'target' ? r.R + 8 : 0;
    sun.target.position.set(sf, 0, view === 'target' ? 2 : 0); sun.position.copy(sun.target.position).addScaledVector(window.Scenery.SUN, 400); sun.target.updateMatrixWorld();

    // markers that only make sense from far away
    const far = view === 'arc';
    labelGun.visible = far; labelTgt.visible = far;
    r.shells.forEach(function (s, i) {
      const o = shellObjs[i];
      if (!o.glow.visible) return;
      const d = camera.position.distanceTo(o.glow.position), sz = far ? 0.02 : 0.011;
      o.glow.visible = d > 60; o.glow.scale.set(sz, sz, 1);
    });

    // the rush of shells coming down, when the camera is near the target
    if (S.playing) {
      let lastInc = -9;
      r.shells.forEach(function (s, i) {
        const e = S.ev[i], left = s.impactAt - t;
        if (e.inc || left <= 0 || left > 2.4) return;
        e.inc = true;
        if (s.impactAt - lastInc < 0.4) return;
        lastInc = s.impactAt;
        SND.incoming(camera.position.distanceTo(v1.set(s.impactX, 0, s.impactZ)), left / Math.max(1, S.factor));
      });
    }

    // continuous sounds
    const dGun = camera.position.length();
    SND.setServo(pose.slew && S.playing && dGun < 200 ? 0.05 * Math.pow(12 / Math.max(dGun, 12), 0.75) : 0);
    if (view === 'shell' && mode === 'air' && S.playing) { const sp = speedAt(r.shells[sel], r.shells[sel].cur.kf); SND.setWind(0.05 + 0.3 * clamp(sp / 900, 0, 1), 250 + sp * 1.4); }
    else SND.setWind(S.started ? 0.018 : 0, 320);

    S.frameNo = (S.frameNo || 0) + 1;
    if (!S.vpVisible) return;
    if (S.frameNo % 2 === 0 || CAM.cut) { renderer.shadowMap.needsUpdate = true; CAM.cut = false; }
    adaptResolution(dtReal);
    renderer.render(scene, camera);
  }

  /* ================= HUD ================= */
  let hudHtml = '';
  function setText(id, txt) { const el = $(id); if (el._t !== txt) { el._t = txt; el.textContent = txt; } }
  function setHudLine(h) { if (h !== hudHtml) { hudHtml = h; $('hudLine').innerHTML = h; } }
  function updateHud() {
    const r = S.res, t = S.t;
    const done = !!(r && r.ok && t >= r.lastImpact), tc = done ? r.lastImpact : t;
    setText('hudClock', (tc < 0 ? 'T− ' : 'T+ ') + Math.abs(tc).toFixed(1) + ' s');
    if (updateHud.done !== done) { updateHud.done = done; $('hudClock').classList.toggle('final', done); }
    if (!r || !r.ok) { setHudLine(r ? r.reason : ''); setText('hudSub', ''); $('loadbar').style.visibility = 'hidden'; setText('telemetry', ''); return; }
    const sh = r.shells, n = sh.length;
    let j = -1;
    for (let i = 0; i < n; i++) if (t < sh[i].fireAt) { j = i; break; }
    if (j >= 0) {
      const prev = j ? sh[j - 1].fireAt : TSTART, need = j ? S.opt.cycle : -TSTART - 0.5, p = clamp((t - prev) / need, 0, 1), s = sh[j];
      setHudLine('Round ' + (j + 1) + ' of ' + n + ' · charge ' + modsHtml(s.zone) + zoneLabel(s.zone) + ' · elevation ' + s.thDeg.toFixed(1) + '°');
      setText('hudSub', p < 1 ? 'Loading ' + Math.round(p * 100) + '%' : 'Loaded. Holding ' + (s.fireAt - t).toFixed(1) + ' s so it arrives on time');
      $('loadbar').style.visibility = 'visible'; $('loadbar').classList.toggle('ready', p >= 1); $('hudLoad').style.width = (p * 100) + '%';
    } else {
      const air = sh.filter(function (s) { return t < s.impactAt; }).length;
      setHudLine(air ? 'All ' + n + ' rounds fired · ' + air + ' in the air' : 'Fire mission complete');
      setText('hudSub', air ? 'Impact in ' + (r.firstImpact - t).toFixed(1) + ' s' : n + (n === 1 ? ' round' : ' rounds') + ' on target, ' + r.lastImpact.toFixed(1) + ' s after the first shot');
      $('loadbar').style.visibility = 'hidden';
    }
    setText('hudSpeed', '×' + S.factor.toFixed(1) + (S.viewMode === 'auto' ? ' · guided: ' + S.view + ' view' : ''));
    const fi = S.followIdx, s = fi >= 0 ? sh[fi] : null;
    if (s && S.followMode === 'air' && s.cur) {
      const c = s.cur, sp = speedAt(s, c.kf), air = B.airAt(Math.max(0, c.y));
      setText('telemetry', 'Round  ' + (fi + 1) + '\nHeight ' + num(c.y) + ' m\nSpeed  ' + num(sp) + ' m/s  Mach ' + (sp / air.sound).toFixed(2) + '\nTo go  ' + ((r.R - c.x) / 1000).toFixed(1) + ' km');
    } else if (s && S.followMode === 'wait') {
      setText('telemetry', 'Round  ' + (fi + 1) + '\nFires in ' + (s.fireAt - t).toFixed(1) + ' s\nCharge ' + zoneLabel(s.zone) + ', ' + s.thDeg.toFixed(1) + '°');
    } else if (s && S.followMode === 'down') {
      setText('telemetry', 'Round  ' + (fi + 1) + '\nLanded at T+ ' + s.impactAt.toFixed(1) + ' s\nAt ' + s.vImp.toFixed(0) + ' m/s, ' + s.angImpDeg.toFixed(0) + '° steep');
    } else setText('telemetry', '');
    let sig = S.view === 'shell' ? 'f' + fi : '';
    sh.forEach(function (q) { sig += t < q.fireAt ? 'w' : t < q.impactAt ? 'a' : 'd'; });
    if (sig !== updateHud.sig) {
      updateHud.sig = sig;
      document.querySelectorAll('#roundPick button').forEach(function (b, i) {
        const q = sh[i];
        b.classList.toggle('wait', t < q.fireAt); b.classList.toggle('done', t >= q.impactAt);
        b.classList.toggle('on', S.view === 'shell' && fi === i);
        b.title = 'Follow round ' + (i + 1) + (t < q.fireAt ? ' (not fired yet)' : t < q.impactAt ? ' (in flight)' : ' (landed)');
      });
      document.querySelectorAll('#tbl tbody tr').forEach(function (tr, i) { tr.classList.toggle('sel', S.view === 'shell' && fi === i); });
    }
  }

  /* ================= 2-D charts ================= */
  const P = {}, TL = {};
  function fitCanvas(cv, o) {
    const dpr = window.devicePixelRatio || 1, r = cv.getBoundingClientRect();
    cv.width = Math.max(1, Math.round(r.width * dpr)); cv.height = Math.max(1, Math.round(r.height * dpr));
    o.c = cv.getContext('2d'); o.c.setTransform(dpr, 0, 0, dpr, 0, 0); o.w = r.width; o.h = r.height;
  }
  function sizeCharts() {
    S.chartsDirty = true;
    const n = S.res && S.res.ok ? S.res.shells.length : 3;
    $('timeline').style.height = Math.max(128, 32 + n * 32) + 'px';
    fitCanvas($('profile'), P); fitCanvas($('timeline'), TL);
  }
  function niceStep(pxPerKm) {
    const st = [1, 2, 5, 10, 20];
    for (let i = 0; i < st.length; i++) if (st[i] * pxPerKm >= 56) return st[i];
    return 20;
  }
  function drawProfile() {
    const c = P.c, W = P.w, H = P.h, r = S.res;
    if (!c || W < 120 || H < 80) return;             // hidden or not laid out yet
    c.fillStyle = '#141415'; c.fillRect(0, 0, W, H);
    if (!r || !r.ok) { c.fillStyle = INK.text2; c.font = '14px ' + SANS; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(r ? r.reason : 'Calculating…', W / 2, H / 2); return; }
    const padL = 16, padR = 56, padT = 24, padB = 32;
    const sc = Math.min((W - padL - padR) / r.R, (H - padT - padB) / (r.apex * 1.08));
    if (!(sc > 0)) return;
    const x0 = padL + ((W - padL - padR) - r.R * sc) / 2, gy = H - padB;
    const X = function (m) { return x0 + m * sc; }, Y = function (m) { return gy - m * sc; };
    const step = niceStep(sc * 1000);
    c.font = '11px ' + MONO; c.lineWidth = 1; c.textAlign = 'right'; c.textBaseline = 'middle';
    for (let a = step; a < 60 && Y(a * 1000) > padT - 8; a += step) {
      const y = Math.round(Y(a * 1000)) + 0.5;
      c.strokeStyle = INK.grid; c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke();
      c.fillStyle = INK.text3; c.fillText(a + ' km up', W - 8, y - 8);
    }
    c.fillStyle = '#1b1d18'; c.fillRect(0, gy, W, H - gy);
    c.strokeStyle = 'rgba(237,237,237,0.18)'; c.beginPath(); c.moveTo(0, gy + 0.5); c.lineTo(W, gy + 0.5); c.stroke();
    c.textAlign = 'center'; c.textBaseline = 'top';
    for (let d = 0; d * 1000 <= r.R + 1; d += step) {
      const x = Math.round(X(d * 1000)) + 0.5;
      c.strokeStyle = 'rgba(237,237,237,0.24)'; c.beginPath(); c.moveTo(x, gy); c.lineTo(x, gy + 4); c.stroke();
      c.fillStyle = INK.text3; c.fillText(d + ' km', x, gy + 8);
    }
    const showPlan = $('paths').checked, tags = [];
    r.shells.forEach(function (s, i) {
      const tau = S.t - s.fireAt, kNow = tau < 0 ? -1 : tau >= s.T ? s.n - 1 : Math.floor(tau / B.DT);
      let kTop = 0;
      for (let k = 0; k < s.n; k++) if (s.pts[k * 4 + 1] > s.pts[kTop * 4 + 1]) kTop = k;
      tags.push({ x: X(s.pts[kTop * 4]), y: Y(s.pts[kTop * 4 + 1]) - 10, n: [i + 1] });
      c.strokeStyle = COLORS[i % 6];
      if (showPlan) {
        c.globalAlpha = 0.35; c.setLineDash([4, 4]); c.lineWidth = 1; c.beginPath();
        for (let k = 0; k < s.n; k += 2) { const x = X(s.pts[k * 4]), y = Y(s.pts[k * 4 + 1]); if (k) c.lineTo(x, y); else c.moveTo(x, y); }
        c.lineTo(X(s.pts[(s.n - 1) * 4]), gy); c.stroke(); c.setLineDash([]);
      }
      c.globalAlpha = 1;
      if (kNow < 0) return;
      c.lineWidth = 2; c.lineJoin = 'round'; c.beginPath();
      for (let k = 0; k <= kNow; k += 2) { const x = X(s.pts[k * 4]), y = Y(s.pts[k * 4 + 1]); if (k) c.lineTo(x, y); else c.moveTo(x, y); }
      c.lineTo(X(s.pts[kNow * 4]), Y(s.pts[kNow * 4 + 1])); c.stroke();
      if (tau < s.T) {                               // the shell itself: a light dot with a surface ring
        c.fillStyle = INK.surface; c.beginPath(); c.arc(X(s.pts[kNow * 4]), Y(s.pts[kNow * 4 + 1]), 5, 0, 7); c.fill();
        c.fillStyle = INK.text; c.beginPath(); c.arc(X(s.pts[kNow * 4]), Y(s.pts[kNow * 4 + 1]), 3, 0, 7); c.fill();
      }
    });
    // round numbers at the top of each arc; arcs that share a peak share a label
    const merged = [];
    tags.forEach(function (t) {
      const m = merged.filter(function (q) { return Math.abs(q.x - t.x) < 20 && Math.abs(q.y - t.y) < 14; })[0];
      if (m) m.n.push(t.n[0]); else merged.push(t);
    });
    c.font = '11px ' + MONO; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = INK.text2;
    merged.forEach(function (m) {
      const txt = m.n.length > 2 && m.n[m.n.length - 1] - m.n[0] === m.n.length - 1 ? m.n[0] + '–' + m.n[m.n.length - 1] : m.n.join(', ');
      c.fillText(txt, m.x, Math.max(padT - 12, m.y));
    });
    c.fillStyle = INK.text2; c.beginPath(); c.moveTo(X(0) - 6, gy); c.lineTo(X(0) + 6, gy); c.lineTo(X(0), gy - 8); c.fill();
    c.fillStyle = INK.bad; c.fillRect(X(r.R) - 1, gy - 14, 2, 14);
    c.beginPath(); c.moveTo(X(r.R) + 1, gy - 14); c.lineTo(X(r.R) + 10, gy - 10.5); c.lineTo(X(r.R) + 1, gy - 7); c.fill();
  }
  function drawTimeline() {
    const c = TL.c, w = TL.w, h = TL.h, r = S.res;
    if (!c || w < 120) return;
    c.clearRect(0, 0, w, h);
    if (!r || !r.ok) return;
    const padL = 64, padR = 16, top = 36, Tm = r.lastImpact + 4;
    const sx = function (s) { return padL + s / Tm * (w - padL - padR); };
    c.font = '11px ' + MONO; c.textBaseline = 'middle';
    const pxPerS = (w - padL - padR) / Tm, tick = [5, 10, 20, 30, 60].filter(function (q) { return q * pxPerS >= 44; })[0] || 60;
    for (let s = 0; s <= Tm; s += tick) {
      const x = Math.round(sx(s)) + 0.5;
      c.strokeStyle = INK.grid; c.lineWidth = 1; c.beginPath(); c.moveTo(x, 20); c.lineTo(x, h - 4); c.stroke();
      c.fillStyle = INK.text3; c.textAlign = 'center'; c.fillText(s + ' s', x, 8);
    }
    const xi = Math.round(sx(r.lastImpact)) + 0.5;
    c.strokeStyle = 'rgba(237,237,237,0.28)'; c.setLineDash([2, 4]); c.beginPath(); c.moveTo(xi, 20); c.lineTo(xi, h - 4); c.stroke(); c.setLineDash([]);
    r.shells.forEach(function (s, i) {
      const y = top + i * 32, col = COLORS[i % 6];
      c.fillStyle = INK.text2; c.textAlign = 'left'; c.font = '12px ' + SANS; c.fillText('Round ' + (i + 1), 0, y);
      if (i) {                                       // loader working on this round
        const a = r.shells[i - 1].fireAt;
        c.fillStyle = 'rgba(133,133,139,0.7)'; c.fillRect(sx(a), y + 10, sx(a + S.opt.cycle) - sx(a), 2);
      }
      c.strokeStyle = col; c.lineWidth = 4; c.lineCap = 'round'; c.globalAlpha = 0.28;
      c.beginPath(); c.moveTo(sx(s.fireAt), y); c.lineTo(sx(s.impactAt), y); c.stroke();
      c.globalAlpha = 1;
      if (S.t > s.fireAt) { c.beginPath(); c.moveTo(sx(s.fireAt), y); c.lineTo(sx(Math.min(S.t, s.impactAt)), y); c.stroke(); }
      c.fillStyle = INK.surface; c.beginPath(); c.arc(sx(s.impactAt), y, 6, 0, 7); c.fill();
      c.fillStyle = col; c.beginPath(); c.arc(sx(s.impactAt), y, 4, 0, 7); c.fill();
    });
    c.lineCap = 'butt';
    if (S.t >= 0) { const xn = Math.round(sx(Math.min(S.t, Tm))) + 0.5; c.strokeStyle = INK.accent; c.lineWidth = 1.5; c.beginPath(); c.moveTo(xn, 20); c.lineTo(xn, h - 4); c.stroke(); }
  }

  /* ================= data panels ================= */
  function check(ok, title, text) { return '<li' + (ok ? '' : ' class="warn"') + '><div><b>' + title + '</b><span>' + text + '</span></div></li>'; }
  function fillPanels() {
    const r = S.res, o = S.opt, tb = document.querySelector('#tbl tbody'), note = $('note'), G = B.GUN, OF = B.OFFICIAL;
    note.className = 'note';
    $('tbl').classList.toggle('show-err', o.scatter);
    fillStatic();
    if (!r.ok) {
      tb.innerHTML = ''; $('sumLine').textContent = ''; $('checks').innerHTML = check(false, 'No firing solution', r.reason + ' The longest reach with this shell is ' + (OF.rangeHE / 1000) + ' km.');
      note.textContent = r.reason + ' Try a shorter distance.'; note.classList.add('warn');
      fillZones(); return;
    }
    const sh = r.shells, n = sh.length;
    tb.innerHTML = sh.map(function (s, i) {
      return '<tr><td><span class="dot" style="background:' + COLORS[i % 6] + '"></span>' + (i + 1) + '</td>' +
        '<td>' + s.fireAt.toFixed(1) + ' s</td><td>' + (i ? s.gap.toFixed(1) + ' s' : '—') + '</td>' +
        '<td class="l">' + modsHtml(s.zone) + zoneLabel(s.zone) + '</td><td>' + s.v0.toFixed(0) + ' m/s</td>' +
        '<td>' + s.thDeg.toFixed(2) + '° <small>(' + s.mils.toFixed(0) + ' mils)</small></td><td>' + (s.psiMils >= 0 ? 'R ' : 'L ') + Math.abs(s.psiMils).toFixed(1) + '</td>' +
        '<td>' + s.T.toFixed(1) + ' s</td><td>' + (s.apex / 1000).toFixed(1) + ' km</td>' +
        '<td>' + s.vImp.toFixed(0) + ' m/s <small>(Mach ' + s.machImp.toFixed(2) + ')</small></td><td>' + s.angImpDeg.toFixed(0) + '°</td>' +
        '<td class="errcol">' + s.miss.toFixed(0) + ' m</td></tr>';
    }).join('');

    const a = sh[0], z = sh[n - 1], km = (r.R / 1000).toFixed(1);
    if (o.mode === 'mrsi') {
      $('sumLine').textContent = n + (n === 1 ? ' round' : ' rounds') + ' at ' + km + ' km. The first is lobbed at ' + a.thDeg.toFixed(1) + '° and flies for ' + a.T.toFixed(0) +
        ' s; the last leaves at ' + z.thDeg.toFixed(1) + '° and takes ' + z.T.toFixed(0) + ' s. They land together ' + r.firstImpact.toFixed(0) + ' s after the first shot' + (r.sheaf && n > 1 ? ', each on its own aim point across the battery.' : '.');
    } else {
      $('sumLine').textContent = n + ' rounds at ' + km + ' km, all with charge ' + zoneLabel(a.zone) + ' at ' + a.thDeg.toFixed(1) + '°. Each lands ' + o.cycle.toFixed(1) + ' s after the one before.';
    }
    if (r.limited) {
      note.textContent = 'Only ' + n + ' of the ' + r.requested + ' rounds can arrive together at ' + km + ' km. There are not enough charge and angle combinations whose flight times are ' + o.cycle + ' s apart.';
      note.classList.add('warn');
    } else if (o.mode === 'mrsi') {
      note.textContent = n + ' rounds fired over ' + r.lastFire.toFixed(0) + ' s, all landing within ' + r.spreadT.toFixed(2) + ' s of each other.';
    } else {
      note.textContent = 'Normal fire: every round uses the same charge and angle, so they land one after another. Switch to MRSI to compare.';
    }

    // feasibility checks against the official limits
    let h = '';
    const elevs = sh.map(function (s) { return s.thDeg; }), eMax = Math.max.apply(null, elevs), eMin = Math.min.apply(null, elevs);
    const topZone = Math.max.apply(null, sh.map(function (s) { return s.zone; }));
    const pTop = B.zones().filter(function (q) { return q.modules === topZone; })[0].pMax;
    if (n > 1) h += check(r.minGap >= o.cycle - 0.01, 'Loader keeps up', 'Shortest wait between shots is ' + r.minGap.toFixed(1) + ' s. The loader needs ' + o.cycle.toFixed(1) + ' s per round.');
    h += check(eMax <= G.elevMax + 0.01 && eMin >= G.elevMin, 'Barrel angles are within limits', 'From ' + eMin.toFixed(1) + '° to ' + eMax.toFixed(1) + '°. The Archer elevates from ' + G.elevMin + '° to +' + G.elevMax + '°.');
    h += check(true, 'Enough ammunition on board', n + ' of ' + G.magazine + ' shells, ' + r.modulesUsed.full + ' of ' + G.fullModules + ' full modules and ' + r.modulesUsed.half + ' of ' + G.halfModules + ' half modules.');
    h += check(pTop <= B.CHARGE.pTop * 1.001, 'Chamber pressure is safe', 'The biggest charge used (' + zoneLabel(topZone) + ') peaks at about ' + (pTop / 1e6).toFixed(0) + ' MPa in the model.');
    if (o.mode === 'mrsi') {
      h += check(!r.limited, r.chainMax + (r.chainMax === 1 ? ' round' : ' rounds') + ' can arrive together at this range', 'Out of ' + r.candidates + ' charge and angle combinations that reach ' + km + ' km. BAE quotes ' + OF.mrsiText + '.');
      if (n > 1) h += check(true, 'Arrival spread', o.scatter ? 'With scatter: ' + r.spreadT.toFixed(2) + ' s between first and last, widest miss ' + r.maxMiss.toFixed(0) + ' m from its aim point.' : 'Without scatter the rounds land within ' + r.spreadT.toFixed(3) + ' s and ' + r.maxMiss.toFixed(2) + ' m of their aim points: the solver is exact.');
      const slack = r.firstImpact - r.lastFire;
      h += check(slack >= OF.outOfAction, 'Shoot and scoot', 'The last round leaves ' + slack.toFixed(0) + ' s before anything lands. The Archer needs about ' + OF.outOfAction + ' s to pack up, so it can be moving ' + (slack >= OF.outOfAction ? 'before' : 'soon after') + ' the first impact.');
    }
    $('checks').innerHTML = h;
    fillZones();
  }
  function fillZones() {
    const r = S.res, used = {};
    if (r.ok) r.shells.forEach(function (s) { used[s.zone + s.branch] = 1; });
    document.querySelector('#zones tbody').innerHTML = r.zones.map(function (zi) {
      const z = B.zones().filter(function (q) { return q.modules === zi.zone; })[0];
      const tag = function (b, txt) { return zi[b] ? '<span class="tag ' + (used[zi.zone + b] ? 'ok' : 'off') + '">' + txt + '</span> ' : ''; };
      return '<tr><td class="l">' + modsHtml(zi.zone) + zoneLabel(zi.zone) + '</td><td>' + z.C.toFixed(2) + ' kg</td><td>' + zi.v0.toFixed(0) + ' m/s</td><td>' + (zi.pMax / 1e6).toFixed(0) + ' MPa</td><td>' +
        (zi.maxRange / 1000).toFixed(1) + ' km</td><td class="l">' + (zi.reach ? (tag('low', 'low') + tag('high', 'high') || '<span class="tag off">too steep</span>') : '<span class="tag off">too far</span>') + '</td></tr>';
    }).join('');
  }
  let staticDone = false;
  function fillStatic() {
    if (staticDone) return;
    staticDone = true;
    const fx = S.fx, sh = B.SHELL, gf = B.gunFacts(), top = B.zones()[B.zones().length - 1];
    const item = function (k, v, note) { return '<div><dt>' + k + '</dt><dd>' + v + (note ? '<small>' + note + '</small>' : '') + '</dd></div>'; };
    $('fxList').innerHTML =
      item('Shell', sh.mass + ' kg, ' + (sh.length * 1000).toFixed(0) + ' mm long', 'official') +
      item('Explosive filling', sh.fill + ' kg RDX/TNT', 'official; about ' + fx.tnt.toFixed(1) + ' kg of TNT') +
      item('Muzzle energy, top charge', (0.5 * sh.mass * top.v * top.v / 1e6).toFixed(1) + ' MJ', (gf.efficiency * 100).toFixed(0) + '% of the propellant energy') +
      item('Peak acceleration in the barrel', num(gf.peakG, 0) + ' g', 'out of the muzzle in ' + (gf.barrelTime * 1000).toFixed(0) + ' ms') +
      item('Spin at the muzzle', num(gf.spinRate, 0) + ' turns a second', 'rifling: 1 turn in 20 calibres') +
      item('Recoil impulse', (gf.recoilImpulse / 1000).toFixed(0) + ' kN·s', 'before the muzzle brake') +
      item('Explosion energy', (fx.energy / 1e6).toFixed(0) + ' MJ', 'chemical energy of the filling') +
      item('Fireball', (fx.fireballRadius * 2).toFixed(1) + ' m across', 'rule of thumb') +
      item('Crater', (fx.craterDiameter).toFixed(1) + ' m across', 'surface burst on soil') +
      item('Blast above 100 kPa', 'within ' + fx.r100.toFixed(1) + ' m', 'lung damage') +
      item('Blast above 35 kPa', 'within ' + fx.r35.toFixed(1) + ' m', 'eardrums, light structures') +
      item('Blast above 7 kPa', 'within ' + fx.r7.toFixed(0) + ' m', 'windows break') +
      item('Fragment speed', num(fx.fragSpeed, 0) + ' m/s', 'Gurney equation') +
      item('Fragment danger', 'about ' + fx.lethalRadius + ' m', 'published figure for 155 mm HE');
  }
  function fillBda() {
    const tb = document.querySelector('#bda tbody');
    if (!S.targets.length) { tb.innerHTML = '<tr><td colspan="5" class="l">Shown once the 3-D view has loaded.</td></tr>'; return; }
    tb.innerHTML = S.targets.map(function (tg) {
      const cls = tg.state === 'destroyed' ? 'bad' : tg.state === 'damaged' ? 'mid' : 'off';
      return '<tr><td>' + tg.o.name + '</td><td>' + (isFinite(tg.near) ? tg.near.toFixed(0) + ' m' : '—') + '</td><td>' + (tg.dp ? (tg.dp / 1000).toFixed(tg.dp < 10000 ? 1 : 0) + ' kPa' : '—') +
        '</td><td>' + (tg.hits ? tg.hits.toFixed(1) : '—') + '</td><td><span class="tag ' + cls + '">' + tg.state + '</span></td></tr>';
    }).join('');
  }

  /* ================= main loop ================= */
  let last = performance.now();
  function frame(now) {
    const dtReal = Math.min(0.05, (now - last) / 1000);
    last = now;
    let dtSim = 0;
    const r = S.res;
    if (r && r.ok) {
      if (S.playing) {
        S.factor = speedFactor(S.t);
        dtSim = dtReal * S.factor;
        S.t = Math.min(S.t + dtSim, r.tEnd);
        if (S.t >= r.tEnd) { S.playing = false; $('play').textContent = 'Replay'; }
      }
      processEvents(S.t);
      update3D(dtSim, dtReal);
      processSounds();
    } else update3D(0, dtReal);
    updateHud();
    // charts: only when on screen, only when something changed, at most every other frame
    if (S.chartsVisible && (S.t !== S.chartT || S.chartsDirty) && (S.frameNo || 0) % 2 === 0) {
      S.chartT = S.t; S.chartsDirty = false; drawProfile(); drawTimeline();
    }
    requestAnimationFrame(frame);
  }

  // Test hook: advance the simulation by `seconds` in fixed steps, independent of the frame rate.
  window.archerSim = {
    views: V,
    stats: function () { return renderer ? { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, pixelRatio: PR.cur, smoke: smokeLayer.geo.instanceCount, fire: fireLayer.geo.instanceCount } : null; },
    advance: function (seconds, step) {
      const r = S.res; if (!r || !r.ok) return null;
      step = step || 1 / 30;
      for (let e = 0; e < seconds; e += step) { S.t = Math.min(S.t + step, r.tEnd); processEvents(S.t); update3D(step, step); }
      updateHud(); drawProfile(); drawTimeline();
      return { t: S.t, view: S.view, air: S.nAir, puffs: puffs.filter(function (p) { return p.live; }).length, debris: debris.length, sounds: S.sounds.length };
    },
    state: function () { return S; }
  };

  /* ================= events ================= */
  function begin(withSound) {
    S.started = true; $('start').hidden = true;
    if (withSound) setSound(true);
    if (S.res && S.res.ok) { S.playing = true; $('play').textContent = 'Pause'; }
  }
  function setSound(v) {
    const ok = SND.setEnabled(v);
    $('sound').textContent = 'Sound: ' + (v && ok ? 'on' : 'off');
    $('sound').setAttribute('aria-pressed', v && ok ? 'true' : 'false');
  }
  ['range', 'rounds', 'bearing', 'lat', 'wind', 'windFrom'].forEach(function (id) { $(id).addEventListener('input', function () { labels(); schedule(); }); });
  ['cycle', 'scatter', 'coriolis'].forEach(function (id) { $(id).addEventListener('change', function () { labels(); schedule(0); }); });
  document.querySelectorAll('input[name=mode], input[name=sheaf]').forEach(function (el) { el.addEventListener('change', function () { schedule(0); }); });
  $('reroll').addEventListener('click', function () { schedule(0); });
  $('speed').addEventListener('change', function () { S.speed = $('speed').value; });
  $('startBtn').addEventListener('click', function () { begin(true); });
  $('sound').addEventListener('click', function () { setSound(!SND.isOn()); });
  $('play').addEventListener('click', function () {
    if (!S.res || !S.res.ok) return;
    if (!S.started) { begin(false); return; }
    if (S.t >= S.res.tEnd) { resetMission(true); return; }
    S.playing = !S.playing; $('play').textContent = S.playing ? 'Pause' : 'Play';
  });
  $('restart').addEventListener('click', function () { if (!S.started) begin(false); resetMission(true); });
  document.querySelectorAll('.views button').forEach(function (b) {
    b.addEventListener('click', function () {
      if (b.dataset.view === 'shell' && S.viewMode === 'shell' && S.res && S.res.ok) S.sel = (S.sel + 1) % S.res.shells.length;
      setViewMode(b.dataset.view);
    });
  });
  $('roundPick').addEventListener('click', function (e) { const b = e.target.closest('button'); if (b) follow(+b.dataset.i); });
  document.querySelector('#tbl tbody').addEventListener('click', function (e) {
    const tr = e.target.closest('tr');
    if (!tr) return;
    follow(Array.prototype.indexOf.call(tr.parentNode.children, tr));
    if (!S.started) begin(false);
    $('sim').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  function resetView() { const v = V[S.view], d = V0[S.view]; v.az = d.az; v.el = d.el; v.dist = d.dist; }
  function toggleFullscreen() {
    const el = $('viewport'), fs = document.fullscreenElement || document.webkitFullscreenElement;
    if (fs) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else if (el.requestFullscreen) el.requestFullscreen(); else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
  }
  $('resetView').addEventListener('click', resetView);
  $('fullscreen').addEventListener('click', toggleFullscreen);

  // Orbit with one pointer, zoom with the wheel or two fingers. Dragging in Guided hands the camera to you.
  (function controls() {
    const cv = $('view'), pts = new Map();
    let moved = 0, pinch = 0;
    const take = function () { if (S.viewMode === 'auto') setViewMode(S.view); };
    cv.addEventListener('pointerdown', function (e) {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); cv.setPointerCapture(e.pointerId);
      S.orbit = true; moved = 0;
      if (pts.size === 2) { const a = Array.from(pts.values()); pinch = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); }
    });
    cv.addEventListener('pointermove', function (e) {
      const p = pts.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (pts.size === 2) {
        const a = Array.from(pts.values()), d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
        if (pinch > 0 && d > 0) { take(); const v = V[S.view]; v.dist = clamp(v.dist * pinch / d, v.min, v.max); }
        pinch = d; return;
      }
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved < 4) return;
      take();
      const v = V[S.view];
      v.az -= dx * 0.3; v.el = clamp(v.el + dy * 0.22, 0.5, 88);
    });
    const up = function (e) { pts.delete(e.pointerId); if (pts.size < 2) pinch = 0; };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', function () { if (!pts.size) S.orbit = false; });
    cv.addEventListener('dblclick', resetView);
    cv.addEventListener('wheel', function (e) {
      // zoom once the view has been grabbed, on a trackpad pinch, or in full screen; otherwise let the page scroll
      if (!S.orbit && !e.ctrlKey && !document.fullscreenElement) return;
      e.preventDefault(); take();
      const v = V[S.view];
      v.dist = clamp(v.dist * Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0012)), v.min, v.max);
    }, { passive: false });
  })();
  $('viewport').addEventListener('keydown', function (e) {
    if (e.key === ' ' && e.target !== $('viewport')) return;   // a focused button handles its own Space
    const v = V[S.view];
    if (e.key >= '1' && e.key <= '9') { follow(+e.key - 1); if (!S.started) begin(false); }
    else if (e.key === ' ') { $('play').click(); }
    else if (e.key === 'f' || e.key === 'F') toggleFullscreen();
    else if (e.key === 'r' || e.key === 'R') resetView();
    else if (e.key === 'g' || e.key === 'G') setViewMode('auto');
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { setViewMode(S.view); v.az += e.key === 'ArrowLeft' ? 5 : -5; }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { setViewMode(S.view); v.el = clamp(v.el + (e.key === 'ArrowUp' ? 3 : -3), 0.5, 88); }
    else if (e.key === '+' || e.key === '=' || e.key === '-') { setViewMode(S.view); v.dist = clamp(v.dist * (e.key === '-' ? 1.15 : 0.87), v.min, v.max); }
    else return;
    e.preventDefault();
  });
  window.addEventListener('resize', function () { resize3D(); sizeCharts(); });
  if (window.IntersectionObserver) {                 // skip work for whatever is scrolled out of view
    new IntersectionObserver(function (es) { S.vpVisible = es[es.length - 1].isIntersecting || !!document.fullscreenElement; }).observe($('viewport'));
    const seen = new Map();
    const io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { seen.set(e.target, e.isIntersecting); });
      const v = Array.from(seen.values()).some(Boolean);
      if (v && !S.chartsVisible) S.chartsDirty = true;
      S.chartsVisible = v;
    });
    io.observe($('profile')); io.observe($('timeline'));
  }
  document.addEventListener('fullscreenchange', function () { if (document.fullscreenElement) S.vpVisible = true; });
  $('paths').addEventListener('change', function () { S.chartsDirty = true; });
  if (window.ResizeObserver) {                       // also catches the page becoming visible after loading hidden
    const ro = new ResizeObserver(function () { resize3D(); sizeCharts(); });
    ro.observe($('viewport')); ro.observe($('profile'));
  }

  /* ================= start-up ================= */
  if (Q.has('km')) $('range').value = Q.get('km');
  if (Q.has('rounds')) $('rounds').value = Q.get('rounds');
  if (Q.get('mode') === 'normal') document.querySelector('input[value=normal]').checked = true;
  if (Q.has('scatter')) $('scatter').checked = Q.get('scatter') !== '0';
  if (Q.get('aim') === 'point') document.querySelector('input[value=point]').checked = true;
  labels();
  $('rampKey').innerHTML = COLORS.map(function (c) { return '<i style="background:' + c + '"></i>'; }).join('');
  if (!has3D || !init3D()) { $('no3d').hidden = false; document.querySelector('.vp-right').style.display = 'none'; }
  $('note').textContent = 'Calculating firing solutions…';
  setTimeout(function () {
    recompute();
    if (Q.has('view') && V[Q.get('view')]) setViewMode(Q.get('view'));
    if (Q.has('round')) S.sel = Math.max(0, (+Q.get('round') || 1) - 1);
    if (Q.has('t')) { begin(false); S.t = parseFloat(Q.get('t')) || 0; if (Q.has('pause')) { S.playing = false; $('play').textContent = 'Play'; } }
    requestAnimationFrame(frame);
  }, 30);
})();
