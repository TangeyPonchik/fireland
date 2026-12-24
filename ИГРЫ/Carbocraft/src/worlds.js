// Реестр сохранённых миров Carbocraft.
// Название мира — локальные дата и время его создания. Правки блоков лежат
// отдельно в `carbocraft2:edits:<storageId>`; для старых миров storageId равен
// seed, поэтому существующие сохранения продолжают открываться.

// Хранилище (IndexedDB с синхронным кэшем, см. storage.js). Функции реестра
// принимают его параметром, чтобы в тестах можно было подставить заглушку.
import { storage as defaultStorage } from './storage.js?v=1310';
import { PROGRAMS_PREFIX } from './versions.js?v=1310';

export const WORLDS_KEY = 'carbocraft3:worlds:v1';
export const TRASH_KEY = 'carbocraft3:trash:v1';
export const EDITS_PREFIX = 'carbocraft2:edits:';
export const META_PREFIX = 'carbocraft2:meta:';
export const VERSIONS_PREFIX = 'carbocraft3:versions:';

const pad2 = (n) => String(n).padStart(2, '0');

// Дата и время в локальном часовом поясе: 17.12.2026 · 14:35:27.
export function formatWorldName(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return 'Мир';
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()} · ` +
    `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function normalizeWorld(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id ? raw.id : null;
  const seed = Number(raw.seed);
  if (!id || !Number.isFinite(seed)) return null;
  const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now();
  const storageId = (typeof raw.storageId === 'string' && raw.storageId) || String(seed | 0);
  return {
    id,
    seed: seed | 0,
    storageId,
    name: (typeof raw.name === 'string' && raw.name) || formatWorldName(createdAt),
    createdAt,
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : createdAt,
    lastPlayedAt: Number.isFinite(Number(raw.lastPlayedAt)) ? Number(raw.lastPlayedAt) : 0,
    legacy: raw.legacy === true,
    // Состояние игрока (позиция, камера, слот, время, полёт). Старые записи
    // без него открываются как раньше — со спавном по умолчанию.
    player: raw.player && typeof raw.player === 'object' ? raw.player : null,
    // Режим жизни мира v1.3.1. Старые записи без поля ведут себя как play.
    life: raw.life === 'stop' || raw.life === 'stop_all' ? raw.life : 'play',
  };
}

export function loadWorlds(storage = defaultStorage) {
  try {
    const raw = storage.getItem(WORLDS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    const seen = new Set();
    const out = [];
    for (const item of parsed) {
      const w = normalizeWorld(item);
      if (!w || seen.has(w.id)) continue;
      seen.add(w.id);
      out.push(w);
    }
    out.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
    return out;
  } catch {
    return [];
  }
}

export function saveWorlds(worlds, storage = defaultStorage) {
  try {
    storage.setItem(WORLDS_KEY, JSON.stringify(worlds));
    return true;
  } catch {
    return false;
  }
}

function legacySeedFromKey(key) {
  if (typeof key !== 'string' || !key.startsWith(EDITS_PREFIX)) return null;
  const tail = key.slice(EDITS_PREFIX.length);
  if (!/^-?\d+$/.test(tail)) return null;
  return Number(tail) | 0;
}

function hasLegacyEdits(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return false;
    return Object.values(parsed).some((cells) => cells && typeof cells === 'object' && Object.keys(cells).length > 0);
  } catch {
    return false;
  }
}

// Однократная миграция старого одиночного сохранения (v1.2.1 и раньше):
// каждая непустая запись `carbocraft2:edits:<seed>` становится отдельным
// миром. Время создания старого мира нигде не хранилось, поэтому берём момент
// миграции — иначе название не будет датой/временем, как требуется в списке.
export function migrateLegacyWorlds(storage = defaultStorage, now = Date.now()) {
  const existing = loadWorlds(storage);
  // Реестр уже создавался (даже если сейчас пуст — все миры в корзине):
  // повторная миграция воскрешала бы удалённые legacy-миры, ведь их правки
  // остаются в хранилище до окончательного удаления из корзины.
  let registryRaw = null;
  try { registryRaw = storage.getItem(WORLDS_KEY); } catch { registryRaw = null; }
  if (registryRaw !== null) return existing;
  const trashed = loadTrash(storage);
  const keys = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (typeof k === 'string' && k.startsWith(EDITS_PREFIX)) keys.push(k);
    }
  } catch { return existing; }
  const worlds = [];
  for (const key of keys) {
    const seed = legacySeedFromKey(key);
    if (seed === null) continue;
    if (trashed.some((w) => w.storageId === String(seed))) continue;
    let raw = null;
    try { raw = storage.getItem(key); } catch { raw = null; }
    if (!raw || !hasLegacyEdits(raw)) continue;
    const createdAt = now;
    worlds.push({
      id: `legacy-${seed}`,
      seed,
      storageId: String(seed),
      name: formatWorldName(createdAt),
      createdAt,
      updatedAt: createdAt,
      lastPlayedAt: 0,
      legacy: true,
    });
  }
  worlds.sort((a, b) => a.seed - b.seed);
  if (worlds.length) saveWorlds(worlds, storage);
  return worlds;
}

export function getWorldRecord(id, storage = defaultStorage) {
  return loadWorlds(storage).find((w) => w.id === id) || null;
}

function uniqueName(base, worlds) {
  const names = new Set(worlds.map((w) => w.name));
  if (!names.has(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base} (${i})`;
    if (!names.has(candidate)) return candidate;
  }
  return `${base} (${Date.now()})`;
}

export function makeWorldId(now = Date.now(), random = Math.random) {
  return `w_${now.toString(36)}_${Math.floor(random() * 0x7fffffff).toString(36)}`;
}

export function createWorldRecord(seed, {
  storage = defaultStorage,
  now = Date.now(),
  random = Math.random,
} = {}) {
  const worlds = loadWorlds(storage);
  const trash = loadTrash(storage);
  let id = makeWorldId(now, random);
  while (worlds.some((w) => w.id === id || w.storageId === id) ||
         trash.some((w) => w.id === id || w.storageId === id)) {
    id = makeWorldId(now + 1, random);
  }
  const createdAt = now;
  const record = {
    id,
    seed: Number(seed) | 0,
    storageId: id,
    name: uniqueName(formatWorldName(createdAt), worlds),
    createdAt,
    updatedAt: createdAt,
    lastPlayedAt: 0,
    legacy: false,
  };
  worlds.push(record);
  worlds.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  saveWorlds(worlds, storage);
  return record;
}

export function touchWorldRecord(id, {
  storage = defaultStorage,
  now = Date.now(),
  played = true,
  player = undefined,
  seed = undefined,
  life = undefined,
} = {}) {
  const worlds = loadWorlds(storage);
  const w = worlds.find((x) => x.id === id);
  if (!w) return null;
  w.updatedAt = now;
  if (played) w.lastPlayedAt = now;
  if (player !== undefined) w.player = player;
  if (seed !== undefined && Number.isFinite(Number(seed))) w.seed = Number(seed) | 0;
  if (life !== undefined) w.life = life === 'stop' || life === 'stop_all' ? life : 'play';
  saveWorlds(worlds, storage);
  return w;
}

export function deleteWorldRecord(id, storage = defaultStorage) {
  const worlds = loadWorlds(storage);
  const i = worlds.findIndex((w) => w.id === id);
  if (i < 0) return false;
  const [removed] = worlds.splice(i, 1);
  purgeWorldData(removed.storageId, storage);
  saveWorlds(worlds, storage);
  return true;
}

function purgeWorldData(storageId, storage) {
  for (const prefix of [EDITS_PREFIX, META_PREFIX, VERSIONS_PREFIX, PROGRAMS_PREFIX]) {
    try { storage.removeItem(prefix + storageId); } catch { /* ignore */ }
  }
}

// ---------- Корзина ----------
// Удаление мира сначала переносит запись в корзину. Правки блоков, метаданные
// и версии остаются на месте, поэтому мир можно вернуть без потерь.
export function loadTrash(storage = defaultStorage) {
  try {
    const raw = storage.getItem(TRASH_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    const out = [];
    const seen = new Set();
    for (const item of parsed) {
      if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue;
      const w = normalizeWorld(item);
      if (!w) continue;
      seen.add(item.id);
      w.deletedAt = Number.isFinite(Number(item.deletedAt)) ? Number(item.deletedAt) : Date.now();
      out.push(w);
    }
    out.sort((a, b) => b.deletedAt - a.deletedAt);
    return out;
  } catch { return []; }
}

export function saveTrash(items, storage = defaultStorage) {
  try {
    storage.setItem(TRASH_KEY, JSON.stringify(items));
    return true;
  } catch { return false; }
}

export function trashWorldRecord(id, { storage = defaultStorage, now = Date.now() } = {}) {
  const worlds = loadWorlds(storage);
  const i = worlds.findIndex((w) => w.id === id);
  if (i < 0) return null;
  const [removed] = worlds.splice(i, 1);
  removed.deletedAt = now;
  const trash = loadTrash(storage).filter((w) => w.id !== id);
  trash.unshift(removed);
  saveWorlds(worlds, storage);
  saveTrash(trash, storage);
  return removed;
}

export function restoreWorldRecord(id, { storage = defaultStorage, now = Date.now() } = {}) {
  const trash = loadTrash(storage);
  const i = trash.findIndex((w) => w.id === id);
  if (i < 0) return null;
  const [rec] = trash.splice(i, 1);
  delete rec.deletedAt;
  const worlds = loadWorlds(storage);
  if (worlds.some((w) => w.id === rec.id)) return null;
  // Если за время отсутствия появился мир с тем же именем, даём суффикс.
  rec.name = uniqueName(rec.name, worlds);
  rec.lastPlayedAt = now;
  worlds.push(rec);
  worlds.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  saveWorlds(worlds, storage);
  saveTrash(trash, storage);
  return rec;
}

export function purgeWorldRecord(id, storage = defaultStorage) {
  const trash = loadTrash(storage);
  const rec = trash.find((w) => w.id === id);
  if (!rec) return false;
  purgeWorldData(rec.storageId, storage);
  saveTrash(trash.filter((w) => w.id !== id), storage);
  return true;
}

export function clearTrash(storage = defaultStorage) {
  const trash = loadTrash(storage);
  for (const rec of trash) purgeWorldData(rec.storageId, storage);
  try { storage.removeItem(TRASH_KEY); } catch { /* ignore */ }
  return trash.length;
}

// Полный сброс игрового прогресса: миры, правки, метаданные, версии, корзина
// и галерея фото. Настройки (язык, графика, доступность) не затрагиваются.
export function resetAllProgressData(storage = defaultStorage) {
  const exact = new Set([WORLDS_KEY, TRASH_KEY, 'carbocraft3:gallery:v1']);
  const prefixes = [EDITS_PREFIX, META_PREFIX, VERSIONS_PREFIX, PROGRAMS_PREFIX];
  const remove = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (typeof key !== 'string') continue;
      if (exact.has(key) || prefixes.some((p) => key.startsWith(p))) remove.push(key);
    }
  } catch { return 0; }
  for (const key of remove) {
    try { storage.removeItem(key); } catch { /* ignore */ }
  }
  return remove.length;
}

export function pickWorldSeed(storage = defaultStorage, random = Math.random) {
  const used = new Set(loadWorlds(storage).map((w) => w.seed));
  for (let i = 0; i < 32; i++) {
    const seed = 1 + Math.floor(random() * 999999999);
    if (!used.has(seed)) return seed;
  }
  let seed = 1;
  while (used.has(seed)) seed++;
  return seed;
}
