// Главное меню, экран настроек и экран «Об игре».
// Вся разметка уже в index.html; здесь — только логика показа и построение контролов.

import {
  SETTINGS, GROUPS, QUALITY_PRESETS, defaults, load, save, resetSaved, applyQualityPreset, GAME_VERSION,
} from './settings.js?v=1310';
import { tr, tf, translateDom, getLanguage } from './i18n.js?v=1310';
import { loadVersions } from './versions.js?v=1310';
import { storage } from './storage.js?v=1310';

const $ = (id) => document.getElementById(id);
const ONBOARDED_KEY = 'carbocraft3:onboarded:v1';

// Русское склонение: 1 блок, 2 блока, 5 блоков.
function plural(n, one, few, many) {
  if (getLanguage() !== 'ru') return getLanguage() === 'zh' ? '' : (n === 1 ? one : many);
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

export function createMenuUI({
  onOpenWorld, onNewWorld, onDeleteWorld, getWorlds,
  onApplySettings, onResetSettings, getStats, onOverlayChange,
  getTrash, onRestoreWorld, onPurgeWorld, onRestoreVersion, onDeleteVersion,
  onSaveVersion, onClearTrash, getGallery, onDeleteGalleryItem, onClearGallery,
  onResetProgress,
}) {
  const mainmenuEl = $('mainmenu');
  const settingsEl = $('settings');
  const aboutEl = $('about');
  const pauseEl = $('pause');
  const worldsEl = $('worlds');
  const worldsListEl = $('worlds-list');
  const trashPanelEl = $('trash-panel');
  const trashListEl = $('trash-list');
  const worldsTrashBtn = $('worlds-trash');
  const versionsEl = $('versions');
  const versionsListEl = $('versions-list');
  const galleryEl = $('gallery');
  const galleryGridEl = $('gallery-grid');
  const onboardingEl = $('onboarding');

  const tabsEl = $('settings-tabs');
  const bodyEl = $('settings-body');

  let values = load();
  let activeGroup = GROUPS[0].id;
  let trashOpen = false;
  let versionsWorld = null;
  let galleryReturnEl = mainmenuEl;
  let onboardingReturnEl = mainmenuEl;
  let onboardStep = 1;
  // Первичный запуск (создать первый мир) или повторное открытие из «Об игре».
  // В повторном режиме последний шаг не должен создавать новый мир.
  let onboardFirstRun = true;
  let resetProgressArmed = false;
  let resetProgressTimer = 0;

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
      t.textContent = tr(g.title);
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
      row.setAttribute('data-setting', key);

      const left = document.createElement('div');
      const lab = document.createElement('div');
      lab.className = 'set-label';
      lab.textContent = tr(s.label);
      left.appendChild(lab);
      if (s.hint) {
        const hint = document.createElement('div');
        hint.className = 'set-hint';
        hint.textContent = tr(s.hint);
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
          opt.textContent = tr(o.label);
          if (o.value === values[key]) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.addEventListener('change', () => {
          // В опциях бывают и числа (тени), и строки (язык/режим).
          const picked = s.options.find((o) => String(o.value) === String(sel.value));
          values[key] = picked ? picked.value : sel.value;
          commit();
          if (key === 'language') { buildTabs(); buildBody(); }
        });
        ctrl.appendChild(sel);
      } else if (s.type === 'quality') {
        // Пять состояний качества — вертикальный радиопереключатель.
        // Подсказка у каждого состояния своя, показывается при наведении и
        // фокусе с клавиатуры (title + видимая role="tooltip").
        const wrap = document.createElement('div');
        wrap.className = 'quality-switch';
        wrap.setAttribute('role', 'radiogroup');
        wrap.setAttribute('aria-label', tr(s.label));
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
          btn.textContent = tr(p.label);
          btn.title = tr(p.tip);
          btn.setAttribute('role', 'radio');
          btn.setAttribute('aria-checked', active ? 'true' : 'false');
          btn.tabIndex = active ? 0 : -1;
          const tipId = `quality-tip-${p.value}`;
          btn.setAttribute('aria-describedby', tipId);
          const tip = document.createElement('span');
          tip.id = tipId;
          tip.className = 'quality-tip';
          tip.setAttribute('role', 'tooltip');
          tip.textContent = tr(p.tip);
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
    // запись в хранилище — не на каждый пиксель ползунка
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => save(values), 250);
  }
  // Если закрыть вкладку сразу после движения ползунка, отложенная запись
  // раньше терялась. Дописываем настройки при уходе со страницы.
  window.addEventListener('pagehide', () => {
    clearTimeout(saveTimer);
    save(values);
  });

  // ---------- Переключение экранов ----------
  // Пока поверх игры открыт любой экран (настройки, «Об игре»), управление
  // персоной выключено, и пауза не даёт его случайно включить. Слайдеры и
  // кнопки при этом кликаются свободно: замка мыши на этих экранах нет.
  function syncPlayerLock() {
    const overlayOpen = visible(settingsEl) || visible(aboutEl) || visible(worldsEl) || visible(versionsEl)
      || visible(galleryEl) || visible(onboardingEl);
    if (typeof onOverlayChange === 'function') onOverlayChange(overlayOpen);
  }

  function show(el) {
    for (const e of [mainmenuEl, settingsEl, aboutEl, pauseEl, worldsEl, versionsEl, galleryEl, onboardingEl]) {
      if (e) e.classList.add('hidden');
    }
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
      pendingDeleteBtn.textContent = tr('Удалить');
      pendingDeleteBtn.classList.remove('confirm');
      pendingDeleteBtn = null;
    }
  }

  // Удаление навсегда и очистка корзины необратимы: как и удаление мира,
  // требуем второго нажатия в течение трёх секунд.
  let pendingPurgeId = null;
  let pendingPurgeBtn = null;
  let pendingTrashClear = false;
  let pendingTrashTimer = 0;
  function clearPendingTrash() {
    clearTimeout(pendingTrashTimer);
    pendingPurgeId = null;
    if (pendingPurgeBtn) {
      pendingPurgeBtn.textContent = tr('Удалить навсегда');
      pendingPurgeBtn.classList.remove('confirm');
      pendingPurgeBtn = null;
    }
    pendingTrashClear = false;
    const clearBtn = $('trash-clear');
    if (clearBtn) {
      clearBtn.textContent = tr('Очистить корзину');
      clearBtn.classList.remove('confirm');
    }
  }

  function formatPlayed(ts) {
    const d = new Date(Number(ts));
    if (!Number.isFinite(d.getTime()) || !ts) return '';
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} · ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function setTrashView(open) {
    trashOpen = !!open;
    clearPendingTrash();
    if (trashPanelEl) trashPanelEl.classList.toggle('hidden', !trashOpen);
    if (worldsListEl) worldsListEl.classList.toggle('hidden', trashOpen);
    if (worldsTrashBtn) {
      const n = typeof getTrash === 'function' ? (getTrash() || []).length : 0;
      worldsTrashBtn.textContent = trashOpen ? tr('Назад к мирам') : `${tr('Корзина')}${n ? ` (${n})` : ''}`;
    }
    const clearBtn = $('trash-clear');
    if (clearBtn) {
      const n = typeof getTrash === 'function' ? (getTrash() || []).length : 0;
      clearBtn.classList.toggle('hidden', !trashOpen || !n);
    }
    if (trashOpen) buildTrash();
  }

  function buildTrash() {
    if (!trashListEl) return;
    clearPendingTrash();
    trashListEl.innerHTML = '';
    let list = [];
    try { list = typeof getTrash === 'function' ? (getTrash() || []) : []; } catch { list = []; }
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'world-empty';
      empty.textContent = tr('В корзине пока пусто.');
      trashListEl.appendChild(empty);
      return;
    }
    for (const w of list) {
      const row = document.createElement('div');
      row.className = 'world-row trash-row';
      const info = document.createElement('div');
      info.className = 'world-info';
      const name = document.createElement('div');
      name.className = 'world-name';
      name.textContent = w.name;
      const meta = document.createElement('div');
      meta.className = 'world-meta';
      meta.textContent = `${tr('Сид')} ${w.seed} · ${tr('Удалён: ')}${formatPlayed(w.deletedAt)}`;
      info.appendChild(name); info.appendChild(meta);
      const actions = document.createElement('div');
      actions.className = 'world-actions';
      const restore = document.createElement('button');
      restore.type = 'button'; restore.className = 'world-btn primary world-restore';
      restore.textContent = tr('Восстановить');
      restore.addEventListener('click', () => {
        if (typeof onRestoreWorld === 'function') onRestoreWorld(w.id);
        buildWorlds();
      });
      const purge = document.createElement('button');
      purge.type = 'button'; purge.className = 'world-btn danger world-purge';
      purge.textContent = tr('Удалить навсегда');
      purge.addEventListener('click', () => {
        if (pendingPurgeId !== w.id) {
          clearPendingTrash();
          pendingPurgeId = w.id;
          pendingPurgeBtn = purge;
          purge.textContent = tr('Удалить навсегда?');
          purge.classList.add('confirm');
          pendingTrashTimer = setTimeout(clearPendingTrash, 3000);
          return;
        }
        clearPendingTrash();
        if (typeof onPurgeWorld === 'function') onPurgeWorld(w.id);
        buildTrash();
        if (worldsTrashBtn) {
          const n = typeof getTrash === 'function' ? (getTrash() || []).length : 0;
          worldsTrashBtn.textContent = `${tr('Корзина')}${n ? ` (${n})` : ''}`;
        }
      });
      actions.appendChild(restore); actions.appendChild(purge);
      row.appendChild(info); row.appendChild(actions);
      trashListEl.appendChild(row);
    }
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
      const b = document.createElement('b');
      b.textContent = tr('Сохранённых миров пока нет.');
      empty.appendChild(b);
      empty.appendChild(document.createElement('br'));
      const hint = document.createElement('span');
      hint.textContent = tr('Нажмите «Новый мир», чтобы создать первый.');
      empty.appendChild(hint);
      worldsListEl.appendChild(empty);
    } else for (const w of list) {
      const row = document.createElement('div');
      row.className = 'world-row' + (w.active ? ' current' : '');
      const info = document.createElement('div');
      info.className = 'world-info';
      const name = document.createElement('div');
      name.className = 'world-name';
      name.textContent = w.name;
      const meta = document.createElement('div');
      meta.className = 'world-meta';
      const parts = [`${tr('Сид')} ${w.seed}`];
      if (w.active) parts.push(tr('открыт сейчас'));
      if (w.lastPlayedAt) parts.push(`${tr('последний запуск: ')}${formatPlayed(w.lastPlayedAt)}`);
      if (w.legacy) parts.push(tr('перенесён из старой версии'));
      meta.textContent = parts.join(' · ');
      info.appendChild(name);
      info.appendChild(meta);

      const actions = document.createElement('div');
      actions.className = 'world-actions';
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'world-btn primary world-open';
      openBtn.textContent = tr('Открыть');
      openBtn.addEventListener('click', () => {
        clearPendingDelete();
        show(null);
        if (typeof onOpenWorld === 'function') onOpenWorld(w.id);
      });
      const verBtn = document.createElement('button');
      verBtn.type = 'button';
      verBtn.className = 'world-btn world-versions';
      const versionCount = loadVersions(w.storageId).length;
      verBtn.textContent = `${tr('Версии')}${versionCount ? ` (${versionCount})` : ''}`;
      verBtn.addEventListener('click', () => {
        clearPendingDelete();
        openVersions(w);
      });
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'world-btn danger world-delete';
      delBtn.textContent = tr('Удалить');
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
        delBtn.textContent = tr('Удалить?');
        delBtn.classList.add('confirm');
        pendingDeleteTimer = setTimeout(() => {
          if (pendingDeleteId === w.id) { clearPendingDelete(); }
        }, 3000);
      });
      actions.appendChild(openBtn);
      actions.appendChild(verBtn);
      actions.appendChild(delBtn);
      row.appendChild(info);
      row.appendChild(actions);
      worldsListEl.appendChild(row);
    }
    setTrashView(false);
  }

  function openWorlds() {
    buildWorlds();
    show(worldsEl);
  }

  // ----- Версии мира -----
  function openVersions(w) {
    versionsWorld = w;
    buildVersions();
    show(versionsEl);
  }

  function buildVersions() {
    if (!versionsListEl || !versionsWorld) return;
    versionsListEl.innerHTML = '';
    const titleNote = $('versions-world-name');
    if (titleNote) titleNote.textContent = versionsWorld.name;
    const list = loadVersions(versionsWorld.storageId);
    const note = document.createElement('div');
    note.className = 'versions-note';
    note.textContent = tr('Восстановление версии заменит текущие блоки мира. Перед заменой текущее состояние тоже сохранится.');
    versionsListEl.appendChild(note);
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'world-empty';
      empty.textContent = tr('Версий пока нет. Они создаются автоматически перед перезаписью мира.');
      versionsListEl.appendChild(empty);
      return;
    }
    for (const v of list) {
      const row = document.createElement('div');
      row.className = 'world-row version-row';
      const info = document.createElement('div');
      info.className = 'world-info';
      const name = document.createElement('div');
      name.className = 'world-name';
      const reasonKey = v.reason === 'manual' ? 'Ручная версия'
        : v.reason === 'before-restore' ? 'Перед восстановлением' : 'Автоснимок';
      name.textContent = `${formatPlayed(v.createdAt)} · ${tr(reasonKey)}`;
      const meta = document.createElement('div');
      meta.className = 'world-meta';
      const blocksLabel = getLanguage() === 'ru'
        ? `${v.blocks} ${plural(v.blocks, 'блок', 'блока', 'блоков')}`
        : getLanguage() === 'zh' ? `${v.blocks} 格` : `${v.blocks} block${v.blocks === 1 ? '' : 's'}`;
      meta.textContent = `${blocksLabel} · ${Math.max(1, Math.round((v.size || 0) / 1024))} KB`;
      info.appendChild(name); info.appendChild(meta);
      const actions = document.createElement('div');
      actions.className = 'world-actions';
      const restore = document.createElement('button');
      restore.type = 'button'; restore.className = 'world-btn primary version-restore';
      restore.textContent = tr('Восстановить эту версию');
      restore.addEventListener('click', () => {
        if (typeof onRestoreVersion === 'function') onRestoreVersion(versionsWorld, v.id);
        buildVersions();
      });
      const del = document.createElement('button');
      del.type = 'button'; del.className = 'world-btn danger version-delete';
      del.textContent = tr('Удалить версию');
      del.addEventListener('click', () => {
        if (typeof onDeleteVersion === 'function') onDeleteVersion(versionsWorld, v.id);
        buildVersions();
      });
      actions.appendChild(restore); actions.appendChild(del);
      row.appendChild(info); row.appendChild(actions);
      versionsListEl.appendChild(row);
    }
  }

  // ----- Галерея экспортированных фото -----
  function buildGallery() {
    if (!galleryGridEl) return;
    galleryGridEl.innerHTML = '';
    let list = [];
    try { list = typeof getGallery === 'function' ? (getGallery() || []) : []; } catch { list = []; }
    const clearBtn = $('gallery-clear');
    if (clearBtn) clearBtn.classList.toggle('hidden', !list.length);
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'world-empty';
      empty.style.gridColumn = '1 / -1';
      empty.textContent = tr('Галерея пока пуста. Сделайте снимок в фоторежиме (P).');
      galleryGridEl.appendChild(empty);
      return;
    }
    for (const item of list) {
      const card = document.createElement('div');
      card.className = 'gallery-card';
      const link = document.createElement('a');
      link.href = item.dataUrl;
      link.download = item.name;
      link.title = tr('Скачать');
      const img = document.createElement('img');
      img.src = item.dataUrl;
      img.alt = item.watermark || item.name;
      img.loading = 'lazy';
      link.appendChild(img);
      const meta = document.createElement('div');
      meta.className = 'gallery-meta';
      meta.textContent = `${tr('Сид')} ${item.seed} · ${formatPlayed(item.createdAt)} · ${item.width}×${item.height}`;
      const actions = document.createElement('div');
      actions.className = 'gallery-actions';
      const dl = document.createElement('a');
      dl.className = 'world-btn';
      dl.href = item.dataUrl; dl.download = item.name;
      dl.textContent = tr('Скачать');
      const del = document.createElement('button');
      del.type = 'button'; del.className = 'world-btn danger gallery-delete';
      del.textContent = tr('Удалить');
      del.addEventListener('click', () => {
        if (typeof onDeleteGalleryItem === 'function') onDeleteGalleryItem(item.id);
        buildGallery();
      });
      actions.appendChild(dl); actions.appendChild(del);
      card.appendChild(link); card.appendChild(meta); card.appendChild(actions);
      galleryGridEl.appendChild(card);
    }
  }

  function openGallery(returnEl = mainmenuEl) {
    galleryReturnEl = returnEl || mainmenuEl;
    buildGallery();
    show(galleryEl);
  }

  function refreshGallery() {
    if (visible(galleryEl)) buildGallery();
  }

  // ----- Первичная настройка и обучение -----
  function renderOnboarding() {
    for (let n = 1; n <= 3; n++) {
      const step = $('onboard-step-' + n);
      if (step) step.classList.toggle('hidden', n !== onboardStep);
    }
    const skip = $('onboard-skip');
    if (skip) skip.classList.toggle('hidden', onboardStep === 3);
    const back = $('onboard-back');
    if (back) back.classList.toggle('hidden', onboardStep === 1);
    const next = $('onboard-next');
    if (next) next.classList.toggle('hidden', onboardStep === 3);
    const finish = $('onboard-finish');
    if (finish) finish.classList.toggle('hidden', onboardStep !== 3 || !onboardFirstRun);
    const menuBtn = $('onboard-menu');
    if (menuBtn) menuBtn.classList.toggle('hidden', onboardStep !== 3);
    refreshOnboardingLanguage();
  }

  function refreshOnboardingLanguage() {
    const stepLabel = $('onboard-step-label');
    if (stepLabel) stepLabel.textContent = tf('Шаг {n} из 3', { n: onboardStep });
    const skip = $('onboard-skip'); if (skip) skip.textContent = tr('Пропустить');
    const back = $('onboard-back'); if (back) back.textContent = tr('Назад');
    const next = $('onboard-next'); if (next) next.textContent = tr('Далее');
    const finish = $('onboard-finish'); if (finish) finish.textContent = tr('Создать первый мир');
    const menuBtn = $('onboard-menu');
    if (menuBtn) menuBtn.textContent = onboardFirstRun ? tr('В главное меню') : tr('Готово');
    const langButtons = document.querySelectorAll ? document.querySelectorAll('[data-onboard-lang]') : [];
    for (const b of langButtons) {
      const on = b.getAttribute('data-onboard-lang') === values.language;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    const sel = $('onboard-quality');
    if (sel) {
      sel.innerHTML = '';
      for (const p of QUALITY_PRESETS) {
        const opt = document.createElement('option');
        opt.value = p.value;
        opt.textContent = tr(p.label);
        if (p.value === values.quality) opt.selected = true;
        sel.appendChild(opt);
      }
    }
    const sens = $('onboard-sensitivity');
    if (sens) sens.value = values.mouseSensitivity;
    const sensVal = $('onboard-sens-val');
    if (sensVal) sensVal.textContent = Number(values.mouseSensitivity).toFixed(2);
    const inv = $('onboard-invert');
    if (inv) inv.checked = !!values.invertY;
  }

  function openOnboarding(returnEl = mainmenuEl, { firstRun = true } = {}) {
    onboardingReturnEl = returnEl || mainmenuEl;
    onboardFirstRun = !!firstRun;
    onboardStep = 1;
    show(onboardingEl);
    renderOnboarding();
  }

  function finishOnboarding(createFirstWorld = false) {
    try { storage.setItem(ONBOARDED_KEY, '1'); } catch { /* ignore */ }
    if (createFirstWorld) {
      show(null);
      if (typeof onNewWorld === 'function') onNewWorld();
      return;
    }
    show(onboardingReturnEl);
  }

  function markOnboarded() {
    try { storage.setItem(ONBOARDED_KEY, '1'); } catch { /* ignore */ }
  }

  // Сброс прогресса необратим, поэтому кнопка требует второго нажатия.
  function clearResetProgressConfirm() {
    clearTimeout(resetProgressTimer);
    resetProgressArmed = false;
    const btn = $('st-reset-progress');
    if (btn) {
      btn.classList.remove('confirm');
      btn.textContent = tr('Сбросить прогресс');
    }
  }

  function armOrRunResetProgress() {
    const btn = $('st-reset-progress');
    if (!btn) return;
    if (resetProgressArmed) {
      clearResetProgressConfirm();
      if (typeof onResetProgress === 'function') onResetProgress();
      return;
    }
    resetProgressArmed = true;
    btn.classList.add('confirm');
    btn.textContent = tr('Точно сбросить прогресс?');
    resetProgressTimer = setTimeout(() => { clearResetProgressConfirm(); }, 4000);
  }

  function openSettings() {
    clearResetProgressConfirm();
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
      if (getLanguage() === 'en') st.textContent = `${s.blocks} block types, ${s.tiles} textures. ${s.chunks} chunks loaded.`;
      else if (getLanguage() === 'zh') st.textContent = `${s.blocks} 种方块，${s.tiles} 张纹理。已加载 ${s.chunks} 个区块。`;
      else {
        const bl = plural(s.blocks, 'вид блоков', 'вида блоков', 'видов блоков');
        const tl = plural(s.tiles, 'текстура', 'текстуры', 'текстур');
        const ch = plural(s.chunks, 'чанк', 'чанка', 'чанков');
        st.textContent = `${s.blocks} ${bl}, ${s.tiles} ${tl}. ${s.chunks} ${ch} загружено.`;
      }
    }
    show(aboutEl);
  }

  function versionLabel() {
    const n = getStats().blocks;
    const version = tr(GAME_VERSION);
    if (getLanguage() === 'en') return `${version} · ${n} blocks`;
    if (getLanguage() === 'zh') return `${version} · ${n} 种方块`;
    if (getLanguage() === 'hi') return `${version} · ${n} ब्लॉक`;
    return `${version} · ${n} ${plural(n, 'блок', 'блока', 'блоков')}`;
  }

  // ---------- Кнопки ----------
  // «Играть» открывает список сохранённых миров: выбираем существующий мир
  // или создаём новый, и только потом запускается генерация.
  $('mm-play').addEventListener('click', openWorlds);
  if ($('mm-gallery')) $('mm-gallery').addEventListener('click', () => openGallery(mainmenuEl));
  $('mm-settings').addEventListener('click', openSettings);
  $('mm-about').addEventListener('click', openAbout);
  $('worlds-new').addEventListener('click', () => {
    clearPendingDelete();
    show(null);
    if (typeof onNewWorld === 'function') onNewWorld();
  });
  $('worlds-back').addEventListener('click', () => { clearPendingDelete(); show(mainmenuEl); });
  if (worldsTrashBtn) worldsTrashBtn.addEventListener('click', () => setTrashView(!trashOpen));
  if ($('versions-back')) $('versions-back').addEventListener('click', openWorlds);
  if ($('trash-clear')) $('trash-clear').addEventListener('click', () => {
    const clearBtn = $('trash-clear');
    if (!pendingTrashClear) {
      clearPendingTrash();
      pendingTrashClear = true;
      if (clearBtn) {
        clearBtn.textContent = tr('Точно очистить корзину?');
        clearBtn.classList.add('confirm');
      }
      pendingTrashTimer = setTimeout(clearPendingTrash, 3000);
      return;
    }
    clearPendingTrash();
    if (typeof onClearTrash === 'function') onClearTrash();
    buildTrash();
    setTrashView(true);
  });
  if ($('version-save')) $('version-save').addEventListener('click', () => {
    if (typeof onSaveVersion === 'function' && versionsWorld) onSaveVersion(versionsWorld);
    buildVersions();
  });
  if ($('gallery-back')) $('gallery-back').addEventListener('click', () => show(galleryReturnEl));
  if ($('gallery-clear')) $('gallery-clear').addEventListener('click', () => {
    if (typeof onClearGallery === 'function') onClearGallery();
    buildGallery();
  });
  const pauseGalleryBtn = $('btn-pause-gallery');
  if (pauseGalleryBtn) pauseGalleryBtn.addEventListener('click', () => openGallery(pauseEl));

  $('st-back').addEventListener('click', () => { clearResetProgressConfirm(); show(onSettingsBackTarget()); });
  $('about-back').addEventListener('click', () => show(onSettingsBackTarget()));
  // Обучение теперь живёт внутри «Об игре» — и в главном меню, и в паузе.
  if ($('about-tutorial')) $('about-tutorial').addEventListener('click', () => {
    openOnboarding(aboutEl, { firstRun: false });
  });

  $('st-reset').addEventListener('click', () => {
    clearResetProgressConfirm();
    clearTimeout(saveTimer);
    resetSaved();
    values = defaults();
    onResetSettings(values);
    buildTabs();
    buildBody();
  });
  if ($('st-reset-progress')) $('st-reset-progress').addEventListener('click', armOrRunResetProgress);

  // Из паузы: настройки и «Об игре» открываются поверх, возврат — обратно в паузу.
  $('btn-pause-settings').addEventListener('click', () => {
    clearResetProgressConfirm();
    buildTabs(); buildBody();
    pauseEl.classList.add('hidden');
    show(settingsEl);
  });
  $('btn-pause-about').addEventListener('click', () => {
    openAbout();
    pauseEl.classList.add('hidden');
  });

  // Первичная настройка: язык, качество/управление, шпаргалка.
  const onboardLangBtns = document.querySelectorAll ? [...document.querySelectorAll('[data-onboard-lang]')] : [];
  for (const btn of onboardLangBtns) {
    btn.addEventListener('click', () => {
      const lang = btn.getAttribute('data-onboard-lang');
      values.language = ['ru', 'en', 'zh', 'hi'].includes(lang) ? lang : 'ru';
      commit();
      refreshOnboardingLanguage();
    });
  }
  if ($('onboard-next')) $('onboard-next').addEventListener('click', () => {
    if (onboardStep < 3) { onboardStep++; renderOnboarding(); }
  });
  if ($('onboard-back')) $('onboard-back').addEventListener('click', () => {
    if (onboardStep > 1) { onboardStep--; renderOnboarding(); }
  });
  if ($('onboard-skip')) $('onboard-skip').addEventListener('click', () => { markOnboarded(); show(onboardingReturnEl); });
  if ($('onboard-menu')) $('onboard-menu').addEventListener('click', () => { markOnboarded(); show(onboardingReturnEl); });
  if ($('onboard-finish')) $('onboard-finish').addEventListener('click', () => {
    markOnboarded();
    finishOnboarding(true);
  });
  if ($('onboard-quality')) $('onboard-quality').addEventListener('change', (e) => {
    applyQualityPreset(values, e.target.value);
    commit();
    refreshOnboardingLanguage();
  });
  if ($('onboard-sensitivity')) $('onboard-sensitivity').addEventListener('input', (e) => {
    values.mouseSensitivity = Number(e.target.value);
    const sv = $('onboard-sens-val');
    if (sv) sv.textContent = values.mouseSensitivity.toFixed(2);
    commit();
  });
  if ($('onboard-invert')) $('onboard-invert').addEventListener('change', (e) => {
    values.invertY = !!e.target.checked;
    commit();
  });

  // Esc на экранах меню возвращает на шаг назад, не открывая паузу
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Escape') return;
    if (onboardingEl && !onboardingEl.classList.contains('hidden')) {
      e.stopPropagation();
      markOnboarded();
      show(onboardingReturnEl);
    } else if (galleryEl && !galleryEl.classList.contains('hidden')) {
      e.stopPropagation();
      show(galleryReturnEl);
    } else if (!settingsEl.classList.contains('hidden')) {
      e.stopPropagation();
      clearResetProgressConfirm();
      // если игра уже запущена — вернёмся в паузу, иначе в главное меню
      show(onSettingsBackTarget());
    } else if (!aboutEl.classList.contains('hidden')) {
      e.stopPropagation();
      show(onSettingsBackTarget());
    } else if (!worldsEl.classList.contains('hidden')) {
      e.stopPropagation();
      clearPendingDelete();
      show(mainmenuEl);
    } else if (!versionsEl.classList.contains('hidden')) {
      e.stopPropagation();
      openWorlds();
    }
  }, true);

  function onSettingsBackTarget() {
    return getStats().playing ? pauseTarget : mainmenuEl;
  }

  const pauseTarget = pauseEl;

  // Версия в углу главного меню
  const verEl = $('mm-version');
  if (verEl) verEl.textContent = versionLabel();

  function refreshLanguage() {
    translateDom(document.body);
    if (verEl) verEl.textContent = versionLabel();
    const rpb = $('st-reset-progress');
    if (rpb) rpb.textContent = resetProgressArmed ? tr('Точно сбросить прогресс?') : tr('Сбросить прогресс');
    refreshOnboardingLanguage();
    if (visible(galleryEl)) buildGallery();
    if (visible(settingsEl)) { buildTabs(); buildBody(); }
    if (visible(worldsEl)) {
      const wasTrash = trashOpen;
      buildWorlds();
      setTrashView(wasTrash);
    }
    if (visible(versionsEl)) buildVersions();
    if (visible(aboutEl)) openAbout();
  }

  return {
    values: () => values,
    openMain() { show(mainmenuEl); },
    openSettings,
    openAbout,
    openWorlds,
    openVersions,
    openGallery,
    refreshGallery,
    openOnboarding,
    refreshLanguage,
    hideAll() { show(null); },
    showPause() { show(null); pauseEl.classList.remove('hidden'); },
  };
}
