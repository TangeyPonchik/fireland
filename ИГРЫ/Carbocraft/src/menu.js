// Главное меню, экран настроек и экран «Об игре».
// Вся разметка уже в index.html; здесь — только логика показа и построение контролов.

import {
  SETTINGS, GROUPS, QUALITY_PRESETS, defaults, load, save, resetSaved, applyQualityPreset,
} from './settings.js';

const $ = (id) => document.getElementById(id);

// Русское склонение: 1 блок, 2 блока, 5 блоков.
function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

export function createMenuUI({
  onOpenWorld, onNewWorld, onDeleteWorld, getWorlds,
  onApplySettings, onResetSettings, getStats, onOverlayChange,
}) {
  const mainmenuEl = $('mainmenu');
  const settingsEl = $('settings');
  const aboutEl = $('about');
  const pauseEl = $('pause');
  const worldsEl = $('worlds');
  const worldsListEl = $('worlds-list');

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
      row.className = 'setrow' + (s.type === 'quality' ? ' setrow-quality' : '');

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
      } else if (s.type === 'quality') {
        // Пять состояний качества — вертикальный радиопереключатель.
        // Подсказка у каждого состояния своя, показывается при наведении и
        // фокусе с клавиатуры (title + видимая role="tooltip").
        const wrap = document.createElement('div');
        wrap.className = 'quality-switch';
        wrap.setAttribute('role', 'radiogroup');
        wrap.setAttribute('aria-label', s.label);
        const selectPreset = (value) => {
          applyQualityPreset(values, value);
          commit();
          buildBody();
        };
        QUALITY_PRESETS.forEach((p, i) => {
          const optWrap = document.createElement('div');
          optWrap.className = 'quality-option-wrap';
          const btn = document.createElement('button');
          btn.type = 'button';
          const active = values.quality === p.value;
          btn.className = 'quality-option' + (active ? ' active' : '');
          btn.textContent = p.label;
          btn.title = p.tip;
          btn.setAttribute('role', 'radio');
          btn.setAttribute('aria-checked', active ? 'true' : 'false');
          btn.tabIndex = active ? 0 : -1;
          const tipId = `quality-tip-${p.value}`;
          btn.setAttribute('aria-describedby', tipId);
          const tip = document.createElement('span');
          tip.id = tipId;
          tip.className = 'quality-tip';
          tip.setAttribute('role', 'tooltip');
          tip.textContent = p.tip;
          btn.addEventListener('click', () => selectPreset(p.value));
          btn.addEventListener('keydown', (e) => {
            let next = i;
            if (e.code === 'ArrowDown' || e.code === 'ArrowRight') next = (i + 1) % QUALITY_PRESETS.length;
            else if (e.code === 'ArrowUp' || e.code === 'ArrowLeft') next = (i - 1 + QUALITY_PRESETS.length) % QUALITY_PRESETS.length;
            else if (e.code === 'Home') next = 0;
            else if (e.code === 'End') next = QUALITY_PRESETS.length - 1;
            else return;
            e.preventDefault();
            const nextValue = QUALITY_PRESETS[next].value;
            selectPreset(nextValue);
            const nextBtn = wrap.children[next]?.firstElementChild;
            if (nextBtn && typeof nextBtn.focus === 'function') nextBtn.focus();
          });
          optWrap.appendChild(btn);
          optWrap.appendChild(tip);
          wrap.appendChild(optWrap);
        });
        ctrl.appendChild(wrap);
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
  // Если закрыть вкладку сразу после движения ползунка, отложенная запись
  // раньше терялась. Дописываем настройки синхронно при уходе со страницы.
  window.addEventListener('pagehide', () => {
    clearTimeout(saveTimer);
    save(values);
  });

  // ---------- Переключение экранов ----------
  // Пока поверх игры открыт любой экран (настройки, «Об игре»), управление
  // персоной выключено, и пауза не даёт его случайно включить. Слайдеры и
  // кнопки при этом кликаются свободно: замка мыши на этих экранах нет.
  function syncPlayerLock() {
    const overlayOpen = visible(settingsEl) || visible(aboutEl) || visible(worldsEl);
    if (typeof onOverlayChange === 'function') onOverlayChange(overlayOpen);
  }

  function show(el) {
    for (const e of [mainmenuEl, settingsEl, aboutEl, pauseEl, worldsEl]) if (e) e.classList.add('hidden');
    if (el) el.classList.remove('hidden');
    syncPlayerLock();
  }

  // ---------- Миры ----------
  let pendingDeleteId = null;
  let pendingDeleteBtn = null;
  let pendingDeleteTimer = 0;

  function clearPendingDelete() {
    clearTimeout(pendingDeleteTimer);
    pendingDeleteId = null;
    if (pendingDeleteBtn) {
      pendingDeleteBtn.textContent = 'Удалить';
      pendingDeleteBtn.classList.remove('confirm');
      pendingDeleteBtn = null;
    }
  }

  function formatPlayed(ts) {
    const d = new Date(Number(ts));
    if (!Number.isFinite(d.getTime()) || !ts) return '';
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} · ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function buildWorlds() {
    if (!worldsListEl) return;
    clearPendingDelete();
    worldsListEl.innerHTML = '';
    let list = [];
    try { list = typeof getWorlds === 'function' ? (getWorlds() || []) : []; } catch { list = []; }
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'world-empty';
      empty.innerHTML = '<b>Сохранённых миров пока нет.</b><br>Нажмите «Новый мир», чтобы создать первый.';
      worldsListEl.appendChild(empty);
      return;
    }
    for (const w of list) {
      const row = document.createElement('div');
      row.className = 'world-row' + (w.active ? ' current' : '');
      const info = document.createElement('div');
      info.className = 'world-info';
      const name = document.createElement('div');
      name.className = 'world-name';
      name.textContent = w.name;
      const meta = document.createElement('div');
      meta.className = 'world-meta';
      const parts = [`Сид ${w.seed}`];
      if (w.active) parts.push('открыт сейчас');
      if (w.lastPlayedAt) parts.push(`последний запуск: ${formatPlayed(w.lastPlayedAt)}`);
      if (w.legacy) parts.push('перенесён из старой версии');
      meta.textContent = parts.join(' · ');
      info.appendChild(name);
      info.appendChild(meta);

      const actions = document.createElement('div');
      actions.className = 'world-actions';
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'world-btn primary world-open';
      openBtn.textContent = 'Открыть';
      openBtn.addEventListener('click', () => {
        clearPendingDelete();
        show(null);
        if (typeof onOpenWorld === 'function') onOpenWorld(w.id);
      });
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'world-btn danger world-delete';
      delBtn.textContent = 'Удалить';
      delBtn.addEventListener('click', () => {
        if (pendingDeleteId === w.id) {
          clearTimeout(pendingDeleteTimer);
          pendingDeleteId = null;
          pendingDeleteBtn = null;
          if (typeof onDeleteWorld === 'function') onDeleteWorld(w.id);
          buildWorlds();
          return;
        }
        clearPendingDelete();
        pendingDeleteId = w.id;
        pendingDeleteBtn = delBtn;
        delBtn.textContent = 'Удалить?';
        delBtn.classList.add('confirm');
        pendingDeleteTimer = setTimeout(() => {
          if (pendingDeleteId === w.id) { clearPendingDelete(); }
        }, 3000);
      });
      actions.appendChild(openBtn);
      actions.appendChild(delBtn);
      row.appendChild(info);
      row.appendChild(actions);
      worldsListEl.appendChild(row);
    }
  }

  function openWorlds() {
    buildWorlds();
    show(worldsEl);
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
  // «Играть» и «Миры» ведут в один список: сначала выбираем сохранённый мир
  // или создаём новый, и только потом запускается генерация.
  $('mm-play').addEventListener('click', openWorlds);
  $('mm-worlds').addEventListener('click', openWorlds);
  $('mm-settings').addEventListener('click', openSettings);
  $('mm-about').addEventListener('click', openAbout);
  $('worlds-new').addEventListener('click', () => {
    clearPendingDelete();
    show(null);
    if (typeof onNewWorld === 'function') onNewWorld();
  });
  $('worlds-back').addEventListener('click', () => { clearPendingDelete(); show(mainmenuEl); });

  $('st-back').addEventListener('click', () => show(onSettingsBackTarget()));
  $('about-back').addEventListener('click', () => show(onSettingsBackTarget()));

  $('st-reset').addEventListener('click', () => {
    clearTimeout(saveTimer);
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
    } else if (!worldsEl.classList.contains('hidden')) {
      e.stopPropagation();
      clearPendingDelete();
      show(mainmenuEl);
    }
  }, true);

  function onSettingsBackTarget() {
    return getStats().playing ? pauseTarget : mainmenuEl;
  }

  const pauseTarget = pauseEl;

  // Версия в углу главного меню
  const verEl = $('mm-version');
  if (verEl) verEl.textContent = `v1.2.1 · ${getStats().blocks} ${plural(getStats().blocks, 'блок', 'блока', 'блоков')}`;

  return {
    values: () => values,
    openMain() { show(mainmenuEl); },
    openSettings,
    openAbout,
    openWorlds,
    hideAll() { show(null); },
    showPause() { show(null); pauseEl.classList.remove('hidden'); },
  };
}
