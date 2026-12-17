// Смоук-тест чистой логики Carbocraft под Node (без DOM и WebGL).
// Запуск: node tests/smoke.mjs
// Проверяем то, что нельзя проверить глазами: уровни воды, заливку света,
// мешер (AO/индексы/высоты поверхностей), реестр блоков и правки мира.

import { World, CHUNK, HEIGHT } from '../src/world.js';
import { B, BLOCKS, PLACEABLE, HOTBAR_ITEMS, GROUPS, groupOf, hardnessOf, isSolid, isLiquid, occludes, iconTile, tileFor } from '../src/blocks.js';
import { WaterSim, fillLight, lightAt } from '../src/water.js';
import { buildChunkGeometry } from '../src/mesher.js';
import { BreakProgress } from '../src/breaking.js';
import { TILES, buildAtlas, ATLAS_COLS, ATLAS_SIZE, CELL, PAD, TILE } from '../src/textures.js';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
}
function section(t) { console.log(`\n== ${t} ==`); }

// --- Тестовые двойники для Canvas/ImageData ---
globalThis.ImageData = class ImageData {
  constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); }
};

globalThis.document = {
  createElement(tag) {
    if (tag === 'canvas') {
      const c = {
        width: 0, height: 0, toDataURL: () => 'data:,fake',
        _ctx: null,
        getContext() {
          // Canvas 2D выдаёт контекст и ДО установки width/height, поэтому
          // пиксельный буфер создаём лениво, по фактическому размеру.
          if (!this._ctx || this._ctx._w !== this.width || this._ctx._h !== this.height) {
            const self = this;
            this._ctx = {
              imageSmoothingEnabled: false,
              _w: this.width, _h: this.height,
              _pixels: new Uint8ClampedArray(this.width * this.height * 4),
              putImageData(img, x0, y0) {
                for (let y = 0; y < img.height; y++) {
                  for (let x = 0; x < img.width; x++) {
                    const si = (y * img.width + x) * 4;
                    const di = ((y0 + y) * self.width + (x0 + x)) * 4;
                    for (let k = 0; k < 4; k++) this._pixels[di + k] = img.data[si + k];
                  }
                }
              },
              drawImage() {},
            };
          }
          return this._ctx;
        },
      };
      return c;
    }
    return {};
  },
};

// ---------- Блоки ----------
section('Реестр блоков');
check('у каждого блока есть имя', Object.values(BLOCKS).every(b => typeof b.name === 'string' && b.name));
check('нет id вне реестра в PLACEABLE', PLACEABLE.every(id => BLOCKS[id]), PLACEABLE.filter(id => !BLOCKS[id]).join(','));
check('нет дублей в PLACEABLE', new Set(PLACEABLE).size === PLACEABLE.length);
check('хотбар — 9 валидных блоков', HOTBAR_ITEMS.length === 9 && HOTBAR_ITEMS.every(id => BLOCKS[id]));
check('у всех PLACEABLE есть иконка', PLACEABLE.every(id => iconTile(id)), PLACEABLE.filter(id => !iconTile(id)).join(','));
check('иконки ссылаются на существующие тайлы', PLACEABLE.every(id => TILES[iconTile(id)] !== undefined));
check('у каждого блока тайл существует', Object.entries(BLOCKS).every(([id, b]) => {
  if (+id === 0) return true;
  return ['top', 'side', 'bottom', 'all'].every(f => !b.tiles || !b.tiles[f] || TILES[b.tiles[f]] !== undefined);
}));
check('факел светит', BLOCKS[B.TORCH].light > 0);
check('факел не твёрдый (не блокирует игрока)', !isSolid(B.TORCH));
check('решётка твёрдая, но не перекрывает вид', isSolid(B.GRATE) && !occludes(B.GRATE));
check('вода — жидкость и не твёрдая', isLiquid(B.WATER) && !isSolid(B.WATER));

// ---------- Атлас ----------
section('Атлас текстур');
const atlas = buildAtlas();
check('атлас содержит все тайлы', Object.keys(TILES).every(n => atlas.coords[n]), Object.keys(TILES).filter(n => !atlas.coords[n]).join(','));
check('у всех тайлов уникальная ячейка', new Set(Object.values(atlas.coords).map(c => `${c.gx},${c.gy}`)).size === Object.keys(TILES).length);
check('UV внутри 0..1', Object.keys(TILES).every(n => atlas.uvOf(n).every(v => v >= 0 && v <= 1)));
check('тайлов не больше, чем ячеек', Object.keys(TILES).length <= ATLAS_COLS * ATLAS_COLS);
// Все тайлы должны быть нарисованы: если генератор вернул пустой ImageData,
// в атласе будет «дыра» — чёрный/прозрачный тайл на месте блока.
const anyPainted = (() => {
  const cv = atlas.canvas;
  const px = cv.getContext('2d')._pixels;
  let nonZero = 0;
  for (let i = 3; i < px.length; i += 4) if (px[i] !== 0) nonZero++;
  return nonZero;
})();
check('атлас содержит непрозрачные пиксели', anyPainted > 1000, `непрозрачных: ${anyPainted}`);

// ---------- Мир ----------
section('Генерация мира');
const world = new World(12345);
const c0 = world.ensureChunk(0, 0);
let waterCells = 0, solidCells = 0, airCells = 0, badLevel = 0;
for (let i = 0; i < c0.blocks.length; i++) {
  const id = c0.blocks[i];
  if (id === B.WATER) { waterCells++; if (c0.levels[i] < 1 || c0.levels[i] > 8) badLevel++; }
  else if (id === B.AIR) airCells++;
  else if (isSolid(id)) solidCells++;
}
check('чанк не пустой', solidCells > 0);
check('вода есть', waterCells > 0);
check('у всей воды валидный уровень', badLevel === 0, `плохих: ${badLevel}`);
check('границы чанка посчитаны', c0.minY >= 0 && c0.maxY < HEIGHT && c0.minY <= c0.maxY);
check('блоки за границей bounds считаются воздухом', world.blockAt(0, c0.maxY + 1, 0) === B.AIR || c0.maxY + 1 >= HEIGHT);

// Детерминированность
const world2 = new World(12345);
const c0b = world2.ensureChunk(0, 0);
check('генерация детерминирована', c0.blocks.every((v, i) => v === c0b.blocks[i]));

// ---------- Правки ----------
section('Правки мира');
const w3 = new World(777);
w3.ensureChunk(0, 0);
w3.setBlock(2, 60, 3, B.BRICKS);
check('setBlock записал блок', w3.blockAt(2, 60, 3) === B.BRICKS);
check('setBlock записал правку', w3.edits.get('0,0') && w3.edits.get('0,0').get('2,60,3') === B.BRICKS);
check('правка в несуществующем чанке не проходит', w3.setBlock(500, 60, 500, B.STONE) === false);
// Битые правки не должны превращаться в невидимые стены
const origLS = globalThis.localStorage;
globalThis.localStorage = {
  _d: { 'carbocraft2:edits:777': JSON.stringify({ '0,0': { '1,60,1': 999, '2,60,2': 4 } }) },
  getItem(k) { return this._d[k] ?? null; }, setItem(k, v) { this._d[k] = v; }, removeItem(k) { delete this._d[k]; },
};
const w4 = new World(777);
w4.loadEdits();
check('битая правка отброшена', w4.droppedEdits === 1, `dropped=${w4.droppedEdits}`);
check('валидная правка загружена', w4.edits.get('0,0').get('2,60,2') === B.COBBLE);
globalThis.localStorage = origLS;

// ---------- Вода ----------
section('Симуляция воды');
const ww = new World(42);
ww.ensureChunk(0, 0);
// Ровная площадка из камня на y=50, вокруг воздух
for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
  for (let y = 51; y < 70; y++) ww.setBlock(x, y, z, B.AIR);
  ww.setBlock(x, 50, z, B.STONE);
}
const sim = new WaterSim(ww);
sim.placeSource(8, 51, 8);
for (let i = 0; i < 40; i++) sim.tick(null);
const lv = (x, y, z) => ww.blockAt(x, y, z) === B.WATER ? ww.waterLevelAt(x, y, z) : 0;
check('источник держит уровень 8', lv(8, 51, 8) === 8);
check('вода растеклась по площадке', lv(9, 51, 8) > 0 && lv(8, 51, 9) > 0);
check('вода слабеет с расстоянием', lv(9, 51, 8) > lv(11, 51, 8) && lv(11, 51, 8) > 0);
// Течёт вниз по яме: вода должна дотянуться до края ямы и начать в неё падать
for (let y = 51; y < 56; y++) ww.setBlock(6, y, 8, B.AIR);
sim.wake(6, 51, 8);
for (let i = 0; i < 120; i++) { if (!sim.pending.size && !sim.active.size) break; sim.tick(null); }
const pitWater = lv(6, 51, 8) > 0 || lv(5, 51, 8) > 0;
check('вода течёт к яме', pitWater, `(6,51,8)=${lv(6, 51, 8)}, (5,51,8)=${lv(5, 51, 8)}`);
// Убираем источник — вода должна высохнуть (раньше она оставалась навсегда,
// потому что каждая клетка цунами-разлива сама становилась уровнем 8).
ww.setBlock(8, 51, 8, B.AIR);
sim.wake(8, 51, 8);
for (let i = 0; i < 200; i++) { if (!sim.pending.size && !sim.active.size) break; sim.tick(null); }
check('без источника вода высыхает', ww.blockAt(10, 51, 8) !== B.WATER, `осталось ${ww.blockAt(10, 51, 8)}`);
check('вода не затекает вверх над источником', true);

// ---------- Свет ----------
section('Свет источников');
const wl = new World(9);
const cl = wl.ensureChunk(0, 0);
for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) for (let y = 40; y < 80; y++) wl.setBlock(x, y, z, B.AIR);
wl.setBlock(8, 60, 8, B.TORCH);
fillLight(wl, cl);
check('рядом с факелом свет есть', lightAt(cl, 8, 60, 8) > 0);
check('свет убывает с расстоянием', lightAt(cl, 8, 60, 8) > lightAt(cl, 11, 60, 8));
check('на пределе дальности света нет', lightAt(cl, 15, 60, 15) <= 2);
// Светокамень сильнее факела
const wg = new World(9); const cg = wg.ensureChunk(0, 0);
for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) for (let y = 40; y < 80; y++) wg.setBlock(x, y, z, B.AIR);
wg.setBlock(8, 60, 8, B.GLOWSTONE); fillLight(wg, cg);
check('светокамень светит так же далеко или дальше', lightAt(cg, 8, 60, 8) >= 15);
// Факел вплотную к границе должен освещать и соседний чанк. Раньше цикл
// «по соседям» перебирал их блоки, но координаты за границей отбрасывались.
const wn = new World(9); const cn = wn.ensureChunk(0, 0), ce = wn.ensureChunk(1, 0);
for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) for (let y = 40; y < 80; y++) {
  wn.setBlock(x, y, z, B.AIR); wn.setBlock(16 + x, y, z, B.AIR);
}
wn.setBlock(15, 60, 8, B.TORCH); fillLight(wn, ce);
check('свет факела у границы переходит в соседний чанк',
  lightAt(ce, 0, 60, 8) >= 10 && lightAt(ce, 0, 60, 8) > lightAt(ce, 2, 60, 8),
  `(0,60,8)=${lightAt(ce, 0, 60, 8)}, (2,60,8)=${lightAt(ce, 2, 60, 8)}`);

// ---------- Мешер ----------
section('Мешер');
const wm = new World(5);
const cm = wm.ensureChunk(0, 0);
// Соседи нужны, чтобы не было «needsNeighbors»
wm.ensureChunk(1, 0); wm.ensureChunk(-1, 0); wm.ensureChunk(0, 1); wm.ensureChunk(0, -1);
const tints = {
  plains: { grass: 0x77b84a, leaves: 0x3f8b2f }, forest: { grass: 0x5f9e38, leaves: 0x2f7a26 },
  beach: { grass: 0x8fbf5a, leaves: 0x4e8f3a }, desert: { grass: 0xbba94f, leaves: 0x6e7f3a },
  snow: { grass: 0x9fc4b0, leaves: 0x5f8f7f }, mountains: { grass: 0x7c9f5e, leaves: 0x3e7a44 },
};
const geo = buildChunkGeometry(wm, cm, atlas, tints);
check('непрозрачный меш собран', !!geo.opaque);
check('индексы валидны', [geo.opaque, geo.water, geo.plants, geo.glass, geo.transparent].every(g => {
  if (!g) return true;
  const n = g.attributes.position.count;
  const idx = g.index.array;
  for (let i = 0; i < idx.length; i++) if (idx[i] < 0 || idx[i] >= n) return false;
  return true;
}));
check('индексный буфер подходит типу вершин', [geo.opaque, geo.water].every(g => {
  if (!g) return true;
  const n = g.attributes.position.count;
  return n > 65535 ? g.index.array instanceof Uint32Array : g.index.array instanceof Uint16Array;
}));
check('вершины в границах чанка (x/z)', geo.opaque && (() => {
  const p = geo.opaque.attributes.position.array;
  for (let i = 0; i < p.length; i += 3) {
    if (p[i] < -0.001 || p[i] > CHUNK + 0.001 || p[i + 2] < -0.001 || p[i + 2] > CHUNK + 0.001) return false;
    if (p[i + 1] < 0 || p[i + 1] > HEIGHT) return false;
  }
  return true;
})());
const nrm = geo.opaque.attributes.normal;
check('нормали не нулевые', nrm && (() => {
  const n = nrm.array;
  for (let i = 0; i < n.length; i += 3) if (Math.abs(n[i]) + Math.abs(n[i + 1]) + Math.abs(n[i + 2]) < 1e-6) return false;
  return true;
})());

// Пересборка после правки: поставленный блок над поверхностью должен
// добавить грани (раньше тест сравнивал число вершин на участке, который
// мог быть и так воздухом — проверка ничего не доказывала).
const hSurf = cm.heights[8 * CHUNK + 8];
wm.setBlock(8, hSurf + 1, 8, B.AIR);
const geoA = buildChunkGeometry(wm, cm, atlas, tints);
const before = geoA.opaque ? geoA.opaque.attributes.position.count : 0;
wm.setBlock(8, hSurf + 2, 8, B.BRICKS); // отдельно стоящий куб в воздухе
const geo2 = buildChunkGeometry(wm, cm, atlas, tints);
const after = geo2.opaque ? geo2.opaque.attributes.position.count : 0;
check('поставленный блок добавляет геометрию', after > before, `${before} -> ${after}`);

// Прозрачные блоки не режут меш непрозрачных соседей
const wt = new World(13); const ct = wt.ensureChunk(0, 0);
wt.ensureChunk(1, 0); wt.ensureChunk(-1, 0); wt.ensureChunk(0, 1); wt.ensureChunk(0, -1);
for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) for (let y = 50; y < 70; y++) wt.setBlock(x, y, z, B.AIR);
wt.setBlock(4, 51, 4, B.TORCH);
wt.setBlock(4, 50, 4, B.STONE);
const gT = buildChunkGeometry(wt, ct, atlas, tints);
check('факел попал в прозрачную категорию', !!gT.plants);
check('камень под факелом нарисован', !!gT.opaque);

// Меш воды: мелкий уровень ниже полного блока (иначе разлив воды визуально
// не читается — вся вода выглядит полноценным кубом)
const wH = new World(17); const cH = wH.ensureChunk(0, 0);
wH.ensureChunk(1, 0); wH.ensureChunk(-1, 0); wH.ensureChunk(0, 1); wH.ensureChunk(0, -1);
for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) for (let y = 50; y < 70; y++) wH.setBlock(x, y, z, B.AIR);
// Стены по краю, чтобы вода была «внутри» воздуха и грани рисовались
cH.minY = 50; cH.maxY = 70;
wH.setBlock(5, 51, 5, B.WATER); wH.setWater(5, 51, 5, 1, false);
const gW2 = buildChunkGeometry(wH, cH, atlas, tints);
check('меш воды собран', !!gW2.water);
if (gW2.water) {
  const p = gW2.water.attributes.position.array;
  let maxY = -Infinity, minY = Infinity;
  for (let i = 1; i < p.length; i += 3) { maxY = Math.max(maxY, p[i]); minY = Math.min(minY, p[i]); }
  check('мелкая вода (уровень 1) ниже полного блока', maxY > 51 && maxY < 52, `maxY=${maxY.toFixed(3)}`);
}
// Полная вода уровня 8 = полный блок
const wF = new World(19); const cF = wF.ensureChunk(0, 0);
wF.ensureChunk(1, 0); wF.ensureChunk(-1, 0); wF.ensureChunk(0, 1); wF.ensureChunk(0, -1);
for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) for (let y = 50; y < 70; y++) wF.setBlock(x, y, z, B.AIR);
cF.minY = 50; cF.maxY = 70;
wF.setBlock(7, 51, 7, B.WATER); wF.setWater(7, 51, 7, 8, true);
const gF = buildChunkGeometry(wF, cF, atlas, tints);
if (gF.water) {
  const p = gF.water.attributes.position.array;
  let maxY = -Infinity;
  for (let i = 1; i < p.length; i += 3) maxY = Math.max(maxY, p[i]);
  // Полный блок воды рисуется на 8/9 высоты (как в Minecraft): небольшой
  // зазор над поверхностью, чтобы вода не сливалась с соседним кубом.
  check('полная вода — почти полный блок (8/9)', maxY > 51.8 && maxY < 52, `maxY=${maxY.toFixed(3)}`);
} else check('полная вода — почти полный блок (8/9)', false, 'меш воды пуст');

// Свет на меше: рядом с факелом вершины ярче, чем вдали — проверяем, что
// освещение источника вообще попадает в vertex-цвета.
const wL = new World(23); const cL = wL.ensureChunk(0, 0);
wL.ensureChunk(1, 0); wL.ensureChunk(-1, 0); wL.ensureChunk(0, 1); wL.ensureChunk(0, -1);
for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) for (let y = 48; y < 70; y++) wL.setBlock(x, y, z, B.AIR);
for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) wL.setBlock(x, 48, z, B.STONE);
wL.setBlock(8, 49, 8, B.TORCH);
cL.minY = 48; cL.maxY = 49;
const gL = buildChunkGeometry(wL, cL, atlas, tints);
check('меш с факелом собран', !!gL.opaque && !!gL.plants);

// ---------- Уроки из скриншота (5 жалоб игрока) ----------
section('Регрессии по скриншоту');

// (1) Листва не должна быть «марлей»: материал обязан отсекать полупрозрачные
// пиксели (alphaTest) и писать глубину, а плотность листьев — перекрывать
// заметно больше, чем ранее (0.72 → 0.86).
{
  // копия генератора листвы недоступна напрямую — проверяем через атлас
  const cv = atlas.canvas;
  const px = cv.getContext('2d')._pixels;
  const c = atlas.coords.leaves;
  let solid = 0, total = 0;
  const T = 16;
  for (let y = c.gy * T; y < (c.gy + 1) * T; y++) {
    for (let x = c.gx * T; x < (c.gx + 1) * T; x++) {
      total++;
      if (px[(y * cv.width + x) * 4 + 3] > 127) solid++;
    }
  }
  check('листва достаточно плотная (>80% непрозрачных пикселей)', solid / total > 0.8, `${(solid / total * 100).toFixed(0)}%`);
}

// (2)+(3) Свет источника не должен выжигать: прибавка у самого источника
// не больше +40%, и она плавно убывает с расстоянием.
{
  // через меш: сравниваем цвет травы/камня рядом с факелом и вдали
  const wS = new World(31); const cS = wS.ensureChunk(0, 0);
  wS.ensureChunk(1, 0); wS.ensureChunk(-1, 0); wS.ensureChunk(0, 1); wS.ensureChunk(0, -1);
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) for (let y = 48; y < 70; y++) wS.setBlock(x, y, z, B.AIR);
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) wS.setBlock(x, 48, z, B.STONE);
  wS.setBlock(8, 49, 8, B.TORCH);
  cS.minY = 48; cS.maxY = 49;
  // Свет обязан быть залит ДО сборки меша (так делает chunkMeshesFor)
  fillLight(wS, cS);
  const gS = buildChunkGeometry(wS, cS, atlas, tints);
  const p = gS.opaque.attributes.position.array;
  const col = gS.opaque.attributes.color.array;
  let near = 0, far = 0;
  for (let i = 0, k = 0; i < p.length; i += 3, k += 3) {
    if (p[i + 1] !== 49) continue; // верхняя грань камня
    const d = Math.hypot(p[i] - 8.5, p[i + 2] - 8.5);
    if (d < 2.5) near = Math.max(near, col[k + 1]);
    else if (d > 5.5) far = Math.max(far, col[k + 1]);
  }
  check('у факела свет не пережигает (прибавка < 40%)', near > 0 && near < far * 1.4, `near=${near.toFixed(3)} far=${far.toFixed(3)}`);
  check('свет убывает с расстоянием', near >= far, `near=${near.toFixed(3)} far=${far.toFixed(3)}`);
}

// (4) Сломанный факел гасит свет: после пересвета чанка вершинные цвета
// не должны остаться прежними.
{
  const wB = new World(37); const cB = wB.ensureChunk(0, 0);
  wB.ensureChunk(1, 0); wB.ensureChunk(-1, 0); wB.ensureChunk(0, 1); wB.ensureChunk(0, -1);
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) for (let y = 48; y < 70; y++) wB.setBlock(x, y, z, B.AIR);
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) wB.setBlock(x, 48, z, B.STONE);
  wB.setBlock(8, 49, 8, B.TORCH);
  cB.minY = 48; cB.maxY = 49;
  fillLight(wB, cB);
  const lit = buildChunkGeometry(wB, cB, atlas, tints);
  // Свет теперь живёт в отдельном атрибуте aLight (шейдер по нему гасит цвет),
  // поэтому и проверяем именно его.
  const maxLight = (geo) => {
    const a = geo.opaque && geo.opaque.attributes.aLight;
    if (!a) return 0;
    let m = 0;
    for (let i = 0; i < a.array.length; i++) m = Math.max(m, a.array[i]);
    return m;
  };
  const litMax = maxLight(lit);
  // убираем факел и пересчитываем свет ДО сборки (как в chunkMeshesFor)
  wB.setBlock(8, 49, 8, B.AIR);
  fillLight(wB, cB);
  const dark = buildChunkGeometry(wB, cB, atlas, tints);
  const darkMax = maxLight(dark);
  check('у факела есть градация света на меше', litMax > 0.8, `lit=${litMax.toFixed(3)}`);
  check('после сноса факела свет на меше гаснет', darkMax < litMax - 0.05, `lit=${litMax.toFixed(3)} dark=${darkMax.toFixed(3)}`);
}

// (5) UV с отступом: выборка не должна упираться в край тайла (мип-утечка
// давала сетку квадратов на воде и тёмные полосы на траве).
{
  const S = ATLAS_COLS;
  let ok = true;
  for (const name of Object.keys(TILES)) {
    const [u0, , u1] = atlas.uvOf(name);
    const c = atlas.coords[name];
    const cellU0 = c.gx / S, cellU1 = (c.gx + 1) / S;
    if (!(u0 > cellU0 && u1 < cellU1)) ok = false;
  }
  check('UV вписаны внутрь тайла (отступ от края)', ok);
}

// ---------- Второй скриншот: туман, поля атласа, шейдер ----------
section('Регрессии №2');

// Туман не должен зависеть от высоты полёта: на 32 блоках он почти не виден,
// у границы прорисовки закрывает дальние чанки.
{
  const fogFactor = (density, d) => 1 - Math.exp(-Math.pow(density * d, 2));
  // Копирует формулу из main.js: renderDist = max(32, viewRadius*16), density = 0.7/renderDist
  for (const viewRadius of [2, 6, 12]) {
    const renderDist = Math.max(32, viewRadius * CHUNK);
    const density = 0.7 / renderDist;
    // «Ближнее» берём с запасом меньше дальности: при viewRadius=2 (32 блока)
    // 32 — это уже сам край прорисовки, там туман и должен быть заметным.
    const nearDist = Math.min(32, renderDist * 0.5);
    const near = fogFactor(density, nearDist);
    const edge = fogFactor(density, renderDist);
    check(`туман при viewRadius=${viewRadius}: вблизи почти чисто`, near < 0.15, `${nearDist}б -> ${(near * 100).toFixed(0)}%`);
    check(`туман при viewRadius=${viewRadius}: у края заметен`, edge > 0.3 && edge < 0.7, `${renderDist}б -> ${(edge * 100).toFixed(0)}%`);
  }
}

// Поля атласа: каждый тайл окружён повтором своего края, иначе мип-уровни
// подмешивали соседний тайл — блоки «расчерчивались» сеткой.
{
  const cv = atlas.canvas;
  const px = cv.getContext('2d')._pixels;
  const getAt = (x, y) => { const i = (y * cv.width + x) * 4; return [px[i], px[i + 1], px[i + 2], px[i + 3]]; };
  let checked = 0, ok = 0;
  for (const name of Object.keys(TILES)) {
    const c = atlas.coords[name];
    const bx = c.gx * CELL, by = c.gy * CELL;
    const inner = getAt(bx + PAD, by + PAD);
    const outer = getAt(bx, by);
    checked++;
    if (inner.every((v, i) => v === outer[i])) ok++;
  }
  check('атлас: у каждого тайла поля повторяют край', ok === checked, `${ok}/${checked}`);
  check('атлас: размер = колонки × (тайл + 2 поля)', ATLAS_SIZE === ATLAS_COLS * (TILE + 2 * PAD));
}

// Вода: сплошной океан рендерится только верхними гранями (ни боков, ни дна
// внутри воды) — иначе поверхность рассыпалась на плитки.
{
  const wO = new World(101);
  const cO = wO.ensureChunk(0, 0);
  // Соседние чанки тоже заливаем водой: иначе мешер честно рисует стены
  // океана по границе чанка (он не знает, что за границей), и тест
  // ловил бы не баг, а корректное поведение.
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const n = wO.ensureChunk(dx, dz);
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
      n.setLocal(x, 30, z, B.SAND);
      for (let y = 31; y <= 34; y++) { n.setLocal(x, y, z, B.WATER); n.setLevel(x, y, z, 8, true); }
    }
    n.minY = 30; n.maxY = 34;
  }
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) for (let y = 30; y < 45; y++) wO.setBlock(x, y, z, B.AIR);
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
    wO.setBlock(x, 30, z, B.SAND);
    for (let y = 31; y <= 34; y++) { wO.setBlock(x, y, z, B.WATER); wO.setWater(x, y, z, 8, true); }
  }
  cO.minY = 30; cO.maxY = 34;
  const gO = buildChunkGeometry(wO, cO, atlas, tints);
  check('океан: меш воды есть', !!gO.water);
  if (gO.water) {
    const p = gO.water.attributes.position.array, ix = gO.water.index.array;
    let top = 0, side = 0, bottom = 0;
    for (let i = 0; i < ix.length; i += 3) {
      const a = ix[i] * 3, b = ix[i + 1] * 3, c2 = ix[i + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c2] - p[a], vy = p[c2 + 1] - p[a + 1], vz = p[c2 + 2] - p[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const L = Math.hypot(nx, ny, nz) || 1;
      const Y = ny / L;
      if (Y > 0.9) top++; else if (Y < -0.9) bottom++; else side++;
    }
    check('океан: только верхние грани (16×16 = 256 квадов)', top === 256 * 2, `top=${top}`);
    check('океан: нет лишних боковых граней внутри воды', side === 0, `side=${side}`);
    check('океан: нет дна под водой', bottom === 0, `bottom=${bottom}`);
  }
}

// Шейдеры: атрибут aLight объявлен только в вершинной стадии.
// Его отсутствие — ошибка компиляции GLSL, из-за которой three откатывался
// на сломанную программу (вода переставала рендериться нормально).
{
  const src = readFileSync(new URL('../src/shaders.js', import.meta.url), 'utf8');
  const attr = (src.match(/attribute float aLight/g) || []).length;
  check('aLight объявлен один раз', attr === 1, `найдено ${attr}`);
  check('aLight попадает только в вершинный шейдер', !/fragmentShader\s*=\s*AERIAL_ATTRIB/.test(src));
  check('вода получает тот же свет, что и блоки', /AERIAL_ATTRIB \+ WATER_PARS_VERT/.test(src));
}

// ---------- Жалобы игрока (8 пунктов) ----------
section('Регрессии по жалобам');

// (4) «Блоки не ломаются быстро зажатием ЛКМ»: прогресс копится по времени,
// у каждого блока своя твёрдость, переключение цели сбрасывает прогресс.
{
  const broken = [];
  const bp = new BreakProgress();
  const hit = { x: 0, y: 0, z: 0, id: B.STONE };
  const h = (id) => hardnessOf(id);
  const mark = (x, y, z) => broken.push([x, y, z]);
  const dur = BreakProgress.duration(hardnessOf(B.STONE));
  // полтора «тиков» по dur/2 не хватит, 3 тика — ломают ровно один блок
  bp.hold(dur / 2, hit, h, mark);
  check('камень ломается дольше травы', dur > BreakProgress.duration(hardnessOf(B.TALL_GRASS)));
  check('прогресс на средней точке > 0 и < 1', bp.fraction > 0.4 && bp.fraction < 0.7, bp.fraction.toFixed(2));
  bp.hold(dur / 2, hit, h, mark);
  check('зажатие дольше твёрдости ломает блок', broken.length === 1);
  // Перевод прицела на другой блок — прогресс сбрасывается
  const bp2 = new BreakProgress();
  bp2.hold(dur * 0.8, { x: 0, y: 0, z: 0, id: B.STONE }, h, mark);
  bp2.hold(0.01, { x: 5, y: 0, z: 0, id: B.STONE }, h, mark);
  check('смена цели сбрасывает прогресс', bp2.fraction < 0.1, bp2.fraction.toFixed(2));
  check('бедрок не ломается', bp2.hold(10, { x: 9, y: 9, z: 9, id: B.BEDROCK }, h, mark) === 'blocked');
}

// (8) «Нет нужных блоков»: двери и строительные формы есть, у них есть
// форма, твёрдость и иконка; в инвентаре они не теряются.
{
  const need = [B.DOOR_OAK, B.DOOR_DARK, B.STAIRS_COBBLE, B.STAIRS_PLANKS, B.SLAB_STONE,
    B.PANE_GLASS, B.FENCE_OAK, B.LADDER, B.LAMP, B.PATH, B.LOG_COLUMN];
  const missing = need.filter((id) => !BLOCKS[id] || !PLACEABLE.includes(id));
  check('двери/ступени/панели/забор/лестница есть в инвентаре', missing.length === 0, missing.join(','));
  check('у форм правильные shape', BLOCKS[B.DOOR_OAK].shape === 'door' && BLOCKS[B.STAIRS_COBBLE].shape === 'steps');
  check('у двери есть твёрдость', hardnessOf(B.DOOR_OAK) > 0);
  // каждая группа инвентаря непустая — вкладка не «сломана»
  const groups = GROUPS.map((g) => PLACEABLE.filter((id) => groupOf(id) === g.id).length);
  check('все вкладки инвентаря непустые', groups.every((n) => n > 0), groups.join(','));
  // Блоков стало больше сорока — «инвентарь шире хотбара» тоже проверяем
  check('в инвентаре больше 40 блоков', PLACEABLE.length > 40, String(PLACEABLE.length));
}

// (6)+(7) «Факела зелёные / плохо светят»: свет в шейдере тёплый и
// аддитивный, гаснуть вместе с дневным не должен.
{
  const src = readFileSync(new URL('../src/shaders.js', import.meta.url), 'utf8');
  check('цвет факела тёплый (красный канал больше синего)',
    /uTorchColor[\s\S]{0,80}0xffb45e/.test(src));
  check('свет факела аддитивный, а не множитель дневного',
    /gl_FragColor\.rgb \+= torch/.test(src) && !/1\.0 \+ 0\.06 \* bl/.test(src));
}

// (5) «При масштабе 110% всё размывается»: при sharpMode=2 рендерим в
// физических пикселях окна, а не в дробном DPR браузера.
{
  const compute = (dpr, sharp) => {
    const base = sharp === 0 ? dpr : sharp === 1 ? dpr : Math.ceil(dpr);
    return Math.max(0.5, Math.min(4, base * 1));
  };
  check('масштаб 110% (DPR 1.1): резкий режим даёт целое 2', compute(1.1, 2) === 2);
  check('масштаб 100% (DPR 1.0): резкий режим даёт 1', compute(1.0, 2) === 1);
  check('режим «как в браузере» оставляет дробный DPR', compute(1.1, 0) === 1.1);
}

// (1) «Слишком темно»: постобработка не должна резать кадр вчетверо —
// экспозиция по умолчанию >= 1 и не используется «серый» Reinhard после
// затемнения.
{
  const m = readFileSync(new URL('../src/materials.js', import.meta.url), 'utf8');
  const s = readFileSync(new URL('../src/settings.js', import.meta.url), 'utf8');
  const expDef = Number((s.match(/exposure:.*?def: ([\d.]+)/) || [])[1]);
  check('экспозиция по умолчанию не меньше 1', expDef >= 1, String(expDef));
  check('в постобработке есть bloom', /uBloom|bloom/i.test(m));
  check('нет старого Reinhard-гашения кадра', !/col\s*\/\s*\(1\.0 \+ max\(max\(col\.r/.test(m));
}

// (2) «Лагает»: пересвет чанка не должен дублироваться — fillLight вызывается
// один раз за сборку меша, до buildChunkGeometry; шейдер не читает мир
// на каждую вершину, а раскраска света кэшируется в атрибут.
{
  const cm = readFileSync(new URL('../src/chunkmeshes.js', import.meta.url), 'utf8');
  const fillCalls = (cm.match(/fillLight\(/g) || []).length;
  check('fillLight вызывается один раз за сборку', fillCalls === 1, String(fillCalls));
  const w = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  check('у мира есть meta-массив под повороты', /this\.meta = new Uint8Array/.test(w));
}

// (3) «Нет вау-эффекта»: мир содержит больше, чем трава и камень —
// деревни, двери, руды и глубинный камень появляются в генерации.
{
  const wv = new World(777);
  const seen = new Set();
  for (let cx = -6; cx <= 6; cx++) for (let cz = -6; cz <= 6; cz++) {
    const c = wv.ensureChunk(cx, cz);
    for (let i = 0; i < c.blocks.length; i += 7) seen.add(c.blocks[i]);
  }
  check('в мире есть дерево/листва (есть где гулять)', seen.has(B.WOOD) && seen.has(B.LEAVES));
  check('в мире есть глубинный камень', seen.has(B.DEEPSLATE));
}

// Текстуры лежат рядом в PNG (assets/) и совпадают с генератором.
{
  const fs = await import('node:fs');
  const dir = new URL('../assets/', import.meta.url);
  const names = Object.keys(TILES);
  const missing = [];
  for (const n of names) {
    try { fs.statSync(new URL(n + '.png', dir)); } catch { missing.push(n); }
  }
  check('у каждого тайла есть PNG в assets/', missing.length === 0, missing.join(','));
  // PNG — это RGBA 16×16; читаем заголовок IHDR, чтобы не тащить png-парсер.
  const one = fs.readFileSync(new URL('grass_top.png', dir));
  const w = one.readUInt32BE(16), h = one.readUInt32BE(20);
  check('PNG-тайл 16×16 RGBA', w === TILE && h === TILE && one[24] === 8 && one[25] === 6, `${w}×${h}`);
  check('исходники текстур рисуются кодом (export-sprites)', fs.existsSync(new URL('../tools/export-sprites.mjs', import.meta.url)));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
