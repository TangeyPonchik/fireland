/* LIGHTWELL — meta layer: persistent save, run snapshots, story codex, upgrades.
   Everything is localStorage-backed and defensive: a corrupted save never bricks the game. */
'use strict';
const Save = (() => {
  const KEY = 'lightwell.save.v2';
  const DEFAULT = {
    v: 2,
    lumens: 0,          // persistent currency banked from runs
    runs: 0, best: 0, bestWave: 0, kills: 0, time: 0,
    upgrades: {},       // id -> level
    seen: {},           // codex entry id -> timestamp
    story: 0,           // story milestone marker
    settings: { muted: false, bloom: true },
    lastRun: null,      // snapshot for "continue"
  };
  let data = null;

  function load() {
    if (data) return data;
    try {
      const raw = localStorage.getItem(KEY);
      data = raw ? JSON.parse(raw) : null;
      if (!data || data.v !== 2) {
        // migrate the old flat record
        const oldBest = +(localStorage.getItem('lightwell.best') || 0);
        data = JSON.parse(JSON.stringify(DEFAULT));
        if (oldBest) { data.best = oldBest; data.lumens = Math.floor(oldBest * .25); }
      }
    } catch (e) {
      data = JSON.parse(JSON.stringify(DEFAULT));
    }
    // fill gaps (forward compat)
    for (const k in DEFAULT) if (!(k in data)) data[k] = JSON.parse(JSON.stringify(DEFAULT[k]));
    data.upgrades = data.upgrades || {};
    data.seen = data.seen || {};
    data.settings = Object.assign({ muted: false, bloom: true }, data.settings || {});
    return data;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(load())); } catch (e) { } }
  function reset() { try { localStorage.removeItem(KEY); } catch (e) { } data = null; load(); save(); }

  function seen(id) { const d = load(); return !!d.seen[id]; }
  function markSeen(id) { const d = load(); if (!d.seen[id]) { d.seen[id] = Date.now(); save(); return true; } return false; }

  return {
    get data() { return load(); }, save, reset, load,
    seen, markSeen,
    bank(n) { const d = load(); d.lumens += Math.max(0, Math.floor(n)); save(); },
    spend(n) { const d = load(); if (d.lumens < n) return false; d.lumens -= n; save(); return true; },
    snapshot(snap) { const d = load(); d.lastRun = snap; save(); },
    clearSnapshot() { const d = load(); d.lastRun = null; save(); },
    setting(k, v) { const d = load(); if (v === undefined) return d.settings[k]; d.settings[k] = v; save(); return v; },
  };
})();

/* ---------------- upgrades ---------------- */
const UPGRADES = [
  { id: 'vigor', name: 'Пульс', icon: '✦', desc: 'Максимум жизни', max: 5, base: 40, inc: 25, apply: l => l * 12 },
  { id: 'light', name: 'Луч', icon: '⟡', desc: 'Урон выстрела', max: 5, base: 50, inc: 40, apply: l => l * .12 },
  { id: 'stride', name: 'Поступь', icon: '⇢', desc: 'Скорость движения', max: 4, base: 45, inc: 35, apply: l => l * .07 },
  { id: 'flow', name: 'Поток', icon: '◍', desc: 'Скорость восстановления способностей', max: 4, base: 60, inc: 45, apply: l => l * .10 },
  { id: 'reach', name: 'Метка', icon: '✧', desc: 'Магнитизм фрагментов и Новы', max: 3, base: 55, inc: 40, apply: l => l * .18 },
  { id: 'grace', name: 'Благодать', icon: '✸', desc: 'Дополнительное лечение от фрагментов', max: 3, base: 50, inc: 40, apply: l => l * .35 },
];
const UpgradeState = {
  level(id) { return Save.data.upgrades[id] || 0; },
  cost(id) {
    const u = UPGRADES.find(x => x.id === id); if (!u) return Infinity;
    const lv = this.level(id);
    return lv >= u.max ? Infinity : u.base + lv * u.inc;
  },
  buy(id) {
    const u = UPGRADES.find(x => x.id === id); if (!u) return false;
    const c = this.cost(id); if (c === Infinity) return false;
    if (!Save.spend(c)) return false;
    const d = Save.data; d.upgrades[id] = this.level(id) + 1; Save.save();
    return true;
  },
  bonus(id) {
    const u = UPGRADES.find(x => x.id === id);
    return u ? u.apply(this.level(id)) : 0;
  },
};
