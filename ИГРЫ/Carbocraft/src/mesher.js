import * as THREE from 'three';
import { CHUNK, HEIGHT } from './world.js?v=1310';
import {
  B, BLOCKS, isLiquid, isPlant, isTransparent, isGlass, tileFor, shades, lightOf,
  shapeOf, occludes, isDoor, isDoorTop, doorHitAbox, shapeBoxes, collisionBoxes,
  DIRS_WALL,
} from './blocks.js?v=1310';

// Грани куба. n — нормаль, face — имя тайла (top/side/bottom), corners — 4 угла
// в порядке обхода против часовой стрелки при взгляде снаружи, shade —
// предзатенение грани (как в MC: верх 100%, низ 55%, боковые ~68-80%).
const FACES = [
  { n: [1, 0, 0],  face: 'side',   corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], shade: 0.80 },
  { n: [-1, 0, 0], face: 'side',   corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], shade: 0.80 },
  { n: [0, 1, 0],  face: 'top',    corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], shade: 1.00 },
  { n: [0, -1, 0], face: 'bottom', corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], shade: 0.55 },
  { n: [0, 0, 1],  face: 'side',   corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], shade: 0.68 },
  { n: [0, 0, -1], face: 'side',   corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], shade: 0.68 },
];

// Высота поверхности воды: уровень 8 — 8/9 блока, 1 — 1/9.
const WATER_TOP = 8 / 9;
const WATER_SURFACE_MIN = 1 / 9;

// Оттенок биома приходит в sRGB (hex из палитры), а атрибут vertexColors
// в three r152+ считается ЛИНЕЙНЫМ без пересчёта. Поэтому переводим hex в
// линейное один раз и возвращаем нормализованный множитель по яркости
// (Rec.709), чтобы биом не пересвечивал и не гасил сцену.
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

// AO по классической схеме (0..3 «перекрытий», как в Minecraft): у каждой
// вершины грани ровно 3 соседа — side1, side2 и угол.
const AO_LEVEL = [0.45, 0.62, 0.8, 1.0];

// Знаки касательных осей для 4 углов каждой грани: [s1, s2].
const SIGNS = FACES.map((f) => f.corners.map((c) => (
  f.n[0] !== 0 ? [c[1] ? 1 : -1, c[2] ? 1 : -1]
    : f.n[1] !== 0 ? [c[0] ? 1 : -1, c[2] ? 1 : -1]
      : [c[0] ? 1 : -1, c[1] ? 1 : -1]
)));

// Свет источника (0..15) -> множитель 0..1. Шейдер УСИЛИВАЕТ блок светом
// факела (умножает на 1 + k*light), а не гасит им дневной: раньше факел
// «выключался» на свету, а теперь он просто не виден — так и в MC.
export function lightFactor(level) {
  return Math.pow(level / 15, 1.6);
}

// «Тонкая/декоративная» форма: не перекрывает грань соседа целиком.
const THIN_SHAPES = new Set(['cross', 'torch', 'ladder', 'pane', 'fence', 'slab', 'steps',
  'lamp', 'door', 'door_top', 'bed', 'bed_top']);
// Горячие таблицы по id: избавляют мешер от повторных обращений к BLOCKS
// и Set-поисков на каждой грани/углу (миллионы вызовов при загрузке мира).
const FULL_CUBE = new Uint8Array(256);
const SHADEABLE = new Uint8Array(256);
for (const [key, b] of Object.entries(BLOCKS)) {
  const id = Number(key);
  if (!b || id <= 0 || id > 255) continue;
  SHADEABLE[id] = shades(id) ? 1 : 0;
  if (b.opaque === true && b.transparent !== true && !THIN_SHAPES.has(shapeOf(id))) FULL_CUBE[id] = 1;
}
function isFullCube(id) {
  // Листва непрозрачна только в смысле «не смешивается альфой»: у неё
  // alpha-cutout дырки, поэтому она не должна скрывать грани соседей.
  return FULL_CUBE[id] === 1;
}

export function buildChunkGeometry(world, chunk, atlas, biomeTints) {
  // 6 буферов: непрозрачный, прозрачный (листва/забор/лестница), растения
  // (цветы/трава/факелы), стекло, вода, лава.
  const opaque = { pos: [], uv: [], col: [], light: [], idx: [], nrm: [] };
  const trans = { pos: [], uv: [], col: [], light: [], idx: [], nrm: [] };
  const plants = { pos: [], uv: [], col: [], light: [], idx: [], nrm: [] };
  const glass = { pos: [], uv: [], col: [], light: [], idx: [], nrm: [] };
  const water = { pos: [], uv: [], col: [], light: [], idx: [], nrm: [] };
  const lava = { pos: [], uv: [], col: [], light: [], idx: [], nrm: [] };

  // true, если часть граней пропущена из-за отсутствия соседних чанков.
  let needsNeighbors = false;

  const ox = chunk.cx * CHUNK, oz = chunk.cz * CHUNK;
  const light = chunk.light || null;
  const meta = chunk.meta || null;

  const get = (lx, ly, lz) => {
    if (lx >= 0 && lx < CHUNK && lz >= 0 && lz < CHUNK) {
      if (ly < 0 || ly >= HEIGHT) return B.AIR;
      return chunk.blocks[(ly << 8) | (lz << 4) | lx];
    }
    return world.blockAt(ox + lx, ly, oz + lz);
  };
  const getMeta = (lx, ly, lz) => {
    if (lx >= 0 && lx < CHUNK && lz >= 0 && lz < CHUNK) {
      if (ly < 0 || ly >= HEIGHT) return 0;
      return meta ? meta[(ly << 8) | (lz << 4) | lx] : 0;
    }
    return world.metaAt ? world.metaAt(ox + lx, ly, oz + lz) : 0;
  };

  // Соседний чанк ещё не сгенерирован? Тогда мы НЕ ЗНАЕМ, что за границей.
  // Такие грани пропускаем, а чанк помечаем «недоделанным» и пересоберём.
  const neighborReady = (lx, lz) => {
    if (lx >= 0 && lx < CHUNK && lz >= 0 && lz < CHUNK) return true;
    const cx = chunk.cx + (lx < 0 ? -1 : lx >= CHUNK ? 1 : 0);
    const cz = chunk.cz + (lz < 0 ? -1 : lz >= CHUNK ? 1 : 0);
    return !!world.getChunk(cx, cz);
  };

  const biomeName = ['beach', 'plains', 'forest', 'desert', 'snow', 'mountains', 'ice_caves', 'jungle', 'volcanic', 'lava_sea'];
  const tintOf = (lx, lz, kind) => {
    const idx = (lz * CHUNK + lx);
    const bname = biomeName[chunk.biome ? chunk.biome[idx] : 1] || 'plains';
    const pal = biomeTints[bname] || biomeTints.plains;
    return pal[kind] || 0xffffff;
  };

  const waterH = buildWaterHeights(world, chunk);
  const lavaH = buildLiquidHeights(world, chunk, B.LAVA);

  // Свет источника в блоке (0..15). За границей чанка — читаем у мира.
  const lightAt = (lx, ly, lz) => {
    if (!light) return 0;
    if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || ly < 0 || ly >= HEIGHT) {
      return world.lightAt ? world.lightAt(ox + lx, ly, oz + lz) : 0;
    }
    return light[(ly << 8) | (lz << 4) | lx];
  };

  // Свет на 4 углах грани: берём свет в клетке ПЕРЕД гранью и усредняем его
  // с соседями по касательным осям (билинейно). Факел даёт округлое пятно,
  // а грань, упирающаяся в камень, не «светится» изнутри.
  const cornerLight = (bx, by, bz, n, signs, out) => {
    const base = lightAt(bx, by, bz);
    for (let k = 0; k < 4; k++) {
      const s1 = signs[k][0], s2 = signs[k][1];
      let a, b2;
      if (n[0] !== 0) { a = lightAt(bx, by + s1, bz); b2 = lightAt(bx, by, bz + s2); }
      else if (n[1] !== 0) { a = lightAt(bx + s1, by, bz); b2 = lightAt(bx, by, bz + s2); }
      else { a = lightAt(bx + s1, by, bz); b2 = lightAt(bx, by + s2, bz); }
      out[k] = base * 0.55 + (a + b2) * 0.225;
    }
    return out;
  };

  const yStart = Math.max(0, chunk.minY ?? 0);
  const yEnd = Math.min(HEIGHT - 1, chunk.maxY ?? HEIGHT - 1);

  // ---------- Общие помощники ----------

  // UV-прямоугольник тайла, возможно урезанный по t.
  const subUV = (box, t0, t1) => {
    const [u0, v0, u1, v1] = box;
    const vv0 = v0 + t0 * (v1 - v0), vv1 = v0 + t1 * (v1 - v0);
    return [[u0, vv0], [u1, vv0], [u1, vv1], [u0, vv1]];
  };

  // UV-прямоугольник тайла по диапазонам в ДОЛЯХ тайла (s0..s1 по ширине,
  // t0..t1 по высоте картинки, t=0 — ВЕРХ тайла, t=1 — низ).
  const subUV2 = (box, s0, s1, t0, t1) => {
    const [u0, v0, u1, v1] = box;
    const us0 = u0 + s0 * (u1 - u0), us1 = u0 + s1 * (u1 - u0);
    const vt0 = v1 - t0 * (v1 - v0), vt1 = v1 - t1 * (v1 - v0);
    return [[us0, vt0], [us1, vt0], [us1, vt1], [us0, vt1]];
  };

  const light4 = [0, 0, 0, 0];
  const ao4 = [1, 1, 1, 1];
  // Полный UV-квадрат тайла тоже неизменен: один массив на тайл, а не на грань.
  const uvFullCache = new Map();
  const uvFull = (box) => {
    let uv = uvFullCache.get(box);
    if (!uv) { uv = subUV(box, 0, 1); uvFullCache.set(box, uv); }
    return uv;
  };
  // Наборы тайлов (side/top/bottom) зависят только от id — кэшируем на чанк.
  const tileSets = new Array(256);

  // Закрыта ли грань клетки к соседу по нормали n. Используется для граней
  // коробок, доходящих до границы клетки, и для полных кубов. Закрывает:
  //   * сосед-полный куб (occludes);
  //   * сосед-коробка (любая неполная форма), если покрывает ту же грань
  //     (например, плита-плита, ступень-ступень, кровать-кровать);
  //   * дверь — если полотно доходит до этой грани.
  // Стекло/вода: для них сосед-куб не «закрывает» (faceOpen в emitCube),
  // но сосед-коробка — закрывает (стекло за плитой не нужно).
  // Полностью ли коробка [x0,y0,z0,x1,y1,z1] покрывает грань с нормалью n.
  // Проверяются ВСЕ четыре границы плоскости грани, а не только та, через
  // которую коробка подходит к клетке. Иначе ступень/плита/дверь скрывала
  // всю боковину соседнего куба, хотя закрывала лишь её часть.
  const coversFace = (b, n) => {
    const e = 1e-4;
    if (n[0] === 1) return b[0] <= e && b[1] <= e && b[4] >= 1 - e && b[2] <= e && b[5] >= 1 - e;
    if (n[0] === -1) return b[3] >= 1 - e && b[1] <= e && b[4] >= 1 - e && b[2] <= e && b[5] >= 1 - e;
    if (n[2] === 1) return b[2] <= e && b[1] <= e && b[4] >= 1 - e && b[0] <= e && b[3] >= 1 - e;
    if (n[2] === -1) return b[5] >= 1 - e && b[1] <= e && b[4] >= 1 - e && b[0] <= e && b[3] >= 1 - e;
    if (n[1] === 1) return b[1] <= e && b[0] <= e && b[3] >= 1 - e && b[2] <= e && b[5] >= 1 - e;
    if (n[1] === -1) return b[4] >= 1 - e && b[0] <= e && b[3] >= 1 - e && b[2] <= e && b[5] >= 1 - e;
    return false;
  };
  const boxFaceClosed = (x, y, z, f) => {
    const nx = x + f.n[0], ny = y + f.n[1], nz = z + f.n[2];
    const nb = get(nx, ny, nz);
    if (nb === B.AIR) return false;
    if (isFullCube(nb)) return true;
    // Прозрачные полные клетки (стекло, лёд, вода, решётка) не перекрывают
    // грань соседа. Иначе, например, камень за стеклом или дном водоёма
    // отсекался как «закрытый», и сквозь блок становилась видна пустота.
    const ndef = BLOCKS[nb];
    if (!ndef || ndef.opaque !== true || ndef.transparent === true) return false;
    if (isDoor(nb) || isDoorTop(nb)) {
      const b = doorHitAbox(getMeta(nx, ny, nz));
      const db = [b.lo[0], b.lo[1], b.lo[2], b.hi[0], b.hi[1], b.hi[2]];
      return coversFace(db, f.n);
    }
    const nbBoxes = shapeBoxes(nb, getMeta(nx, ny, nz), {
      neighbor: (dx, dz) => get(nx + dx, ny, nz + dz),
    });
    // покрывает ли какая-то коробка соседа всю грань со стороны f.n
    for (const b of nbBoxes) if (coversFace(b, f.n)) return true;
    return false;
  };

  // ---------- Коробка с AO и UV ----------
  // Рисует одну коробку [x0,y0,z0,x1,y1,z1] (доли клетки) в буфер tgt.
  // Каждая грань получает:
  //   * UV из tileBox (по умолчанию — полный тайл; для box-проекции —
  //     «продолжение» материала: координата по клетке, как у соседних кубов);
  //   * AO-Matrix (как у куба) для не-светящихся блоков — раньше у коробок
  //     AO не было вообще;
  //   * cull: если коробка доходит до границы клетки, а сосед закрывает —
  //     грань не рисуется (hideMask дополнительно скрывает внутренние стыки).
  // opts:
  //   uvMode: 'tile' (по умолчанию, растянуть тайл на грань) | 'world'
  //           (UV по координатам клетки — для плит/ступеней, чтобы рисунок
  //            был как у обычного куба) | 'uv' (свой массив на грань)
  //   uvFor(fi, qpts, pts, n) — вернуть 4 UV или undefined (тогда по uvMode)
  //   tiles: {top, side, bottom} — тайлы по граням (по умолчанию один)
  //   hideMask — биты скрытых граней (FACES-порядок)
  //   cullNeighbors: true — прятать грани, закрытые соседями
  //   ao: false — без AO (светящиеся)
  //   selfLit: true — свет полный
  const emitBox = (tgt, x, y, z, lo, hi, tileBox, tint, lit, opts = {}) => {
    const hideMask = opts.hideMask || 0;
    const [x0, y0, z0] = lo, [x1, y1, z1] = hi;
    const pts = [
      [x + x0, y + y0, z + z0], [x + x1, y + y0, z + z0], [x + x1, y + y1, z + z0], [x + x0, y + y1, z + z0],
      [x + x0, y + y0, z + z1], [x + x1, y + y0, z + z1], [x + x1, y + y1, z + z1], [x + x0, y + y1, z + z1],
    ];
    // Обход вершин снаружи (против часовой стрелки). Раньше пять из шести
    // квадов были вывернуты наизнанку: у материала FrontSide они отсекались
    // back-face culling'ом, и у ступеней, плит, кроватей, дверей и фонаря
    // «исчезали» верх, боковины и торцы.
    const quads = [
      { pts: [5, 1, 2, 6], shade: 0.80, n: FACES[0].n, fi: 0, face: 'side' },
      { pts: [0, 4, 7, 3], shade: 0.80, n: FACES[1].n, fi: 1, face: 'side' },
      { pts: [7, 6, 2, 3], shade: 1.00, n: FACES[2].n, fi: 2, face: 'top' },
      { pts: [0, 1, 5, 4], shade: 0.55, n: FACES[3].n, fi: 3, face: 'bottom' },
      { pts: [4, 5, 6, 7], shade: 0.68, n: FACES[4].n, fi: 4, face: 'side' },
      { pts: [1, 0, 3, 2], shade: 0.68, n: FACES[5].n, fi: 5, face: 'side' },
    ];
    const [cr, cg, cb] = tint;
    const tiles = opts.tiles || null;
    const uvMode = opts.uvMode || 'tile';
    const selfLit = opts.selfLit === true;
    const aoOn = opts.ao !== false && !selfLit;
    for (let qi = 0; qi < 6; qi++) {
      if (hideMask & (1 << qi)) continue;
      const q = quads[qi];
      // cull: коробка доходит до границы клетки? тогда сосед может закрыть грань
      if (opts.cullNeighbors) {
        const reaches = q.n[0] > 0 ? x1 >= 1 - 1e-4 : q.n[0] < 0 ? x0 <= 1e-4
          : q.n[2] > 0 ? z1 >= 1 - 1e-4 : q.n[2] < 0 ? z0 <= 1e-4
            : q.n[1] > 0 ? y1 >= 1 - 1e-4 : y0 <= 1e-4;
        if (reaches && !opts.noCull && boxFaceClosed(x, y, z, { n: q.n })) continue;
      }
      const box = (tiles && (tiles[q.face] || tiles.side || tiles.all)) || tileBox;
      const [bu0, bv0, bu1, bv1] = box;
      let uvs = null;
      if (opts.uvFor) uvs = opts.uvFor(q.fi, q.pts, pts, q.n);
      if (!uvs) {
        if (uvMode === 'world') {
          // UV по координатам клетки (0..1): стыкуется с соседними кубами
          uvs = q.pts.map((pi) => {
            const p = pts[pi];
            const lx = p[0] - x, ly = p[1] - y, lz = p[2] - z;
            let u, v;
            if (q.n[0] !== 0) { u = lz; v = ly; }
            else if (q.n[1] !== 0) { u = lx; v = lz; }
            else { u = lx; v = ly; }
            return [bu0 + u * (bu1 - bu0), bv0 + v * (bv1 - bv0)];
          });
        } else {
          // 'tile': текстура «в масштабе мира» (1 тексель тайла = 1/16 блока),
          // как у обычных кубов: плита ½ высотой получит нижнюю половину
          // тайла (стыкуется с кубом), ступени — куски тайла, а не растянутую
          // картинку. Раньше каждый под-кусок получал 0..1 — рисунок
          // «плыл» и резался на куски.
          uvs = q.pts.map((pi) => {
            const p = pts[pi];
            const lx = p[0] - x, ly = p[1] - y, lz = p[2] - z;
            let u, v;
            if (q.n[0] !== 0) { u = lz; v = ly; }
            else if (q.n[1] !== 0) { u = lx; v = lz; }
            else { u = lx; v = ly; }
            return [bu0 + u * (bu1 - bu0), bv0 + v * (bv1 - bv0)];
          });
        }
      }
      const sign = SIGNS[q.fi];
      const aoArr = aoOn ? aoMatrix(get, x, y, z, q.n, sign, ao4) : null;
      const ls = cornerLight(x + q.n[0], y + q.n[1], z + q.n[2], q.n, sign, light4);
      const base = tgt.pos.length / 3;
      for (let k = 0; k < 4; k++) {
        const p = pts[q.pts[k]];
        tgt.pos.push(p[0], p[1], p[2]);
        tgt.uv.push(uvs[k][0], uvs[k][1]);
        const ao = aoArr ? aoArr[k] : 1;
        const sh = q.shade * (0.5 + 0.5 * ao);
        tgt.col.push(cr * sh, cg * sh, cb * sh);
        tgt.light.push(selfLit ? 1 : lightFactor(ls[k]));
        tgt.nrm.push(q.n[0], q.n[1], q.n[2]);
      }
      // диагональ по светлоте углов (AO + свет) — без видимых швов
      const c0 = tgt.col[(base + 0) * 3], c1 = tgt.col[(base + 1) * 3];
      const c2 = tgt.col[(base + 2) * 3], c3 = tgt.col[(base + 3) * 3];
      if (Math.abs(c1 - c3) > Math.abs(c0 - c2)) {
        tgt.idx.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
      } else {
        tgt.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
  };

  // Одиночный квад по 4 точкам.
  const pushQuad = (tgt, pts, box, tint, shade, lit, n, flip = false, uvOverride = null) => {
    const uvs = uvOverride || uvFull(box);
    const [cr, cg, cb] = tint;
    const base = tgt.pos.length / 3;
    for (let k = 0; k < 4; k++) {
      tgt.pos.push(pts[k][0], pts[k][1], pts[k][2]);
      tgt.uv.push(uvs[k][0], uvs[k][1]);
      tgt.col.push(cr * shade, cg * shade, cb * shade);
      tgt.light.push(lit);
      tgt.nrm.push(n[0], n[1], n[2]);
    }
    if (flip) tgt.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    else tgt.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  // Двойная (крестовая) плоскость растения.
  const emitCross = (tgt, x, y, z, id, tint, lit) => {
    const box = atlas.uvOf(tileFor(id, 'side') || 'stone');
    const W = 0.43, h = id === B.TALL_GRASS ? 0.92 : 0.96;
    const A = [x + 0.5 - W, y, z + 0.5 - W], B1 = [x + 0.5 + W, y, z + 0.5 + W];
    const C = [x + 0.5 + W, y + h, z + 0.5 + W], D = [x + 0.5 - W, y + h, z + 0.5 - W];
    const E = [x + 0.5 + W, y, z + 0.5 - W], F = [x + 0.5 - W, y, z + 0.5 + W];
    const G = [x + 0.5 - W, y + h, z + 0.5 + W], H = [x + 0.5 + W, y + h, z + 0.5 - W];
    const k = 0.7071;
    pushQuad(tgt, [A, B1, C, D], box, tint, 1.0, lit, [-k, 0, -k]);
    pushQuad(tgt, [E, F, G, H], box, tint, 1.0, lit, [k, 0, -k]);
  };

  // Тайлы блока по граням (side/top/bottom), с учётом «боковых» тайлов
  // (у кровати бока — доски, у двери торцы — доски).
  const tileSetOf = (id) => {
    if (tileSets[id]) return tileSets[id];
    const def = BLOCKS[id];
    const base = tileFor(id, 'side') || 'stone';
    const t = { all: atlas.uvOf(base), side: atlas.uvOf(base), top: atlas.uvOf(tileFor(id, 'top') || base), bottom: atlas.uvOf(tileFor(id, 'bottom') || base) };
    const st = def && def.sideTiles;
    if (st) {
      if (st.all) { t.all = atlas.uvOf(st.all); t.side = atlas.uvOf(st.all); t.bottom = atlas.uvOf(st.all); }
      if (st.top) t.top = atlas.uvOf(st.top);
      if (st.side) t.side = atlas.uvOf(st.side);
    }
    tileSets[id] = t;
    return t;
  };

  // ---------- Обычный куб (полный блок, стекло, вода) ----------
  const emitCube = (x, y, z, id, target, tint) => {
    const isFluid = id === B.WATER || id === B.LAVA;
    const heights = id === B.LAVA ? lavaH : waterH;
    const isGls = isGlass(id);
    const topH = isFluid ? (heights.surfaceAt(x, y, z) ?? WATER_TOP) : 1;
    const selfLit = lightOf(id) > 0;
    const transSelf = isTransparent(id) && !isGls;
    const ts = tileSetOf(id);
    for (let fi = 0; fi < 6; fi++) {
      const f = FACES[fi];
      if ((f.n[0] !== 0 || f.n[2] !== 0) && !neighborReady(x + f.n[0], z + f.n[2])) {
        needsNeighbors = true;
        continue;
      }
      const nx = x + f.n[0], ny = y + f.n[1], nz = z + f.n[2];
      const nb = get(nx, ny, nz);
      // полный куб перед нами закрывает грань
      if (isFullCube(nb)) continue;
      let fluidBase = 0;
      if (isFluid) {
        if (nb === id) {
          const nbH = heights.surfaceAt(nx, ny, nz);
          // Между соседними клетками одной воды горизонтальная грань не
          // нужна. На боковом уступе рисуем только полосу над поверхностью
          // нижнего соседа, иначе внутри воды видны лишние плоскости.
          if (f.n[1] !== 0) continue;
          if (nbH === null || nbH >= topH - 1e-4) continue;
          fluidBase = Math.max(0, nbH);
        } else if (boxFaceClosed(x, y, z, f)) continue;
        // Вода и лава на границе рисуют обе поверхности: невидимая стенка
        // между жидкостями выглядела бы как дыра в мире.
        else if (transSelf && isTransparent(nb) && nb !== B.AIR && !isPlant(nb) && !isLiquid(nb)) continue;
      } else {
        // стекло/лёд: вторая пара стекло-стекло не рисует (иначе z-fight)
        if (isGls && isGlass(nb)) continue;
        // прозрачные (листва/решётка): соприкасаться с прозрачной не рисуем
        if (transSelf && isTransparent(nb) && nb !== B.AIR && !isPlant(nb)) continue;
        // соседняя коробка/дверь закрывает, только если покрывает грань
        if (boxFaceClosed(x, y, z, f)) continue;
      }
      const tbox = ts[f.face] || ts.side;
      const uvs = uvFull(tbox);
      const aoArr = SHADEABLE[id] ? aoMatrix(get, x, y, z, f.n, SIGNS[fi], ao4) : null;
      const ls = cornerLight(nx, ny, nz, f.n, SIGNS[fi], light4);
      const [cr, cg, cb] = tint;
      const base = target.pos.length / 3;
      for (let k = 0; k < 4; k++) {
        const c = f.corners[k];
        let vy = c[1];
        if (isFluid && c[1] === 1) vy = topH;
        else if (isFluid && c[1] === 0 && fluidBase > 0) vy = fluidBase;
        target.pos.push(x + c[0], y + vy, z + c[2]);
        target.uv.push(uvs[k][0], uvs[k][1]);
        const ao = aoArr ? aoArr[k] : 1;
        const sh = f.shade * (0.5 + 0.5 * ao);
        target.col.push(cr * sh, cg * sh, cb * sh);
        target.light.push(selfLit ? 1 : lightFactor(ls[k]));
        if (isFluid && c[1] === 1) {
          const nl = Math.hypot(1 - topH, 1, 1 - topH) || 1;
          target.nrm.push((1 - topH) / nl, 1 / nl, (1 - topH) / nl);
        } else {
          target.nrm.push(f.n[0], f.n[1], f.n[2]);
        }
      }
      const c0 = target.col[(base + 0) * 3], c1 = target.col[(base + 1) * 3];
      const c2 = target.col[(base + 2) * 3], c3 = target.col[(base + 3) * 3];
      if (Math.abs(c1 - c3) > Math.abs(c0 - c2)) {
        target.idx.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
      } else {
        target.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
  };

  // ---------- Быстрый путь для обычного непрозрачного куба ----------
  // Большинство блоков мира — камень, земля, доски, трава. Для них не нужны
  // проверки воды/стекла/прозрачности; грань закрывает полный куб или
  // неполный сосед, реально покрывший всю грань (например, открытая дверь).
  const emitOpaqueCube = (x, y, z, id, target, tint) => {
    const ts = tileSetOf(id);
    const [cr, cg, cb] = tint;
    for (let fi = 0; fi < 6; fi++) {
      const f = FACES[fi];
      if ((f.n[0] !== 0 || f.n[2] !== 0) && !neighborReady(x + f.n[0], z + f.n[2])) {
        needsNeighbors = true;
        continue;
      }
      const nx = x + f.n[0], ny = y + f.n[1], nz = z + f.n[2];
      if (isFullCube(get(nx, ny, nz))) continue;
      if (boxFaceClosed(x, y, z, f)) continue;
      const tbox = ts[f.face] || ts.side;
      const uvs = uvFull(tbox);
      const aoArr = aoMatrix(get, x, y, z, f.n, SIGNS[fi], ao4);
      const ls = cornerLight(nx, ny, nz, f.n, SIGNS[fi], light4);
      const base = target.pos.length / 3;
      for (let k = 0; k < 4; k++) {
        const c = f.corners[k];
        target.pos.push(x + c[0], y + c[1], z + c[2]);
        target.uv.push(uvs[k][0], uvs[k][1]);
        const sh = f.shade * (0.5 + 0.5 * aoArr[k]);
        target.col.push(cr * sh, cg * sh, cb * sh);
        target.light.push(lightFactor(ls[k]));
        target.nrm.push(f.n[0], f.n[1], f.n[2]);
      }
      const c0 = target.col[(base + 0) * 3], c1 = target.col[(base + 1) * 3];
      const c2 = target.col[(base + 2) * 3], c3 = target.col[(base + 3) * 3];
      if (Math.abs(c1 - c3) > Math.abs(c0 - c2)) {
        target.idx.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
      } else {
        target.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
  };

  // ---------- Дверь ----------
  // Полотно по meta (doorHitAbox): закрыта у z=0/z=1 или открыта (поворот
  // вокруг петли на 90°). Лицо — полотно с текстурой двери: верхняя
  // половина (DOOR_TOP) — верх тайла (t 0..0.5), нижняя — низ (t 0.5..1).
  // Торцы (грани толщиной 3/16, а не лицо) — полоса досок: иначе торцы
  // растягивали полотно и выглядели «торчащими штуками».
  const emitDoor = (tgt, x, y, z, id, tint, mv) => {
    const b = doorHitAbox(mv);
    const isTop = isDoorTop(id);
    // Верх двери (DOOR_TOP) — та же картинка, что у нижней: дверь в 2 клетки
    // использует ОДИН тайл на манер MC (верх берёт верхние 8 строк, низ —
    // нижние 8). Раньше верх брал отдельный тайл-дубль, и половины не
    // стыковались.
    // Верхняя половина — те же дубовые/тёмные доски, что у нижней. У B.DOOR_TOP
    // нет своего материала, поэтому цвет берём у половины под ней.
    const tileName = (isTop && get(x, y - 1, z) === B.DOOR_DARK)
      ? 'door_dark'
      : (tileFor(id, 'side') || 'door_oak');
    const tile = atlas.uvOf(tileName);
    const edge = atlas.uvOf('planks');
    const lit = lightFactor(lightAt(x, y, z));
    // лицо двери: верх/низ тайла
    const faceUV = isTop ? subUV2(tile, 0, 1, 0, 0.5) : subUV2(tile, 0, 1, 0.5, 1);
    const m3 = mv & 3;
    const eLo = [edge[0], edge[1]], eHi = [edge[2], edge[3]];
    // торцы: узкая полоса тайла досок (толщина 3/16 = четверть тайла)
    const edgeUV = [[eLo[0], eLo[1]], [eLo[0] + (eHi[0] - eLo[0]) * 0.25, eLo[1]],
      [eLo[0] + (eHi[0] - eLo[0]) * 0.25, eHi[1]], [eLo[0], eHi[1]]];
    // толщина коробки — по X (m=0/3: закрыта по Z) или по Z (m=1/2)
    const thinX = b.hi[0] - b.lo[0] < 0.5;
    emitBox(tgt, x, y, z, b.lo, b.hi, tile, tint, lit, {
      selfLit: false,
      uvFor: (fi) => {
        const n = FACES[fi].n;
        if (n[1] !== 0) return edgeUV; // верх/низ полотна — торец досок
        const isFace = thinX ? n[0] !== 0 : n[2] !== 0;
        if (!isFace) return edgeUV;
        // У emitBox углы вертикальной грани идут снизу вверх: BL, BR, TR, TL.
        // faceUV хранит картинку как TL, TR, BR, BL — разворачиваем по высоте,
        // чтобы ручка и поперечины не оказывались вверх ногами.
        return [faceUV[3], faceUV[2], faceUV[1], faceUV[0]];
      },
    });
  };

  // ---------- Кровать ----------
  // Верх обеих клеток — из тайла кровати: изголовье (BED_TOP) — подушка
  // (верх тайла), ноги (BED) — одеяло (низ тайла). Боковые грани — доски
  // (sideTiles), у изголовья — спинка. Направление m: «голова→ноги» —
  // 0=+X, 1=+Z, 2=−X, 3=−Z (изголовье на стороне, куда смотрит m).
  const emitBed = (tgt, x, y, z, id, tint, mv) => {
    const boxes = shapeBoxes(id, mv, {});
    const lit = lightFactor(lightAt(x, y + 1, z));
    const ts = tileSetOf(id);
    const wood = atlas.uvOf('planks');
    const m = mv & 3;
    const isHead = id === B.BED_TOP;
    for (let bi = 0; bi < boxes.length; bi++) {
      const b = boxes[bi];
      const isMat = bi === 0;
      emitBox(tgt, x, y, z, [b[0], b[1], b[2]], [b[3], b[4], b[5]], ts.top, tint, lit, {
        cullNeighbors: true,
        tiles: isMat ? { top: ts.top, side: wood, bottom: wood } : { top: wood, side: wood, bottom: wood },
        uvFor: (fi, qpts, pts, n) => {
          if (!isMat || fi !== 2) return null;
          // верх матраса: половина тайла кровати, повёрнутая по m
          return bedTopUV(ts.top, m, isHead);
        },
      });
    }
  };

  // верх кровати: подушка на изголовье. Tайл: верх = подушка (t 0..0.5),
  // низ = одеяло (t 0.5..1). FACES[2] порядок углов: (0,1)(1,1)(1,0)(0,0).
  function bedTopUV(tile, m, isHead) {
    const [u0, v0, u1, v1] = tile;
    const pu = (s) => u0 + s * (u1 - u0);
    const pv = (t) => v1 - t * (v1 - v0); // t=0 — верх картинки
    const cornerUV = (px, pz) => {
      // along: 0 у края-головы, 1 у дальнего края клетки
      let along, w;
      if (m === 0) { along = 1 - px; w = 1 - pz; }
      else if (m === 1) { along = 1 - pz; w = px; }
      else if (m === 2) { along = px; w = pz; }
      else { along = pz; w = 1 - px; }
      // t: голова — верх картинки (подушка), ноги — низ (одеяло)
      const t = isHead ? along * 0.5 : 0.5 + along * 0.5;
      return [pu(w), pv(t)];
    };
    return [cornerUV(0, 1), cornerUV(1, 1), cornerUV(1, 0), cornerUV(0, 0)];
  }

  // ---------- Ступени ----------
  const emitSteps = (tgt, x, y, z, id, tint, mv) => {
    const ts = tileSetOf(id);
    const lit = lightFactor(Math.max(lightAt(x, y, z), lightAt(x, y + 1, z)));
    const boxes = shapeBoxes(id, mv, {});
    // Обе части — самостоятельные коробки. Скрывать у нижней +X/−X/−Z/+Z
    // нельзя: верхняя половина занимает только часть клетки, а оставшаяся
    // часть боковины нижней ступени должна быть видна. Внутренние грани
    // перекрываются глубиной (обе части непрозрачны), внешние прячет
    // cullNeighbors только при реальном соседе.
    emitBox(tgt, x, y, z, [boxes[0][0], boxes[0][1], boxes[0][2]], [boxes[0][3], boxes[0][4], boxes[0][5]], ts.side, tint, lit, {
      tiles: ts, uvMode: 'world', cullNeighbors: true,
    });
    emitBox(tgt, x, y, z, [boxes[1][0], boxes[1][1], boxes[1][2]], [boxes[1][3], boxes[1][4], boxes[1][5]], ts.side, tint, lit, {
      tiles: ts, uvMode: 'world', cullNeighbors: true,
    });
  };

  // ---------- Плита ----------
  const emitSlab = (tgt, x, y, z, id, tint, mv) => {
    const ts = tileSetOf(id);
    const lit = lightFactor(lightAt(x, y + 1, z));
    const b = shapeBoxes(id, mv, {})[0];
    emitBox(tgt, x, y, z, [b[0], b[1], b[2]], [b[3], b[4], b[5]], ts.side, tint, lit, {
      tiles: ts, uvMode: 'world', cullNeighbors: true,
    });
  };

  // ---------- Стеклянная панель / забор ----------
  const emitPane = (tgt, x, y, z, id, tint) => {
    const box = atlas.uvOf(tileFor(id, 'side') || 'pane_glass');
    const lit = lightFactor(lightAt(x, y + 1, z));
    const boxes = shapeBoxes(id, 0, { neighbor: (dx, dz) => get(x + dx, y, z + dz) });
    for (const b of boxes) {
      emitBox(tgt, x, y, z, [b[0], b[1], b[2]], [b[3], b[4], b[5]], box, tint, lit, {
        uvMode: 'world', cullNeighbors: true,
      });
    }
  };
  const emitFence = (tgt, x, y, z, id, tint) => {
    const box = atlas.uvOf(tileFor(id, 'side') || 'fence_oak');
    const lit = lightFactor(lightAt(x, y + 1, z));
    const boxes = shapeBoxes(id, 0, { neighbor: (dx, dz) => get(x + dx, y, z + dz) });
    for (const b of boxes) {
      emitBox(tgt, x, y, z, [b[0], b[1], b[2]], [b[3], b[4], b[5]], box, tint, lit, {
        uvMode: 'world', cullNeighbors: true,
      });
    }
  };

  // ---------- Лестница ----------
  const emitLadder = (tgt, x, y, z, id, tint, mv) => {
    const box = atlas.uvOf(tileFor(id, 'side') || 'ladder');
    const lit = lightFactor(lightAt(x, y, z));
    const b = shapeBoxes(id, mv, {})[0];
    emitBox(tgt, x, y, z, [b[0], b[1], b[2]], [b[3], b[4], b[5]], box, tint, lit, { uvMode: 'tile' });
  };

  // ---------- Фонарь ----------
  // Компактная коробка ½×½×½ с железной рамкой и светящимся стеклом.
  // Напольный: y 0..0.5, x/z 0.25..0.75. Настенный (mv≠0): коробка прижата
  // к стене (0..0.5 или 0.5..1), y 0.25..0.75. Полная коробка, 6 граней,
  // без culling «внутря» (стекло видно со всех сторон, дно у пола есть).
  const emitLamp = (tgt, x, y, z, id, tint, mv) => {
    const box = atlas.uvOf('lamp');
    const b = shapeBoxes(id, mv, {})[0];
    const lit = 1;
    emitBox(tgt, x, y, z, [b[0], b[1], b[2]], [b[3], b[4], b[5]], box, tint, lit, {
      selfLit: true, noCull: true,
      // Коробка фонаря — лишь половина клетки. При координатной проекции
      // в неё попадала только центральная часть тайла (жёлтое пятно без
      // железной рамки); растягиваем весь тайл на каждую грань коробки.
      uvFor: () => {
        const [u0, v0, u1, v1] = box;
        return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
      },
    });
  };

  // ---------- Факел ----------
  // Как в MC: палочка 4/16 × 4/16 × 10/16; текстура — палочка (низ тайла)
  // без отдельной верхней грани-«крышки» огня; огонёк — верхние 3 строки
  // той же тайлы, отображённые НА БОКОВЫЕ грани верхнего кусочка.
  // Т.е. коробка 4/16×4/16×10/16 целиком: боковые UV — вся тайла (огонёк
  // сверху палочки, без пустот), верх — верхние 3 строки (огонёк), низ —
  // низ тайла. Настенный: 4/16×4/16×4/16 у стены, y 0.5..1.
  const emitTorch = (tgt, x, y, z, id, tint, mv) => {
    const tile = atlas.uvOf('torch');
    const [u0, v0, u1, v1] = tile;
    const us0 = u0 + (6 / 16) * (u1 - u0), us1 = u0 + (10 / 16) * (u1 - u0);
    const b = shapeBoxes(id, mv, {})[0];
    const [x0, y0, z0, x1, y1, z1] = b;
    const lit = lightFactor(lightAt(x, y, z));
    const [cr, cg, cb] = tint;
    // Общие боковые UV: вся высота тайла — огонёк (верх 3 строки) + палочка
    // (низ 13 строк), без пустых строк: строки 0..3 огонь, 4..15 палочка.
    const sideUV = [[us0, v0], [us1, v0], [us1, v1], [us0, v1]];
    // верхняя грань: 4 верхние строки (огонёк)
    const topV = v1 - (4 / 16) * (v1 - v0);
    const topUV = [[us0, topV], [us1, topV], [us1, v1], [us0, v1]];
    // низ: 4 нижние строки (палочка)
    const botUV = [[us0, v0], [us1, v0], [us1, v0 + (4 / 16) * (v1 - v0)], [us0, v0 + (4 / 16) * (v1 - v0)]];
    emitBox(tgt, x, y, z, [x0, y0, z0], [x1, y1, z1], tile, tint, lit, {
      selfLit: true, noCull: true,
      uvFor: (fi) => (fi === 2 ? topUV : fi === 3 ? botUV : sideUV),
    });
  };

  // ---------- Главный обход ----------
  for (let y = yStart; y <= yEnd; y++) {
    for (let z = 0; z < CHUNK; z++) {
      const rowBase = (y << 8) | (z << 4);
      for (let x = 0; x < CHUNK; x++) {
        const idx = rowBase | x;
        const id = chunk.blocks[idx];
        if (id === B.AIR) continue;
        const def = BLOCKS[id];
        if (!def) continue;
        const shape = shapeOf(id);
        const mv = meta ? meta[idx] : 0;
        const tint = tintLinearMul(def.tint ? tintOf(x, z, def.tint) : 0xffffff);

        if (shape === 'cross') { emitCross(plants, x, y, z, id, tint, lightFactor(lightAt(x, y, z))); continue; }
        if (shape === 'torch') { emitTorch(plants, x, y, z, id, tint, mv); continue; }
        if (shape === 'ladder') { emitLadder(plants, x, y, z, id, tint, mv); continue; }
        if (id === B.LAMP) { emitLamp(opaque, x, y, z, id, tint, mv); continue; }
        if (FULL_CUBE[id]) { emitOpaqueCube(x, y, z, id, opaque, tint); continue; }

        const target = isLiquid(id) ? (id === B.LAVA ? lava : water)
          : (isGlass(id) ? glass : (isTransparent(id) ? trans : opaque));

        if (shape === 'steps') { emitSteps(target, x, y, z, id, tint, mv); continue; }
        if (shape === 'slab') { emitSlab(target, x, y, z, id, tint, mv); continue; }
        if (shape === 'door' || shape === 'door_top') { emitDoor(target, x, y, z, id, tint, mv); continue; }
        if (shape === 'bed' || shape === 'bed_top') { emitBed(target, x, y, z, id, tint, mv); continue; }
        if (shape === 'pane') { emitPane(target, x, y, z, id, tint); continue; }
        if (shape === 'fence') { emitFence(target, x, y, z, id, tint); continue; }
        emitCube(x, y, z, id, target, tint);
      }
    }
  }

  return {
    opaque: makeGeom(opaque),
    transparent: makeGeom(trans),
    plants: makeGeom(plants),
    glass: makeGeom(glass),
    water: makeGeom(water),
    lava: makeGeom(lava),
    needsNeighbors,
  };
}

// AO для грани: у каждой вершины 3 соседа — side1, side2 и угол.
function aoMatrix(get, x, y, z, n, signs, out = [1, 1, 1, 1]) {
  const bx = x + n[0], by = y + n[1], bz = z + n[2];
  for (let k = 0; k < 4; k++) {
    const s1 = signs[k][0], s2 = signs[k][1];
    let a, b2, c;
    if (n[0] !== 0) { a = SHADEABLE[get(bx, by + s1, bz)]; b2 = SHADEABLE[get(bx, by, bz + s2)]; c = SHADEABLE[get(bx, by + s1, bz + s2)]; }
    else if (n[1] !== 0) { a = SHADEABLE[get(bx + s1, by, bz)]; b2 = SHADEABLE[get(bx, by, bz + s2)]; c = SHADEABLE[get(bx + s1, by, bz + s2)]; }
    else { a = SHADEABLE[get(bx + s1, by, bz)]; b2 = SHADEABLE[get(bx, by + s2, bz)]; c = SHADEABLE[get(bx + s1, by + s2, bz)]; }
    const lvl = (a && b2) ? 0 : 3 - ((a ? 1 : 0) + (b2 ? 1 : 0) + (c ? 1 : 0));
    out[k] = AO_LEVEL[lvl];
  }
  return out;
}

// ---------- Высота поверхности жидкости ----------
export function buildLiquidHeights(world, chunk, liquidId = B.WATER) {
  // Ключ клетки: x,z в [-2..17], y в [0..95] — влезает в 20 бит.
  const waterKey = (x, y, z) => ((x + 2) << 16) | (y << 8) | (z + 2);
  const levelOf = new Map();
  const y0 = Math.max(0, chunk.minY), y1 = Math.min(HEIGHT - 1, chunk.maxY);
  for (let y = y0; y <= y1; y++) {
    for (let z = 0; z < CHUNK; z++) {
      for (let x = 0; x < CHUNK; x++) {
        if (chunk.blocks[chunk.index(x, y, z)] !== liquidId) continue;
        const lv = chunk.levels ? (chunk.levels[chunk.index(x, y, z)] || 8) : 8;
        levelOf.set(waterKey(x, y, z), Math.min(8, Math.max(1, lv)));
      }
    }
  }
  if (levelOf.size === 0) return { surfaceAt: () => null };

  const comp = new Map();
  const maxLevel = [];
  const stack = [];
  for (const start of levelOf.keys()) {
    if (comp.has(start)) continue;
    const cid = maxLevel.length;
    let top = 0;
    comp.set(start, cid);
    stack.push(start);
    while (stack.length) {
      const k = stack.pop();
      const lv = levelOf.get(k);
      if (lv > top) top = lv;
      const x = ((k >> 16) & 0xFF) - 2, y = (k >> 8) & 0xFF, z = (k & 0xFF) - 2;
      const nbs = [waterKey(x + 1, y, z), waterKey(x - 1, y, z),
                   waterKey(x, y, z + 1), waterKey(x, y, z - 1), waterKey(x, y - 1, z)];
      for (const nk of nbs) {
        if (!levelOf.has(nk) || comp.has(nk)) continue;
        comp.set(nk, cid);
        stack.push(nk);
      }
    }
    maxLevel[cid] = top;
  }

  const cached = new Map();
  return {
    surfaceAt(x, y, z) {
      const k = waterKey(x, y, z);
      if (!comp.has(k)) return null;
      const cid = comp.get(k);
      const hk = cid;
      let h = cached.get(hk);
      if (h === undefined) {
        // Единая высота поверхности для всего связного водоёма. Послойная
        // высота lv/9 рисовала у каждого перепада уровня отдельную ступеньку:
        // на затопленном склоне это превращалось в синюю сетку из вертикальных
        // полос по всем границам клеток. Уровни 1..8 по-прежнему считает и
        // хранит симуляция (радиус растекания, высыхание), но геометрия
        // поверхности воды теперь непрерывная.
        h = WATER_TOP;
        cached.set(hk, h);
      }
      return h;
    },
  };
}

// Совместимость для старых тестов и кода: высота поверхности воды.
export function buildWaterHeights(world, chunk) {
  return buildLiquidHeights(world, chunk, B.WATER);
}

function makeGeom(buf) {
  if (buf.pos.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(buf.col, 3));
  const lightArr = buf.light.length === buf.pos.length / 3 ? buf.light : new Array(buf.pos.length / 3).fill(0);
  g.setAttribute('aLight', new THREE.Float32BufferAttribute(lightArr, 1));
  const vertCount = buf.pos.length / 3;
  if (vertCount > 65535) g.setIndex(new THREE.Uint32BufferAttribute(buf.idx, 1));
  else g.setIndex(new THREE.Uint16BufferAttribute(buf.idx, 1));
  if (buf.nrm.length === buf.pos.length) {
    g.setAttribute('normal', new THREE.Float32BufferAttribute(buf.nrm, 3));
  } else {
    g.computeVertexNormals();
  }
  g.computeBoundingSphere();
  return g;
}
