// Компьютер: разбор команд, координаты и последовательный запуск программы.
// Модуль не зависит от DOM и Three.js — main.js только подключает его к миру
// и интерфейсу, а тесты проверяют раннер и парсеры напрямую.

import { B, BLOCKS } from './blocks.js?v=1310';
import { getDictionary } from './i18n.js?v=1310';
import { HEIGHT } from './world.js?v=1310';

export const MAX_PROGRAM_LINES = 64;
export const COMMAND_DELAY_MS = 200;
export const MAX_FILL_CELLS = 4096;

// Убирает пустые строки и ведущий слеш, но сохраняет команду как ввёл игрок
// (аргументы и регистр команд разбирает исполнитель).
export function cleanProgramLine(line) {
  return String(line ?? '').trim().replace(/^\/+/, '').trim();
}

export function normalizeProgram(lines) {
  if (!Array.isArray(lines)) return [];
  return lines
    .map(cleanProgramLine)
    .filter(Boolean)
    .slice(0, MAX_PROGRAM_LINES);
}

// {x}, {y}, {z} → координаты блока-Компьютера. Регистр букв не важен.
export function substituteVars(line, origin) {
  const o = origin || { x: 0, y: 0, z: 0 };
  return String(line ?? '').replace(/\{([xyz])\}/gi, (_, a) => {
    const k = a.toLowerCase();
    return String(Math.trunc(Number(o[k]) || 0));
  });
}

// Одна координата командной строки: число, «~» или «~N» относительно origin.
// Возвращает null для мусора, чтобы команда честно сообщила об ошибке.
export function parseCoordinate(token, origin, axis) {
  const s = String(token ?? '').trim().replace(',', '.');
  if (!s) return null;
  const base = Number(origin && origin[axis] || 0);
  if (s === '~') return base;
  if (s.startsWith('~')) {
    const delta = Number(s.slice(1));
    return Number.isFinite(delta) ? base + delta : null;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

let blockAliasCache = null;
function blockAliases() {
  if (blockAliasCache) return blockAliasCache;
  const map = new Map();
  const add = (key, id) => {
    const k = String(key ?? '').trim().toLowerCase();
    if (k && !map.has(k)) map.set(k, id);
  };
  for (const [key, id] of Object.entries(B)) {
    if (Number.isInteger(id) && (id === 0 || BLOCKS[id])) add(key, id);
  }
  add('air', 0); add('воздух', 0);
  const en = getDictionary('en');
  for (const [key, definition] of Object.entries(BLOCKS)) {
    const id = Number(key);
    if (!definition || (id !== 0 && !BLOCKS[id])) continue;
    add(definition.name, id);
    const translated = en[definition.name];
    if (translated) add(translated, id);
  }
  // Самые употребительные имена явно: даже если словарь EN поменяют, команды
  // /setblock и /fill не должны внезапно перестать понимать «камень»/«stone».
  add('камень', B.STONE); add('stone', B.STONE);
  add('земля', B.DIRT); add('dirt', B.DIRT);
  add('лава', B.LAVA); add('lava', B.LAVA);
  add('вода', B.WATER); add('water', B.WATER);
  add('компьютер', B.COMPUTER); add('computer', B.COMPUTER);
  blockAliasCache = map;
  return map;
}

export function resolveBlockId(token) {
  const raw = String(token ?? '').trim().toLowerCase().replace(/^minecraft:/, '');
  if (!raw) return null;
  if (/^\d+$/.test(raw)) {
    const id = Number(raw);
    return (id === 0 || (id > 0 && id < 256 && BLOCKS[id])) ? id : null;
  }
  const id = blockAliases().get(raw);
  return id === undefined ? null : id;
}

function parseBlockCoords(args, origin) {
  const x = parseCoordinate(args[0], origin, 'x');
  const y = parseCoordinate(args[1], origin, 'y');
  const z = parseCoordinate(args[2], origin, 'z');
  if (x === null || y === null || z === null) return { error: 'coords' };
  const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
  if (by < 0 || by >= HEIGHT) return { error: 'height' };
  return { x: bx, y: by, z: bz };
}

// /setblock <x> <y> <z> <блок>
export function parseSetBlock(args, origin) {
  if (!Array.isArray(args) || args.length !== 4) return { error: 'usage' };
  const p = parseBlockCoords(args, origin);
  if (p.error) return p;
  const id = resolveBlockId(args[3]);
  if (id === null) return { error: 'block' };
  return { x: p.x, y: p.y, z: p.z, id };
}

// /fill <x1> <y1> <z1> <x2> <y2> <z2> <блок>
export function parseFill(args, origin) {
  if (!Array.isArray(args) || args.length !== 7) return { error: 'usage' };
  const a = parseBlockCoords(args.slice(0, 3), origin);
  if (a.error) return a;
  const b = parseBlockCoords(args.slice(3, 6), origin);
  if (b.error) return b;
  const id = resolveBlockId(args[6]);
  if (id === null) return { error: 'block' };
  const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y), maxY = Math.max(a.y, b.y);
  const minZ = Math.min(a.z, b.z), maxZ = Math.max(a.z, b.z);
  const volume = (maxX - minX + 1) * (maxY - minY + 1) * (maxZ - minZ + 1);
  if (volume > MAX_FILL_CELLS) return { error: 'volume', volume, max: MAX_FILL_CELLS };
  return { minX, minY, minZ, maxX, maxY, maxZ, id, volume };
}

export function normalizeLifeArg(arg) {
  const a = String(arg ?? '').trim().toLowerCase();
  if (!a) return null;
  if (a === 'stop' || a === 'стоп') return 'stop';
  if (a === 'stop_all' || a === 'stop-all' || a === 'стоп_все' || a === 'всё' || a === 'все') return 'stop_all';
  if (a === 'play' || a === 'плей' || a === 'играть' || a === 'start') return 'play';
  return undefined;
}

// Разбор аргументов /reset:
//   []         → тот же сид
//   ['new']    → новый случайный сид
//   ['new', N] → заданный целочисленный сид
export function parseResetArgs(args, currentSeed, pickSeed = Math.random) {
  if (!Array.isArray(args) || !args.length) {
    return { mode: 'same', seed: Number(currentSeed) | 0 };
  }
  if (String(args[0]).toLowerCase() !== 'new') return { error: 'usage' };
  if (args.length === 1) {
    const picked = typeof pickSeed === 'function' ? pickSeed() : Math.floor(Math.random() * 999999999) + 1;
    return { mode: 'new_random', seed: Number(picked) | 0 };
  }
  if (args.length === 2 && /^-?\d+$/.test(String(args[1]))) {
    const n = Number(args[1]);
    if (Number.isSafeInteger(n) && n >= -2147483648 && n <= 2147483647) {
      return { mode: 'new_seed', seed: n | 0 };
    }
  }
  return { error: 'usage' };
}

// Последовательный запуск строк программы. execute может вернуть
// { ok: true, ... } / { ok: false, error } или бросить исключение. После
// успешной команды следующая запускается через delayMs; ошибка останавливает
// всю программу. Раннер не знает о мире и потому одинаково работает в игре и
// в тестах.
export class ProgramRunner {
  constructor({
    execute, delayMs = COMMAND_DELAY_MS,
    // Не передаём window.setTimeout как метод: в браузере вызов
    // this.setTimeoutFn(...) даёт «Illegal invocation». Обёртки сохраняют
    // правильный this и при этом позволяют подменить таймеры в тестах.
    setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
    clearTimeoutFn = (id) => clearTimeout(id),
  } = {}) {
    this.execute = execute;
    this.delayMs = Math.max(0, Number(delayMs) || 0);
    this.setTimeoutFn = setTimeoutFn;
    this.clearTimeoutFn = clearTimeoutFn;
    this._running = false;
    this._timer = null;
    this._lines = [];
    this._origin = { x: 0, y: 0, z: 0 };
    this._index = 0;
    this._onEvent = null;
    this._stopping = false;
  }

  get running() { return this._running; }

  start(lines, origin, { onEvent } = {}) {
    if (this._running) return { ok: false, error: 'busy' };
    const nonEmpty = (Array.isArray(lines) ? lines : []).filter((l) => cleanProgramLine(l));
    if (!nonEmpty.length) return { ok: false, error: 'empty' };
    if (nonEmpty.length > MAX_PROGRAM_LINES) return { ok: false, error: 'too_many' };
    this._lines = nonEmpty.map(cleanProgramLine);
    this._origin = { x: Number(origin?.x) || 0, y: Number(origin?.y) || 0, z: Number(origin?.z) || 0 };
    this._index = 0;
    this._onEvent = typeof onEvent === 'function' ? onEvent : null;
    this._timer = null;
    this._stopping = false;
    this._running = true;
    this._emit({ type: 'start', count: this._lines.length });
    this._next();
    return { ok: true, count: this._lines.length };
  }

  _emit(ev) {
    if (!this._onEvent) return;
    try { this._onEvent(ev); } catch { /* интерфейс не должен ломать запуск */ }
  }

  _finish(reason, error = null) {
    if (!this._running) return;
    this._running = false;
    if (this._timer !== null) {
      try { this.clearTimeoutFn(this._timer); } catch { /* ignore */ }
      this._timer = null;
    }
    this._emit({ type: 'end', reason, error, count: this._lines.length });
  }

  _next() {
    if (!this._running || this._stopping) return;
    if (this._index >= this._lines.length) { this._finish('done'); return; }
    const index = this._index++;
    const raw = this._lines[index];
    let result;
    try {
      result = this.execute(substituteVars(raw, this._origin), { origin: { ...this._origin }, index, raw });
    } catch (err) {
      this._emit({ type: 'result', index, line: raw, ok: false, error: String(err?.message || err) });
      this._finish('error', String(err?.message || err));
      return;
    }
    if (result && typeof result.then === 'function') {
      result.then((r) => this._afterResult(index, raw, r), (err) => this._afterResult(index, raw, { ok: false, error: String(err?.message || err) }));
      return;
    }
    this._afterResult(index, raw, result);
  }

  _afterResult(index, raw, result) {
    if (!this._running || this._stopping) return;
    const ok = !(result === false || (result && result.ok === false));
    if (!ok) {
      const error = (result && result.error) || 'error';
      this._emit({ type: 'result', index, line: raw, ok: false, result, error });
      this._finish('error', error);
      return;
    }
    this._emit({ type: 'result', index, line: raw, ok: true, result });
    if (this._index >= this._lines.length) { this._finish('done'); return; }
    this._timer = this.setTimeoutFn(() => { this._timer = null; this._next(); }, this.delayMs);
  }

  // Останавливает программу и сообщает причину (например, reset — после
  // подтверждения страница всё равно перезагрузится).
  stop(reason = 'cancelled') {
    if (!this._running) return false;
    this._stopping = true;
    this._finish(reason);
    return true;
  }

  cancel() { return this.stop('cancelled'); }
}
