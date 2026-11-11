(function () {
  'use strict';
  const B = window.Ballistics;
  const $ = function (id) { return document.getElementById(id); };
  const COLORS = ['#ffd166', '#ef8354', '#e56b9a', '#a78bfa', '#4cc9f0', '#7ee08a'];

  const canvas = $('stage'), ctx = canvas.getContext('2d');
  const tl = $('timeline'), tctx = tl.getContext('2d');
  const S = { t: 0, playing: true, speed: 5, res: null, opt: null, W: 0, H: 0, v: null, tw: 0, th: 0 };

  /* ---------- inputs ---------- */
  function readOpts() {
    return {
      R: +$('range').value,
      N: +$('count').value,
      interval: +$('interval').value,
      mode: document.querySelector('input[name=mode]:checked').value,
      drag: $('drag').checked,
      error: $('error').checked
    };
  }
  function labels() {
    $('rangeVal').textContent = (+$('range').value).toFixed(1) + ' km';
    $('countVal').textContent = $('count').value;
    $('intervalVal').textContent = (+$('interval').value).toFixed(1) + ' s';
    $('reroll').disabled = !$('error').checked;
    $('interval').disabled = false;
  }

  let timer = 0;
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(recompute, ms == null ? 160 : ms); }

  function recompute() {
    S.opt = readOpts();
    S.res = B.plan(S.opt);
    S.t = 0;
    S.playing = true;
    $('play').textContent = 'Pause';
    sizeAll();
    fillTable();
    $('banner').hidden = true;
  }

  /* ---------- sizing ---------- */
  function fit(cv, w, h) {
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    cv.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function sizeAll() {
    const r = canvas.getBoundingClientRect();
    S.W = r.width; S.H = r.height;
    fit(canvas, S.W, S.H);
    const n = S.res && S.res.ok ? S.res.shells.length : 3;
    tl.style.height = (40 + n * 24) + 'px';
    const q = tl.getBoundingClientRect();
    S.tw = q.width; S.th = q.height;
    fit(tl, S.tw, S.th);
    computeView();
  }
  function computeView() {
    const r = S.res;
    if (!r || !r.ok) { S.v = null; return; }
    const padL = 60, padR = 60, padT = 44, padB = 58;
    const Rm = S.opt.R * 1000;
    let apex = 0;
    r.shells.forEach(function (s) { apex = Math.max(apex, s.apex); });
    const sc = Math.min((S.W - padL - padR) / Rm, (S.H - padT - padB) / (apex * 1.06));
    S.v = { sc: sc, x0: padL + ((S.W - padL - padR) - Rm * sc) / 2, gy: S.H - padB, Rm: Rm, padT: padT };
  }

  /* ---------- helpers ---------- */
  function posAt(s, t) {
    const tau = t - s.fireAt;
    if (tau < 0) return null;
    const p = s.pts;
    if (tau >= s.T) return { x: p[p.length - 1][0], y: 0, k: p.length - 1, f: 0, done: true };
    const k = Math.min(Math.floor(tau / B.DT), p.length - 2);
    const a = p[k], b = p[k + 1];
    const f = (tau - a[2]) / (b[2] - a[2]);
    return { x: a[0] + f * (b[0] - a[0]), y: a[1] + f * (b[1] - a[1]), k: k, f: f, done: false };
  }
  function barrelAngle(t) {
    const sh = S.res.shells;
    let k = 0;
    while (k + 1 < sh.length && sh[k + 1].fireAt <= t) k++;
    const a = sh[k], b = sh[k + 1];
    if (!b) return a.th;
    const u = Math.min(1, Math.max(0, (t - a.fireAt) / ((b.fireAt - a.fireAt) * 0.75)));
    return a.th + (b.th - a.th) * (u * u * (3 - 2 * u));
  }
  function niceStep(pxPerKm) {
    const steps = [1, 2, 5, 10, 20];
    for (let i = 0; i < steps.length; i++) if (steps[i] * pxPerKm >= 70) return steps[i];
    return 20;
  }

  /* ---------- drawing: main stage ---------- */
  function draw() {
    ctx.clearRect(0, 0, S.W, S.H);
    const g = ctx.createLinearGradient(0, 0, 0, S.H);
    g.addColorStop(0, '#06111d'); g.addColorStop(1, '#17405e');
    ctx.fillStyle = g; ctx.fillRect(0, 0, S.W, S.H);
    const r = S.res, v = S.v;
    if (!r || !r.ok || !v) {
      ctx.fillStyle = '#e8eff6'; ctx.font = '16px system-ui'; ctx.textAlign = 'center';
      ctx.fillText(r && r.reason ? r.reason : 'Calculating...', S.W / 2, S.H / 2);
      return;
    }
    const X = function (m) { return v.x0 + m * v.sc; };
    const Y = function (m) { return v.gy - m * v.sc; };
    const t = S.t;

    // grid
    const step = niceStep(v.sc * 1000);
    ctx.font = '11px system-ui'; ctx.lineWidth = 1;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let a = step; Y(a * 1000) > v.padT - 10; a += step) {
      const y = Math.round(Y(a * 1000)) + 0.5;
      ctx.strokeStyle = 'rgba(148,168,187,0.13)';
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(S.W, y); ctx.stroke();
      ctx.fillStyle = 'rgba(148,168,187,0.7)';
      ctx.fillText(a + ' km up', S.W - 8, y - 8);
    }

    // ground
    const gg = ctx.createLinearGradient(0, v.gy, 0, S.H);
    gg.addColorStop(0, '#22301f'); gg.addColorStop(1, '#121a12');
    ctx.fillStyle = gg; ctx.fillRect(0, v.gy, S.W, S.H - v.gy);
    ctx.strokeStyle = '#4b6b3f'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, v.gy); ctx.lineTo(S.W, v.gy); ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (let d = 0; d * 1000 <= v.Rm + 1; d += step) {
      const x = X(d * 1000);
      ctx.strokeStyle = 'rgba(148,168,187,0.5)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, v.gy); ctx.lineTo(x, v.gy + 6); ctx.stroke();
      ctx.fillStyle = 'rgba(148,168,187,0.85)';
      ctx.fillText(d + ' km', x, v.gy + 9);
    }

    // planned paths
    if ($('paths').checked) {
      ctx.setLineDash([5, 6]); ctx.lineWidth = 1;
      r.shells.forEach(function (s, i) {
        ctx.strokeStyle = COLORS[i % 6]; ctx.globalAlpha = 0.28;
        ctx.beginPath();
        s.pts.forEach(function (p, k) { k ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1])); });
        ctx.stroke();
      });
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    }

    drawTarget(X(v.Rm), v.gy);

    // scorch marks and impact bursts
    r.shells.forEach(function (s, i) {
      const u = (t - s.impactAt) / 2.4;
      if (u < 0) return;
      const x = X(s.impactX), col = COLORS[i % 6];
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.beginPath(); ctx.ellipse(x, v.gy + 1, 5, 2, 0, 0, 7); ctx.fill();
      if (u < 1) {
        ctx.globalAlpha = (1 - u) * 0.9; ctx.strokeStyle = col; ctx.lineWidth = 2.5 * (1 - u) + 0.5;
        ctx.beginPath(); ctx.ellipse(x, v.gy, 6 + 46 * u, 3 + 18 * u, 0, 0, 7); ctx.stroke();
        const fl = ctx.createRadialGradient(x, v.gy - 6, 0, x, v.gy - 6, 26 * (1 - u * 0.5));
        fl.addColorStop(0, 'rgba(255,245,200,' + (0.95 * (1 - u)) + ')');
        fl.addColorStop(1, 'rgba(255,140,40,0)');
        ctx.globalAlpha = 1; ctx.fillStyle = fl;
        ctx.beginPath(); ctx.arc(x, v.gy - 6, 26, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
    });

    // shells and trails
    let air = 0, hit = 0;
    r.shells.forEach(function (s, i) {
      const col = COLORS[i % 6];
      const p = posAt(s, t);
      if (!p) return;
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.globalAlpha = p.done ? 0.4 : 0.9;
      ctx.beginPath();
      for (let k = 0; k <= p.k && k < s.pts.length; k++) {
        const q = s.pts[k]; k ? ctx.lineTo(X(q[0]), Y(q[1])) : ctx.moveTo(X(q[0]), Y(q[1]));
      }
      if (!p.done) ctx.lineTo(X(p.x), Y(p.y));
      ctx.stroke(); ctx.globalAlpha = 1;
      if (p.done) { hit++; return; }
      air++;
      ctx.save();
      ctx.shadowColor = col; ctx.shadowBlur = 14; ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), 3.6, 0, 7); ctx.fill();
      ctx.restore();
      ctx.fillStyle = col; ctx.font = '600 12px system-ui'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
      ctx.fillText(String(i + 1), X(p.x) + 7, Y(p.y) - 5);
    });

    drawGun(X(0), v.gy, t);

    $('hudT').textContent = 'T+ ' + t.toFixed(1) + ' s';
    $('hudAir').textContent = air;
    $('hudHit').textContent = hit + ' / ' + r.shells.length;
    if (t >= r.lastImpact && $('banner').hidden) showBanner();
    drawTimeline();
  }

  function drawTarget(x, gy) {
    ctx.save();
    ctx.fillStyle = '#3b4a35'; ctx.fillRect(x - 15, gy - 9, 30, 9);
    ctx.fillStyle = '#4a5c42'; ctx.fillRect(x - 7, gy - 15, 14, 6);
    ctx.fillStyle = '#e5534b'; ctx.fillRect(x + 12, gy - 34, 2, 25);
    ctx.beginPath(); ctx.moveTo(x + 14, gy - 34); ctx.lineTo(x + 28, gy - 29); ctx.lineTo(x + 14, gy - 24); ctx.fill();
    ctx.strokeStyle = '#e5534b'; ctx.lineWidth = 1.5;
    [30, 20, 10].forEach(function (rx) {
      ctx.beginPath(); ctx.ellipse(x, gy + 1, rx, rx * 0.22, 0, 0, 7); ctx.stroke();
    });
    ctx.fillStyle = '#e8eff6'; ctx.font = '600 12px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText('Target', x, gy - 38);
    ctx.restore();
  }

  function drawGun(x, gy, t) {
    const a = barrelAngle(t), r = S.res;
    ctx.save();
    ctx.translate(x, gy);
    ctx.fillStyle = '#0d1319';
    [-22, -8, 12, 24].forEach(function (wx) { ctx.beginPath(); ctx.arc(wx, -6, 6, 0, 7); ctx.fill(); });
    ctx.fillStyle = '#6f7f55'; ctx.fillRect(-30, -17, 62, 9);
    ctx.fillStyle = '#5c6b45'; ctx.fillRect(-30, -28, 17, 12);
    ctx.fillStyle = '#9fc4dd'; ctx.fillRect(-27, -26, 9, 6);
    ctx.fillStyle = '#566540'; ctx.fillRect(-4, -23, 16, 7);
    ctx.save();
    ctx.translate(2, -20); ctx.rotate(-a);
    ctx.fillStyle = '#8a9a6b'; ctx.fillRect(-4, -2.5, 40, 5);
    ctx.fillStyle = '#4d5a38'; ctx.fillRect(34, -3.5, 7, 7);
    ctx.restore();
    ctx.restore();
    // muzzle flash
    for (let i = 0; i < r.shells.length; i++) {
      const u = (t - r.shells[i].fireAt) / 0.8;
      if (u >= 0 && u < 1) {
        const bx = x + 2 + Math.cos(a) * 42, by = gy - 20 - Math.sin(a) * 42;
        const fl = ctx.createRadialGradient(bx, by, 0, bx, by, 24);
        fl.addColorStop(0, 'rgba(255,250,210,' + (1 - u) + ')');
        fl.addColorStop(0.4, 'rgba(255,170,50,' + (0.7 * (1 - u)) + ')');
        fl.addColorStop(1, 'rgba(255,120,20,0)');
        ctx.fillStyle = fl; ctx.beginPath(); ctx.arc(bx, by, 24, 0, 7); ctx.fill();
      }
    }
    ctx.fillStyle = '#e8eff6'; ctx.font = '600 12px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText('Archer', x, gy + 26);
  }

  /* ---------- drawing: timeline ---------- */
  function drawTimeline() {
    const r = S.res, w = S.tw, h = S.th;
    tctx.clearRect(0, 0, w, h);
    if (!r || !r.ok) return;
    const padL = 62, padR = 14, top = 28;
    const T = r.Tend, sx = function (s) { return padL + s / T * (w - padL - padR); };
    tctx.font = '11px system-ui'; tctx.textBaseline = 'middle';
    const tick = T > 100 ? 20 : 10;
    for (let s = 0; s <= T; s += tick) {
      tctx.strokeStyle = 'rgba(148,168,187,0.15)'; tctx.lineWidth = 1;
      tctx.beginPath(); tctx.moveTo(sx(s), 18); tctx.lineTo(sx(s), h - 4); tctx.stroke();
      tctx.fillStyle = 'rgba(148,168,187,0.85)'; tctx.textAlign = 'center';
      tctx.fillText(s + ' s', sx(s), 9);
    }
    tctx.strokeStyle = 'rgba(245,197,24,0.8)'; tctx.setLineDash([3, 4]);
    tctx.beginPath(); tctx.moveTo(sx(r.lastImpact), 18); tctx.lineTo(sx(r.lastImpact), h - 4); tctx.stroke();
    tctx.setLineDash([]);
    r.shells.forEach(function (s, i) {
      const y = top + i * 24 + 10, col = COLORS[i % 6];
      tctx.fillStyle = '#e8eff6'; tctx.textAlign = 'left'; tctx.font = '600 12px system-ui';
      tctx.fillText('Shell ' + (i + 1), 4, y);
      tctx.strokeStyle = col; tctx.lineWidth = 5; tctx.lineCap = 'round'; tctx.globalAlpha = 0.45;
      tctx.beginPath(); tctx.moveTo(sx(s.fireAt), y); tctx.lineTo(sx(s.impactAt), y); tctx.stroke();
      const e = Math.min(Math.max(S.t, s.fireAt), s.impactAt);
      tctx.globalAlpha = 1;
      tctx.beginPath(); tctx.moveTo(sx(s.fireAt), y); tctx.lineTo(sx(e), y); tctx.stroke();
      tctx.fillStyle = col;
      tctx.beginPath(); tctx.arc(sx(s.impactAt), y, 5.5, 0, 7); tctx.fill();
    });
    tctx.lineCap = 'butt';
    tctx.strokeStyle = '#fff'; tctx.lineWidth = 1.5;
    tctx.beginPath(); tctx.moveTo(sx(S.t), 18); tctx.lineTo(sx(S.t), h - 4); tctx.stroke();
  }

  /* ---------- table, banner, notes ---------- */
  function fillTable() {
    const r = S.res, tb = document.querySelector('#tbl tbody'), note = $('note');
    tb.innerHTML = '';
    note.className = 'note';
    document.getElementById('tbl').classList.toggle('show-err', S.opt.error);
    if (!r || !r.ok) {
      note.textContent = r ? r.reason + ' Try a shorter distance.' : '';
      note.classList.add('warn');
      $('sumLine').textContent = '';
      return;
    }
    r.shells.forEach(function (s, i) {
      const tr = document.createElement('tr');
      const cells = [
        '<span class="dot" style="background:' + COLORS[i % 6] + '"></span>' + (i + 1),
        s.fireAt.toFixed(1) + ' s', s.thDeg.toFixed(1) + '°', s.v0.toFixed(0) + ' m/s',
        s.T.toFixed(1) + ' s', (s.apex / 1000).toFixed(1) + ' km', s.vImp.toFixed(0) + ' m/s',
        (s.miss >= 0 ? '+' : '−') + Math.abs(s.miss).toFixed(0) + ' m'
      ];
      tr.innerHTML = cells.map(function (c, k) { return '<td' + (k === 7 ? ' class="errcol"' : '') + '>' + c + '</td>'; }).join('');
      tb.appendChild(tr);
    });
    const a = r.shells[0], z = r.shells[r.shells.length - 1];
    if (S.opt.mode === 'mrsi') {
      $('sumLine').textContent = 'Barrel drops from ' + a.thDeg.toFixed(1) + '° to ' + z.thDeg.toFixed(1) +
        '° while muzzle speed changes from ' + a.v0.toFixed(0) + ' to ' + z.v0.toFixed(0) + ' m/s.';
    } else {
      $('sumLine').textContent = 'Same elevation and charge every time, so each shell lands ' +
        S.opt.interval.toFixed(1) + ' s after the last.';
    }
    if (r.limited) {
      note.textContent = 'At this distance the gun can only line up ' + r.shells.length + ' shells (you asked for ' +
        r.requested + '). It cannot fly a quick enough path to catch up any more. Try a shorter distance or a smaller gap between shots.';
      note.classList.add('warn');
    } else if (S.opt.mode === 'mrsi') {
      note.textContent = 'Fired over ' + z.fireAt.toFixed(1) + ' s, landed together. Spread between first and last impact: ' +
        r.spreadT.toFixed(2) + ' s.';
    } else {
      note.textContent = 'Normal fire: every shell follows the same arc, so they arrive one after another. Switch to MRSI to see the difference.';
    }
  }
  function showBanner() {
    const r = S.res, n = r.shells.length;
    $('bannerTitle').textContent = S.opt.mode === 'mrsi' ? 'Time on target' : 'Staggered impacts';
    $('bannerSub').textContent = n + ' shells landed within ' + r.spreadT.toFixed(2) + ' s' +
      (S.opt.error ? ' and ' + r.spreadX.toFixed(0) + ' m of each other' : '');
    $('banner').hidden = false;
  }

  /* ---------- loop ---------- */
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const r = S.res;
    if (S.playing && r && r.ok) {
      let f = S.speed;
      if ($('slowmo').checked) {
        const d = Math.abs(S.t - r.firstImpact);
        const k = Math.min(1, Math.max(0, (d - 1.5) / 4));
        f = Math.min(S.speed, 0.4) + (S.speed - Math.min(S.speed, 0.4)) * k;
      }
      S.t += dt * f;
      if (S.t >= r.Tend) { S.t = r.Tend; S.playing = false; $('play').textContent = 'Replay'; }
    }
    draw();
    requestAnimationFrame(frame);
  }

  /* ---------- events ---------- */
  ['range', 'count', 'interval'].forEach(function (id) {
    $(id).addEventListener('input', function () { labels(); schedule(); });
  });
  ['drag', 'error'].forEach(function (id) { $(id).addEventListener('change', function () { labels(); schedule(0); }); });
  document.querySelectorAll('input[name=mode]').forEach(function (el) {
    el.addEventListener('change', function () { schedule(0); });
  });
  $('reroll').addEventListener('click', function () { schedule(0); });
  $('paths').addEventListener('change', function () { /* redraws next frame */ });
  $('speed').addEventListener('change', function () { S.speed = +$('speed').value; });
  $('play').addEventListener('click', function () {
    if (!S.res || !S.res.ok) return;
    if (S.t >= S.res.Tend) { S.t = 0; $('banner').hidden = true; }
    S.playing = !S.playing;
    $('play').textContent = S.playing ? 'Pause' : 'Play';
  });
  $('restart').addEventListener('click', function () {
    S.t = 0; S.playing = true; $('play').textContent = 'Pause'; $('banner').hidden = true;
  });
  canvas.addEventListener('click', function (e) {
    if (!S.v) return;
    const rect = canvas.getBoundingClientRect();
    const km = (e.clientX - rect.left - S.v.x0) / S.v.sc / 1000;
    const val = Math.min(30, Math.max(8, Math.round(km * 2) / 2));
    $('range').value = val; labels(); schedule(0);
  });
  window.addEventListener('resize', function () { sizeAll(); });

  labels();
  S.speed = +$('speed').value;
  recompute();
  const startAt = parseFloat(new URLSearchParams(location.search).get('t'));   // e.g. index.html?t=95
  if (startAt > 0) S.t = startAt;
  requestAnimationFrame(frame);
})();
