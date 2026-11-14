/* scenery.js: the country around the gun and the target.
   Northern boreal land: spruce and birch in stands, open bog, small lakes, gravel roads and
   low fells on the horizon. Between the gun and the target the ground is flat and at sea level,
   as in the physics model; only the fells far beyond rise above it. */
(function () {
  'use strict';
  const T = window.THREE;
  if (!T) return;

  /* ---------- deterministic noise ---------- */
  function hash(ix, iy, s) {
    let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(s + 1, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function vnoise(x, y, s) {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy, s), b = hash(ix + 1, iy, s), c = hash(ix, iy + 1, s), d = hash(ix + 1, iy + 1, s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y, oct, s) {
    let sum = 0, amp = 0.5, norm = 0;
    for (let i = 0; i < oct; i++) { sum += amp * vnoise(x, y, s + i * 17); norm += amp; x = x * 2.03 + 11.7; y = y * 2.03 - 7.3; amp *= 0.5; }
    return sum / norm;
  }
  function smooth(a, b, x) { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
  function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  /* ---------- the land: forest, lakes and open bog ----------
     One tileable noise texture, four scales per channel. The ground shader and the tree planter
     sample the same data the same way, so trees always stand where the ground is forest floor.
     The four look-ups repeat every 24, 11, 7 and 3 km, so the pattern never visibly repeats. */
  const NN = 256, NOISE = (function () {
    const data = new Uint8Array(NN * NN * 4), per = [8, 16, 32, 64];
    for (let c = 0; c < 4; c++) {
      const p = per[c];
      for (let j = 0; j < NN; j++) for (let i = 0; i < NN; i++) {
        const x = i / NN * p, y = j / NN * p, ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
        const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
        const h = function (a, b) { return hash(((a % p) + p) % p, ((b % p) + p) % p, 90 + c); };
        const A = h(ix, iy), B = h(ix + 1, iy), C = h(ix, iy + 1), D = h(ix + 1, iy + 1);
        data[(j * NN + i) * 4 + c] = Math.round(255 * (A + (B - A) * u + (C - A) * v + (A - B - C + D) * u * v));
      }
    }
    return data;
  })();
  // bilinear, repeating, texel centres at (i + 0.5) / N: the same as the GPU's linear filter
  function tex(u, v, ch) {
    const x = u * NN - 0.5, y = v * NN - 0.5, i0 = Math.floor(x), j0 = Math.floor(y), fx = x - i0, fy = y - j0;
    const w = function (i, j) { return NOISE[((((j % NN) + NN) % NN) * NN + (((i % NN) + NN) % NN)) * 4 + ch]; };
    const a = w(i0, j0), b = w(i0 + 1, j0), c = w(i0, j0 + 1), d = w(i0 + 1, j0 + 1);
    return (a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy) / 255;
  }
  function field(x, z, o) {
    return 0.55 * tex(x / 24000 + o, z / 24000 - o, 0) + 0.25 * tex(x / 11000 + 0.3 + o, z / 11000 + o, 1) +
      0.13 * tex(x / 7000 + 0.6, z / 7000 + 0.2 + o, 2) + 0.07 * tex(x / 3000 + 0.1 + o, z / 3000 + 0.5, 3);
  }
  // No lakes along the line of fire, so neither the gun nor the target can ever stand in water.
  function corridor(x, z) { const dx = x < -3000 ? -3000 - x : x > 33000 ? x - 33000 : 0; return Math.hypot(dx, z); }
  function land(x, z) {
    let forest = smooth(0.35, 0.47, field(x, z, 0));
    forest = Math.max(forest, 1 - smooth(500, 1400, Math.hypot(x, z)));   // the gun hides at a forest edge
    let bog = smooth(0.58, 0.66, field(x, z, 0.37)) * (1 - 0.7 * forest);
    const lake = smooth(0.62, 0.65, field(x, z, 0.71)) * smooth(2600, 3800, corridor(x, z));
    forest *= 1 - lake; bog *= 1 - lake;
    return [forest, lake, bog];
  }

  // Clearings. The gun stands at the back of a long meadow and fires across it.
  const GUN_CLEAR = { back: 60, fwd: 420, half: 70 };   // a 420 m lane, so even the flattest round clears the trees
  function gunClear(x, z) { const ex = x > 0 ? x / GUN_CLEAR.fwd : x / GUN_CLEAR.back; return Math.hypot(ex, z / GUN_CLEAR.half); }
  const TGT = { x: 6, z: 20, rx: 88, rz: 118 };   // clearing centre relative to the aim point, and its radii

  function noiseTex() {
    const t = new T.DataTexture(NOISE, NN, NN, T.RGBAFormat);
    t.wrapS = t.wrapT = T.RepeatWrapping; t.magFilter = T.LinearFilter; t.minFilter = T.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.needsUpdate = true;
    return t;
  }

  /* ---------- ground ---------- */
  function ground(uniforms) {
    const mat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
    mat.onBeforeCompile = function (sh) {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', [
          '#include <common>',
          'varying vec3 vWPos;',
          'uniform sampler2D uNoise; uniform vec3 uTgt; uniform vec3 uGunClear; uniform vec3 uHaze;',
          'float field(vec2 p, float o) {',
          '  return 0.55 * texture2D(uNoise, p / 24000.0 + vec2(o, -o)).r + 0.25 * texture2D(uNoise, p / 11000.0 + vec2(0.3 + o, o)).g +',
          '    0.13 * texture2D(uNoise, p / 7000.0 + vec2(0.6, 0.2 + o)).b + 0.07 * texture2D(uNoise, p / 3000.0 + vec2(0.1 + o, 0.5)).a;',
          '}',
          'float corridor(vec2 p) { float dx = p.x < -3000.0 ? -3000.0 - p.x : (p.x > 33000.0 ? p.x - 33000.0 : 0.0); return length(vec2(dx, p.y)); }'
        ].join('\n'))
        .replace('#include <map_fragment>', [
          'vec2 wp = vWPos.xz;',
          'vec4 n1 = texture2D(uNoise, wp / 97.0);',
          'vec4 n2 = texture2D(uNoise, wp.yx / 613.0 + 0.37);',
          'vec4 n3 = texture2D(uNoise, wp / 11.0 + 0.71);',
          'vec4 n4 = texture2D(uNoise, wp.yx / 2.3 + 0.13);',
          'vec2 wq = wp + (n1.rg - 0.5) * 60.0;',                              // ragged, natural edges
          'float forest = smoothstep(0.35, 0.47, field(wq, 0.0));',
          'forest = max(forest, 1.0 - smoothstep(500.0, 1400.0, length(wp)));',
          'float bog = smoothstep(0.58, 0.66, field(wq, 0.37)) * (1.0 - 0.7 * forest);',
          'float lake = smoothstep(0.62, 0.65, field(wp, 0.71)) * smoothstep(2600.0, 3800.0, corridor(wp));',
          'forest *= 1.0 - lake; bog *= 1.0 - lake;',
          'vec2 q = wp;',
          'float eg = length(vec2(q.x > 0.0 ? q.x / uGunClear.y : q.x / uGunClear.x, q.y / uGunClear.z));',
          'float clearG = 1.0 - smoothstep(0.82, 1.0, eg + (n1.b - 0.5) * 0.18);',
          'float clearT = 1.0 - smoothstep(0.82, 1.0, length((wp - uTgt.xy) / vec2(84.0, 116.0)) + (n1.b - 0.5) * 0.18);',
          'float clr = max(clearG, clearT);',
          'forest *= 1.0 - clr; lake *= 1.0 - clr;',
          'vec3 meadow = mix(vec3(0.33, 0.40, 0.20), vec3(0.47, 0.48, 0.27), smoothstep(0.3, 0.75, n2.r));',
          'vec3 floorc = mix(vec3(0.14, 0.18, 0.11), vec3(0.21, 0.23, 0.14), n1.a);',
          'vec3 bogc = mix(vec3(0.52, 0.48, 0.31), vec3(0.40, 0.42, 0.26), n1.g);',
          'vec3 earth = vec3(0.37, 0.32, 0.24);',
          'vec3 col = mix(meadow, bogc, bog);',
          'col = mix(col, floorc, forest);',
          'col = mix(col, mix(col, earth, 0.6), clr * smoothstep(0.5, 0.85, n3.r));',   // trampled patches
          'vec4 n5 = texture2D(uNoise, wp / 0.83 + 0.29);',
          'col *= 0.82 + 0.36 * n3.g * (0.55 + 0.45 * n4.r);',
          'col *= 0.9 + 0.2 * n5.a;',
          'col = mix(col, col * vec3(1.12, 1.05, 0.78), smoothstep(0.55, 0.9, n4.b) * (1.0 - forest) * 0.6);',   // dry tufts
          'vec3 vd = normalize(cameraPosition - vWPos);',
          'float fres = pow(1.0 - clamp(vd.y, 0.0, 1.0), 5.0);',
          'vec3 water = mix(vec3(0.10, 0.15, 0.19), uHaze * 0.92, 0.25 + 0.65 * fres);',
          'float lakeAmt = smoothstep(0.3, 0.7, lake);',
          'col = mix(col, water, lakeAmt);',
          'diffuseColor.rgb *= col;'
        ].join('\n'))
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.12, lakeAmt);')
        // fog from the true distance to each pixel: the plane is two huge triangles, so a per-vertex
        // fog distance interpolated across them is wrong near the camera at some angles
        .replace('#include <fog_fragment>', [
          '#ifdef USE_FOG',
          '  float fogD = length(vWPos - cameraPosition);',
          '  #ifdef FOG_EXP2',
          '    float fogF = 1.0 - exp(-fogDensity * fogDensity * fogD * fogD);',
          '  #else',
          '    float fogF = smoothstep(fogNear, fogFar, fogD);',
          '  #endif',
          '  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogF);',
          '#endif'
        ].join('\n'));
    };
    // Rings that grow geometrically from 0.5 m to 300 km, re-centred under the camera every frame: small
    // triangles where the camera is, so positions and fog are interpolated accurately up close.
    const segs = 96, rings = 72, pos = [0, 0, 0], idx = [];
    for (let j = 1; j <= rings; j++) {
      const rad = 0.5 * Math.pow(600000, (j - 1) / (rings - 1));
      for (let i = 0; i < segs; i++) { const a = i / segs * Math.PI * 2; pos.push(Math.cos(a) * rad, 0, Math.sin(a) * rad); }
    }
    for (let i = 0; i < segs; i++) idx.push(0, 1 + (i + 1) % segs, 1 + i);
    for (let j = 0; j < rings - 1; j++) for (let i = 0; i < segs; i++) {
      const a = 1 + j * segs + i, b = 1 + j * segs + (i + 1) % segs, c = a + segs, d = b + segs;
      idx.push(a, b, c, b, d, c);
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new T.Float32BufferAttribute(new Float32Array(pos.length).map(function (v, i) { return i % 3 === 1 ? 1 : 0; }), 3));
    geo.setIndex(idx);
    const g = new T.Mesh(geo, mat);
    g.receiveShadow = true; g.frustumCulled = false;
    return g;
  }

  /* ---------- sky ---------- */
  const HAZE = new T.Color(0xc4d0d8), ZENITH = new T.Color(0x4f7fb4);
  const SUN = new T.Vector3(-0.35, 0.45, 0.82).normalize();
  function skyDome() {
    const mat = new T.ShaderMaterial({
      uniforms: { uTop: { value: ZENITH }, uHor: { value: HAZE }, uSun: { value: SUN } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: [
        'varying vec3 vDir; uniform vec3 uTop; uniform vec3 uHor; uniform vec3 uSun;',
        'void main(){',
        '  vec3 d = normalize(vDir); float h = d.y;',
        '  vec3 c = mix(uHor, uTop, pow(clamp(h, 0.0, 1.0), 0.45));',
        '  c = mix(c, uHor * 0.97, smoothstep(0.0, -0.08, h));',
        '  float s = max(dot(d, uSun), 0.0);',
        '  c += vec3(1.0, 0.93, 0.78) * (pow(s, 900.0) * 2.5 + pow(s, 24.0) * 0.16 + pow(s, 4.0) * 0.05);',
        '  gl_FragColor = vec4(c, 1.0);',
        '}'
      ].join('\n'),
      side: T.BackSide, depthWrite: false, depthTest: false, fog: false
    });
    const m = new T.Mesh(new T.SphereGeometry(1000, 32, 16), mat);
    m.renderOrder = -10; m.frustumCulled = false;
    return m;
  }

  /* ---------- fells on the horizon ---------- */
  function fells() {
    const seg = 360, rings = 7, r0 = 46000, r1 = 95000, pos = [], idx = [];
    for (let j = 0; j <= rings; j++) {
      const u = j / rings, r = r0 + (r1 - r0) * u;
      for (let i = 0; i <= seg; i++) {
        const a = i / seg * Math.PI * 2, x = 15000 + Math.cos(a) * r, z = Math.sin(a) * r;
        const ridge = fbm(Math.cos(a) * 9 + 50, Math.sin(a) * 9 + u * 2.5, 4, 21);
        const h = j === 0 ? -20 : Math.pow(ridge, 1.6) * 1500 * smooth(0, 0.35, u);
        pos.push(x, h, z);
      }
    }
    for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) {
      const a = j * (seg + 1) + i, b = a + seg + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    return new T.Mesh(g, new T.MeshLambertMaterial({ color: 0x4f5c58 }));
  }

  /* ---------- trees ---------- */
  function painted(geo, bottom, top, y0, y1) {
    const g = geo.index ? geo.toNonIndexed() : geo, p = g.attributes.position, col = new Float32Array(p.count * 3);
    const a = new T.Color(bottom), b = new T.Color(top), c = new T.Color();
    for (let i = 0; i < p.count; i++) { c.copy(a).lerp(b, smooth(y0, y1, p.getY(i))); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    g.setAttribute('color', new T.BufferAttribute(col, 3));
    return g;
  }
  function merge(list) {
    let n = 0;
    list.forEach(function (g) { n += g.attributes.position.count; });
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
    let o = 0;
    list.forEach(function (g) {
      pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); col.set(g.attributes.color.array, o * 3);
      o += g.attributes.position.count;
    });
    const out = new T.BufferGeometry();
    out.setAttribute('position', new T.BufferAttribute(pos, 3)); out.setAttribute('normal', new T.BufferAttribute(nor, 3)); out.setAttribute('color', new T.BufferAttribute(col, 3));
    return out;
  }
  function tier(r, h, y, seg, dark, light) { const g = new T.ConeGeometry(r, h, seg, 1, true); g.translate(0, y + h / 2, 0); return painted(g, dark, light, y, y + h); }
  function trunkGeo(r, h, col) { const g = new T.CylinderGeometry(r * 0.7, r, h, 5, 1, true); g.translate(0, h / 2, 0); return painted(g, col, col, 0, 1); }
  let GEO = null;
  function treeGeos() {
    if (GEO) return GEO;
    // unit height; spruce are narrow, dark and layered
    const spruce = merge([
      trunkGeo(0.022, 0.3, 0x3b2f24),
      tier(0.17, 0.4, 0.06, 8, 0x0f1a0e, 0x1d2c18), tier(0.135, 0.36, 0.3, 8, 0x111d10, 0x22331b),
      tier(0.1, 0.32, 0.52, 7, 0x13200f, 0x26381d), tier(0.06, 0.26, 0.74, 6, 0x16240f, 0x2b3f20)
    ]);
    const lobe = function (r, x, y, z, sy) { const g = new T.IcosahedronGeometry(r, 0); g.scale(1, sy, 1); g.translate(x, y, z); return painted(g, 0x223112, 0x4b6224, y - r, y + r * 1.4); };
    const birch = merge([trunkGeo(0.014, 0.9, 0x8f8b82),
      lobe(0.13, 0.03, 0.5, 0.02, 1.5), lobe(0.15, -0.05, 0.64, -0.03, 1.4), lobe(0.12, 0.05, 0.8, 0.04, 1.35), lobe(0.08, -0.02, 0.93, 0, 1.5)]);
    const far = tier(0.15, 0.92, 0.08, 6, 0x101b0e, 0x1f2f19);
    const rockG = new T.DodecahedronGeometry(1, 0); rockG.scale(1, 0.62, 0.85); rockG.translate(0, 0.22, 0);
    const rock = painted(rockG, 0x56574f, 0x7b7b72, -0.3, 0.8);
    GEO = { spruce: spruce, birch: birch, far: far, rock: rock };
    return GEO;
  }
  const TREE_MAT = new T.MeshLambertMaterial({ vertexColors: true });

  function quality() {
    const small = Math.min(window.innerWidth, window.innerHeight) < 700, mem = navigator.deviceMemory || 8;
    return small || mem <= 4 ? 0.55 : 1;
  }

  // Plants one region around (cx, cz). `clear(x, z)` > 1 outside the clearing; `road` is a list of [x, z] samples.
  function plant(cx, cz, clear, road, seed) {
    const r = rng(seed), q = quality(), G = treeGeos();
    const near = { spruce: [], birch: [], rock: [] }, mid = { spruce: [], birch: [] }, far = [];
    const grid = {};
    road.forEach(function (p) { const k = Math.floor(p[0] / 40) + ',' + Math.floor(p[1] / 40); (grid[k] = grid[k] || []).push(p); });
    const nearRoad = function (x, z, w) {
      const gx = Math.floor(x / 40), gz = Math.floor(z / 40);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const l = grid[(gx + a) + ',' + (gz + b)];
        if (l) for (let i = 0; i < l.length; i++) if (Math.hypot(l[i][0] - x, l[i][1] - z) < w) return true;
      }
      return false;
    };
    const place = function (step, rIn, rOut, fn) {
      for (let x = cx - rOut; x < cx + rOut; x += step) for (let z = cz - rOut; z < cz + rOut; z += step) {
        const px = x + (r() - 0.5) * step * 0.9, pz = z + (r() - 0.5) * step * 0.9, d = Math.hypot(px - cx, pz - cz);
        if (d < rIn || d >= rOut) continue;
        fn(px, pz, d);
      }
    };
    place(7.5 / Math.sqrt(q), 0, 330, function (x, z, d) {
      const cl = clear(x, z);
      if (cl < 0.97 + r() * 0.12) { if (cl < 0.9 && r() < 0.0045) near.rock.push([x, z, 0.4 + r() * 1.1, r()]); return; }
      const f = land(x, z)[0] * smooth(0.97, 1.25, cl);
      if (r() > f * 0.95 || nearRoad(x, z, 8)) return;
      const edge = cl < 1.35;                       // birch like the light at the forest edge
      const kind = r() < (edge ? 0.22 : 0.07) ? 'birch' : 'spruce', h = kind === 'birch' ? 11 + r() * 8 : 13 + r() * 13;
      const t = [x, z, h, r()];
      (d < 110 ? near : mid)[kind].push(t);                // only trees near the action cast shadows
      if (r() < 0.012) near.rock.push([x, z + 3, 0.5 + r() * 1.3, r()]);
    });
    place(20 / Math.sqrt(q), 330, 1700, function (x, z) {
      if (clear(x, z) < 1.1) return;
      const f = land(x, z)[0];
      if (r() > f * 0.9 || nearRoad(x, z, 10)) return;
      far.push([x, z, 12 + r() * 13, r()]);
    });

    const g = new T.Group(), d = new T.Object3D(), col = new T.Color();
    g.userData.centre = new T.Vector3(cx, 0, cz); g.userData.cull = [];
    // Shadow casters always draw. The rest is split into eight sectors, each culled against the view.
    const inst = function (geo, all, shadow, tint) {
      if (!all.length) return;
      const sectors = shadow ? [all] : [[], [], [], [], [], [], [], []];
      if (!shadow) all.forEach(function (t) { sectors[Math.min(7, Math.floor((Math.atan2(t[1] - cz, t[0] - cx) + Math.PI) / (2 * Math.PI) * 8))].push(t); });
      sectors.forEach(function (list) { if (list.length) instSector(geo, list, shadow, tint); });
    };
    const instSector = function (geo, list, shadow, tint) {
      const m = new T.InstancedMesh(geo, TREE_MAT, list.length);
      list.forEach(function (t, i) {
        const w = 0.85 + t[3] * 0.35;
        d.position.set(t[0], 0, t[1]); d.rotation.set(0, t[3] * 31, 0);
        d.scale.set(t[2] * w, t[2], t[2] * w); d.updateMatrix(); m.setMatrixAt(i, d.matrix);
        const v = tint ? tint(t[3]) : 0.85 + t[3] * 0.3; col.setRGB(v, v * (0.97 + t[3] * 0.06), v); m.setColorAt(i, col);
      });
      m.castShadow = shadow; m.receiveShadow = true; m.frustumCulled = false;
      g.add(m);
      if (!shadow) {
        const c = new T.Vector3();
        list.forEach(function (t) { c.x += t[0]; c.z += t[1]; });
        c.multiplyScalar(1 / list.length); c.y = 12;
        let rad = 0;
        list.forEach(function (t) { rad = Math.max(rad, Math.hypot(t[0] - c.x, t[1] - c.z)); });
        g.userData.cull.push({ m: m, s: new T.Sphere(c, rad + 20) });
      }
    };
    inst(G.spruce, near.spruce, true); inst(G.birch, near.birch, true);
    inst(G.spruce, mid.spruce, false); inst(G.birch, mid.birch, false);
    inst(G.far, far, false);
    if (near.rock.length) {
      const m = new T.InstancedMesh(G.rock, TREE_MAT, near.rock.length);
      near.rock.forEach(function (t, i) {
        d.position.set(t[0], 0, t[1]); d.rotation.set(t[3] * 3, t[3] * 40, 0); d.scale.set(t[2] * 1.3, t[2], t[2]);
        d.updateMatrix(); m.setMatrixAt(i, d.matrix); col.setRGB(0.9 + t[3] * 0.2, 0.9 + t[3] * 0.2, 0.9 + t[3] * 0.2); m.setColorAt(i, col);
      });
      m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; g.add(m);
    }
    return g;
  }

  /* ---------- gravel roads ---------- */
  let gravel = null;
  function gravelTex() {
    if (gravel) return gravel;
    const c = document.createElement('canvas'); c.width = 64; c.height = 256;
    const g = c.getContext('2d'), r = rng(5);
    const stones = new Float32Array(32 * 128);
    for (let i = 0; i < stones.length; i++) stones[i] = r();
    for (let y = 0; y < 256; y++) for (let x = 0; x < 64; x++) {
      const u = x / 63, edge = Math.min(u, 1 - u), a = smooth(0.0, 0.18, edge + (stones[(y >> 1) * 32 + (x >> 1)] - 0.5) * 0.06);
      const rut = Math.exp(-Math.pow((u - 0.3) / 0.06, 2)) + Math.exp(-Math.pow((u - 0.7) / 0.06, 2));
      const v = 112 + stones[(y >> 1) * 32 + (x >> 1)] * 26 + r() * 12 - rut * 14 - (1 - a) * 10;
      g.fillStyle = 'rgba(' + (v | 0) + ',' + ((v * 0.93) | 0) + ',' + ((v * 0.82) | 0) + ',' + (a * 0.96).toFixed(3) + ')';
      g.fillRect(x, y, 1, 1);
    }
    gravel = new T.CanvasTexture(c);
    gravel.wrapT = T.RepeatWrapping; gravel.anisotropy = 4;
    return gravel;
  }
  function roadMesh(pts, width) {
    const curve = new T.CatmullRomCurve3(pts.map(function (p) { return new T.Vector3(p[0], 0, p[1]); }));
    const len = curve.getLength(), n = Math.max(2, Math.round(len / 6)), pos = [], uv = [], idx = [], samples = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n, p = curve.getPointAt(u), t = curve.getTangentAt(u), nx = -t.z, nz = t.x;
      pos.push(p.x + nx * width / 2, 0.05, p.z + nz * width / 2, p.x - nx * width / 2, 0.05, p.z - nz * width / 2);
      uv.push(0, u * len / 14, 1, u * len / 14);
      samples.push([p.x, p.z]);
      if (i) { const a = (i - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const m = new T.Mesh(g, new T.MeshStandardMaterial({ map: gravelTex(), roughness: 1, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }));
    m.receiveShadow = true; m.renderOrder = 1;
    return { mesh: m, samples: samples };
  }

  /* ---------- build ---------- */
  function build(scene) {
    const uniforms = {
      uNoise: { value: noiseTex() },
      uTgt: { value: new T.Vector3(15000 + TGT.x, TGT.z, 0) },
      uGunClear: { value: new T.Vector3(GUN_CLEAR.back, GUN_CLEAR.fwd, GUN_CLEAR.half) },
      uHaze: { value: HAZE }
    };
    scene.background = HAZE;
    scene.fog = new T.FogExp2(HAZE, 1 / 46000);
    const sky = skyDome(); scene.add(sky);
    const groundMesh = ground(uniforms);
    scene.add(groundMesh);
    scene.add(fells());

    // the gun's road: in from behind, through the firing position, out across the meadow and into the trees
    const gunRoad = roadMesh([[-2600, -420], [-1200, -150], [-420, -6], [-140, 0], [0, 0], [140, 0], [330, 26], [560, 150], [900, 420], [1500, 640]], 6);
    scene.add(gunRoad.mesh);
    const plantedGun = plant(0, 0, gunClear, gunRoad.samples, 11);
    scene.add(plantedGun);

    let tgtGroup = null, tgtRoad = null;
    function setTarget(R) {
      const cx = R + TGT.x, cz = TGT.z;
      uniforms.uTgt.value.set(cx, cz, 0);
      if (tgtGroup) scene.remove(tgtGroup);
      if (tgtRoad) { scene.remove(tgtRoad.mesh); tgtRoad.mesh.geometry.dispose(); }
      tgtRoad = roadMesh([[cx - 180, cz - 1700], [cx - 90, cz - 800], [cx - 30, cz - 300], [cx - 8, cz - 110], [cx - 2, cz - 50]], 5);
      scene.add(tgtRoad.mesh);
      tgtGroup = plant(cx, cz, function (x, z) { return Math.hypot((x - cx) / TGT.rx, (z - cz) / TGT.rz); }, tgtRoad.samples, 23 + Math.round(R));
      scene.add(tgtGroup);
    }
    // Each forest draws only when the camera is within a few kilometres of it, and only the sectors in view.
    const frustum = new T.Frustum(), pv = new T.Matrix4(), regions = [];
    const gunTrees = plantedGun;
    regions.push(gunTrees);
    function update(camera) {
      sky.position.copy(camera.position);
      groundMesh.position.set(camera.position.x, 0, camera.position.z);
      camera.updateMatrixWorld(); pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); frustum.setFromProjectionMatrix(pv);
      [gunTrees, tgtGroup].forEach(function (g) {
        if (!g) return;
        g.visible = camera.position.distanceTo(g.userData.centre) < 4000;
        if (g.visible) g.userData.cull.forEach(function (c) { c.m.visible = frustum.intersectsSphere(c.s); });
      });
    }
    return { setTarget: setTarget, update: update };
  }

  window.Scenery = { build: build, SUN: SUN, HAZE: HAZE, land: land, gunClear: gunClear };
})();
