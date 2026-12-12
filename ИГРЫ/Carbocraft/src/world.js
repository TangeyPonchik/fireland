import { Noise, BIOMES, biomeAt } from './noise.js';
import { B, BLOCKS } from './blocks.js';

export const CHUNK = 16;
export const HEIGHT = 96;
export const WATER_LEVEL = 34;

export class World {
  constructor(seed = 20260101) {
    this.seed = seed | 0;
    this.noise = new Noise(this.seed);
    this.chunks = new Map();
    this.edits = new Map();
    // Сколько правок отбраковано при загрузке (битые/вне диапазона)
    this.droppedEdits = 0;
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
    } catch (e) {
      // Переполнение квоты localStorage при огромном количестве правок —
      // сохранение правок стало тихо проваливаться; сообщаем честно.
      console.warn('Не удалось сохранить мир:', e);
      return false;
    }
  }

  loadEdits() {
    this.edits.clear();
    try {
      const raw = localStorage.getItem(`carbocraft2:edits:${this.seed}`);
      if (!raw) return 0;
      const out = JSON.parse(raw);
      if (!out || typeof out !== 'object') return 0;
      let n = 0;
      for (const k of Object.keys(out)) {
        const m = new Map();
        const cells = out[k];
        if (!cells || typeof cells !== 'object') continue;
        for (const p of Object.keys(cells)) {
          const id = cells[p] | 0;
          // Отбраковываем невалидные сохранения: id вне реестра или 0 —
          // такой блок превращался в «невидимую стену» (BLOCKS[id] === undefined).
          if (!Number.isFinite(id) || id < 0 || id >= 256 || (id !== B.AIR && !BLOCKS[id])) { this.droppedEdits++; continue; }
          m.set(p, id); n++;
        }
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

    // База 17 подобрана по замерам: при ней суша занимает ~72%, воды ~28%.
    let h = 17 + cont * 22 + hills * 14 + small + mountains * 38;
    return Math.max(2, Math.min(HEIGHT - 6, Math.floor(h)));
  }

  // Пещеры: система полостей + вертикальные ходы.
  isCave(x, y, z, surfaceH = Infinity) {
    if (y < 3 || y > HEIGHT - 8) return false;
    const n = this.noise;

    const nearSurface = y > surfaceH - 4;
    if (nearSurface) {
      const opening = n.value3(x * 0.012, 0.5, z * 0.012) > 0.78;
      return opening;
    }

    const a = n.fbm3(x * 0.035, y * 0.055, z * 0.035, 3, 2, 0.5);
    const b = n.fbm3(x * 0.018 + 91, y * 0.024, z * 0.018 - 57, 2, 2, 0.55);
    const cheese = a > 0.64 && b > 0.42;
    const worm = Math.abs(a - 0.5) < 0.045 && y < 48;
    return cheese || worm;
  }

  // ---- Блоки ----
  blockAt(x, y, z) {
    if (y < 0 || y >= HEIGHT) return B.AIR;
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const c = this.chunks.get(World.key(cx, cz));
    if (!c) return B.AIR;
    if (y < c.minY || y > c.maxY) return B.AIR; // быстрый выход: в этом слое чанк пуст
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
    if (id !== B.WATER) c.clearWater(lx, y, lz);
    c.dirty = true;
    if (lx === 0) this.markDirty(cx - 1, cz);
    if (lx === CHUNK - 1) this.markDirty(cx + 1, cz);
    if (lz === 0) this.markDirty(cx, cz - 1);
    if (lz === CHUNK - 1) this.markDirty(cx, cz + 1);
    return true;
  }

  // ---- Состояние воды (уровень 1..8 и флаг источника) ----
  setWater(x, y, z, level, source) {
    if (y < 0 || y >= HEIGHT) return;
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const c = this.chunks.get(World.key(cx, cz));
    if (!c) return;
    const lx = x - cx * CHUNK, lz = z - cz * CHUNK;
    if (!c.levels) return;
    const i = c.index(lx, y, lz);
    c.levels[i] = Math.max(1, Math.min(8, level | 0));
    // флаг источника хранится в отдельном бите: 0x80 основного массива
    c.sources[i] = source ? 1 : 0;
  }

  // Уровень воды в точке. ВАЖНО: если воды там нет — 0, а не 8. Раньше
  // «нет данных» отдавалось как 8, и симуляция сравнивала «lv-1 > 8» → никогда
  // не растекалась в воздух.
  waterLevelAt(x, y, z) {
    if (y < 0 || y >= HEIGHT) return 0;
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const c = this.chunks.get(World.key(cx, cz));
    if (!c || !c.levels) return 0;
    const lx = x - cx * CHUNK, lz = z - cz * CHUNK;
    if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK) return 0;
    return c.levels[c.index(lx, y, lz)] || 0;
  }

  isWaterSource(x, y, z) {
    if (y < 0 || y >= HEIGHT) return false;
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const c = this.chunks.get(World.key(cx, cz));
    if (!c || !c.sources) return false;
    const lx = x - cx * CHUNK, lz = z - cz * CHUNK;
    if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK) return false;
    return c.sources[c.index(lx, y, lz)] === 1;
  }

  // Полное удаление воды с записью правки (чтобы после перезагрузки блок остался воздухом)
  clearWaterAt(x, y, z) {
    this.setBlock(x, y, z, B.AIR);
  }

  markDirty(cx, cz) {
    const c = this.chunks.get(World.key(cx, cz));
    if (c) c.dirty = true;
  }

  // Пометить чанк блока и его соседей: после смены блока свет мог измениться
  // в соседнем чанке (факел у границы, открытая «щель» для света).
  markDirtyAround(x, y, z) {
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) this.markDirty(cx + dx, cz + dz);
    }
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

  // Есть ли в чанке правки, которые дорого применять при генерации.
  hasEdits(cx, cz) { return !!this.edits.get(World.key(cx, cz)); }

  applyEdits(c) {
    const m = this.edits.get(World.key(c.cx, c.cz));
    if (!m) return;
    for (const [p, id] of m) {
      // Ключ хранится строкой "lx,y,lz" — разбираем без промежуточного массива
      const a = p.indexOf(','), b = p.indexOf(',', a + 1);
      const x = +p.slice(0, a), y = +p.slice(a + 1, b), z = +p.slice(b + 1);
      c.setLocal(x, y, z, id);
    }
  }

  // Обход прямых соседей (6 направлений) без создания Vec3 на каждый вызов
  forNeighbors(x, y, z, fn) {
    fn(x + 1, y, z, this.blockAt(x + 1, y, z));
    fn(x - 1, y, z, this.blockAt(x - 1, y, z));
    fn(x, y + 1, z, this.blockAt(x, y + 1, z));
    fn(x, y - 1, z, this.blockAt(x, y - 1, z));
    fn(x, y, z + 1, this.blockAt(x, y, z + 1));
    fn(x, y, z - 1, this.blockAt(x, y, z - 1));
  }

  // ---- Генерация ----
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
        if (h < c.minY) c.minY = h;
        if (WATER_LEVEL > c.maxY) c.maxY = WATER_LEVEL;

        for (let y = 0; y <= h; y++) {
          let id = B.STONE;
          if (y === 0) id = B.BEDROCK;
          else if (y === h) {
            if (biome === 'desert') id = B.SAND;
            else if (biome === 'beach') id = B.SAND; // пляж всегда песчаный, и под водой тоже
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

        // Вода — источник (уровень 8) с самого начала: из неё расходятся
        // потоки на рельефе и остаются стабильными.
        for (let y = h + 1; y <= WATER_LEVEL; y++) {
          c.setLocal(lx, y, lz, B.WATER);
          c.setLevel(lx, y, lz, 8, true);
        }

        // Глина на дне мелких водоёмов
        if (h < WATER_LEVEL && h > WATER_LEVEL - 4 && this.noise.hash2(wx * 5 + 1, wz * 7 + 3) < 0.35) {
          c.setLocal(lx, h, lz, B.CLAY);
        }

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
        if (this.isCave(wx, h, wz, h)) continue;
        const biome = biomeAt(wx, wz, this.noise, h, WATER_LEVEL);
        const threshold = biome === 'forest' ? 0.955 : (biome === 'plains' ? 0.988 : 0.999);
        if (r < threshold) continue;

        const trunkH = 5 + Math.floor(this.noise.hash2(wx + 5, wz + 11) * 3);
        for (let i = 1; i <= trunkH; i++) this.setTreeBlock(c, lx, h + i, lz, B.WOOD);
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
    // Уровень воды для каждого блока (0 — здесь не вода)
    this.levels = new Uint8Array(CHUNK * HEIGHT * CHUNK);
    // Флаг «источник» для воды
    this.sources = new Uint8Array(CHUNK * HEIGHT * CHUNK);
    // Свет источников (BFS), заполняется при сборке меша
    this.light = null;
    this.biome = null;
    this.heights = null;
    this.minY = HEIGHT;
    this.maxY = 0;
    this.dirty = true;
    this.lightDirty = false;
    this.mesh = null;       // непрозрачный
    this.transMesh = null;  // прозрачный (листва)
    this.plantMesh = null;
    this.glassMesh = null;  // стекло, лёд, решётка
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
    if (id !== B.AIR) {
      if (y < this.minY) this.minY = y;
      if (y > this.maxY) this.maxY = y;
    }
    return true;
  }

  setLevel(x, y, z, level, source) {
    if (!this.inBounds(x, y, z)) return;
    const i = this.index(x, y, z);
    this.levels[i] = level;
    this.sources[i] = source ? 1 : 0;
    if (y < this.minY) this.minY = y;
    if (y > this.maxY) this.maxY = y;
  }

  clearWater(x, y, z) {
    if (!this.inBounds(x, y, z)) return;
    const i = this.index(x, y, z);
    this.levels[i] = 0;
    this.sources[i] = 0;
  }

  // Перестроить границы minY/maxY (после массовых изменений)
  recomputeBounds() {
    let lo = HEIGHT, hi = 0;
    for (let i = 0; i < this.blocks.length; i++) {
      if (!this.blocks[i]) continue;
      const y = (i / (CHUNK * CHUNK)) | 0;
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
    this.minY = lo;
    this.maxY = hi;
  }
}
