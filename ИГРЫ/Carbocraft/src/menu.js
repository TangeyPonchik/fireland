// Главное меню, экран настроек и экран «Об игре».
// Вся разметка уже в index.html; здесь — только логика показа и построение контролов.

import { SETTINGS, GROUPS, defaults, load, save, resetSaved } from './settings.js';

const $ = (id) => document.getElementById(id);

// Русское склонение: 1 блок, 2 блока, 5 блоков.
function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

export function createMenuUI({ onPlay, onApplySettings, onResetSettings, getStats, onOverlayChange }) {
  const mainmenuEl = $('mainmenu');
  const settingsEl = $('settings');
  const aboutEl = $('about');
  const pauseEl = $('pause');

  const tabsEl = $('settings-tabs');
  const bodyEl = $('settings-body');

  let values = load();
  let activeGroup = GROUPS[0].id;

  const visible = (el) => !!el && !el.classList.contains('hidden');

  // ---------- Настройки: построение контролов ----------
  function fmt(key, v) {
    const s = SETTINGS[key];
    if (s.type === 'toggle') return '';
    if (s.type === 'select') return '';
    // шаг 1 и кратность — целые; иначе два знака
    return (s.step >= 1 && Number.isInteger(s.step)) ? String(v) : Number(v).toFixed(2);
  }

  function buildTabs() {
    tabsEl.innerHTML = '';
    for (const g of GROUPS) {
      const t = document.createElement('div');
      t.className = 'tab' + (g.id === activeGroup ? ' active' : '');
      t.textContent = g.title;
      t.addEventListener('click', () => { activeGroup = g.id; buildTabs(); buildBody(); });
      tabsEl.appendChild(t);
    }
  }

  function buildBody() {
    bodyEl.innerHTML = '';
    const keys = Object.keys(SETTINGS).filter(k => SETTINGS[k].group === activeGroup);

    for (const key of keys) {
      const s = SETTINGS[key];
      const row = document.createElement('div');
      row.className = 'setrow';

      const left = document.createElement('div');
      const lab = document.createElement('div');
      lab.className = 'set-label';
      lab.textContent = s.label;
      left.appendChild(lab);
      if (s.hint) {
        const hint = document.createElement('div');
        hint.className = 'set-hint';
        hint.textContent = s.hint;
        left.appendChild(hint);
      }
      row.appendChild(left);

      const ctrl = document.createElement('div');
      ctrl.className = 'set-ctrl';

      if (s.type === 'range') {
        const input = document.createElement('input');
        input.type = 'range';
        input.min = s.min; input.max = s.max; input.step = s.step;
        input.value = values[key];

        const val = document.createElement('div');
        val.className = 'set-val';
        val.textContent = fmt(key, values[key]);

        input.addEventListener('input', () => {
          values[key] = Number(input.value);
          val.textContent = fmt(key, values[key]);
          commit();
        });
        ctrl.appendChild(input);
        ctrl.appendChild(val);
      } else if (s.type === 'toggle') {
        const wrap = document.createElement('label');
        wrap.className = 'switch';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = !!values[key];
        const track = document.createElement('span');
        track.className = 'track';
        const knob = document.createElement('span');
        knob.className = 'knob';
        wrap.appendChild(input); wrap.appendChild(track); wrap.appendChild(knob);
        input.addEventListener('change', () => {
          values[key] = input.checked;
          commit();
        });
        ctrl.appendChild(wrap);
      } else if (s.type === 'select') {
        const sel = document.createElement('select');
        for (const o of s.options) {
          const opt = document.createElement('option');
          opt.value = o.value;
          opt.textContent = o.label;
          if (o.value === values[key]) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.addEventListener('change', () => {
          // значения в опциях числовые — приводим обратно
          values[key] = Number(sel.value);
          commit();
        });
        ctrl.appendChild(sel);
      }

      row.appendChild(ctrl);
      bodyEl.appendChild(row);
    }
  }

  let saveTimer = 0;
  function commit() {
    onApplySettings(values);
    // запись в localStorage — не на каждый пиксель ползунка
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => save(values), 250);
  }

  // ---------- Переключение экранов ----------
  // Пока поверх игры открыт любой экран (настройки, «Об игре»), управление
  // персоной выключено, и пауза не даёт его случайно включить. Слайдеры и
  // кнопки при этом кликаются свободно: замка мыши на этих экранах нет.
  function syncPlayerLock() {
    const overlayOpen = visible(settingsEl) || visible(aboutEl);
    if (typeof onOverlayChange === 'function') onOverlayChange(overlayOpen);
  }

  function show(el) {
    for (const e of [mainmenuEl, settingsEl, aboutEl, pauseEl]) if (e) e.classList.add('hidden');
    if (el) el.classList.remove('hidden');
    syncPlayerLock();
  }

  function openSettings() {
    buildTabs();
    buildBody();
    show(settingsEl);
  }

  function openAbout() {
    const seedEl = $('about-seed');
    if (seedEl) seedEl.textContent = String(getStats().seed);
    const st = $('about-stats');
    if (st) {
      const s = getStats();
      const bl = plural(s.blocks, 'вид блоков', 'вида блоков', 'видов блоков');
      const ch = plural(s.chunks, 'чанк', 'чанка', 'чанков');
      st.textContent = `${s.blocks} ${bl}, ${s.tiles} текстур. ` +
        `${s.chunks} ${ch} загружено.`;
    }
    show(aboutEl);
  }

  // ---------- Кнопки ----------
  $('mm-play').addEventListener('click', () => { show(null); onPlay(); });
  $('mm-settings').addEventListener('click', openSettings);
  $('mm-about').addEventListener('click', openAbout);

  $('st-back').addEventListener('click', () => show(onSettingsBackTarget()));
  $('about-back').addEventListener('click', () => show(onSettingsBackTarget()));

  $('st-reset').addEventListener('click', () => {
    resetSaved();
    values = defaults();
    onResetSettings(values);
    buildBody();
  });

  // Из паузы: настройки и «Об игре» открываются поверх, возврат — обратно в паузу.
  $('btn-pause-settings').addEventListener('click', () => {
    buildTabs(); buildBody();
    pauseEl.classList.add('hidden');
    show(settingsEl);
  });
  $('btn-pause-about').addEventListener('click', () => {
    openAbout();
    pauseEl.classList.add('hidden');
  });

  // Esc на экранах меню возвращает на шаг назад, не открывая паузу
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Escape') return;
    if (!settingsEl.classList.contains('hidden')) {
      e.stopPropagation();
      // если игра уже запущена — вернёмся в паузу, иначе в главное меню
      show(onSettingsBackTarget());
    } else if (!aboutEl.classList.contains('hidden')) {
      e.stopPropagation();
      show(onSettingsBackTarget());
    }
  }, true);

  function onSettingsBackTarget() {
    return getStats().playing ? pauseTarget : mainmenuEl;
  }

  const pauseTarget = pauseEl;

  // Версия в углу главного меню
  const verEl = $('mm-version');
  if (verEl) verEl.textContent = `v1.2 · ${getStats().blocks} ${plural(getStats().blocks, 'блок', 'блока', 'блоков')}`;

  return {
    values: () => values,
    openMain() { show(mainmenuEl); },
    openSettings,
    openAbout,
    hideAll() { show(null); },
    showPause() { show(null); pauseEl.classList.remove('hidden'); },
  };
}
