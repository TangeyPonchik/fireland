import * as THREE from 'three';
import { CHUNK, HEIGHT } from './world.js';
import { B, BLOCKS, isOpaque, isLiquid, isPlant, isTransparent, isGlass, tileFor, isAir } from './blocks.js';

// Грани куба: направление, «осевое» имя грани, и 4 угла (CCW при взгляде снаружи)
const FACES = [
  { n: [1, 0, 0],  face: 'side',   corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], shade: 0.86 },
  { n: [-1, 0, 0], face: 'side',   corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], shade: 0.86 },
  { n: [0, 1, 0],  face: 'top',    corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], shade: 1.0 },
  { n: [0, -1, 0], face: 'bottom', corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], shade: 0.55 },
  { n: [0, 0, 1],  face: 'side',   corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], shade: 0.74 },
  { n: [0, 0, -1], face: 'side',   corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], shade: 0.74 },
];

const TILE_INSET = 0.0; // без зазоров: атлас тайл-в-тайл

// Оттенок биома приходит в sRGB (hex из палитры), а атрибут vertexColors
// в three r152+ считается ЛИНЕЙНЫМ без пересчёта. Поэтому переводим hex в
// линейное один раз и возвращаем нормализованный множитель:
//   - по ЯРКОСТИ (Rec.709), а не по среднему каналов, — иначе оттенок сам
//     по себе меняет яркость блока (тёплые тона темнят, холодные светлят);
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

// Ambient Occlusion: для вершины на грани смотрим на 3 соседних блока.
// Возвращает 0..1 (1 — открыто, 0 — полное затенение).
function aoFor(get, x, y, z, n, c) {
  const nx = n[0], ny = n[1], nz = n[2];
  const sx = c[0] ? 1 : -1, sy = c[1] ? 1 : -1, sz = c[2] ? 1 : -1;

  // «Передняя» точка — сосед по нормали
  const bx = x + nx, by = y + ny, bz = z + nz;

  let s1, s2, cor;

  if (nx !== 0) {
    // грань X: касательные оси — Y и Z
    s1 = isOpaque(get(bx, by, bz + sz)) ? 1 : 0;
    s2 = isOpaque(get(bx, by + sy, bz)) ? 1 : 0;
    cor = isOpaque(get(bx, by + sy, bz + sz)) ? 1 : 0;
  } else if (ny !== 0) {
    // грань Y: касательные оси — X и Z
    s1 = isOpaque(get(bx, by, bz)) ? 1 : 0;
    s2 = isOpaque(get(bx, by, bz + sz)) ? 1 : 0;
    cor = isOpaque(get(bx + sx, by, bz + sz)) ? 1 : 0;
  } else {
    // грань Z: касательные оси — X и Y
    s1 = isOpaque(get(bx + sx, by, bz)) ? 1 : 0;
    s2 = isOpaque(get(bx, by + sy, bz)) ? 1 : 0;
    cor = isOpaque(get(bx + sx, by + sy, bz)) ? 1 : 0;
  }

  const score = (s1 && s2) ? 0 : 3 - (s1 + s2 + cor);
  return score / 3;
}

export function buildChunkGeometry(world, chunk, atlas, biomeTints) {
  const opaque = { pos: [], uv: [], col: [], idx: [] };
  const trans = { pos: [], uv: [], col: [], idx: [] };
  const plants = { pos: [], uv: [], col: [], idx: [] };
  const glass = { pos: [], uv: [], col: [], idx: [] };
  const water = { pos: [], uv: [], col: [], idx: [] };

  // true, если часть граней пропущена из-за отсутствия соседних чанков:
  // такой чанк нужно пересобрать, когда соседи подгрузятся.
  let needsNeighbors = false;

  const ox = chunk.cx * CHUNK, oz = chunk.cz * CHUNK;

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

  for (let y = 0; y < HEIGHT; y++) {
    for (let z = 0; z < CHUNK; z++) {
      for (let x = 0; x < CHUNK; x++) {
        const id = chunk.blocks[chunk.index(x, y, z)];
        if (id === B.AIR) continue;

        if (isPlant(id)) {
          emitPlant(plants, x, y, z, id, atlas, tintOf(x, z, 'grass'));
          continue;
        }

        // Стекло/лёд — своя категория: плотная прозрачность, свой материал.
        // Вода — своя категория (у неё шейдер с волнами), стекло — своя,
        // остальное прозрачное (листва) — общая.
        const target = isLiquid(id) ? water : (isGlass(id) ? glass : (isTransparent(id) ? trans : opaque));

        for (const f of FACES) {
          // Сосед по горизонтали неизвестен (чанк не готов) — не рисуем грань,
          // иначе на стыке появится шов, особенно заметный на воде.
          if ((f.n[0] !== 0 || f.n[2] !== 0) && !neighborReady(x + f.n[0], z + f.n[2])) {
            needsNeighbors = true;
            continue;
          }

          const nb = get(x + f.n[0], y + f.n[1], z + f.n[2]);
          if (nb === id) continue;

          // Непрозрачный блок перед нами — грань не нужна
          if (isOpaque(nb)) continue;

          // Стекло/лёд: не рисуем грань между одинаковыми (стекло-стекло, лёд-лёд),
          // но ОБЯЗАТЕЛЬНО рисуем на стыке стекло↔лёд — иначе блоки «сливаются».
          if (isGlass(id) && isGlass(nb)) continue;

          // Прозрачный блок прикрывает только прозрачный того же типа
          if (isTransparent(id) && !isGlass(id) && isTransparent(nb) && nb !== B.AIR && !isPlant(nb)) {
            if (!isLiquid(id)) continue; // например листва перед листвой — не рисуем
          }

          const tileName = tileFor(id, f.face);
          const uvBox = tileName ? atlas.uvOf(tileName) : [0, 0, 1, 1];
          const [u0, v0, u1, v1] = uvBox;

          const base = target.pos.length / 3;
          // Оттенок биома должен быть МНОЖИТЕЛЕМ яркости, а не заменой цвета:
          // иначе камень, земля и бревно теряют собственные текстуры и цвет.
          // tintLinearMul вернёт уже линейный множитель с единичной яркостью.
          const tintHex = BLOCKS[id].tint ? tintOf(x, z, BLOCKS[id].tint) : 0xffffff;
          const [cr, cg, cb] = tintLinearMul(tintHex);

          // углы грани и соответствующие UV (порядок: [0,0],[1,0],[1,1],[0,1] углов отрисовки)
          const uvCorners = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];

          for (let k = 0; k < 4; k++) {
            const c = f.corners[k];
            target.pos.push(x + c[0], y + c[1], z + c[2]);
            target.uv.push(uvCorners[k][0], uvCorners[k][1]);

            // AO считаем только для непрозрачных; у прозрачных и воды — ровный свет
            const ao = isOpaque(id) ? aoFor(get, x, y, z, f.n, c) : 1;
            const shade = f.shade * (0.55 + 0.45 * ao);
            target.col.push(cr * shade, cg * shade, cb * shade);
          }

          // Если AO-затенение разное, поворачиваем триангуляцию, чтобы не было «швов»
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
    // Если true — чанк собрался «недоделанным» из-за отсутствия соседей
    needsNeighbors,
  };
}

function emitPlant(target, x, y, z, id, atlas, tint) {
  const tileName = tileFor(id, 'side');
  const [u0, v0, u1, v1] = tileName ? atlas.uvOf(tileName) : [0, 0, 1, 1];
  // То же правило, что и для блоков: линейный множитель с единичной яркостью.
  const [cr, cg, cb] = tintLinearMul(tint);
  const W = 0.5; // половина ширины креста
  const h = 0.95;

  const planes = [
    // диагональ A
    [[x + 0.5 - W, y, z + 0.5 - W], [x + 0.5 + W, y, z + 0.5 + W], [x + 0.5 + W, y + h, z + 0.5 + W], [x + 0.5 - W, y + h, z + 0.5 - W]],
    // диагональ B
    [[x + 0.5 + W, y, z + 0.5 - W], [x + 0.5 - W, y, z + 0.5 + W], [x + 0.5 - W, y + h, z + 0.5 + W], [x + 0.5 + W, y + h, z + 0.5 - W]],
  ];

  for (const corners of planes) {
    const base = target.pos.length / 3;
    const uvs = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    for (let k = 0; k < 4; k++) {
      target.pos.push(corners[k][0], corners[k][1], corners[k][2]);
      target.uv.push(uvs[k][0], uvs[k][1]);
      const s = 0.92;
      target.col.push(cr * s, cg * s, cb * s);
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
  g.setIndex(buf.idx);
  // КРИТИЧНО: MeshLambertMaterial освещаемый. Без атрибута normal three
  // подставляет нулевую нормаль, dot(N, L) = 0, и диффузный свет обнуляется —
  // вся геометрия рендерится чёрной (небо при этом видно, оно ShaderMaterial).
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}
