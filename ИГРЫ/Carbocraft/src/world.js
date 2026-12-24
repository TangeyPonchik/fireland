import { Noise, BIOMES, biomeAt, landBiomeAt } from './noise.js?v=1310';
import { B, BLOCKS } from './blocks.js?v=1310';
import { storage } from './storage.js?v=1310';
import { captureVersionBeforeSave, EDITS_PREFIX, META_PREFIX, PROGRAMS_PREFIX } from './versions.js?v=1310';
import { lavaRiverCellsForChunk } from './lavarivers.js?v=1310';

export const CHUNK = 16;
export const HEIGHT = 96;
export const WATER_LEVEL = 34;
// Верхний уровень лавы в морях и реках. Он выше уровня воды: бассейн
// Лавового моря вырезается в суше, а не на дне океана.
export const LAVA_LEVEL = 41;
export const MAX_PROGRAM_LINES = 64;

export class World {
  constructor(seed = 20260101, storageId = seed) {
    this.seed = seed | 0;
    // Идентификатор записи в реестре миров. У старых миров и тестов это seed;
    // новые миры получают собственный id, чтобы два мира с разными seed и
    // одинаковой историей правок не перезаписывали друг друга.
    this.storageId = String(storageId);
    this.noise = new Noise(this.seed);
    this.chunks = new Map();
    this.edits = new Map();
    // Метаданные (поворот двери/ступени, пол/потолок плиты) хранятся
    // отдельной картой, чтобы старый формат правок блоков остался читаемым.
    this.metaEdits = new Map();
    // Программы Компьютеров: ключ "x,y,z" -> массив строк. Хранятся отдельно
    // от правок блоков, чтобы /reset и восстановление версий не теряли код.
    this.programs = new Map();
    this._lastSavedPrograms = null;
    this._riverCache = new Map();
    // Наблюдатель изменений для истории Undo/Redo (см. history.js).
    this.onEdit = null;
    // Сколько правок отбраковано при загрузке (битые/вне диапазона)
    this.droppedEdits = 0;
    // Последние записанные JSON правок/метаданных: автосохранение раз в 5 с
    // не должно перезаписывать то же самое и плодить пустые снимки версий.
    this._lastSavedEdits = null;
    this._lastSavedMeta = null;
  }

  static key(cx, cz) { return `${cx},${cz}`; }
  // Быстрый числовой ключ для Map чанков. Строковый ключ остаётся только
  // для сохранений правок (формат JSON не меняется, меняется только хранилище).
  static chunkKey(cx, cz) { return Math.imul(cx & 0xffff, 65536) + (cz & 0xffff); }
  static bkey(x, y, z) { return `${x},${y},${z}`; }

  // ---- Сохранение правок ----
  saveEdits() {
    const out = {};
    for (const [k, m] of this.edits) {
      const o = {};
      for (const [p, id] of m) o[p] = id;
      out[k] = o;
    }
    const metaOut = {};
    for (const [k, m] of this.metaEdits) {
      if (!m.size) continue;
      const o = {};
      for (const [p, mv] of m) o[p] = mv & 7;
      metaOut[k] = o;
    }
    let editsJson, metaJson;
    try {
      editsJson = JSON.stringify(out);
      metaJson = Object.keys(metaOut).length ? JSON.stringify(metaOut) : null;
    } catch (e) {
      console.warn('Не удалось сохранить мир:', e);
      return false;
    }
    let programsJson = null;
    try {
      if (this.programs.size) {
        const po = {};
        for (const [k, lines] of this.programs) {
          if (Array.isArray(lines) && lines.length) po[k] = lines.slice(0, MAX_PROGRAM_LINES);
        }
        if (Object.keys(po).length) programsJson = JSON.stringify(po);
      }
    } catch (e) {
      console.warn('Не удалось сохранить программы Компьютеров:', e);
      return false;
    }
    const editsChanged = editsJson !== this._lastSavedEdits || metaJson !== this._lastSavedMeta;
    const programsChanged = programsJson !== this._lastSavedPrograms;
    // Ничего не изменилось с прошлой записи — не трогаем хранилище и версии.
    if (!editsChanged && !programsChanged) return true;
    try {
      // Автоснимок предыдущей версии — строго до перезаписи ключей мира.
      if (editsChanged) {
        try { captureVersionBeforeSave(this.storageId); } catch { /* снимок не должен мешать сохранению */ }
        // storage.setItem в режиме IndexedDB только ставит запись в очередь на
        // фоне; долговечность подтверждает storage.flush() (см. main.js).
        storage.setItem(`${EDITS_PREFIX}${this.storageId}`, editsJson);
        if (metaJson) {
          storage.setItem(`${META_PREFIX}${this.storageId}`, metaJson);
        } else {
          storage.removeItem(`${META_PREFIX}${this.storageId}`);
        }
      }
      if (programsChanged) {
        if (programsJson) storage.setItem(`${PROGRAMS_PREFIX}${this.storageId}`, programsJson);
        else storage.removeItem(`${PROGRAMS_PREFIX}${this.storageId}`);
      }
      if (editsChanged) {
        this._lastSavedEdits = editsJson;
        this._lastSavedMeta = metaJson;
      }
      if (programsChanged) this._lastSavedPrograms = programsJson;
      return true;
    } catch (e) {
      // Ошибка записи (нет доступа к хранилищу/переполнение) — сообщаем честно.
      // Асинхронные ошибки IndexedDB видны через storage.lastError и flush().
      console.warn('Не удалось сохранить мир:', e);
      return false;
    }
  }

  loadEdits() {
    this.edits.clear();
    this.metaEdits.clear();
    try {
      const raw = storage.getItem(`${EDITS_PREFIX}${this.storageId}`);
      this._lastSavedEdits = raw || null;
      this._lastSavedMeta = null;
      if (!raw) { this.loadPrograms(); return 0; }
      const out = JSON.parse(raw);
      if (!out || typeof out !== 'object') { this.loadPrograms(); return 0; }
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
      try {
        const mraw = storage.getItem(`${META_PREFIX}${this.storageId}`);
        this._lastSavedMeta = mraw || null;
        const mout = mraw ? JSON.parse(mraw) : null;
        if (mout && typeof mout === 'object') {
          for (const k of Object.keys(mout)) {
            const mem = new Map();
            for (const [p, mv] of Object.entries(mout[k] || {})) {
              const n = Number(mv);
              if (Number.isFinite(n)) mem.set(p, n & 7);
            }
            if (mem.size) this.metaEdits.set(k, mem);
          }
        }
      } catch { /* битые метаданные не мешают открыть блоки */ }
      this.loadPrograms();
      return n;
    } catch (e) { this.loadPrograms(); return 0; }
  }

  // ---- Программы Компьютеров ----
  loadPrograms() {
    this.programs.clear();
    this._lastSavedPrograms = null;
    try {
      const raw = storage.getItem(`${PROGRAMS_PREFIX}${this.storageId}`);
      if (!raw) return 0;
      this._lastSavedPrograms = raw;
      const out = JSON.parse(raw);
      if (!out || typeof out !== 'object') return 0;
      let n = 0;
      for (const [key, list] of Object.entries(out)) {
        if (!/^-?\d+,-?\d+,-?\d+$/.test(key) || !Array.isArray(list)) continue;
        const lines = list
          .map((line) => String(line ?? '').trim())
          .filter(Boolean)
          .slice(0, MAX_PROGRAM_LINES);
        if (!lines.length) continue;
        this.programs.set(key, lines);
        n++;
      }
      return n;
    } catch { return 0; }
  }

  getProgram(x, y, z) {
    const lines = this.programs.get(World.bkey(x, y, z));
    return lines ? lines.slice() : null;
  }

  setProgram(x, y, z, lines) {
    if (!Array.isArray(lines)) return false;
    const clean = lines
      .map((line) => String(line ?? '').trim())
      .filter(Boolean)
      .slice(0, MAX_PROGRAM_LINES);
    const key = World.bkey(x, y, z);
    if (!clean.length) this.programs.delete(key);
    else this.programs.set(key, clean);
    return true;
  }

  deleteProgram(x, y, z) {
    return this.programs.delete(World.bkey(x, y, z));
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
    h = Math.floor(h);
    const landBiome = landBiomeAt(x, z, n);
    // Высоты над уровнем воды меняем только у суши. Это сохраняет долю суши
    // и равенство биомов: каждый из 8 наземных биомов остаётся ~12.5%.
    if (h > WATER_LEVEL + 1) {
      if (landBiome === 'mountains') {
        // Горный пояс поднимаем заметно выше равнин; вершины уходят под снег.
        h += 7 + Math.floor(ridge * 17);
      } else if (landBiome === 'lava_sea') {
        // Бассейн: дно ниже уровня лавы, редкие острова/отмели — выше.
        const island = n.fbm2(x * 0.061 + 121, z * 0.061 - 317, 2, 2, 0.5);
        h = LAVA_LEVEL - 4 + Math.round((island - 0.28) * 19);
        h = Math.max(32, Math.min(LAVA_LEVEL + 8, h));
      }
    }
    return Math.max(2, Math.min(HEIGHT - 6, h));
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

  // «Ледяной пояс» подземелий: отдельный 3D-шум, не зависящий от формы
  // пещер. В холодных биомах там, где значение выше порога, камень
  // превращается в лёд — получаются ледяные гроты с обычными проходами.
  iceZoneAt(x, y, z) {
    return this.noise.fbm3(x * 0.017 + 311, y * 0.06 - 173, z * 0.017 + 577, 2, 2, 0.5);
  }

  // ---- Блоки ----
  blockAt(x, y, z) {
    if (y < 0 || y >= HEIGHT) return B.AIR;
    const cx = x >> 4, cz = z >> 4;
    const c = this.chunks.get(World.chunkKey(cx, cz));
    if (!c) return B.AIR;
    if (y < c.minY || y > c.maxY) return B.AIR; // быстрый выход: в этом слое чанк пуст
    return c.blocks[(y << 8) | ((z & 15) << 4) | (x & 15)];
  }

  // Свет источника в точке (0..15). Нужен мешеру, чтобы не рвать освещение
  // на границе чанков: массив света принадлежит чанку, но факел рядом может
  // стоять в соседнем.
  lightAt(x, y, z) {
    if (y < 0 || y >= HEIGHT) return 0;
    const cx = x >> 4, cz = z >> 4;
    const c = this.chunks.get(World.chunkKey(cx, cz));
    if (!c || !c.light) return 0;
    return c.light[(y << 8) | ((z & 15) << 4) | (x & 15)];
  }

  setBlock(x, y, z, id) {
    if (y < 0 || y >= HEIGHT) return false;
    const cx = x >> 4, cz = z >> 4;
    const ckey = World.key(cx, cz);
    const c = this.chunks.get(World.chunkKey(cx, cz));
    if (!c) return false;
    const lx = x & 15, lz = z & 15;
    const idx = (y << 8) | (lz << 4) | lx;
    const oldId = c.blocks[idx];
    const oldMeta = c.meta[idx] & 7;
    // Снос Компьютера удаляет его программу. Копия oldProgram уходит в
    // onEdit, чтобы Undo/Redo строителя могли вернуть её вместе с блоком.
    let oldProgram = null;
    if (oldId === B.COMPUTER && id !== B.COMPUTER) {
      oldProgram = this.getProgram(x, y, z);
      if (oldProgram) this.programs.delete(World.bkey(x, y, z));
    }
    c.blocks[idx] = id;
    if (id !== B.AIR) {
      if (y < c.minY) c.minY = y;
      if (y > c.maxY) c.maxY = y;
    }

    let m = this.edits.get(ckey);
    if (!m) { m = new Map(); this.edits.set(ckey, m); }
    m.set(World.bkey(lx, y, lz), id);
    if (id !== B.WATER && id !== B.LAVA) c.clearWater(lx, y, lz);
    // Метаданные переживают только смену самого блока: новая ступень/дверь
    // не должна наследовать поворот снесённого соседа.
    c.meta[idx] = 0;
    c.dirty = true;
    // Источник света могли поставить или снести — пересвет обязателен.
    c.lightDirty = true;
    if (lx === 0) this.markDirty(cx - 1, cz);
    if (lx === CHUNK - 1) this.markDirty(cx + 1, cz);
    if (lz === 0) this.markDirty(cx, cz - 1);
    if (lz === CHUNK - 1) this.markDirty(cx, cz + 1);
    if (oldMeta) {
      const mm = this.metaEdits.get(ckey);
      if (mm) {
        mm.delete(World.bkey(lx, y, lz));
        if (!mm.size) this.metaEdits.delete(ckey);
      }
    }
    if (typeof this.onEdit === 'function') {
      this.onEdit({ x, y, z, oldId, oldMeta, newId: id, newMeta: 0, oldProgram });
    }
    return true;
  }

  // Метаданные клетки (поворот двери/ступени, «пол/потолок» плиты).
  metaAt(x, y, z) {
    if (y < 0 || y >= HEIGHT) return 0;
    const cx = x >> 4, cz = z >> 4;
    const c = this.chunks.get(World.chunkKey(cx, cz));
    if (!c || !c.meta) return 0;
    return c.meta[(y << 8) | ((z & 15) << 4) | (x & 15)];
  }

  setMeta(x, y, z, mv) {
    if (y < 0 || y >= HEIGHT) return false;
    const cx = x >> 4, cz = z >> 4;
    const c = this.chunks.get(World.chunkKey(cx, cz));
    if (!c) return false;
    const lx = x & 15, lz = z & 15;
    const idx = (y << 8) | (lz << 4) | lx;
    const oldMeta = c.meta[idx] & 7;
    const nextMeta = mv & 7;
    c.meta[idx] = nextMeta;
    const ckey = World.key(cx, cz);
    let mm = this.metaEdits.get(ckey);
    if (nextMeta) {
      if (!mm) { mm = new Map(); this.metaEdits.set(ckey, mm); }
      mm.set(World.bkey(lx, y, lz), nextMeta);
    } else if (mm) {
      mm.delete(World.bkey(lx, y, lz));
      if (!mm.size) this.metaEdits.delete(ckey);
    }
    c.dirty = true;
    if (lx === 0) this.markDirty(cx - 1, cz);
    if (lx === CHUNK - 1) this.markDirty(cx + 1, cz);
    if (lz === 0) this.markDirty(cx, cz - 1);
    if (lz === CHUNK - 1) this.markDirty(cx, cz + 1);
    if (typeof this.onEdit === 'function') {
      this.onEdit({ x, y, z, oldId: c.blocks[idx], oldMeta, newId: c.blocks[idx], newMeta: nextMeta });
    }
    return true;
  }

  // ---- Состояние жидкостей (уровень 1..8 и флаг источника) ----
  // Массивы levels/sources общие для воды и лавы: в клетке может быть только
  // одна жидкость, поэтому второй 32-КБ массив на чанк не нужен.
  setWater(x, y, z, level, source) {
    if (y < 0 || y >= HEIGHT) return;
    const cx = x >> 4, cz = z >> 4;
    const c = this.chunks.get(World.chunkKey(cx, cz));
    if (!c) return;
    if (!c.levels) return;
    const i = (y << 8) | ((z & 15) << 4) | (x & 15);
    c.levels[i] = Math.max(1, Math.min(8, level | 0));
    // флаг источника хранится в отдельном бите: 0x80 основного массива
    c.sources[i] = source ? 1 : 0;
  }

  // Уровень воды в точке. ВАЖНО: если воды там нет — 0, а не 8. Раньше
  // «нет данных» отдавалось как 8, и симуляция сравнивала «lv-1 > 8» → никогда
  // не растекалась в воздух.
  waterLevelAt(x, y, z) {
    if (y < 0 || y >= HEIGHT) return 0;
    const cx = x >> 4, cz = z >> 4;
    const c = this.chunks.get(World.chunkKey(cx, cz));
    if (!c || !c.levels) return 0;
    return c.levels[(y << 8) | ((z & 15) << 4) | (x & 15)] || 0;
  }

  isWaterSource(x, y, z) {
    if (y < 0 || y >= HEIGHT) return false;
    const cx = x >> 4, cz = z >> 4;
    const c = this.chunks.get(World.chunkKey(cx, cz));
    if (!c || !c.sources) return false;
    return c.sources[(y << 8) | ((z & 15) << 4) | (x & 15)] === 1;
  }

  setLava(x, y, z, level, source) { this.setWater(x, y, z, level, source); }

  lavaLevelAt(x, y, z) {
    if (this.blockAt(x, y, z) !== B.LAVA) return 0;
    return this.waterLevelAt(x, y, z);
  }

  isLavaSource(x, y, z) {
    if (this.blockAt(x, y, z) !== B.LAVA) return false;
    return this.isWaterSource(x, y, z);
  }

  // Полное удаление воды с записью правки (чтобы после перезагрузки блок остался воздухом)
  clearWaterAt(x, y, z) {
    this.setBlock(x, y, z, B.AIR);
  }

  markDirty(cx, cz) {
    const c = this.chunks.get(World.chunkKey(cx, cz));
    if (c) c.dirty = true;
  }

  // Пометить чанк блока и его соседей: после смены блока свет мог измениться
  // в соседнем чанке (факел у границы, открытая «щель» для света).
  markDirtyAround(x, y, z) {
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const c = this.chunks.get(World.chunkKey(cx + dx, cz + dz));
        if (c) {
          c.dirty = true;
          // Свет мог измениться и в соседнем чанке (источник у границы).
          c.lightDirty = true;
        }
      }
    }
  }

  // ---- Чанки ----
  getChunk(cx, cz) { return this.chunks.get(World.chunkKey(cx, cz)) || null; }

  ensureChunk(cx, cz) {
    const key = World.chunkKey(cx, cz);
    let c = this.chunks.get(key);
    if (c) return c;
    c = new Chunk(cx, cz);
    this.generate(c);
    this.applyEdits(c);
    this.chunks.set(key, c);
    return c;
  }

  removeChunk(cx, cz) { this.chunks.delete(World.chunkKey(cx, cz)); }

  // Есть ли в чанке правки, которые дорого применять при генерации.
  hasEdits(cx, cz) { return !!this.edits.get(World.key(cx, cz)); }

  applyEdits(c) {
    const m = this.edits.get(World.key(c.cx, c.cz));
    if (!m) return;
    const localMeta = this.metaEdits.get(World.key(c.cx, c.cz));
    for (const [p, id] of m) {
      // Ключ хранится строкой "lx,y,lz" — разбираем без промежуточного массива
      const a = p.indexOf(','), b = p.indexOf(',', a + 1);
      const x = +p.slice(0, a), y = +p.slice(a + 1, b), z = +p.slice(b + 1);
      c.setLocal(x, y, z, id);
      if (localMeta && localMeta.has(p)) {
        const i = (y << 8) | (z << 4) | x;
        if (i >= 0 && i < c.meta.length) c.meta[i] = localMeta.get(p) & 7;
      }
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
    const BIOME_IDS = {
      beach: 0, plains: 1, forest: 2, desert: 3, snow: 4, mountains: 5,
      ice_caves: 6, jungle: 7, volcanic: 8, lava_sea: 9,
    };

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
            else if (biome === 'lava_sea') {
              // Дно и острова: базальт с пеплом; у кромки лавы — обсидиановые
              // отмели, как застывшая корка на берегу.
              const vr = this.noise.hash2(wx * 13 + 5, wz * 19 + 7);
              id = vr < 0.22 ? B.ASH
                : ((h <= LAVA_LEVEL + 1 && vr > 0.60) ? B.OBSIDIAN : B.BASALT);
            }
            else if (biome === 'volcanic') {
              // Базальтовая равнина с пепельными пятнами и редкими выходами магмы.
              const vr = this.noise.hash2(wx * 13 + 5, wz * 19 + 7);
              id = vr < 0.18 ? B.ASH : (vr > 0.993 ? B.MAGMA : B.BASALT);
            }
            else id = B.GRASS;
          } else if (y > h - 3) {
            id = (biome === 'desert' || biome === 'beach') ? B.SAND
              : (biome === 'volcanic' || biome === 'lava_sea') ? B.BASALT : B.DIRT;
          } else if (y > h - 6 && this.noise.value3(wx * 0.1, y * 0.1, wz * 0.1) > 0.82) {
            id = B.GRAVEL;
          }
          // Глубинный камень ниже глубины 24 — пещеры выглядят «иным миром»,
          // а светокамень/изумруды в MC-стиле ищутся в глубине.
          if (id === B.STONE && y < 24) id = B.DEEPSLATE;
          // Руды: медь-изумруд/уголь/железо назовём «искры» — два декоративных
          // камня, которые «выколоты» из руды, попадаются в пещерах.
          if (id === B.STONE || id === B.DEEPSLATE) {
            const ore = this.oreAt(wx, y, wz);
            if (ore) id = ore;
          }
          if (id !== B.BEDROCK && this.isCave(wx, y, wz, h)) id = B.AIR;
          // Ледяные пещеры: под снежными землями часть подземелья в «ледяном
          // поясе» становится льдом. Пещерные полости (AIR) остаются
          // проходимыми, поэтому по ледяным гротам можно ходить.
          if (id !== B.AIR && id !== B.BEDROCK && biome === 'snow' && y >= 6 && y <= h - 5
              && this.iceZoneAt(wx, y, wz) > 0.56) {
            const ir = this.noise.hash3(wx * 7 + 2, y * 11 + 5, wz * 5 + 9);
            id = ir < 0.42 ? B.ICE : (ir < 0.80 ? B.PACKED_ICE : B.BLUE_ICE);
          }
          c.setLocal(lx, y, lz, id);
        }

        // Вода — источник (уровень 8) с самого начала: из неё расходятся
        // потоки на рельефе и остаются стабильными.
        for (let y = h + 1; y <= WATER_LEVEL; y++) {
          c.setLocal(lx, y, lz, B.WATER);
          c.setLevel(lx, y, lz, 8, true);
        }
        // Лавовое море: всё ниже LAVA_LEVEL — источник лавы. Лава не
        // растекается сама при генерации, но остаётся полноценной жидкостью
        // для симуляции после изменения соседних блоков.
        if (biome === 'lava_sea' && h < LAVA_LEVEL) {
          for (let y = h + 1; y <= LAVA_LEVEL; y++) {
            c.setLocal(lx, y, lz, B.LAVA);
            c.setLevel(lx, y, lz, 8, true);
          }
          if (LAVA_LEVEL > c.maxY) c.maxY = LAVA_LEVEL;
        }

        // Глина на дне мелких водоёмов
        if (biome !== 'lava_sea' && h < WATER_LEVEL && h > WATER_LEVEL - 4 && this.noise.hash2(wx * 5 + 1, wz * 7 + 3) < 0.35) {
          c.setLocal(lx, h, lz, B.CLAY);
        }

        // Растительность
        if (h > WATER_LEVEL && biome !== 'lava_sea' && !this.isCave(wx, h, wz, h)) {
          const r = this.noise.hash2(wx * 17 + 3, wz * 23 + 9);
          if (biome === 'plains' || biome === 'forest') {
            const density = biome === 'forest' ? 0.58 : 0.26;
            if (r < density) c.setLocal(lx, h + 1, lz, B.TALL_GRASS);
            else if (r < density + 0.05) c.setLocal(lx, h + 1, lz, this.noise.hash2(wx, wz) > 0.5 ? B.FLOWER_RED : B.FLOWER_YELLOW);
          } else if (biome === 'snow' && r < 0.08) {
            // Снежный биом: редкие «сугробы» — придают пустоши объём
            c.setLocal(lx, h + 1, lz, B.SNOW);
          } else if (biome === 'desert' && r < 0.02) {
            c.setLocal(lx, h + 1, lz, B.TALL_GRASS);
          } else if (biome === 'jungle') {
            // Джунгли: густая трава, папоротники, редкие цветы и бамбук.
            if (r < 0.52) c.setLocal(lx, h + 1, lz, B.TALL_GRASS);
            else if (r < 0.68) c.setLocal(lx, h + 1, lz, B.FERN);
            else if (r < 0.705) c.setLocal(lx, h + 1, lz, B.FLOWER_RED);
            else if (r < 0.73) c.setLocal(lx, h + 1, lz, B.FLOWER_YELLOW);
            else if (r < 0.75) {
              // Бамбук растёт столбиком 2–4 блока (подряд, без опоры сверху).
              const bh = 2 + Math.floor(this.noise.hash2(wx + 3, wz + 5) * 3);
              for (let k = 1; k <= bh; k++) c.setLocal(lx, h + k, lz, B.BAMBOO);
            }
          }
        }
      }
    }

    // Лавовые реки в Вулканических равнинах. Русло вырезается на один блок
    // ниже поверхности; берега заменяются базальтом/пеплом. Карта рек
    // глобальная и детерминированная, поэтому русло цельно на границах чанков.
    const riverCells = lavaRiverCellsForChunk(this.noise, ox, oz, this._riverCache);
    if (riverCells.size) {
      for (const [key, kind] of riverCells) {
        const sp = key.indexOf(',');
        const lx = +key.slice(0, sp), lz = +key.slice(sp + 1);
        const bi = lz * CHUNK + lx;
        if (c.biome[bi] !== BIOME_IDS.volcanic) continue;
        const h = c.heights[bi];
        const wx = ox + lx, wz = oz + lz;
        if (kind === 'lava') {
          if (h <= 2 || h >= HEIGHT) continue;
          c.setLocal(lx, h, lz, B.AIR);
          c.setLocal(lx, h - 1, lz, B.LAVA);
          c.setLevel(lx, h - 1, lz, 8, true);
          if (h - 1 < c.minY) c.minY = h - 1;
        } else {
          const cur = c.getLocal(lx, h, lz);
          if (cur === B.AIR || cur === B.LAVA) continue;
          const r = this.noise.hash2(wx * 7 + 3, wz * 11 + 5);
          c.setLocal(lx, h, lz, r < 0.52 ? B.ASH : B.BASALT);
        }
      }
    }

    // Украшения ледяных пещер: ледяные шипы и светящиеся кристаллы на льду.
    for (let lz = 0; lz < CHUNK; lz++) {
      for (let lx = 0; lx < CHUNK; lx++) {
        const bi = lz * CHUNK + lx;
        if (c.biome[bi] !== BIOME_IDS.snow) continue;
        const wx = ox + lx, wz = oz + lz;
        const h = c.heights[bi];
        for (let y = 6; y <= h - 5; y++) {
          if (c.getLocal(lx, y, lz) !== B.AIR) continue;
          const below = c.getLocal(lx, y - 1, lz);
          if (below !== B.ICE && below !== B.PACKED_ICE && below !== B.BLUE_ICE) continue;
          if (c.getLocal(lx, y + 1, lz) !== B.AIR) continue;
          if (this.iceZoneAt(wx, y, wz) <= 0.56) continue;
          const dr = this.noise.hash3(wx * 3 + 11, y * 17 + 3, wz * 7 + 5);
          if (dr < 0.045) c.setLocal(lx, y, lz, B.ICE_SPIKES);
          else if (dr < 0.050) c.setLocal(lx, y, lz, B.CRYSTAL);
        }
      }
    }

    // Деревья (по одному-двум на чанк, с заходом за границы)
    this.plantTrees(c, ox, oz);
    // Деревни: крошечные дома с дверями, ступенями и светильниками.
    // Локация детерминирована от сида и координат, поэтому мир одинаков.
    this.plantVillages(c, ox, oz);
    c.dirty = true;
  }

  // Руды: чем глубже, тем плотнее. Хеш от координат — без промежуточных объектов.
  oreAt(wx, y, wz) {
    const r = this.noise.hash3(wx * 3 + 1, y * 13 + 7, wz * 5 + 11);
    if (y < 20 && r < 0.011) return B.SMOOTH_STONE;
    if (y < 45 && r < 0.006) return B.ANDESITE;
    return 0;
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
        if (biome === 'lava_sea') continue;
        if (lx >= 0 && lx < CHUNK && lz >= 0 && lz < CHUNK) {
          const surf = c.getLocal(lx, h, lz);
          // Русло реки/лава: ствол не должен вырастать из потока или висеть
          // над вырезанной клеткой.
          if (surf === B.AIR || surf === B.LAVA) continue;
        }
        // Джунгли: выше и гуще обычных дубов. Вулканические равнины —
        // редкие обугленные стволы без листвы. Снег и пустошь — как прежде.
        const threshold = biome === 'jungle' ? 0.94
          : biome === 'forest' ? 0.95
            : biome === 'plains' ? 0.986
              : biome === 'snow' ? 0.995
                : biome === 'volcanic' ? 0.9975 : 0.9995;
        if (r < threshold) continue;

        if (biome === 'volcanic') {
          const trunkH = 3 + Math.floor(this.noise.hash2(wx + 9, wz + 4) * 3);
          for (let i = 1; i <= trunkH; i++) this.setTreeBlock(c, lx, h + i, lz, B.CHARRED_LOG);
          continue;
        }

        if (biome === 'jungle') {
          const trunkH = 7 + Math.floor(this.noise.hash2(wx + 5, wz + 11) * 4);
          for (let i = 1; i <= trunkH; i++) this.setTreeBlock(c, lx, h + i, lz, B.JUNGLE_LOG);
          const top = h + trunkH;
          // Пышная многоярусная крона с «рваными» углами.
          const layers = [[-2, 2], [-1, 3], [0, 3], [1, 2], [2, 1], [3, 0]];
          for (const [dy, rad] of layers) {
            for (let dx = -rad; dx <= rad; dx++) {
              for (let dz = -rad; dz <= rad; dz++) {
                if (dx === 0 && dz === 0 && dy <= 1) continue;
                if (rad > 0 && Math.abs(dx) === rad && Math.abs(dz) === rad
                    && this.noise.hash2(wx + dx * 3, wz + dz * 3) > 0.4) continue;
                this.setTreeBlock(c, lx + dx, top + dy, lz + dz, B.JUNGLE_LEAVES);
              }
            }
          }
          // Лианы свисают с боков ствола. meta — сторона стены, к которой
          // крепится лиана (та же схема, что у лестниц).
          const sides = [[1, 0, 0, 13], [-1, 0, 2, 29], [0, 1, 1, 41], [0, -1, 3, 53]];
          for (const [dx, dz, mv, salt] of sides) {
            for (let i = 1; i < trunkH; i++) {
              const hv = this.noise.hash2(wx * 7 + i * 13 + salt, wz * 5 + salt);
              if (hv > 0.24) continue;
              this.setTreeBlock(c, lx + dx, h + i, lz + dz, B.VINE, mv);
            }
          }
          continue;
        }

        // Обычное дерево (дуб): ствол 5–7 блоков и шапка из листвы.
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

  // ---------- Деревни ----------
  // Крошечные поселения 3×3 чанка: дом 5×5 из досок с дверью, окном, ступенями
  // и светильником на потолке; рядом — колодец из булыжника. Поселение бывает
  // только на равнине, чтобы дом не «въезжал» в склон.
  plantVillages(c, ox, oz) {
    // Регион 48×48 блоков (3×3 чанка) — один шанс на деревню.
    const R = 48;
    const rx = Math.floor(ox / R), rz = Math.floor(oz / R);
    const r = this.noise.hash2(rx * 97 + 13, rz * 71 + 29);
    if (r > 0.30) return;
    // Точка внутри региона, но не у края: дом 7×7 + запас.
    const cx = rx * R + 16 + Math.floor(this.noise.hash2(rx * 31 + 5, rz * 53 + 3) * 16);
    const cz = rz * R + 16 + Math.floor(this.noise.hash2(rx * 17 + 9, rz * 37 + 7) * 16);
    // Попадает ли дом в этот чанк?
    if (cx < ox - 8 || cx > ox + CHUNK + 8 || cz < oz - 8 || cz > oz + CHUNK + 8) return;
    const h0 = this.continentAt(cx, cz);
    if (h0 <= WATER_LEVEL + 1 || h0 > 58) return;
    const biome = biomeAt(cx, cz, this.noise, h0, WATER_LEVEL);
    if (biome !== 'plains' && biome !== 'forest') return;
    this.buildHouse(c, ox, oz, cx, cz, h0);
  }

  // Поставить блок в ЛОКАЛЬНЫХ координатах чанка (всё вне чанка игнорируется —
  // дом дорисует соседний чанк, поскольку точка считается от сида одинаково).
  putLocal(c, lx, y, lz, id, mv = 0) {
    if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK) return;
    if (y < 1 || y >= HEIGHT) return;
    c.setLocal(lx, y, lz, id);
    if (mv) c.meta[c.index(lx, y, lz)] = mv & 7;
  }

  buildHouse(c, ox, oz, cx, cz, h0) {
    const W = 3;   // половина дома (стены по ±3 => 7×7)
    const H = 4;   // высота стен
    const lx = (wx) => wx - ox, lz = (wz) => wz - oz;

    // Нивелируем площадку: пол на h0, стены идут от h0+1 до h0+H.
    for (let dx = -W; dx <= W; dx++) {
      for (let dz = -W; dz <= W; dz++) {
        const wx = cx + dx, wz = cz + dz;
        const gx = lx(wx), gz = lz(wz);
        if (gx < 0 || gx >= CHUNK || gz < 0 || gz >= CHUNK) continue;
        // фундамент/пол
        this.putLocal(c, gx, h0, gz, B.WOOD);
        for (let y = h0 + 1; y <= h0 + H; y++) this.putLocal(c, gx, y, gz, B.AIR);
        const edge = Math.abs(dx) === W || Math.abs(dz) === W;
        if (!edge) continue;
        // стены: по углам — брёвна, между — доски
        const corner = Math.abs(dx) === W && Math.abs(dz) === W;
        for (let y = h0 + 1; y <= h0 + H; y++) {
          this.putLocal(c, gx, y, gz, corner ? B.LOG_COLUMN : B.PLANKS);
        }
      }
    }
    // Крыша: ступени из досок, серёдка — плиты.
    const roofY = h0 + H + 1;
    for (let dx = -W - 1; dx <= W + 1; dx++) {
      for (let dz = -W - 1; dz <= W + 1; dz++) {
        const gx = lx(cx + dx), gz = lz(cz + dz);
        const rim = Math.max(Math.abs(dx), Math.abs(dz));
        if (rim > W + 1) continue;
    // Ступени: полка смотрит к центру дома — для северной/южной кромки
    // (dz<0/dz>0) поворот по Z, для восточной/западной — по X. Раньше для
    // всех кромок ставили один поворот, и крыша была «лесенкой» только с двух
    // сторон.
    const mv = Math.abs(dz) >= Math.abs(dx)
      ? (dz < 0 ? 1 : 3)      // 1=+Z (внутрь), 3=−Z
      : (dx < 0 ? 0 : 2);     // 0=+X, 2=−X
        this.putLocal(c, gx, roofY, gz, rim === W + 1 || rim === W ? B.STAIRS_PLANKS : B.SLAB_STONE, rim === W + 1 || rim === W ? mv : 0);
      }
    }
    // Дверь в южной стене (z = cz + W) — обе половины, как у игрока.
    // Раньше здесь ставилась только нижняя половина БЕЗ поворота: игрок
    // видел крошечную дверь в один блок, которая сбоку выглядела странно.
    // Теперь это дверь в 2 блока, полотно у стены z=+W, петли у −Z.
    // Полотно у внутренней стороны стены (meta 3 — у z=1 клетки, т.е. с
    // внутренней стороны дома при стене на z=+W): раньше meta 0 ставило
    // полотно у z=0 — снаружи стены, «врезанной» в кладку.
    this.putLocal(c, lx(cx), h0 + 1, lz(cz + W), B.DOOR_OAK, 3);
    this.putLocal(c, lx(cx), h0 + 2, lz(cz + W), B.DOOR_TOP, 3);
    // Окна: стеклянная панель в двух стенах на уровне глаз.
    this.putLocal(c, lx(cx - W), h0 + 2, lz(cz), B.PANE_GLASS, 0);
    this.putLocal(c, lx(cx + W), h0 + 2, lz(cz), B.PANE_GLASS, 2);
    // Светильник в доме: фонарь на стене над входом и на дальней стене.
    // Игрок ставит фонари только документацией ПКМ, а в доме без света ночью
    // было черно.
    // Настенные фонари: meta = сторона стены (0=−X, 1=−Z, 2=+X, 3=+Z).
    // Фонарь должен стоять в СОСЕДНЕЙ с стеной клетке, а не заменять саму
    // стену: иначе при meta 3/1 он прикреплён к несуществующему соседу и
    // висит в воздухе. Южная стена (z=+W): клетка внутри дома z=+W−1, стена
    // от неё по +Z → meta 3. Северная (z=−W): клетка z=−W+1, стена по −Z → meta 1.
    this.putLocal(c, lx(cx), h0 + H, lz(cz + W - 1), B.LAMP, 3);
    this.putLocal(c, lx(cx), h0 + H, lz(cz - W + 1), B.LAMP, 1);
    // Внутренние светильники ставим на пол (meta 0 — напольный вариант).
    // Раньше они стояли на высоте h0+H без опоры и висели в воздухе.
    this.putLocal(c, lx(cx), h0 + 1, lz(cz), B.LAMP);
    this.putLocal(c, lx(cx - 2), h0 + 1, lz(cz - 2), B.LAMP);
    // Крыльцо: ступени перед дверью, чтобы в дом можно было зайти.
    this.putLocal(c, lx(cx), h0 + 1, lz(cz + W + 1), B.SLAB_STONE);
    // Дорожка: тропа от двери наружу.
    for (let k = 2; k <= 5; k++) {
      const gx = lx(cx), gz = lz(cz + W + k);
      if (gz < 0 || gz >= CHUNK) continue;
      const gh = this.continentAt(cx, cz + W + k);
      for (let y = gh + 1; y <= gh + 3; y++) this.putLocal(c, gx, y, gz, B.AIR);
      this.putLocal(c, gx, gh, gz, B.PATH);
    }
    // Колодец: кольцо из булыжника, дно — вода-источник. Уровень пишем здесь же
    // (массивы levels/sources живут в чанке и от «map» не зависят).
    const wcx = cx + W + 4, wcz = cz - W - 2;
    const wh = this.continentAt(wcx, wcz);
    if (wh > WATER_LEVEL + 1 && wh <= 60) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const gx = lx(wcx + dx), gz = lz(wcz + dz);
          if (gx < 0 || gx >= CHUNK || gz < 0 || gz >= CHUNK) continue;
          const middle = dx === 0 && dz === 0;
          for (let y = wh + 1; y <= wh + 2; y++) this.putLocal(c, gx, y, gz, middle ? B.AIR : B.COBBLE);
          if (middle) {
            this.putLocal(c, gx, wh, gz, B.WATER);
            c.setLevel(gx, wh, gz, 8, true);
          } else {
            this.putLocal(c, gx, wh, gz, B.COBBLE);
          }
        }
      }
    }
  }

  setTreeBlock(c, lx, y, lz, id, mv = 0) {
    if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK) return;
    if (y < 0 || y >= HEIGHT) return;
    const cur = c.getLocal(lx, y, lz);
    if (cur === B.AIR || cur === B.LEAVES || cur === B.JUNGLE_LEAVES || cur === B.TALL_GRASS
        || cur === B.FERN || cur === B.BAMBOO || cur === B.FLOWER_RED || cur === B.FLOWER_YELLOW
        || cur === B.WATER || cur === B.LAVA) {
      c.setLocal(lx, y, lz, id);
      if (mv) c.meta[c.index(lx, y, lz)] = mv & 7;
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
    // Метаданные клетки: поворот двери/ступени/лестницы, «пол/потолок» плиты.
    // Отдельный массив, а не биты в id: id — это Uint8, расширять его нельзя.
    this.meta = new Uint8Array(CHUNK * HEIGHT * CHUNK);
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

  index(x, y, z) { return (y << 8) | (z << 4) | x; }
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
