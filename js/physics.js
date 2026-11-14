/* physics.js: every number on the site comes from here. No DOM, so it also runs in Node.

   Models
   - Interior ballistics: lumped-parameter (Resal energy balance, Lagrange pressure gradient,
     Noble-Abel gas, pressure-dependent burn rate). Gives muzzle velocity per charge.
   - Exterior ballistics: 3-D point mass, RK4. ICAO standard atmosphere, G7 drag curve,
     inverse-square gravity over a round Earth, Coriolis force, constant wind.
   - Fire control: for each charge, finds the low and high elevation that hit the target,
     then picks the largest set whose flight times are far enough apart for the loader.
   - Terminal effects: Kinney-Graham blast overpressure, Gurney fragment speed.

   Official inputs (BAE Systems ARCHER brochures 2023, BAE 155 mm ammunition brochure 2026)
   are in GUN, SHELL and OFFICIAL. Anything assumed is marked ASSUMED. */
(function (root) {
  'use strict';

  const G0 = 9.80665, RE = 6371008.8, OMEGA = 7.2921159e-5, DT = 0.1;
  const P_ATM = 101325, C_SOUND = 340.294;
  const rad = function (d) { return d * Math.PI / 180; };
  const deg = function (r) { return r * 180 / Math.PI; };

  /* ---------- data ---------- */
  const GUN = {
    calibre: 0.155,
    barrelCalibres: 52,
    barrelLength: 52 * 0.155,          // 8.06 m
    elevMin: -1, elevMax: 70,          // official
    traverse: 85,                      // official, each side
    magazine: 21,                      // official
    fullModules: 108, halfModules: 18, // official charge magazine
    vehicleMass: 34000,                // official, 6x6
    chamberVolume: 0.023,              // ASSUMED: JBMoU 52-calibre standard, 23 litres
    travel: 6.95,                      // ASSUMED: shot travel, barrel length minus chamber
    boreArea: 0.01916,                 // bore plus rifling grooves, m2
    twistCalibres: 20                  // ASSUMED: NATO standard 1 turn in 20 calibres
  };

  const SHELL = {
    name: 'L15 HE',
    mass: 43.5,                        // official
    length: 0.874,                     // official, with fuze
    fill: 11.3,                        // official, RDX/TNT
    fuzeMass: 1.03,                    // official, L174
    tntFactor: 1.1,                    // ASSUMED: RDX/TNT 60/40 relative to TNT
    gurney: 2700,                      // ASSUMED: Gurney constant for RDX/TNT, m/s
    fragments: 2500,                   // ASSUMED: effective fragment count
    area: Math.PI * 0.155 * 0.155 / 4
  };
  SHELL.caseMass = SHELL.mass - SHELL.fill - SHELL.fuzeMass;
  SHELL.tnt = SHELL.fill * SHELL.tntFactor;

  const CHARGE = {
    moduleMass: 2.5,                   // ASSUMED: kg propellant per full module (not published)
    zones: [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6],
    vTop: 945,                         // ASSUMED: usual JBMoU L/52 top-charge velocity
    pTop: 360e6                        // ASSUMED: peak breech pressure at top charge
  };

  const OFFICIAL = {
    rateBurst: { rounds: 3, seconds: 20 },
    rateMax: 8, rateMaxWeb: 9,
    rateIntensive: { rounds: 21, seconds: 180 },
    rateContinuous: { rounds: 54, seconds: 2100 },
    magazineReload: 300,
    mrsiMax: 6, mrsiText: '4 to 6 rounds depending on range',
    rangeHE: 30000, rangeHEER: 40000, rangeBonus: 35000, rangeExcalibur: 50000,
    intoAction: 20, outOfAction: 20
  };

  /* ---------- interior ballistics ---------- */
  const IB = { F: 1.0e6, kb: 1e-5, alpha: 0.85, theta: -0.15, gamma: 1.25, covol: 1.0e-3, rhoP: 1600, pIgn: 5e6, pStart: 25e6, fric: 1.03 };

  function interior(modules, trace) {
    const C = modules * CHARGE.moduleMass, m = SHELL.mass * IB.fric;
    const A = GUN.boreArea, V0 = GUN.chamberVolume, L = GUN.travel, dt = 1e-5;
    let f = 1, x = 0, v = 0, t = 0, pMax = 0, aMax = 0, started = false, phi = 0, tBurn = 0;
    const tr = trace ? [] : null;
    while (x < L && t < 0.4) {
      phi = (1 - f) * (1 + IB.theta * f);
      const vol = V0 + A * x - C * (1 - phi) / IB.rhoP - C * phi * IB.covol;
      const pMean = IB.pIgn + (IB.F * C * phi - (IB.gamma - 1) * 0.5 * (m + C / 3) * v * v) / vol;
      const pBase = pMean / (1 + C / (3 * m));
      const pBreech = pBase * (1 + C / (2 * m));
      if (pBreech > pMax) pMax = pBreech;
      if (f > 0) { f -= IB.kb * Math.pow(pMean, IB.alpha) * dt; if (f <= 0) { f = 0; tBurn = t; } }
      if (!started && pMean >= IB.pStart) started = true;
      if (started) { const a = A * pBase / m; if (a > aMax) aMax = a; v += a * dt; x += v * dt; }
      if (tr && (tr.length === 0 || t - tr[tr.length - 1][0] >= 2e-4)) tr.push([t, pBreech, v, x]);
      t += dt;
    }
    return { modules: modules, C: C, v: v, pMax: pMax, time: t, burnt: phi, aMax: aMax, trace: tr };
  }

  function fitInterior() {
    // Two unknowns (propellant force F, burn-rate coefficient kb), two targets (vTop, pTop).
    let Flo = 0.5e6, Fhi = 2.0e6;
    for (let i = 0; i < 26; i++) {
      IB.F = (Flo + Fhi) / 2;
      let klo = Math.log(1e-8), khi = Math.log(1e-2);
      for (let k = 0; k < 26; k++) {
        IB.kb = Math.exp((klo + khi) / 2);
        if (interior(6).pMax < CHARGE.pTop) klo = (klo + khi) / 2; else khi = (klo + khi) / 2;
      }
      if (interior(6).v < CHARGE.vTop) Flo = IB.F; else Fhi = IB.F;
    }
  }

  /* ---------- atmosphere and drag ---------- */
  let A_RHO = 1.225, A_SND = C_SOUND;
  function atmos(h) {
    if (h < 0) h = 0;
    const H = RE * h / (RE + h);                 // geopotential altitude
    let T, p;
    if (H <= 11000) { T = 288.15 - 0.0065 * H; p = 101325 * Math.pow(T / 288.15, 5.255877); }
    else if (H <= 20000) { T = 216.65; p = 22632.06 * Math.exp(-(H - 11000) / 6341.62); }
    else { T = 216.65 + 0.001 * (H - 20000); p = 5474.889 * Math.pow(T / 216.65, -34.16319); }
    A_RHO = p / (287.05287 * T);
    A_SND = Math.sqrt(401.874 * T);
  }
  function airAt(h) { atmos(h); return { rho: A_RHO, sound: A_SND }; }

  // G7 reference drag function (long boat-tail projectile), Mach vs Cd
  const G7 = [[0, .1198], [.5, .1194], [.7, .1202], [.75, .1215], [.8, .1242], [.825, .1266], [.85, .1306],
    [.875, .1368], [.9, .1464], [.925, .166], [.95, .2054], [.975, .2993], [1, .3803], [1.025, .4015],
    [1.05, .4043], [1.075, .4034], [1.1, .4014], [1.15, .3955], [1.2, .3884], [1.3, .3732], [1.4, .358],
    [1.5, .344], [1.6, .3315], [1.7, .3209], [1.8, .3117], [1.9, .3042], [2, .298], [2.2, .2864],
    [2.4, .2752], [2.6, .2643], [2.8, .2533], [3, .2424], [3.5, .2165], [4, .194]];
  const LUT = new Float64Array(802);
  (function () {
    let j = 0;
    for (let i = 0; i <= 801; i++) {
      const M = Math.min(i / 200, 4);
      while (j < G7.length - 2 && M > G7[j + 1][0]) j++;
      const a = G7[j], b = G7[j + 1];
      LUT[i] = a[1] + (b[1] - a[1]) * Math.min(1, Math.max(0, (M - a[0]) / (b[0] - a[0])));
    }
  })();
  function cdG7(M) {
    const u = M * 200;
    if (u >= 800) return LUT[800];
    const i = u | 0;
    return LUT[i] + (LUT[i + 1] - LUT[i]) * (u - i);
  }

  /* ---------- exterior ballistics ---------- */
  const CAL = { form: 1.0 };
  const E = { drag: true, cor: true, ox: 0, oy: 0, oz: 0, wx: 0, wz: 0, kdBase: 0, kd: 0 };

  function setEnv(o) {
    const lat = rad(o.lat || 0), az = rad(o.bearing || 0);
    E.cor = o.coriolis !== false;
    E.drag = o.drag !== false;
    E.ox = OMEGA * Math.cos(lat) * Math.cos(az);   // along the line of fire
    E.oy = OMEGA * Math.sin(lat);                  // up
    E.oz = -OMEGA * Math.cos(lat) * Math.sin(az);  // to the right
    const rel = rad((o.windFrom || 0) - (o.bearing || 0));
    E.wx = -(o.wind || 0) * Math.cos(rel);
    E.wz = -(o.wind || 0) * Math.sin(rel);
    E.kdBase = CAL.form * SHELL.area / SHELL.mass;
  }

  let AX = 0, AY = 0, AZ = 0;
  function accel(x, y, z, vx, vy, vz) {
    const ry = y + RE;
    const r2 = x * x + ry * ry + z * z, r = Math.sqrt(r2);
    const gr = -G0 * RE * RE / (r2 * r);
    let ax = gr * x, ay = gr * ry, az = gr * z;
    if (E.drag) {
      atmos(r - RE);
      const ux = vx - E.wx, uz = vz - E.wz;
      const u = Math.sqrt(ux * ux + vy * vy + uz * uz);
      const k = 0.5 * A_RHO * cdG7(u / A_SND) * E.kd * u;
      ax -= k * ux; ay -= k * vy; az -= k * uz;
    }
    if (E.cor) {
      ax -= 2 * (E.oy * vz - E.oz * vy);
      ay -= 2 * (E.oz * vx - E.ox * vz);
      az -= 2 * (E.ox * vy - E.oy * vx);
    }
    AX = ax; AY = ay; AZ = az;
  }

  // Fly one shell. th = elevation, psi = azimuth offset to the right (radians).
  // Returns impact point as ground distance downrange (sx) and to the right (sz).
  function fly(v0, th, psi, rec, dragScale) {
    E.kd = E.kdBase * (dragScale || 1);
    const ct = Math.cos(th), h2 = DT / 2, h6 = DT / 6;
    let x = 0, y = 0, z = 0, vx = v0 * ct * Math.cos(psi), vy = v0 * Math.sin(th), vz = v0 * ct * Math.sin(psi);
    let t = 0, apex = 0, h = 0;
    const pts = rec ? [0, 0, 0, v0] : null;
    for (let i = 0; i < 6000; i++) {
      const px = x, py = y, pz = z, pvx = vx, pvy = vy, pvz = vz, ph = h;
      accel(x, y, z, vx, vy, vz);
      const k1x = AX, k1y = AY, k1z = AZ;
      const v2x = vx + k1x * h2, v2y = vy + k1y * h2, v2z = vz + k1z * h2;
      accel(x + vx * h2, y + vy * h2, z + vz * h2, v2x, v2y, v2z);
      const k2x = AX, k2y = AY, k2z = AZ;
      const v3x = vx + k2x * h2, v3y = vy + k2y * h2, v3z = vz + k2z * h2;
      accel(x + v2x * h2, y + v2y * h2, z + v2z * h2, v3x, v3y, v3z);
      const k3x = AX, k3y = AY, k3z = AZ;
      const v4x = vx + k3x * DT, v4y = vy + k3y * DT, v4z = vz + k3z * DT;
      accel(x + v3x * DT, y + v3y * DT, z + v3z * DT, v4x, v4y, v4z);
      x += h6 * (vx + 2 * v2x + 2 * v3x + v4x);
      y += h6 * (vy + 2 * v2y + 2 * v3y + v4y);
      z += h6 * (vz + 2 * v2z + 2 * v3z + v4z);
      vx += h6 * (k1x + 2 * k2x + 2 * k3x + AX);
      vy += h6 * (k1y + 2 * k2y + 2 * k3y + AY);
      vz += h6 * (k1z + 2 * k2z + 2 * k3z + AZ);
      const ry = y + RE;
      h = Math.sqrt(x * x + ry * ry + z * z) - RE;
      if (h < 0) {
        const f = ph / (ph - h);
        x = px + f * (x - px); y = py + f * (y - py); z = pz + f * (z - pz);
        vx = pvx + f * (vx - pvx); vy = pvy + f * (vy - pvy); vz = pvz + f * (vz - pvz);
        t += f * DT;
        const yy = y + RE, rh = Math.sqrt(x * x + z * z), rr = Math.sqrt(x * x + yy * yy + z * z);
        const s = RE * Math.atan2(rh, yy), k = rh > 1e-9 ? s / rh : 1;
        const v = Math.sqrt(vx * vx + vy * vy + vz * vz);
        const vUp = (vx * x + vy * yy + vz * z) / rr;
        if (rec) pts.push(x * k, 0, z * k, v);
        return { sx: x * k, sz: z * k, T: t, apex: apex, vImp: v, angImp: Math.asin(Math.min(1, Math.max(-1, -vUp / v))), pts: pts };
      }
      t += DT;
      if (h > apex) apex = h;
      if (rec) {
        const rh = Math.sqrt(x * x + z * z), s = RE * Math.atan2(rh, ry), k = rh > 1e-9 ? s / rh : 1;
        pts.push(x * k, h, z * k, Math.sqrt(vx * vx + vy * vy + vz * vz));
      }
    }
    return { sx: x, sz: z, T: t, apex: apex, vImp: 0, angImp: 0, pts: pts };
  }

  function downrange(v0, th) { return fly(v0, th, 0, false).sx; }

  // Elevation giving the longest range for this muzzle velocity (golden-section search).
  function maxRange(v0) {
    let a = rad(15), b = rad(62);
    const g = 0.6180339887;
    let c = b - g * (b - a), d = a + g * (b - a), fc = downrange(v0, c), fd = downrange(v0, d);
    for (let i = 0; i < 15; i++) {
      if (fc > fd) { b = d; d = c; fd = fc; c = b - g * (b - a); fc = downrange(v0, c); }
      else { a = c; c = d; fc = fd; d = a + g * (b - a); fd = downrange(v0, d); }
    }
    const th = (a + b) / 2;
    return { th: th, R: downrange(v0, th) };
  }

  // Find elevation + azimuth that land exactly on the target for one muzzle velocity.
  function solve(v0, R, lo, hi, rising) {
    for (let i = 0; i < 13; i++) {
      const mid = (lo + hi) / 2, over = downrange(v0, mid) > R;
      if (over === rising) hi = mid; else lo = mid;
    }
    let th = (lo + hi) / 2, psi = 0;
    const r0 = fly(v0, th, psi, false);
    psi -= Math.atan2(r0.sz, r0.sx);
    return refine(v0, th, psi, R, 0);
  }
  // Newton steps on elevation and azimuth until the shell lands on (X, Z).
  function refine(v0, th, psi, X, Z) {
    let r0;
    for (let k = 0; k < 5; k++) {
      r0 = fly(v0, th, psi, false);
      const ex = r0.sx - X, ez = r0.sz - Z;
      if (Math.abs(ex) < 0.01 && Math.abs(ez) < 0.01) break;
      const d = 2e-4;
      const r1 = fly(v0, th + d, psi, false), r2 = fly(v0, th, psi + d, false);
      const a = (r1.sx - r0.sx) / d, b = (r2.sx - r0.sx) / d, c = (r1.sz - r0.sz) / d, e = (r2.sz - r0.sz) / d;
      const det = a * e - b * c;
      if (Math.abs(det) < 1e-6) break;
      let dth = -(ex * e - b * ez) / det;
      const dpsi = -(a * ez - c * ex) / det;
      dth = Math.max(-rad(0.25), Math.min(rad(0.25), dth));
      th += dth; psi += dpsi;
    }
    return { th: th, psi: psi };
  }

  let ZONES = null;      // interior-ballistics result per charge
  let READY = false;
  function calibrate() {
    if (READY) return;
    fitInterior();
    ZONES = CHARGE.zones.map(function (z) { return interior(z); });
    // Drag form factor: scale G7 so the top charge reaches BAE's 30 km in still standard air.
    setEnv({ lat: 0, bearing: 0, wind: 0, windFrom: 0, coriolis: false });
    const vTop = ZONES[ZONES.length - 1].v;
    let lo = 0.5, hi = 2.0;
    for (let i = 0; i < 20; i++) {
      CAL.form = (lo + hi) / 2;
      E.kdBase = CAL.form * SHELL.area / SHELL.mass;
      if (maxRange(vTop).R > OFFICIAL.rangeHE) lo = CAL.form; else hi = CAL.form;
    }
    READY = true;
  }

  // Aim points relative to the battery centre (x downrange, z right), one per round: an open sheaf
  // that spreads the rounds over the position instead of putting them all in one hole.
  const SHEAF = [
    [[0, 0]],
    [[-12, 0], [10, 0]],
    [[-12, -16], [-12, 16], [10, 0]],
    [[-12, -18], [-12, 18], [10, -18], [10, 18]],
    [[-12, -18], [-12, 18], [10, -18], [10, 18], [0, 0]],
    [[-12, -18], [-12, 0], [-12, 18], [10, -18], [10, 0], [10, 18]]
  ];
  function randn() { return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random()); }
  const SCATTER = { v: 0.0015, drag: 0.005, elev: 0.0003, az: 0.001 };   // ASSUMED 1-sigma round-to-round

  /* ---------- fire control ---------- */
  // o: { R (m), rounds, cycle (s), mode 'mrsi'|'normal', sheaf 'open'|'point', scatter (bool),
  //      lat, bearing, wind, windFrom, coriolis (bool) }
  function plan(o) {
    calibrate();
    setEnv(o);
    const R = o.R, cands = [], zoneInfo = [];
    const thMaxLim = rad(GUN.elevMax);

    ZONES.forEach(function (zn) {
      const mr = maxRange(zn.v);
      const info = { zone: zn.modules, v0: zn.v, pMax: zn.pMax, maxRange: mr.R, bestElev: deg(mr.th), reach: mr.R >= R, low: false, high: false };
      zoneInfo.push(info);
      if (!info.reach) return;
      const add = function (branch, s) {
        const r = fly(zn.v, s.th, s.psi, false);
        if (Math.abs(r.sx - R) > 2 || Math.abs(r.sz) > 2) return;
        if (deg(s.th) < GUN.elevMin || deg(s.th) > GUN.elevMax + 1e-6) return;
        cands.push({ zone: zn.modules, v0: zn.v, th: s.th, psi: s.psi, T: r.T, branch: branch });
        info[branch] = true;
      };
      add('low', solve(zn.v, R, rad(0.3), mr.th, true));
      if (downrange(zn.v, thMaxLim) <= R) add('high', solve(zn.v, R, mr.th, thMaxLim, false));
    });

    if (!cands.length) {
      return { ok: false, reason: 'Out of range: no charge reaches ' + (R / 1000).toFixed(1) + ' km.', zones: zoneInfo, env: o };
    }

    let picks, limited = false, chainMax;
    cands.sort(function (a, b) { return a.T - b.T; });
    // Longest chain of solutions whose flight times differ by at least one loader cycle.
    const chain = [cands[0]];
    for (let i = 1; i < cands.length; i++) {
      if (cands[i].T - chain[chain.length - 1].T >= o.cycle - 1e-9) chain.push(cands[i]);
    }
    chainMax = Math.min(chain.length, OFFICIAL.mrsiMax);
    if (o.mode === 'normal') {
      // Ordinary fire: lowest charge with 5 % range in hand, low angle, repeated.
      let pick = null;
      for (let i = 0; i < zoneInfo.length && !pick; i++) {
        if (zoneInfo[i].maxRange >= R * 1.05) pick = cands.filter(function (c) { return c.zone === zoneInfo[i].zone && c.branch === 'low'; })[0];
      }
      if (!pick) pick = cands[0];
      picks = [];
      for (let i = 0; i < o.rounds; i++) picks.push(pick);
    } else {
      picks = chain.slice(0, Math.min(o.rounds, chainMax));
      limited = picks.length < o.rounds;
      picks.sort(function (a, b) { return b.T - a.T; });
    }

    // each round re-solved for its own aim point, then timed so all arrive together,
    // never firing sooner than one loader cycle after the last
    const aims = o.sheaf === 'point' ? null : SHEAF[picks.length - 1];
    const sols = picks.map(function (c, i) {
      const ax = R + (aims ? aims[i][0] : 0), az = aims ? aims[i][1] : 0;
      const q = aims ? refine(c.v0, c.th, c.psi, ax, az) : { th: c.th, psi: c.psi };
      return { th: q.th, psi: q.psi, ax: ax, az: az, T: aims ? fly(c.v0, q.th, q.psi, false).T : c.T };
    });
    const Tlong = Math.max.apply(null, sols.map(function (q) { return q.T; }));
    let prevFire = -Infinity;
    const shells = picks.map(function (c, i) {
      const q = sols[i];
      const fireAt = o.mode === 'normal' ? i * o.cycle : Math.max(Tlong - q.T, prevFire + o.cycle);
      prevFire = fireAt;
      let v = c.v0, th = q.th, psi = q.psi, ds = 1;
      if (o.scatter) {
        v *= 1 + SCATTER.v * randn(); ds = 1 + SCATTER.drag * randn();
        th += SCATTER.elev * randn(); psi += SCATTER.az * randn();
      }
      const r = fly(v, th, psi, true, ds);
      atmos(0);
      return {
        i: i, zone: c.zone, full: Math.floor(c.zone), half: c.zone % 1 ? 1 : 0, branch: c.branch,
        v0: c.v0, th: q.th, thDeg: deg(q.th), mils: q.th * 6400 / (2 * Math.PI), psi: q.psi, psiMils: q.psi * 6400 / (2 * Math.PI),
        T: r.T, Tnom: q.T, aimX: q.ax, aimZ: q.az, apex: r.apex, vImp: r.vImp, machImp: r.vImp / C_SOUND, angImpDeg: deg(r.angImp),
        keMuzzle: 0.5 * SHELL.mass * c.v0 * c.v0, keImpact: 0.5 * SHELL.mass * r.vImp * r.vImp,
        pts: new Float32Array(r.pts), n: r.pts.length / 4,
        fireAt: fireAt, impactAt: fireAt + r.T, impactX: r.sx, impactZ: r.sz,
        missX: r.sx - q.ax, missZ: r.sz - q.az, miss: Math.hypot(r.sx - q.ax, r.sz - q.az)
      };
    });
    shells.forEach(function (s, i) { s.gap = i ? s.fireAt - shells[i - 1].fireAt : 0; });

    let first = Infinity, last = -Infinity, maxMiss = 0, minGap = Infinity, apex = 0, lastFire = 0;
    let nFull = 0, nHalf = 0;
    shells.forEach(function (s, i) {
      first = Math.min(first, s.impactAt); last = Math.max(last, s.impactAt);
      maxMiss = Math.max(maxMiss, s.miss); apex = Math.max(apex, s.apex); lastFire = Math.max(lastFire, s.fireAt);
      if (i) minGap = Math.min(minGap, s.gap);
      nFull += s.full; nHalf += s.half;
    });
    return {
      ok: true, env: o, R: R, shells: shells, zones: zoneInfo, candidates: cands.length,
      limited: limited, requested: o.rounds, chainMax: chainMax, sheaf: !!aims,
      firstImpact: first, lastImpact: last, spreadT: last - first, maxMiss: maxMiss,
      minGap: shells.length > 1 ? minGap : null, lastFire: lastFire, apex: apex,
      modulesUsed: { full: nFull, half: nHalf },
      tStart: -4, tEnd: last + 14
    };
  }

  /* ---------- terminal effects ---------- */
  // Kinney-Graham peak overpressure (Pa) at scaled distance Z = r / W^(1/3), TNT in kg.
  function overpressure(r, W) {
    const Z = r / Math.cbrt(W);
    return P_ATM * 808 * (1 + (Z / 4.5) * (Z / 4.5)) /
      (Math.sqrt(1 + (Z / 0.048) * (Z / 0.048)) * Math.sqrt(1 + (Z / 0.32) * (Z / 0.32)) * Math.sqrt(1 + (Z / 1.35) * (Z / 1.35)));
  }
  function blastRadius(p, W) {
    let lo = 0.05, hi = 5000;
    for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (overpressure(mid, W) > p) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }
  // Shock-front speed from the Rankine-Hugoniot relation for air.
  function shockSpeed(dp) { return C_SOUND * Math.sqrt(1 + 6 * dp / (7 * P_ATM)); }

  function effects() {
    const W = SHELL.tnt, Ws = 1.8 * W;           // surface burst reflects: about 1.8x the charge
    const fragV = SHELL.gurney / Math.sqrt(SHELL.caseMass / SHELL.fill + 0.5);
    return {
      tnt: W, tntSurface: Ws, energy: W * 4.184e6,
      fireballRadius: 3.5 * Math.cbrt(W) / 2,       // rule of thumb, D = 3.5 W^(1/3)
      craterDiameter: 0.8 * Math.cbrt(W),           // rule of thumb, surface burst on soil
      r100: blastRadius(100e3, Ws), r35: blastRadius(35e3, Ws), r7: blastRadius(7e3, Ws),
      fragSpeed: fragV, fragEnergy1g: 0.5 * 0.001 * fragV * fragV,
      lethalRadius: 50                              // published rule of thumb for 155 mm HE
    };
  }
  // Blast pressure and expected fragment hits on something `area` m2 at distance r from one burst.
  function damageAt(r, area) {
    r = Math.max(r, 0.5);
    return { dp: overpressure(r, 1.8 * SHELL.tnt), hits: SHELL.fragments * area / (4 * Math.PI * r * r) };
  }

  function gunFacts() {
    calibrate();
    const top = ZONES[ZONES.length - 1];
    return {
      spinRate: top.v / (GUN.twistCalibres * GUN.calibre),
      recoilImpulse: SHELL.mass * top.v + 1400 * top.C,
      peakG: top.aMax / G0, barrelTime: top.time, pTop: top.pMax,
      force: IB.F, form: CAL.form,
      efficiency: 0.5 * SHELL.mass * top.v * top.v / (IB.F * top.C / (IB.gamma - 1))
    };
  }

  const api = {
    DT: DT, G0: G0, C_SOUND: C_SOUND, GUN: GUN, SHELL: SHELL, CHARGE: CHARGE, OFFICIAL: OFFICIAL, SCATTER: SCATTER, IB: IB, CAL: CAL,
    rad: rad, deg: deg, calibrate: calibrate, zones: function () { calibrate(); return ZONES; },
    interior: interior, plan: plan, fly: fly, setEnv: setEnv, maxRange: maxRange, airAt: airAt,
    overpressure: overpressure, blastRadius: blastRadius, shockSpeed: shockSpeed, effects: effects, damageAt: damageAt, gunFacts: gunFacts
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Ballistics = api;
})(typeof window !== 'undefined' ? window : globalThis);
