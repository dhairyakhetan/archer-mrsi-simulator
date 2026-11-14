/* audio.js: all sound is synthesised with the Web Audio API, no audio files.
   Metal is modal synthesis: a struck steel part rings at a set of inharmonic partials that each
   die away at their own rate. Blasts are layered: a shock-wave crack, a distorted body, a sub-bass
   push and a rolling echo off the treeline. Far sounds are quieter, lose their highs first and
   carry more echo, like real distant gunfire. */
(function () {
  'use strict';
  let ctx = null, master = null, verb = null, white = null, brown = null, nwave = null, drive = null, on = false;
  let windGain = null, windFilter = null, servoGain = null, servoHiss = null;

  function init() {
    if (ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    const sr = ctx.sampleRate;

    // master: gain, a limiter-style compressor, and a soft clipper so six blasts at once stay clean
    master = ctx.createGain(); master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.knee.value = 8; comp.ratio.value = 8; comp.attack.value = 0.001; comp.release.value = 0.3;
    const clip = ctx.createWaveShaper(); clip.curve = curve(1.4); clip.oversample = '2x';
    master.connect(comp); comp.connect(clip); clip.connect(ctx.destination);

    // noise sources
    white = ctx.createBuffer(1, sr * 3, sr);
    brown = ctx.createBuffer(1, sr * 3, sr);
    const w = white.getChannelData(0), b = brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < w.length; i++) { w[i] = Math.random() * 2 - 1; last = (last + 0.02 * w[i]) / 1.02; b[i] = last * 3.5; }

    // N-wave: the pressure signature of a muzzle blast or detonation, a sharp rise then a ramp through zero
    nwave = ctx.createBuffer(1, Math.round(sr * 0.03), sr);
    const n = nwave.getChannelData(0), L = Math.round(sr * 0.0065);
    for (let i = 0; i < n.length; i++) n[i] = i < L ? 1 - 2 * i / L : -Math.exp(-(i - L) / (sr * 0.004));

    // forest echo: early reflections off the treeline, then a diffuse tail
    verb = ctx.createConvolver();
    const ir = ctx.createBuffer(2, sr * 3.2, sr);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / sr;
        lp += 0.35 * ((Math.random() * 2 - 1) - lp);
        d[i] = lp * Math.exp(-t / 0.75) * Math.min(1, t / 0.03) * 0.5;
      }
      [0.09, 0.16, 0.23, 0.37, 0.55, 0.8].forEach(function (t, k) {
        const at = Math.round((t + c * 0.013 + Math.random() * 0.01) * sr);
        for (let j = 0; j < 160; j++) d[at + j] += (Math.random() * 2 - 1) * 0.5 * Math.pow(0.68, k) * Math.exp(-j / 40);
      });
    }
    verb.buffer = ir;
    const verbOut = ctx.createGain(); verbOut.gain.value = 0.55;
    const verbLp = ctx.createBiquadFilter(); verbLp.type = 'lowpass'; verbLp.frequency.value = 2400;
    verb.connect(verbLp); verbLp.connect(verbOut); verbOut.connect(master);

    drive = curve(3.2);

    // wind, for the shell camera
    const ws = ctx.createBufferSource(); ws.buffer = white; ws.loop = true;
    windFilter = ctx.createBiquadFilter(); windFilter.type = 'bandpass'; windFilter.frequency.value = 350; windFilter.Q.value = 0.6;
    windGain = ctx.createGain(); windGain.gain.value = 0;
    ws.connect(windFilter); windFilter.connect(windGain); windGain.connect(master); ws.start();

    // barrel elevation drive: hydraulic motor whine plus valve hiss
    servoGain = ctx.createGain(); servoGain.gain.value = 0;
    const sf = ctx.createBiquadFilter(); sf.type = 'bandpass'; sf.frequency.value = 520; sf.Q.value = 1.4;
    [94, 141, 283].forEach(function (f, k) {
      const o = ctx.createOscillator(); o.type = k ? 'triangle' : 'sawtooth'; o.frequency.value = f;
      const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 5.3 + k; lg.gain.value = 1.5;
      lfo.connect(lg); lg.connect(o.frequency); lfo.start();
      const g = ctx.createGain(); g.gain.value = [0.6, 0.35, 0.18][k];
      o.connect(g); g.connect(sf); o.start();
    });
    const hs = ctx.createBufferSource(); hs.buffer = white; hs.loop = true;
    const hf = ctx.createBiquadFilter(); hf.type = 'bandpass'; hf.frequency.value = 3200; hf.Q.value = 0.8;
    servoHiss = ctx.createGain(); servoHiss.gain.value = 0.25;
    hs.connect(hf); hf.connect(servoHiss); servoHiss.connect(servoGain); hs.start();
    sf.connect(servoGain); servoGain.connect(master);
    return true;
  }
  function curve(k) {
    const n = 2048, c = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.tanh(k * x) / Math.tanh(k); }
    return c;
  }
  function setEnabled(v) {
    if (!init()) return false;
    on = v;
    if (v && ctx.state === 'suspended') ctx.resume();
    master.gain.setTargetAtTime(v ? 0.85 : 0, ctx.currentTime, 0.04);
    return true;
  }
  function ok() { return on && ctx && ctx.state === 'running'; }

  /* ---------- distance ---------- */
  function level(dist, ref) { return Math.pow(ref / Math.max(dist, ref), 0.9); }
  function tone(dist) { return 110 + 18000 * Math.exp(-dist / 1100); }
  // one input per sound: air absorption, level, and an echo send that grows with distance
  function bus(dist, ref, wet) {
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = tone(dist); lp.Q.value = 0.5;
    const g = ctx.createGain(); g.gain.value = level(dist, ref);
    const s = ctx.createGain(); s.gain.value = (wet || 0.3) * (1 + Math.min(1.5, dist / 1500));
    lp.connect(g); g.connect(master); g.connect(s); s.connect(verb);
    return lp;
  }

  /* ---------- building blocks ---------- */
  function env(g, t, peak, attack, decay) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }
  function noise(dest, t, o) {
    const s = ctx.createBufferSource(); s.buffer = o.brown ? brown : white; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = o.type || 'lowpass'; f.Q.value = o.q || 0.7;
    f.frequency.setValueAtTime(o.f0, t);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t + (o.sweep || o.decay));
    const g = ctx.createGain(); env(g, t, o.gain, o.attack || 0.002, o.decay);
    let tail = f;
    if (o.drive) { const ws = ctx.createWaveShaper(); ws.curve = drive; f.connect(ws); tail = ws; }
    s.connect(f); tail.connect(g); g.connect(dest);
    s.start(t, Math.random() * 2); s.stop(t + (o.attack || 0.002) + o.decay + 0.1);
  }
  function tonal(dest, t, f0, f1, gain, decay, type, attack) {
    const o = ctx.createOscillator(); o.type = type || 'sine';
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + decay * 0.8);
    const g = ctx.createGain(); env(g, t, gain, attack || 0.003, decay);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + decay + 0.1);
  }
  function crack(dest, t, gain, rate) {
    const s = ctx.createBufferSource(); s.buffer = nwave; s.playbackRate.value = rate || 1;
    const g = ctx.createGain(); g.gain.value = gain;
    s.connect(g); g.connect(dest); s.start(t);
  }
  // Struck steel. Partials of a thick plate; higher ones die faster. `size` lowers the pitch and lengthens the ring.
  const PLATE = [1, 1.59, 2.14, 2.3, 2.65, 2.92, 3.6, 4.15, 5.2];
  function metal(dest, t, f0, gain, decay, bright) {
    const out = ctx.createGain(); out.gain.value = gain; out.connect(dest);
    PLATE.forEach(function (r, i) {
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.value = f0 * r * (1 + (Math.random() - 0.5) * 0.012);
      const g = ctx.createGain(), a = Math.pow(0.72, i) * (bright ? 1 + i * 0.12 : 1), d = decay / (1 + i * 0.55);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(a, t + 0.0015); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g); g.connect(out); o.start(t); o.stop(t + d + 0.05);
    });
    noise(out, t, { type: 'bandpass', q: 1.2, f0: Math.min(9000, f0 * 9), gain: 0.9, decay: 0.025 });    // the strike itself
  }
  function whine(dest, t, len, f0, f1, gain, centre) {
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f1, t + len);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = centre || 650; f.Q.value = 1.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + 0.07);
    g.gain.setValueAtTime(gain, t + len - 0.07); g.gain.linearRampToValueAtTime(0.0001, t + len);
    o.connect(f); f.connect(g); g.connect(dest); o.start(t); o.stop(t + len + 0.05);
  }

  /* ---------- the gun ---------- */
  // 155 mm, 52 calibres: shock-wave crack, the muzzle brake's side blast, a distorted body, a sub-bass push,
  // then the recoil mechanism and a long roll of echo
  function gun(dist) {
    if (!ok()) return;
    const t = ctx.currentTime + 0.01, out = bus(dist, 30, 0.35);
    crack(out, t, 1.3); crack(out, t + 0.009, 0.8, 0.8);
    noise(out, t, { type: 'highpass', f0: 1800, gain: 0.9, decay: 0.05 });
    noise(out, t, { f0: 5000, f1: 160, sweep: 0.7, gain: 1.7, decay: 1.3, drive: true });
    tonal(out, t, 52, 21, 2.0, 1.0);
    tonal(out, t, 118, 44, 0.7, 0.4, 'triangle');
    noise(out, t + 0.08, { f0: 380, f1: 90, sweep: 3, gain: 0.45, attack: 0.25, decay: 3.8, brown: true });
    if (dist < 160) {
      metal(out, t + 0.05, 92, 0.45, 0.9);                                   // recoil hits its stop
      noise(out, t + 0.12, { type: 'bandpass', q: 1.5, f0: 1300, gain: 0.08, attack: 0.05, decay: 0.9 });   // recuperator hiss
      metal(out, t + 1.15, 128, 0.32, 0.6);                                  // runs back out
    }
  }

  /* ---------- the shell bursting ---------- */
  function explosion(dist, n) {
    if (!ok()) return;
    const t = ctx.currentTime + 0.01, k = 1 / Math.sqrt(n || 1), out = bus(dist, 60, 0.45);
    crack(out, t, 1.5 * k, 0.85);
    noise(out, t, { type: 'highpass', f0: 1200, gain: 1.0 * k, decay: 0.07 });
    noise(out, t, { f0: 3800, f1: 110, sweep: 1.1, gain: 2.1 * k, decay: 2.3, drive: true });
    tonal(out, t, 40, 15, 2.4 * k, 1.5);
    noise(out, t + 0.15, { f0: 240, f1: 55, sweep: 4, gain: 0.7 * k, attack: 0.35, decay: 5.2, brown: true });
    if (dist < 700) {
      noise(out, t + 0.25, { type: 'bandpass', q: 0.7, f0: 2400, f1: 1500, gain: 0.22 * k, attack: 0.2, decay: 2.6 });   // earth falling back
      for (let i = 0; i < 18 * k; i++) noise(out, t + 0.35 + Math.random() * 2.6, { type: 'bandpass', q: 3, f0: 900 + Math.random() * 4500, gain: 0.05 + Math.random() * 0.08, decay: 0.03 + Math.random() * 0.07 });
      for (let i = 0; i < 4 * k; i++) metal(out, t + 0.05 + Math.random() * 0.5, 700 + Math.random() * 1900, 0.05 + Math.random() * 0.05, 0.35, true);   // fragments on steel
    }
  }

  /* ---------- incoming ---------- */
  // the rush of a shell coming down, rising to the moment it lands; `lead` is the time to impact
  function incoming(dist, lead) {
    if (!ok() || dist > 1500) return;
    const t = ctx.currentTime + 0.01, out = bus(dist, 40, 0.2);
    const s = ctx.createBufferSource(); s.buffer = white; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2.2;
    f.frequency.setValueAtTime(2600, t); f.frequency.exponentialRampToValueAtTime(650, t + lead);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + lead);
    g.gain.exponentialRampToValueAtTime(0.0001, t + lead + 0.05);
    s.connect(f); f.connect(g); g.connect(out); s.start(t); s.stop(t + lead + 0.1);
  }

  /* ---------- the autoloader ---------- */
  // Magazine indexes, the shell drops into the tray, the tray swings up, the rammer drives the shell home,
  // the charge modules follow, the breech block slams shut.
  function loader(dist) {
    if (!ok() || dist > 250) return;
    const t = ctx.currentTime + 0.01, out = bus(dist, 12, 0.25);
    whine(out, t, 0.5, 210, 300, 0.05, 900);
    for (let i = 0; i < 5; i++) metal(out, t + 0.06 + i * 0.09, 1900 + Math.random() * 300, 0.035, 0.12, true);
    metal(out, t + 0.58, 150, 0.5, 0.8); tonal(out, t + 0.58, 90, 50, 0.3, 0.15, 'triangle');
    whine(out, t + 0.95, 0.6, 140, 250, 0.06, 600);
    noise(out, t + 0.95, { type: 'bandpass', q: 1.2, f0: 2800, gain: 0.05, attack: 0.1, decay: 0.55 });
    noise(out, t + 1.62, { type: 'bandpass', q: 1, f0: 500, f1: 1400, gain: 0.25, attack: 0.08, decay: 0.18 });
    metal(out, t + 1.82, 205, 0.75, 1.2); tonal(out, t + 1.82, 70, 38, 0.45, 0.2);   // shell seats in the forcing cone
    [2.35, 2.6].forEach(function (a) { tonal(out, t + a, 85, 50, 0.35, 0.16, 'triangle'); noise(out, t + a, { f0: 700, gain: 0.25, decay: 0.12 }); });
    metal(out, t + 3.05, 310, 0.8, 0.9, true); crack(out, t + 3.05, 0.2, 2.5); tonal(out, t + 3.05, 110, 60, 0.4, 0.12);   // breech closes
    noise(out, t + 3.2, { type: 'bandpass', q: 1, f0: 3500, gain: 0.06, attack: 0.05, decay: 0.5 });
  }

  /* ---------- continuous ---------- */
  let lastWind = -1, lastPitch = -1, lastServo = -1;
  function setWind(v, pitch) {
    if (!ctx) return;
    v = on ? v : 0; pitch = pitch || 350;
    if (Math.abs(v - lastWind) < 0.004 && Math.abs(pitch - lastPitch) < 12) return;   // avoid flooding the scheduler
    lastWind = v; lastPitch = pitch;
    windGain.gain.setTargetAtTime(v, ctx.currentTime, 0.15);
    windFilter.frequency.setTargetAtTime(pitch, ctx.currentTime, 0.2);
  }
  function setServo(v) {
    if (!ctx) return;
    v = on ? v : 0;
    if (Math.abs(v - lastServo) < 0.002) return;
    lastServo = v;
    servoGain.gain.setTargetAtTime(v, ctx.currentTime, 0.08);
  }

  window.Sound = { setEnabled: setEnabled, isOn: function () { return on; }, gun: gun, explosion: explosion, incoming: incoming, loader: loader, setWind: setWind, setServo: setServo, SPEED: 340.294 };
})();
