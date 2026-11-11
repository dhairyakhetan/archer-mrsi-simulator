/* audio.js: all sound is synthesised with the Web Audio API, no audio files.
   Loudness and tone depend on how far the listener is from the source:
   far sounds are quieter and lose their high frequencies, like real distant gunfire. */
(function () {
  'use strict';
  let ctx = null, master = null, noiseBuf = null, on = false;
  let windGain = null, windFilter = null, servoGain = null, servoOsc = null;

  function init() {
    if (ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12; comp.ratio.value = 5; comp.attack.value = 0.002; comp.release.value = 0.25;
    master.connect(comp); comp.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    const w = ctx.createBufferSource(); w.buffer = noiseBuf; w.loop = true;
    windFilter = ctx.createBiquadFilter(); windFilter.type = 'bandpass'; windFilter.frequency.value = 350; windFilter.Q.value = 0.5;
    windGain = ctx.createGain(); windGain.gain.value = 0;
    w.connect(windFilter); windFilter.connect(windGain); windGain.connect(master); w.start();

    servoOsc = ctx.createOscillator(); servoOsc.type = 'sawtooth'; servoOsc.frequency.value = 62;
    const sf = ctx.createBiquadFilter(); sf.type = 'lowpass'; sf.frequency.value = 420;
    servoGain = ctx.createGain(); servoGain.gain.value = 0;
    servoOsc.connect(sf); sf.connect(servoGain); servoGain.connect(master); servoOsc.start();
    return true;
  }
  function setEnabled(v) {
    if (!init()) return false;
    on = v;
    if (v && ctx.state === 'suspended') ctx.resume();
    master.gain.setTargetAtTime(v ? 0.9 : 0, ctx.currentTime, 0.04);
    return true;
  }
  function ok() { return on && ctx && ctx.state === 'running'; }

  // distance model: level falls with distance, highs are absorbed first
  function level(dist, ref) { return Math.pow(ref / Math.max(dist, ref), 0.75); }
  function tone(dist) { return 130 + 17000 * Math.exp(-dist / 900); }

  function bus(dist, ref) {
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = tone(dist);
    const g = ctx.createGain(); g.gain.value = level(dist, ref);
    lp.connect(g); g.connect(master);
    return lp;
  }
  function env(g, t, peak, attack, decay) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }
  function noise(dest, t, o) {
    const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = o.type || 'lowpass'; f.Q.value = o.q || 0.7;
    f.frequency.setValueAtTime(o.f0, t);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t + (o.sweep || o.decay));
    const g = ctx.createGain(); env(g, t, o.gain, o.attack || 0.002, o.decay);
    s.connect(f); f.connect(g); g.connect(dest);
    s.start(t, Math.random() * 2); s.stop(t + (o.attack || 0.002) + o.decay + 0.1);
  }
  function thump(dest, t, f0, f1, gain, decay, type) {
    const o = ctx.createOscillator(); o.type = type || 'sine';
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + decay * 0.7);
    const g = ctx.createGain(); env(g, t, gain, 0.003, decay);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + decay + 0.1);
  }

  // 155 mm gun: sharp crack, heavy boom, sub-bass thump, then a rolling tail
  function gun(dist) {
    if (!ok()) return;
    const t = ctx.currentTime + 0.01, out = bus(dist, 30);
    noise(out, t, { type: 'highpass', f0: 1400, gain: 1.0, decay: 0.07 });
    noise(out, t, { f0: 1600, f1: 90, sweep: 0.5, gain: 1.5, decay: 1.0 });
    thump(out, t, 95, 30, 1.6, 0.55);
    noise(out, t + 0.12, { f0: 280, f1: 80, sweep: 2.5, gain: 0.4, attack: 0.25, decay: 3.2 });
  }
  // HE burst: longer and deeper than the gun, with falling debris when close
  function explosion(dist) {
    if (!ok()) return;
    const t = ctx.currentTime + 0.01, out = bus(dist, 60);
    noise(out, t, { type: 'highpass', f0: 900, gain: 0.9, decay: 0.09 });
    noise(out, t, { f0: 1100, f1: 60, sweep: 0.8, gain: 1.8, decay: 1.9 });
    thump(out, t, 70, 22, 1.9, 0.9);
    noise(out, t + 0.2, { f0: 200, f1: 60, sweep: 3, gain: 0.5, attack: 0.3, decay: 4.2 });
    if (dist < 500) {
      for (let i = 0; i < 9; i++) {
        noise(out, t + 0.5 + Math.random() * 2.2, { type: 'bandpass', q: 2, f0: 1500 + Math.random() * 3500, gain: 0.07 + Math.random() * 0.08, decay: 0.05 + Math.random() * 0.08 });
      }
    }
  }
  // autoloader: rammer whine, shell seated, charge rammed, breech closes
  function loader(dist) {
    if (!ok() || dist > 250) return;
    const t = ctx.currentTime + 0.01, out = bus(dist, 12);
    const whine = function (at, len, f0, f1) {
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(f0, at); o.frequency.linearRampToValueAtTime(f1, at + len);
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 700; f.Q.value = 1.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(0.06, at + 0.08);
      g.gain.setValueAtTime(0.06, at + len - 0.08); g.gain.linearRampToValueAtTime(0.0001, at + len);
      o.connect(f); f.connect(g); g.connect(out); o.start(at); o.stop(at + len + 0.05);
    };
    const clunk = function (at, f, gain) {
      noise(out, at, { type: 'bandpass', q: 5, f0: f, gain: gain, decay: 0.09 });
      thump(out, at, f * 0.4, f * 0.25, gain * 0.8, 0.12, 'triangle');
    };
    whine(t, 0.9, 140, 300); clunk(t + 0.92, 300, 0.5);
    whine(t + 1.1, 0.7, 180, 340); clunk(t + 1.82, 420, 0.4);
    clunk(t + 2.35, 800, 0.55);
  }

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

  window.Sound = { setEnabled: setEnabled, isOn: function () { return on; }, gun: gun, explosion: explosion, loader: loader, setWind: setWind, setServo: setServo, SPEED: 340.294 };
})();
