/* GTA VIBE LINE — core engine: city data, collisions, particles, camera, input. */
'use strict';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/* ---------------- world grid ----------------
   City is a grid of rectangular blocks separated by roads. Roads are the gaps.
   Blocks are stored as solid rectangles; vehicles/pedestrians collide against them. */
const WORLD = (() => {
  const CELL = 340, ROAD = 170, COLS = 9, ROWS = 8;
  const blocks = [];
  const rnd = mulberry32(20261205);
  const PAL = [
    { body: '#1a2436', roof: '#243452', trim: '#2f4568', neon: 'rgba(110,231,255,.5)' },
    { body: '#241a2c', roof: '#332445', trim: '#4a3560', neon: 'rgba(255,110,199,.5)' },
    { body: '#1e2a24', roof: '#294038', trim: '#38594d', neon: 'rgba(150,255,200,.4)' },
    { body: '#2a2118', roof: '#3f3222', trim: '#5c4a30', neon: 'rgba(255,200,120,.5)' },
    { body: '#141b28', roof: '#1d2940', trim: '#283a5c', neon: 'rgba(160,180,255,.45)' },
  ];
  for (let by = 0; by < ROWS; by++) {
    for (let bx = 0; bx < COLS; bx++) {
      const r = rnd();
      const x = bx * CELL + ROAD, y = by * CELL + ROAD;
      const w = CELL - ROAD, h = CELL - ROAD;
      if (r < .04) { // water
        blocks.push({ x, y, w, h, type: 'water' });
      } else if (r < .10) { // park
        blocks.push({ x, y, w, h, type: 'park' });
      } else if (r < .14) { // parking lot (adds life to streets)
        blocks.push({ x, y, w, h, type: 'lot' });
      } else {
        const pal = PAL[Math.floor(rnd() * PAL.length)];
        const sub = [];
        const n = 1 + Math.floor(rnd() * 3);
        for (let i = 0; i < n; i++) {
          const bw = 90 + rnd() * (w - 140), bh = 80 + rnd() * (h - 130);
          const px = x + 30 + rnd() * Math.max(4, w - bw - 60);
          const py = y + 30 + rnd() * Math.max(4, h - bh - 60);
          sub.push({ x: px, y: py, w: bw, h: bh, floors: 2 + Math.floor(rnd() * 9), pal });
        }
        blocks.push({ x, y, w, h, type: 'urban', sub });
      }
    }
  }
  return {
    CELL, ROAD, COLS, ROWS, blocks,
    W: COLS * CELL, H: ROWS * CELL,
    onRoad(x, y) {
      const mx = ((x % CELL) + CELL) % CELL, my = ((y % CELL) + CELL) % CELL;
      return mx < ROAD / 2 || mx > CELL - ROAD / 2 || my < ROAD / 2 || my > CELL - ROAD / 2;
    },
    solidAt(x, y) {
      for (const b of blocks) {
        if (b.type === 'water') continue;
        if (x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h) return b;
      }
      return null;
    },
    // push a circle out of block interiors, returns corrected position
    resolve(x, y, r) {
      for (const b of blocks) {
        if (b.type === 'water') continue;
        const px = clamp(x, b.x, b.x + b.w), py = clamp(y, b.y, b.y + b.h);
        const dx = x - px, dy = y - py, d = Math.hypot(dx, dy);
        if (d > 0 && d < r) {
          x = px + dx / d * r; y = py + dy / d * r;
        } else if (d === 0) {
          // inside: push to nearest edge
          const l = x - b.x, rr = b.x + b.w - x, t = y - b.y, bb = b.y + b.h - y;
          const m = Math.min(l, rr, t, bb);
          if (m === l) x = b.x - r; else if (m === rr) x = b.x + b.w + r;
          else if (m === t) y = b.y - r; else y = b.y + b.h + r;
        }
      }
      return { x, y };
    },
    // is a point inside the city's playable bounds?
    inBounds(x, y, m = 0) {
      return x > -m && y > -m && x < this.W + m && y < this.H + m;
    },
    randomRoadPoint(rnd2) {
      const rr = rnd2 || Math.random;
      const bx = Math.floor(rr() * COLS), by = Math.floor(rr() * ROWS);
      return { x: bx * CELL + CELL / 2, y: by * CELL + CELL / 2 };
    },
  };
})();

/* ---------------- camera ---------------- */
const CAM = { x: 0, y: 0, zoom: 1, shake: 0 };

/* ---------------- input ---------------- */
const INPUT = {
  keys: {}, mouse: { x: 0, y: 0, down: false },
  axis() {
    let x = 0, y = 0;
    const k = this.keys;
    if (k.KeyA || k.ArrowLeft) x -= 1;
    if (k.KeyD || k.ArrowRight) x += 1;
    if (k.KeyW || k.ArrowUp) y -= 1;
    if (k.KeyS || k.ArrowDown) y += 1;
    const m = Math.hypot(x, y) || 1;
    return { x: x / m, y: y / m };
  },
  pressed: new Set(),
  press(code) { this.pressed.add(code); },
  consume(code) { const had = this.pressed.has(code); this.pressed.delete(code); return had; },
};

/* ---------------- particles ---------------- */
class Particles {
  constructor(max = 900) {
    this.max = max; this.n = 0;
    this.p = new Float32Array(max * 6); // x y vx vy life maxlife
    this.size = new Float32Array(max);
    this.col = new Uint8Array(max);
  }
  emit(x, y, vx, vy, life, size, col = 0) {
    if (this.n >= this.max) return;
    const i = this.n++ * 6;
    this.p[i] = x; this.p[i + 1] = y; this.p[i + 2] = vx; this.p[i + 3] = vy; this.p[i + 4] = life; this.p[i + 5] = life;
    this.size[this.n - 1] = size; this.col[this.n - 1] = col;
  }
  burst(x, y, n, speed, size, col) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU), s = rand(speed * .2, speed);
      this.emit(x, y, Math.cos(a) * s, Math.sin(a) * s, rand(.25, .8), size, col);
    }
  }
  update(dt) {
    let n = this.n;
    for (let i = 0; i < n; i++) {
      const o = i * 6;
      this.p[o + 4] -= dt;
      if (this.p[o + 4] <= 0) {
        n--; const d = n * 6;
        for (let k = 0; k < 6; k++) this.p[o + k] = this.p[d + k];
        this.size[i] = this.size[n]; this.col[i] = this.col[n];
        i--; continue;
      }
      this.p[o] += this.p[o + 2] * dt; this.p[o + 1] += this.p[o + 3] * dt;
      this.p[o + 2] *= Math.pow(.92, dt * 60); this.p[o + 3] *= Math.pow(.92, dt * 60);
    }
    this.n = n;
  }
  draw(g) {
    for (let i = 0; i < this.n; i++) {
      const o = i * 6, t = this.p[o + 4] / this.p[o + 5];
      g.globalAlpha = t * .9;
      g.fillStyle = ['#ffd7a0', '#ff7ec7', '#9ff4ff', '#ff9a5c'][this.col[i]] || '#ffd7a0';
      g.beginPath(); g.arc(this.p[o], this.p[o + 1], this.size[i] * (0.4 + t * .8), 0, TAU); g.fill();
    }
    g.globalAlpha = 1;
  }
}

/* ---------------- save ---------------- */
const Store = {
  KEY: 'gta.vibelive.save',
  load() {
    try { const r = localStorage.getItem(this.KEY); return r ? JSON.parse(r) : null; } catch (e) { return null; }
  },
  save(data) { try { localStorage.setItem(this.KEY, JSON.stringify(data)); } catch (e) { } },
  clear() { try { localStorage.removeItem(this.KEY); } catch (e) { } },
};
