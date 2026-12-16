// Новые регрессионные проверки геометрии и соседних граней.
// Запуск: node --import ./tests/register.mjs tests/geometry-audit.mjs
import { World, CHUNK } from '../src/world.js';
import { B, BLOCKS, PLACEABLE, shapeBoxes, occludes, isThin, isDoor, isDoorTop, groupOf } from '../src/blocks.js';
import { buildChunkGeometry } from '../src/mesher.js';
import { buildAtlas, ATLAS_SIZE, CELL, PAD, TILE } from '../src/textures.js';
import { WaterSim } from '../src/water.js';

globalThis.ImageData = class ImageData {
  constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); }
};
globalThis.document = {
  createElement(tag) {
    if (tag !== 'canvas') return {};
    const c = {
      width: 0, height: 0, _ctx: null,
      getContext() {
        if (!this._ctx || this._ctx._w !== this.width || this._ctx._h !== this.height) {
          const self = this;
          this._ctx = {
            imageSmoothingEnabled: false, _w: this.width, _h: this.height,
            _pixels: new Uint8ClampedArray(this.width * this.height * 4),
            putImageData(img, x0, y0) {
              for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
                const si = (y * img.width + x) * 4;
                const di = ((y0 + y) * self.width + x0 + x) * 4;
                for (let k = 0; k < 4; k++) this._pixels[di + k] = img.data[si + k];
              }
            },
            drawImage() {},
          };
        }
        return this._ctx;
      },
    };
    return c;
  },
};

let pass = 0, fail = 0;
const results = [];
function check(name, cond, extra = '') {
  if (cond) { pass++; results.push(`ok   ${name}`); }
  else { fail++; results.push(`FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}
const atlas = buildAtlas();
const tints = {
  plains: { grass: 0x77b84a, leaves: 0x3f8b2f }, forest: { grass: 0x5f9e38, leaves: 0x2f7a26 },
  beach: { grass: 0x8fbf5a, leaves: 0x4e8f3a }, desert: { grass: 0xbba94f, leaves: 0x6e7f3a },
  snow: { grass: 0x9fc4b0, leaves: 0x5f8f7f }, mountains: { grass: 0x7c9f5e, leaves: 0x3e7a44 },
};

function freshWorld() {
  const w = new World(777);
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) w.ensureChunk(dx, dz);
  const c = w.getChunk(0, 0);
  c.blocks.fill(B.AIR); c.meta.fill(0); c.levels.fill(0); c.sources.fill(0);
  c.minY = 96; c.maxY = 0; c.light = null; c.dirty = false;
  return { w, c };
}

// Считает треугольники непрозрачного меша с наружной нормалью +X на плоскости x=9.
function eastFaceTriangles(geo) {
  const g = geo.opaque;
  if (!g) return 0;
  const p = g.attributes.position.array;
  const ix = g.index.array;
  let n = 0;
  for (let k = 0; k < ix.length; k += 3) {
    const a = ix[k] * 3, b = ix[k + 1] * 3, c = ix[k + 2] * 3;
    if (Math.abs(p[a] - 9) > 1e-4 || Math.abs(p[b] - 9) > 1e-4 || Math.abs(p[c] - 9) > 1e-4) continue;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy;
    if (nx > 0.01) n++;
  }
  return n;
}

function testEastNeighbor(label, id, meta = 0, expect = true) {
  const { w, c } = freshWorld();
  c.setLocal(8, 54, 8, B.STONE); c.minY = 54; c.maxY = 54;
  c.setLocal(9, 54, 8, id); c.meta[c.index(9, 54, 8)] = meta;
  const geo = buildChunkGeometry(w, c, atlas, tints);
  const n = eastFaceTriangles(geo);
  // У полного камня грань +X состоит из двух треугольников. У частичного соседа
  // она должна остаться, если сосед не закрывает её целиком.
  check(`${label}: грань камня у соседа ${expect ? 'видима' : 'законно скрыта полотном'}`, expect ? n >= 2 : n === 0, `треугольников=${n}`);
}

console.log('== Соседние грани: камень слева от неполного блока ==');
for (const id of [B.STAIRS_COBBLE, B.STAIRS_STONE_BRICK, B.STAIRS_PLANKS]) {
  for (let m = 0; m < 4; m++) testEastNeighbor(`ступени id=${id}, m=${m}`, id, m);
}
for (const id of [B.SLAB_STONE, B.SLAB_SANDSTONE]) for (const m of [0, 1]) testEastNeighbor(`плита id=${id}, m=${m}`, id, m);
for (const m of [0, 3]) testEastNeighbor(`дверь открыта/закрыта у z-края, m=${m}`, m === 0 ? B.DOOR_OAK : B.DOOR_DARK, m);
testEastNeighbor('дверь вплотную к камню боком, m=1', B.DOOR_OAK, 1, false);
testEastNeighbor('дверь открыта/закрыта у x-края, m=2', B.DOOR_OAK, 2);
testEastNeighbor('кровать (ноги)', B.BED, 0);
testEastNeighbor('светильник', B.LAMP, 0);
testEastNeighbor('стеклянная панель', B.PANE_GLASS, 0);
testEastNeighbor('забор', B.FENCE_OAK, 0);
testEastNeighbor('факел', B.TORCH, 0);
testEastNeighbor('лестница', B.LADDER, 0);
testEastNeighbor('решётка', B.GRATE, 0);
testEastNeighbor('стекло', B.GLASS, 0);
testEastNeighbor('лёд', B.ICE, 0);
testEastNeighbor('листва', B.LEAVES, 0);
testEastNeighbor('вода', B.WATER, 0);

console.log('== Кровать: половины должны сходиться без щели ==');
const bedBoxes = shapeBoxes(B.BED, 0);
const bedTopBoxes = shapeBoxes(B.BED_TOP, 0);
check('кровать занимает всю ширину/глубину клетки по X', bedBoxes.some(b => b[0] <= 1e-4 && b[3] >= 1 - 1e-4));
check('изголовье занимает всю ширину клетки по X', bedTopBoxes.some(b => b[0] <= 1e-4 && b[3] >= 1 - 1e-4));
for (let m = 0; m < 4; m++) {
  const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const d = dirs[m];
  const foot = shapeBoxes(B.BED, m);
  const head = shapeBoxes(B.BED_TOP, m).filter((_, i) => i === 0);
  // Расстояние вдоль направления m от центра клетки ног. Клетка изголовья
  // сдвинута на +1 по этой оси; зазор — между max ног и min изголовья.
  const axis = d[0] ? 0 : 2, sign = d[0] || d[1];
  const along = (b) => sign > 0 ? [b[axis], b[axis + 3]] : [-b[axis + 3], -b[axis]];
  const footMax = Math.max(...foot.map(b => along(b)[1]));
  const headMin = Math.min(...head.map(b => along(b)[0])) + 1;
  const gap = headMin - footMax;
  check(`кровать m=${m}: нет зазора между половинами`, gap >= -1e-4 && gap < 1e-4, `зазор=${gap.toFixed(4)}`);
}

console.log('== Панель и стены: окно должно быть в плоскости стены ==');
const paneLone = shapeBoxes(B.PANE_GLASS, 0, { neighbor: () => 0 });
check('одиночная панель — полотно, а не столбик', paneLone.length >= 2 && paneLone.some(b => b[0] <= 1e-4) && paneLone.some(b => b[3] >= 1 - 1e-4));
const paneWallZ = shapeBoxes(B.PANE_GLASS, 0, { neighbor: (dx, dz) => dz !== 0 ? B.PLANKS : 0 });
const paneWallX = shapeBoxes(B.PANE_GLASS, 0, { neighbor: (dx, dz) => dx !== 0 ? B.PLANKS : 0 });
check('панель в стене вдоль Z соединяется с досками по Z', paneWallZ.some(b => b[2] <= 1e-4) || paneWallZ.some(b => b[5] >= 1 - 1e-4));
check('панель в стене вдоль X соединяется с досками по X', paneWallX.some(b => b[0] <= 1e-4) || paneWallX.some(b => b[3] >= 1 - 1e-4));
const paneGlass = shapeBoxes(B.PANE_GLASS, 0, { neighbor: (dx, dz) => dx === 1 ? B.GLASS : 0 });
check('панель по-прежнему соединяется со стеклянным кубом', paneGlass.length >= 3);

console.log('== Вода и решётка ==');
check('вода не считается перекрывающей грань соседа', !occludes(B.WATER));
const gp = atlas.canvas.getContext('2d')._pixels;
const gc = atlas.coords.grate;
const alphaAt = (x, y) => gp[((gc.gy * CELL + PAD + y) * ATLAS_SIZE + gc.gx * CELL + PAD + x) * 4 + 3];
check('решётка: горизонтальный пруток непрерывен', alphaAt(0, 0) > 200 && alphaAt(2, 0) > 200 && alphaAt(3, 0) > 200);
check('решётка: между прутками есть прозрачная ячейка', alphaAt(2, 2) < 50 && alphaAt(3, 3) < 50);

console.log('== Инвентарь: брёвна не должны попадать в «Камень» ==');
check('бревно id=8 (B.WOOD_TOP) лежит в группе «Дерево»', groupOf(B.WOOD_TOP) === 'wood');
check('в группе «Камень» нет блоков с именем «бревно»', PLACEABLE.filter(id => groupOf(id) === 'stone').every(id => !/бревн/i.test(BLOCKS[id].name)));

console.log('== Вода вниз: падающий поток не становится источником ==');
{
  const ww = new World(919); ww.ensureChunk(0, 0);
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
    for (let y = 31; y < 60; y++) ww.setBlock(x, y, z, B.AIR);
    ww.setBlock(x, 30, z, B.STONE);
  }
  const sim = new WaterSim(ww);
  const wlv = (x, y, z) => ww.blockAt(x, y, z) === B.WATER ? ww.waterLevelAt(x, y, z) : 0;
  sim.placeSource(8, 35, 8);
  for (let i = 0; i < 200; i++) { sim.tick(null); if (!sim.pending.size && !sim.active.size) break; }
  check('источник остаётся источником', ww.isWaterSource(8, 35, 8));
  check('падающая вода под источником — не источник', ww.blockAt(8, 34, 8) === B.WATER && !ww.isWaterSource(8, 34, 8));
  check('столб воды вниз заполнен до пола', [34, 33, 32, 31].every(y => wlv(8, y, 8) > 0), [34, 33, 32, 31].map(y => wlv(8, y, 8)).join(','));
  check('боковой сосед источника получает уровень 7, а не 8', wlv(7, 35, 8) === 7 && wlv(9, 35, 8) === 7, `${wlv(7, 35, 8)}, ${wlv(9, 35, 8)}`);
  check('вода на полу распространяется вбок слабее источника', wlv(9, 31, 8) > 0 && wlv(9, 31, 8) < wlv(8, 31, 8), `${wlv(8, 31, 8)} → ${wlv(9, 31, 8)}`);
  ww.setBlock(8, 35, 8, B.AIR); sim.wake(8, 35, 8);
  let dryTicks = 0;
  for (let i = 0; i < 120; i++) {
    dryTicks = i + 1;
    const changed = sim.tick(null);
    if (!sim.pending.size && !sim.active.size && changed === 0) break;
  }
  let left = 0;
  for (let x = 0; x < 16; x++) for (let y = 30; y < 60; y++) for (let z = 0; z < 16; z++) if (ww.blockAt(x, y, z) === B.WATER) left++;
  check('после сноса источника вся вода, включая падающий столб, высыхает', left === 0, `осталось клеток=${left}, тиков=${dryTicks}`);
}

console.log('== Сгенерированный дом: окна и светильники имеют опору ==');
{
  const { w, c } = freshWorld();
  const cx = 8, cz = 8, h0 = 40;
  w.buildHouse(c, 0, 0, cx, cz, h0);
  const wallDirs = [[-1, 0], [0, -1], [1, 0], [0, 1]];
  let lamps = 0, badLamps = [];
  for (let y = 0; y < 96; y++) for (let z = 0; z < CHUNK; z++) for (let x = 0; x < CHUNK; x++) {
    if (c.getLocal(x, y, z) !== B.LAMP) continue;
    lamps++;
    const mv = c.meta[c.index(x, y, z)];
    if (mv === 0) {
      const below = c.getLocal(x, y - 1, z);
      if (!occludes(below)) badLamps.push(`floor@${x},${y},${z}: под ним ${below}`);
    } else {
      const d = wallDirs[mv & 3];
      const wall = c.getLocal(x + d[0], y, z + d[1]);
      if (!occludes(wall)) badLamps.push(`wall m=${mv}@${x},${y},${z}: сосед ${wall}`);
    }
  }
  check('в доме есть светильники', lamps >= 4, `ламп=${lamps}`);
  check('каждый светильник имеет твёрдую опору', lamps > 0 && badLamps.length === 0, badLamps.join('; '));
  const win = c.getLocal(cx - 3, h0 + 2, cz);
  check('окно западной стены на месте', win === B.PANE_GLASS);
  const wb = shapeBoxes(B.PANE_GLASS, 0, { neighbor: (dx, dz) => c.getLocal(cx - 3 + dx, h0 + 2, cz + dz) });
  const zmin = Math.min(...wb.map(b => b[2])), zmax = Math.max(...wb.map(b => b[5]));
  check('окно западной стены вытянуто вдоль Z (в плоскости стены)', zmin <= 1e-4 && zmax >= 1 - 1e-4, `z=${zmin}..${zmax}`);
}

console.log(results.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
