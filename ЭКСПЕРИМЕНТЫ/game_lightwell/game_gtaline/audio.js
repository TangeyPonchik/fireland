/* GTA VIBE LINE — procedural radio + sfx. Same trick as LIGHTWELL: no audio assets. */
'use strict';
const Sound = (() => {
  let ctx = null, master = null, music = null, sfx = null;
  let started = false, muted = false, station = 0;
  const STATIONS = [
    { name: 'Vibe FM', root: 57, scale: [0, 2, 3, 5, 7, 8, 10], bpm: 92, style: 'pad' },
    { name: 'Neon Drift', root: 50, scale: [0, 3, 5, 7, 10, 12, 15], bpm: 118, style: 'arp' },
    { name: 'Sunset Tapes', root: 53, scale: [0, 2, 4, 5, 7, 9, 11], bpm: 76, style: 'lofi' },
  ];
  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
  let chordT = 0, chordI = 0, nextNote = 0;

  function impulse(dur, decay) {
    const rate = ctx.sampleRate, len = Math.floor(rate * dur);
    const buf = ctx.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }
  function init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0.0001; master.connect(ctx.destination);
    const comp = ctx.createDynamicsCompressor(); master.disconnect(); master.connect(comp); comp.connect(ctx.destination);
    const rev = ctx.createConvolver(); rev.buffer = impulse(2.6, 2.2);
    const revGain = ctx.createGain(); revGain.gain.value = .5; rev.connect(revGain); revGain.connect(master);
    music = ctx.createGain(); music.gain.value = .26; music.connect(master); music.connect(rev);
    sfx = ctx.createGain(); sfx.gain.value = .5; sfx.connect(master); sfx.connect(rev);
  }
  function ensure() {
    init();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume();
    if (!started) {
      started = true;
      const t = ctx.currentTime;
      master.gain.setValueAtTime(.0001, t);
      master.gain.exponentialRampToValueAtTime(muted ? .0001 : .85, t + 1.2);
      chordT = t + .2; nextNote = t + .6;
    }
  }
  function tone(f, dur, type, gain, slide, t0, dest) {
    if (!ctx) return;
    const t = t0 ?? ctx.currentTime;
    const o = ctx.createOscillator(); o.type = type || 'sine';
    o.frequency.setValueAtTime(f, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(.02, dur * .25));
    g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    o.connect(g).connect(dest || sfx); o.start(t); o.stop(t + dur + .05);
  }
  function noise(dur, gain, freq) {
    if (!ctx) return;
    const t = ctx.currentTime, n = Math.floor(ctx.sampleRate * dur);
    const b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2);
    const src = ctx.createBufferSource(); src.buffer = b;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 2200;
    const g = ctx.createGain(); g.gain.value = gain;
    src.connect(f).connect(g).connect(sfx); src.start(t);
  }

  const sfxKit = {
    ui() { tone(880, .07, 'sine', .08); },
    radioOn() { noise(.12, .1, 3000); tone(660, .12, 'triangle', .1); },
    crash(i) { noise(.28, clamp(i / 6, .05, .35), 900); tone(90 + rand(0, 40), .25, 'sawtooth', .16, 40); },
    horn() { tone(392, .35, 'square', .07); tone(494, .35, 'square', .05); },
    pickup() { tone(880, .1, 'sine', .09); setTimeout(() => tone(1320, .16, 'sine', .08), 70); },
    money() { [0, 90, 180].forEach((d, i) => setTimeout(() => tone(1046 + i * 180, .16, 'sine', .08), d)); },
    siren() { tone(760, .28, 'square', .05, 540); },
    busted() { tone(220, .9, 'sawtooth', .18, 55); },
    mission() { [0, 1, 2].forEach(i => setTimeout(() => tone(mtof(72 + i * 4), .3, 'sine', .1), i * 110)); },
  };

  function update() {
    if (!ctx || !started) return;
    const t = ctx.currentTime;
    const st = STATIONS[station];
    const beat = 60 / st.bpm * 2;
    if (t >= chordT) {
      const prog = [0, 5, 3, 4];
      const deg = prog[chordI % prog.length];
      const base = mtof(st.root + 12 + deg);
      const chord = [base, base * 1.5, base * 2, st.style === 'lofi' ? base * 1.25 : base * 2.4];
      chord.slice(0, st.style === 'lofi' ? 3 : 4).forEach((f, i) => {
        const o = ctx.createOscillator(); o.type = i ? 'sine' : 'triangle'; o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.setValueAtTime(.0001, t);
        g.gain.exponentialRampToValueAtTime(.06 / (i + 1), t + .8);
        g.gain.exponentialRampToValueAtTime(.0001, t + beat * 1.1 + 1.4);
        o.connect(g).connect(music); o.start(t); o.stop(t + beat * 1.1 + 1.6);
      });
      chordI++;
      chordT = t + beat;
    }
    if (t >= nextNote) {
      const n = pick(st.scale);
      const f = mtof(st.root + 24 + n + (Math.random() < .5 ? 0 : 12));
      tone(f, st.style === 'arp' ? .18 : .5, st.style === 'arp' ? 'square' : 'sine', .035, null, t, music);
      nextNote = t + (st.style === 'arp' ? 60 / st.bpm * .5 : .7 + Math.random());
    }
  }
  return {
    SOUND: true, ensure, update, sfx: sfxKit,
    get station() { return STATIONS[station].name; },
    nextStation() { station = (station + 1) % STATIONS.length; sfxKit.radioOn(); return STATIONS[station].name; },
    setMuted(m) {
      muted = m;
      if (ctx) master.gain.setTargetAtTime(m ? .0001 : .85, ctx.currentTime, .12);
    },
    get muted() { return muted; },
  };
})();
