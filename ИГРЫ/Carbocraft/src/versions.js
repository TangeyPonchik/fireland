// Версии сохранений мира. Перед каждой перезаписью текущие сохранённые
// правки автоматически попадают в список версий (до 10 автоснимков).
// Ручные версии, созданные кнопкой «Сохранить версию», не вытесняются.

import { storage as defaultStorage } from './storage.js?v=1310';

export const VERSIONS_PREFIX = 'carbocraft3:versions:';
export const EDITS_PREFIX = 'carbocraft2:edits:';
export const META_PREFIX = 'carbocraft2:meta:';
// Программы Компьютеров лежат отдельно от правок блоков: /reset стирает
// правки, но не должен уничтожать то, что игрок написал в Компьютерах.
export const PROGRAMS_PREFIX = 'carbocraft3:programs:';
export const MAX_VERSIONS = 10;

function hashString(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function signature(edits, meta) {
  const a = edits || '';
  const b = meta || '';
  return `${a.length}:${hashString(a)}:${b.length}:${hashString(b)}`;
}

export function countEditedBlocks(raw) {
  try {
    const o = JSON.parse(raw);
    let n = 0;
    for (const cells of Object.values(o || {})) {
      if (cells && typeof cells === 'object') n += Object.keys(cells).length;
    }
    return n;
  } catch { return 0; }
}

export function loadVersions(storageId, storage = defaultStorage) {
  try {
    const raw = storage.getItem(VERSIONS_PREFIX + String(storageId));
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((v) => v && typeof v.id === 'string') : [];
  } catch { return []; }
}

function saveVersions(storageId, list, storage) {
  try {
    storage.setItem(VERSIONS_PREFIX + String(storageId), JSON.stringify(list));
    return true;
  } catch { return false; }
}

// Снимок ДО перезаписи: читает то, что уже лежит в хранилище.
export function captureVersionBeforeSave(storageId, {
  storage = defaultStorage, now = Date.now(), reason = 'auto', limit = MAX_VERSIONS,
} = {}) {
  const edits = storage.getItem(EDITS_PREFIX + String(storageId)) || '';
  if (!edits) return null;
  const meta = storage.getItem(META_PREFIX + String(storageId)) || '';
  const sig = signature(edits, meta);
  const list = loadVersions(storageId, storage);
  if (list[0] && list[0].signature === sig) return null;
  const snapshot = {
    id: `v_${Number(now).toString(36)}_${Math.floor(Math.random() * 0xffffff).toString(36)}`,
    createdAt: Number(now),
    reason,
    blocks: countEditedBlocks(edits),
    size: edits.length + meta.length,
    signature: sig,
    edits,
    meta: meta || null,
  };
  list.unshift(snapshot);
  // Лимит относится только к автоматическим снимкам. Ручные версии остаются.
  let autos = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i].reason === 'manual') continue;
    autos++;
    if (autos > limit) { list.splice(i, 1); i--; }
  }
  if (!saveVersions(storageId, list, storage)) return null;
  return snapshot;
}

// Ручной снимок текущего сохранённого состояния (кнопка «Сохранить версию»).
// В отличие от автоснимка создаётся всегда, даже если состояние не менялось.
export function createManualVersion(storageId, { storage = defaultStorage, now = Date.now() } = {}) {
  const sid = String(storageId);
  const edits = storage.getItem(EDITS_PREFIX + sid) || '{}';
  const meta = storage.getItem(META_PREFIX + sid) || '';
  const list = loadVersions(sid, storage);
  const snapshot = {
    id: `v_${Number(now).toString(36)}_${Math.floor(Math.random() * 0xffffff).toString(36)}`,
    createdAt: Number(now),
    reason: 'manual',
    blocks: countEditedBlocks(edits),
    size: edits.length + meta.length,
    signature: signature(edits, meta),
    edits,
    meta: meta || null,
  };
  list.unshift(snapshot);
  if (!saveVersions(sid, list, storage)) return null;
  return snapshot;
}

export function restoreVersion(storageId, versionId, { storage = defaultStorage, now = Date.now() } = {}) {
  const sid = String(storageId);
  const list = loadVersions(sid, storage);
  const version = list.find((v) => v.id === versionId);
  if (!version) return null;
  // Текущее состояние тоже сохраняем, чтобы восстановление было обратимым.
  captureVersionBeforeSave(sid, { storage, now, reason: 'before-restore' });
  try {
    storage.setItem(EDITS_PREFIX + sid, version.edits || '{}');
    if (version.meta) storage.setItem(META_PREFIX + sid, version.meta);
    else storage.removeItem(META_PREFIX + sid);
    return version;
  } catch { return null; }
}

export function deleteVersion(storageId, versionId, storage = defaultStorage) {
  const list = loadVersions(storageId, storage);
  const next = list.filter((v) => v.id !== versionId);
  if (next.length === list.length) return false;
  return saveVersions(storageId, next, storage);
}
