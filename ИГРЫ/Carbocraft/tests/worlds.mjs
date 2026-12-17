// Реестр миров: названия-даты, создание/удаление, миграция старых правок.
// Запуск: node tests/worlds.mjs
import {
  WORLDS_KEY, EDITS_PREFIX, formatWorldName, loadWorlds, createWorldRecord,
  touchWorldRecord, deleteWorldRecord, migrateLegacyWorlds, pickWorldSeed, getWorldRecord,
} from '../src/worlds.js';
import { World } from '../src/world.js';

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
}
class MemoryStorage {
  constructor() { this._d = new Map(); }
  get length() { return this._d.size; }
  key(i) { return [...this._d.keys()][i] ?? null; }
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; }
  setItem(k, v) { this._d.set(k, String(v)); }
  removeItem(k) { this._d.delete(k); }
}

console.log('== Миры ==');
const s = new MemoryStorage();
const when = new Date(2024, 11, 13, 9, 5, 7).getTime();
const pad = (n) => String(n).padStart(2, '0');
const d = new Date(when);
const expected = `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} · ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
check('название мира — локальные дата и время', formatWorldName(when) === expected, formatWorldName(when));

const a = createWorldRecord(111, { storage: s, now: when, random: () => 0.1 });
const b = createWorldRecord(222, { storage: s, now: when, random: () => 0.2 });
check('первый мир назван датой и временем создания', a.name === expected, a.name);
check('второй мир в ту же секунду получает уникальное название', b.name === expected + ' (2)', b.name);
check('реестр сохраняет оба мира', loadWorlds(s).length === 2);
check('у новых миров собственные storageId', a.storageId === a.id && b.storageId === b.id && a.id !== b.id);

const touched = touchWorldRecord(a.id, { storage: s, now: when + 5000, played: true });
check('запуск мира обновляет время последнего запуска', touched.lastPlayedAt === when + 5000 && getWorldRecord(a.id, s).updatedAt === when + 5000);

s.setItem(EDITS_PREFIX + a.storageId, '{"0,0":{"1,2,3":5}}');
check('удаление мира убирает его запись', deleteWorldRecord(a.id, s) === true && !getWorldRecord(a.id, s));
check('удаление мира убирает его правки блоков', s.getItem(EDITS_PREFIX + a.storageId) === null);
check('второй мир удаление первого не затрагивает', !!getWorldRecord(b.id, s));

// Старое одиночное сохранение до появления реестра.
const oldStorage = new MemoryStorage();
oldStorage.setItem(EDITS_PREFIX + '20260101', '{"0,0":{"2,60,3":7}}');
oldStorage.setItem(EDITS_PREFIX + '9', '{}');
oldStorage.setItem('unrelated:key', '1');
const migrated = migrateLegacyWorlds(oldStorage, when);
check('старые правки мигрируют в один мир', migrated.length === 1 && migrated[0].seed === 20260101 && migrated[0].legacy === true);
check('у мигрированного мира есть название-дата', migrated[0].name === expected, migrated[0].name);
check('миграция повторно не дублирует миры', migrateLegacyWorlds(oldStorage, when + 1000).length === 1);

// World читает правки по storageId; старый мир использует seed как storageId.
globalThis.localStorage = oldStorage;
const w = new World(20260101, migrated[0].storageId);
check('старый мир открывает свои правки после миграции', w.loadEdits() === 1 && w.edits.get('0,0').get('2,60,3') === 7);
const n = new World(555, 'w_custom');
n.ensureChunk(0, 0);
n.setBlock(0, 60, 0, 1);
const savedNew = n.saveEdits();
check('новый мир пишет правки под своим storageId', savedNew && oldStorage.getItem(EDITS_PREFIX + 'w_custom') !== null && oldStorage.getItem(EDITS_PREFIX + '555') === null);

const picked = pickWorldSeed(oldStorage, () => 0.0000003);
check('генератор seed выбирает число вне реестра', Number.isInteger(picked) && picked > 0 && !loadWorlds(oldStorage).some((x) => x.seed === picked), String(picked));
check('ключ реестра не перезаписывает старый формат правок', WORLDS_KEY !== EDITS_PREFIX + '20260101');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
