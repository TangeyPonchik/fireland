import * as THREE from 'three';
import { CHUNK, HEIGHT } from './world.js';
import { B, BLOCKS, isLiquid, isPlant, isTransparent, isGlass, tileFor, shades, lightOf } from './blocks.js';

// Грани куба: направление, «осевое» имя грани, и 4 угла (CCW при взгляде снаружи)
const FACES = [
  { n: [1, 0, 0],  face: 'side',   corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], shade: 0.86 },
  { n: [-1, 0, 0], face: 'side',   corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], shade: 0.86 },
  { n: [0, 1, 0],  face: 'top',    corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], shade: 1.0 },
  { n: [0, -1, 0], face: 'bottom', corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], shade: 0.55 },
  { n: [0, 0, 1],  face: 'side',   corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], shade: 0.74 },
  { n: [0, 0, -1], face: 'side',   corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], shade: 0.74 },
];

// Высота поверхности воды: уровень 8 — 8/9 блока, 1 — 1/9. Высота поверхности —
// ОБЩАЯ для всей связанной воды: уровень в клетке неизменен, а относительная
// доля от уровня самого высокого соседа («водоёма») — нет. Иначе любой поток
// от источника рисовался полным блоком, и над ним висел воздух до уровня 8/9 —
// вода выглядела плоскостью «под землёй».
const WATER_TOP = 8 / 9;
const WATER_SURFACE_MIN = 1 / 9;

// Оттенок биома приходит в sRGB (hex из палитры), а атрибут vertexColors
// в three r152+ считается ЛИНЕЙНЫМ без пересчёта. Поэтому переводим hex в
// линейное один раз и возвращаем нормализованный множитель:
//   - по ЯРКОСТИ (Rec.709), а не по среднему каналов;
//   - средняя яркость множителя = 1.0, чтобы биом не пересвечивал/не гасил.
const _tintCache = new Map();
function tintLinearMul(tintHex) {
  const cached = _tintCache.get(tintHex);
  if (cached) return cached;

  const col = new THREE.Color(tintHex).convertSRGBToLinear();
  const luma = 0.2126 * col.r + 0.7152 * col.g + 0.0722 * col.b;
  const k = luma > 1e-6 ? 1 / luma : 1;
  const mul = [col.r * k, col.g * k, col.b * k];
  _tintCache.set(tintHex, mul);
  return mul;
}

// Ambient Occlusion по классической схеме (0..3 «перекрытий», как в Minecraft):
// у каждой вершины грани ровно 3 соседа — side1, side2 и угол.
// В старой версии была ошибка: для граней X сосед по осям X/Z путался, из-за
// чего AO на восточных/западных стенах считался для неверного угла.
const AO_LEVEL = [0.45, 0.62, 0.8, 1.0];

function aoMatrix(get, x, y, z, n, sxArr, szArr) {
  // Возвращает массив 4 значений 0..1 для углов [0..3] грани.
  const out = [1, 1, 1, 1];
  const bx = x + n[0], by = y + n[1], bz = z + n[2];

  // Касательные оси и знаки для каждого угла (порядок углов в FACES)
  for (let k = 0; k < 4; k++) {
    const sx = sxArr[k], sz = szArr[k];
    const s1 = sx, s2 = sz;
    let a, b2, c;
    if (n[0] !== 0) {
      // грань по X: касательные — Y (sx) и Z (sz)
      a = shades(get(bx, by + s1, bz));
      b2 = shades(get(bx, by, bz + s2));
      c = shades(get(bx, by + s1, bz + s2));
    } else if (n[1] !== 0) {
      // грань по Y: касательные — X (sx) и Z (sz)
      a = shades(get(bx + s1, by, bz));
      b2 = shades(get(bx, by, bz + s2));
      c = shades(get(bx + s1, by, bz + s2));
    } else {
      // грань по Z: касательные — X (sx) и Y (sz)
      a = shades(get(bx + s1, by, bz));
      b2 = shades(get(bx, by + s2, bz));
      c = shades(get(bx + s1, by + s2, bz));
    }
    const lvl = (a && b2) ? 0 : 3 - ((a ? 1 : 0) + (b2 ? 1 : 0) + (c ? 1 : 0));
    out[k] = AO_LEVEL[lvl];
  }
  return out;
}

// Для каждой грани — знаки касательных осей для 4 углов (см. FACES.corners).
// Выводим из порядка обхода: углы идут по кругу, поэтому знаки чередуются.
function cornerSigns(f) {
  const n = f.n;
  const sxArr = [], szArr = [];
  for (const c of f.corners) {
    if (n[0] !== 0) { sxArr.push(c[1] ? 1 : -1); szArr.push(c[2] ? 1 : -1); }
    else if (n[1] !== 0) { sxArr.push(c[0] ? 1 : -1); szArr.push(c[2] ? 1 : -1); }
    else { sxArr.push(c[0] ? 1 : -1); szArr.push(c[1] ? 1 : -1); }
  }
  return [sxArr, szArr];
}

const SIGNS = FACES.map(cornerSigns);

// Свет факелов: значение 0..15 из BFS-заливки (water.js) -> множитель 0..1
// ПОВЕРХ дневного света. 0 (нет факела рядом) — 0.06: факел не должен гасить
// дневной кадр, он только подсвечивает; у источника — 1.0.
// Раньше здесь был «пол» 0.62, и ВСЯ сцена без факелов затенялась на 38% —
// отсюда и «темно», особенно на верхних гранях (единственная форма с shade 1.0).
const LIGHT_FLOOR = 0.06;
function lightMul(lv) {
  if (lv <= 0) return LIGHT_FLOOR;
  const t = lv / 15;
  // Плавный подъём: у факела 1.0, в 4 блоках ~0.75, дальше — пол.
  return LIGHT_FLOOR + (1 - LIGHT_FLOOR) * (t * t);
}

export function buildChunkGeometry(world, chunk, atlas, biomeTints) {
  const opaque = { pos: [], uv: [], col: [], light: [], idx: [] };
  const trans = { pos: [], uv: [], col: [], light: [], idx: [] };
  const plants = { pos: [], uv: [], col: [], light: [], idx: [] };
  const glass = { pos: [], uv: [], col: [], light: [], idx: [] };
  const water = { pos: [], uv: [], col: [], light: [], idx: [] };

  // true, если часть граней пропущена из-за отсутствия соседних чанков:
  // такой чанк нужно пересобрать, когда соседи подгрузятся.
  let needsNeighbors = false;

  const ox = chunk.cx * CHUNK, oz = chunk.cz * CHUNK;
  // Уровни воды живут в chunk.levels (world.js). Раньше мешер читал chunk.water,
  // которого не существует, — и любая вода рисовалась полным блоком.
  const waterLevels = chunk.levels || null;
  const light = chunk.light || null;

  const get = (lx, ly, lz) => {
    if (lx >= 0 && lx < CHUNK && lz >= 0 && lz < CHUNK) {
      if (ly < 0 || ly >= HEIGHT) return B.AIR;
      return chunk.blocks[chunk.index(lx, ly, lz)];
    }
    return world.blockAt(ox + lx, ly, oz + lz);
  };

  // Соседний чанк ещё не сгенерирован? Тогда мы НЕ ЗНАЕМ, что за границей.
  // Если считать это воздухом, на стыке рисуются лишние грани — на воде это
  // даёт заметную сетку квадратов по чанкам. Поэтому такие грани пропускаем,
  // а чанк помечаем «недоделанным» и пересоберём, когда соседи появятся.
  // Сосед считается готовым и тогда, когда он сгенерирован, но ещё не отмешён.
  const neighborReady = (lx, lz) => {
    if (lx >= 0 && lx < CHUNK && lz >= 0 && lz < CHUNK) return true;
    const cx = chunk.cx + (lx < 0 ? -1 : lx >= CHUNK ? 1 : 0);
    const cz = chunk.cz + (lz < 0 ? -1 : lz >= CHUNK ? 1 : 0);
    return !!world.getChunk(cx, cz);
  };

  const biomeName = ['beach', 'plains', 'forest', 'desert', 'snow', 'mountains'];
  const tintOf = (lx, lz, kind) => {
    const idx = (lz * CHUNK + lx);
    const bname = biomeName[chunk.biome ? chunk.biome[idx] : 1] || 'plains';
    const pal = biomeTints[bname] || biomeTints.plains;
    return pal[kind] || 0xffffff;
  };

  // Уровень воды в блоке (1..8). Блок без записи — полный (8):
  // уровень 0 встречается у воды из старого сейва.
  const levelAt = (lx, ly, lz) => {
    if (!waterLevels) return 8;
    if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || ly < 0 || ly >= HEIGHT) return 8;
    return waterLevels[chunk.index(lx, ly, lz)] || 8;
  };

  // ---------- Высота поверхности воды ----------
  // Уровень клетки в симуляции (water.js) НЕ опускается ниже 8: от настоящего
  // источника растекается вода полного уровня, и разница видна только в том,
  // как высоко её рисовать. «Уровень 8» как высота блока тут не годится: у
  // лужи глубиной 2 верх воды стоит на своём блоке, а над ним до 8/9 висит
  // воздух — снаружи вода выглядела впадиной, а не водой.
  //
  // Поэтому высота ОТНОСИТЕЛЬНАЯ, и считается сеткой на всю сцену сборки:
  // высота поверхности = доля уровня клетки от самого высокого уровня
  // связанного водоёма. Водоём — вода, достижимая вверх по столбам и вбок
  // по «плавающей» воде (сосед, у которого сверху вода, — тот же водоём).
  const waterH = buildWaterHeights(world, chunk);

  // Свет источника в данном блоке (0..15)
  const lightAt = (lx, ly, lz) => {
    if (!light) return 0;
    if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || ly < 0 || ly >= HEIGHT) return 0;
    return light[chunk.index(lx, ly, lz)];
  };

  // Сколько света дошло до блока — аппроксимация: максимум по 6 прямым соседям.
  // Точную заливку по объёму гонять на каждой грани мешера было бы дорого,
  // а визуально важно лишь «рядом с факелом светлее».
  const lightAround = (lx, ly, lz) => {
    if (!light) return 0;
    let m = lightAt(lx, ly, lz);
    const d = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    for (let i = 0; i < 6; i++) {
      const v = lightAt(lx + d[i][0], ly + d[i][1], lz + d[i][2]);
      if (v > m) m = v;
    }
    return m;
  };

  // Вертикальный диапазон: не имеет смысла перебирать 96 слоёв, если чанк
  // занят только 30 из них. minY/maxY ведёт world.js, сюда приходит готовым.
  const yStart = Math.max(0, chunk.minY ?? 0);
  const yEnd = Math.min(HEIGHT - 1, chunk.maxY ?? HEIGHT - 1);

  for (let y = yStart; y <= yEnd; y++) {
    for (let z = 0; z < CHUNK; z++) {
      for (let x = 0; x < CHUNK; x++) {
        const id = chunk.blocks[chunk.index(x, y, z)];
        if (id === B.AIR) continue;
        if (isPlant(id)) {
          emitPlant(plants, x, y, z, id, atlas, tintOf(x, z, 'grass'), lightAround(x, y, z));
          continue;
        }

        // Стекло/лёд — своя категория: плотная прозрачность, свой материал.
        // Вода — своя категория (шейдер с волнами), остальное прозрачное
        // (листва) — общая.
        const target = isLiquid(id) ? water : (isGlass(id) ? glass : (isTransparent(id) ? trans : opaque));
        const isWater = id === B.WATER;
        // Высота поверхности воды в клетке (см. buildWaterHeights).
        const topH = isWater ? (waterH.surfaceAt(x, y, z) ?? WATER_TOP) : 1;
        // Множитель яркости от света источников (>= 1.0).
        // Сам источник всегда полностью ярок (1.0), остальные — по свету вокруг
        const selfLight = lightOf(id) > 0 ? 1 : lightMul(lightAround(x, y, z));
        const tintHex = BLOCKS[id].tint ? tintOf(x, z, BLOCKS[id].tint) : 0xffffff;
        const [cr, cg, cb] = tintLinearMul(tintHex);

        for (let fi = 0; fi < FACES.length; fi++) {
          const f = FACES[fi];
          // Сосед по горизонтали неизвестен (чанк не готов) — не рисуем грань.
          if ((f.n[0] !== 0 || f.n[2] !== 0) && !neighborReady(x + f.n[0], z + f.n[2])) {
            needsNeighbors = true;
            continue;
          }

          const nx = x + f.n[0], ny = y + f.n[1], nz = z + f.n[2];
          const nb = get(nx, ny, nz);
          // Вода↔вода: грань НУЖНА, если у соседа поверхность ниже. Уровни в
          // симуляции не понижаются, а высота поверхности — относительная
          // (см. buildWaterHeights), поэтому ступенька — это разная высота
          // воды, а не разный «уровень». Раньше грань выбрасывалась всегда,
          // и в месте ступеньки открывалась щель в пол-блока.
          if (nb === id) {
            if (!isWater) continue;
            const nbH = waterH.surfaceAt(nx, ny, nz);
            if (nbH === null || nbH >= topH) continue;
          }

          // Полностью непрозрачный блок перед нами — грань не нужна вообще.
          // (occludes() тут не годится: листва и стекло закрывают AO, но
          //  грани вокруг них рисовать нужно — иначе листва станет чёрной дырой.)
          if (shades(nb) && BLOCKS[nb].opaque) continue;

          // Стекло/лёд: не рисуем грань между одинаковыми (стекло-стекло, лёд-лёд),
          // но ОБЯЗАТЕЛЬНО рисуем на стыке стекло↔лёд.
          if (isGlass(id) && isGlass(nb)) continue;

          // Прозрачный блок прикрывает только прозрачный того же типа
          if (isTransparent(id) && !isGlass(id) && isTransparent(nb) && nb !== B.AIR && !isPlant(nb)) {
            if (!isLiquid(id)) continue;
          }

          // Вода↔вода уже отсеяна выше: грань появляется на границе с
          // воздухом/другим блоком и на ступеньке вниз к более низкой воде.

          const tileName = tileFor(id, f.face);
          const uvBox = tileName ? atlas.uvOf(tileName) : [0, 0, 1, 1];
          const [u0, v0, u1, v1] = uvBox;

          const base = target.pos.length / 3;
          const uvCorners = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];

          // AO только для непрозрачных и occluder-блоков; у прозрачных — ровный свет
          const aoArr = (BLOCKS[id] && BLOCKS[id].opaque) ? aoMatrix(get, x, y, z, f.n, SIGNS[fi][0], SIGNS[fi][1]) : null;

          for (let k = 0; k < 4; k++) {
            const c = f.corners[k];
            // Для воды верхнюю грань опускаем до высоты её уровня
            let vy = c[1];
            if (isWater && c[1] === 1) vy = topH;
            target.pos.push(x + c[0], y + vy, z + c[2]);
            target.uv.push(uvCorners[k][0], uvCorners[k][1]);

            const ao = aoArr ? aoArr[k] : 1;
            // Цвет — только тонировка/AO/затенение грани.
            const shade = f.shade * (0.55 + 0.45 * ao);
            target.col.push(cr * shade, cg * shade, cb * shade);
            // Свет факелов — отдельным атрибутом (шейдер сам решает, как гасить)
            target.light.push(selfLight);
          }

          // Триангуляция по «диагонали AO», чтобы не было видимых швов
          const a0 = target.col[(base + 0) * 3];
          const a1 = target.col[(base + 1) * 3];
          const a2 = target.col[(base + 2) * 3];
          const a3 = target.col[(base + 3) * 3];

          if (Math.abs(a0 - a2) > Math.abs(a1 - a3)) {
            target.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
          } else {
            target.idx.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
          }
        }
      }
    }
  }

  return {
    opaque: makeGeom(opaque),
    transparent: makeGeom(trans),
    plants: makeGeom(plants),
    glass: makeGeom(glass),
    water: makeGeom(water),
    needsNeighbors,
  };
}

// ---------- Высота поверхности воды ----------
// Возвращает surfaceAt(x, y, z) — высоту верхней грани воды в ЛОКАЛЬНЫХ
// координатах чанка (доля блока, 0..WATER_TOP).
//
// Уровни воды живут в water.js: от источника растекается вода, у которой
// уровень НЕ понижается (8 на каждой клетке потока), а разница «сколько воды»
// кодируется только высотой отрисовки. Чтобы вода не висела плоскостью в
// полублоке и не образовывала воздушную камеру над собой, высота считается
// ОТНОСИТЕЛЬНОЙ: доля уровня клетки от максимального уровня связанного водоёма.
// Водоём — вода, достижимая от клетки вниз по столбу и вбок.
//
// Считается на сцену сборки: чанк + соседи, которые уже загружены (по одной
// клетке за границей — их может запросить боковая грань на краю) .
function buildWaterHeights(world, chunk) {
  const ox = chunk.cx * CHUNK, oz = chunk.cz * CHUNK;

  // Соседние чанки нужны, только чтобы не разошлись ступеньки на стыке.
  const hasNeighbors = !!world.getChunk(chunk.cx + 1, chunk.cz) &&
    !!world.getChunk(chunk.cx - 1, chunk.cz) &&
    !!world.getChunk(chunk.cx, chunk.cz + 1) &&
    !!world.getChunk(chunk.cx, chunk.cz - 1);

  // 1. Вода чанка и (если готовы) соседей: ключ "x,y,z" -> уровень.
  // Раньше это была сетка на весь объём (20×20×96), и её заполнение на каждом
  // меше стоило десятков миллисекунд — отсюда фризы при движении.
  const levelOf = new Map();
  const waterKey = (x, y, z) => `${x},${y},${z}`;
  const y0 = Math.max(0, chunk.minY), y1 = Math.min(HEIGHT - 1, chunk.maxY);
  for (let y = y0; y <= y1; y++) {
    for (let z = 0; z < CHUNK; z++) {
      for (let x = 0; x < CHUNK; x++) {
        if (chunk.blocks[chunk.index(x, y, z)] !== B.WATER) continue;
        // Уровень 0 встречается у воды из старого сейва — считаем полной.
        const lv = chunk.levels ? (chunk.levels[chunk.index(x, y, z)] || 8) : 8;
        levelOf.set(waterKey(x, y, z), Math.min(8, Math.max(1, lv)));
      }
    }
  }
  if (hasNeighbors) {
    for (let y = 0; y < HEIGHT; y++) {
      for (let z = -1; z <= CHUNK; z++) {
        for (let x = -1; x <= CHUNK; x++) {
          if (x >= 0 && x < CHUNK && z >= 0 && z < CHUNK) continue;
          if (world.blockAt(ox + x, y, oz + z) !== B.WATER) continue;
          const lv = world.waterLevelAt(ox + x, y, oz + z) || 8;
          levelOf.set(waterKey(x, y, z), Math.min(8, Math.max(1, lv)));
        }
      }
    }
  }
  if (levelOf.size === 0) return { surfaceAt: () => null };

  // 2. Водоёмы и их максимальный уровень: вода соединяется вниз по столбу и
  //    вбок на той же высоте. Вбок нужна ЛЮБАЯ вода: связь «только по
  //    плавающей воде» разрывала поток на отдельные клетки.
  const comp = new Map();
  const maxLevel = [];
  const stack = [];
  for (const start of levelOf.keys()) {
    if (comp.has(start)) continue;
    const id = maxLevel.length;
    let top = 0;
    comp.set(start, id);
    stack.push(start);
    while (stack.length) {
      const k = stack.pop();
      const lv = levelOf.get(k);
      if (lv > top) top = lv;
      const p = k.split(',');
      const x = +p[0], y = +p[1], z = +p[2];
      const nbs = [waterKey(x + 1, y, z), waterKey(x - 1, y, z),
                   waterKey(x, y, z + 1), waterKey(x, y, z - 1), waterKey(x, y - 1, z)];
      for (const nk of nbs) {
        if (!levelOf.has(nk) || comp.has(nk)) continue;
        comp.set(nk, id);
        stack.push(nk);
      }
    }
    maxLevel[id] = top;
  }

  // 3. Высота поверхности: доля уровня клетки от максимума водоёма.
  // Кэш по «водоём × уровень» — различных высот не больше 8 на водоём.
  const cached = new Map();
  const height = (k) => {
    const c = comp.get(k), lv = levelOf.get(k);
    const hk = c * 9 + lv;
    let h = cached.get(hk);
    if (h === undefined) {
      h = Math.max(WATER_SURFACE_MIN, Math.min(WATER_TOP, (lv / maxLevel[c]) * WATER_TOP));
      cached.set(hk, h);
    }
    return h;
  };

  return {
    // Высота верхней грани воды в клетке или null, если воды там нет.
    surfaceAt(x, y, z) {
      const k = waterKey(x, y, z);
      return comp.has(k) ? height(k) : null;
    },
  };
}

function emitPlant(target, x, y, z, id, atlas, tint, lightVal) {
  const tileName = tileFor(id, 'side');
  const [u0, v0, u1, v1] = tileName ? atlas.uvOf(tileName) : [0, 0, 1, 1];
  const [cr, cg, cb] = tintLinearMul(tint);
  const W = 0.5;
  const h = 0.95;
  const isTorch = id === B.TORCH;

  const planes = [
    [[x + 0.5 - W, y, z + 0.5 - W], [x + 0.5 + W, y, z + 0.5 + W], [x + 0.5 + W, y + h, z + 0.5 + W], [x + 0.5 - W, y + h, z + 0.5 - W]],
    [[x + 0.5 + W, y, z + 0.5 - W], [x + 0.5 - W, y, z + 0.5 + W], [x + 0.5 - W, y + h, z + 0.5 + W], [x + 0.5 + W, y + h, z + 0.5 - W]],
  ];

  // Источники света (факел) светят сами — без затенения от окружения.
  // Свет приходит отдельным атрибутом, здесь только тонировка.
  const shade = isTorch ? 1 : 0.92;
  const plantLight = isTorch ? 1 : lightMul(lightVal);

  for (const corners of planes) {
    const base = target.pos.length / 3;
    const uvs = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    for (let k = 0; k < 4; k++) {
      target.pos.push(corners[k][0], corners[k][1], corners[k][2]);
      target.uv.push(uvs[k][0], uvs[k][1]);
      target.col.push(cr * shade, cg * shade, cb * shade);
      target.light.push(plantLight);
    }
    target.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

function makeGeom(buf) {
  if (buf.pos.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(buf.col, 3));
  // Освещённость от факелов — отдельный атрибут (шейдер гасит по нему цвет).
  // Если для какой-то категории свет не собирали — считаем «полностью светло».
  const lightArr = buf.light.length === buf.pos.length / 3 ? buf.light : new Array(buf.pos.length / 3).fill(1);
  g.setAttribute('aLight', new THREE.Float32BufferAttribute(lightArr, 1));
  // Индексы: у большого чанка вершин больше 65535, и Uint16 молча заворачивал
  // бы индексы (лоскутные треугольники по всему чанку). Порог — по числу
  // вершин, а не по длине массива индексов!
  const vertCount = buf.pos.length / 3;
  if (vertCount > 65535) g.setIndex(new THREE.Uint32BufferAttribute(buf.idx, 1));
  else g.setIndex(new THREE.Uint16BufferAttribute(buf.idx, 1));
  // Нормали: без атрибута three подставляет нулевую нормаль и всё чёрное
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}
