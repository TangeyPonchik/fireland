// Реестр настроек Carbocraft.
// Единственное место, где описано «что можно настроить»: имя, путь, диапазон,
// умолчание. UI не знает о деталях — он строит контролы из этого описания,
// а apply*() в main.js применяет значения к реальным объектам движка.

import { storage } from './storage.js?v=1310';

// v5: переделан свет и цвет (HDR + bloom, факелы тёплые точечные), добавлен
//     день/ночь и масштаб картинки. Ключ намеренно не менялся в v1.2.1:
//     новые поля качества имеют безопасные значения по умолчанию, поэтому
//     сохранённые настройки игроков продолжают работать.
export const SETTINGS_KEY = 'carbocraft3:settings:v5';
export const GAME_VERSION = 'v1.3.1: Hot World';

// Пять пресетов качества. profile — связанные параметры, которые пресет
// выставляет при выборе; после этого их снова можно менять вручную.
// effects — ступени визуального конвейера (их нельзя получить простым
// ползунком): они включают улучшения только для «Высокого» и «Ультра».
export const QUALITY_PRESETS = [
  {
    value: 'terrible', label: 'Ужасное',
    tip: 'Самый лёгкий режим для очень старых устройств: без HDR, теней и постобработки.',
    profile: { viewDistance: 2, shadowMapSize: 512, shadowRadius: 24, pixelRatio: 0.5, sharpMode: 2, shadowQuality: 0, shadowAutoUpdate: false, frameBudgetMs: 2 },
    effects: { mode: 'direct', bloomIterations: 0, aoStrength: 0, aoRadius: 0, skyDetail: 0, sharpen: 0, grain: 0, shadows: false },
  },
  {
    value: 'low', label: 'Низкое',
    tip: 'Для слабых устройств и нагруженных сцен: простое освещение и небольшая дальность.',
    profile: { viewDistance: 4, shadowMapSize: 1024, shadowRadius: 32, pixelRatio: 0.7, sharpMode: 2, shadowQuality: 0, shadowAutoUpdate: false, frameBudgetMs: 3 },
    effects: { mode: 'direct', bloomIterations: 0, aoStrength: 0, aoRadius: 0, skyDetail: 0, sharpen: 0, grain: 0, shadows: true },
  },
  {
    value: 'medium', label: 'Среднее',
    tip: 'Комфортная игра на средних устройствах: HDR, тени и сбалансированная дальность. Рекомендуется.',
    profile: { viewDistance: 6, shadowMapSize: 2048, shadowRadius: 40, pixelRatio: 1, sharpMode: 2, shadowQuality: 1, shadowAutoUpdate: false, frameBudgetMs: 5 },
    effects: { mode: 'hdr', bloomIterations: 1, aoStrength: 0, aoRadius: 0, skyDetail: 0, sharpen: 0, grain: 0, shadows: true },
  },
  {
    value: 'high', label: 'Высокое',
    tip: 'Красивая графика для мощных устройств: мягкие тени, SSAO и улучшенное небо.',
    profile: { viewDistance: 8, shadowMapSize: 2048, shadowRadius: 48, pixelRatio: 1.25, sharpMode: 2, shadowQuality: 2, shadowAutoUpdate: false, frameBudgetMs: 7 },
    effects: { mode: 'hdr', bloomIterations: 2, aoStrength: 0.58, aoRadius: 0.75, skyDetail: 1, sharpen: 0, grain: 0, shadows: true },
  },
  {
    value: 'ultra', label: 'Ультра',
    tip: 'Максимальное качество для очень мощных компьютеров: 4K-тени, плотное SSAO, резкость и зерно. Требует много VRAM и RAM.',
    profile: { viewDistance: 10, shadowMapSize: 4096, shadowRadius: 64, pixelRatio: 1.5, sharpMode: 2, shadowQuality: 2, shadowAutoUpdate: false, frameBudgetMs: 8 },
    effects: { mode: 'hdr', bloomIterations: 3, aoStrength: 0.78, aoRadius: 1.05, skyDetail: 2, sharpen: 0.18, grain: 0.015, shadows: true },
  },
];

export const QUALITY_BY_VALUE = Object.fromEntries(QUALITY_PRESETS.map((p) => [p.value, p]));
export const DEFAULT_QUALITY = 'medium';

export function qualityPreset(value) {
  return QUALITY_BY_VALUE[value] || QUALITY_BY_VALUE[DEFAULT_QUALITY];
}

// Выставляет связанные настройки выбранного пресета в values (мутирует объект).
export function applyQualityPreset(values, value) {
  const preset = qualityPreset(value);
  values.quality = preset.value;
  Object.assign(values, preset.profile);
  return values;
}

// Возвращает ступени постобработки/шейдеров для текущего пресета.
// FXAA доступен только в HDR-режиме и управляется тумблером «Сглаживание»;
// в прямом режиме («Ужасное»/«Низкое») работает аппаратный MSAA канваса.
export function effectsForQuality(value, antialias = true) {
  const preset = qualityPreset(value);
  return {
    ...preset.effects,
    quality: preset.value,
    fxaa: preset.effects.mode === 'hdr' && antialias !== false,
  };
}

// Группы для вкладок в меню настроек.
export const GROUPS = [
  { id: 'graphics-color', title: 'Цвет и свет' },
  { id: 'time', title: 'Время и погода' },
  { id: 'graphics-quality', title: 'Качество' },
  { id: 'controls', title: 'Управление' },
  { id: 'interface', title: 'Интерфейс' },
];

// type: 'range' | 'toggle' | 'select'
// Каждый параметр: ключ -> описание. Значения хранятся плоско в одном объекте.
export const SETTINGS = {
  // ---------- Цвет и свет ----------
  exposure:     { group: 'graphics-color', label: 'Экспозиция', type: 'range', min: 0.4, max: 2.5, step: 0.01, def: 1.15, hint: 'общая яркость кадра' },
  contrast:     { group: 'graphics-color', label: 'Контраст', type: 'range', min: 0.7, max: 1.6, step: 0.01, def: 1.06, hint: 'насколько различаются тёмное и светлое' },
  saturation:   { group: 'graphics-color', label: 'Насыщенность', type: 'range', min: 0.5, max: 2, step: 0.01, def: 1.18, hint: '0.5 — приглушённо, 2 — кислотно' },
  bloom:        { group: 'graphics-color', label: 'Свечение источников', type: 'range', min: 0, max: 1.5, step: 0.01, def: 0.55, hint: 'ореол вокруг факелов и светокамня' },
  vignette:     { group: 'graphics-color', label: 'Виньетка', type: 'range', min: 0, max: 1, step: 0.01, def: 0.13, hint: 'затемнение по краям экрана' },
  hemiIntensity:{ group: 'graphics-color', label: 'Свет неба', type: 'range', min: 0, max: 6, step: 0.05, def: 2.35, hint: 'мягкий свет неба и земли' },
  sunIntensity: { group: 'graphics-color', label: 'Солнце', type: 'range', min: 0, max: 8, step: 0.05, def: 2.7, hint: 'направленный свет, даёт тени' },
  ambientIntensity: { group: 'graphics-color', label: 'Общая засветка', type: 'range', min: 0, max: 4, step: 0.05, def: 0.55, hint: 'подсветка самых тёмных мест' },
  fogDensity:   { group: 'graphics-color', label: 'Плотность тумана', type: 'range', min: 0, max: 3, step: 0.01, def: 0.85, hint: '1 — как задумано, 0 — выключить' },
  lightSources: { group: 'graphics-color', label: 'Свет факелов', type: 'range', min: 0, max: 2, step: 0.05, def: 1, hint: 'яркость света факелов, светокамня, светильников, кристаллов и магмы' },

  // ---------- Время суток ----------
  dayNight:     { group: 'time', label: 'Смена дня и ночи', type: 'toggle', def: true, hint: 'ночью мир темнеет и видны факелы; спать можно в кровати ночью' },
  weatherEvents:{ group: 'time', label: 'Погодные события', type: 'toggle', def: true, hint: 'дождь, снег в зимнем биоме, гроза и утренний туман; выключено — только ясная погода без осадков' },
  dayLength:    { group: 'time', label: 'Длина суток, мин', type: 'range', min: 4, max: 60, step: 1, def: 20, hint: 'полный цикл день + ночь; 20 мин — как в Minecraft, 8 — «марафон в темноте»' },

  // ---------- Качество ----------
  quality:      { group: 'graphics-quality', label: 'Качество (может повлиять на производительность)', type: 'quality', def: DEFAULT_QUALITY },
  viewDistance: { group: 'graphics-quality', label: 'Дальность прорисовки', type: 'range', min: 2, max: 12, step: 1, def: 6, hint: 'радиус в чанках (16 блоков каждый)' },
  shadowMapSize:{ group: 'graphics-quality', label: 'Разрешение теней', type: 'select', def: 2048,
                  options: [{ value: 512, label: '512 — быстро' }, { value: 1024, label: '1024' }, { value: 2048, label: '2048 — по умолчанию' }, { value: 4096, label: '4096 — чётко' }] },
  // Половина стороны области теней.
  shadowRadius: { group: 'graphics-quality', label: 'Ширина тени', type: 'range', min: 16, max: 64, step: 4, def: 40, hint: 'половина стороны области, куда падают тени (в блоках)' },
  // Масштаб пикселей: 1.0 — рендер ровно в размере окна (чётче всего);
  // выше — суперсэмплинг (красивее и дороже). Браузерный DPR меньше 1
  // (например, Windows 110%) сильно мылит картинку — см. pixelRatioMode.
  pixelRatio:   { group: 'graphics-quality', label: 'Масштаб пикселей', type: 'range', min: 0.5, max: 2, step: 0.05, def: 1, hint: 'сильнее всего влияет на FPS; 1.0 — самый чёткий и быстрый' },
  sharpMode:    { group: 'graphics-quality', label: 'Чёткость при масштабе Windows', type: 'select', def: 2,
                  options: [{ value: 0, label: 'Как в браузере (может мылить)' }, { value: 1, label: 'Сглажено (DPR)' }, { value: 2, label: 'Резко (без мыла) — по умолчанию' }] },
  shadowQuality:{ group: 'graphics-quality', label: 'Качество теней', type: 'select', def: 1,
                  options: [{ value: 0, label: 'Быстрое (резкие края)' }, { value: 1, label: 'Обычное — по умолчанию' }, { value: 2, label: 'Мягкое (дорого)' }] },
  shadowAutoUpdate: { group: 'graphics-quality', label: 'Обновлять тени каждый кадр', type: 'toggle', def: false, hint: 'выключено — тени пересчитываются только при движении, это заметно быстрее' },
  antialias:    { group: 'graphics-quality', label: 'Сглаживание', type: 'toggle', def: true, hint: 'FXAA в HDR-режиме («Среднее» и выше); в «Ужасном/Низком» — аппаратное сглаживание' },
  frameBudgetMs: { group: 'graphics-quality', label: 'Время на чанки', type: 'range', min: 1, max: 16, step: 1, def: 5, hint: 'мс на построение чанков за кадр; меньше — плавнее, больше — быстрее грузится' },

  // ---------- Вода ----------
  waterSim:     { group: 'graphics-quality', label: 'Симуляция воды', type: 'toggle', def: true, hint: 'вода течёт и высыхает; выключено — вода только статичная' },
  waterSpeed:   { group: 'graphics-quality', label: 'Скорость воды', type: 'range', min: 1, max: 8, step: 1, def: 4, hint: 'шагов симуляции в секунду; меньше — быстрее, но грубее' },

  // ---------- Управление ----------
  fov:          { group: 'controls', label: 'Поле зрения', type: 'range', min: 50, max: 120, step: 1, def: 75, hint: 'угол обзора по вертикали' },
  mouseSensitivity: { group: 'controls', label: 'Чувствительность мыши', type: 'range', min: 0.2, max: 3, step: 0.05, def: 1 },
  invertY:      { group: 'controls', label: 'Инверсия мыши по вертикали', type: 'toggle', def: false },
  flySpeed:     { group: 'controls', label: 'Скорость полёта', type: 'range', min: 4, max: 40, step: 1, def: 14 },
  flyAccel:     { group: 'controls', label: 'Ускорение полёта', type: 'range', min: 1, max: 40, step: 1, def: 10, hint: 'как быстро полёт разгоняется и тормозит; больше — резче' },
  walkSpeed:    { group: 'controls', label: 'Скорость ходьбы', type: 'range', min: 2, max: 12, step: 0.25, def: 4.8 },
  jumpHeight:   { group: 'controls', label: 'Сила прыжка', type: 'range', min: 8.5, max: 14, step: 0.1, def: 9.5, hint: 'ниже 8.8 — на блок не запрыгнуть' },

  // ---------- Интерфейс ----------
  language:     { group: 'interface', label: 'Язык', type: 'select', def: 'ru',
                  options: [{ value: 'ru', label: 'Русский' }, { value: 'en', label: 'English' }, { value: 'zh', label: '中文' }, { value: 'hi', label: 'हिन्दी' }],
                  hint: 'язык меню, подсказок и названий блоков' },
  uiScale:      { group: 'interface', label: 'Масштаб интерфейса', type: 'range', min: 0.8, max: 1.5, step: 0.05, def: 1, hint: 'размер меню, панелей и HUD' },
  showHud:      { group: 'interface', label: 'Показывать FPS и координаты', type: 'toggle', def: true },
  hudScale:     { group: 'interface', label: 'Размер HUD', type: 'range', min: 0.7, max: 1.6, step: 0.05, def: 1 },
  hudContrast:  { group: 'interface', label: 'Контраст HUD', type: 'range', min: 0.5, max: 2, step: 0.05, def: 1, hint: 'фон, рамка и тень текста HUD; 2 — максимальный контраст' },
  colorblind:   { group: 'interface', label: 'Режим для дальтоников', type: 'select', def: 'off',
                  options: [{ value: 'off', label: 'Выкл' }, { value: 'protanopia', label: 'Протанопия (красный)' },
                    { value: 'deuteranopia', label: 'Дейтеранопия (зелёный)' }, { value: 'tritanopia', label: 'Тританопия (синий)' }],
                  hint: 'коррекция цвета мира и более контрастные метки интерфейса' },
  crosshairSize:{ group: 'interface', label: 'Размер прицела', type: 'range', min: 8, max: 40, step: 1, def: 18 },
  showItemName: { group: 'interface', label: 'Показывать название блока', type: 'toggle', def: true },
};

export function defaults() {
  const out = {};
  for (const [k, s] of Object.entries(SETTINGS)) out[k] = s.def;
  return out;
}

// Приводит одно значение к допустимому виду по описанию параметра.
function coerce(key, raw) {
  const s = SETTINGS[key];
  if (!s) return undefined;
  if (s.type === 'toggle') return !!raw;
  if (s.type === 'quality') return QUALITY_BY_VALUE[raw] ? raw : s.def;
  if (s.type === 'select') {
    const allowed = s.options.map(o => o.value);
    return allowed.includes(raw) ? raw : s.def;
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) return s.def;
  return Math.min(s.max, Math.max(s.min, n));
}

export function load() {
  const out = defaults();
  let saved = null;
  try {
    const raw = storage.getItem(SETTINGS_KEY);
    if (raw) saved = JSON.parse(raw);
  } catch { saved = null; }
  if (saved && typeof saved === 'object') {
    for (const key of Object.keys(SETTINGS)) {
      if (key in saved) {
        const v = coerce(key, saved[key]);
        if (v !== undefined) out[key] = v;
      }
    }
  }
  return out;
}

export function save(values) {
  try {
    const clean = {};
    for (const key of Object.keys(SETTINGS)) clean[key] = values[key];
    storage.setItem(SETTINGS_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export function resetSaved() {
  try { storage.removeItem(SETTINGS_KEY); } catch { /* ignore */ }
}
