/* =========================================================
   Кофейня «МОККО» — dop.js
   Вспомогательный модуль: звук, эффекты, имена гостей,
   ежедневные задания и «тексты настроения».
   Подключается до main.js и выставляет window.DOP.
   ========================================================= */
(function () {
  'use strict';

  /* --------------------------------------------------------
     1. МАТЕМАТИКА И МЕЛОЧИ
     -------------------------------------------------------- */
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const randInt = (a, b) => Math.floor(rand(a, b + 1));
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** Взвешенный выбор: items = [{w: number, ...}] */
  function weighted(items, weightKey = 'w') {
    let total = 0;
    for (const it of items) total += Math.max(0, it[weightKey] || 0);
    let r = Math.random() * total;
    for (const it of items) {
      r -= Math.max(0, it[weightKey] || 0);
      if (r <= 0) return it;
    }
    return items[items.length - 1];
  }

  const money = (n) => {
    const v = Math.round(n);
    return v.toLocaleString('ru-RU').replace(/\u00a0/g, ' ') + ' ₽';
  };

  const fmt1 = (n) => (Math.round(n * 10) / 10).toFixed(1);

  function seedFrom(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  /** Детерминированный «шум» 0..1 по паре чисел (для гранки зерна). */
  function hash01(a, b = 0, c = 0) {
    let h = Math.imul(a + 0x9e37, 0x85ebca6b) ^ Math.imul(b + 0x7f4a, 0xc2b2ae35) ^ Math.imul(c + 0x27d4, 0x165667b1);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 13;
    return (h >>> 0) / 4294967296;
  }

  /* --------------------------------------------------------
     2. ИМЕНА И ХАРАКТЕРЫ
     -------------------------------------------------------- */
  const NAMES = [
    'Марина', 'Артём', 'Оля', 'Денис', 'Катя', 'Илья', 'Света', 'Максим',
    'Женя', 'Настя', 'Кирилл', 'Полина', 'Сергей', 'Алиса', 'Влад', 'Даша',
    'Гоша', 'Лиза', 'Никита', 'Вика', 'Лёха', 'Юля', 'Тимур', 'Аня',
    'Борис', 'Рита', 'Стас', 'Мила', 'Дима', 'Оксана',
  ];

  const CUSTOMER_TYPES = [
    { id: 'student',   icon: '🎒', label: 'Студент',     patience: 1.15, tips: 0.6,  weight: 22 },
    { id: 'walker',    icon: '🚶', label: 'Прохожий',    patience: 1.0,  tips: 1.0,  weight: 26 },
    { id: 'regular',   icon: '😊', label: 'Постоянный',  patience: 1.05, tips: 1.35, weight: 16 },
    { id: 'worker',    icon: '💼', label: 'Офисный',     patience: 0.85, tips: 1.2,  weight: 18 },
    { id: 'critic',    icon: '🧐', label: 'Критик',      patience: 0.8,  tips: 1.5,  weight: 10, strict: 1.25 },
    { id: 'vip',       icon: '👔', label: 'VIP',         patience: 1.0,  tips: 3.0,  weight: 8 },
  ];

  /* --------------------------------------------------------
     3. ЗВУК (WebAudio, без файлов)
     -------------------------------------------------------- */
  class Sfx {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.muted = false;
    }

    /** Создать AudioContext лениво (после жеста пользователя). */
    unlock() {
      try {
        if (!this.ctx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return;
          this.ctx = new AC();
          this.master = this.ctx.createGain();
          this.master.gain.value = 0.32;
          this.master.connect(this.ctx.destination);
        }
        if (this.ctx.state === 'suspended') this.ctx.resume();
      } catch (e) { /* звук не критичен */ }
    }

    setMuted(m) {
      this.muted = !!m;
      if (this.master) this.master.gain.value = m ? 0 : 0.32;
    }

    tone(freq, dur, opts = {}) {
      if (!this.ctx || this.muted) return;
      const { type = 'sine', gain = 0.15, slide = null, delay = 0, attack = 0.01 } = opts;
      try {
        const ctx = this.ctx;
        const t0 = ctx.currentTime + delay;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t0);
        if (slide != null) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t0 + dur);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(g).connect(this.master);
        osc.start(t0);
        osc.stop(t0 + dur + 0.05);
      } catch (e) { /* ignore */ }
    }

    noise(dur, opts = {}) {
      if (!this.ctx || this.muted) return;
      const { gain = 0.1, delay = 0, highpass = 200, lowpass = 6000 } = opts;
      try {
        const ctx = this.ctx;
        const t0 = ctx.currentTime + delay;
        const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = highpass;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = lowpass;
        const g = ctx.createGain();
        g.gain.value = gain;
        src.connect(hp).connect(lp).connect(g).connect(this.master);
        src.start(t0);
      } catch (e) { /* ignore */ }
    }

    click()   { this.tone(520, 0.06, { type: 'triangle', gain: 0.08, slide: 380 }); }
    pop()     { this.tone(660, 0.09, { type: 'sine', gain: 0.12, slide: 990 }); }
    good()    { this.tone(784, 0.1, { type: 'triangle', gain: 0.13 }); this.tone(1175, 0.16, { type: 'triangle', gain: 0.1, delay: 0.08 }); }
    perfect() { ['C6', 'E6', 'G6', 'C7'].forEach((_, i) => this.tone(1046 * Math.pow(2, [0, 4, 7, 12][i] / 12), 0.18, { type: 'triangle', gain: 0.1, delay: i * 0.06 })); }
    bad()     { this.tone(200, 0.25, { type: 'sawtooth', gain: 0.09, slide: 110 }); }
    reject()  { this.tone(330, 0.12, { type: 'square', gain: 0.06 }); this.tone(220, 0.2, { type: 'square', gain: 0.06, delay: 0.1 }); }
    coin()    { this.tone(1320, 0.08, { type: 'square', gain: 0.05 }); this.tone(1760, 0.16, { type: 'square', gain: 0.05, delay: 0.07 }); }
    steam()   { this.noise(0.7, { gain: 0.06, highpass: 1200, lowpass: 7000 }); }
    ice()     { this.noise(0.16, { gain: 0.12, highpass: 2500, lowpass: 9000 }); this.tone(1500, 0.07, { type: 'triangle', gain: 0.06 }); }
    grinder() { this.noise(0.5, { gain: 0.05, highpass: 400, lowpass: 2500 }); this.tone(140, 0.5, { type: 'sawtooth', gain: 0.03, slide: 120 }); }
    drip()    { this.tone(900, 0.05, { type: 'sine', gain: 0.05, slide: 1400 }); }
    bell()    { this.tone(880, 0.6, { type: 'sine', gain: 0.1 }); this.tone(1320, 0.8, { type: 'sine', gain: 0.06, delay: 0.05 }); }
    fail()    { this.tone(392, 0.3, { type: 'sawtooth', gain: 0.07 }); this.tone(311, 0.35, { type: 'sawtooth', gain: 0.07, delay: 0.18 }); this.tone(233, 0.5, { type: 'sawtooth', gain: 0.07, delay: 0.36 }); }
  }

  /* --------------------------------------------------------
     4. ЧАСТИЦЫ НА DOM
     -------------------------------------------------------- */
  const Floaters = {
    layer: null,
    ensure() {
      if (!this.layer) {
        this.layer = document.getElementById('fx-layer');
        if (!this.layer) {
          this.layer = document.createElement('div');
          this.layer.id = 'fx-layer';
          document.body.appendChild(this.layer);
        }
      }
      return this.layer;
    },
    /** Всплывающий текст: +12 ₽, «Отлично!» и т.п. */
    float(x, y, text, cls = '') {
      const layer = this.ensure();
      const el = document.createElement('div');
      el.className = 'floater ' + cls;
      el.textContent = text;
      el.style.left = x + 'px';
      el.style.top = y + 'px';
      layer.appendChild(el);
      setTimeout(() => el.remove(), 1100);
    },
    /** Вспышка-звёздочки из точки. */
    burst(x, y, emoji = '✨', count = 8) {
      const layer = this.ensure();
      for (let i = 0; i < count; i++) {
        const el = document.createElement('div');
        el.className = 'spark';
        el.textContent = emoji;
        el.style.left = x + 'px';
        el.style.top = y + 'px';
        const ang = (Math.PI * 2 * i) / count + rand(-0.3, 0.3);
        const dist = rand(40, 110);
        el.style.setProperty('--dx', Math.cos(ang) * dist + 'px');
        el.style.setProperty('--dy', Math.sin(ang) * dist + 'px');
        layer.appendChild(el);
        setTimeout(() => el.remove(), 800);
      }
    },
    /** Пар над чашкой. */
    steamAt(el, count = 4) {
      if (!el) return;
      const r = el.getBoundingClientRect();
      for (let i = 0; i < count; i++) {
        const p = document.createElement('div');
        p.className = 'steam-puff';
        p.style.left = r.left + r.width / 2 + rand(-r.width * 0.15, r.width * 0.15) + 'px';
        p.style.top = r.top + r.height * 0.3 + 'px';
        p.style.animationDelay = i * 0.18 + 's';
        this.ensure().appendChild(p);
        setTimeout(() => p.remove(), 3000);
      }
    },
    clear() {
      if (this.layer) this.layer.innerHTML = '';
    },
  };

  /* --------------------------------------------------------
     5. ИМЕНА РЕКОРДОВ (для книги рекордов)
     -------------------------------------------------------- */
  const RECORD_TITLES = {
    'Классика': 'Чернильный барон',
    'Латте': 'Фея пены',
    'Капучино': 'Облачный страж',
    'Флэт уайт': 'Плоский сэр',
    'Раф': 'Шёлковый ветер',
    'Мокко': 'Шоколадный герцог',
    'Айс-латте': 'Ледяной лекарь',
    'Аффогато': 'Скандинавский огонь',
    'Кола': 'Доктор газировки',
    'Эспрессо': 'Тёмный рыцарь',
  };

  function recordName(recipeId, day, salt = Math.random()) {
    const base = RECORD_TITLES[recipeId] || 'Легенда бара';
    const suffixes = ['', ' II', ' III', ' молодой', ' старший', ' и компания', ' из Мокко', ' двора'];
    const si = Math.floor(salt * suffixes.length);
    return base + suffixes[si] + ' · д.' + day;
  }

  /* --------------------------------------------------------
     6. ЕЖЕДНЕВНЫЕ ЗАДАНИЯ
     -------------------------------------------------------- */
  const GOAL_POOL = [
    {
      id: 'perfect',
      make(d) {
        const n = Math.min(3 + d, 7);
        return { id: 'perfect', text: `Свари ${n} идеальных напитков`, target: n, reward: 60 + d * 35 };
      },
    },
    {
      id: 'revenue',
      make() {
        return { id: 'revenue', text: 'Выручка за день не меньше {{money}}', targetMoney: true, reward: 55 };
      },
    },
    {
      id: 'latte',
      make(d) {
        const n = Math.min(1 + Math.floor(d / 2), 4);
        return { id: 'latte', text: `Выполни ${n} заказ${n > 1 ? 'а' : ''} с латте-артом`, target: n, reward: 45 + d * 20 };
      },
    },
    {
      id: 'fast',
      make(d) {
        const n = Math.min(1 + d, 4);
        return { id: 'fast', text: `Отдай ${n} заказ${n > 1 ? 'а' : ''} за 12 секунд`, target: n, reward: 50 + d * 25 };
      },
    },
    {
      id: 'streak',
      make(d) {
        const n = Math.min(3 + d, 8);
        return { id: 'streak', text: `Без провалов: ${n} хороших оценок подряд`, target: n, reward: 45 + d * 30 };
      },
    },
    {
      id: 'vip',
      make(d) {
        const n = Math.min(1 + Math.floor(d / 3), 3);
        return { id: 'vip', text: `Отлично обслужи ${n} VIP-гост${n > 1 ? 'ей' : 'я'} (оценка ≥ 4.5)`, target: n, reward: 80 + d * 40 };
      },
    },
    {
      id: 'records',
      make(d) {
        const n = 1;
        return { id: 'records', text: 'Впиши ещё 1 запись в книгу рекордов', target: n, reward: 70 + d * 25 };
      },
    },
  ];

  /**
   * Сгенерировать задание дня.
   * @param {number} day номер дня (1..)
   * @param {number} avgRevenue средняя выручка за прошлый день
   * @param {string[]} recentIds id последних заданий (не повторяем)
   */
  function makeGoals(day, avgRevenue, recentIds = []) {
    const pool = GOAL_POOL.filter((g) => !recentIds.includes(g.id));
    const goal = pick(pool.length ? pool : GOAL_POOL).make(day);
    if (goal.targetMoney) {
      const base = Math.max(220, Math.round((avgRevenue || 260) * 1.15 / 10) * 10);
      goal.target = base;
      goal.text = goal.text.replace('{{money}}', money(base));
    }
    return goal;
  }

  /* --------------------------------------------------------
     7. ФРАЗЫ ГОСТЕЙ
     -------------------------------------------------------- */
  const LINES = {
    order: [
      'Мне, пожалуйста: {name}. Спасибо!',
      'Привет! Хочу {name}. Можно?',
      'Один {name}, без лишних разговоров.',
      'А {name} у вас делают? Отлично.',
      'Мне {name} — и побыстрее, у меня встреча.',
      'Ой… да, {name}. Пожалуйста.',
      'Дайте {name}. Я всю ночь о нём думал.',
    ],
    perfect: [
      'Это лучшее, что я пил за месяц!',
      'Идеально. Вернусь сюда завтра.',
      'Вы колдун, а не бариста!',
      'Ого. Вот это уровень.',
      'Мама... В жизни такой вкусный кофе не пила.',
    ],
    good: [
      'Спасибо, очень вкусно.',
      'Хороший кофе. До свидания.',
      'Норм, возьму ещё как-нибудь.',
      'Ммм, как надо. Спасибо!',
    ],
    meh: [
      'Ну... сойдёт.',
      'Могло быть и лучше, но спасибо.',
      'Хм. Не совсем то, что я хотел.',
      'Спасибо... наверное.',
    ],
    bad: [
      'Это вообще не то, что я просил.',
      'Ужас. Больше не приду.',
      'Да ладно?! Ну и кофе у вас.',
      'Я это пить не буду. Печально.',
    ],
    impatient: [
      'Сколько можно ждать?!',
      'Моё время дорого стоит, знаете ли.',
      'Тут вообще работают или нет?',
      'Ну где мой кофе?!',
    ],
    leave: [
      'Всё, я ухожу. Без кофе.',
      'Так и не дождался. До свидания.',
      'Сервис — ноль. Я обиделся.',
    ],
    vip: [
      'Не подведите, у меня гости.',
      'Мой кофе должен быть безупречен. Как всегда.',
      'Ставлю на вас всё своё настроение.',
    ],
  };

  function line(key, vars = {}) {
    let s = pick(LINES[key] || ['…']);
    for (const k in vars) s = s.split('{' + k + '}').join(vars[k]);
    return s;
  }

  function moodIcon(patienceRatio) {
    if (patienceRatio > 0.65) return '🙂';
    if (patienceRatio > 0.35) return '😐';
    if (patienceRatio > 0.15) return '😠';
    return '🤬';
  }

  /* --------------------------------------------------------
     8. ЭКСПОРТ
     -------------------------------------------------------- */
  const DOP = {
    // math
    clamp, lerp, rand, randInt, pick, shuffle, weighted, money, fmt1, seedFrom, hash01,
    // customer types
    NAMES, CUSTOMER_TYPES,
    // audio
    sfx: new Sfx(),
    // fx
    Floaters,
    // records / goals / lines
    recordName, makeGoals, line, moodIcon,
  };

  if (typeof window !== 'undefined') window.DOP = DOP;
  if (typeof module !== 'undefined' && module.exports) module.exports = DOP;
})();
