import { Noise, BIOMES, biomeAt } from './noise.js';
import { B, BLOCKS, isOpaque, isSolid, isAir } from './blocks.js';

export const CHUNK = 16;
export const HEIGHT = 96;
export const WATER_LEVEL = 34;

export class World {
  constructor(seed = 20260101) {
    this.seed = seed | 0;
    this.noise = new Noise(this.seed);
    this.chunks = new Map();
    this.edits = new Map();
  }

  static key(cx, cz) { return `${cx},${cz}`; }
  static bkey(x, y, z) { return `${x},${y},${z}`; }

  // ---- Сохранение правок ----
  saveEdits() {
    const out = {};
    for (const [k, m] of this.edits) {
      const o = {};
      for (const [p, id] of m) o[p] = id;
      out[k] = o;
    }
    try {
      localStorage.setItem(`carbocraft2:edits:${this.seed}`, JSON.stringify(out));
      return true;
    } catch (e) { console.warn('save failed', e); return false; }
  }

  loadEdits() {
    this.edits.clear();
    try {
      const raw = localStorage.getItem(`carbocraft2:edits:${this.seed}`);
      if (!raw) return 0;
      const out = JSON.parse(raw);
      let n = 0;
      for (const k of Object.keys(out)) {
        const m = new Map();
        for (const p of Object.keys(out[k])) { m.set(p, out[k][p] | 0); n++; }
        if (m.size) this.edits.set(k, m);
      }
      return n;
    } catch (e) { return 0; }
  }

  // ---- Рельеф ----
  continentAt(x, z) {
    const n = this.noise;
    const cont = n.fbm2(x * 0.0025 + 11, z * 0.0025 - 23, 3, 2, 0.5);   // материки
    const hills = n.fbm2(x * 0.011 - 41, z * 0.011 + 17, 4, 2.1, 0.5);   // холмы
    const ridge = 1 - Math.abs(n.fbm2(x * 0.004, z * 0.004, 3, 2, 0.5) * 2 - 1); // хребты
    const mountains = Math.pow(ridge, 3) * Math.max(0, cont - 0.42) * 3.2;
    const small = n.value2(x * 0.07, z * 0.07) * 0.6;

    // База 17 подобрана по замерам: при ней суша занимает ~72%, воды ~28%,
    // медианная глубина 3 блока. Раньше (база 20) воды было 10%, и половина её
    // приходилась на ровно один блок глубины — плоская плёнка без дна.
    let h = 17 + cont * 22 + hills * 14 + small + mountains * 38;
    return Math.max(2, Math.min(HEIGHT - 6, Math.floor(h)));
  }

  // Пещеры: система полостей + вертикальные ходы.
  // surfaceH — высота поверхности в этом столбце. Пещеры не должны подъезжать
  // к самой поверхности: иначе трава висит тонкой коркой над пустотой
  // и вблизи рельеф выглядит «рваным».
  isCave(x, y, z, surfaceH = Infinity) {
    if (y < 3 || y > HEIGHT - 8) return false;

    const n = this.noise;

    // Редкие провалы до самой поверхности — «входы» в пещеры, чтобы их
    // было видно снаружи. Считаем только у самого верха столбца.
    const nearSurface = y > surfaceH - 4;
    if (nearSurface) {
      const opening = n.value3(x * 0.012, 0.5, z * 0.012) > 0.78;
      return opening;
    }

    const a = n.fbm3(x * 0.035, y * 0.055, z * 0.035, 3, 2, 0.5);
    const b = n.fbm3(x * 0.018 + 91, y * 0.024, z * 0.018 - 57, 2, 2, 0.55);
    const cheese = a > 0.64 && b > 0.42;              // крупные каверны
    const worm = Math.abs(a - 0.5) < 0.045 && y < 48; // тонкие проходы
    return cheese || worm;
  }

  // ---- Блоки ----
  blockAt(x, y, z) {
    if (y < 0 || y >= HEIGHT) return B.AIR;
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const c = this.chunks.get(World.key(cx, cz));
    if (!c) return B.AIR;
    return c.getLocal(x - cx * CHUNK, y, z - cz * CHUNK);
  }

  setBlock(x, y, z, id) {
    if (y < 0 || y >= HEIGHT) return false;
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const ckey = World.key(cx, cz);
    const c = this.chunks.get(ckey);
    if (!c) return false;
    const lx = x - cx * CHUNK, lz = z - cz * CHUNK;
    if (!c.setLocal(lx, y, lz, id)) return false;

    let m = this.edits.get(ckey);
    if (!m) { m = new Map(); this.edits.set(ckey, m); }
    m.set(World.bkey(lx, y, lz), id);
    c.dirty = true;
    if (lx === 0) this.markDirty(cx - 1, cz);
    if (lx === CHUNK - 1) this.markDirty(cx + 1, cz);
    if (lz === 0) this.markDirty(cx, cz - 1);
    if (lz === CHUNK - 1) this.markDirty(cx, cz + 1);
    return true;
  }

  markDirty(cx, cz) {
    const c = this.chunks.get(World.key(cx, cz));
    if (c) c.dirty = true;
  }

  // ---- Чанки ----
  getChunk(cx, cz) { return this.chunks.get(World.key(cx, cz)) || null; }

  ensureChunk(cx, cz) {
    const key = World.key(cx, cz);
    let c = this.chunks.get(key);
    if (c) return c;
    c = new Chunk(cx, cz);
    this.generate(c);
    this.applyEdits(c);
    this.chunks.set(key, c);
    return c;
  }

  removeChunk(cx, cz) { this.chunks.delete(World.key(cx, cz)); }

  applyEdits(c) {
    const m = this.edits.get(World.key(c.cx, c.cz));
    if (!m) return;
    for (const [p, id] of m) {
      const [x, y, z] = p.split(',').map(Number);
      c.setLocal(x, y, z, id);
    }
  }

  // ---- Богатая генерация ----
  generate(c) {
    const ox = c.cx * CHUNK, oz = c.cz * CHUNK;
    c.biome = new Uint8Array(CHUNK * CHUNK);
    c.heights = new Int16Array(CHUNK * CHUNK);
    const BIOME_IDS = { beach: 0, plains: 1, forest: 2, desert: 3, snow: 4, mountains: 5 };

    for (let lz = 0; lz < CHUNK; lz++) {
      for (let lx = 0; lx < CHUNK; lx++) {
        const wx = ox + lx, wz = oz + lz;
        const h = this.continentAt(wx, wz);
        const biome = biomeAt(wx, wz, this.noise, h, WATER_LEVEL);
        c.heights[lz * CHUNK + lx] = h;
        c.biome[lz * CHUNK + lx] = BIOME_IDS[biome];

        // Слой камня + поверхность
        for (let y = 0; y <= h; y++) {
          let id = B.STONE;
          if (y === 0) id = B.BEDROCK;
          else if (y === h) {
            if (biome === 'desert') id = B.SAND;
            else if (biome === 'beach') id = h < WATER_LEVEL ? B.SAND : B.SAND;
            else if (biome === 'snow') id = B.SNOW;
            else if (biome === 'mountains') id = h > 70 ? B.SNOW : (h > 60 ? B.STONE : B.GRASS);
            else id = B.GRASS;
          } else if (y > h - 3) {
            id = (biome === 'desert' || biome === 'beach') ? B.SAND : B.DIRT;
          } else if (y > h - 6 && this.noise.value3(wx * 0.1, y * 0.1, wz * 0.1) > 0.82) {
            id = B.GRAVEL;
          }
          if (id !== B.BEDROCK && this.isCave(wx, y, wz, h)) id = B.AIR;
          c.setLocal(lx, y, lz, id);
        }

        // Вода
        for (let y = h + 1; y <= WATER_LEVEL; y++) c.setLocal(lx, y, lz, B.WATER);

        // Растительность
        if (h > WATER_LEVEL && !this.isCave(wx, h, wz, h)) {
          const r = this.noise.hash2(wx * 17 + 3, wz * 23 + 9);
          if (biome === 'plains' || biome === 'forest') {
            const density = biome === 'forest' ? 0.55 : 0.22;
            if (r < density) c.setLocal(lx, h + 1, lz, B.TALL_GRASS);
            else if (r < density + 0.035) c.setLocal(lx, h + 1, lz, this.noise.hash2(wx, wz) > 0.5 ? B.FLOWER_RED : B.FLOWER_YELLOW);
          }
        }
      }
    }

    // Деревья (по одному-двум на чанк, с заходом за границы)
    this.plantTrees(c, ox, oz);
    c.dirty = true;
  }

  plantTrees(c, ox, oz) {
    for (let lz = -3; lz < CHUNK + 3; lz++) {
      for (let lx = -3; lx < CHUNK + 3; lx++) {
        const wx = ox + lx, wz = oz + lz;
        const r = this.noise.hash2(wx * 61 + 7, wz * 37 + 13);
        const h = this.continentAt(wx, wz);
        if (h <= WATER_LEVEL + 1) continue;
        if (this.isCave(wx, h, wz)) continue;
        const biome = biomeAt(wx, wz, this.noise, h, WATER_LEVEL);
        const threshold = biome === 'forest' ? 0.955 : (biome === 'plains' ? 0.988 : 0.999);
        if (r < threshold) continue;

        const trunkH = 5 + Math.floor(this.noise.hash2(wx + 5, wz + 11) * 3);
        // ствол
        for (let i = 1; i <= trunkH; i++) this.setTreeBlock(c, lx, h + i, lz, B.WOOD);
        // крона: несколько слоёв
        const top = h + trunkH;
        for (let dy = -1; dy <= 2; dy++) {
          const rad = dy <= 0 ? 2 : (dy === 1 ? 1 : 0);
          for (let dx = -rad; dx <= rad; dx++) {
            for (let dz = -rad; dz <= rad; dz++) {
              if (dx === 0 && dz === 0 && dy <= 1) continue;
              if (Math.abs(dx) === 2 && Math.abs(dz) === 2 && this.noise.hash2(wx + dx, wz + dz) > 0.4) continue;
              this.setTreeBlock(c, lx + dx, top + dy, lz + dz, B.LEAVES);
            }
          }
        }
        this.setTreeBlock(c, lx, top + 3, lz, B.LEAVES);
      }
    }
  }

  setTreeBlock(c, lx, y, lz, id) {
    // пишем только если попадает в этот чанк
    if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK) return;
    if (y < 0 || y >= HEIGHT) return;
    const cur = c.getLocal(lx, y, lz);
    if (cur === B.AIR || cur === B.LEAVES || cur === B.TALL_GRASS || cur === B.WATER) {
      c.setLocal(lx, y, lz, id);
    }
  }
}

export class Chunk {
  constructor(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    this.blocks = new Uint8Array(CHUNK * HEIGHT * CHUNK);
    this.biome = null;
    this.heights = null;
    this.dirty = true;
    this.mesh = null;       // непрозрачный
    this.transMesh = null;  // прозрачный (вода, листва, трава)
    this.plantMesh = null;
    this.glassMesh = null;  // стекло, лёд
    this.waterMesh = null;  // вода (свой шейдер с волнами)
  }

  index(x, y, z) { return (y * CHUNK + z) * CHUNK + x; }
  inBounds(x, y, z) { return x >= 0 && x < CHUNK && z >= 0 && z < CHUNK && y >= 0 && y < HEIGHT; }

  getLocal(x, y, z) {
    if (!this.inBounds(x, y, z)) return B.AIR;
    return this.blocks[this.index(x, y, z)];
  }

  setLocal(x, y, z, id) {
    if (!this.inBounds(x, y, z)) return false;
    this.blocks[this.index(x, y, z)] = id;
    return true;
  }
}
