/* LIGHTWELL — engine: math, particle systems, bloom, post-processing, sprites. */
'use strict';
const TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const randi = (a, b) => Math.floor(rand(a, b + 1));
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const easeOut = t => 1 - Math.pow(1 - t, 3);
const easeIn = t => t * t * t;
const smooth = t => t * t * (3 - 2 * t);
const dist2 = (ax, ay, bx, by) => { const dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; };

function hash2(x, y, s = 0) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, y, s = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = smooth(xf), v = smooth(yf);
  const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s), c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}
function fbm(x, y, oct = 3, s = 0) {
  let v = 0, amp = .5, f = 1;
  for (let i = 0; i < oct; i++) { v += amp * vnoise(x * f, y * f, s + i * 17); f *= 2.03; amp *= .5; }
  return v;
}
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/* ---------------- sprites ---------------- */
const Sprites = (() => {
  const glowCache = new Map();
  const RINGS = 12;
  const COLORS = { amber: [255, 208, 130], white: [255, 250, 240], violet: [190, 140, 255], burgundy: [255, 80, 120], cyan: [140, 240, 255], gold: [255, 214, 140] };

  function glow(rgb, size = 128) {
    const key = rgb.join(',');
    let c = glowCache.get(key);
    if (c) return c;
    c = document.createElement('canvas'); c.width = c.height = size;
    const g = c.getContext('2d'), r = size / 2;
    const grd = g.createRadialGradient(r, r, 0, r, r, r);
    grd.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},1)`);
    grd.addColorStop(.22, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},.52)`);
    grd.addColorStop(.55, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},.13)`);
    grd.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
    g.fillStyle = grd; g.beginPath(); g.arc(r, r, r, 0, TAU); g.fill();
    glowCache.set(key, c); return c;
  }

  function ring(rgb) {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), r = 64;
    const grd = g.createRadialGradient(r, r, 40, r, r, r);
    grd.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
    grd.addColorStop(.72, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.30)`);
    grd.addColorStop(.88, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.95)`);
    grd.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
    g.fillStyle = grd; g.beginPath(); g.arc(r, r, r, 0, TAU); g.fill();
    // wispy noise on the ring
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 260; i++) {
      const a = Math.random() * TAU, rr = 48 + Math.random() * 16;
      g.fillStyle = `rgba(0,0,0,${Math.random() * .7})`;
      g.fillRect(r + Math.cos(a) * rr, r + Math.sin(a) * rr, 2 + Math.random() * 3, 1.5 + Math.random() * 2);
    }
    return c;
  }

  const colors = ['amber', 'white', 'violet', 'burgundy', 'cyan', 'gold'];
  const cache = {};
  colors.forEach(name => { cache[name] = { core: glow(COLORS[name], 128), ring: ring(COLORS[name]) }; });

  return { glow, ring, get: n => cache[n] || cache.amber, COLORS };
})();

/* ---------------- particles ---------------- */
class Particles {
  constructor(max = 2400) {
    this.max = max; this.n = 0;
    this.px = new Float32Array(max); this.py = new Float32Array(max);
    this.vx = new Float32Array(max); this.vy = new Float32Array(max);
    this.life = new Float32Array(max); this.maxLife = new Float32Array(max);
    this.size = new Float32Array(max); this.drag = new Float32Array(max);
    this.hue = new Uint8Array(max); this.layer = new Uint8Array(max); this.swirl = new Float32Array(max);
    this.spin = new Float32Array(max); this.flags = new Uint8Array(max);
  }
  emit(x, y, vx, vy, life, size, col, layer = 0, drag = .92, flags = 0) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.px[i] = x; this.py[i] = y; this.vx[i] = vx; this.vy[i] = vy;
    this.life[i] = life; this.maxLife[i] = life; this.size[i] = size;
    this.drag[i] = drag; this.hue[i] = col; this.layer[i] = layer; this.flags[i] = flags;
    this.swirl[i] = rand(-2.2, 2.2); this.spin[i] = rand(-6, 6);
  }
  burst(x, y, count, opts = {}) {
    const { speed = 200, spread = TAU, angle = 0, life = [.4, 1.2], size = [3, 9], colors = [0], layer = 0, drag = .9, streak = 1 } = opts;
    for (let i = 0; i < count; i++) {
      const a = angle + (Math.random() - .5) * spread;
      const s = speed * rand(.35, 1);
      this.emit(x, y, Math.cos(a) * s * streak, Math.sin(a) * s * streak,
        rand(life[0], life[1]), rand(size[0], size[1]), pick(colors), layer, drag);
    }
  }
  update(dt) {
    let n = this.n;
    for (let i = 0; i < n; i++) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) { // swap-remove
        n--;
        this.px[i] = this.px[n]; this.py[i] = this.py[n]; this.vx[i] = this.vx[n]; this.vy[i] = this.vy[n];
        this.life[i] = this.life[n]; this.maxLife[i] = this.maxLife[n]; this.size[i] = this.size[n];
        this.drag[i] = this.drag[n]; this.hue[i] = this.hue[n]; this.layer[i] = this.layer[n];
        this.swirl[i] = this.swirl[n]; this.spin[i] = this.spin[n]; this.flags[i] = this.flags[n];
        i--; continue;
      }
      const d = Math.pow(this.drag[i], dt * 60);
      this.vx[i] *= d; this.vy[i] *= d;
      if (this.swirl[i]) { // gentle orbital drift
        const s = this.swirl[i] * dt;
        const nx = this.vx[i] - this.vy[i] * s, ny = this.vy[i] + this.vx[i] * s;
        this.vx[i] = nx; this.vy[i] = ny;
      }
      this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt;
    }
    this.n = n;
  }
  draw(g, layer) {
    g.save();
    let alphaOn = false;
    for (let i = 0; i < this.n; i++) {
      if (this.layer[i] !== layer) continue;
      const t = this.life[i] / this.maxLife[i];
      const a = t * t;
      const s = this.size[i] * (0.4 + t * 0.9);
      // six colour sprites, cached by particle id
      if (s < 0.6) continue;
      const spr = Particles.SPR[this.hue[i]] || Particles.SPR[0];
      if (a > .004) {
        if (!alphaOn) { g.globalAlpha = a; alphaOn = true; } else g.globalAlpha = a;
        if ((this.flags[i] & 1)) {
          const sp = Math.hypot(this.vx[i], this.vy[i]);
          if (sp > 30) {
            g.save();
            g.translate(this.px[i], this.py[i]);
            g.rotate(Math.atan2(this.vy[i], this.vx[i]));
            const len = Math.min(46, sp * .035);
            g.globalAlpha = a * .8;
            g.fillStyle = Particles.STREAK[this.hue[i]] || Particles.STREAK[0];
            g.beginPath(); g.ellipse(0, 0, len * .5 + s * .5, s * .5, 0, 0, TAU); g.fill();
            g.restore();
            g.globalAlpha = a;
          }
        }
        g.drawImage(spr, this.px[i] - s, this.py[i] - s, s * 2, s * 2);
      }
    }
    g.restore();
  }
  clear() { this.n = 0; }
}
Particles.SPR = [
  Sprites.get('amber').core, Sprites.get('white').core, Sprites.get('violet').core,
  Sprites.get('burgundy').core, Sprites.get('cyan').core, Sprites.get('gold').core,
];
Particles.STREAK = ['rgba(255,214,150,.9)', 'rgba(255,250,235,.95)', 'rgba(196,150,255,.9)',
  'rgba(255,110,150,.9)', 'rgba(160,240,255,.9)', 'rgba(255,225,160,.9)'];

/* ---------------- light sources registry ---------------- */
class Lights {
  constructor(max = 48) {
    this.max = max; this.n = 0;
    this.x = new Float32Array(max); this.y = new Float32Array(max);
    this.r = new Float32Array(max); this.i = new Float32Array(max);
    this.col = new Uint8Array(max);
    this.order = [];
  }
  begin() { this.n = 0; }
  add(x, y, r, intensity, col = 0) {
    if (this.n >= this.max) return;
    this.x[this.n] = x; this.y[this.n] = y; this.r[this.n] = r; this.i[this.n] = intensity; this.col[this.n] = col; this.n++;
  }
  // 0 amber,1 white,2 violet,3 burgundy,4 cyan
  colorOf(c) { return [Sprites.COLORS.amber, Sprites.COLORS.white, Sprites.COLORS.violet, Sprites.COLORS.burgundy, Sprites.COLORS.cyan][c] || Sprites.COLORS.amber; }
}

/* ---------------- post-processing chain ---------------- */
class Post {
  constructor(canvas) {
    this.canvas = canvas;
    this.bright = document.createElement('canvas');
    this.blurA = document.createElement('canvas');
    this.blurB = document.createElement('canvas');
    this.fx = document.createElement('canvas');
    const opt = { alpha: false, antialias: false, preserveDrawingBuffer: false };
    this.gBright = this.bright.getContext('2d', { alpha: false });
    this.gA = this.blurA.getContext('2d', { alpha: false });
    this.gB = this.blurB.getContext('2d', { alpha: false });
    this.gFx = this.fx.getContext('2d', { alpha: false });
    this.bloomScale = .32;
    this.resized = false;
  }
  resize(w, h) {
    this.W = w; this.H = h;
    const bws = Math.max(1, Math.floor(w * this.bloomScale)), bhs = Math.max(1, Math.floor(h * this.bloomScale));
    this.bright.width = bws; this.bright.height = bhs;
    this.blurA.width = bws; this.blurA.height = bhs;
    this.blurB.width = bws; this.blurB.height = bhs;
    this.fx.width = w; this.fx.height = h;
    this.resized = true;
  }
  // called after scene draw commands are issued to main ctx (which is the source)
  render(ctx, opts = {}) {
    const { bloom = 1, tint = [0, 0, 0], flash = 0, flashCol = [255, 240, 220], vignette = 1, aberration = 0 } = opts;
    const W = this.W, H = this.H;
    if (bloom > 0.01) {
      // bright pass
      this.gBright.globalCompositeOperation = 'source-over';
      this.gBright.globalAlpha = 1;
      this.gBright.drawImage(this.canvas, 0, 0, this.bright.width, this.bright.height);
      // blur: downsample + box blur via canvas filter
      this.gA.globalCompositeOperation = 'source-over';
      this.gA.globalAlpha = 1;
      this.gA.filter = 'blur(2.2px)';
      this.gA.drawImage(this.bright, 0, 0);
      this.gA.filter = 'none';
      this.gB.globalAlpha = 1;
      this.gB.globalCompositeOperation = 'copy';
      this.gB.drawImage(this.blurA, 0, 0);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = clamp(bloom, 0, 1) * 0.62;
      ctx.drawImage(this.blurB, 0, 0, W, H);
      ctx.globalAlpha = clamp(bloom, 0, 1) * 0.30;
      ctx.drawImage(this.blurA, -3, -3, W + 6, H + 6);
      this.gA.globalCompositeOperation = 'destination-out';
      this.gA.globalAlpha = .55;
      this.gA.drawImage(this.bright, 0, 0);
      ctx.globalAlpha = clamp(bloom, 0, 1) * 0.10;
      ctx.drawImage(this.blurA, 0, 0, W, H);
      this.gA.globalCompositeOperation = 'source-over';
      ctx.restore();
    }
    if (tint[0] || tint[1] || tint[2]) {
      ctx.save(); ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = `rgba(${tint[0] | 0},${tint[1] | 0},${tint[2] | 0},${tint[3] ?? .1})`;
      ctx.fillRect(0, 0, W, H); ctx.restore();
    }
    if (vignette > 0) {
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * .18, W / 2, H / 2, Math.max(W, H) * .72);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(.6, `rgba(0,0,0,${.18 * vignette})`);
      g.addColorStop(1, `rgba(0,0,0,${.82 * vignette})`);
      ctx.save(); ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); ctx.restore();
    }
    if (flash > 0.01) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = `rgba(${flashCol[0]},${flashCol[1]},${flashCol[2]},${Math.min(1, flash)})`;
      ctx.fillRect(0, 0, W, H); ctx.restore();
    }
  }
}

/* ---------------- screen-space FX helpers ---------------- */
function drawGlowSprite(g, spr, x, y, r, alpha) {
  if (alpha <= 0.004) return;
  g.globalAlpha = Math.min(1, alpha);
  g.drawImage(spr, x - r, y - r, r * 2, r * 2);
  g.globalAlpha = 1;
}

/* Cheap analytic glow: a single radial-gradient rect. Uses device-space blit so it
   never scales a bitmap. Cached per context+colour. */
function glowOn(g, x, y, r, style, alpha) {
  if (alpha <= .004 || r <= .5) return;
  if (!g.__glowCache) g.__glowCache = {};
  let grd = g.__glowCache[style];
  if (!grd) {
    grd = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    const STOPS = {
      amber: [[0, 'rgba(255,226,170,.85)'], [.3, 'rgba(255,196,110,.4)'], [.65, 'rgba(255,170,80,.08)'], [1, 'rgba(255,150,60,0)']],
      white: [[0, 'rgba(255,255,250,.95)'], [.32, 'rgba(255,243,215,.45)'], [.68, 'rgba(255,225,180,.08)'], [1, 'rgba(255,215,170,0)']],
      violet: [[0, 'rgba(214,186,255,.8)'], [.35, 'rgba(160,110,255,.32)'], [.7, 'rgba(110,70,220,.06)'], [1, 'rgba(90,50,200,0)']],
      burgundy: [[0, 'rgba(255,190,220,.8)'], [.35, 'rgba(255,80,150,.34)'], [.7, 'rgba(200,30,110,.07)'], [1, 'rgba(160,10,90,0)']],
      gold: [[0, 'rgba(255,246,214,.92)'], [.3, 'rgba(255,214,120,.45)'], [.66, 'rgba(230,170,60,.08)'], [1, 'rgba(200,140,40,0)']],
    };
    (STOPS[style] || STOPS.amber).forEach(([o, c]) => grd.addColorStop(o, c));
    g.__glowCache[style] = grd;
  }
  g.save();
  g.globalCompositeOperation = 'lighter';
  g.globalAlpha = Math.min(1, alpha);
  g.translate(x, y);
  g.scale(r, r);
  g.fillStyle = grd;
  g.fillRect(-1, -1, 2, 2);
  g.restore();
}
/* Vector glow without composite-mode juggling (caller may set 'lighter' itself). */
function glowArc(g, x, y, r, alpha) {
  if (alpha <= .004 || r <= .5) return;
  if (!g.__arcGlow) {
    g.__arcGlow = [
      [0, 'rgba(255,240,200,.55)'], [.35, 'rgba(255,205,120,.26)'],
      [.72, 'rgba(255,175,90,.05)'], [1, 'rgba(255,150,60,0)'],
    ];
  }
  if (!g.__arcGrad) {
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.__arcGlow.forEach(([o, c]) => gr.addColorStop(o, c));
    g.__arcGrad = gr;
  }
  g.save();
  g.translate(x, y); g.scale(r, r);
  g.globalAlpha = Math.min(1, alpha);
  g.fillStyle = g.__arcGrad;
  g.fillRect(-1, -1, 2, 2);
  g.restore();
}
function ringOn(g, x, y, r, alpha, width = 2, color = 'rgba(255,235,190,.9)') {
  if (alpha <= .004 || r <= 1) return;
  g.save();
  g.globalAlpha = Math.min(1, alpha);
  g.strokeStyle = color;
  g.lineWidth = width;
  g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke();
  g.restore();
}
function drawRingGlow(g, spr, x, y, r, alpha, rot = 0, stretchY = 1) {
  if (alpha <= 0.004) return;
  g.save(); g.translate(x, y); g.rotate(rot); g.scale(1, stretchY);
  g.globalAlpha = Math.min(1, alpha);
  g.drawImage(spr, -r, -r, r * 2, r * 2);
  g.globalAlpha = 1; g.restore();
}
function drawStar(g, x, y, r, points, inner, rot, fill, alpha = 1) {
  g.save(); g.beginPath(); g.translate(x, y); g.rotate(rot);
  for (let i = 0; i < points * 2; i++) {
    const a = i / (points * 2) * TAU - Math.PI / 2;
    const rr = i % 2 ? r * inner : r;
    i ? g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : g.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  g.closePath(); g.globalAlpha = alpha; g.fillStyle = fill; g.fill(); g.globalAlpha = 1; g.restore();
}
function drawPolygon(g, x, y, r, sides, rot, fill, stroke = null, lw = 1.5) {
  g.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = i / sides * TAU + rot;
    i ? g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r) : g.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  g.closePath();
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
}
