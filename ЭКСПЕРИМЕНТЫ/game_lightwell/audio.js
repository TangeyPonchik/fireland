/* LIGHTWELL — procedural audio. No assets: everything is synthesised WebAudio. */
const Audio2 = (() => {
  let ctx = null, master = null, musicGain = null, sfxGain = null, droneGain = null;
  let started = false, muted = false;
  let padNodes = [], nextChordTime = 0, chordIdx = 0, arpIdx = 0;
  const scale = [0, 2, 3, 5, 7, 8, 10]; // natural minor
  const root = 55; // A1

  function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  function init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0.0001; master.connect(ctx.destination);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.knee.value = 20; comp.ratio.value = 6; comp.attack.value = .003; comp.release.value = .25;
    master.disconnect(); master.connect(comp); comp.connect(ctx.destination);

    const rev = ctx.createConvolver();
    rev.buffer = impulse(3.4, 2.6);
    const revGain = ctx.createGain(); revGain.gain.value = .85;
    rev.connect(revGain); revGain.connect(master);

    musicGain = ctx.createGain(); musicGain.gain.value = .30; musicGain.connect(master); musicGain.connect(rev);
    sfxGain = ctx.createGain(); sfxGain.gain.value = .55; sfxGain.connect(master); sfxGain.connect(rev);
    droneGain = ctx.createGain(); droneGain.gain.value = .0; droneGain.connect(musicGain);
  }

  function impulse(dur, decay) {
    const rate = ctx.sampleRate, len = Math.floor(rate * dur);
    const buf = ctx.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * (1 - Math.exp(-i / 200));
      }
    }
    return buf;
  }

  function ensure() {
    init();
    if (!ctx) return false;
    if (ctx.state === 'suspended') ctx.resume();
    if (!started) {
      started = true;
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(0.0001, t);
      master.gain.exponentialRampToValueAtTime(muted ? 0.0001 : 0.9, t + 1.6);
      nextChordTime = t + .2;
      startDrone();
    }
    return true;
  }

  function startDrone() {
    const t = ctx.currentTime;
    [55, 82.5, 110, 164.81].forEach((f, i) => {
      const o = ctx.createOscillator(); o.type = i % 2 ? 'sine' : 'triangle'; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.value = 0.05 / (i + 1);
      const lfo = ctx.createOscillator(); lfo.frequency.value = .05 + i * .031;
      const lg = ctx.createGain(); lg.gain.value = 0.035 / (i + 1);
      lfo.connect(lg).connect(g.gain); lfo.start();
      o.connect(g).connect(droneGain); o.start();
      padNodes.push(o, lfo);
    });
    droneGain.gain.setValueAtTime(0, t);
    droneGain.gain.linearRampToValueAtTime(0.9, t + 4);
  }

  function tone(freq, dur, type = 'sine', gain = .2, slideTo = null, t0 = null, dest = null) {
    if (!ctx) return;
    const t = t0 ?? ctx.currentTime;
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(.012, dur * .2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest || sfxGain);
    o.start(t); o.stop(t + dur + .05);
  }

  function noise(dur, gain = .25, type = 'highpass', freq = 1200, freq2 = null) {
    if (!ctx) return;
    const t = ctx.currentTime, n = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 1.6);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t);
    if (freq2) f.frequency.exponentialRampToValueAtTime(freq2, t + dur);
    f.Q.value = 1.2;
    const g = ctx.createGain(); g.gain.value = gain;
    src.connect(f).connect(g).connect(sfxGain);
    src.start(t);
  }

  const sfx = {
    shoot() { tone(1250 + Math.random() * 160, .10, 'triangle', .075, 420); noise(.05, .07, 'highpass', 3200, 900); },
    hit() { tone(300 + Math.random() * 120, .11, 'square', .10, 90); noise(.08, .16, 'lowpass', 2400, 300); },
    dash() { noise(.22, .16, 'bandpass', 420, 4200); tone(180, .18, 'sine', .09, 520); },
    nova() { tone(140, .55, 'sawtooth', .20, 42); noise(.42, .22, 'lowpass', 3200, 200); },
    radiant() { tone(880, .5, 'sine', .16, 1760); tone(1320, .55, 'sine', .09, 2640); noise(.3, .1, 'highpass', 2600, 9000); },
    guard() { tone(420, .34, 'triangle', .16, 260); noise(.22, .12, 'bandpass', 900, 2600); },
    pickup() { tone(1046, .09, 'sine', .09); setTimeout(() => tone(1568, .16, 'sine', .075), 62); },
    hurt() { tone(220, .28, 'sawtooth', .18, 60); noise(.25, .20, 'lowpass', 1600, 180); },
    die() { tone(330, 1.5, 'sawtooth', .22, 38); setTimeout(() => tone(165, 1.9, 'sine', .16, 30), 120); noise(1.4, .12, 'lowpass', 1800, 90); },
    wave() { [0, .09, .18].forEach((d, i) => setTimeout(() => tone(mtof(72 + i * 5), .34, 'sine', .13), d * 1000)); },
    boss() { tone(66, 2.2, 'sawtooth', .22, 44); setTimeout(() => tone(99, 2.4, 'triangle', .14, 55), 130); noise(1.8, .12, 'lowpass', 900, 70); },
    shieldbreak() { noise(.5, .3, 'highpass', 4200, 500); tone(1400, .4, 'square', .14, 200); },
    levelup() { [0, 1, 2, 3, 4].forEach(i => setTimeout(() => tone(mtof(76 + i * 2), .3, 'sine', .10), i * 80)); },
    ui() { tone(880, .06, 'sine', .07); }
  };

  // --- generative music: slow chord pad + sparse arpeggio that intensifies with heat
  let heat = 0;
  function setHeat(h) { heat = h; }

  function update() {
    if (!ctx || !started) return;
    const now = ctx.currentTime;
    if (now < nextChordTime) return;
    const prog = [0, 5, 3, 6, 4, 5, 0, 3]; // minor-ish degrees in semitone-ish steps
    const deg = prog[chordIdx % prog.length];
    const beat = 4.4 - heat * 1.6; // faster when intense
    const base = mtof(root + 12 + deg * 2);
    const chord = [base, base * 1.5, base * 2, base * 2.4];
    chord.forEach((f, i) => {
      const o = ctx.createOscillator(); o.type = i ? 'sine' : 'triangle'; o.frequency.value = f;
      const g = ctx.createGain(); const peak = 0.055 / (i + 1);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(peak, now + .9);
      g.gain.exponentialRampToValueAtTime(0.0001, now + beat + 1.6);
      o.connect(g).connect(musicGain); o.start(now); o.stop(now + beat + 1.8);
    });
    // sparse arpeggio, density scales with heat
    if (Math.random() < 0.55 + heat * 0.4) {
      const n = scale[Math.floor(Math.random() * scale.length)];
      const f = mtof(69 + 12 + n + deg);
      tone(f, .7, 'sine', .045 + heat * .03, null, now + .1 + Math.random() * .5, musicGain);
    }
    chordIdx++;
    nextChordTime = now + beat;
  }

  function setMuted(m) {
    muted = m;
    if (ctx && master) {
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setTargetAtTime(m ? 0.0001 : 0.9, t, .15);
    }
  }

  function duck(amount = 0.35, dur = .8) {
    if (!ctx) return;
    const t = ctx.currentTime;
    musicGain.gain.cancelScheduledValues(t);
    musicGain.gain.setValueAtTime(musicGain.gain.value, t);
    musicGain.gain.linearRampToValueAtTime(0.30 * amount, t + .12);
    musicGain.gain.linearRampToValueAtTime(0.30, t + dur);
  }

  return { ensure, sfx, update, setHeat, setMuted, duck, get muted() { return muted; }, get ready() { return !!ctx; } };
})();
