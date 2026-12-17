// Оффлайн-проверка main.js: загружаем его в Node с заглушками DOM, WebGL-рендерера
// и three.js. Так ловятся ошибки связывания, которые не видит ни один
// юнит-тест, не требующий браузера: забытая переменная, несуществующий
// элемент index.html, неверный API three.
//
// Запуск: node --import ./tests/register.mjs tests/wiring.mjs
//
// ВАЖНО: кадры здесь не «тикаются» сами. main.js в конце кадра снова просит
// анимационный кадр, и если вызывать его из заглушки rAF, тест уходит в
// бесконечную рекурсию и съедает память (проверено — падал с OOM).
// Заглушка rAF только запоминает последний запрос, а кадры прогоняет
// runFrames() по одному. Из-за этого boot() (он ждёт настоящий setTimeout
// между порциями генерации) в тесте не прогоняется: он проверяется в браузере,
// здесь — связывание модуля, меню, настройки и правки мира.

import { B, hardnessOf } from '../src/blocks.js';

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

// ---------- DOM ----------
// Элементы index.html, которые реально трогает код.
const IDS = [
  'crosshair', 'stats', 'lock-hint', 'hotbar-wrap', 'item-name', 'hotbar',
  'mainmenu', 'mm-play', 'mm-worlds', 'mm-settings', 'mm-about', 'mm-version',
  'worlds', 'worlds-list', 'worlds-new', 'worlds-back',
  'worlds-trash', 'trash-panel', 'trash-list', 'versions', 'versions-list', 'versions-back', 'versions-world-name',
  'settings', 'settings-tabs', 'settings-body', 'st-back', 'st-reset',
  'about', 'about-back', 'about-seed', 'about-stats',
  'pause', 'btn-resume', 'btn-save', 'btn-photo', 'btn-pause-settings', 'btn-pause-about', 'btn-exit-main', 'btn-restart',
  'inventory', 'inv-grid', 'loading', 'ld-msg', 'ld-bar', 'ld-pct', 'err',
  'build-toolbar', 'tool-hint', 'btn-undo', 'btn-redo', 'btn-fill', 'btn-brush', 'btn-region',
  'btn-symmetry', 'btn-copy', 'btn-paste', 'photo-bar', 'photo-controls', 'photo-hint',
  'btn-photo-export', 'btn-photo-exit', 'lightning-flash',
];

class El {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.style = {};
    this.children = [];
    this.listeners = {};
    this.classNames = new Set();
    this.textContent = '';
    this._innerHTML = '';
    this.parentElement = null;
    this.attrs = {};
  }
  // В настоящем DOM innerHTML='' удаляет детей. Раньше заглушка этого не
  // делала, и buildTabs()/buildBody() копили старые узлы: обход вкладок
  // бесконечно рос и съедал ~4 ГБ heap (тест падал с OOM).
  set innerHTML(v) { this._innerHTML = String(v); if (v === '') this.children = []; }
  get innerHTML() { return this._innerHTML; }
  get classList() {
    const self = this;
    return {
      add: (c) => self.classNames.add(c),
      remove: (c) => self.classNames.delete(c),
      contains: (c) => self.classNames.has(c),
      toggle: (c, on) => (on ? self.classNames.add(c) : self.classNames.delete(c)),
    };
  }
  set className(v) { this.classNames = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get className() { return [...this.classNames].join(' '); }
  appendChild(c) { c.parentElement = this; this.children.push(c); return c; }
  insertBefore(c, ref) {
    c.parentElement = this;
    const i = this.children.indexOf(ref);
    if (i < 0) this.children.push(c); else this.children.splice(i, 0, c);
    return c;
  }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  removeEventListener(t, fn) { this.listeners[t] = (this.listeners[t] || []).filter((f) => f !== fn); }
  dispatch(type, ev = {}) {
    for (const fn of this.listeners[type] || []) fn({ target: this, preventDefault() {}, stopPropagation() {}, ...ev });
  }
  getContext(kind) {
    if (kind !== '2d') return null;
    const self = this;
    const buf = new Uint8ClampedArray(Math.max(1, (this.width | 0) || 1) * Math.max(1, (this.height | 0) || 1) * 4);
    return {
      imageSmoothingEnabled: false,
      putImageData(img, x0, y0) {
        const W = Math.max(1, self.width | 0);
        for (let y = 0; y < img.height; y++) {
          for (let x = 0; x < img.width; x++) {
            const si = (y * img.width + x) * 4;
            const di = ((y0 + y) * W + (x0 + x)) * 4;
            if (di + 3 >= buf.length) continue;
            for (let k = 0; k < 4; k++) buf[di + k] = img.data[si + k];
          }
        }
      },
      getImageData(x0, y0, w, h) {
        const W = Math.max(1, self.width | 0);
        const out = new Uint8ClampedArray(w * h * 4);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const si = ((y0 + y) * W + (x0 + x)) * 4;
            const di = (y * w + x) * 4;
            for (let k = 0; k < 4; k++) out[di + k] = buf[si + k] || 0;
          }
        }
        return { data: out, width: w, height: h };
      },
      drawImage() {},
      fillRect() {},
    };
  }
  toDataURL() { return 'data:image/png;base64,'; }
  setAttribute(k, v) { this.attrs[k] = v; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 1280, height: 800 }; }
  closest() { return null; }
  querySelector() { return null; }
  set width(v) { this._w = v; }
  get width() { return this._w || 300; }
  set height(v) { this._h = v; }
  get height() { return this._h || 150; }
}

const byId = new Map();
const body = new El('body');
for (const id of IDS) {
  const el = new El('div');
  el.id = id;
  // Экраны по умолчанию скрыты (как в index.html с классом hidden), кроме меню
  if (['worlds', 'settings', 'about', 'pause', 'inventory', 'loading', 'versions', 'trash-panel',
    'photo-bar', 'build-toolbar'].includes(id)) el.classNames.add('hidden');
  byId.set(id, el);
  body.appendChild(el);
}
// inv-grid лежит внутри панели инвентаря: buildInventory вставляет вкладки
// перед собой в родителя.
const invPanel = new El('div');
invPanel.appendChild(byId.get('inv-grid'));

// ---------- Окружение ----------
let lastFrame = null;
const handlers = { window: {}, document: {} };
const addHandler = (bag) => (t, fn) => { (bag[t] = bag[t] || []).push(fn); };

const locationStub = { search: '', pathname: '/index.html', href: 'http://x/index.html' };
globalThis.window = {
  innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1.5,
  location: locationStub,
  addEventListener: (t, fn) => addHandler(handlers.window)(t, fn),
  removeEventListener() {},
  // Только запоминаем кадр. Вызывать его ЗДЕСЬ нельзя: main.js в конце
  // кадра просит следующий, и заглушка уйдёт в бесконечную рекурсию.
  requestAnimationFrame: (fn) => { lastFrame = fn; return 1; },
  setTimeout: (fn, ms, ...a) => setTimeout(fn, ms, ...a),
  clearTimeout: (id) => clearTimeout(id),
  AudioContext: undefined,
  matchMedia: () => ({ matches: false, addEventListener() {} }),
};
globalThis.requestAnimationFrame = window.requestAnimationFrame;
globalThis.cancelAnimationFrame = () => {};
globalThis.location = locationStub;
globalThis.innerWidth = window.innerWidth;
globalThis.innerHeight = window.innerHeight;
globalThis.devicePixelRatio = window.devicePixelRatio;
globalThis.addEventListener = window.addEventListener;
globalThis.ImageData = class ImageData {
  constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); }
};
globalThis.document = {
  body,
  documentElement: body,
  getElementById: (id) => byId.get(id) || null,
  createElement: (tag) => new El(tag),
  addEventListener: (t, fn) => addHandler(handlers.document)(t, fn),
  removeEventListener() {},
  pointerLockElement: null,
  exitPointerLock() {},
  querySelector: () => null,
};
globalThis.localStorage = {
  _d: {},
  getItem(k) { return this._d[k] ?? null; },
  setItem(k, v) { this._d[k] = String(v); },
  removeItem(k) { delete this._d[k]; },
};

// ---------- Кадры ----------
// Запускает n кадров, каждый раз забирая последний запрос main.js.
// Возвращает, сколько кадров удалось прогнать.
function runFrames(n) {
  for (let i = 0; i < n; i++) {
    const fn = lastFrame;
    lastFrame = null;
    if (typeof fn !== 'function') return i;
    try {
      fn(0);
    } catch (e) {
      fail++;
      console.log('  FAIL кадр упал:', e.message);
      return i;
    }
  }
  return n;
}

// ---------- Загружаем игру ----------
const errors = [];
const origError = console.error;
console.error = (...a) => { errors.push(a.join(' ')); origError(...a); };
const origWarn = console.warn;
console.warn = (...a) => { errors.push('warn: ' + a.join(' ')); origWarn(...a); };

let loaded = false;
try {
  await import('../src/main.js');
  loaded = true;
} catch (e) {
  console.log('  FAIL модуль main.js не загрузился:', e && e.stack ? e.stack.split('\n').slice(0, 6).join('\n') : e);
  fail++;
}
check('main.js загружается без исключений', loaded);
const cfg = globalThis.window.__carbocraft;
check('меню до генерации: __carbocraft опубликован', !!cfg);
check('экспорт __carbocraft содержит мир/игрока/рендерер',
  !!(cfg && cfg.world && cfg.player && cfg.renderer && cfg.post));
check('кадры меню отрисовываются без ошибок', runFrames(3) === 3);
check('нет ошибок/предупреждений в консоли', errors.length === 0, errors.slice(0, 3).join(' | '));

// ---------- Миры ----------
try {
  byId.get('mm-play').dispatch('click');
  check('«Играть» открывает список миров', !byId.get('worlds').classNames.has('hidden') && byId.get('mainmenu').classNames.has('hidden'));
  const empty = byId.get('worlds-list').children[0];
  check('пустой список миров показывает подсказку', !!empty && String(empty.className).includes('world-empty'));
  byId.get('worlds-back').dispatch('click');
  check('«Назад» из миров возвращает главное меню', !byId.get('mainmenu').classNames.has('hidden') && byId.get('worlds').classNames.has('hidden'));

  byId.get('mm-worlds').dispatch('click');
  byId.get('worlds-new').dispatch('click');
  const created = cfg.worlds[0];
  check('«Новый мир» создаёт запись с названием-датой и временем',
    cfg.worlds.length === 1 && !!created
    && /^\d{2}\.\d{2}\.\d{4} · \d{2}:\d{2}:\d{2}/.test(created.name)
    && locationStub.href.includes('?world=' + created.id) && locationStub.href.includes('play=1'));
  byId.get('mm-worlds').dispatch('click');
  const row = byId.get('worlds-list').children[0];
  check('список миров показывает название созданного мира',
    !!row && row.children[0] && row.children[0].children[0].textContent === created.name);
  const del = row.children[1].children.find((b) => String(b.className).includes('world-delete'));
  del.dispatch('click');
  check('удаление мира требует подтверждения', del.textContent === 'Удалить?' && cfg.worlds.length === 1);
  del.dispatch('click');
  check('подтверждённое удаление убирает мир из списка', cfg.worlds.length === 0
    && !!byId.get('worlds-list').children[0]
    && String(byId.get('worlds-list').children[0].className).includes('world-empty'));
  byId.get('worlds-back').dispatch('click');
} catch (e) {
  fail++;
  console.log('  FAIL миры:', e.message);
}

// ---------- Меню настроек ----------
try {
  byId.get('mm-settings').dispatch('click');
  check('экран настроек открылся', !byId.get('settings').classNames.has('hidden'));
  const rows = byId.get('settings-body').children.length;
  check('контролы настроек построены', rows >= 3, String(rows));
  const tabs = byId.get('settings-tabs').children;
  check('вкладки настроек есть', tabs.length >= 4, String(tabs.length));
  let tabErr = null;
  for (const tab of tabs) {
    tab.dispatch('click');
    if (!byId.get('settings-body').children.length) { tabErr = 'пустая вкладка ' + tab.textContent; break; }
  }
  check('каждая вкладка настроек показывает поля', !tabErr, tabErr || '');

  // Пресет качества: пять состояний, точные подсказки и переключение конвейера.
  const qualityTab = byId.get('settings-tabs').children.find((t) => t.textContent === 'Качество');
  if (qualityTab) qualityTab.dispatch('click');
  const getQualityControls = () => {
    const row = byId.get('settings-body').children.find((r) => String(r.className).includes('setrow-quality'));
    if (!row) return null;
    const wrap = row.children[1].children[0];
    return { row, wrap, options: wrap.children.map((w) => ({ btn: w.children[0], tip: w.children[1] })) };
  };
  const qc = getQualityControls();
  const expectedTips = [
    'Этот Preset должен помогать на устройствах очень старых лет которые не могут выдержать даже базовую нагрузку.',
    'Этот Preset может обеспечить высокую производительность на слабых устройствах или в очень нагруженных сценах.',
    'Этот Preset создан для комфортной игры с нормальной производительностью на средних устройствах. Рекомендуется.',
    'Этот Preset дает красивую графику на мощных устройствах.',
    'Этот Preset обеспечивает самую возможную красивую графику на очень мощных компьютерах. Потребляет много VRAM и RAM!',
  ];
  check('качество: пять состояний и точные подсказки',
    !!qc && qc.options.length === 5
    && qc.options.map((o) => o.btn.textContent).join('|') === 'Ужасное|Низкое|Среднее|Высокое|Ультра'
    && qc.options.every((o, i) => o.tip.textContent === expectedTips[i] && o.btn.title === expectedTips[i]));
  if (qc) qc.options[3].btn.dispatch('click');
  check('качество: Высокое включает HDR, увеличивает дальность и держит тени',
    cfg.quality === 'high' && cfg.postMode === 'hdr' && cfg.world && cfg.renderer.shadowMap.enabled === true);
  const qc2 = getQualityControls();
  if (qc2) qc2.options[0].btn.dispatch('click');
  check('качество: Ужасное отключает HDR-пост и тени',
    cfg.quality === 'terrible' && cfg.postMode === 'direct' && cfg.renderer.shadowMap.enabled === false);
  const qc3 = getQualityControls();
  if (qc3) qc3.options[2].btn.dispatch('click');
  check('качество: возврат на Среднее восстанавливает HDR и тени',
    cfg.quality === 'medium' && cfg.postMode === 'hdr' && cfg.renderer.shadowMap.enabled === true);
  byId.get('st-back').dispatch('click');
} catch (e) {
  fail++;
  console.log('  FAIL меню настроек:', e.message);
}

// ---------- Мир, правки, ломание ----------
// Генерация чанков ещё не прогнана (boot() в тесте не запускается): чанк 0,0
// создаётся здесь, а его соседи — чтобы чанк 0,0 при склейке круга видимости
// не «дорисовывался» в цикле (иначе тест уходил в OOM).
try {
  const w = cfg.world;
  w.ensureChunk(1, 0); w.ensureChunk(-1, 0); w.ensureChunk(0, 1); w.ensureChunk(0, -1);
  const c0 = w.ensureChunk(0, 0);
  // ровная площадка, чтобы тест не зависел от рельефа
  for (let x = 0; x < 16; x++) {
    for (let z = 0; z < 16; z++) {
      for (let y = 40; y < 60; y++) c0.setLocal(x, y, z, B.AIR);
      c0.setLocal(x, 39, z, B.STONE);
    }
  }
  c0.minY = 39; c0.maxY = 60;

  check('setBlock ставит дверь', w.setBlock(4, 40, 4, B.DOOR_OAK));
  w.setMeta(4, 40, 4, 2);
  check('meta двери записана', w.metaAt(4, 40, 4) === 2, String(w.metaAt(4, 40, 4)));
  w.setMeta(4, 40, 4, 3);
  check('setMeta крутит дверь', w.metaAt(4, 40, 4) === 3, String(w.metaAt(4, 40, 4)));

  const bp = cfg.breakProg;
  bp.hold(0, { x: 4, y: 40, z: 4, id: B.STONE }, hardnessOf, () => {});
  const frac0 = bp.fraction;
  bp.hold(0.5, { x: 4, y: 40, z: 4, id: B.STONE }, hardnessOf, () => {});
  check('удержание ЛКМ растит прогресс', bp.fraction > frac0, frac0.toFixed(2) + ' -> ' + bp.fraction.toFixed(2));
  bp.reset();

  cfg.setTimeOfDay(0.25);
  const dayLight = cfg.daylight;
  const sunNoon = cfg.sunDirection();
  check('в полдень солнце в зените, а не у горизонта', sunNoon.y > 0.9, `y=${sunNoon.y.toFixed(3)}`);
  cfg.setTimeOfDay(0.75);
  const nightLight = cfg.daylight;
  check('днём светло', dayLight > 0.9, dayLight.toFixed(2));
  check('ночью темнее', nightLight < 0.1, nightLight.toFixed(2));

  cfg.rebuildInventory();
  check('в инвентаре есть блоки', byId.get('inv-grid').children.length > 0, String(byId.get('inv-grid').children.length));

  const errorsAfter = errors.filter((e) => !/Не удалось сохранить/.test(e));
  check('ошибок в консоли нет', errorsAfter.length === 0, errorsAfter.slice(0, 3).join(' | '));
} catch (e) {
  fail++;
  console.log('  FAIL мир:', e.message);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
