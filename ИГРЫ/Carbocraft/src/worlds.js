// Реестр сохранённых миров Carbocraft.
// Название мира — локальные дата и время его создания. Правки блоков лежат
// отдельно в `carbocraft2:edits:<storageId>`; для старых миров storageId равен
// seed, поэтому существующие сохранения продолжают открываться.

export const WORLDS_KEY = 'carbocraft3:worlds:v1';
export const EDITS_PREFIX = 'carbocraft2:edits:';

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
  };
}

export function loadWorlds(storage = globalThis.localStorage) {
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

export function saveWorlds(worlds, storage = globalThis.localStorage) {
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
export function migrateLegacyWorlds(storage = globalThis.localStorage, now = Date.now()) {
  const existing = loadWorlds(storage);
  if (existing.length) return existing;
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

export function getWorldRecord(id, storage = globalThis.localStorage) {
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
  storage = globalThis.localStorage,
  now = Date.now(),
  random = Math.random,
} = {}) {
  const worlds = loadWorlds(storage);
  let id = makeWorldId(now, random);
  while (worlds.some((w) => w.id === id || w.storageId === id)) id = makeWorldId(now + 1, random);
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
  storage = globalThis.localStorage,
  now = Date.now(),
  played = true,
} = {}) {
  const worlds = loadWorlds(storage);
  const w = worlds.find((x) => x.id === id);
  if (!w) return null;
  w.updatedAt = now;
  if (played) w.lastPlayedAt = now;
  saveWorlds(worlds, storage);
  return w;
}

export function deleteWorldRecord(id, storage = globalThis.localStorage) {
  const worlds = loadWorlds(storage);
  const i = worlds.findIndex((w) => w.id === id);
  if (i < 0) return false;
  const [removed] = worlds.splice(i, 1);
  try { storage.removeItem(EDITS_PREFIX + removed.storageId); } catch { /* ignore */ }
  saveWorlds(worlds, storage);
  return true;
}

export function pickWorldSeed(storage = globalThis.localStorage, random = Math.random) {
  const used = new Set(loadWorlds(storage).map((w) => w.seed));
  for (let i = 0; i < 32; i++) {
    const seed = 1 + Math.floor(random() * 999999999);
    if (!used.has(seed)) return seed;
  }
  let seed = 1;
  while (used.has(seed)) seed++;
  return seed;
}
