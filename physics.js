/* Ballistics engine for the Archer MRSI demo.
   Flat earth, no wind, point-mass shell with optional air drag.
   For every shell we solve TWO unknowns (barrel elevation + muzzle speed)
   against TWO constraints (land at range R, land at a chosen moment). */
(function (root) {
  'use strict';

  const G = 9.80665;
  const DT = 0.1;                                   // integrator step, seconds
  const SHELL = { mass: 43.5, diameter: 0.155, vmax: 945, maxElev: 70 };
  const AREA = Math.PI * Math.pow(SHELL.diameter / 2, 2);
  const FORM = 0.82;                                // drag calibration factor

  // Drag coefficient vs Mach (typical long-range artillery shell shape)
  const CD = [[0, 0.12], [0.8, 0.14], [1.0, 0.30], [1.2, 0.38], [1.6, 0.34], [2.2, 0.28], [3.0, 0.24]];
  function cd(m) {
    if (m <= CD[0][0]) return CD[0][1];
    for (let i = 1; i < CD.length; i++) {
      if (m <= CD[i][0]) {
        const a = CD[i - 1], b = CD[i];
        return a[1] + (b[1] - a[1]) * (m - a[0]) / (b[0] - a[0]);
      }
    }
    return CD[CD.length - 1][1];
  }

  let AX = 0, AY = -G;
  function accel(y, vx, vy, drag) {
    if (!drag) { AX = 0; AY = -G; return; }
    const h = y > 0 ? y : 0;
    const v = Math.sqrt(vx * vx + vy * vy);
    const sound = 340.3 - 0.00405 * Math.min(h, 11000);
    const rho = 1.225 * Math.exp(-h / 8400);
    const k = 0.5 * rho * cd(v / sound) * FORM * AREA / SHELL.mass * v;
    AX = -k * vx;
    AY = -G - k * vy;
  }

  function step(s, dt, drag) {
    const x = s[0], y = s[1], vx = s[2], vy = s[3], h = dt / 2;
    accel(y, vx, vy, drag);
    const a1x = AX, a1y = AY;
    accel(y + vy * h, vx + a1x * h, vy + a1y * h, drag);
    const v2x = vx + a1x * h, v2y = vy + a1y * h, a2x = AX, a2y = AY;
    accel(y + v2y * h, vx + a2x * h, vy + a2y * h, drag);
    const v3x = vx + a2x * h, v3y = vy + a2y * h, a3x = AX, a3y = AY;
    accel(y + v3y * dt, vx + a3x * dt, vy + a3y * dt, drag);
    const v4x = vx + a3x * dt, v4y = vy + a3y * dt, a4x = AX, a4y = AY;
    s[0] = x + dt / 6 * (vx + 2 * v2x + 2 * v3x + v4x);
    s[1] = y + dt / 6 * (vy + 2 * v2y + 2 * v3y + v4y);
    s[2] = vx + dt / 6 * (a1x + 2 * a2x + 2 * a3x + a4x);
    s[3] = vy + dt / 6 * (a1y + 2 * a2y + 2 * a3y + a4y);
  }

  // Fly one shell from the gun until it returns to ground level.
  function simulate(v0, th, drag, record) {
    const s = [0, 0, v0 * Math.cos(th), v0 * Math.sin(th)];
    let t = 0, apex = 0;
    const pts = record ? [[0, 0, 0]] : null;
    for (let n = 0; n < 4000; n++) {
      const px = s[0], py = s[1], pvx = s[2], pvy = s[3];
      step(s, DT, drag);
      if (s[1] < 0) {
        const f = py / (py - s[1]);
        const x = px + f * (s[0] - px);
        const vx = pvx + f * (s[2] - pvx), vy = pvy + f * (s[3] - pvy);
        t += f * DT;
        if (record) pts.push([x, 0, t]);
        return { range: x, T: t, apex: apex, vImp: Math.sqrt(vx * vx + vy * vy), angImp: Math.atan2(-vy, vx), pts: pts };
      }
      t += DT;
      if (s[1] > apex) apex = s[1];
      if (record) pts.push([s[0], s[1], t]);
    }
    return { range: s[0], T: t, apex: apex, vImp: 0, angImp: 0, pts: pts };
  }

  // Muzzle speed that makes a shell fired at elevation th land at range R.
  function solveV(th, R, drag, iters) {
    if (simulate(SHELL.vmax, th, drag, false).range < R) return null;
    let lo = 20, hi = SHELL.vmax;
    for (let i = 0; i < (iters || 24); i++) {
      const mid = (lo + hi) / 2;
      if (simulate(mid, th, drag, false).range < R) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  const rad = function (d) { return d * Math.PI / 180; };
  const deg = function (r) { return r * 180 / Math.PI; };
  function randn() {
    return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  }

  function build(base, i, fireAt, error, drag, R) {
    let v = base.v0, th = base.th;
    if (error) {                                    // small, illustrative scatter
      v *= 1 + 0.0006 * randn();
      th += rad(0.015) * randn();
    }
    const r = simulate(v, th, drag, true);
    return {
      i: i, fireAt: fireAt, th: base.th, thDeg: deg(base.th), v0: base.v0,
      T: r.T, apex: r.apex, vImp: r.vImp, angImpDeg: deg(r.angImp),
      pts: r.pts, impactX: r.range, miss: r.range - R, impactAt: fireAt + r.T
    };
  }

  // o: { R (km), N, interval (s), mode 'mrsi'|'normal', drag, error }
  function plan(o) {
    const R = o.R * 1000, N = o.N, drag = o.drag;

    // First shell: the steepest lob the barrel can manage (it flies longest).
    let th1 = rad(SHELL.maxElev), v1 = null;
    for (; th1 > rad(5); th1 -= rad(1)) {
      v1 = solveV(th1, R, drag);
      if (v1 != null) break;
    }
    if (v1 == null) return { ok: false, reason: 'That target is out of reach.' };

    const T1 = simulate(v1, th1, drag, false).T;
    const bases = [{ th: th1, v0: v1 }];
    let limited = false;

    if (o.mode === 'normal') {
      for (let i = 1; i < N; i++) bases.push({ th: th1, v0: v1 });
    } else {
      // Flattest elevation that can still reach R at full charge.
      let good = th1, bad = null;
      for (let th = th1 - rad(1); th > rad(3); th -= rad(1)) {
        if (simulate(SHELL.vmax, th, drag, false).range < R) { bad = th; break; }
        good = th;
      }
      if (bad != null) {
        for (let k = 0; k < 8; k++) {
          const mid = (good + bad) / 2;
          if (simulate(SHELL.vmax, mid, drag, false).range < R) bad = mid; else good = mid;
        }
      }
      const thMin = good;
      const vMin = solveV(thMin, R, drag, 16);
      const Tmin = vMin == null ? Infinity : simulate(vMin, thMin, drag, false).T;

      let hiLimit = th1;
      for (let i = 1; i < N; i++) {
        const want = T1 - i * o.interval;           // later shell, shorter flight
        if (want < Tmin) { limited = true; break; }
        let lo = thMin, hi = hiLimit;
        for (let k = 0; k < 14; k++) {
          const mid = (lo + hi) / 2;
          const v = solveV(mid, R, drag, 16);
          const T = v == null ? 0 : simulate(v, mid, drag, false).T;
          if (T > want) hi = mid; else lo = mid;
        }
        const th = (lo + hi) / 2;
        const v = solveV(th, R, drag);
        if (v == null) { limited = true; break; }
        bases.push({ th: th, v0: v });
        hiLimit = th;
      }
    }

    const shells = bases.map(function (b, i) { return build(b, i, i * o.interval, o.error, drag, R); });
    let first = Infinity, last = -Infinity, xmin = Infinity, xmax = -Infinity;
    shells.forEach(function (s) {
      first = Math.min(first, s.impactAt); last = Math.max(last, s.impactAt);
      xmin = Math.min(xmin, s.impactX); xmax = Math.max(xmax, s.impactX);
    });
    return {
      ok: true, shells: shells, limited: limited, requested: N,
      firstImpact: first, lastImpact: last, spreadT: last - first, spreadX: xmax - xmin,
      Tend: last + 4
    };
  }

  const api = { plan: plan, simulate: simulate, solveV: solveV, SHELL: SHELL, DT: DT, rad: rad, deg: deg };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Ballistics = api;
})(typeof window !== 'undefined' ? window : globalThis);
