// Симуляция воды и заливка света факелов.
//
// Вода — клеточная жидкость с уровнями 1..8 (8 — полный блок).
// Правила на каждом шаге для блока воды:
//   1. Снизу пусто  → вода течёт вниз полной силой (уровень 8).
//   2. Иначе, если уровень > 1 и сбоку пусто (или мельче) → растекается на уровень-1.
//   3. Если блок не источник и сверху нет воды → уровень «подтягивается»
//      к лучшему соседу−1; если подпитки нет совсем — блок высыхает.
// Вода уровня 8, поставленная игроком, считается источником и не высыхает.
//
// Свет: BFS-заливка от источников (факел 14, светокамень 15) в Uint8Array чанка.
// Мешер берёт свет через светлый шейдинг граней — рядом с факелом светлее.

import { B, BLOCKS, isLiquid, isPlant, lightOf, isOpenForWater, lightPasses } from './blocks.js?v=1222a';
// isOpenForWater — единая точка «что вода может залить».
import { CHUNK, HEIGHT } from './world.js?v=1222a';

export const MAX_LEVEL = 8;
// Радиус симуляции в блоках от игрока: дальше вода «замораживается».
export const SIM_RADIUS = 48;
// Сколько блоков воды обрабатывать за тик (порция, чтобы не было рывков).
export const WATER_BUDGET = 400;

const LEVEL = MAX_LEVEL; // уровень «падения воды сверху»

// Блок можно залить водой? Воздух, растения и блоки с флагом open (решётка):
// вода проходит сквозь решётку, но игрок по ней ходит (она solid).
function canHold(id) {
  return isOpenForWater(id);
}

export class WaterSim {
  constructor(world) {
    this.world = world;
    // Блоки, которые надо переоценить в ТЕКУЩЕМ тике
    this.active = new Set();
    // Блоки, разбуженные этим тиком: переносятся в active только на следующем
    // тике. Без этого вода за один тик «каскадом» доскакивала до края и
    // выглядела как мгновенное наводнение.
    this.pending = new Set();
    this.lastChanged = 0;
  }

  // Ставим блоки вокруг (x,y,z) в очередь пересчёта — окружение изменилось.
  wake(x, y, z) {
    const put = (px, py, pz) => {
      if (py < 0 || py >= HEIGHT) return;
      this.pending.add(`${px},${py},${pz}`);
    };
    put(x, y, z);
    put(x + 1, y, z); put(x - 1, y, z);
    put(x, y + 1, z); put(x, y - 1, z);
    put(x, y, z + 1); put(x, y, z - 1);
  }

  // Явно запланировать блок к обработке на следующем тике
  wakeNow(x, y, z) { this.pending.add(`${x},${y},${z}`); }

  // Игрок поставил воду: уровень 8 + пометка «источник».
  placeSource(x, y, z) {
    this.world.setBlock(x, y, z, B.WATER);
    this.world.setWater(x, y, z, MAX_LEVEL, true);
    this.wake(x, y, z);
  }

  // Один шаг симуляции. Возвращает число изменённых блоков.
  tick(playerPos, budget = WATER_BUDGET) {
    const world = this.world;
    let changed = 0;
    const r2 = SIM_RADIUS * SIM_RADIUS;

    // Забираем накопленное с прошлого тика (wake пишет в pending), а сам
    // pending очищаем и используем как приёмник новых пробуждений этого тика.
    // Так вода продвигается на один шаг за тик, а не каскадом до края.
    const prevActivate = this.active;
    prevActivate.clear();
    this.active = this.pending;
    this.pending = prevActivate;

    while (this.active.size && changed < budget) {
      const key = this.active.values().next().value;
      this.active.delete(key);
      const parts = key.split(',');
      const x = +parts[0], y = +parts[1], z = +parts[2];
      if (y <= 0 || y >= HEIGHT) continue;

      if (playerPos) {
        const dx = x - playerPos.x, dy = y - playerPos.y, dz = z - playerPos.z;
        if (dx * dx + dy * dy + dz * dz > r2) continue;
      }

      const id = world.blockAt(x, y, z);
      if (id !== B.WATER) {
        // Не вода: разбудили этот блок мы зря — вода в него сама не потечёт.
        // Раньше здесь происходило «самозаполнение» воздуха: любой блок над
        // водой получал уровень 8, и вода растекалась бесконечно вверх и вокруг.
        continue;
      }

      const src = world.isWaterSource(x, y, z);
      const lv = world.waterLevelAt(x, y, z);

      // --- 1. Течёт вниз ---
      // ВАЖНО: вниз идёт уровень самой воды, а не всегда 8. Иначе боковой
      // поток над площадкой (уровень 7) падал вниз уровнем 8 и «поднимал»
      // всю лужу обратно — вода никогда не убывала с расстоянием.
      const belowId = y - 1 >= 0 ? world.blockAt(x, y - 1, z) : B.BEDROCK;
      if (canHold(belowId)) {
        const fallLevel = src ? LEVEL : lv;
        world.setBlock(x, y - 1, z, B.WATER);
        // Стремительный поток сверху — НЕ источник. Раньше сюда передавался
        // src, и каждая клетка падающего столба становилась источником:
        // вода бесконечно разливалась в стороны и не высыхала после сноса
        // верхнего источника.
        world.setWater(x, y - 1, z, fallLevel, false);
        this.wake(x, y - 1, z);
        changed++;
        continue;
      }

      // --- 2. Течёт вбок ---
      // Вбок течёт только вода, которая «стоит» на месте: под ней твёрдый
      // блок или вода. Вода, висящая в воздухе (над площадкой), вбок не
      // растекается — иначе она расползается у себя над головой, падает вниз
      // и затапливает всё вокруг источника по кругу.
      const belowSolid = belowId !== B.AIR && !canHold(belowId);
      // Вбок вода растекается только на твёрдой опоре. Раньше здесь
      // принималась и вода снизу (belowId===WATER), из-за чего падающий
      // поток в воздухе расползался в стороны на каждом уровне и превращался
      // в висящий столб воды. Исключение — источник: ему можно растекаться
      // по поверхности своей же водяной колонки.
      const canSpread = belowSolid || (src && belowId === B.WATER);
      if (canSpread && lv > 1) {
        // Растекается на уровень lv-1 в любую сторону, где вода мельче или где
        // её нет. Второй проход не пишет `lv-1` в уже стоящие там более высокие
        // уровни — иначе за один тик вода «каскадом» доскакивала до края.
        const spreadLevel = lv - 1;
        for (const [dx, dz] of DIRS4) {
          const nb = world.blockAt(x + dx, y, z + dz);
          if (!canHold(nb)) continue;
          const cur = nb === B.WATER ? world.waterLevelAt(x + dx, y, z + dz) : 0;
          if (spreadLevel > cur) {
            world.setBlock(x + dx, y, z + dz, B.WATER);
            world.setWater(x + dx, y, z + dz, spreadLevel, false);
            this.wake(x + dx, y, z + dz);
            changed++;
          }
        }
      }

      // --- 3. Подпитка/высыхание ---
      // Источник не трогаем никогда. Всё остальное (включая обычную воду
      // уровня 8) обязано иметь подпитку, иначе высыхает.
      if (src) continue;
      const above = y + 1 < HEIGHT ? world.blockAt(x, y + 1, z) : B.AIR;
      const fedFromAbove = above === B.WATER;
      const aboveLevel = fedFromAbove ? world.waterLevelAt(x, y + 1, z) : 0;
      // Вода сверху «продлевает» уровень, но НЕ превращает клетку в источник:
      // берём уровень падающей воды, а не максимум. Иначе каждая клетка под
      // боковым потоком становилась полновесной водой уровня 8.
      let target = fedFromAbove ? aboveLevel : 0;
      if (!fedFromAbove) {
        // Подпитывает ТОЛЬКО настоящий источник (уровень 8 + флаг source):
        // рядом с ним вода держит полный уровень. Обычная лента уровня 8 лишь
        // «удерживает» соседа уровня 7 (nlv - 1), а не поднимает его до 8 —
        // иначе вся лужа за пару тиков становилась сплошной водой и переставала
        // убывать с расстоянием от источника.
        for (const [dx, dz] of DIRS4) {
          const nb = world.blockAt(x + dx, y, z + dz);
          if (nb !== B.WATER) continue;
          const nlv = world.waterLevelAt(x + dx, y, z + dz);
          // Сосед всегда подпитывает только на уровень ниже себя. Раньше
          // источник поднимал бокового соседа сразу до 8, и обычная вода
          // становилась полновесной (не убывала с расстоянием и не высыхала).
          const feed = Math.max(0, nlv - 1);
          if (feed > target) target = feed;
        }
      }
      if (target <= 0) {
        world.clearWaterAt(x, y, z);
        this.wake(x, y, z);
        changed++;
      } else if (target !== lv) {
        world.setWater(x, y, z, target, false);
        this.wake(x, y, z);
        changed++;
      }
    }

    this.lastChanged = changed;
    return changed;
  }
}

const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// ---------- Свет источников ----------

// Таблицы по id собираются один раз на модуль, а не на каждый чанк.
const LIGHT_BLOCK = new Uint8Array(256);
const LIGHT_PASS = new Uint8Array(256);
for (let id = 0; id < 256; id++) {
  LIGHT_BLOCK[id] = BLOCKS[id] ? 1 : 0;
  LIGHT_PASS[id] = lightPasses(id) ? 1 : 0;
}

// Полная BFS-заливка света для одного чанка (включая источники соседей).
export function fillLight(world, chunk) {
  if (!chunk.light) chunk.light = new Uint8Array(CHUNK * HEIGHT * CHUNK);
  else chunk.light.fill(0);

  const S = CHUNK;
  const flat = S * S;
  const queue = [];
  const lx = chunk.light;

  // Свои источники: только реальный диапазон высот чанка, а не все 96 слоёв.
  const blocks = chunk.blocks;
  const y0 = Math.max(0, chunk.minY ?? 0);
  const y1 = Math.min(HEIGHT - 1, chunk.maxY ?? HEIGHT - 1);
  for (let y = y0; y <= y1; y++) {
    const row = y << 8;
    for (let z = 0; z < S; z++) {
      const base = row | (z << 4);
      for (let x = 0; x < S; x++) {
        const v = lightOf(blocks[base | x]);
        if (!v) continue;
        const i = base | x;
        if (lx[i] >= v) continue;
        lx[i] = v;
        queue.push(i, v);
      }
    }
  }

  // Свет из соседнего чанка, стоящий вплотную к границе. Раньше цикл по
  // четырём соседям перебирал все 32 768 клеток каждого, но координаты
  // отбрасывались проверкой границ — эффекта не было вообще. Теперь читаем
  // только пограничный слой и заносим ослабленный на 1 уровень свет внутрь.
  if (world && world.getChunk) {
    const inject = (dx, dz) => {
      const c = world.getChunk(chunk.cx + dx, chunk.cz + dz);
      if (!c) return;
      const nb = c.blocks;
      const ny0 = Math.max(0, c.minY ?? 0);
      const ny1 = Math.min(HEIGHT - 1, c.maxY ?? HEIGHT - 1);
      // Локальная координата источника в соседе и целевая клетка у нас.
      const sx = dx === 1 ? 0 : dx === -1 ? S - 1 : -1;
      const sz = dz === 1 ? 0 : dz === -1 ? S - 1 : -1;
      // Сосед справа (dx=+1) светит в нашу правую кромку x=S-1, сосед слева
      // (dx=-1) — в левую x=0.
      const tx = dx === 1 ? S - 1 : dx === -1 ? 0 : -1;
      const tz = dz === 1 ? S - 1 : dz === -1 ? 0 : -1;
      for (let y = ny0; y <= ny1; y++) {
        const row = y << 8;
        if (dx !== 0) {
          for (let z = 0; z < S; z++) {
            const srcId = nb[row | (z << 4) | sx];
            const v = lightOf(srcId);
            if (v <= 1) continue;
            const ti = row | (z << 4) | tx;
            const tid = blocks[ti];
            if (!LIGHT_BLOCK[tid] || !LIGHT_PASS[tid]) continue;
            const nl = v - 1;
            if (lx[ti] < nl) { lx[ti] = nl; queue.push(ti, nl); }
          }
        } else {
          for (let x = 0; x < S; x++) {
            const srcId = nb[row | (sz << 4) | x];
            const v = lightOf(srcId);
            if (v <= 1) continue;
            const ti = row | (tz << 4) | x;
            const tid = blocks[ti];
            if (!LIGHT_BLOCK[tid] || !LIGHT_PASS[tid]) continue;
            const nl = v - 1;
            if (lx[ti] < nl) { lx[ti] = nl; queue.push(ti, nl); }
          }
        }
      }
    };
    inject(-1, 0); inject(1, 0); inject(0, -1); inject(0, 1);
  }

  let head = 0;
  // Массив соседей переиспользуется: создавать его на каждом шаге BFS
  // значило бы десятки тысяч массивов на один чанк.
  const n = new Int32Array(6);
  while (head < queue.length) {
    const idx = queue[head++], lv = queue[head++];
    if (lv <= 1) continue;
    const nlv = lv - 1;
    const x = idx % S;
    const z = ((idx / S) | 0) % S;
    const y = (idx / flat) | 0;

    // Сосед по каждому из 6 направлений. Граничные соседи (выход за чанк)
    // не берём: пусть свет не «утекает» в неизвестность. Чанк на краю мира
    // чуть темнее — это видно только на границе загрузки.
    n[0] = x + 1 < S ? idx + 1 : -1;
    n[1] = x > 0 ? idx - 1 : -1;
    n[2] = z + 1 < S ? idx + S : -1;
    n[3] = z > 0 ? idx - S : -1;
    n[4] = y + 1 < HEIGHT ? idx + flat : -1;
    n[5] = y > 0 ? idx - flat : -1;
    for (let k = 0; k < 6; k++) {
      const ni = n[k];
      if (ni < 0) continue;
      const nid = chunk.blocks[ni];
      if (!LIGHT_BLOCK[nid]) continue;
      if (!LIGHT_PASS[nid]) continue; // через непрозрачный блок свет не идёт
      if (lx[ni] >= nlv) continue;
      lx[ni] = nlv;
      queue.push(ni, nlv);
    }
  }
  return chunk.light;
}

// Свет в конкретной точке чанка (для HUD и индикаторов)
export function lightAt(chunk, lx, y, lz) {
  if (!chunk || !chunk.light) return 0;
  if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || y < 0 || y >= HEIGHT) return 0;
  return chunk.light[chunk.index(lx, y, lz)];
}

// true, если блок может быть источником/проводником света (нужен пересвет)
export const isLightBlock = (id) => lightOf(id) > 0 || id === B.AIR;
