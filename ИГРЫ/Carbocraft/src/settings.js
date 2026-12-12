// Реестр настроек Carbocraft.
// Единственное место, где описано «что можно настроить»: имя, путь, диапазон,
// умолчание. UI не знает о деталях — он строит контролы из этого описания,
// а apply*() ниже применяет значения к реальным объектам движка.

// v2: поменялись умолчания прыжка (исправлен баг с невозможностью
// запрыгнуть на блок) — старые сохранённые настройки не должны их перебивать.
// v3: перебалансирован свет (экспозиция/насыщенность/интенсивности).
// v4: возвращён яркий «майнкрафтовский» характер: без filmic-тонмаппинга,
//     насыщенность выше, свет — как в исходной задумке.
export const SETTINGS_KEY = 'carbocraft2:settings:v4';

// Группы для вкладок в меню настроек.
export const GROUPS = [
  { id: 'graphics-color', title: 'Цвет и свет' },
  { id: 'graphics-quality', title: 'Качество' },
  { id: 'controls', title: 'Управление' },
  { id: 'interface', title: 'Интерфейс' },
];

// type: 'range' | 'toggle' | 'select'
// Каждый параметр: ключ -> описание. Значения хранятся плоско в одном объекте.
export const SETTINGS = {
  // ---------- Цвет и свет ----------
  // Характер картинки: ярко, сочно, контрастно — как в воксельных играх,
  // а не «реалистичный кино-градинг». Все ползунки доступны в меню.
  exposure:     { group: 'graphics-color', label: 'Экспозиция', type: 'range', min: 0.3, max: 3, step: 0.01, def: 0.75, hint: 'общая яркость кадра' },
  contrast:     { group: 'graphics-color', label: 'Контраст', type: 'range', min: 0.6, max: 2, step: 0.01, def: 1.08, hint: 'насколько различаются тёмное и светлое' },
  saturation:   { group: 'graphics-color', label: 'Насыщенность', type: 'range', min: 0, max: 2.5, step: 0.01, def: 1.5, hint: '0 — чёрно-белое' },
  vignette:     { group: 'graphics-color', label: 'Виньетка', type: 'range', min: 0, max: 1, step: 0.01, def: 0.16, hint: 'затемнение по краям экрана' },
  hemiIntensity:{ group: 'graphics-color', label: 'Полусферный свет', type: 'range', min: 0, max: 6, step: 0.05, def: 2.2, hint: 'мягкий свет неба и земли' },
  sunIntensity: { group: 'graphics-color', label: 'Солнце', type: 'range', min: 0, max: 8, step: 0.05, def: 2.6, hint: 'направленный свет, даёт тени' },
  ambientIntensity: { group: 'graphics-color', label: 'Общая засветка', type: 'range', min: 0, max: 4, step: 0.05, def: 0.7, hint: 'подсветка самых тёмных мест' },
  fogDensity:   { group: 'graphics-color', label: 'Плотность тумана', type: 'range', min: 0, max: 3, step: 0.01, def: 1, hint: '1 — как задумано, 0 — выключить' },

  // ---------- Качество ----------
  viewDistance: { group: 'graphics-quality', label: 'Дальность прорисовки', type: 'range', min: 2, max: 12, step: 1, def: 6, hint: 'радиус в чанках (16 блоков каждый)' },
  shadowMapSize:{ group: 'graphics-quality', label: 'Разрешение теней', type: 'select', def: 2048,
                  options: [{ value: 512, label: '512 — быстро' }, { value: 1024, label: '1024' }, { value: 2048, label: '2048 — по умолчанию' }, { value: 4096, label: '4096 — чётко' }] },
  // Половина стороны области теней.
  shadowRadius: { group: 'graphics-quality', label: 'Ширина тени', type: 'range', min: 16, max: 64, step: 4, def: 40, hint: 'половина стороны области, куда падают тени (в блоках)' },
  pixelRatio:   { group: 'graphics-quality', label: 'Масштаб пикселей', type: 'range', min: 0.5, max: 2, step: 0.05, def: 1.25, hint: 'сильнее всего влияет на FPS; 1.0 — самый быстрый' },
  shadowQuality:{ group: 'graphics-quality', label: 'Качество теней', type: 'select', def: 1,
                  options: [{ value: 0, label: 'Быстрое (резкие края)' }, { value: 1, label: 'Обычное — по умолчанию' }, { value: 2, label: 'Мягкое (дорого)' }] },
  shadowAutoUpdate: { group: 'graphics-quality', label: 'Обновлять тени каждый кадр', type: 'toggle', def: false, hint: 'выключено — тени пересчитываются только при движении, это заметно быстрее' },
  antialias:    { group: 'graphics-quality', label: 'Сглаживание', type: 'toggle', def: true, hint: 'включается после перезагрузки страницы' },
  frameBudgetMs: { group: 'graphics-quality', label: 'Время на чанки', type: 'range', min: 1, max: 16, step: 1, def: 6, hint: 'мс на построение чанков за кадр; меньше — плавнее, больше — быстрее грузится' },

  // ---------- Вода и свет ----------
  waterSim:     { group: 'graphics-quality', label: 'Симуляция воды', type: 'toggle', def: true, hint: 'вода течёт и высыхает; выключено — вода только статичная' },
  waterSpeed:   { group: 'graphics-quality', label: 'Скорость воды', type: 'range', min: 1, max: 8, step: 1, def: 4, hint: 'шагов симуляции в секунду; меньше — быстрее, но во сне' },
  lightSources: { group: 'graphics-color', label: 'Свет факелов', type: 'range', min: 0, max: 1, step: 0.05, def: 1, hint: 'насколько светят факелы и светокамень' },

  // ---------- Управление ----------
  fov:          { group: 'controls', label: 'Поле зрения', type: 'range', min: 50, max: 120, step: 1, def: 75, hint: 'угол обзора по вертикали' },
  mouseSensitivity: { group: 'controls', label: 'Чувствительность мыши', type: 'range', min: 0.2, max: 3, step: 0.05, def: 1 },
  invertY:      { group: 'controls', label: 'Инверсия мыши по вертикали', type: 'toggle', def: false },
  flySpeed:     { group: 'controls', label: 'Скорость полёта', type: 'range', min: 4, max: 40, step: 1, def: 14 },
  walkSpeed:    { group: 'controls', label: 'Скорость ходьбы', type: 'range', min: 2, max: 12, step: 0.25, def: 4.8 },
  jumpHeight:   { group: 'controls', label: 'Сила прыжка', type: 'range', min: 8.5, max: 14, step: 0.1, def: 9.5, hint: 'ниже 8.8 — на блок не запрыгнуть' },

  // ---------- Интерфейс ----------
  showHud:      { group: 'interface', label: 'Показывать FPS и координаты', type: 'toggle', def: true },
  hudScale:     { group: 'interface', label: 'Размер HUD', type: 'range', min: 0.7, max: 1.6, step: 0.05, def: 1 },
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
    const raw = localStorage.getItem(SETTINGS_KEY);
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
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export function resetSaved() {
  try { localStorage.removeItem(SETTINGS_KEY); } catch { /* ignore */ }
}
