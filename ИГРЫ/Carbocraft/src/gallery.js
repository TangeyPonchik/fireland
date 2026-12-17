// Внутриигровая галерея экспортированных фото. PNG с водяным знаком сида
// хранится как data URL; последние GALLERY_LIMIT снимков доступны из меню.

import { storage as defaultStorage } from './storage.js?v=1300e';

export const GALLERY_KEY = 'carbocraft3:gallery:v1';
export const GALLERY_LIMIT = 12;

function normalizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id ? raw.id : null;
  const dataUrl = typeof raw.dataUrl === 'string' && raw.dataUrl.startsWith('data:image/') ? raw.dataUrl : null;
  if (!id || !dataUrl) return null;
  return {
    id,
    dataUrl,
    seed: Number.isFinite(Number(raw.seed)) ? Number(raw.seed) | 0 : 0,
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now(),
    width: Number.isFinite(Number(raw.width)) ? Number(raw.width) | 0 : 0,
    height: Number.isFinite(Number(raw.height)) ? Number(raw.height) | 0 : 0,
    name: typeof raw.name === 'string' && raw.name ? raw.name : 'carbocraft-photo.png',
    watermark: typeof raw.watermark === 'string' ? raw.watermark : '',
  };
}

export function loadGallery(storage = defaultStorage) {
  try {
    const raw = storage.getItem(GALLERY_KEY);
    const list = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list.map(normalizeItem).filter(Boolean).slice(0, GALLERY_LIMIT);
  } catch { return []; }
}

function saveGallery(list, storage) {
  try {
    storage.setItem(GALLERY_KEY, JSON.stringify(list.slice(0, GALLERY_LIMIT)));
    return true;
  } catch { return false; }
}

export function addGalleryPhoto(photo, { storage = defaultStorage, limit = GALLERY_LIMIT, now = Date.now() } = {}) {
  if (!photo || typeof photo.dataUrl !== 'string' || !photo.dataUrl.startsWith('data:image/')) return null;
  const list = loadGallery(storage);
  const item = normalizeItem({
    ...photo,
    id: `p_${Number(now).toString(36)}_${Math.floor(Math.random() * 0xffffff).toString(36)}`,
    createdAt: Number(photo.createdAt) || Number(now),
  });
  if (!item) return null;
  list.unshift(item);
  while (list.length > limit) list.pop();
  return saveGallery(list, storage) ? item : null;
}

export function deleteGalleryPhoto(id, storage = defaultStorage) {
  const list = loadGallery(storage);
  const next = list.filter((p) => p.id !== id);
  if (next.length === list.length) return false;
  return saveGallery(next, storage);
}

export function clearGallery(storage = defaultStorage) {
  try {
    storage.removeItem(GALLERY_KEY);
    return true;
  } catch { return false; }
}
