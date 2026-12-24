// Лавовые реки Вулканических равнин (v1.3.1).
//
// Река строится детерминированно для области 96×96 блоков: извилистая
// полилиния длиной 60–140 блоков, шириной 2–4 блока, с базальтово-пепельным
// берегом в 2 блока. В каждой области река либо есть, либо нет. Результат
// кэшируется по области, поэтому соседние чанки видят одну и ту же реку, а
// генерация не зависит от порядка создания чанков.

export const RIVER_REGION = 96;
export const RIVER_MAX_LENGTH = 140;
const RIVER_BANK = 2;
const CHUNK_SIZE = 16;

function riverForRegion(noise, rx, rz) {
  const h = noise.hash2(rx * 131 + 17, rz * 197 + 29);
  if (h > 0.52) return null;
  const h2 = noise.hash2(rx * 211 + 7, rz * 163 + 41);
  const h3 = noise.hash2(rx * 251 + 13, rz * 127 + 53);
  const h4 = noise.hash2(rx * 181 + 31, rz * 233 + 19);
  const x0 = rx * RIVER_REGION + 18 + h3 * (RIVER_REGION - 36);
  const z0 = rz * RIVER_REGION + 18 + h4 * (RIVER_REGION - 36);
  const angle = h2 * Math.PI * 2;
  const dx = Math.cos(angle), dz = Math.sin(angle);
  const px = -dz, pz = dx;
  const length = 60 + h * 80;
  const halfWidth = 1.0 + h4 * 1.0; // 2–4 блока в ширину
  const amplitude = 8 + h3 * 10;
  const wavelength = 26 + h2 * 18;
  const phase = h4 * Math.PI * 2;
  const cells = new Map();
  const reach = Math.ceil(halfWidth + RIVER_BANK + 1);
  const putCell = (x, z, d) => {
    const key = `${x},${z}`;
    const old = cells.get(key);
    if (d <= halfWidth) {
      if (!old || old !== 'lava') cells.set(key, 'lava');
    } else if (d <= halfWidth + RIVER_BANK) {
      if (!old) cells.set(key, 'bank');
    }
  };
  let prevX = x0, prevZ = z0;
  for (let t = 1; t <= length; t++) {
    const side = Math.sin((t / wavelength) * Math.PI * 2 + phase) * amplitude
      + Math.sin((t / (wavelength * 0.47)) * Math.PI * 2 + phase * 0.7) * amplitude * 0.22;
    const x = x0 + dx * t + px * side;
    const z = z0 + dz * t + pz * side;
    // Рисуем отрезок между соседними точками пути, чтобы тонкий поток не
    // распадался на отдельные точки на крутых поворотах.
    const minX = Math.floor(Math.min(prevX, x) - reach);
    const maxX = Math.ceil(Math.max(prevX, x) + reach);
    const minZ = Math.floor(Math.min(prevZ, z) - reach);
    const maxZ = Math.ceil(Math.max(prevZ, z) + reach);
    const vx = x - prevX, vz = z - prevZ;
    const len2 = vx * vx + vz * vz || 1;
    for (let gz = minZ; gz <= maxZ; gz++) {
      for (let gx = minX; gx <= maxX; gx++) {
        const wx = gx + 0.5, wz = gz + 0.5;
        let u = ((wx - prevX) * vx + (wz - prevZ) * vz) / len2;
        u = Math.max(0, Math.min(1, u));
        const d = Math.hypot(wx - (prevX + vx * u), wz - (prevZ + vz * u));
        if (d <= halfWidth + RIVER_BANK) putCell(gx, gz, d);
      }
    }
    prevX = x; prevZ = z;
  }
  return { cells, halfWidth, length };
}

function riverCellsForRegion(noise, rx, rz, cache) {
  const key = `${rx},${rz}`;
  if (cache.has(key)) return cache.get(key);
  const cells = riverForRegion(noise, rx, rz)?.cells || null;
  cache.set(key, cells);
  // Кэш ограничен: исследование мира не должно бесконечно накапливать карты.
  if (cache.size > 512) {
    const first = cache.keys().next().value;
    cache.delete(first);
  }
  return cells;
}

// Возвращает Map(localKey -> 'lava' | 'bank') для чанка (ox, oz).
export function lavaRiverCellsForChunk(noise, ox, oz, cache = new Map()) {
  const out = new Map();
  const rx0 = Math.floor((ox - RIVER_MAX_LENGTH) / RIVER_REGION);
  const rx1 = Math.floor((ox + CHUNK_SIZE + RIVER_MAX_LENGTH) / RIVER_REGION);
  const rz0 = Math.floor((oz - RIVER_MAX_LENGTH) / RIVER_REGION);
  const rz1 = Math.floor((oz + CHUNK_SIZE + RIVER_MAX_LENGTH) / RIVER_REGION);
  for (let rz = rz0; rz <= rz1; rz++) {
    for (let rx = rx0; rx <= rx1; rx++) {
      const cells = riverCellsForRegion(noise, rx, rz, cache);
      if (!cells) continue;
      for (const [key, kind] of cells) {
        const c = key.indexOf(',');
        const gx = +key.slice(0, c), gz = +key.slice(c + 1);
        const lx = gx - ox, lz = gz - oz;
        if (lx < 0 || lx >= CHUNK_SIZE || lz < 0 || lz >= CHUNK_SIZE) continue;
        const old = out.get(`${lx},${lz}`);
        if (old === 'lava') continue;
        if (kind === 'bank' && old === 'lava') continue;
        out.set(`${lx},${lz}`, kind);
      }
    }
  }
  return out;
}
