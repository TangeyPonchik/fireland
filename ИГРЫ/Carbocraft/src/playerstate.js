// Состояние игрока, которое переживает перезагрузку страницы.
// Модуль не зависит от Three.js и DOM: main.js снимает снимок состояния,
// а реестр миров хранит его рядом с записью мира.

export const PLAYER_STATE_VERSION = 1;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function capturePlayerState({
  player, activeSlot = 0, hotbarSlots = [], timeOfDay = 0.25,
}) {
  return {
    v: PLAYER_STATE_VERSION,
    x: Number(player.pos.x),
    y: Number(player.pos.y),
    z: Number(player.pos.z),
    yaw: Number(player.yaw),
    pitch: Number(player.pitch),
    selectedSlot: activeSlot | 0,
    hotbar: hotbarSlots.slice(0, 9).map((n) => n | 0),
    timeOfDay: Number(timeOfDay),
    flying: !!player.flying,
  };
}

// Приводит сохранённое состояние к безопасному виду. Битые/старые поля
// заменяются переданными значениями по умолчанию, а не ломают запуск мира.
export function normalizePlayerState(raw, fallback = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const f = fallback || {};
  const x = isNum(raw.x) ? raw.x : f.x;
  const y = isNum(raw.y) ? raw.y : f.y;
  const z = isNum(raw.z) ? raw.z : f.z;
  if (![x, y, z].every(isNum)) return null;

  const yaw = isNum(raw.yaw) ? raw.yaw : (isNum(f.yaw) ? f.yaw : 0);
  const pitch = isNum(raw.pitch) ? raw.pitch : (isNum(f.pitch) ? f.pitch : 0);
  const hotbar = Array.isArray(raw.hotbar)
    ? raw.hotbar.slice(0, 9).map((n) => (Number.isFinite(Number(n)) ? Number(n) | 0 : null))
    : null;
  const t = isNum(raw.timeOfDay) ? raw.timeOfDay : (isNum(f.timeOfDay) ? f.timeOfDay : 0.25);
  let wrappedTime = t % 1;
  if (wrappedTime < 0) wrappedTime += 1;

  return {
    v: PLAYER_STATE_VERSION,
    x, y: clamp(y, -32, 512), z,
    yaw,
    pitch: clamp(pitch, -1.55, 1.55),
    selectedSlot: clamp(Number.isFinite(Number(raw.selectedSlot))
      ? Number(raw.selectedSlot) | 0
      : (f.selectedSlot | 0), 0, 8),
    // null в элементе означает «взять блок по умолчанию для этого слота».
    hotbar: hotbar ? hotbar.map((n) => (n === null ? null : n)) : null,
    timeOfDay: wrappedTime,
    flying: typeof raw.flying === 'boolean' ? raw.flying : !!f.flying,
  };
}

export function applyPlayerState(raw, {
  player, timeOfDaySetter, hotbarSetter, activeSlotSetter, validBlockId = () => true,
  fallback = {},
}) {
  const s = normalizePlayerState(raw, fallback);
  if (!s) return null;

  player.setPosition(s.x, s.y, s.z);
  player.yaw = s.yaw;
  player.pitch = s.pitch;
  player.flying = s.flying;
  player.vel.set(0, 0, 0);

  if (typeof hotbarSetter === 'function' && Array.isArray(s.hotbar)) {
    hotbarSetter(s.hotbar.map((n) => (n !== null && validBlockId(n) ? n : null)));
  }
  if (typeof activeSlotSetter === 'function') activeSlotSetter(s.selectedSlot);
  if (typeof timeOfDaySetter === 'function') timeOfDaySetter(s.timeOfDay);
  return s;
}

// Позиция пригодна для восстановления, только если чанк уже загружен и
// игрок не окажется внутри монолитного блока. Иначе используем спавн.
export function isSafePlayerPosition(world, x, y, z, isSolid) {
  if (![x, y, z].every(isNum)) return false;
  const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
  if (!world.getChunk(cx, cz)) return false;
  if (y < 1 || y > 94) return false;
  const feet = world.blockAt(Math.floor(x), Math.floor(y + 0.1), Math.floor(z));
  const head = world.blockAt(Math.floor(x), Math.floor(y + 1.1), Math.floor(z));
  return !isSolid(feet) && !isSolid(head);
}
