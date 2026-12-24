// Целевые тесты Carbocraft v1.3.1 «Hot World».
// Запуск: node --import ./tests/register.mjs tests/hot-world.mjs
import { World, CHUNK, WATER_LEVEL, LAVA_LEVEL } from '../src/world.js';
import { B, BLOCKS, groupOf } from '../src/blocks.js';
import { LAND_BIOMES, landBiomeAt, biomeAt } from '../src/noise.js';
import { TILES, TILE_DEFS, buildAtlas } from '../src/textures.js';
import { LavaSim, LAVA_FLOW_RADIUS, LAVA_MIN_SPREAD_LEVEL } from '../src/lava.js';
import { lavaRiverCellsForChunk, RIVER_REGION } from '../src/lavarivers.js';
import {
  ProgramRunner, normalizeProgram, normalizeLifeArg, parseSetBlock, parseFill,
  parseResetArgs, parseCoordinate, resolveBlockId, substituteVars,
  MAX_PROGRAM_LINES, MAX_FILL_CELLS,
} from '../src/computer.js';
import { EditHistory } from '../src/history.js';
import { getDictionary, getLanguage, setLanguage, tr, tf, LANGUAGES } from '../src/i18n.js';
import { SETTINGS } from '../src/settings.js';
import {
  createWorldRecord, touchWorldRecord, getWorldRecord, resetAllProgressData,
} from '../src/worlds.js';
import { PROGRAMS_PREFIX, EDITS_PREFIX, META_PREFIX } from '../src/versions.js';

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}
function section(title) { console.log(`\n== ${title} ==`); }

class MemoryStorage {
  constructor() { this._d = new Map(); }
  get length() { return this._d.size; }
  key(i) { return [...this._d.keys()][i] ?? null; }
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; }
  setItem(k, v) { this._d.set(k, String(v)); }
  removeItem(k) { this._d.delete(k); }
}
// Атлас в Node требует минимальной заглушки canvas (как в geometry-audit.mjs).
globalThis.ImageData = class ImageData {
  constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); }
};
globalThis.document = {
  createElement(tag) {
    if (tag !== 'canvas') return {};
    return {
      width: 0, height: 0,
      getContext() {
        const self = this;
        return {
          imageSmoothingEnabled: false,
          putImageData() {}, drawImage() {},
          getImageData() { return { data: new Uint8ClampedArray(4) }; },
        };
      },
    };
  },
};

section('Новые блоки, текстуры и группы');
check('LAVA и COMPUTER зарегистрированы с ожидаемыми id',
  B.LAVA === 74 && B.COMPUTER === 75 && !!BLOCKS[B.LAVA] && !!BLOCKS[B.COMPUTER]);
check('лава — жидкий, прозрачный, светящийся блок; компьютер — твёрдый светящийся куб',
  BLOCKS[B.LAVA].liquid === true && BLOCKS[B.LAVA].light >= 10 && BLOCKS[B.LAVA].transparent === true
  && BLOCKS[B.COMPUTER].solid === true && BLOCKS[B.COMPUTER].liquid !== true && BLOCKS[B.COMPUTER].light > 0);
check('оба блока лежат во вкладке «Свет и утилиты»', groupOf(B.LAVA) === 'light' && groupOf(B.COMPUTER) === 'light');
check('новые тайлы есть в реестре и в TILE_DEFS', !!TILES.lava && !!TILES.computer
  && TILE_DEFS.some(([n]) => n === 'lava') && TILE_DEFS.some(([n]) => n === 'computer'));
const atlas = buildAtlas();
check('атлас строится и содержит lava/computer', !!atlas.coords.lava && !!atlas.coords.computer
  && atlas.uvOf('lava')[2] > atlas.uvOf('lava')[0]);

section('Баланс наземных биомов');
function measureBiomes(seed) {
  const w = new World(seed, 'probe-' + seed);
  const counts = Object.fromEntries(LAND_BIOMES.map((b) => [b, 0]));
  let land = 0;
  for (let z = -12000; z <= 12000; z += 61) {
    for (let x = -12000; x <= 12000; x += 61) {
      const h = w.continentAt(x, z);
      if (h <= WATER_LEVEL + 1) continue;
      const b = biomeAt(x, z, w.noise, h, WATER_LEVEL);
      if (b in counts) { counts[b]++; land++; }
    }
  }
  return { counts, land };
}
const samples = [20260101, 777, 123456].map(measureBiomes);
for (let i = 0; i < samples.length; i++) {
  const { counts, land } = samples[i];
  const shares = Object.fromEntries(LAND_BIOMES.map((b) => [b, counts[b] / land]));
  const vals = Object.values(shares);
  check(`сид ${samples[i] && [20260101, 777, 123456][i]}: все 8 биомов есть, доля каждого ~12.5%`,
    LAND_BIOMES.every((b) => shares[b] >= 0.075 && shares[b] <= 0.175),
    JSON.stringify(Object.fromEntries(Object.entries(shares).map(([k, v]) => [k, (v * 100).toFixed(1)]))));
  check(`сид ${[20260101, 777, 123456][i]}: лес и равнины ≤16%, разница долей ≤2×`,
    shares.forest <= 0.16 && shares.plains <= 0.16 && Math.max(...vals) / Math.min(...vals) <= 2,
    JSON.stringify({ forest: shares.forest, plains: shares.plains }));
}
check('жаркая тройка действительно соседствует: пустыня, вулкан и лавовое море входят в одну группу',
  ['desert', 'volcanic', 'lava_sea'].every((b) => LAND_BIOMES.includes(b)));

section('Лавовое море и лавовые реки в генерации');
function findSpot(predicate) {
  const w = new World(20260101, 'gen-probe');
  for (let z = -9000; z <= 9000; z += 73) {
    for (let x = -9000; x <= 9000; x += 73) {
      const h = w.continentAt(x, z);
      if (predicate(w, x, z, h)) return { w, x, z, h };
    }
  }
  return null;
}
const seaSpot = findSpot((w, x, z, h) => h > WATER_LEVEL + 1
  && biomeAt(x, z, w.noise, h, WATER_LEVEL) === 'lava_sea' && h <= LAVA_LEVEL);
let seaLava = false, seaIsland = false, seaBasalt = false, seaObsidian = false;
if (seaSpot) {
  const cx = Math.floor(seaSpot.x / CHUNK), cz = Math.floor(seaSpot.z / CHUNK);
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) seaSpot.w.ensureChunk(cx + dx, cz + dz);
  for (const c of seaSpot.w.chunks.values()) {
    for (let lz = 0; lz < CHUNK; lz++) for (let lx = 0; lx < CHUNK; lx++) {
      const bi = lz * CHUNK + lx;
      if (c.biome[bi] !== 9) continue;
      const h = c.heights[bi];
      const wx = c.cx * CHUNK + lx, wz = c.cz * CHUNK + lz;
      if (h <= LAVA_LEVEL) {
        if (c.getLocal(lx, LAVA_LEVEL, lz) === B.LAVA && c.sources[c.index(lx, LAVA_LEVEL, lz)] === 1) seaLava = true;
      } else {
        seaIsland = true;
      }
      const top = c.getLocal(lx, h, lz);
      if (top === B.BASALT || top === B.ASH) seaBasalt = true;
      if (top === B.OBSIDIAN) seaObsidian = true;
    }
  }
}
check('найдена точка Лавового моря на суше', !!seaSpot, JSON.stringify(seaSpot && { x: seaSpot.x, z: seaSpot.z, h: seaSpot.h }));
check('в море есть лава-источник на LAVA_LEVEL и базальтово-пепельные острова',
  seaLava && seaIsland && seaBasalt, JSON.stringify({ seaLava, seaIsland, seaBasalt }));
check('у берега встречается обсидиановая отмель или берег из базальта', seaObsidian || seaBasalt);

let riverCandidate = null;
{
  const w = new World(20260101, 'river-probe');
  outer:
  for (let cz = -18; cz <= 18; cz++) {
    for (let cx = -18; cx <= 18; cx++) {
      const ox = cx * CHUNK, oz = cz * CHUNK;
      const map = lavaRiverCellsForChunk(w.noise, ox, oz, w._riverCache);
      if (!map.size) continue;
      for (const [key, kind] of map) {
        if (kind !== 'lava') continue;
        const [lx, lz] = key.split(',').map(Number);
        const wx = ox + lx, wz = oz + lz;
        const h = w.continentAt(wx, wz);
        if (h > WATER_LEVEL + 1 && biomeAt(wx, wz, w.noise, h, WATER_LEVEL) === 'volcanic') {
          riverCandidate = { w, cx, cz, lx, lz, wx, wz, h };
          break outer;
        }
      }
    }
  }
}
let riverOk = false, riverBankOk = false;
if (riverCandidate) {
  const { w, cx, cz, lx, lz, wx, wz, h } = riverCandidate;
  w.ensureChunk(cx, cz);
  const c = w.getChunk(cx, cz);
  riverOk = c.biome[lz * CHUNK + lx] === 8 && c.getLocal(lx, h, lz) === B.AIR
    && c.getLocal(lx, h - 1, lz) === B.LAVA;
  const map = lavaRiverCellsForChunk(w.noise, wx - lx, wz - lz, w._riverCache);
  riverBankOk = [...map.values()].includes('bank');
}
check('в Вулканических равнинах найдена лавовая река с вырезанным руслом', !!riverCandidate && riverOk, JSON.stringify(riverCandidate && { wx: riverCandidate.wx, wz: riverCandidate.wz }));
check('у реки есть базальтово-пепельные берега (bank-клетки)', riverBankOk);
check('константы реки: область 96 блоков', RIVER_REGION === 96);

section('Симуляция лавы');
{
  const w = new World(4242, 'lava-probe');
  for (let cz = -1; cz <= 1; cz++) for (let cx = -1; cx <= 1; cx++) w.ensureChunk(cx, cz);
  for (let z = -9; z <= 9; z++) for (let x = -9; x <= 9; x++) {
    for (let y = 80; y <= 86; y++) w.setBlock(x, y, z, B.AIR);
    w.setBlock(x, 79, z, B.STONE);
    w.setBlock(x, 78, z, B.STONE);
  }
  const sim = new LavaSim(w);
  sim.placeSource(0, 80, 0);
  for (let i = 0; i < 14; i++) sim.tick({ x: 0, y: 82, z: 0 });
  check('лава растекается на 4 блока: уровни 8→7→6→5→4',
    [0, 1, 2, 3, 4].every((d) => w.blockAt(d, 80, 0) === B.LAVA)
    && w.lavaLevelAt(0, 80, 0) === 8 && w.lavaLevelAt(4, 80, 0) === 4);
  check('пятый блок остаётся пустым — радиус 4 соблюдён', w.blockAt(LAVA_FLOW_RADIUS + 1, 80, 0) === B.AIR);
  check('порог растекания — уровень 4', LAVA_MIN_SPREAD_LEVEL === 4);
  w.setBlock(-4, 82, 0, B.LAVA); w.setLava(-4, 82, 0, 8, true);
  w.setBlock(-5, 82, 0, B.WATER); w.setWater(-5, 82, 0, 8, true);
  sim.wake(-4, 82, 0); sim.tick({ x: 0, y: 82, z: 0 });
  check('источник лавы у воды становится обсидианом, вода остаётся',
    w.blockAt(-4, 82, 0) === B.OBSIDIAN && w.blockAt(-5, 82, 0) === B.WATER);
  w.setBlock(4, 82, 0, B.LAVA); w.setLava(4, 82, 0, 7, false);
  w.setBlock(5, 82, 0, B.WATER); w.setWater(5, 82, 0, 8, true);
  sim.wake(4, 82, 0); sim.tick({ x: 0, y: 82, z: 0 });
  check('текущая лава у воды становится булыжником', w.blockAt(4, 82, 0) === B.COBBLE);
}

section('Компьютер: парсеры, программа и раннер');
check('normalizeProgram убирает пустые строки и ведущий слэш',
  JSON.stringify(normalizeProgram(['/tp ~ ~ ~', '', '   ', '  /setblock ~ ~-1 ~ stone  ']))
  === JSON.stringify(['tp ~ ~ ~', 'setblock ~ ~-1 ~ stone']));
check('normalizeProgram ограничивает программу 64 строками',
  normalizeProgram(Array.from({ length: 80 }, (_, i) => `tp ${i} 80 0`)).length === MAX_PROGRAM_LINES && MAX_PROGRAM_LINES === 64);
check('подстановка {x}/{y}/{z} работает', substituteVars('/setblock {x} {y} {z} stone', { x: 5, y: 10, z: -2 })
  === '/setblock 5 10 -2 stone');
check('относительные координаты ~, ~-2, ~3.5 считаются от origin',
  parseCoordinate('~', { x: 10, y: 20, z: 30 }, 'x') === 10
  && parseCoordinate('~-2', { x: 10, y: 20, z: 30 }, 'y') === 18
  && parseCoordinate('~3.5', { y: 20 }, 'y') === 23.5
  && parseCoordinate('abc', { y: 20 }, 'y') === null);
check('resolveBlockId понимает id, русские и английские имена',
  resolveBlockId('74') === B.LAVA && resolveBlockId('computer') === B.COMPUTER
  && resolveBlockId('камень') === B.STONE && resolveBlockId('stone') === B.STONE
  && resolveBlockId('вода') === B.WATER && resolveBlockId('нет-такого') === null);
const sb = parseSetBlock(['~', '~-1', '~', 'stone'], { x: 10, y: 12, z: 14 });
check('/setblock разбирает относительные координаты и блок',
  !sb.error && sb.x === 10 && sb.y === 11 && sb.z === 14 && sb.id === B.STONE);
const fill = parseFill(['1', '2', '3', '3', '4', '5', 'lava'], { x: 0, y: 0, z: 0 });
check('/fill нормализует границы и считает объём', !fill.error && fill.minX === 1 && fill.maxX === 3
  && fill.minY === 2 && fill.maxY === 4 && fill.minZ === 3 && fill.maxZ === 5 && fill.volume === 27 && fill.id === B.LAVA);
const tooBig = parseFill(['0', '10', '0', '100', '10', '100', 'stone'], { x: 0, y: 0, z: 0 });
check('/fill больше 4096 блоков отклоняется', tooBig.error === 'volume' && tooBig.max === MAX_FILL_CELLS && MAX_FILL_CELLS === 4096);
check('/fill с неизвестным блоком отклоняется', parseFill(['0', '0', '0', '0', '0', '0', 'нет'], { x: 0, y: 0, z: 0 }).error === 'block');
check('/life: stop, stop_all, play и русские алиасы',
  normalizeLifeArg('stop') === 'stop' && normalizeLifeArg('stop_all') === 'stop_all'
  && normalizeLifeArg('play') === 'play' && normalizeLifeArg('стоп') === 'stop'
  && normalizeLifeArg('плей') === 'play' && normalizeLifeArg('нечто') === undefined && normalizeLifeArg('') === null);
check('/reset: тот же сид, новый случайный, заданный, ошибки',
  parseResetArgs([], 123).seed === 123 && parseResetArgs(['new'], 123, () => 555).seed === 555
  && parseResetArgs(['new', '42'], 123).seed === 42 && parseResetArgs(['new', 'abc'], 123).error === 'usage'
  && parseResetArgs(['что-то'], 123).error === 'usage');

await (async () => {
  const calls = [];
  let resolveDone;
  const done = new Promise((res) => { resolveDone = res; });
  const events = [];
  const runner = new ProgramRunner({
    delayMs: 2,
    execute: async (line, meta) => {
      calls.push({ line, x: meta.origin.x });
      if (line.includes('bad')) return { ok: false, error: 'bad block' };
      return { ok: true, lines: [{ text: 'ok ' + line, type: 'ok' }] };
    },
  });
  const start = runner.start(['/tp ~ ~ ~', '/setblock {x} 70 {z} stone', 'bad line'], { x: 7, y: 80, z: 9 }, {
    onEvent: (ev) => { events.push(ev); if (ev.type === 'end') resolveDone(ev); },
  });
  const end = await done;
  check('ProgramRunner запускается, подставляет координаты и идёт по порядку',
    start.ok && start.count === 3 && calls.length === 3 && calls[0].line === 'tp ~ ~ ~'
    && calls[1].line === 'setblock 7 70 9 stone' && calls[2].line === 'bad line');
  check('ProgramRunner останавливается на первой ошибке и сообщает end/error',
    end.reason === 'error' && end.error === 'bad block'
    && events.filter((e) => e.type === 'result').map((e) => e.ok).join(',') === 'true,true,false');
  check('ProgramRunner отклоняет пустую программу',
    runner.start(['', '   '], { x: 0, y: 0, z: 0 }).error === 'empty');
  // Запускаем медленную программу, чтобы проверить занятость и отмену.
  const busyRunner = new ProgramRunner({ delayMs: 30, execute: async () => ({ ok: true }) });
  busyRunner.start(['tp 0 80 0', 'tp 1 80 0'], { x: 0, y: 0, z: 0 });
  const busy = busyRunner.running && busyRunner.start(['tp 2 80 0'], { x: 0, y: 0, z: 0 }).error === 'busy';
  busyRunner.cancel();
  const tooLong = busyRunner.start(Array.from({ length: 65 }, () => 'tp 0 80 0'), { x: 0, y: 0, z: 0 });
  check('ProgramRunner не запускает вторую программу во время работы, отклоняет >64 и умеет отменяться',
    busy && tooLong.error === 'too_many' && !busyRunner.running);
})();

section('Хранение программ, снимки и World');
globalThis.localStorage = new MemoryStorage();
const ws = globalThis.localStorage;
const progWorld = new World(555, 'computer-world');
progWorld.ensureChunk(2, 2);
const px = 35, py = 80, pz = 35;
progWorld.setBlock(px, py, pz, B.COMPUTER);
progWorld.setProgram(px, py, pz, ['/setblock ~ ~-1 ~ stone', '/fill ~ ~ ~ ~2 ~ ~ lava']);
check('setProgram/getProgram хранят программу у координат блока',
  progWorld.getProgram(px, py, pz).length === 2 && progWorld.getProgram(px + 1, py, pz) === null);
progWorld.saveEdits();
check('saveEdits пишет программы в отдельный ключ PROGRAMS_PREFIX',
  !!ws.getItem(PROGRAMS_PREFIX + 'computer-world') && ws.getItem(PROGRAMS_PREFIX + 'computer-world').includes('setblock'));
const progWorld2 = new World(555, 'computer-world');
const loaded = progWorld2.loadEdits();
progWorld2.ensureChunk(2, 2);
check('loadEdits возвращает блок и программу после перезагрузки',
  loaded >= 1 && progWorld2.blockAt(px, py, pz) === B.COMPUTER
  && JSON.stringify(progWorld2.getProgram(px, py, pz)) === JSON.stringify(progWorld.getProgram(px, py, pz)));
// Undo/Redo: снос Компьютера удаляет программу, но oldProgram попадает в историю.
const hist = new EditHistory({ limit: 10 });
let removedProgram = null;
progWorld2.onEdit = (change) => { if (change.oldProgram) removedProgram = change.oldProgram; hist.record(change); };
hist.run('build', () => {
  progWorld2.setBlock(px, py, pz, B.AIR);
  progWorld2.setBlock(px, py + 1, pz, B.PLASTER);
});
check('при сносе Компьютера программа удалена, а её копия записана в историю',
  progWorld2.getProgram(px, py, pz) === null && Array.isArray(removedProgram) && removedProgram.length === 2);
hist.undo((cell, state) => {
  progWorld2.setBlock(cell.x, cell.y, cell.z, state.id);
  progWorld2.setMeta(cell.x, cell.y, cell.z, state.meta & 7);
  if (state.id === B.COMPUTER && state.program) progWorld2.setProgram(cell.x, cell.y, cell.z, state.program);
});
check('Undo возвращает и блок Компьютера, и его программу',
  progWorld2.blockAt(px, py, pz) === B.COMPUTER && progWorld2.getProgram(px, py, pz)?.length === 2);
hist.redo((cell, state) => {
  progWorld2.setBlock(cell.x, cell.y, cell.z, state.id);
  progWorld2.setMeta(cell.x, cell.y, cell.z, state.meta & 7);
});
check('Redo снова сносит Компьютер и программу', progWorld2.blockAt(px, py, pz) === B.AIR
  && progWorld2.getProgram(px, py, pz) === null);
// /reset стирает edits/meta, но не PROGRAMS_PREFIX. После перезагрузки блок
// исчезает, а программа ждёт, пока Компьютер поставят на те же координаты.
ws.removeItem(EDITS_PREFIX + 'computer-world');
ws.removeItem(META_PREFIX + 'computer-world');
const afterReset = new World(555, 'computer-world');
afterReset.loadEdits();
afterReset.ensureChunk(2, 2);
const orphanProgram = afterReset.getProgram(px, py, pz);
afterReset.setBlock(px, py, pz, B.COMPUTER);
check('после удаления правок программа переживает /reset и возвращается на том же месте',
  Array.isArray(orphanProgram) && orphanProgram.length === 2 && afterReset.blockAt(px, py, pz) === B.COMPUTER
  && JSON.stringify(afterReset.getProgram(px, py, pz)) === JSON.stringify(orphanProgram));
// Полное удаление прогресса чистит и программы.
const cleanStorage = new MemoryStorage();
const rec = createWorldRecord(321, { storage: cleanStorage, now: 1000, random: () => 0.1 });
cleanStorage.setItem(EDITS_PREFIX + rec.storageId, '{}');
cleanStorage.setItem(META_PREFIX + rec.storageId, '{}');
cleanStorage.setItem(PROGRAMS_PREFIX + rec.storageId, '{}');
resetAllProgressData(cleanStorage);
check('сброс прогресса удаляет и программы Компьютеров',
  cleanStorage.getItem(PROGRAMS_PREFIX + rec.storageId) === null && cleanStorage.getItem(EDITS_PREFIX + rec.storageId) === null);

section('Режим жизни в реестре миров');
const lifeStore = new MemoryStorage();
const wrec = createWorldRecord(900, { storage: lifeStore, now: 10, random: () => 0.2 });
check('новый мир по умолчанию живёт в режиме play', getWorldRecord(wrec.id, lifeStore).life === 'play');
touchWorldRecord(wrec.id, { storage: lifeStore, life: 'stop_all', player: null, seed: 4242 });
const updated = getWorldRecord(wrec.id, lifeStore);
check('life, seed и player сохраняются в записи мира',
  updated.life === 'stop_all' && updated.seed === 4242 && updated.player === null);
touchWorldRecord(wrec.id, { storage: lifeStore, played: true });
check('обычное сохранение не сбрасывает life', getWorldRecord(wrec.id, lifeStore).life === 'stop_all');
touchWorldRecord(wrec.id, { storage: lifeStore, life: 'play' });
check('life возвращается в play', getWorldRecord(wrec.id, lifeStore).life === 'play');

section('Хинди (HI)');
check('LANGUAGES содержит हिन्दी (hi), настройки предлагают hi',
  LANGUAGES.some((l) => l.value === 'hi' && l.label === 'हिन्दी')
  && SETTINGS.language.options.some((o) => o.value === 'hi'));
setLanguage('hi');
check('getLanguage() === hi и язык документа переключается', getLanguage() === 'hi');
const hiDict = getDictionary('hi'), enDict = getDictionary('en');
check('хинди-словарь покрывает все английские ключи и непуст',
  Object.keys(enDict).every((k) => k in hiDict && String(hiDict[k]).trim().length > 0)
  && Object.keys(hiDict).length >= Object.keys(enDict).length);
check('хинди переводит меню, блоки, настройки, команды и модалки',
  tr('Играть') === 'खेलें' && tr('камень') === 'पत्थर' && tr('лава') === 'लावा'
  && tr('компьютер') === 'कंप्यूटर' && tr('Язык') === 'भाषा'
  && tr('ВЫ УВЕРЕНЫ?') === 'क्या आप निश्चित हैं?' && tr('ДА, ДА! Я УВЕРЕН В ЭТОМ!!!') === 'हाँ, हाँ! मैं इसके बारे में निश्चित हूँ!!!');
check('хинди подставляет параметры', tf('Кисть: {n}', { n: 3 }) === 'ब्रश: 3'
  && tf('Сид: {seed}', { seed: 77 }) === 'सीड: 77');
check('основные хинди-строки записаны деванагари',
  ['Играть', 'камень', 'лава', 'Язык', 'ВЫ УВЕРЕНЫ?', 'Журнал'].every((k) => /[\u0900-\u097F]/.test(hiDict[k])));
setLanguage('en');
check('EN получил новые строки v1.3.1', tr('Компьютер') === 'Computer' && tr('лава') === 'lava'
  && tr('Жизнь мира: play — время, погода и жидкости идут').includes('World life: play'));
setLanguage('ru');
check('RU возвращает исходные строки', tr('Играть') === 'Играть' && tr('Компьютер') === 'Компьютер');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
