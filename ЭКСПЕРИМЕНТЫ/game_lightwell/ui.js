/* LIGHTWELL — menu layer: hub, upgrades shop, codex, settings.
   Kept out of game.js on purpose: the game loop knows nothing about menus,
   it only reacts to state transitions through Host.startRun / Host.continueRun. */
'use strict';
const UI = (() => {
  const $ = id => document.getElementById(id);
  const show = (id, on) => { const e = $(id); if (e) e.classList.toggle('hidden', !on); };
  const only = ids => { ids.forEach(i => show(i, true)); };

  let current = null; // which overlay is open: 'hub' | 'shop' | 'codex' | 'settings' | 'menu'

  function bankLine() {
    const d = Save.data;
    const parts = [];
    parts.push('в колодце: ' + d.lumens.toLocaleString('ru-RU') + ' люмен');
    if (d.best) parts.push('рекорд ' + d.best.toLocaleString('ru-RU') + ' · волна ' + d.bestWave);
    $('bankLine').textContent = parts.join(' · ');
  }

  function continueLine() {
    const snap = Save.data.lastRun;
    const b = $('contBtn');
    if (!b) return;
    if (snap && snap.wave > 1) {
      b.classList.remove('locked');
      b.innerHTML = 'ПРОДОЛЖИТЬ · ВОЛНА ' + snap.wave + ' <span class="kbd">C</span>';
    } else {
      b.classList.add('locked');
      b.innerHTML = 'ПРОДОЛЖИТЬ <span class="kbd">C</span>';
    }
  }

  function upgradeRow(u) {
    const lv = UpgradeState.level(u.id);
    const cost = UpgradeState.cost(u.id);
    const maxed = lv >= u.max;
    return `<button class="upg${maxed ? ' maxed' : ''}" data-upg="${u.id}">
      <span class="ug-ico">${u.icon}</span>
      <span class="ug-body">
        <span class="ug-name">${u.name}</span>
        <span class="ug-desc">${u.desc}</span>
        <span class="ug-pips">${Array.from({ length: u.max }, (_, i) => `<i class="${i < lv ? 'on' : ''}"></i>`).join('')}</span>
      </span>
      <span class="ug-cost">${maxed ? 'МАКС' : cost.toLocaleString('ru-RU')}</span>
    </button>`;
  }

  function refreshShop() {
    const wrap = $('upgList');
    if (!wrap) return;
    wrap.innerHTML = UPGRADES.map(upgradeRow).join('');
    wrap.querySelectorAll('[data-upg]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.upg;
        if (UpgradeState.buy(id)) Audio2.sfx.pickup(); else Audio2.sfx.hurt();
        refreshShop(); bankLine();
      });
    });
  }

  function refreshCodex() {
    const d = Save.data;
    const reached = Math.max(d.bestWave || 0, 0);
    const list = $('codexList');
    if (!list) return;
    list.innerHTML = Story.ENTRIES.map(e => {
      const unlocked = reached >= e.at || (e.id === 'intro');
      if (!unlocked) return `<div class="codex locked"><h4>???</h4><p>Откроется на волне ${e.at}.</p></div>`;
      return `<div class="codex"><h4>${e.title}</h4><p>${e.body}</p></div>`;
    }).join('');
    $('codexStats').innerHTML =
      `<div><span class="rl">Погружений</span><span>${d.runs}</span></div>
       <div><span class="rl">Люмен накоплено</span><span>${(d.lumens).toLocaleString('ru-RU')}</span></div>
       <div><span class="rl">Рекорд</span><span>${(d.best || 0).toLocaleString('ru-RU')}</span></div>
       <div><span class="rl">Глубина</span><span>${d.bestWave || 0}</span></div>
       <div><span class="rl">Повержено</span><span>${d.kills || 0}</span></div>`;
  }

  function refreshPauseSave() {
    const b = $('saveQuitBtn');
    if (!b) return;
    b.disabled = false;
    b.textContent = 'СОХРАНИТЬ И ВЫЙТИ';
  }

  /* --- screen control --- */
  function hideAll() {
    ['screen-title', 'screen-pause', 'screen-over', 'screen-ascend'].forEach(id => show(id, false));
  }
  function back() {
    Audio2.sfx.ui();
    current = 'hub';
    show('screen-title', true);
    ['shopPanel', 'codexPanel', 'settingsPanel'].forEach(id => show(id, false));
    continueLine(); bankLine();
  }
  function openPanel(which) {
    Audio2.sfx.ui();
    current = which;
    ['shopPanel', 'codexPanel', 'settingsPanel'].forEach(id => show(id, false));
    show(which, true);
    if (which === 'shopPanel') { refreshShop(); }
    if (which === 'codexPanel') { refreshCodex(); }
    if (which === 'settingsPanel') { syncSettings(); }
  }

  function syncSettings() {
    const muted = Save.setting('muted');
    const bloom = Save.setting('bloom');
    const m = $('setMute'), b = $('setBloom');
    if (m) m.textContent = muted ? 'ВЫКЛ' : 'ВКЛ';
    if (b) b.textContent = bloom ? 'ВКЛ' : 'ВЫКЛ';
    Audio2.setMuted(!!muted);
  }

  /* --- game over --- */
  function showGameOver(data) {
    const d = Save.data;
    $('rLum').textContent = Math.floor(data.lumens).toLocaleString('ru-RU');
    $('rWave').textContent = data.wave;
    $('rShard').textContent = data.shards;
    $('rCombo').textContent = '×' + data.bestCombo.toFixed(1);
    const isNew = data.lumens > (d.best || 0);
    $('rBest').textContent = isNew
      ? 'НОВЫЙ РЕКОРД · в колодец зачислено ' + Math.floor(data.lumens * .3).toLocaleString('ru-RU') + ' люмен'
      : 'рекорд ' + (d.best || 0).toLocaleString('ru-RU') + ' · в колодец зачислено ' + Math.floor(data.lumens * .3).toLocaleString('ru-RU');
    $('rBest').classList.toggle('new', isNew);
    show('screen-over', true);
    setTimeout(() => {
      const fragEl = $('rFrag');
      if (fragEl) fragEl.textContent = Story.frag();
      $('storyNudge').classList.toggle('on', data.wave >= 3);
    }, 100);
  }


  function boot() {
    Audio2.setMuted(!!Save.setting('muted'));
    refreshPauseSave();
    continueLine();
    bankLine();
    show('screen-title', true);

    const on = (id, fn) => { const e = $(id); if (e && e.addEventListener) e.addEventListener('click', fn); };
    on('btnShop', () => openPanel('shopPanel'));
    on('btnCodex', () => openPanel('codexPanel'));
    on('btnSettings', () => openPanel('settingsPanel'));
    on('shopBack', back);
    on('codexBack', back);
    on('settingsBack', back);
    on('btnReset', () => {
      if (confirm('Стереть весь прогресс колодца? Это необратимо.')) { Save.reset(); boot(); }
    });
    on('setMute', () => {
      const m = !Save.setting('muted'); Save.setting('muted', m); Audio2.setMuted(m); syncSettings(); Audio2.sfx.ui();
    });
    on('setBloom', () => {
      const b = !Save.setting('bloom'); Save.setting('bloom', b); syncSettings(); Audio2.sfx.ui();
    });
    syncSettings();
  }

  return { boot, back, show, hideAll, showGameOver, refreshPauseSave, continueLine, bankLine, syncSettings, get open() { return current; } };
})();
