// Инструменты строителя: заливка, кисть, симметрия и регионы.
// Планировщики ниже только вычисляют список клеток; запись в мир выполняет
// applyPlan, поэтому все изменения можно завернуть в одну транзакцию истории.

import { B } from './blocks.js?v=1300e';
import { CHUNK, HEIGHT } from './world.js?v=1300e';

export const SYMMETRIES = ['off', 'x', 'z', 'xz'];
export const NEXT_SYMMETRY = { off: 'x', x: 'z', z: 'xz', xz: 'off' };
export const MAX_FILL_CELLS = 512;
export const MAX_REGION_CELLS = 8192;

export function normalizeSymmetry(v) {
  return SYMMETRIES.includes(v) ? v : 'off';
}

// Разворачивает клетки с учётом зеркал относительно клетки origin.
// X — зеркало по X, Z — по Z, XZ — по обеим осям.
export function expandSymmetry(cells, origin, symmetry = 'off') {
  const sym = normalizeSymmetry(symmetry);
  const out = new Map();
  const put = (x, y, z, cell) => {
    const k = `${x},${y},${z}`;
    if (!out.has(k)) out.set(k, { ...cell, x, y, z });
  };
  for (const c of cells) {
    put(c.x, c.y, c.z, c);
    if (sym === 'x' || sym === 'xz') put(2 * origin.x - c.x, c.y, c.z, c);
    if (sym === 'z' || sym === 'xz') put(c.x, c.y, 2 * origin.z - c.z, c);
    if (sym === 'xz') put(2 * origin.x - c.x, c.y, 2 * origin.z - c.z, c);
  }
  return [...out.values()];
}

export function brushPlan(center, radius, blockId, { y = center.y } = {}) {
  const r = Math.max(1, Math.min(5, radius | 0));
  const cells = [];
  for (let dz = -(r - 1); dz <= r - 1; dz++) {
    for (let dx = -(r - 1); dx <= r - 1; dx++) {
      cells.push({ x: center.x + dx, y, z: center.z + dz, id: blockId, meta: 0 });
    }
  }
  return cells;
}

// Заливка по связным клеткам того же типа, что и клетка под прицелом.
// Предел защищает от зависания на огромных пещерах/океанах.
export function floodFillPlan(world, start, blockId, { limit = MAX_FILL_CELLS } = {}) {
  const target = world.blockAt(start.x, start.y, start.z);
  if (target === B.AIR || target === B.BEDROCK || target === blockId) return [];
  const cells = [];
  const seen = new Set();
  const q = [{ x: start.x, y: start.y, z: start.z }];
  seen.add(`${start.x},${start.y},${start.z}`);
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (let head = 0; head < q.length && cells.length < limit; head++) {
    const p = q[head];
    cells.push({ x: p.x, y: p.y, z: p.z, id: blockId, meta: 0 });
    for (const [dx, dy, dz] of dirs) {
      const x = p.x + dx, y = p.y + dy, z = p.z + dz;
      if (y < 1 || y >= HEIGHT) continue;
      const k = `${x},${y},${z}`;
      if (seen.has(k)) continue;
      // Не «заливаем» незагруженные чанки: blockAt там вернёт AIR, но в
      // принципе на границе чанка это могло бы дать ложное совпадение.
      if (!world.getChunk(Math.floor(x / CHUNK), Math.floor(z / CHUNK))) continue;
      if (world.blockAt(x, y, z) !== target) continue;
      seen.add(k);
      q.push({ x, y, z });
    }
  }
  return cells;
}

export function regionBounds(a, b) {
  return {
    minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), minZ: Math.min(a.z, b.z),
    maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y), maxZ: Math.max(a.z, b.z),
  };
}

export function copyRegion(world, a, b, { maxCells = MAX_REGION_CELLS } = {}) {
  const r = regionBounds(a, b);
  const sx = r.maxX - r.minX + 1, sy = r.maxY - r.minY + 1, sz = r.maxZ - r.minZ + 1;
  const total = sx * sy * sz;
  if (total > maxCells) return null;
  const cells = [];
  for (let y = r.minY; y <= r.maxY; y++) {
    if (y < 0 || y >= HEIGHT) continue;
    for (let z = r.minZ; z <= r.maxZ; z++) {
      for (let x = r.minX; x <= r.maxX; x++) {
        cells.push({
          dx: x - r.minX, dy: y - r.minY, dz: z - r.minZ,
          id: world.blockAt(x, y, z),
          meta: world.metaAt(x, y, z) & 7,
        });
      }
    }
  }
  return { size: [sx, sy, sz], cells, total };
}

export function pastePlan(region, target, symmetry = 'off', origin = target) {
  if (!region || !Array.isArray(region.cells)) return [];
  const base = region.cells.map((c) => ({
    x: target.x + c.dx, y: target.y + c.dy, z: target.z + c.dz,
    id: c.id, meta: c.meta || 0,
  })).filter((c) => c.y >= 0 && c.y < HEIGHT);
  return expandSymmetry(base, origin, symmetry);
}

// Записывает план в мир. Возвращает число реально изменённых клеток.
// onApplied(x,y,z) можно использовать для пробуждения воды/частиц.
export function applyPlan(world, cells, onApplied) {
  let changed = 0;
  for (const c of cells) {
    if (c.y < 0 || c.y >= HEIGHT) continue;
    const beforeId = world.blockAt(c.x, c.y, c.z);
    const beforeMeta = world.metaAt(c.x, c.y, c.z);
    if (beforeId === c.id && (beforeMeta & 7) === (c.meta & 7)) continue;
    if (!world.setBlock(c.x, c.y, c.z, c.id)) continue;
    if (c.meta) world.setMeta(c.x, c.y, c.z, c.meta & 7);
    changed++;
    if (typeof onApplied === 'function') onApplied(c.x, c.y, c.z, beforeId, c.id);
  }
  return changed;
}
