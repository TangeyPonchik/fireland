/* =========================================================
   Кофейня «МОККО» — main.js
   Пиксельный симулятор бариста: спокойный темп, гости,
   пять станций, оценка по параметрам, магазин улучшений.
   Требует dop.js, подключённый ПЕРЕД этим файлом (window.DOP).
   ========================================================= */
(function () {
  'use strict';

  /* =========================================================
     0. УТИЛИТЫ
     ========================================================= */
  const D = window.DOP;
  const SFX = D.sfx;
  const FX = D.Floaters;

  function $(id) { return document.getElementById(id); }
  function setText(node, text) { if (node && node.textContent !== text) node.textContent = text; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function randInt(a, b) { return Math.floor(rand(a, b + 1)); }
  function pick(list) { return list[Math.floor(Math.random() * list.length)]; }
  function money(n) { return Math.round(n).toLocaleString('ru-RU').replace(/\u00a0/g, ' ') + ' ₽'; }
  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function weighted(list, key) {
    const k = key || 'w';
    let total = 0;
    for (const item of list) total += Math.max(0, item[k] || 0);
    let roll = Math.random() * total;
    for (const item of list) {
      roll -= Math.max(0, item[k] || 0);
      if (roll <= 0) return item;
    }
    return list[list.length - 1];
  }
  const NS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs) {
    const node = document.createElementNS(NS, tag);
    if (attrs) for (const key in attrs) node.setAttribute(key, attrs[key]);
    return node;
  }
  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function saveJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* приватный режим */ }
  }

  const DAY_SECONDS = 100;     // длительность смены — спокойный темп
  const PATIENCE_BASE = 30;    // базовое терпение гостя (было 24)
  const MAX_DAYS = 5;
  const SAVE_KEY = 'mokko-pixel-save-v1';
  const META_KEY = 'mokko-pixel-meta-v1';

  /* =========================================================
     1. ДАННЫЕ
     ========================================================= */
  const RECIPES = {
    espresso: {
      name: 'Эспрессо', icon: '☕', base: 45, heat: 7, foam: 0,
      coffee: [0.86, 0.94], milk: [0, 0.02], foamText: 'Без пены',
      sugar: 'optional', desc: 'Двойной шот. Коротко, горячо, без лишнего.',
    },
    classic: {
      name: 'Классика', icon: '☕', base: 70, heat: 8, foam: 0.12,
      coffee: [0.58, 0.7], milk: [0.2, 0.28], foamText: 'Тонкая пенка',
      sugar: 'optional', desc: 'Американо с каплей молока.',
    },
    latte: {
      name: 'Латте', icon: '🥛', base: 90, heat: 8, foam: 0.22, art: true,
      coffee: [0.3, 0.38], milk: [0.54, 0.62], foamText: 'Плотная пена',
      sugar: 'optional', desc: 'Молока много, пенка нежная.',
    },
    cappuccino: {
      name: 'Капучино', icon: '🍶', base: 80, heat: 8, foam: 0.55,
      coffee: [0.32, 0.4], milk: [0.42, 0.5], foamText: 'Воздушная шапка',
      sugar: 'optional', desc: 'Поровистое молоко и шапка-облако.',
    },
    flatwhite: {
      name: 'Флэт уайт', icon: '☁️', base: 85, heat: 8, foam: 0.15,
      coffee: [0.42, 0.5], milk: [0.4, 0.48], foamText: 'Микро-пена',
      sugar: 'optional', desc: 'Больше кофе, тоньше пена.',
    },
    raf: {
      name: 'Раф', icon: '🍰', base: 100, heat: 8, foam: 0.3,
      coffee: [0.25, 0.32], milk: [0.55, 0.62], foamText: 'Шёлковая пена',
      sugar: 'required', desc: 'Сливки и сахар, взбитые до бархата.',
    },
    mokko: {
      name: 'Мокко', icon: '🍫', base: 110, heat: 8, foam: 0.25, art: true, syrup: 'chol',
      coffee: [0.3, 0.38], milk: [0.44, 0.52], foamText: 'Пена + шоколад',
      sugar: 'required', desc: 'Шоколад внутри и снаружи.',
    },
    iced: {
      name: 'Айс-латте', icon: '🧊', base: 85, heat: 2, foam: 0, hot: false,
      coffee: [0.3, 0.4], milk: [0.5, 0.6], foamText: 'Без пены',
      sugar: 'optional', desc: 'Холодный шот на льду, залитый молоком.',
    },
    icecola: {
      name: 'Кола со льдом', icon: '🥤', base: 60, heat: 1, foam: 0, noCoffee: true, hot: false, syrup: 'cola',
      coffee: [0, 0], milk: [0, 0], foamText: 'Нет пены',
      sugar: 'off', desc: 'Да, в кофейне. Дети и жара не договариваются.',
    },
    affogato: {
      name: 'Аффогато', icon: '🍨', base: 100, heat: 6, foam: 0,
      coffee: [0.32, 0.42], milk: [0.32, 0.42], foamText: 'Холодная шапка',
      sugar: 'off', desc: 'Мороженое под горячим шотом.',
    },
    lavender: {
      name: 'Лавандовый раф', icon: '💜', base: 115, heat: 8, foam: 0.3,
      coffee: [0.22, 0.3], milk: [0.55, 0.64], foamText: 'Шёлковая пена',
      sugar: 'required', syrup: 'lav', desc: 'Нежные сливки с лавандой. Пахнет сном.',
    },
    caramel: {
      name: 'Карамельный флэт', icon: '🍮', base: 95, heat: 8, foam: 0.15,
      coffee: [0.4, 0.48], milk: [0.4, 0.48], foamText: 'Микро-пена',
      sugar: 'off', syrup: 'car', desc: 'Плотный шот и оттенок карамели.',
    },
    nutcapp: {
      name: 'Ореховый капучино', icon: '🌰', base: 90, heat: 8, foam: 0.55,
      coffee: [0.3, 0.38], milk: [0.4, 0.48], foamText: 'Воздушная шапка',
      sugar: 'optional', syrup: 'nut', desc: 'Ореховая нота поверх молочной шапки.',
    },
  };
  const RECIPE_ORDER = ['espresso', 'classic', 'latte', 'cappuccino', 'flatwhite', 'raf', 'mokko', 'iced', 'icecola', 'affogato', 'lavender', 'caramel', 'nutcapp'];

  const SYRUPS = {
    van: { label: 'Ваниль', icon: '🌼' },
    chol: { label: 'Шоколад', icon: '🍫' },
    car: { label: 'Карамель', icon: '🍯' },
    cola: { label: 'Кола', icon: '🥤' },
    lav: { label: 'Лаванда', icon: '💜' },
    nut: { label: 'Орех', icon: '🌰' },
  };

  const STATIONS = [
    { id: 'bean', label: 'Зерно', icon: '🍒' },
    { id: 'grind', label: 'Помол', icon: '⚙️' },
    { id: 'extract', label: 'Экстракция', icon: '💧' },
    { id: 'milk', label: 'Молоко', icon: '🥛' },
    { id: 'pour', label: 'Влить', icon: '🫗' },
    { id: 'ice', label: 'Холод', icon: '🧊' },
    { id: 'syrup', label: 'Сироп', icon: '🍯' },
    { id: 'drizzle', label: 'Глазурь', icon: '🍫' },
  ];

  const UPGRADES = [
    { id: 'machine', icon: '⚙️', name: 'Одна кнопка', desc: 'Помол и шот проходят сами. С 3-го уровня — и латте-арт.', cost: (l) => [420, 950, 1500][l], max: 3 },
    { id: 'audience', icon: '📣', name: 'Сарафанное радио', desc: 'Каждый уровень +8% к цене напитков.', cost: (l) => [280, 650, 1100][l], max: 3 },
    { id: 'patience', icon: '⏳', name: 'Вежливый сервис', desc: 'Гости ждут процентов на 20% дольше.', cost: (l) => [240, 560, 1000][l], max: 3 },
    { id: 'marketing', icon: '🪧', name: 'Вывеска', desc: 'Поток гостей растёт. И касса тоже.', cost: (l) => [300, 700, 1250][l], max: 3 },
    { id: 'tolerance', icon: '😌', name: 'Шеф-бариста', desc: 'Гости прощают промахи и дают больше чаевых.', cost: (l) => [320, 760, 1400][l], max: 3 },
    { id: 'barista2', icon: '🧑‍🍳', name: 'Второй бариста', desc: 'На кассе может ждать два гостя.', cost: () => 900, max: 1 },
    { id: 'thermo', icon: '🌡️', name: 'Термометр', desc: 'Гости ждут ещё немного дольше и прощают мелкие промахи.', cost: (l) => [350, 800][l], max: 2 },
    { id: 'neon', icon: '💡', name: 'Неоновая вывеска', desc: '+6% к цене за уровень и вечерний уют.', cost: (l) => [500, 1200][l], max: 2 },
    { id: 'grinder', icon: '⚡', name: 'Турбо-кофемолка', desc: 'Зелёная зона помола становится шире.', cost: (l) => [380, 900][l], max: 2 },
  ];

  /* =========================================================
     2. СОСТОЯНИЕ
     ========================================================= */
  const meta = Object.assign(
    { muted: false, bestScore: 0, lastAvg: 260, tutDone: false, regulars: {}, ach: null },
    loadJSON(META_KEY, {})
  );
  if (!meta.regulars) meta.regulars = {};
  if (!meta.ach) meta.ach = { unlocked: {}, counters: { exact: 0, art: 0, regulars: 0 } };
  if (!meta.ach.counters) meta.ach.counters = { exact: 0, art: 0, regulars: 0 };

  function freshState() {
    return {
      day: 1,
      money: 300,
      reputation: 0,
      records: [],
      recipeStats: {},
      dayGoal: null,
      lastGoals: [],
      upgrades: { machine: 0, audience: 0, patience: 0, marketing: 0, tolerance: 0, barista2: 0 },
    };
  }
  const state = freshState();

  const G = {
    phase: 'start',       // start | playing | dayend | gameover | winner
    paused: false,
    cup: null,
    customers: [],
    spawnTimer: 2,
    shiftT: 0,
    machine: null,
    activeStation: 'bean',
    used: new Set(),
    mixer: null,
    shift: null,
    totalScore: 0,
    lastTs: 0,
    cupSig: '',
    grindResolveT: 0,
    milkResolveT: 0,
    milkResult: null,
    statsOpen: false,
    tipTimer: 0,
    tutorial: null,
  };
  let rafId = 0;
  const el = {};

  const traffic = () => (0.7 + 0.15 * state.day + 0.16 * state.upgrades.marketing) * rand(0.92, 1.08);
  const patienceMult = () => 1 + 0.15 * state.upgrades.patience + 0.1 * (state.upgrades.thermo || 0);
  const priceMult = () => 1 + 0.08 * state.upgrades.audience + 0.06 * (state.upgrades.neon || 0);
  const maxCustomers = () => 1 + (state.upgrades.barista2 ? 1 : 0);
  const activeCustomer = () => G.customers.find((c) => !c.learned) || null;

  /* =========================================================
     3. КЭШ ЭЛЕМЕНТОВ
     ========================================================= */
  function cacheEls() {
    el.day = $('hud-day');
    el.clock = $('hud-clock');
    el.money = $('hud-money');
    el.repFill = $('rep-fill');
    el.repText = $('rep-text');
    el.weather = $('hud-weather');
    el.trafficEl = $('hud-traffic');
    el.counter = $('counter-slot');
    el.hint = $('bench-hint');

    el.ghost = $('cup-ghost');
    el.cup = $('cup-view');
    el.liq = $('cup-liquid');
    el.foam = $('cup-foam');
    el.steam = $('cup-steam');
    el.latteSvg = $('latte-view');
    el.latteDraw = $('latte-draw');
    el.latteLabel = $('latte-label');
    el.drizzleSvg = $('drizzle-view');
    el.drizzleDraw = $('drizzle-draw');
    el.icedSvg = $('iced-view');
    el.icedDraw = $('iced-draw');
    el.icedLabel = $('iced-label');
    el.bubbles = $('iced-bubbles');
    el.sugar = $('sugar-sticker');
    el.holder = $('cup-holder');
    el.track = $('progress-track');
    el.zone = $('progress-zone');
    el.fill = $('progress-fill');
    el.marker = $('progress-marker');
    el.plabel = $('progress-label');
    el.actions = $('actions');
    el.tags = $('cup-tags');
    el.stations = $('stations');
    el.serve = $('btn-serve');
    el.dump = $('btn-dump');
    el.art = $('art-btn');
    el.toasts = $('toasts');
    el.tip = $('tip-box');
    el.soundLabel = $('sound-label');
    el.upgrades = $('upgrade-list');
    el.records = $('records-list');
    el.recipeList = $('recipe-list');
    el.achList = $('ach-list');
    el.fx = $('fx-layer');
    el.steamLayer = $('steam-layer');
    el.screens = {
      start: $('screen-start'), dayend: $('screen-dayend'), gameover: $('screen-gameover'),
      winner: $('screen-winner'), stats: $('screen-stats'), menu: $('screen-menu'),
      mixer: $('screen-mixer'), drizzle: $('screen-drizzle'),
    };
    el.counterShelf = $('counter-shelf');
    el.cupStage = $('cup-stage');
    el.tut = $('tutorial');
    el.tutStep = $('tut-step');
    el.tutText = $('tut-text');
    el.tutIcon = $('tut-icon');
    el.tutNext = $('tut-next');
    el.tutSkip = $('tut-skip');
    el.tutShade = $('tut-shade');
  }

  /* =========================================================
     4. ГОСТИ
     ========================================================= */
  /* Постоянники: приходят снова, любят свой напиток и дают больше чаевых. */
  const REGULARS = [
    { id: 'nina', name: 'Тётя Нина', icon: '👵', fave: 'classic', line: 'Как всегда, {name}. Не подведи, милый.' },
    { id: 'timur', name: 'Тимур', icon: '💻', fave: 'flatwhite', line: 'Флэт уайт и тишина, пожалуйста.' },
    { id: 'legend', name: 'Бариста Легенда', icon: '🧔', fave: 'raf', line: 'Раф. И не разбавляй — я почувствую.' },
    { id: 'masya', name: 'Мася', icon: '🎧', fave: 'iced', line: 'Айс-латте! Лёд, много льда.' },
  ];


  const ACHIEVEMENTS = [
    { id: 'first5', icon: '⭐', name: 'Первая звезда', desc: 'Получи 5 звёзд хотя бы раз' },
    { id: 'streak5', icon: '🔥', name: 'Серия', desc: 'Пять хороших оценок подряд' },
    { id: 'art3', icon: '🎨', name: 'Художник', desc: 'Три заказа с латте-артом' },
    { id: 'special1', icon: '📦', name: 'Крупный заказ', desc: 'Отлично выполни особый заказ' },
    { id: 'regular3', icon: '🤝', name: 'Завсегдатай', desc: 'Обслужи одного постоянника 3 раза' },
    { id: 'exact5', icon: '🎯', name: 'Точность', desc: 'Пять идеально точных напитков' },
    { id: 'day5', icon: '🏁', name: 'Пять смен', desc: 'Доживи до конца пятой смены' },
    { id: 'money1000', icon: '💰', name: 'Тысяча', desc: 'Накопи 1 000 ₽ в кассе' },
  ];

  function loadAch() {
    if (!meta.ach) meta.ach = { unlocked: {}, counters: { exact: 0, art: 0, regulars: 0 } };
    if (!meta.ach.unlocked) meta.ach.unlocked = {};
    if (!meta.ach.counters) meta.ach.counters = { exact: 0, art: 0, regulars: 0 };
  }
  function saveAch() { saveJSON(META_KEY, meta); }

  function unlockAch(id) {
    loadAch();
    if (meta.ach.unlocked[id]) return;
    const def = ACHIEVEMENTS.find((a) => a.id === id);
    if (!def) return;
    meta.ach.unlocked[id] = Date.now();
    saveAch();
    SFX.coin();
    toast('🏆 Достижение: ' + def.name + '!', 'gold');
    if (G.statsOpen) renderStats();
  }

  function checkAchievements(ev) {
    loadAch();
    if (ev.rating === 5) unlockAch('first5');
    if (ev.art) { meta.ach.counters.art += 1; if (meta.ach.counters.art >= 3) unlockAch('art3'); }
    if (ev.exact) { meta.ach.counters.exact += 1; if (meta.ach.counters.exact >= 5) unlockAch('exact5'); }
    if (ev.special && ev.done) unlockAch('special1');
    if (ev.regular && ev.done) {
      meta.ach.counters.regulars += 1;
      if (meta.ach.counters.regulars >= 3) unlockAch('regular3');
    }
    saveAch();
    if (G.shift && G.shift.bestStreak >= 5) unlockAch('streak5');
    if (state.money >= 1000) unlockAch('money1000');
    if (state.day >= MAX_DAYS) unlockAch('day5');
  }

  function pickRegular() {
    if (Math.random() > 0.28) return null;
    const known = (meta.regulars || {});
    const cands = REGULARS.filter((r) => (known[r.id] || 0) > 0);
    if (cands.length && Math.random() < 0.75) return pick(cands);
    return pick(REGULARS);
  }

  function genCustomer() {
    const type = weighted(D.CUSTOMER_TYPES.map((t) => ({ ...t, w: t.weight })));
    const pool = [];
    RECIPE_ORDER.forEach((id) => {
      const r = RECIPES[id];
      if (r.noCoffee && state.day < 2) return;
      let w = 1;
      const stat = state.recipeStats[id];
      if (stat && stat.best > 0) w *= 1.3;
      if (id === 'cappuccino' || id === 'flatwhite') w *= state.day >= 2 ? 1 : 0.35;
      if (id === 'affogato') w *= state.day >= 3 ? 1.1 : 0.35;
      if (id === 'lavender' || id === 'caramel' || id === 'nutcapp') w *= state.day >= 2 ? 1 : 0;
      if (r.heat <= 2) w *= 1.05;
      pool.push({ id, w });
    });
    const regular = pickRegular();
    const recipe = regular ? RECIPES[regular.fave] : RECIPES[weighted(pool).id];
    const isSpecial = !regular && state.day >= 3 && Math.random() < 0.08;
    const span = (range, spread) => {
      if (range[1] <= 0) return range[0];
      return clamp(lerp(range[0], range[1], rand(0.3, 0.7)) + rand(-spread, spread), 0, 1);
    };

    let sugar;
    if (recipe.sugar === 'required') sugar = randInt(1, 2);
    else if (recipe.sugar === 'off') sugar = 0;
    else sugar = weighted([{ v: 0, w: 4 + state.upgrades.tolerance }, { v: 1, w: 3 }, { v: 2, w: 2 }]).v;

    let syrup = recipe.syrup || null;
    if (!recipe.syrup && !recipe.noCoffee && recipe.name !== 'Эспрессо' && Math.random() < 0.3) {
      syrup = pick(recipe.art ? ['van', 'car'] : ['van', 'chol', 'car']);
    }

    let art = !!(recipe.art && Math.random() < 0.5);
    let drizzle = recipe.name === 'Мокко' ? Math.random() < 0.3 : (recipe.name === 'Латте' && Math.random() < 0.08);
    if (art && drizzle) art = Math.random() < 0.5;
    const ice = recipe.noCoffee || recipe.hot === false ? randInt(2, 3) : 0;

    const patienceMax = type.patience * rand(0.9, 1.1) * PATIENCE_BASE * patienceMult();

    const isSpecialNow = isSpecial;
    return {
      uid: 'c' + Date.now().toString(36) + Math.floor(Math.random() * 999),
      name: regular ? regular.name : pick(D.NAMES),
      type: regular ? 'regular' : type.id,
      typeLabel: regular ? 'Постоянник' : (isSpecialNow ? 'Особый заказ' : type.label),
      typeIcon: regular ? regular.icon : type.icon,
      vip: type.id === 'vip',
      strict: regular ? 0.9 : (type.strict || 1),
      tipsMult: regular ? type.tips * 1.6 : type.tips,
      regular: regular ? regular.id : null,
      special: isSpecialNow,
      recipeId: recipe.name,
      recipe,
      opts: { sugar, syrup, art, drizzle, ice },
      target: {
        coffee: span(recipe.coffee, 0.025),
        milk: span(recipe.milk, 0.025),
        art: rand(0.35, 0.8),
        drizzle: rand(0.35, 0.8),
        foamQ: recipe.foam > 0 ? rand(0.55, 0.9) : 0,
        price: Math.round(recipe.base * priceMult() * (isSpecialNow ? 2 : 1) + randInt(-3, 3)),
      },
      specialLine: regular ? regular.line : null,
      patience: patienceMax * (isSpecialNow ? 1.2 : 1),
      patienceMax,
      warned: false,
      learned: false,
      phrase: '',
      arrivedAt: G.shiftT,
    };
  }

  function spawnCustomer() {
    if (G.customers.length >= maxCustomers()) return;
    const c = genCustomer();
    if (c.specialLine) c.phrase = c.specialLine;
    else if (c.special) c.phrase = 'Срочный заказ! Такое платят двойным тарифом — не подведи.';
    else c.phrase = c.vip && Math.random() < 0.6 ? D.line('vip') : D.line('order', { name: c.recipe.name });
    G.customers.push(c);
    SFX.bell();
    if (c.special) { toast('⭐ Особый заказ! Премия за идеальное исполнение.', 'gold'); SFX.coin(); }
    if (c.regular) { toast('👋 Постоянник: ' + c.name + ' вернулся.', 'info'); }
    renderCounter();
  }

  function leaveCustomer(c) {
    const index = G.customers.indexOf(c);
    if (index < 0) return;
    G.customers.splice(index, 1);
    G.shift.left += 1;
    state.reputation = Math.max(0, state.reputation - 2);
    SFX.fail();
    toast(`😠 ${c.name} ушёл без кофе: «${D.line('leave')}»`, 'bad');
    renderCounter();
    renderHUD();
  }

  /* =========================================================
     5. ОЦЕНКА
     ========================================================= */
  function foamTarget(recipe) {
    const f = recipe.foam;
    if (f === 0) return { q: 0, lo: 0, hi: 0.04 };
    if (f <= 0.15) return { q: f, lo: f * 0.65, hi: f * 1.45 };
    if (f <= 0.25) return { q: f, lo: f * 0.8, hi: f * 1.3 };
    return { q: f, lo: f * 0.88, hi: f * 1.12 };
  }

  function evaluate(customer, cup) {
    const o = customer.opts;
    const r = customer.recipe;
    const t = customer.target;
    const checks = [];
    const add = (label, value, weight) => checks.push({ label, value: clamp(value), weight });

    if (r.noCoffee) {
      add('Лёд', 1 - Math.abs(cup.ice - o.ice) / 3, 25);
      add('Газировка', cup.syrups.indexOf('cola') >= 0 ? 1 : 0, 30);
      add('Без лишнего', cup.coffee > 0.02 || cup.milk > 0.02 ? 0 : 1, 10);
    } else {
      const ct = foamTarget(r);
      const mercy = 0.06 + 0.02 * (state.upgrades.tolerance || 0) + 0.02 * (state.upgrades.thermo || 0);
      add('Крепость', 1 - Math.max(0, Math.abs(cup.coffee - t.coffee) - mercy) / 0.2, 24);
      add('Молоко', 1 - Math.max(0, Math.abs(cup.milk - t.milk) - mercy) / 0.2, 16);
      add('Пена', cup.foam >= ct.lo && cup.foam <= ct.hi ? 1 : clamp(1 - Math.max(0, Math.abs(cup.foam - ct.q) - mercy) * 1.8), 12);
      add('Качество пены', ct.q === 0 ? 1 : 1 - Math.max(0, Math.abs((cup.foamQuality || 0) - t.foamQ) - mercy) / 0.6, 6);
      add('Сахар', cup.sugar === o.sugar ? 1 : cup.sugar > o.sugar ? 0.55 : 0.7, 10);
      if (o.syrup) add('Сироп', cup.syrups.indexOf(o.syrup) >= 0 ? 1 : 0, 8);
      else add('Лишний сироп', cup.syrups.length ? 0.2 : 1, 5);
      add('Помол', Math.max(0.65, cup.grindQuality || 0), 4);
      add('Капли', 1 - Math.min(1, cup.spills) * 0.4, 3);
    }
    if (o.art) add('Латте-арт', cup.art ? 1 - Math.abs((cup.artQuality || 0) - (0.5 + t.art * 0.3)) / 0.6 : 0.45, 11);
    if (o.drizzle) add('Глазурь', cup.drizzle ? 1 - Math.abs((cup.drizzleQuality || 0) - (0.5 + t.drizzle * 0.3)) / 0.6 : 0.35, 5);
    if (customer.special) add('Особый заказ', 1, 0);

    let sum = 0;
    let weight = 0;
    checks.forEach((check) => { sum += check.value * check.weight; weight += check.weight; });
    let score = clamp(sum / Math.max(0.001, weight));
    const lenient = 1 + 0.04 * (state.upgrades.tolerance || 0);
    score = clamp(score * lenient + 0.04);
    if (score < 0.92) score *= 1 - (customer.strict - 1) * 0.12;

    const rating = score >= 0.82 ? 5 : score >= 0.65 ? 4 : score >= 0.48 ? 3 : score >= 0.3 ? 2 : 1;
    const waited = clamp(1 - customer.patience / customer.patienceMax);
    score *= 1 - 0.45 * waited;
    const scoreBeforeWait = Math.round(clamp(sum / Math.max(0.001, weight)) * 100) / 100;

    const price = t.price;
    const paid = Math.round(price * (0.55 + 0.45 * score));
    const specialBonus = customer.special ? Math.round(paid * 0.5) : 0;
    const tips = rating > 3 ? Math.round((rating - 3) * 10 * score * customer.tipsMult * (1 + 0.12 * state.upgrades.tolerance)) : 0;
    return { score: Math.round(score * 100) / 100, scoreBeforeWait, rating, checks, price, paid, tips, specialBonus, waited, special: !!customer.special };
  }

  /* =========================================================
     6. ЧАШКА
     ========================================================= */
  function newCup() {
    return {
      bean: false, ground: false, grindQuality: 0,
      coffee: 0, milk: 0, foam: 0, foamQuality: 0, milkQuality: 0,
      coffeeQuality: 0,
      art: false, artQuality: 0, artVariant: 0,
      drizzle: false, drizzleQuality: 0,
      ice: 0, syrups: [], sugar: 0, spills: 0, poured: false,
    };
  }

  function cupSignature() {
    const c = G.cup;
    if (!c) return 'none';
    return [c.bean, c.ground, c.coffee.toFixed(2), c.milk.toFixed(2), c.foam.toFixed(2),
      c.art, c.drizzle, c.ice, c.syrups.join('+'), c.sugar, Math.round(c.artQuality * 100)].join('|');
  }

  function drinkColor(c) {
    if (c.syrups.indexOf('cola') >= 0) return 'radial-gradient(circle at 40% 35%, #6b3a2a, #2b140c 85%)';
    const ratio = c.milk / Math.max(0.001, c.coffee + c.milk);
    const dark = c.syrups.length ? [60, 36, 22] : [64, 40, 24];
    const light = [238, 212, 176];
    const mix = (i) => Math.round(lerp(dark[i], light[i], Math.pow(clamp(ratio), 0.85)));
    const a = 'rgb(' + mix(0) + ',' + mix(1) + ',' + mix(2) + ')';
    const b = 'rgb(' + Math.round(mix(0) * 0.78) + ',' + Math.round(mix(1) * 0.78) + ',' + Math.round(mix(2) * 0.78) + ')';
    return 'radial-gradient(circle at 40% 35%, ' + a + ', ' + b + ' 85%)';
  }

  function drawLatte() {
    const c = G.cup;
    if (!c) return;
    el.latteDraw.innerHTML = '';
    const cream = '#fff8ee';
    const petals = Math.round(5 + (c.artQuality || 0.5) * 7);
    if (c.artVariant === 1) {
      el.latteDraw.appendChild(svg('path', { d: 'M100 148 C 44 102, 62 48, 100 76 C 138 48, 156 102, 100 148 Z', fill: cream }));
      el.latteDraw.appendChild(svg('rect', { x: 96, y: 40, width: 8, height: 100, fill: cream }));
    } else if (c.artVariant === 2) {
      for (let i = 0; i < 3; i++) {
        el.latteDraw.appendChild(svg('rect', { x: 100 - (26 - i * 6), y: 58 + i * 28, width: (26 - i * 6) * 2, height: 20 - i * 3, fill: cream }));
      }
      el.latteDraw.appendChild(svg('rect', { x: 96, y: 26, width: 8, height: 96, fill: cream }));
    } else {
      el.latteDraw.appendChild(svg('rect', { x: 96, y: 30, width: 8, height: 120, fill: cream }));
      for (let i = 0; i < petals; i++) {
        const t = i / Math.max(1, petals - 1);
        const y = 50 + t * 86;
        const w = Math.round((34 * (1 - Math.abs(t - 0.45) * 0.9) + 8) / 4) * 4;
        el.latteDraw.appendChild(svg('rect', { x: 100 - w, y: y, width: w, height: 16, fill: cream }));
        el.latteDraw.appendChild(svg('rect', { x: 100, y: y + 8, width: w, height: 16, fill: cream }));
      }
    }
    el.latteSvg.style.background = drinkColor(c);
  }

  function drawDrizzle() {
    const g = el.drizzleDraw;
    g.innerHTML = '';
    const q = G.cup ? G.cup.drizzleQuality || 0.6 : 0.6;
    for (let row = 0; row < 5; row++) {
      const y = 40 + row * 30;
      for (let x = 28; x < 176; x += 28) {
        g.appendChild(svg('rect', { x: x, y: y, width: 20, height: 6, fill: '#3d2112' }));
        g.appendChild(svg('rect', { x: x + 14, y: y + (row % 2 ? 14 : -14), width: 20, height: 6, fill: '#3d2112' }));
      }
    }
    if (q > 0.5) g.appendChild(svg('rect', { x: 30, y: 30, width: 140, height: 6, fill: '#3d2112', opacity: 0.6 }));
  }

  function drawIce() {
    const g = el.icedDraw;
    g.innerHTML = '';
    const n = clamp(G.cup ? G.cup.ice : 0, 0, 3);
    for (let i = 0; i < n; i++) {
      const angle = (i / Math.max(1, n)) * Math.PI * 2;
      const x = Math.round((100 + Math.cos(angle) * 34) / 4) * 4;
      const y = Math.round((100 + Math.sin(angle) * 34) / 4) * 4;
      g.appendChild(svg('rect', { x: x - 16, y: y - 16, width: 32, height: 32, fill: 'rgba(240,250,255,0.8)', stroke: '#fff', 'stroke-width': 4, transform: 'rotate(' + (i * 18) + ' ' + x + ' ' + y + ')' }));
    }
  }

  function renderCup(force) {
    const sig = cupSignature();
    if (!force && sig === G.cupSig) return;
    G.cupSig = sig;
    const c = G.cup;
    el.ghost.hidden = !!c;
    el.cup.hidden = !c;
    el.latteSvg.hidden = true;
    el.drizzleSvg.hidden = true;
    el.icedSvg.hidden = true;
    el.bubbles.hidden = true;
    el.latteLabel.hidden = true;
    el.icedLabel.hidden = true;
    el.sugar.hidden = !(c && c.sugar > 0);
    if (el.cupStage) el.cupStage.hidden = !!c;
    if (!c) return;

    const iced = c.ice > 0;
    if (c.art && !iced) {
      el.latteSvg.hidden = false;
      drawLatte();
      el.latteLabel.hidden = false;
      el.latteLabel.textContent = 'латте-арт';
    } else if (c.drizzle && !iced && c.milk > 0.1) {
      el.drizzleSvg.hidden = false;
      drawDrizzle();
    } else if (iced) {
      el.icedSvg.hidden = false;
      drawIce();
      el.icedLabel.hidden = false;
      el.icedLabel.textContent = c.syrups.indexOf('cola') >= 0 ? 'кола со льдом' : 'айс-латте';
      el.bubbles.hidden = c.syrups.indexOf('cola') < 0;
    } else {
      el.cup.hidden = false;
      el.liq.style.background = drinkColor(c);
      el.foam.hidden = !(c.foam > 0.05);
      el.foam.style.opacity = String(clamp(0.3 + c.foam * 1.2, 0.3, 1));
      el.steam.hidden = !(c.coffee + c.milk + c.foam > 0.2);
    }
    setText(el.sugar, '🍬 ' + c.sugar);
  }

  /* =========================================================
     7. HUD / КАССА / ТЕГИ
     ========================================================= */
  function renderHUD() {
    setText(el.day, String(state.day));
    if (G.phase === 'playing') {
      const minutes = Math.min(9 * 60 + 59, Math.floor(G.shiftT * (5.5 * 60 / DAY_SECONDS)));
      setText(el.clock, pad2(8 + Math.floor(minutes / 60)) + ':' + pad2(minutes % 60));
    } else {
      setText(el.clock, '09:00');
    }
    setText(el.money, money(state.money));
    el.repFill.style.width = (((state.reputation % 5) / 5) * 100).toFixed(0) + '%';
    setText(el.repText, '★ ' + Math.floor(state.reputation));
    if (G.phase === 'playing') {
      const t = traffic();
      const seg = G.shiftT / DAY_SECONDS;
      const phase = seg < 0.3 ? 'morning' : seg < 0.6 ? 'noon' : seg < 0.85 ? 'evening' : 'night';
      setText(el.trafficEl, '×' + (Math.round(t * 10) / 10).toFixed(1));
      el.weather.classList.toggle('busy', t > 1.6);
      el.weather.classList.toggle('crazy', t > 2.3);
      const app = $('app');
      if (app) {
        if (G.lastPhase !== phase) {
          ['morning', 'noon', 'evening', 'night'].forEach((p) => app.classList.remove('phase-' + p));
          app.classList.add('phase-' + phase);
          G.lastPhase = phase;
          const label = { morning: '🌅 Утро', noon: '☀️ День', evening: '🌇 Вечер', night: '🌙 Ночь' }[phase];
          if (G.phaseToastShown) toast('Смена движется: ' + label, 'info');
          G.phaseToastShown = true;
        }
      }
    } else {
      setText(el.trafficEl, '—');
      el.weather.classList.remove('busy', 'crazy');
    }
  }

  function renderHint() {
    if (G.phase !== 'playing') return;
    const c = G.cup;
    let text;
    if (!c) text = 'Начни с зерна: клик по станции 1';
    else if (!c.bean) text = 'Загрузи зерно (станция 1)';
    else if (!c.ground) text = 'Смели зерно: останови маркер в зелёной зоне (2)';
    else if (c.coffee < 0.04 && !c.syrups.length) text = 'Свари шот: держи кнопку, отпусти у цели (3)';
    else if (c.milk < 0.05 && !c.ice) text = 'Взбей молоко (4), затем влей (5)';
    else if (!c.poured) text = 'Влей напиток: «простое» или латте-арт (5)';
    else text = 'Добавь сироп или сахар и отдай заказ';
    setText(el.hint, text);
  }

  function renderCounter() {
    el.counter.innerHTML = '';
    if (!G.customers.length) {
      const idle = document.createElement('div');
      idle.className = 'idle-hint';
      idle.textContent = G.phase === 'playing' ? 'Ждём следующего гостя…' : 'Здесь появится заказ';
      el.counter.appendChild(idle);
      if (el.counterShelf) el.counterShelf.classList.remove('faded');
      return;
    }
    if (el.counterShelf) el.counterShelf.classList.add('faded');
    G.customers.forEach((c, index) => el.counter.appendChild(cardFor(c, index < G.customers.length - 1)));
    const active = activeCustomer();
    if (!active) return;
    const o = active.opts;
    const rows = [];
    const row = (k, v) => rows.push('<div class="opt-row"><span>' + k + '</span><b>' + v + '</b></div>');
    row('Напиток', active.recipe.icon + ' ' + active.recipe.name);
    if (active.recipe.noCoffee) {
      row('Лёд', o.ice + ' куб.');
      row('Газировка', 'Кола');
    } else {
      row('Крепость', Math.round(active.target.coffee * 100) + '%');
      row('Молоко', Math.round(active.target.milk * 100) + '%');
      row('Пена', active.recipe.foamText);
      if (o.syrup) row('Сироп', SYRUPS[o.syrup].icon + ' ' + SYRUPS[o.syrup].label);
    }
    row('Сахар', o.sugar ? o.sugar + ' ложк.' : 'не нужен');
    if (o.art) row('Латте-арт', 'нарисуй');
    if (o.drizzle) row('Глазурь', 'шоколадная сетка');
    row('Цена', money(active.target.price));

    const detail = document.createElement('div');
    detail.className = 'order-detail';
    detail.innerHTML =
      '<h3>' + active.name + '<small>' + active.typeLabel + (active.vip ? ' · VIP' : '') + '</small></h3>' +
      rows.join('') +
      '<div class="order-note">«' + active.phrase + '»</div>';
    el.counter.appendChild(detail);
  }

  function cardFor(c, mini) {
    const ratio = clamp(c.patience / c.patienceMax);
    const card = document.createElement('div');
    card.className = 'customer-card';
    card.dataset.uid = c.uid;
    card.innerHTML =
      '<div class="cust-top">' +
        '<div class="avatar">' + c.typeIcon + '</div>' +
        '<div class="cust-meta"><div class="cust-name">' + c.name + (c.vip ? ' <span class="vip-star">★</span>' : '') + '</div>' +
        '<div class="cust-type">' + c.typeLabel + '</div></div>' +
        '<div class="cust-mood" data-mood>' + D.moodIcon(ratio) + '</div>' +
      '</div>' +
      (mini ? '' : '<div class="patience"><div class="patience-fill ' + (ratio < 0.25 ? 'crit' : ratio < 0.5 ? 'warn' : '') + '" data-fill style="width:' + (ratio * 100).toFixed(1) + '%"></div></div>');
    return card;
  }

  function updateCounterLive() {
    el.counter.querySelectorAll('.customer-card').forEach((card) => {
      const c = G.customers.find((x) => x.uid === card.dataset.uid);
      if (!c) return;
      const ratio = clamp(c.patience / c.patienceMax);
      const fill = card.querySelector('[data-fill]');
      if (fill) {
        fill.style.width = (ratio * 100).toFixed(1) + '%';
        fill.className = 'patience-fill ' + (ratio < 0.25 ? 'crit' : ratio < 0.5 ? 'warn' : '');
      }
      setText(card.querySelector('[data-mood]'), D.moodIcon(ratio));
    });
  }

  function renderTags() {
    el.tags.innerHTML = '';
    const c = G.cup;
    if (!c) {
      el.tags.appendChild(tag('чашка пустая', ''));
      return;
    }
    if (c.bean) el.tags.appendChild(tag('🍒 зерно', ''));
    if (c.ground) el.tags.appendChild(tag(c.grindQuality > 0.7 ? '✔ помол ровный' : '⚠ помол грубый', c.grindQuality > 0.7 ? 'good' : 'bad'));
    if (c.coffee > 0.04) el.tags.appendChild(tag('💧 ' + Math.round(c.coffee * 100) + '% кофе', ''));
    if (c.milk > 0.03) el.tags.appendChild(tag('🥛 ' + Math.round(c.milk * 100) + '% молока', c.milkQuality > 0.7 ? 'good' : ''));
    if (c.foam > 0.03) el.tags.appendChild(tag('☁️ ' + Math.round(c.foam * 100) + '% пены', ''));
    if (c.ice) el.tags.appendChild(tag('🧊 лёд ×' + c.ice, ''));
    c.syrups.forEach((id) => el.tags.appendChild(tag(SYRUPS[id].icon + ' ' + SYRUPS[id].label, 'gold')));
    if (c.sugar) el.tags.appendChild(tag('🍬 ' + c.sugar, ''));
    if (c.art) el.tags.appendChild(tag('🎨 латте-арт', 'gold'));
    if (c.drizzle) el.tags.appendChild(tag('🍫 глазурь', ''));
    if (c.spills) el.tags.appendChild(tag('💦 капли', 'bad'));
  }
  function tag(text, cls) {
    const node = document.createElement('span');
    node.className = 'tag ' + cls;
    node.textContent = text;
    return node;
  }

  /* =========================================================
     8. ПРОГРЕСС / ДЕЙСТВИЯ
     ========================================================= */
  function paintProgress(zoneLeft, zoneWidth, marker, fill) {
    el.zone.classList.toggle('hidden', zoneLeft === null);
    if (zoneLeft !== null) {
      el.zone.style.left = (zoneLeft * 100).toFixed(1) + '%';
      el.zone.style.width = (zoneWidth * 100).toFixed(1) + '%';
    }
    el.marker.style.left = (marker * 100).toFixed(1) + '%';
    el.fill.style.width = ((fill || 0) * 100).toFixed(1) + '%';
  }
  function progressText(text, cls) {
    el.plabel.className = 'progress-label ' + (cls || '');
    setText(el.plabel, text);
  }
  function resetProgress() {
    paintProgress(null, 0, 0, 0);
    progressText('Станция не выбрана');
  }

  function makeBtn(html, cls, onClick) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'act ' + (cls || '');
    node.innerHTML = html;
    if (onClick) node.onclick = onClick;
    return node;
  }

  function bindHold(node, onDown, onUp) {
    node._down = (e) => {
      if (e && e.button !== undefined && e.button !== 0) return;
      if (e) e.preventDefault();
      if (node._held) return;
      node._held = true;
      onDown();
    };
    node._up = (e) => {
      if (!node._held) return;
      node._held = false;
      if (e && e.preventDefault) e.preventDefault();
      onUp();
    };
    node.onpointerdown = node._down;
    node.onpointerup = node._up;
    node.onpointercancel = node._up;
    node.onpointerleave = (e) => { if (node._held) node._up(e); };
  }

  function renderActions() {
    el.actions.innerHTML = '';
    const c = G.cup;
    const m = G.machine;

    if (m && m.station === 'grind') {
      el.actions.appendChild(makeBtn('⏹ Стоп! <span class="kbd">Space</span>', 'ready', stopGrind));
      return;
    }
    if (m && m.station === 'extract') {
      const btn = makeBtn('💧 Удерживай — шот льётся <span class="kbd">Space</span>', 'ready');
      btn.id = 'flow-btn';
      bindHold(btn, startFlow, stopFlow);
      el.actions.appendChild(btn);
      const info = makeBtn('Цель: ' + Math.round(m.target * 100) + '% · в чашке: 0%', '');
      info.id = 'flow-info';
      info.disabled = true;
      el.actions.appendChild(info);
      return;
    }
    if (m && m.station === 'milk') {
      const bar = document.createElement('div');
      bar.className = 'hold-bar';
      bar.id = 'hold-bar';
      bar.innerHTML = '<div class="hold-track"><div class="hold-zone" style="left:' + (m.zone * 100).toFixed(1) + '%;width:14%"></div><div class="hold-fill"></div></div>' +
        '<div class="hold-label">Держи, чтобы тормозить<br>отпусти в зелёной зоне</div>';
      bindHold(bar, () => { m.pressing = true; }, () => { m.pressing = false; stopMilk(); });
      el.actions.appendChild(bar);
      return;
    }

    switch (G.activeStation) {
      case 'bean': {
        const btn = makeBtn(c && c.bean ? '✓ Зерно загружено' : '🍒 Загрузить зерно <span class="kbd">1</span>', c && !c.bean ? 'ready' : '', loadBean);
        btn.disabled = !!(c && c.bean);
        el.actions.appendChild(btn);
        break;
      }
      case 'grind': {
        el.actions.appendChild(makeBtn(c && c.ground ? '✓ Зерно смолото' : '⚙️ Включить кофемолку <span class="kbd">2</span>', c && c.bean && !c.ground ? 'ready' : '', startGrind));
        const reset = makeBtn('↺ Сброс помола', 'danger', () => {
          if (!c) return;
          c.ground = false;
          c.grindQuality = 0;
          G.used.delete('grind');
          renderCup(); renderStations(); renderTags(); renderActions();
        });
        reset.disabled = !(c && c.ground);
        el.actions.appendChild(reset);
        break;
      }
      case 'extract': {
        const need = activeCustomer() ? activeCustomer().target.coffee : 0.5;
        const nowCoffee = c ? c.coffee : 0;
        const diff = nowCoffee > 0.04 ? Math.abs(nowCoffee - need) : null;
        const exact = diff !== null && diff <= 0.08;
        el.actions.appendChild(makeBtn(c && c.coffee > 0.04 ? '✓ Шот готов' : '💧 Сварить шот <span class="kbd">3</span>', c && c.ground && !(c.coffee > 0.04) ? 'ready' : '', startExtract));
        if (c) {
          const info = makeBtn(
            'Нужно ' + Math.round(need * 100) + '% · в чашке ' + Math.round(nowCoffee * 100) + '%' +
            (diff === null ? '' : exact ? ' ✓' : (diff > 0.2 ? ' ⚠' : ' ~')),
            'num-chip' + (diff === null ? '' : exact ? ' num-ok' : diff > 0.2 ? ' num-bad' : ' num-mid')
          );
          info.disabled = true;
          el.actions.appendChild(info);
        }
        const reset = makeBtn('↺ Вылить шот', 'danger', () => {
          if (!c) return;
          c.coffee = 0;
          c.manual = false;
          G.used.delete('extract');
          renderCup(); renderStations(); renderTags(); renderActions();
        });
        reset.disabled = !(c && c.coffee > 0.04);
        el.actions.appendChild(reset);
        break;
      }
      case 'milk': {
        el.actions.appendChild(makeBtn(c && c.milk > 0.03 ? '🥛 Перевзбить молоко <span class="kbd">4</span>' : '🥛 Взбить молоко <span class="kbd">4</span>', c && c.bean && c.coffee > 0.02 ? 'ready' : '', startMilk));
        if (c && c.milk > 0.03) {
          const cust = activeCustomer();
          const milkNeed = cust ? cust.target.milk : 0.5;
          const okMilk = Math.abs(c.milk - milkNeed) <= 0.1;
          const info = makeBtn('Молоко ' + Math.round(c.milk * 100) + '% · нужно ' + Math.round(milkNeed * 100) + '%' + (okMilk ? ' ✓' : ' ~'), 'num-chip' + (okMilk ? ' num-ok' : ' num-mid'));
          info.disabled = true;
          el.actions.appendChild(info);
        }
        break;
      }
      case 'pour': {
        if (c && c.milk > 0.03) {
          const cust0 = activeCustomer();
          const milkNeed0 = cust0 ? cust0.target.milk : 0.5;
          const okM = Math.abs(c.milk - milkNeed0) <= 0.1;
          const chip = makeBtn('Молоко ' + Math.round(c.milk * 100) + '% · нужно ' + Math.round(milkNeed0 * 100) + '%' + (okM ? ' ✓' : ' ~'), 'num-chip' + (okM ? ' num-ok' : ' num-mid'));
          chip.disabled = true;
          el.actions.appendChild(chip);
        }
        el.actions.appendChild(makeBtn('🫗 Влить простое <span class="kbd">5</span>', c && c.coffee > 0.04 ? 'ready' : '', pourSimple));
        el.actions.appendChild(makeBtn('🎨 Латте-арт (заливка)', '', openMixer));
        break;
      }
      case 'ice': {
        el.actions.appendChild(makeBtn('🧊 Добавить лёд (' + (c ? c.ice : 0) + '/3) <span class="kbd">6</span>', c && c.coffee < 0.05 ? 'ready' : '', addIce));
        break;
      }
      case 'syrup': {
        const cust = activeCustomer();
        const wantedSyrup = cust ? cust.opts.syrup : null;
        const wantedSugar = cust ? cust.opts.sugar : null;
        if (cust && wantedSugar !== null) {
          const chip = makeBtn('Сахар по заказу: ' + wantedSugar + ' · у тебя: ' + (c ? c.sugar : 0), 'num-chip ' + (c && c.sugar === wantedSugar ? 'num-ok' : 'num-mid'));
          chip.disabled = true;
          el.actions.appendChild(chip);
        }
        if (wantedSyrup) {
          const chip2 = makeBtn('Гость ждёт сироп: ' + SYRUPS[wantedSyrup].icon + ' ' + SYRUPS[wantedSyrup].label, 'num-chip num-mid');
          chip2.disabled = true;
          el.actions.appendChild(chip2);
        }
        ['van', 'chol', 'car', 'cola', 'lav', 'nut'].forEach((id) => {
          const active = c && c.syrups.indexOf(id) >= 0;
          const wanted = id === wantedSyrup;
          el.actions.appendChild(makeBtn(SYRUPS[id].icon + ' ' + SYRUPS[id].label + (wanted ? ' ★' : ''), (active ? 'danger' : '') + (wanted && !active ? ' ready' : ''), () => {
            if (active) removeSyrup(id); else addSyrup(id);
          }));
        });
        el.actions.appendChild(makeBtn('🍬 Сахар (' + (c ? c.sugar : 0) + '/3) <span class="kbd">7</span>', '', cycleSugar));
        break;
      }
      case 'drizzle': {
        const cust = activeCustomer();
        const drizzleNeed = cust && cust.opts.drizzle;
        const chip = makeBtn(drizzleNeed ? 'Гость просил глазурь' : 'Гость не просил глазурь', 'num-chip ' + (drizzleNeed ? 'num-mid' : ''));
        chip.disabled = true;
        el.actions.appendChild(chip);
        const btn = makeBtn(c && c.drizzle ? '✓ Глазурь нанесена' : '🍫 Нанести глазурь <span class="kbd">8</span>', c && c.milk > 0.1 ? 'ready' : '', openDrizzle);
        btn.disabled = !!(c && c.drizzle);
        el.actions.appendChild(btn);
        break;
      }
    }
    if (!el.actions.children.length) {
      const span = document.createElement('span');
      span.className = 'hint-inline';
      span.textContent = 'Выбери станцию: клик или клавиши 1–8';
      el.actions.appendChild(span);
    }
  }

  /* Какие станции видны на текущем шаге: лишние не показываем. */
  function visibleStations() {
    const c = G.cup;
    if (G.tutorial && G.tutorial.active) {
      const all = ['bean', 'grind', 'extract', 'milk', 'pour', 'ice', 'syrup', 'drizzle'];
      const doneIds = (G.tutorial.steps || []).slice(0, G.tutorial.index + 1).map((s) => s.station).filter(Boolean);
      if (!c || !c.bean) return ['bean'];
      return all.filter((id) => doneIds.indexOf(id) >= 0 || ['bean', 'grind', 'extract'].indexOf(id) >= 0);
    }
    if (!c || !c.bean) return ['bean'];
    const list = ['bean', 'grind', 'extract'];
    if (c.ground) list.push('milk');
    const customer = activeCustomer();
    const wantsCoffee = customer ? !customer.recipe.noCoffee : true;
    if (c.coffee > 0.03) {
      if (wantsCoffee) {
        list.push('pour');
        if (customer && customer.opts.art) list.push('pour');
      }
      list.push('syrup');
      if (c.milk > 0.1) list.push('drizzle');
    }
    if (customer && !customer.recipe.hot && c.coffee < 0.04) list.push('ice');
    if (c.ice > 0) list.push('ice');
    return list.filter((id, i) => list.indexOf(id) === i);
  }

  function renderStations() {
    const c = G.cup;
    const visible = visibleStations();
    el.stations.querySelectorAll('.station').forEach((btn) => {
      const id = btn.dataset.station;
      btn.classList.toggle('active', G.activeStation === id && G.phase === 'playing');
      btn.classList.toggle('done', !!(c && G.used.has(id)));
      btn.classList.toggle('hidden-step', G.phase === 'playing' && visible.indexOf(id) < 0);
    });
    el.art.hidden = !(G.activeStation === 'extract' && c && c.bean && c.coffee > 0.02 && state.upgrades.machine >= 3);
    if (G.tutorial && G.tutorial.active && G.phase === 'playing') tutorialPoint();
  }

  function updateBottomButtons() {
    const ready = !!G.cup && G.cup.bean && G.customers.some((c) => !c.learned);
    el.serve.disabled = !ready;
    el.dump.disabled = !G.cup;
  }

  /* =========================================================
     9. СТАНЦИИ
     ========================================================= */
  function setStation(id) {
    if (G.phase !== 'playing' || G.paused) return;
    if (G.machine && G.machine.station === id) return;
    G.machine = null;
    G.activeStation = id;
    const btn = el.stations.querySelector('[data-station="' + id + '"]');
    if (btn) {
      btn.classList.remove('bump');
      void btn.offsetWidth;
      btn.classList.add('bump');
    }
    SFX.click();
    resetProgress();
    renderStations();
    renderActions();
    renderHint();
  }

  function loadBean() {
    if (!G.cup) G.cup = newCup();
    if (G.cup.bean) return;
    G.cup.bean = true;
    G.used.add('bean');
    SFX.pop();
    renderCup();
    renderStations();
    renderTags();
    renderActions();
    updateBottomButtons();
    setStation('grind');
  }

  function startGrind() {
    const c = G.cup;
    if (!c || !c.bean) { toast('Сначала загрузи зерно (станция 1).', 'info'); SFX.reject(); return; }
    if (c.ground) { toast('Зерно уже смолото.', 'info'); return; }
    if (state.upgrades.machine > 0) {
      applyGrind(0.75 + Math.random() * 0.2);
      toast('Кофемолка автоматическая ✓', 'good');
      return;
    }
    const lo = rand(0.36, 0.5);
    const width = Math.min(0.26, 0.14 + 0.03 * (state.upgrades.grinder || 0));
    G.machine = { station: 'grind', pos: 0, t: rand(0, 1), speed: rand(0.9, 1.1), lo, width, phase: 'run' };
    progressText('Помол: останови маркер в зелёной зоне (Space)');
    renderActions();
    SFX.grinder();
  }

  function stopGrind() {
    const m = G.machine;
    if (!m || m.station !== 'grind' || m.phase !== 'run') return;
    const inZone = m.pos >= m.lo && m.pos <= m.lo + m.width;
    m.phase = 'flash';
    m.flash = 0;
    m.inZone = inZone;
    m.quality = inZone
      ? clamp(0.72 + 0.28 * (1 - Math.abs(m.pos - (m.lo + m.width / 2)) / (m.width / 2)))
      : clamp(0.55 - Math.abs(m.pos - (m.lo + m.width / 2)), 0.1, 0.6);
    paintProgress(inZone ? m.lo : null, m.width, m.pos, 0);
    progressText(inZone ? 'Точно!' : 'Мимо зоны', inZone ? 'ok' : 'bad');
    if (inZone) SFX.good(); else SFX.bad();
  }

  function applyGrind(quality) {
    const c = G.cup;
    if (!c) return;
    G.machine = null;
    c.ground = true;
    c.grindQuality = quality;
    G.used.add('grind');
    resetProgress();
    renderCup();
    renderStations();
    renderTags();
    renderActions();
    updateBottomButtons();
    if (quality < 0.6) {
      c.spills += 1;
      toast('Помол грубоват — вкус будет резче.', 'bad');
    } else if (quality > 0.8) {
      toast('Ровный мелкий помол ✓', 'good');
    }
    setStation('extract');
  }

  function startExtract() {
    const c = G.cup;
    if (!c || !c.ground) { toast('Нужен молотый кофе (станция 2).', 'info'); SFX.reject(); return; }
    if (c.coffee > 0.04) { toast('Шот уже в чашке.', 'info'); return; }
    const customer = activeCustomer();
    const target = customer ? customer.target.coffee : 0.55;
    if (state.upgrades.machine > 0) {
      finishExtract(target + rand(-0.02, 0.02));
      toast('Машина справилась сама ⚙️', 'good');
      return;
    }
    G.machine = { station: 'extract', target, poured: 0, flowing: false, speed: 0.36 };
    progressText('Держи кнопку — шот льётся. Отпусти у цели ' + Math.round(target * 100) + '%');
    renderActions();
    SFX.drip();
  }

  function startFlow() {
    const m = G.machine;
    if (!m || m.station !== 'extract' || m.done) return;
    m.flowing = true;
    SFX.drip();
  }
  function stopFlow() {
    const m = G.machine;
    if (!m || m.station !== 'extract' || !m.flowing) return;
    m.flowing = false;
    finishExtract(m.poured);
  }
  function finishExtract(value) {
    const c = G.cup;
    if (!c) return;
    G.machine = null;
    c.coffee = clamp(value);
    c.manual = true;
    G.used.add('extract');
    resetProgress();
    renderCup();
    renderStations();
    renderTags();
    renderActions();
    updateBottomButtons();
    if (c.coffee > 0.85) toast('Струя ушла в перелив — горько.', 'bad');
    setStation('milk');
  }

  function startMilk() {
    const c = G.cup;
    if (!c || !c.bean) { toast('Сначала свари кофе, потом молоко.', 'info'); SFX.reject(); return; }
    if (c.milk > 0.03) {
      c.milk = 0;
      c.foam = 0;
      c.milkQuality = 0;
      renderCup();
      renderTags();
    }
    G.machine = { station: 'milk', x: 0, dir: 1, speed: 0.9, zone: rand(0.3, 0.4), pressing: false, done: false };
    progressText('Молоко: держи — стрелка тормозит. Отпусти в зоне.');
    renderActions();
    SFX.steam();
  }

  function stopMilk() {
    const m = G.machine;
    if (!m || m.station !== 'milk' || m.done) return;
    const inZone = m.x >= m.zone && m.x <= m.zone + 0.14;
    const quality = inZone
      ? clamp(0.7 + 0.3 * (1 - Math.abs(m.x - (m.zone + 0.07)) / 0.07))
      : clamp(0.5 - Math.abs(m.x - (m.zone + 0.07)), 0.15, 0.5);
    G.machine = null;
    if (inZone) { SFX.good(); } else { SFX.bad(); }
    G.milkResult = { quality, inZone };
    G.milkResolveT = 0.35;
    progressText(inZone ? 'Идеальная пена!' : 'Промах — пена жидкая', inZone ? 'ok' : 'bad');
    renderActions();
  }

  function applyMilk(result) {
    const c = G.cup;
    if (!c) return;
    const customer = activeCustomer();
    const base = customer ? customer.target.milk : 0.55;
    c.milk = clamp(base + (result.quality - 0.8) * 0.12, 0.15, 0.9);
    c.milkQuality = result.quality;
    const foamBase = customer ? customer.recipe.foam : 0.22;
    c.foam = foamBase === 0 ? 0 : clamp(foamBase * lerp(0.72, 1.12, result.quality), 0.02, 0.7);
    c.foamQuality = result.quality;
    G.used.add('milk');
    resetProgress();
    FX.steamAt(el.holder, 5);
    if (!result.inZone) toast('Пена взбилась так себе.', 'bad');
    renderCup();
    renderStations();
    renderTags();
    renderActions();
    updateBottomButtons();
    setStation('pour');
  }

  function pourSimple() {
    const c = G.cup;
    if (!c || c.coffee <= 0.04) { toast('Сначала свари шот (станция 3).', 'info'); SFX.reject(); return; }
    const customer = activeCustomer();
    if (customer && customer.target.milk - c.milk > 0.06 && !c.ice) {
      c.milk = clamp(c.milk + (customer.target.milk - c.milk) * 0.75, 0, 0.9);
      c.milkQuality = Math.max(c.milkQuality, 0.4);
      if (customer.recipe.foam > 0) c.foam = Math.max(c.foam, customer.recipe.foam * 0.7);
    }
    finishPour(false, 0);
  }

  function finishPour(withArt, artQuality) {
    const c = G.cup;
    if (!c) return;
    if (withArt) {
      if (artQuality >= 0.3) {
        c.art = true;
        c.artQuality = artQuality;
        c.artVariant = randInt(0, 2);
        SFX.good();
        toast('Латте-арт: ' + Math.round(artQuality * 100) + '%', 'good');
      } else {
        c.spills += 1;
        SFX.bad();
        toast('Рисунок размазан — гость оценит по вкусу.', 'bad');
      }
    }
    c.poured = true;
    G.used.add('pour');
    resetProgress();
    renderCup();
    renderStations();
    renderTags();
    renderActions();
    updateBottomButtons();
    renderHint();
  }

  function addIce() {
    const c = G.cup;
    if (!c) { toast('Сначала возьми чашку: станция 1.', 'info'); return; }
    if (c.coffee > 0.04) { toast('В горячий кофе лёд уже не идёт.', 'info'); SFX.reject(); return; }
    if (c.ice >= 3) return;
    c.ice += 1;
    G.used.add('ice');
    SFX.ice();
    renderCup(true);
    renderStations();
    renderTags();
    renderActions();
    updateBottomButtons();
  }

  function addSyrup(id) {
    const c = G.cup;
    if (!c) { toast('Сначала налей напиток.', 'info'); return; }
    if (c.syrups.indexOf(id) >= 0) return;
    if (c.syrups.length >= 2) { toast('Два сиропа максимум.', 'bad'); return; }
    c.syrups.push(id);
    G.used.add('syrup');
    SFX.pop();
    renderCup(true);
    renderStations();
    renderTags();
    renderActions();
    updateBottomButtons();
  }
  function removeSyrup(id) {
    const c = G.cup;
    if (!c) return;
    c.syrups = c.syrups.filter((s) => s !== id);
    if (!c.syrups.length) G.used.delete('syrup');
    SFX.click();
    renderCup(true);
    renderTags();
    renderActions();
  }
  function cycleSugar() {
    const c = G.cup;
    if (!c) { toast('Сначала налей напиток.', 'info'); return; }
    c.sugar = (c.sugar + 1) % 4;
    SFX.pop();
    renderCup(true);
    renderTags();
    renderActions();
  }

  /* =========================================================
     10. ВЗАИМОДЕЙСТВИЕ
     ========================================================= */
  function serve() {
    if (G.phase !== 'playing' || G.paused) return;
    const c = G.cup;
    if (!c || !c.bean) { toast('Сначала свари напиток.', 'info'); SFX.reject(); return; }
    const customer = activeCustomer();
    if (!customer) { toast('Сейчас нет гостя — некого угощать.', 'info'); return; }

    const result = evaluate(customer, c);
    const shift = G.shift;
    state.money += result.paid + result.tips + result.specialBonus;
    state.reputation = Math.max(0, state.reputation + (result.score - 0.55) * 2.2 + (result.rating === 5 ? 0.4 : 0));
    G.totalScore += result.score;
    shift.served += 1;
    shift.paid += result.paid + result.tips + result.specialBonus;
    shift.tips += result.tips;
    shift.ratingSum += result.rating;
    if (result.rating === 5) shift.perfect += 1;
    if (result.rating >= 4) shift.streak += 1; else shift.streak = 0;
    shift.bestStreak = Math.max(shift.bestStreak, shift.streak);
    if (G.shiftT - customer.arrivedAt <= 12 && result.rating >= 3) shift.fast += 1;
    if (customer.vip && result.rating >= 5) shift.vip += 1;
    if (c.art && result.rating >= 4) shift.art += 1;
    if (customer.regular) {
      meta.regulars = meta.regulars || {};
      meta.regulars[customer.regular] = (meta.regulars[customer.regular] || 0) + 1;
      saveJSON(META_KEY, meta);
      if (result.rating >= 4) { shift.regulars = (shift.regulars || 0) + 1; }
    }
    if (customer.special) {
      shift.specials = (shift.specials || 0) + 1;
      if (result.rating >= 4) shift.specialOk = (shift.specialOk || 0) + 1;
    }
    checkAchievements({
      rating: result.rating, score: result.score, done: result.rating >= 4,
      art: !!c.art, special: !!customer.special, regular: !!customer.regular,
      exact: result.scoreBeforeWait >= 0.95,
    });

    const stat = state.recipeStats[customer.recipeId] || (state.recipeStats[customer.recipeId] = { served: 0, best: 0, topMoney: 0 });
    stat.served += 1;
    if (result.score > stat.best) stat.best = result.score;

    if (result.paid + result.tips > stat.topMoney) {
      stat.topMoney = result.paid + result.tips;
      pushRecord(customer, result, c);
    }

    const box = el.counter.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + 80;
    if (result.rating === 5) {
      SFX.perfect();
      FX.burst(x, y, '✨', 12);
      FX.float(x, y, '+' + money(result.paid + result.tips + result.specialBonus), 'gold big');
      toast('★★★★★ ' + customer.name + ': «' + D.line('perfect') + '»' + (result.specialBonus ? ' · премия ' + money(result.specialBonus) : ''), 'good');
    } else if (result.rating === 4) {
      SFX.good();
      FX.float(x, y, '+' + money(result.paid + result.tips + result.specialBonus), 'good');
      toast('★★★★ ' + customer.name + ': «' + D.line('good') + '»', 'good');
    } else if (result.rating === 3) {
      SFX.pop();
      toast('★★★ ' + customer.name + ': «' + D.line('meh') + '»', 'info');
    } else {
      SFX.bad();
      toast('★★ ' + customer.name + ': «' + D.line('bad') + '»', 'bad');
    }

    showChecks(result, customer);
    G.customers = G.customers.filter((x2) => x2 !== customer);
    clearCup();
    renderCounter();
    renderHUD();
    tutorialTick();
    if (G.statsOpen) renderStats();
    saveGame();
  }

  let checksTimer = 0;
  function showChecks(result, customer) {
    const box = document.createElement('div');
    box.className = 'order-detail checks-card';
    const stars = '★'.repeat(result.rating) + '☆'.repeat(5 - result.rating);
    const rows = result.checks
      .filter((ch) => ch.weight > 0)
      .sort((a, b) => b.weight - a.weight)
      .map((ch) => {
        const pct = Math.round(ch.value * 100);
        const cls = ch.value >= 0.8 ? 'ok' : ch.value >= 0.5 ? 'mid' : 'bad';
        return '<div class="check-row ' + cls + '"><span>' + ch.label + '</span><i style="--v:' + pct + '%"></i><b>' + pct + '%</b></div>';
      }).join('');
    const extra = (result.tips ? 'Чаевые ' + money(result.tips) : '') +
      (result.specialBonus ? (result.tips ? ' · ' : '') + 'Премия ' + money(result.specialBonus) : '');
    box.innerHTML =
      '<h3>' + stars + '<small>' + customer.name + ' · ' + customer.recipe.name + '</small></h3>' +
      '<div class="checks-list">' + rows + '</div>' +
      '<div class="order-note">' + (result.waited > 0.5 ? 'Торопился и ждал долго — это снизило оценку. ' : '') +
      'Итог: ' + money(result.paid) + (extra ? ' · ' + extra : '') + '</div>' +
      '<button type="button" class="act danger checks-close" id="checks-close">Понятно</button>';
    el.counter.insertBefore(box, el.counter.firstChild);
    const feed = $('counter-slot').parentElement;
    const closeBtn = box.querySelector('#checks-close');
    const hide = () => {
      clearTimeout(checksTimer);
      if (box.parentElement) box.remove();
      if (feed) feed.classList.remove('has-checks');
    };
    closeBtn.onclick = hide;
    checksTimer = setTimeout(hide, 6000);
  }

  function pushRecord(customer, result, c) {
    const parts = [];
    if (c.art) parts.push('латте-арт');
    if (c.drizzle) parts.push('глазурь');
    c.syrups.forEach((id) => parts.push(SYRUPS[id].label.toLowerCase()));
    state.records.unshift({
      name: D.recordName(customer.recipe.name, state.day, Math.random()),
      drink: customer.recipe.name,
      icon: customer.recipe.icon,
      money: result.paid + result.tips,
      day: state.day,
      visual: parts.length ? parts.join(', ') : 'чистый',
    });
    if (state.records.length > 8) state.records.length = 8;
    G.shift.records += 1;
    SFX.coin();
    toast('📖 Новая запись в книге рекордов!', 'gold');
  }

  function clearCup() {
    G.cup = null;
    G.used.clear();
    G.machine = null;
    G.activeStation = 'bean';
    G.milkResult = null;
    resetProgress();
    renderCup(true);
    renderStations();
    renderTags();
    renderActions();
    updateBottomButtons();
    renderHint();
  }

  function dumpCup() {
    if (!G.cup) return;
    SFX.bad();
    toast('Чашка вылита. Начинаем заново.', 'info');
    clearCup();
  }

  /* =========================================================
     11. МАСТЕРСКИЕ (латте-арт и глазурь)
     ========================================================= */
  function openMixer() {
    if (G.phase !== 'playing' || G.paused) return;
    const c = G.cup;
    if (!c || c.coffee <= 0.04) { toast('Сначала свари шот (станция 3).', 'info'); return; }
    const customer = activeCustomer();
    if (customer && customer.target.milk - c.milk > 0.06 && !c.ice) {
      c.milk = clamp(c.milk + (customer.target.milk - c.milk) * 0.75, 0, 0.9);
      c.milkQuality = Math.max(c.milkQuality, 0.4);
      if (customer.recipe.foam > 0) c.foam = Math.max(c.foam, customer.recipe.foam * 0.7);
    }
    const canvas = $('latte-canvas');
    canvas.innerHTML =
      '<defs><radialGradient id="mixBg" cx="40%" cy="35%" r="70%">' +
      '<stop offset="0" stop-color="#f6e3c5"/><stop offset="55%" stop-color="#e9cba2"/><stop offset="100%" stop-color="#c99a62"/>' +
      '</radialGradient><clipPath id="cupClip"><circle cx="150" cy="150" r="126"/></clipPath></defs>' +
      '<circle cx="150" cy="150" r="140" fill="url(#mixBg)"/>' +
      '<g id="mix-strokes" clip-path="url(#cupClip)"></g>' +
      '<circle cx="150" cy="150" r="126" fill="none" stroke="#fbf3e3" stroke-width="8" stroke-dasharray="12 8"/>';
    const strokes = canvas.querySelector('#mix-strokes');
    const info = { coverage: 0, over: 0, last: null, drawing: false, overCount: 0 };
    let sampleTimer = 0;

    const position = (e) => {
      const rect = canvas.getBoundingClientRect();
      return { x: ((e.clientX - rect.left) / rect.width) * 300, y: ((e.clientY - rect.top) / rect.height) * 300 };
    };
    const read = () => {
      $('mix-cover').textContent = Math.round(info.coverage * 100) + '%';
      $('mix-over').textContent = Math.round(info.over * 100) + '%';
    };
    canvas.onpointerdown = (e) => {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      info.drawing = true;
      info.last = null;
    };
    canvas.onpointermove = (e) => {
      if (!info.drawing) return;
      const p = position(e);
      if (Math.hypot(p.x - 150, p.y - 150) > 122) {
        info.overCount += 1;
        info.over = clamp(info.overCount / 40);
      }
      if (info.last) {
        const dist = Math.hypot(p.x - info.last.x, p.y - info.last.y);
        if (dist < 2) return;
        strokes.appendChild(svg('line', {
          x1: info.last.x, y1: info.last.y, x2: p.x, y2: p.y,
          stroke: '#fff9f0', 'stroke-width': 24, 'stroke-linecap': 'square',
        }));
        info.coverage = Math.min(1, info.coverage + Math.min(dist, 50) / 2400);
      } else {
        strokes.appendChild(svg('rect', { x: p.x - 12, y: p.y - 12, width: 24, height: 24, fill: '#fff9f0' }));
      }
      info.last = p;
      read();
      sampleTimer += 1;
      if (sampleTimer % 12 === 0) SFX.steam();
    };
    canvas.onpointerup = () => { info.drawing = false; info.last = null; };
    canvas.onpointercancel = canvas.onpointerup;
    G.mixer = { kind: 'latte', info };
    $('mix-sample').textContent = 'Рисуй кругами — розетта или сердце';
    show('mixer');
  }

  function closeMixer() {
    const mix = G.mixer;
    hide('mixer');
    G.mixer = null;
    if (!mix) return;
    finishPour(true, clamp(mix.info.coverage - mix.info.over * 1.2));
  }

  function openDrizzle() {
    const c = G.cup;
    if (!c) return;
    if (c.milk <= 0.1) { toast('Глазурь кладут на молочный топ.', 'info'); return; }
    const canvas = $('drizzle-canvas');
    canvas.innerHTML =
      '<defs><clipPath id="drzClip"><circle cx="150" cy="150" r="126"/></clipPath></defs>' +
      '<circle cx="150" cy="150" r="140" fill="#e6c087"/>' +
      '<g id="drz-strokes" clip-path="url(#drzClip)"></g>' +
      '<circle cx="150" cy="150" r="126" fill="none" stroke="#fbf3e3" stroke-width="8" stroke-dasharray="12 8"/>';
    const strokes = canvas.querySelector('#drz-strokes');
    const info = { coverage: 0, over: 0, last: null, drawing: false, overCount: 0 };
    const position = (e) => {
      const rect = canvas.getBoundingClientRect();
      return { x: ((e.clientX - rect.left) / rect.width) * 300, y: ((e.clientY - rect.top) / rect.height) * 300 };
    };
    canvas.onpointerdown = (e) => {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      info.drawing = true;
      info.last = null;
    };
    canvas.onpointermove = (e) => {
      if (!info.drawing) return;
      const p = position(e);
      if (Math.hypot(p.x - 150, p.y - 150) > 122) { info.overCount += 1; info.over = clamp(info.overCount / 40); }
      if (info.last) {
        const dist = Math.hypot(p.x - info.last.x, p.y - info.last.y);
        if (dist > 2) {
          strokes.appendChild(svg('line', { x1: info.last.x, y1: info.last.y, x2: p.x, y2: p.y, stroke: '#3d2112', 'stroke-width': 7, 'stroke-linecap': 'square' }));
          info.coverage = Math.min(1, info.coverage + Math.min(dist, 50) / 2200);
        }
      }
      info.last = p;
      $('drz-cover').textContent = Math.round(info.coverage * 100) + '%';
      $('drz-over').textContent = Math.round(info.over * 100) + '%';
    };
    canvas.onpointerup = () => { info.drawing = false; info.last = null; };
    canvas.onpointercancel = canvas.onpointerup;
    G.mixer = { kind: 'drizzle', info };
    show('drizzle');
  }

  function closeDrizzle() {
    const mix = G.mixer;
    hide('drizzle');
    G.mixer = null;
    const c = G.cup;
    if (!mix || !c) return;
    if (mix.info.coverage >= 0.3) {
      c.drizzle = true;
      c.drizzleQuality = clamp(mix.info.coverage - mix.info.over);
      G.used.add('drizzle');
      toast('Шоколадная сетка готова 🍫', 'good');
    } else {
      c.spills += 1;
      toast('Слишком редкая сетка — не засчитано.', 'bad');
    }
    renderCup(true);
    renderStations();
    renderTags();
    renderActions();
  }

  /* =========================================================
     12. ЦИКЛ
     ========================================================= */
  function frame(ts) {
    rafId = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (ts - (G.lastTs || ts)) / 1000);
    G.lastTs = ts;
    if (G.phase !== 'playing' || G.paused) return;
    update(dt);
  }

  function update(dt) {
    G.shiftT += dt;

    G.spawnTimer -= dt;
    if (G.spawnTimer <= 0) {
      spawnCustomer();
      G.spawnTimer = Math.max(1.6, 3.4 / traffic() + rand(0.6, 1.8));
    }

    G.customers.slice().forEach((c) => {
      c.patience -= dt;
      const ratio = c.patience / c.patienceMax;
      if (!c.warned && ratio < 0.3) {
        c.warned = true;
        toast('⏳ ' + c.name + ': «' + D.line('impatient') + '»', 'bad');
        SFX.bad();
      }
      if (c.patience <= 0) leaveCustomer(c);
    });
    updateCounterLive();
    updateMachine(dt);
    renderHUD();

    if (G.grindResolveT > 0) {
      G.grindResolveT -= dt;
      if (G.grindResolveT <= 0 && G.pendingGrind !== undefined) {
        const q = G.pendingGrind;
        G.pendingGrind = undefined;
        applyGrind(q);
      }
    }
    if (G.milkResolveT > 0) {
      G.milkResolveT -= dt;
      if (G.milkResolveT <= 0 && G.milkResult) {
        const result = G.milkResult;
        G.milkResult = null;
        applyMilk(result);
      }
    }
    if (G.tipTimer > 0) {
      G.tipTimer -= dt;
      if (G.tipTimer <= 0) el.tip.hidden = true;
    }
    tutorialTick();
    if (G.shiftT >= DAY_SECONDS) endDay();
  }

  function updateMachine(dt) {
    const m = G.machine;
    if (!m) return;
    if (m.station === 'grind') {
      if (m.phase === 'run') {
        m.t += dt * m.speed;
        m.pos = (1 - Math.cos(m.t * Math.PI * 2)) / 2;
        paintProgress(m.lo, m.width, m.pos, 0);
      } else {
        m.flash += dt;
        if (m.flash > 0.6) {
          G.pendingGrind = m.quality;
          G.grindResolveT = 0.01;
          G.machine = null;
        }
      }
      return;
    }
    if (m.station === 'extract') {
      if (m.flowing) {
        m.poured = Math.min(1, m.poured + dt * m.speed);
        paintProgress(m.target - 0.07, 0.14, m.poured, m.poured);
        const info = $('flow-info');
        if (info) info.textContent = 'Цель: ' + Math.round(m.target * 100) + '% · в чашке: ' + Math.round(m.poured * 100) + '%';
        if (m.poured > m.target + 0.55) {
          finishExtract(m.poured);
          toast('Перелив! Шот горчит.', 'bad');
        }
      } else {
        paintProgress(m.target - 0.07, 0.14, m.poured, m.poured);
      }
      return;
    }
    if (m.station === 'milk' && !m.done) {
      m.speed = clamp(m.speed + (m.pressing ? -1.7 : 1.5) * dt, 0.12, 1.3);
      m.x += m.dir * m.speed * dt;
      if (m.x >= 1) { m.x = 1; m.dir = -1; }
      if (m.x <= 0) { m.x = 0; m.dir = 1; }
      const bar = $('hold-bar');
      if (bar) {
        const fill = bar.querySelector('.hold-fill');
        const zone = bar.querySelector('.hold-zone');
        if (zone) zone.style.left = (m.zone * 100).toFixed(1) + '%';
        if (fill) {
          fill.style.width = (m.x * 100).toFixed(1) + '%';
          fill.style.background = m.pressing ? 'rgba(143,207,109,0.8)' : 'rgba(226,128,58,0.65)';
        }
      }
    }
  }

  /* =========================================================
     13. СМЕНА
     ========================================================= */
  function openDay() {
    G.phase = 'playing';
    G.paused = false;
    G.cup = null;
    G.customers = [];
    G.spawnTimer = 1.5;
    G.shiftT = 0;
    G.machine = null;
    G.mixer = null;
    G.activeStation = 'bean';
    G.used.clear();
    G.totalScore = 0;
    G.milkResult = null;
    G.pendingGrind = undefined;
    G.lastPhase = null;
    G.phaseToastShown = false;
    G.statsOpen = false;
    G.cupSig = '';
    if (G.tutorial) {
      G.tutorial = null;
      el.tut.hidden = true;
      el.tutShade.hidden = true;
      clearTutGlow();
    }
    G.shift = { served: 0, paid: 0, tips: 0, ratingSum: 0, perfect: 0, fast: 0, vip: 0, art: 0, records: 0, streak: 0, bestStreak: 0, left: 0 };
    if (!state.dayGoal) state.dayGoal = makeGoal(1, meta.lastAvg || 260);
    hideAllScreens();
    renderAll();
    SFX.unlock();
    toast('☀️ Смена ' + state.day + ' началась', 'info');
    if (!meta.tutDone) startTutorial();
  }

  function endDay() {
    const shift = G.shift;
    G.phase = 'dayend';
    G.paused = true;

    const goal = state.dayGoal;
    let goalDone = false;
    if (goal) {
      goalDone = checkGoal(goal, shift);
      if (goalDone) {
        state.money += goal.reward;
        SFX.perfect();
      } else {
        state.reputation = Math.max(0, state.reputation - 1.5);
      }
    }
    const costs = 25 + state.day * 15;
    state.money -= costs;
    const average = shift.served ? shift.ratingSum / shift.served : 0;
    meta.lastAvg = shift.paid;
    saveJSON(META_KEY, meta);

    setText($('end-title'), 'Смена ' + state.day + ' закрыта');
    setText($('end-revenue'), money(shift.paid - shift.tips));
    setText($('end-tips'), money(shift.tips));
    setText($('end-costs'), '−' + money(costs));
    setText($('end-total'), money(state.money));
    setText($('end-guests'), String(shift.served) + (shift.left ? ' · ушло ' + shift.left : ''));
    setText($('end-rating'), shift.served ? average.toFixed(1) + ' ★' : '—');
    setText($('end-rep'), String(Math.floor(state.reputation)));

    let html = '';
    if (goal) {
      html += '<div><b>Цель дня:</b> ' + goal.text + '</div>';
      html += goalDone
        ? '<div class="g-ok">✔ Выполнено! Премия +' + money(goal.reward) + '</div>'
        : '<div class="g-no">✘ Не выполнено. Репутация −1.5</div>';
      html += '<div class="small muted" style="margin-top:8px">Идеальных: ' + shift.perfect +
        ' · с артом: ' + shift.art + ' · быстрых: ' + shift.fast + ' · лучшая серия: ' + shift.bestStreak + '</div>';
    }
    $('goal-result').innerHTML = html;

    state.lastGoals.push(goal ? goal.id : 'none');
    if (state.lastGoals.length > 3) state.lastGoals.shift();
    state.dayGoal = makeGoal(state.day + 1, meta.lastAvg);
    $('btn-next-day').textContent = state.day >= MAX_DAYS ? '🏆 Итоги игры' : 'Следующий день →';

    saveGame();
    renderHUD();
    show('dayend');
    SFX.bell();
  }

  function checkGoal(goal, shift) {
    switch (goal.id) {
      case 'perfect': return shift.perfect >= goal.target;
      case 'revenue': return shift.paid >= goal.target;
      case 'latte': return shift.art >= goal.target;
      case 'fast': return shift.fast >= goal.target;
      case 'streak': return shift.bestStreak >= goal.target;
      case 'vip': return shift.vip >= goal.target;
      case 'records': return shift.records >= goal.target;
      default: return false;
    }
  }

  function makeGoal(day, average) {
    let goal;
    if (day <= 1) {
      goal = { id: 'perfect', text: 'Свари 3 идеальных напитка', target: 3, reward: 70 };
    } else {
      goal = D.makeGoals(day, average, state.lastGoals.slice(-2));
      if (goal) {
        if (goal.id === 'records') goal.text = 'Открой 1 новую запись в книге рекордов';
        if (goal.id === 'revenue') goal.reward = Math.round(goal.target * 0.3);
        else goal.reward = 60 + day * 25;
      }
    }
    if (!goal) goal = { id: 'perfect', text: 'Свари 3 идеальных напитка', target: 3, reward: 80 };
    goal.done = false;
    return goal;
  }

  function nextDay() {
    if (state.money < 0) {
      gameOver('Касса ушла в минус: аренда оказалась сильнее. Увы.');
      return;
    }
    if (state.day >= MAX_DAYS) {
      winGame();
      return;
    }
    state.day += 1;
    saveGame();
    openDay();
  }

  function gameOver(reason) {
    G.phase = 'gameover';
    G.paused = true;
    hideAllScreens();
    setText($('go-reason'), reason);
    setText($('go-days'), String(state.day));
    setText($('go-records'), String(state.records.length));
    setText($('go-money'), money(state.money));
    clearSave();
    show('gameover');
    SFX.fail();
  }

  function winGame() {
    G.phase = 'winner';
    G.paused = true;
    hideAllScreens();
    const score = Math.round(G.totalScore * 10 + Math.max(0, state.money) / 10 + state.records.length * 60 + Math.max(0, state.reputation) * 25);
    setText($('win-money'), money(state.money));
    setText($('win-records'), String(state.records.length));
    setText($('win-score'), String(score));
    $('win-log').innerHTML = state.records.length
      ? state.records.map((r) => '<div>' + r.icon + ' ' + r.drink + ' — <b>' + r.name + '</b> · ' + money(r.money) + '</div>').join('')
      : '<div>Книга рекордов пуста. Легендой можно стать со следующей смены.</div>';
    meta.bestScore = Math.max(meta.bestScore || 0, score);
    saveJSON(META_KEY, meta);
    clearSave();
    show('winner');
    SFX.perfect();
  }

  /* =========================================================
     14. ЭКРАНЫ
     ========================================================= */
  function show(name) {
    const screen = el.screens[name];
    if (screen) screen.classList.add('show');
    if (name === 'menu') G.paused = true;
  }
  function hide(name) {
    const screen = el.screens[name];
    if (screen) screen.classList.remove('show');
    if (name === 'menu' && G.phase === 'playing') G.paused = false;
  }
  function hideAllScreens() {
    ['start', 'dayend', 'gameover', 'winner', 'stats', 'menu', 'mixer', 'drizzle'].forEach((key) => hide(key));
    G.statsOpen = false;
  }

  function openMenu() {
    if (G.phase !== 'playing') return;
    setText(el.soundLabel, meta.muted ? '🔇 Звук: выкл' : '🔊 Звук: вкл');
    show('menu');
  }

  function openStats() {
    if (G.phase !== 'playing' && G.phase !== 'dayend' && G.phase !== 'start') return;
    G.paused = G.phase === 'playing';
    G.statsOpen = true;
    renderStats();
    show('stats');
  }

  function closeStats() {
    G.statsOpen = false;
    hide('stats');
    if (G.phase === 'playing') {
      G.paused = false;
      saveGame();
    } else if (G.phase === 'dayend') {
      show('dayend');
    }
  }

  function renderStats() {
    const box = el.upgrades;
    box.innerHTML = '';
    UPGRADES.forEach((up) => {
      const level = state.upgrades[up.id] || 0;
      const cost = level >= up.max ? null : up.cost(level);
      const row = document.createElement('div');
      row.className = 'upgrade' + (level >= up.max ? ' owned' : '');
      row.innerHTML =
        '<div class="up-icon">' + up.icon + '</div>' +
        '<div class="up-body"><div class="up-name">' + up.name + '</div>' +
        '<div class="up-desc">' + up.desc + '</div>' +
        '<div class="up-lvl">' + '●'.repeat(level) + '○'.repeat(up.max - level) + '</div></div>';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'up-btn';
      if (level >= up.max) {
        btn.textContent = 'МАКС';
        btn.classList.add('max');
        btn.disabled = true;
      } else {
        btn.textContent = money(cost);
        btn.disabled = state.money < cost;
        btn.onclick = () => {
          if (state.money < cost) return;
          state.money -= cost;
          state.upgrades[up.id] = level + 1;
          SFX.good();
          toast(up.icon + ' ' + up.name + ': уровень ' + (level + 1), 'good');
          renderStats();
          renderHUD();
          renderStations();
          renderActions();
          saveGame();
        };
      }
      row.appendChild(btn);
      box.appendChild(row);
    });

    el.records.innerHTML = state.records.length
      ? state.records.map((r) =>
        '<div class="record"><div class="rec-top"><span class="rec-name">' + r.icon + ' ' + r.name + '</span>' +
        '<span class="rec-money">' + money(r.money) + '</span></div>' +
        '<div class="rec-tags">' + r.drink + ' · день ' + r.day + ' · ' + r.visual + '</div></div>').join('')
      : '<div class="empty-note">Пока пусто. Свари то, что запомнят.</div>';

    loadAch();
    if (el.achList) {
      el.achList.innerHTML = ACHIEVEMENTS.map((a) => {
        const got = !!meta.ach.unlocked[a.id];
        return '<div class="ach' + (got ? ' got' : '') + '"><span class="ach-icon">' + (got ? '🏆' : a.icon) + '</span>' +
          '<span class="ach-body"><b>' + a.name + '</b><i>' + a.desc + '</i></span></div>';
      }).join('');
    }

    el.recipeList.innerHTML = RECIPE_ORDER.map((id) => {
      const stat = state.recipeStats[id];
      return '<div class="recipe-line"><span>' + RECIPES[id].icon + ' ' + RECIPES[id].name + '</span><b>' +
        (stat && stat.best ? Math.round(stat.best * 100) + '%' : '—') + '</b></div>';
    }).join('');
  }

  /* =========================================================
     15. ТОСТЫ И ПОДСКАЗКИ
     ========================================================= */
  function toast(text, cls) {
    const node = document.createElement('div');
    node.className = 'toast ' + (cls || 'info');
    node.textContent = text;
    el.toasts.appendChild(node);
    setTimeout(() => node.remove(), 3200);
    while (el.toasts.children.length > 4) el.toasts.firstChild.remove();
  }

  /* =========================================================
     15.1 ОБУЧЕНИЕ: «покажи и сделай»
     ========================================================= */
  function tutSteps() {
    return [
      { id: 'order', icon: '🧾', text: 'Это гость. В кассе — его заказ: напиток, крепость, молоко и сахар. По этим параметрам он будет оценивать тебя.', next: true },
      { id: 'bean', icon: '🍒', text: 'Начинаем с зерна. Нажми на станцию «Зерно» (или клавишу 1).', station: 'bean', wait: () => !!(G.cup && G.cup.bean) },
      { id: 'grind', icon: '⚙️', text: 'Кофемолка: клик «Включить кофемолку» запустит маркер. Останови его в зелёной зоне — кнопкой «Стоп!» или Space.', station: 'grind', wait: () => !!(G.cup && G.cup.ground) },
      { id: 'extract', icon: '💧', text: 'Экстракция: нажми «Сварить шот», затем держи кнопку «Удерживай» и отпусти, когда счётчик дойдёт до цели.', station: 'extract', wait: () => !!(G.cup && G.cup.coffee > 0.04) },
      { id: 'milk', icon: '🥛', text: 'Молоко: нажми «Взбить молоко», держи полосу — стрелка замедлится, отпусти в зелёной зоне.', station: 'milk', wait: () => !!(G.cup && G.cup.milk > 0.03) },
      { id: 'pour', icon: '🫗', text: 'Влей напиток: «Простое» — быстро, «Латте-арт» — нарисуешь узор мышью.', station: 'pour', wait: () => !!(G.cup && G.cup.poured) },
      { id: 'serve', icon: '🍵', text: 'Готово! Нажми «Отдать заказ» и получи звёзды и чаевые. Дальше можешь играть без подсказок.', target: 'serve', next: true, onNext: finishTutorial },
    ];
  }

  function startTutorial() {
    G.tutorial = { active: true, index: 0, steps: tutSteps() };
    G.paused = false;
    el.tut.hidden = false;
    el.tutShade.hidden = false;
    renderTutorial();
  }

  function renderTutorial() {
    const t = G.tutorial;
    if (!t || !t.active) return;
    const step = t.steps[t.index];
    if (!step) { finishTutorial(); return; }
    setText(el.tutStep, 'ШАГ ' + (t.index + 1) + ' / ' + t.steps.length);
    setText(el.tutText, step.text);
    setText(el.tutIcon, step.icon);
    el.tutNext.hidden = !step.next;
    tutorialPoint();
  }

  function tutorialTarget(step) {
    if (step.target === 'serve') return el.serve;
    if (step.station) {
      const st = el.stations.querySelector('[data-station="' + step.station + '"]');
      if (G.activeStation === step.station && el.actions.children.length) return el.actions.children[0];
      return st;
    }
    return null;
  }

  function tutorialPoint() {
    const t = G.tutorial;
    if (!t || !t.active) return;
    clearTutGlow();
    const step = t.steps[t.index];
    if (step.next) {
      el.tutShade.style.setProperty('--hole-w', '0px');
      el.tutShade.style.setProperty('--hole-h', '0px');
      return;
    }
    const target = tutorialTarget(step);
    if (!target) return;
    target.classList.add('tut-glow');
    const rect = target.getBoundingClientRect();
    el.tutShade.style.setProperty('--hole-x', rect.left + 'px');
    el.tutShade.style.setProperty('--hole-y', rect.top + 'px');
    el.tutShade.style.setProperty('--hole-w', rect.width + 'px');
    el.tutShade.style.setProperty('--hole-h', rect.height + 'px');
  }

  function clearTutGlow() {
    document.querySelectorAll('.tut-glow').forEach((n) => n.classList.remove('tut-glow'));
  }

  function tutorialTick() {
    const t = G.tutorial;
    if (!t || !t.active) return;
    const step = t.steps[t.index];
    if (!step) { finishTutorial(); return; }
    if (step.wait && step.wait()) advanceTutorial();
    else if (!step.next) tutorialPoint();
  }

  function advanceTutorial() {
    const t = G.tutorial;
    if (!t || !t.active) return;
    clearTutGlow();
    t.index += 1;
    SFX.pop();
    if (t.index >= t.steps.length) { finishTutorial(); return; }
    renderTutorial();
    renderStations();
    renderActions();
  }

  function finishTutorial() {
    G.tutorial = null;
    el.tutNext.hidden = true;
    el.tut.hidden = true;
    el.tutShade.hidden = true;
    clearTutGlow();
    meta.tutDone = true;
    saveJSON(META_KEY, meta);
    renderStations();
    renderActions();
    toast('Обучение пройдено — удачи, бариста! ☕', 'good');
  }

  function skipTutorial() {
    finishTutorial();
  }

  const TIPS = {
    bean: 'Шаг 1: загрузи зерно — начнётся помол.',
    grind: 'Шаг 2: останови бегающий маркер в зелёной зоне. Не спеши, маркер не наказывает за паузу.',
    extract: 'Шаг 3: держи кнопку — шот льётся. Отпусти, когда счётчик дойдёт до цели.',
    milk: 'Шаг 4: держи — стрелка замедляется. Отпусти в зелёной зоне, и пена будет как нужно.',
    pour: 'Шаг 5: «простое» — быстро, «латте-арт» — рисуй мышью. Больше покрытие — лучше.',
    ice: 'Шаг 6: лёд для холодных напитков. В горячий кофе — нельзя.',
    syrup: 'Шаг 7: сироп и сахар только по заказу. Лишний сироп — минус.',
    drizzle: 'Шаг 8: глазурь на молочный топ — плотная сетка важнее скорости.',
  };

  function toggleTip() {
    if (el.tip.hidden === false) {
      el.tip.hidden = true;
      return;
    }
    const text = TIPS[G.activeStation] || 'Выбери станцию, подсказка обновится.';
    el.tip.innerHTML = '<div class="tip-title">подсказка</div>' + text;
    el.tip.hidden = false;
    G.tipTimer = 9;
  }

  /* =========================================================
     16. КЛАВИАТУРА
     ========================================================= */
  function onKeyDown(e) {
    if (e.repeat) return;
    if (document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
    if (G.mixer) return;

    if (e.key === 'Escape') {
      if (G.tutorial && G.tutorial.active) { skipTutorial(); return; }
      if (el.screens.stats.classList.contains('show')) { closeStats(); return; }
      if (el.screens.menu.classList.contains('show')) { hide('menu'); return; }
      if (el.screens.mixer.classList.contains('show')) { hide('mixer'); G.mixer = null; return; }
      if (el.screens.drizzle.classList.contains('show')) { hide('drizzle'); G.mixer = null; return; }
      openMenu();
      return;
    }
    if (G.phase !== 'playing' || G.paused) return;

    if (e.key >= '1' && e.key <= '8') {
      e.preventDefault();
      setStation(STATIONS[Number(e.key) - 1].id);
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      spaceDown();
      return;
    }
    if (e.code === 'Enter') { e.preventDefault(); serve(); return; }
    if (e.key === 's' || e.key === 'S') { openStats(); return; }
    if (e.key === 'h' || e.key === 'H') { toggleTip(); return; }
    if (e.key === 'd' || e.key === 'D') { dumpCup(); }
  }

  function onKeyUp(e) {
    if (e.code === 'Space') spaceUp();
  }

  function spaceDown() {
    const m = G.machine;
    if (m && m.station === 'grind') { stopGrind(); return; }
    if (m && m.station === 'extract') { startFlow(); return; }
    if (m && m.station === 'milk') { m.pressing = true; return; }
    switch (G.activeStation) {
      case 'bean': loadBean(); break;
      case 'grind': startGrind(); break;
      case 'extract': startExtract(); break;
      case 'milk': startMilk(); break;
      case 'pour': pourSimple(); break;
      case 'ice': addIce(); break;
      case 'syrup': cycleSugar(); break;
      case 'drizzle': openDrizzle(); break;
    }
  }

  function spaceUp() {
    const m = G.machine;
    if (!m) return;
    if (m.station === 'extract') stopFlow();
    if (m.station === 'milk') {
      m.pressing = false;
      stopMilk();
    }
  }

  /* =========================================================
     17. ХРАНЕНИЕ
     ========================================================= */
  function saveGame() {
    if (G.phase === 'gameover' || G.phase === 'winner') return;
    saveJSON(SAVE_KEY, {
      day: state.day, money: state.money, reputation: state.reputation,
      records: state.records, recipeStats: state.recipeStats,
      lastGoals: state.lastGoals, dayGoal: state.dayGoal, upgrades: state.upgrades,
    });
  }
  function clearSave() {
    try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ }
  }
  function applySave(data) {
    state.day = data.day || 1;
    state.money = typeof data.money === 'number' ? data.money : 300;
    state.reputation = data.reputation || 0;
    state.records = Array.isArray(data.records) ? data.records : [];
    state.recipeStats = data.recipeStats || {};
    state.lastGoals = data.lastGoals || [];
    state.dayGoal = data.dayGoal || null;
    state.upgrades = Object.assign(freshState().upgrades, data.upgrades || {});
  }

  /* =========================================================
     18. СТАРТ
     ========================================================= */
  function renderAll() {
    renderHUD();
    renderCounter();
    renderStations();
    renderCup(true);
    renderActions();
    renderTags();
    resetProgress();
    updateBottomButtons();
    renderHint();
  }

  function boot() {
    cacheEls();
    bindEvents();
    SFX.setMuted(meta.muted);
    setText(el.soundLabel, meta.muted ? '🔇 Звук: выкл' : '🔊 Звук: вкл');
    G.phase = 'start';
    const saved = loadJSON(SAVE_KEY, null);
    if (saved) applySave(saved);
    if (!state.dayGoal) state.dayGoal = makeGoal(state.day, meta.lastAvg || 260);
    renderAll();
    el.hint.textContent = 'Выбери смену на стартовом экране';
    renderStartScreen(saved);
    show('start');
    rafId = requestAnimationFrame(frame);
  }

  function renderStartScreen(saved) {
    const continueBtn = $('btn-continue');
    const restartBtn = $('btn-restart');
    if (saved) {
      continueBtn.classList.remove('hidden');
      restartBtn.classList.remove('hidden');
      setText($('cont-day'), String(saved.day || 1));
      setText($('btn-start'), '▶ Новая игра');
      setText($('st-start-day'), String(saved.day || 1));
      setText($('st-start-money'), money(typeof saved.money === 'number' ? saved.money : 300));
      setText($('st-start-records'), String((saved.records || []).length));
    } else {
      continueBtn.classList.add('hidden');
      restartBtn.classList.add('hidden');
      setText($('btn-start'), '▶ Открыть смену');
      setText($('st-start-day'), '1');
      setText($('st-start-money'), money(300));
      setText($('st-start-records'), '0');
    }
  }

  function startNewGame() {
    SFX.unlock();
    clearSave();
    Object.assign(state, freshState());
    state.dayGoal = makeGoal(1, meta.lastAvg || 260);

    const welcome = $('tut-welcome');
    if (!meta.tutDone && welcome) {
      hide('start');                        // ← ПРЯЧЕМ СТАРТОВЫЙ ЭКРАН
      welcome.classList.add('show');
      toast('Можно начать с обучения.', 'info');
      return; // Ждём, пока игрок нажмёт кнопку в туториале
    }
    openDay();
  }

  function continueGame() {
    SFX.unlock();
    const saved = loadJSON(SAVE_KEY, null);
    if (saved) applySave(saved);
    if (!state.dayGoal) state.dayGoal = makeGoal(state.day, meta.lastAvg || 260);
    openDay();
  }

  function resetToStart() {
    clearSave();
    Object.assign(state, freshState());
    G.phase = 'start';
    G.paused = false;
    G.cup = null;
    G.customers = [];
    G.machine = null;
    G.mixer = null;
    G.used.clear();
    if (G.tutorial) {
      G.tutorial = null;
      el.tut.hidden = true;
      el.tutShade.hidden = true;
      clearTutGlow();
    }
    hideAllScreens();
    renderStartScreen(null);
    renderAll();
    show('start');
  }

  /* =========================================================
     19. СОБЫТИЯ
     ========================================================= */
  function bindEvents() {
    el.stations.addEventListener('click', (e) => {
      if (e.target.closest('.latte-btn')) return;
      const btn = e.target.closest('.station');
      if (btn) setStation(btn.dataset.station);
    });
    el.art.addEventListener('click', (e) => {
      e.stopPropagation();
      openMixer();
    });

    el.serve.onclick = () => {
      serve();
      tutorialTick();
    };
    el.dump.onclick = dumpCup;
    $('toggle-tips').onclick = toggleTip;
    $('btn-menu').onclick = openMenu;
    $('btn-stats').onclick = () => {
      if (el.screens.stats.classList.contains('show')) { closeStats(); return; }
      openStats();
    };
    $('btn-stats-close').onclick = closeStats;
    $('btn-stats-done').onclick = closeStats;
    $('btn-resume').onclick = () => hide('menu');
    $('btn-menu-stats').onclick = openStats;
    $('btn-sound').onclick = () => {
      meta.muted = !meta.muted;
      SFX.setMuted(meta.muted);
      saveJSON(META_KEY, meta);
      setText(el.soundLabel, meta.muted ? '🔇 Звук: выкл' : '🔊 Звук: вкл');
    };
    $('btn-menu-restart').onclick = () => {
      if (confirm('Начать новую игру? Прогресс пропадёт.')) resetToStart();
    };
    $('btn-reset-progress').onclick = () => {
      if (confirm('Сбросить весь прогресс?')) resetToStart();
    };

    $('btn-start').onclick = startNewGame;
    $('btn-continue').onclick = continueGame;
    $('btn-restart').onclick = () => {
      if (confirm('Начать новую игру?')) resetToStart();
    };
    $('btn-open-stats').onclick = openStats;
    $('btn-next-day').onclick = nextDay;
    $('btn-go-restart').onclick = resetToStart;
    $('btn-win-restart').onclick = resetToStart;

    $('btn-mix-cancel').onclick = () => { hide('mixer'); G.mixer = null; };
    $('btn-mix-done').onclick = closeMixer;
    $('btn-drz-cancel').onclick = () => { hide('drizzle'); G.mixer = null; };
    $('btn-drz-done').onclick = closeDrizzle;

    el.tutNext.onclick = () => advanceTutorial();
    el.tutSkip.onclick = () => skipTutorial();
    
    // ИСПРАВЛЕННЫЕ ОБРАБОТЧИКИ ТУТОРИАЛА
    $('tut-welcome-skip').onclick = () => {
      $('tut-welcome').classList.remove('show');
      meta.tutDone = true;
      saveJSON(META_KEY, meta);
      openDay();
    };
    $('tut-welcome-start').onclick = () => {
      $('tut-welcome').classList.remove('show');
      openDay();
    };

    window.addEventListener('resize', () => {
      if (G.tutorial && G.tutorial.active) tutorialPoint();
    });

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    document.addEventListener('pointerdown', () => SFX.unlock(), { once: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && G.phase === 'playing' && !G.paused) openMenu();
    });
  }

  /* =========================================================
     20. ИНИТ
     ========================================================= */
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.MOKKO = { state, G, RECIPES, DAY_SECONDS };
})();