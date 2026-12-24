// Тесты новых возможностей V1.3: состояние игрока, погода, история правок,
// инструменты строителя, версии/корзина, локализация и настройки доступности.
// Запуск: node --import ./tests/register.mjs tests/features.mjs
import { World, CHUNK } from '../src/world.js';
import { B } from '../src/blocks.js';
import {
  capturePlayerState, normalizePlayerState, applyPlayerState, isSafePlayerPosition,
} from '../src/playerstate.js';
import { morningFogAt, resolveWeatherKind, WeatherSystem, hourAt } from '../src/weather.js';
import { EditHistory } from '../src/history.js';
import {
  brushPlan, floodFillPlan, copyRegion, pastePlan, applyPlan, expandSymmetry, regionBounds,
} from '../src/buildtools.js';
import {
  loadVersions, captureVersionBeforeSave, restoreVersion, deleteVersion,
  createManualVersion, VERSIONS_PREFIX, EDITS_PREFIX, META_PREFIX,
} from '../src/versions.js';
import {
  createWorldRecord, loadWorlds, loadTrash, trashWorldRecord, restoreWorldRecord,
  purgeWorldRecord, touchWorldRecord, getWorldRecord, clearTrash, resetAllProgressData,
} from '../src/worlds.js';
import {
  addGalleryPhoto, loadGallery, deleteGalleryPhoto, clearGallery, GALLERY_KEY,
} from '../src/gallery.js';
import { tr, tf, setLanguage, getLanguage, getDictionary } from '../src/i18n.js';
import { SETTINGS, GROUPS, defaults, SETTINGS_KEY } from '../src/settings.js';
import { storage } from '../src/storage.js';

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
}
function section(t) { console.log(`\n== ${t} ==`); }

class MemoryStorage {
  constructor() { this._d = new Map(); }
  get length() { return this._d.size; }
  key(i) { return [...this._d.keys()][i] ?? null; }
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; }
  setItem(k, v) { this._d.set(k, String(v)); }
  removeItem(k) { this._d.delete(k); }
}

section('Состояние игрока');
const fakePlayer = {
  pos: { x: 10.5, y: 44.25, z: -3.5 }, yaw: 1.2, pitch: -0.3, flying: true,
  setPosition(x, y, z) { this.pos.x = x; this.pos.y = y; this.pos.z = z; },
  vel: { set() {} },
};
const captured = capturePlayerState({
  player: fakePlayer, activeSlot: 4, hotbarSlots: [1, 2, 3, 4, 5, 6, 7, 8, 9], timeOfDay: 0.4,
});
check('снимок хранит позицию, поворот и полёт', captured.x === 10.5 && captured.z === -3.5
  && captured.yaw === 1.2 && captured.pitch === -0.3 && captured.flying === true);
check('снимок хранит слот, хотбар и время', captured.selectedSlot === 4 && captured.hotbar.length === 9
  && captured.hotbar[4] === 5 && captured.timeOfDay === 0.4);
const normalized = normalizePlayerState({ x: 1, y: 9999, z: 2, pitch: 99, timeOfDay: 2.25, selectedSlot: 99, hotbar: [] });
check('нормализация ограничивает высоту, наклон, слот и время', normalized.y === 512
  && normalized.pitch <= 1.55 && normalized.selectedSlot === 8 && normalized.timeOfDay === 0.25);
check('битые координаты не восстанавливаются', normalizePlayerState({ x: 'плохо', y: 1, z: 2 }) === null);
let slotSet = -1, timeSet = -1, hotbarSet = null;
const applied = applyPlayerState(captured, {
  player: fakePlayer, fallback: captured,
  timeOfDaySetter: (t) => { timeSet = t; },
  hotbarSetter: (h) => { hotbarSet = h; },
  activeSlotSetter: (i) => { slotSet = i; },
});
check('применение возвращает позицию, камеру, слот, время и полёт',
  applied && fakePlayer.pos.x === 10.5 && fakePlayer.flying === true
  && slotSet === 4 && timeSet === 0.4 && hotbarSet.length === 9);

section('Погода');
check('время суток: t=0 — 6 утра', Math.abs(hourAt(0) - 6) < 1e-9);
check('утренний туман есть в 6–7 утра и отсутствует в полдень', morningFogAt(0) > 0.5 && morningFogAt(0.25) === 0);
check('в зимнем биоме дождь и гроза превращаются в снег',
  resolveWeatherKind('rain', 'snow') === 'snow' && resolveWeatherKind('thunder', 'snow') === 'snow'
  && resolveWeatherKind('rain', 'plains') === 'rain');
const weather = new WeatherSystem(42, { firstDelay: 10 });
weather.setOverride('rain');
for (let i = 0; i < 15; i++) weather.update(0.1, { timeOfDay: 0.25, biome: 'plains' });
check('ручной дождь усиливается до видимого состояния', weather.state.kind === 'rain' && weather.state.intensity > 0.25,
  JSON.stringify(weather.state));
weather.setOverride('thunder');
let sawFlash = false, sawThunder = false;
weather.onThunder = () => { sawThunder = true; };
for (let i = 0; i < 70; i++) {
  weather.update(0.1, { timeOfDay: 0.25, biome: 'plains' });
  if (weather.state.flash > 0.1) sawFlash = true;
}
check('гроза даёт вспышки и событие грома', weather.state.kind === 'thunder' && sawFlash && sawThunder);
weather.setOverride('clear');
for (let i = 0; i < 10; i++) weather.update(0.1, { timeOfDay: 0, biome: 'plains' });
check('утром туман остаётся даже при ясной погоде', weather.state.kind === 'clear' && weather.state.fog > 0.4);
weather.setEnabled(false);
weather.setOverride('rain');
for (let i = 0; i < 20; i++) weather.update(0.1, { timeOfDay: 0, biome: 'plains' });
check('выключенные погодные события убирают дождь, грозу и утренний туман',
  weather.state.kind === 'clear' && weather.state.intensity === 0 && weather.state.fog === 0);
weather.setEnabled(true);
for (let i = 0; i < 260; i++) weather.update(0.1, { timeOfDay: 0.25, biome: 'plains' });
check('после включения погодные события возвращаются', weather.state.kind === 'rain' && weather.state.intensity > 0.3,
  JSON.stringify(weather.state));

section('История правок и метаданные');
const mem = new MemoryStorage();
globalThis.localStorage = mem;
const world = new World(777, 'feature-world');
world.ensureChunk(0, 0);
const hist = new EditHistory({ limit: 20 });
world.onEdit = (c) => hist.record(c);
world.setBlock(7, 80, 7, B.DIRT);
check('обычная установка блока вне инструмента не попадает в историю', hist.undoCount === 0);
hist.run('build', () => {
  world.setBlock(3, 80, 3, B.STONE);
  world.setMeta(3, 80, 3, 3);
  world.setBlock(4, 80, 3, B.PLANKS);
});
check('одна операция объединяет блоки и повороты', hist.canUndo && hist.undoStack[0].cells.length === 2);
hist.undo((cell, state) => {
  world.setBlock(cell.x, cell.y, cell.z, state.id);
  world.setMeta(cell.x, cell.y, cell.z, state.meta);
});
check('undo возвращает воздух и сбрасывает meta', world.blockAt(3, 80, 3) === B.AIR && world.metaAt(3, 80, 3) === 0);
hist.redo((cell, state) => {
  world.setBlock(cell.x, cell.y, cell.z, state.id);
  world.setMeta(cell.x, cell.y, cell.z, state.meta);
});
check('redo возвращает блок и его поворот', world.blockAt(3, 80, 3) === B.STONE && world.metaAt(3, 80, 3) === 3
  && world.blockAt(4, 80, 3) === B.PLANKS);
check('после нового действия redo-стек очищается', (() => {
  hist.begin('one'); world.setBlock(5, 80, 5, B.DIRT); hist.commit();
  return !hist.canRedo && hist.canUndo;
})());
world.saveEdits();
const world2 = new World(777, 'feature-world');
world2.loadEdits();
world2.ensureChunk(0, 0);
check('meta переживает сохранение и загрузку', world2.blockAt(3, 80, 3) === B.STONE && world2.metaAt(3, 80, 3) === 3);

section('Инструменты строителя');
const tw = new World(888, 'tools-world');
tw.ensureChunk(0, 0);
for (let z = 0; z <= 8; z++) for (let x = 0; x <= 8; x++) tw.setBlock(x, 82, z, B.STONE);
const fill = floodFillPlan(tw, { x: 2, y: 82, z: 2 }, B.BRICKS, { limit: 512 });
check('заливка находит связную область и не уходит в воздух', fill.length === 81 && fill.every((c) => c.id === B.BRICKS),
  String(fill.length));
applyPlan(tw, fill);
check('после заливки платформа стала кирпичной', tw.blockAt(7, 82, 7) === B.BRICKS && tw.blockAt(9, 82, 9) === B.AIR);
const brush = brushPlan({ x: 4, y: 82, z: 4 }, 2, B.GLASS);
check('кисть радиуса 2 красит квадрат 3×3', brush.length === 9);
const sym = expandSymmetry([{ x: 5, y: 82, z: 5, id: B.DIRT, meta: 0 }], { x: 4, y: 82, z: 4 }, 'xz');
check('симметрия XZ даёт четыре отражённые клетки', sym.length === 4
  && sym.some((c) => c.x === 3 && c.z === 3) && sym.some((c) => c.x === 5 && c.z === 3));
const b1 = regionBounds({ x: 5, y: 2, z: 3 }, { x: 1, y: 4, z: 0 });
check('границы региона нормализуются', b1.minX === 1 && b1.maxX === 5 && b1.minZ === 0 && b1.maxZ === 3);
tw.setBlock(1, 82, 1, B.DOOR_OAK); tw.setMeta(1, 82, 1, 2);
const copied = copyRegion(tw, { x: 0, y: 82, z: 0 }, { x: 2, y: 82, z: 1 });
check('регион копирует блоки и meta', copied && copied.size[0] === 3 && copied.size[2] === 2
  && copied.cells.some((c) => c.dx === 1 && c.dz === 1 && c.id === B.DOOR_OAK && c.meta === 2));
const pasted = pastePlan(copied, { x: 4, y: 82, z: 5 });
applyPlan(tw, pasted);
check('вставка региона переносит блоки в новое место', tw.blockAt(4, 82, 5) === B.BRICKS
  && tw.blockAt(5, 82, 6) === B.DOOR_OAK && tw.metaAt(5, 82, 6) === 2);
const big = copyRegion(tw, { x: 0, y: 82, z: 0 }, { x: 8, y: 82, z: 8 }, { maxCells: 10 });
check('слишком большой регион отклоняется', big === null);

section('Версии сохранений');
const vs = new MemoryStorage();
const editsKey = EDITS_PREFIX + 'ver-world', metaKey = META_PREFIX + 'ver-world', verKey = VERSIONS_PREFIX + 'ver-world';
vs.setItem(editsKey, '{"0,0":{"1,80,1":5}}');
vs.setItem(metaKey, '{"0,0":{"1,80,1":2}}');
const v0 = captureVersionBeforeSave('ver-world', { storage: vs, now: 1000 });
check('автоснимок сохраняет правки и meta перед перезаписью', !!v0 && v0.blocks === 1
  && v0.edits.includes('"1,80,1"') && v0.meta.includes('"1,80,1"'));
check('повторный снимок того же состояния не плодит копии', captureVersionBeforeSave('ver-world', { storage: vs, now: 1001 }) === null);
vs.setItem(editsKey, '{"0,0":{"1,80,1":6,"2,80,2":7}}');
const v1 = captureVersionBeforeSave('ver-world', { storage: vs, now: 2000 });
check('новая версия встаёт в начало списка', !!v1 && loadVersions('ver-world', vs).length === 2
  && loadVersions('ver-world', vs)[0].blocks === 2);
const restored = restoreVersion('ver-world', v0.id, { storage: vs, now: 3000 });
check('восстановление возвращает старые правки и meta', !!restored
  && vs.getItem(editsKey).includes('"1,80,1":5') && !vs.getItem(editsKey).includes('"2,80,2"')
  && vs.getItem(metaKey).includes('"1,80,1":2'));
check('текущее состояние остаётся доступным в версиях после восстановления',
  loadVersions('ver-world', vs).some((v) => v.blocks === 2 && v.edits.includes('"2,80,2":7')));
check('версию можно удалить', deleteVersion('ver-world', v1.id, vs) === true
  && !loadVersions('ver-world', vs).some((v) => v.id === v1.id));
// Ручная версия не вытесняется десятью автоматическими.
vs.setItem(editsKey, '{"0,0":{"9,80,9":5}}');
const manual = createManualVersion('ver-world', { storage: vs, now: 4000 });
for (let i = 0; i < 14; i++) {
  vs.setItem(editsKey, `{"0,0":{"1,80,${i + 1}":${5 + (i % 3)}}}`);
  captureVersionBeforeSave('ver-world', { storage: vs, now: 5000 + i });
}
const afterMany = loadVersions('ver-world', vs);
check('лимит 10 относится к автоснимкам, ручная версия сохраняется',
  !!manual && afterMany.some((v) => v.id === manual.id && v.reason === 'manual')
  && afterMany.filter((v) => v.reason !== 'manual').length <= 10);

section('Корзина миров');
const ws = new MemoryStorage();
const w1 = createWorldRecord(111, { storage: ws, now: 5000, random: () => 0.1 });
const w2 = createWorldRecord(222, { storage: ws, now: 5001, random: () => 0.2 });
const state = { x: 5, y: 50, z: 6, yaw: 0.5, pitch: 0, selectedSlot: 2, hotbar: [], timeOfDay: 0.3, flying: true };
touchWorldRecord(w1.id, { storage: ws, now: 5100, player: state });
ws.setItem(EDITS_PREFIX + w1.storageId, '{"0,0":{"1,80,1":5}}');
ws.setItem(META_PREFIX + w1.storageId, '{"0,0":{"1,80,1":1}}');
ws.setItem(VERSIONS_PREFIX + w1.storageId, JSON.stringify([{ id: 'v1', edits: '{}', blocks: 0, size: 2 }]));
const trashed = trashWorldRecord(w1.id, { storage: ws, now: 6000 });
check('удаление переносит мир в корзину, а не стирает', !!trashed && loadWorlds(ws).length === 1
  && loadTrash(ws).length === 1 && loadTrash(ws)[0].id === w1.id);
check('правки, meta и версии удалённого мира остаются на диске',
  ws.getItem(EDITS_PREFIX + w1.storageId) !== null && ws.getItem(META_PREFIX + w1.storageId) !== null
  && ws.getItem(VERSIONS_PREFIX + w1.storageId) !== null);
const back = restoreWorldRecord(w1.id, { storage: ws, now: 7000 });
check('восстановление возвращает мир, игрока и версии', !!back && loadWorlds(ws).length === 2
  && loadTrash(ws).length === 0 && getWorldRecord(w1.id, ws).player.flying === true
  && getWorldRecord(w1.id, ws).player.x === 5 && loadVersions(w1.storageId, ws).length === 1);
trashWorldRecord(w1.id, { storage: ws, now: 8000 });
check('удаление навсегда чистит данные мира', purgeWorldRecord(w1.id, ws) === true
  && ws.getItem(EDITS_PREFIX + w1.storageId) === null && ws.getItem(META_PREFIX + w1.storageId) === null
  && ws.getItem(VERSIONS_PREFIX + w1.storageId) === null && !!getWorldRecord(w2.id, ws));
ws.setItem(EDITS_PREFIX + w2.storageId, '{"0,0":{"1,80,1":5}}');
trashWorldRecord(w2.id, { storage: ws, now: 9000 });
check('очистка корзины удаляет все миры и их данные', clearTrash(ws) === 1
  && loadTrash(ws).length === 0 && ws.getItem(EDITS_PREFIX + w2.storageId) === null);
// Полный сброс прогресса не трогает настройки.
const rs = new MemoryStorage();
rs.setItem(SETTINGS_KEY, JSON.stringify({ language: 'en', weatherEvents: false }));
const rw1 = createWorldRecord(301, { storage: rs, now: 100, random: () => 0.1 });
const rw2 = createWorldRecord(302, { storage: rs, now: 200, random: () => 0.2 });
rs.setItem(EDITS_PREFIX + rw1.storageId, '{}');
rs.setItem(META_PREFIX + rw1.storageId, '{}');
rs.setItem(VERSIONS_PREFIX + rw1.storageId, '[{"id":"v"}]');
rs.setItem('carbocraft3:gallery:v1', '[{"id":"p"}]');
trashWorldRecord(rw2.id, { storage: rs, now: 300 });
const removedKeys = resetAllProgressData(rs);
check('сброс прогресса удаляет миры, корзину, версии, правки и галерею',
  removedKeys >= 6 && loadWorlds(rs).length === 0 && loadTrash(rs).length === 0
  && rs.getItem(EDITS_PREFIX + rw1.storageId) === null && rs.getItem(VERSIONS_PREFIX + rw1.storageId) === null
  && rs.getItem('carbocraft3:gallery:v1') === null && rs.getItem(EDITS_PREFIX + rw2.storageId) === null);
check('сброс прогресса сохраняет настройки', rs.getItem(SETTINGS_KEY) !== null
  && JSON.parse(rs.getItem(SETTINGS_KEY)).language === 'en');

section('Галерея фото');
const gs = new MemoryStorage();
for (let i = 0; i < 13; i++) {
  addGalleryPhoto({ dataUrl: `data:image/png;base64,${i}`, seed: 100 + i, name: `p${i}.png` }, { storage: gs, now: 1000 + i });
}
const gallery = loadGallery(gs);
check('галерея хранит не больше 12 последних снимков', gallery.length === 12 && gallery[0].seed === 112);
const first = gallery[0];
check('снимок удаляется из галереи', deleteGalleryPhoto(first.id, gs) === true && loadGallery(gs).length === 11);
check('галерея очищается полностью', clearGallery(gs) === true && loadGallery(gs).length === 0 && gs.getItem(GALLERY_KEY) === null);

section('Локализация и доступность');
setLanguage('en');
check('EN переводит меню и названия блоков', tr('Играть') === 'Play' && tr('камень') === 'stone');
check('EN подставляет параметры', tf('Кисть: {n}', { n: 3 }) === 'Brush: 3');
setLanguage('zh');
check('ZH переключается и переводит', getLanguage() === 'zh' && tr('Настройки') === '设置' && tr('камень') === '石头');
setLanguage('ru');
check('RU возвращает исходные строки', tr('Играть') === 'Играть' && tr('Настройки') === 'Настройки');
check('вкладка Интерфейс содержит язык, масштаб, контраст и дальтоников',
  ['language', 'uiScale', 'hudContrast', 'colorblind'].every((k) => SETTINGS[k] && SETTINGS[k].group === 'interface')
  && GROUPS.some((g) => g.id === 'interface'));
check('вкладка «Время и погода» содержит переключатель погодных событий',
  GROUPS.some((g) => g.id === 'time' && g.title === 'Время и погода')
  && SETTINGS.weatherEvents && SETTINGS.weatherEvents.group === 'time'
  && SETTINGS.weatherEvents.type === 'toggle' && SETTINGS.weatherEvents.def === true && defaults().weatherEvents === true);
check('язык по умолчанию — русский, диапазоны доступности корректны',
  defaults().language === 'ru' && SETTINGS.uiScale.min <= 0.8 && SETTINGS.uiScale.max >= 1.5
  && SETTINGS.hudContrast.max >= 2);
const enDict = getDictionary('en'), zhDict = getDictionary('zh');
const hiDict = getDictionary('hi');
setLanguage('hi');
check('словари EN, ZH и HI покрывают ключевые подписи настроек',
  !!enDict['Язык'] && !!zhDict['Язык'] && !!hiDict['Язык'] && !!enDict['Режим для дальтоников']
  && !!zhDict['Масштаб интерфейса'] && tr('Играть') === 'खेलें' && tr('камень') === 'पत्थर');
setLanguage('ru');
check('настройки языка используют строковые значения select, включая hi',
  SETTINGS.language.options.map((o) => o.value).join(',') === 'ru,en,zh,hi');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
