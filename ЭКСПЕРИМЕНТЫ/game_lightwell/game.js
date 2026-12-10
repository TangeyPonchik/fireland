/* LIGHTWELL — main game. */
'use strict';
(() => {
const cv = document.getElementById('view');
const ctx = cv.getContext('2d', { alpha: false });

const G = {
  state: 'title',        // title | playing | paused | dead
  time: 0, dt: 0,
  W: 0, H: 0, dpr: 1,
  shake: 0, hitstop: 0, slowmo: 0, flash: 0, flashCol: [255, 240, 220],
  bloom: .9,
};

/* ---------------- input ---------------- */
const keys = {};
const mouse = { x: 0, y: 0, down: false, moved: false };
addEventListener('keydown', e => {
  if (e.repeat) { e.preventDefault?.(); return; }
  const k = e.code;
  keys[k] = true;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(k)) e.preventDefault();
  handleKey(e);
}, { passive: false });
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; if (G.state === 'playing') setPaused(true); });
cv.addEventListener('pointermove', e => { mouse.x = e.clientX; mouse.y = e.clientY; mouse.moved = true; });
cv.addEventListener('pointerdown', e => { mouse.down = true; mouse.x = e.clientX; mouse.y = e.clientY; mouse.moved = true; Audio2.ensure(); });
addEventListener('pointerup', () => { mouse.down = false; });
addEventListener('pointercancel', () => { mouse.down = false; });

function axis() {
  let x = 0, y = 0;
  if (keys.KeyA || keys.ArrowLeft) x -= 1;
  if (keys.KeyD || keys.ArrowRight) x += 1;
  if (keys.KeyW || keys.ArrowUp) y -= 1;
  if (keys.KeyS || keys.ArrowDown) y += 1;
  if (x && y) { const r = Math.SQRT1_2; x *= r; y *= r; }
  return { x, y };
}

/* ---------------- world ---------------- */
const cam = { x: 0, y: 0, zoom: 1 };
const ARENA_POS = [
  { x: 0, y: 0, r: 900 },
  { x: 160, y: 40, r: 780 },
  { x: -140, y: -60, r: 800 },
  { x: 0, y: 90, r: 840 },
];
const arena = { idx: 0, x: 0, y: 0, r: 900 };

const player = {
  x: 0, y: 0, vx: 0, vy: 0, r: 15, hp: 100, maxHp: 100,
  speed: 335, aim: -Math.PI / 2, fireCd: 0, inv: 0, dashCd: 0, dashT: 0, dashDir: { x: 1, y: 0 },
  nova: 0, radiant: 0, guard: 0, guardT: 0, guardMax: 1.5,
  trail: [], kick: 0, alive: true,
};

const enemies = [], bullets = [], ebullets = [], shards = [], motes = [], pillars = [];
const particles = new Particles(2600);
const rings = [];

const wave = { n: 0, t: 0, active: false, spawnQueue: [], spawnT: 0, clearT: 0, boss: null, defeatT: 0, bossE: null };
const run = { lumens: 0, shards: 0, combo: 1, comboT: 0, bestCombo: 1, heat: 0, kills: 0 };

/* ---------------- ambient decor ---------------- */
function buildAmbient() {
  const rnd = mulberry32(1337);
  motes.length = 0;
  for (let i = 0; i < 260; i++) {
    motes.push({
      x: (rnd() - .5) * 3400, y: (rnd() - .5) * 3400, z: rnd() * .8 + .2,
      ph: rnd() * TAU, sp: .15 + rnd() * .45, sz: 2 + rnd() * 5, hue: rnd() < .75 ? 0 : 4,
      drift: (rnd() - .5) * 26,
    });
  }
  pillars.length = 0;
  for (let ringN = 0; ringN < 3; ringN++) {
    const count = 9 + ringN * 3, rad = 560 + ringN * 340;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU + ringN * .23 + (rnd() - .5) * .06;
      pillars.push({ x: Math.cos(a) * rad + (rnd() - .5) * 60, y: Math.sin(a) * rad + (rnd() - .5) * 60, h: 90 + rnd() * 210, w: 5 + rnd() * 7, ph: rnd() * TAU });
    }
  }
}
buildAmbient();

/* ---------------- viewport ---------------- */
function resize() {
  G.dpr = Math.min(window.devicePixelRatio || 1, 2);
  G.W = Math.floor(innerWidth); G.H = Math.floor(innerHeight);
  cv.width = Math.floor(G.W * G.dpr); cv.height = Math.floor(G.H * G.dpr);
  cv.style.width = G.W + 'px'; cv.style.height = G.H + 'px';
  ctx.setTransform(G.dpr, 0, 0, G.dpr, 0, 0);
  cam.zoom = baseZoom();
}
function baseZoom() { return clamp(Math.min(G.W, G.H) / 1050, .46, 1.12); }
addEventListener('resize', resize);
resize();

/* ---------------- helpers ---------------- */
function shake(a) { G.shake = Math.max(G.shake, a); }
function hitstop(t) { G.hitstop = Math.max(G.hitstop, t); }
function flash(a, col = [255, 240, 220]) { G.flash = Math.max(G.flash, a); G.flashCol = col; }
function slowmo(t) { G.slowmo = Math.max(G.slowmo, t); }
function toast(text, dur = 2200) {
  const el = document.getElementById('toast');
  el.textContent = text; el.classList.add('on');
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove('on'), dur);
}
function addScore(n) { run.lumens += Math.round(n * run.combo); }
function bumpCombo() {
  run.combo = Math.min(9, +(run.combo + (run.combo < 2.5 ? 0.5 : 0.25)).toFixed(2));
  run.comboT = 2.6;
  run.bestCombo = Math.max(run.bestCombo, run.combo);
}
function comboBreak() { run.combo = 1; }
function duckMusic() { Audio2.duck(.3, .9); }

/* ---------------- player abilities ---------------- */
const CD = { nova: 2.5, radiant: 9, guard: 6, dash: .85 };
/* effective cooldown after the 'flow' upgrade */
function cdOf(k) { return CD[k] * (1 - UpgradeState.bonus('flow')); }
/* run-wide stat bonuses from the ascension shop */
function bonus(id) { return UpgradeState.bonus(id); }

function tryDash() {
  if (G.state !== 'playing' || player.dashCd > 0 || !player.alive) return;
  const a = axis();
  const d = (a.x || a.y) ? { x: a.x, y: a.y } : { x: Math.cos(player.aim), y: Math.sin(player.aim) };
  const m = Math.hypot(d.x, d.y) || 1;
  player.dashDir = { x: d.x / m, y: d.y / m };
  player.dashT = .17; player.dashCd = cdOf('dash'); player.inv = Math.max(player.inv, .23);
  Audio2.sfx.dash(); flashAbil('dash');
  for (let i = 0; i < 26; i++) {
    const ang = Math.atan2(-player.dashDir.y, -player.dashDir.x) + rand(-.5, .5);
    particles.emit(player.x, player.y, Math.cos(ang) * rand(60, 340), Math.sin(ang) * rand(60, 340), rand(.2, .5), rand(3, 7), 0, 0, .9, 1);
  }
  rings.push({ x: player.x, y: player.y, r: 6, vr: 500, life: .3, max: .3, col: 0, w: 2.5 });
}

function tryNova() {
  if (G.state !== 'playing' || player.nova > 0 || !player.alive) return;
  player.nova = cdOf('nova');
  Audio2.sfx.nova(); duckMusic();
  shake(14); hitstop(.055); flash(.22, [255, 225, 170]); flashAbil('nova');
  player.kick = 1;
  const R = 215 * (1 + bonus('reach'));
  rings.push({ x: player.x, y: player.y, r: 14, vr: 720, life: .52, max: .52, col: 0, w: 9 });
  rings.push({ x: player.x, y: player.y, r: 6, vr: 1200, life: .35, max: .35, col: 1, w: 3 });
  particles.burst(player.x, player.y, 150, { speed: 620, life: [.35, .9], size: [3, 11], colors: [0, 1, 5], drag: .86, streak: 1 });
  for (const e of enemies) {
    if (!e.alive) continue;
    const dx = e.x - player.x, dy = e.y - player.y, d = Math.hypot(dx, dy) || 1;
    if (d < R + e.r) {
      const k = 1 - d / (R + e.r);
      damageEnemy(e, 34 * (0.5 + k), dx / d * (260 + k * 420), dy / d * (260 + k * 420));
      e.stun = Math.max(e.stun, .35 + k * .4);
    }
  }
  killEnemyBullets(player.x, player.y, R + 40);
}

function killEnemyBullets(x, y, r) {
  for (const b of ebullets) {
    if (b.dead) continue;
    if (dist2(b.x, b.y, x, y) < (r + b.r) * (r + b.r)) {
      b.dead = true; addScore(3);
      particles.burst(b.x, b.y, 4, { speed: 120, life: [.2, .4], size: [2, 5], colors: [0, 5] });
    }
  }
}

function tryRadiant() {
  if (G.state !== 'playing' || player.radiant > 0 || !player.alive) return;
  player.radiant = cdOf('radiant');
  player.inv = Math.max(player.inv, 3);
  player.guardT = Math.max(player.guardT, 3);
  Audio2.sfx.radiant(); duckMusic();
  flash(.3, [255, 250, 235]); shake(9); flashAbil('radiant');
  rings.push({ x: player.x, y: player.y, r: 10, vr: 500, life: .8, max: .8, col: 1, w: 5 });
  rings.push({ x: player.x, y: player.y, r: 10, vr: -380, life: .8, max: .8, col: 0, w: 3 });
  particles.burst(player.x, player.y, 90, { speed: 380, life: [.5, 1.2], size: [2, 8], colors: [0, 1, 5], drag: .93 });
  for (const e of enemies) {
    if (!e.alive) continue;
    if (dist2(e.x, e.y, player.x, player.y) < 260 * 260) { damageEnemy(e, 14); e.slow = Math.max(e.slow || 0, 1.6); }
  }
  killEnemyBullets(player.x, player.y, 9999);
}

function tryGuard() {
  if (G.state !== 'playing' || player.guard > 0 || !player.alive) return;
  player.guard = cdOf('guard');
  player.guardT = 1.6;
  Audio2.sfx.guard(); flashAbil('guard');
  rings.push({ x: player.x, y: player.y, r: 18, vr: 260, life: .4, max: .4, col: 0, w: 4 });
  particles.burst(player.x, player.y, 34, { speed: 260, life: [.3, .7], size: [2, 6], colors: [0, 5], drag: .9 });
}

/* ---------------- shooting ---------------- */
function shoot() {
  if (player.fireCd > 0 || !player.alive) return;
  player.fireCd = .132;
  const a = player.aim;
  const spread = run.combo > 3.5 ? 0.045 : 0.02;
  for (let i = 0; i < 2; i++) {
    const ang = a + (i ? spread : -spread) + rand(-.012, .012);
    bullets.push({
      x: player.x + Math.cos(ang) * 18, y: player.y + Math.sin(ang) * 18,
      vx: Math.cos(ang) * 980 + player.vx * .15, vy: Math.sin(ang) * 980 + player.vy * .15,
      r: 4.6, life: .95, dead: false, dmg: 11 * (1 + bonus('light')) * (1 + (run.combo - 1) * .05), ang,
    });
  }
  player.kick = .55;
  Audio2.sfx.shoot();
  particles.emit(player.x + Math.cos(a) * 20, player.y + Math.sin(a) * 20, Math.cos(a) * 260, Math.sin(a) * 260, .14, 7, 1, 0, .86);
}

/* ---------------- enemies ---------------- */
const KIND = {
  mote: { r: 13, hp: 24, spd: 150, score: 14 },
  drifter: { r: 17, hp: 52, spd: 108, score: 26 },
  shardling: { r: 12, hp: 15, spd: 210, score: 12 },
  sentinel: { r: 21, hp: 32, spd: 76, score: 18 },
  echo: { r: 22, hp: 95, spd: 66, score: 45 },
  guardian: { r: 46, hp: 1400, spd: 90, score: 700, boss: true },
  zenith: { r: 44, hp: 4800, spd: 78, score: 1500, boss: true },
};

function spawnEnemy(kind, x, y) {
  const K = KIND[kind];
  const t = wave.n;
  const hpScale = kind === 'guardian' ? 1 + Math.max(0, wave.n - 5) * .22
    : kind === 'zenith' ? 1 + Math.max(0, wave.n - 10) * .14
      : 1 + Math.max(0, t - 1) * .17;
  const e = {
    kind, x, y, vx: 0, vy: 0, r: K.r, hp: K.hp * hpScale, maxHp: K.hp * hpScale,
    spd: K.spd * (1 + Math.min(.5, t * .035)), dead: false, alive: true, t: rand(0, 10), ph: rand(0, TAU),
    hurt: 0, stun: 0, slow: 0, aim: 0, cd: rand(.4, 1.8), atk: 0, state: 0, boss: !!K.boss,
    score: K.score, flashT: 0, phase: 1,
  };
  enemies.push(e);
  rings.push({ x, y, r: K.r * 2.6, vr: -60, life: .5, max: .5, col: 2, w: 2 });
  particles.burst(x, y, 18, { speed: 150, life: [.3, .7], size: [2, 6], colors: [2] });
  return e;
}

function edgePoint() {
  const a = rand(0, TAU), d = arena.r + 70;
  return { x: arena.x + Math.cos(a) * d, y: arena.y + Math.sin(a) * d };
}

function damageEnemy(e, dmg, kx = 0, ky = 0) {
  if (e.dead) return;
  e.hp -= dmg; e.hurt = 1; e.flashT = .12;
  e.vx += kx * (e.boss ? .12 : 1); e.vy += ky * (e.boss ? .12 : 1);
  if (e.hp <= 0) killEnemy(e);
}

function killEnemy(e) {
  e.dead = true; e.alive = false;
  run.kills++;
  addScore(e.score * (1 + wave.n * .05));
  Audio2.sfx.hit();
  if (e.boss) {
    shake(34); flash(.5, [255, 230, 255]); hitstop(.14); slowmo(.9);
    Audio2.sfx.boss();
    for (let i = 0; i < 6; i++) setTimeout(() => {
      const ang = rand(0, TAU), d = rand(20, 200);
      particles.burst(e.x + Math.cos(ang) * d, e.y + Math.sin(ang) * d, 40, { speed: 460, life: [.5, 1.4], size: [3, 12], colors: [2, 1, 0], drag: .9, streak: 1 });
      rings.push({ x: e.x + Math.cos(ang) * d, y: e.y + Math.sin(ang) * d, r: 8, vr: 600, life: .6, max: .6, col: pick([0, 1, 2]), w: 4 });
      shake(10);
    }, i * 130);
    wave.boss = null; wave.bossE = null; wave.defeatT = 0;
    for (let i = 0; i < 20; i++) { const a = i / 20 * TAU; dropShard(e.x + Math.cos(a) * 60, e.y + Math.sin(a) * 60, 2); }
    toast('СТРАЖ ПАЛ', 2000);
    bumpCombo();
  } else {
    particles.burst(e.x, e.y, 26, { speed: 300, life: [.35, .9], size: [2, 9], colors: [2, 1, 3], drag: .9, streak: 1 });
    rings.push({ x: e.x, y: e.y, r: e.r, vr: 240, life: .4, max: .4, col: 2, w: 2 });
    const drops = e.kind === 'echo' ? 5 : 2;
    for (let i = 0; i < drops; i++) dropShard(e.x, e.y, 1);
    bumpCombo();
  }
}

/* ---------------- shards ---------------- */
function dropShard(x, y, value = 1) {
  const a = rand(0, TAU), s = rand(60, 210);
  shards.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 12, value, r: 8, ph: rand(0, TAU) });
}
function collectShard(s) {
  addScore(s.value * 6);
  player.hp = Math.min(player.maxHp, player.hp + s.value * 2.2 * (1 + bonus('grace')));
  run.shards += s.value;
  Audio2.sfx.pickup();
  particles.burst(s.x, s.y, 10, { speed: 180, life: [.25, .6], size: [2, 6], colors: [0, 5], drag: .9 });
  rings.push({ x: s.x, y: s.y, r: 4, vr: 200, life: .3, max: .3, col: 0, w: 2 });
}

/* ---------------- damage ---------------- */
function hurtPlayer(dmg, fromX, fromY) {
  if (!player.alive || player.inv > 0) return;
  if (player.guardT > 0) {
    player.guardT = Math.max(0, player.guardT - .35);
    rings.push({ x: player.x, y: player.y, r: 22, vr: 420, life: .3, max: .3, col: 0, w: 3 });
    Audio2.sfx.shieldbreak();
    particles.burst(player.x, player.y, 16, { speed: 300, life: [.2, .5], size: [2, 6], colors: [0, 1] });
    return;
  }
  player.hp -= dmg;
  player.inv = .55;
  comboBreak();
  Audio2.sfx.hurt();
  shake(16); flash(.25, [255, 60, 80]); hitstop(.05);
  particles.burst(player.x, player.y, 24, { speed: 300, life: [.3, .8], size: [2, 8], colors: [3, 0], drag: .9 });
  document.getElementById('bossBar').classList.add('hit');
  clearTimeout(updateHud._bt); updateHud._bt = setTimeout(() => document.getElementById('bossBar').classList.remove('hit'), 260);
  const dx = player.x - fromX, dy = player.y - fromY, d = Math.hypot(dx, dy) || 1;
  player.vx += dx / d * 260; player.vy += dy / d * 260;
  if (player.hp <= 0) death();
}

function death() {
  if (!player.alive) return;
  player.alive = false; player.hp = 0;
  G.state = 'dead';
  Audio2.sfx.die(); duckMusic();
  shake(40); flash(.7, [255, 120, 120]); slowmo(1.4);
  for (let i = 0; i < 5; i++) setTimeout(() => {
    particles.burst(player.x + rand(-30, 30), player.y + rand(-30, 30), 50, { speed: 520, life: [.6, 1.8], size: [3, 14], colors: [0, 1, 5], drag: .92, streak: 1 });
    rings.push({ x: player.x, y: player.y, r: 10, vr: 700, life: .8, max: .8, col: 0, w: 6 });
    shake(20);
  }, i * 160);
  showGameOver();
}

/* ---------------- waves ---------------- */
function waveComposition(n) {
  const list = [];
  if (n % 5 === 0) return { list, boss: n < 10 ? 'guardian' : 'zenith' };
  const cnt = 4 + Math.min(22, n * 2);
  for (let i = 0; i < cnt; i++) {
    const r = Math.random();
    if (r < .30) list.push('shardling');
    else if (r < .60) list.push('mote');
    else if (r < .80) list.push(n >= 3 ? 'drifter' : 'mote');
    else if (r < .92) list.push('sentinel');
    else list.push(n >= 5 ? 'echo' : 'mote');
  }
  return { list, boss: null };
}

function startWave(n) {
  wave.n = n; wave.active = true; wave.clearT = 0; wave.spawnT = 0; wave.defeatT = 0;
  const comp = waveComposition(n);
  wave.boss = comp.boss; wave.bossE = null;
  if (comp.boss) {
    wave.spawnQueue = [];
    Audio2.sfx.boss(); duckMusic();
    toast(comp.boss === 'guardian' ? 'Страж колодца' : 'Зенит тьмы', 2600);
    document.getElementById('bossName').textContent = comp.boss === 'guardian' ? 'СТРАЖ КОЛОДЦА' : 'ЗЕНИТ ТЬМЫ';
    setTimeout(() => {
      if (G.state !== 'playing') return;
      wave.bossE = spawnEnemy(comp.boss, arena.x, arena.y - arena.r * .55);
    }, 1200);
  } else {
    wave.spawnQueue = comp.list.map(k => ({ kind: k, t: rand(0, 1.6) }));
    if (n > 1) Audio2.sfx.wave();
  }
  updateWaveHud();
}

function updateWaveHud() {
  const alive = enemies.filter(e => e.alive).length;
  document.getElementById('waveLabel').textContent = 'ВОЛНА ' + wave.n + (wave.boss ? ' · БОСС' : '');
  document.getElementById('waveSub').textContent = wave.boss ? '' : 'осталось ' + (alive + wave.spawnQueue.length);
  const bossBar = document.getElementById('bossBar');
  const bossE = enemies.find(e => e.boss && e.alive);
  if (bossE) {
    bossBar.classList.add('on');
    document.getElementById('bossFill').style.width = clamp(bossE.hp / bossE.maxHp * 100, 0, 100) + '%';
  } else bossBar.classList.remove('on');
}

/* ---------------- enemy AI ---------------- */
function enemyAI(e, dt) {
  const dx = player.x - e.x, dy = player.y - e.y, d = Math.hypot(dx, dy) || 1;
  const nx = dx / d, ny = dy / d;
  const slowF = e.slow > 0 ? .45 : 1;
  e.slow = Math.max(0, e.slow - dt);
  e.aim = Math.atan2(dy, dx);
  const stunF = e.stun > 0 ? 0 : 1;
  e.stun = Math.max(0, e.stun - dt);

  switch (e.kind) {
    case 'mote':
      e.vx += nx * e.spd * 4.2 * dt * slowF * stunF;
      e.vy += ny * e.spd * 4.2 * dt * slowF * stunF;
      break;
    case 'shardling': {
      const want = d < 170 ? -1 : 1;
      e.vx += (nx * want + -ny * Math.sin(e.t * 1.7) * .9) * e.spd * 6 * dt * slowF * stunF;
      e.vy += (ny * want + nx * Math.sin(e.t * 1.7) * .9) * e.spd * 6 * dt * slowF * stunF;
      break;
    }
    case 'drifter':
      e.vx += (nx * .8 + -ny * Math.sin(e.t * .8) * .6) * e.spd * 5 * dt * slowF * stunF;
      e.vy += (ny * .8 + nx * Math.sin(e.t * .8) * .6) * e.spd * 5 * dt * slowF * stunF;
      break;
    case 'sentinel': {
      const want = d > 330 ? 1 : d < 250 ? -1 : 0;
      e.vx += (nx * want + -ny * .35) * e.spd * 4 * dt * slowF * stunF;
      e.vy += (ny * want + nx * .35) * e.spd * 4 * dt * slowF * stunF;
      e.cd -= dt * slowF * stunF;
      if (e.cd <= 0 && d < 620) {
        e.cd = 1.9; e.atk = .35;
        for (let i = 0; i < 3; i++) fireEnemyBullet(e, e.aim + (i - 1) * .19, 300, 9, 0);
        Audio2.sfx.shoot();
      }
      break;
    }
    case 'echo': {
      const orbit = d < 260 ? -1 : 1;
      e.vx += (nx * orbit + -ny * .55) * e.spd * 3.4 * dt * slowF * stunF;
      e.vy += (ny * orbit + nx * .55) * e.spd * 3.4 * dt * slowF * stunF;
      e.cd -= dt * slowF * stunF;
      if (e.cd <= 0) {
        e.cd = 2.6; e.atk = .5;
        const base = e.aim + rand(-.4, .4);
        for (let i = 0; i < 9; i++) fireEnemyBullet(e, base + i / 9 * TAU, 190, 10, 2);
        Audio2.sfx.hit();
      }
      break;
    }
    case 'guardian':
    case 'zenith':
      bossAI(e, dt, nx, ny, d, slowF);
  }
  const damp = Math.pow(e.kind === 'mote' ? .90 : .88, dt * 60);
  e.vx *= damp; e.vy *= damp;
  e.x += e.vx * dt; e.y += e.vy * dt;
  e.atk = Math.max(0, e.atk - dt);
}

function bossAI(e, dt, nx, ny, d, slowF) {
  const Z = e.kind === 'zenith';
  e.state += dt;
  const hpFrac = e.hp / e.maxHp;
  if (e.phase === 1 && ((Z && hpFrac < .55) || (!Z && hpFrac < .5))) {
    e.phase = 2; e.state = 0;
    flash(.3, [255, 130, 220]); shake(24); Audio2.sfx.boss();
    toast(Z ? 'ФАЗА 2 — ГНЕВ' : 'ФАЗА 2', 1700);
    for (let i = 0; i < 60; i++) {
      const a = i / 60 * TAU;
      particles.emit(e.x + Math.cos(a) * e.r, e.y + Math.sin(a) * e.r, Math.cos(a) * 320, Math.sin(a) * 320, rand(.4, .9), rand(3, 8), 2, 0, .9, 1);
    }
  }
  const rage = e.phase === 2 ? 1.35 : 1;
  const want = d > 300 ? 1 : d < 190 ? -1 : 0;
  const drift = Math.sin(e.state * .7 + e.ph) * .8;
  e.vx += (nx * want * .9 + -ny * drift) * e.spd * .9 * dt * slowF;
  e.vy += (ny * want * .9 + nx * drift) * e.spd * .9 * dt * slowF;
  if (e.atk > 0) return;
  e.cd -= dt * slowF;
  if (e.cd > 0) return;
  e.cd = (Z ? 1.15 : 1.35) / rage;
  e.atk = .55 / rage;
  const spd = 210 * rage;
  const roll = Math.random();

  if (!Z) {
    if (e.phase === 1) {
      if (roll < .45) for (let i = 0; i < 5; i++) fireEnemyBullet(e, e.aim + (i - 2) * .21, spd, 12, 2);
      else if (roll < .8) for (let i = 0; i < 14; i++) fireEnemyBullet(e, i / 14 * TAU + e.state, spd * .8, 12, 0);
      else for (let i = 0; i < 3; i++) { const p = edgePoint(); spawnEnemy('shardling', p.x, p.y); }
    } else {
      if (roll < .4) {
        for (let i = 0; i < 24; i++) setTimeout(() => {
          if (e.alive && G.state === 'playing') for (let k = 0; k < 3; k++) fireEnemyBullet(e, k / 3 * TAU + i * .28, spd * .85, 11, pick([0, 2]));
        }, i * 34);
      } else if (roll < .75) {
        for (let i = 0; i < 7; i++) {
          const t = i - 3;
          setTimeout(() => { if (e.alive && G.state === 'playing') fireEnemyBullet(e, e.aim + t * .07, spd * 1.15, 13, 2); }, Math.abs(t) * 55);
        }
      } else { const p = edgePoint(); spawnEnemy('drifter', p.x, p.y); spawnEnemy('mote', -p.x, -p.y); }
    }
  } else {
    if (e.phase === 1) {
      if (roll < .35) for (let i = 0; i < 18; i++) fireEnemyBullet(e, i / 18 * TAU + e.state, spd * .95, 13, 3);
      else if (roll < .62) for (let i = 0; i < 5; i++) setTimeout(() => {
        if (e.alive && G.state === 'playing') for (let k = -1; k <= 1; k++) fireEnemyBullet(e, e.aim + k * .13, spd * 1.2, 14, 0);
      }, i * 120);
      else if (roll < .85) {
        const tgt = { x: player.x, y: player.y };
        rings.push({ x: tgt.x, y: tgt.y, r: 10, vr: 210, life: 1.1, max: 1.1, col: 3, w: 3, warn: 90 });
        setTimeout(() => { if (G.state === 'playing') explodeAt(tgt.x, tgt.y, 70, 22); }, 1100);
      } else for (let i = 0; i < 2; i++) { const p = edgePoint(); spawnEnemy('echo', p.x, p.y); }
    } else {
      if (roll < .45) {
        for (let i = 0; i < 22; i++) fireEnemyBullet(e, i / 22 * TAU + e.state, spd * .9, 12, 3);
        for (let i = 0; i < 22; i++) fireEnemyBullet(e, -i / 22 * TAU + e.state, spd * .62, 12, 2);
      } else if (roll < .68) {
        const tx = player.x, ty = player.y;
        for (let i = 0; i < 3; i++) setTimeout(() => {
          if (G.state !== 'playing') return;
          rings.push({ x: tx, y: ty, r: 10, vr: 240, life: .8, max: .8, col: 3, w: 3 });
          explodeAt(tx + rand(-140, 140), ty + rand(-140, 140), 62, 18);
        }, i * 380);
      } else if (roll < .87) {
        for (let i = 0; i < 3; i++) {
          const t = i - 1;
          setTimeout(() => {
            if (e.alive && G.state === 'playing') for (let k = 0; k < 4; k++) fireEnemyBullet(e, e.aim + t * .1 + rand(-.1, .1), spd * 1.3, 14, 3);
          }, i * 80);
        }
      } else for (let i = 0; i < 5; i++) { const p = edgePoint(); spawnEnemy('mote', p.x, p.y); }
    }
  }
}

function explodeAt(x, y, r, dmg) {
  rings.push({ x, y, r: 8, vr: 700, life: .45, max: .45, col: 3, w: 8 });
  particles.burst(x, y, 46, { speed: 480, life: [.35, 1], size: [3, 11], colors: [3, 2, 0], drag: .88, streak: 1 });
  shake(16); flash(.12, [255, 120, 180]); Audio2.sfx.nova();
  if (dist2(player.x, player.y, x, y) < r * r) hurtPlayer(dmg, x, y);
}

function fireEnemyBullet(e, ang, speed, dmg, col) {
  ebullets.push({
    x: e.x + Math.cos(ang) * (e.r * .8), y: e.y + Math.sin(ang) * (e.r * .8),
    vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed,
    r: col === 3 ? 8.5 : 7.5, life: 5, dead: false, dmg, col, ph: rand(0, TAU),
  });
}

/* ---------------- update ---------------- */
function update(dt) {
  G.time += dt;
  if (G.state !== 'playing') {
    particles.update(dt); updateRings(dt); updateMotes(dt);
    if (G.state === 'dead') { updateShards(dt); }
    updateCamera(dt);
    return;
  }
  run.comboT -= dt;
  if (run.comboT <= 0) comboBreak();
  const aliveCount = enemies.filter(e => e.alive).length;
  run.heat = lerp(run.heat, clamp(aliveCount / 14, 0, 1), dt * 2);

  updatePlayer(dt);
  updateWave(dt);
  for (const e of enemies) enemyAI(e, dt);
  updateEnemyCollisions(dt);
  updateBullets(dt);
  updateEnemyBullets(dt);
  updateShards(dt);
  particles.update(dt);
  updateRings(dt);
  updateMotes(dt);
  updateCamera(dt);
  updateHud();
  Audio2.update();
  Audio2.setHeat(run.heat);
  saveT += dt;
  if (saveT > 20) { saveT = 0; if (player.alive) snapshot(); }
}

function updatePlayer(dt) {
  const p = player;
  p.inv = Math.max(0, p.inv - dt);
  p.fireCd = Math.max(0, p.fireCd - dt);
  p.dashCd = Math.max(0, p.dashCd - dt);
  p.nova = Math.max(0, p.nova - dt);
  p.radiant = Math.max(0, p.radiant - dt);
  p.guard = Math.max(0, p.guard - dt);
  p.guardT = Math.max(0, p.guardT - dt);
  p.kick = Math.max(0, p.kick - dt * 5.6);
  if (!p.alive) return;

  const a = axis();
  if (p.dashT > 0) {
    p.dashT -= dt;
    p.vx = p.dashDir.x * 1250; p.vy = p.dashDir.y * 1250;
    p.inv = Math.max(p.inv, .05);
    if (Math.random() < .9) particles.emit(p.x, p.y, rand(-40, 40), rand(-40, 40), rand(.2, .45), rand(5, 11), 0, 0, .9, 1);
  } else {
    p.vx += a.x * 2600 * dt; p.vy += a.y * 2600 * dt;
    const damp = Math.pow(a.x || a.y ? .86 : .80, dt * 60);
    p.vx *= damp; p.vy *= damp;
    const sp = Math.hypot(p.vx, p.vy), maxSp = p.speed * (1 + bonus('stride'));
    if (sp > maxSp) { p.vx = p.vx / sp * maxSp; p.vy = p.vy / sp * maxSp; }
  }
  p.x += p.vx * dt; p.y += p.vy * dt;

  const dx = p.x - arena.x, dy = p.y - arena.y, d = Math.hypot(dx, dy);
  const lim = arena.r - p.r;
  if (d > lim) {
    p.x = arena.x + dx / d * lim; p.y = arena.y + dy / d * lim;
    const vn = (p.vx * dx + p.vy * dy) / d;
    if (vn > 0) { p.vx -= dx / d * vn * 1.4; p.vy -= dy / d * vn * 1.4; }
  }

  if (mouse.moved) {
    const wm = screenToWorld(mouse.x, mouse.y);
    const angToMouse = Math.atan2(wm.y - p.y, wm.x - p.x);
    const dA = ((angToMouse - p.aim + Math.PI * 3) % TAU) - Math.PI;
    p.aim += dA * Math.min(1, dt * 24);
  } else if (a.x || a.y) p.aim = Math.atan2(a.y, a.x);

  if (mouse.down || keys.KeyJ) shoot();

  p.trail.push({ x: p.x, y: p.y, t: .28 });
  for (let i = p.trail.length - 1; i >= 0; i--) { p.trail[i].t -= dt; if (p.trail[i].t <= 0) p.trail.splice(i, 1); }
  if (p.trail.length > 24) p.trail.shift();

  if (Math.random() < dt * 38) {
    const ang = rand(0, TAU), r = rand(12, 26);
    particles.emit(p.x + Math.cos(ang) * r, p.y + Math.sin(ang) * r, Math.cos(ang) * 30, Math.sin(ang) * 30, rand(.4, .9), rand(2, 4.5), 0, 0, .95);
  }
}

function updateEnemyCollisions(dt) {
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    e.t += dt; e.hurt = Math.max(0, e.hurt - dt * 4); e.flashT = Math.max(0, e.flashT - dt);
    if (e.dead) { enemies.splice(i, 1); continue; }
    if (player.alive) {
      const rr = e.r + player.r;
      if (dist2(e.x, e.y, player.x, player.y) < rr * rr) {
        const dx = player.x - e.x, dy = player.y - e.y, d = Math.hypot(dx, dy) || 1;
        player.x = e.x + dx / d * rr; player.y = e.y + dy / d * rr;
        hurtPlayer(e.boss ? 20 : 12, e.x, e.y);
        if (!e.boss) damageEnemy(e, 8, -dx / d * 240, -dy / d * 240);
      }
    }
    const edx = e.x - arena.x, edy = e.y - arena.y, ed = Math.hypot(edx, edy);
    const el = arena.r - e.r * .5;
    if (ed > el) { e.x = arena.x + edx / ed * el; e.y = arena.y + edy / ed * el; }
  }
}

function updateBullets(dt) {
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    b.life -= dt; b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.life <= 0) { bullets.splice(i, 1); continue; }
    let hit = false;
    for (const e of enemies) {
      if (e.dead) continue;
      const rr = e.r + b.r;
      if (dist2(b.x, b.y, e.x, e.y) < rr * rr) {
        const a = e.aim + Math.PI;
        damageEnemy(e, b.dmg, Math.cos(a) * 120, Math.sin(a) * 120);
        particles.burst(b.x, b.y, 6, { speed: 220, life: [.15, .4], size: [2, 5], colors: [0, 1], drag: .85, streak: 1 });
        rings.push({ x: b.x, y: b.y, r: 2, vr: 110, life: .18, max: .18, col: 1, w: 1.5 });
        hit = true; break;
      }
    }
    if (hit) { bullets.splice(i, 1); continue; }
    if (dist2(b.x, b.y, arena.x, arena.y) > (arena.r + 40) * (arena.r + 40)) {
      particles.burst(b.x, b.y, 3, { speed: 90, life: [.1, .3], size: [1.5, 3.5], colors: [0] });
      bullets.splice(i, 1);
    }
  }
}

function updateEnemyBullets(dt) {
  for (let i = ebullets.length - 1; i >= 0; i--) {
    const b = ebullets[i];
    if (b.dead) { ebullets.splice(i, 1); continue; }
    b.life -= dt; b.ph += dt * 6;
    b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.life <= 0) { ebullets.splice(i, 1); continue; }
    if (player.alive && player.inv <= 0) {
      const rr = b.r + player.r * .75;
      if (dist2(b.x, b.y, player.x, player.y) < rr * rr) {
        hurtPlayer(b.dmg, b.x, b.y);
        particles.burst(b.x, b.y, 6, { speed: 160, life: [.15, .4], size: [2, 5], colors: [3], drag: .86 });
        ebullets.splice(i, 1);
        continue;
      }
    }
    if (dist2(b.x, b.y, arena.x, arena.y) > (arena.r + 120) * (arena.r + 120)) ebullets.splice(i, 1);
  }
}

function updateShards(dt) {
  for (let i = shards.length - 1; i >= 0; i--) {
    const s = shards[i];
    s.life -= dt; s.ph += dt * 3;
    const dx = player.x - s.x, dy = player.y - s.y, d = Math.hypot(dx, dy) || 1;
    if (G.state === 'playing' && player.alive) {
      if (d < 220 * (1 + bonus('reach'))) { const pull = 1400 / Math.max(40, d); s.vx += dx / d * pull * 60 * dt; s.vy += dy / d * pull * 60 * dt; }
      if (d < player.r + s.r + 10) { collectShard(s); shards.splice(i, 1); continue; }
    }
    const damp = Math.pow(.93, dt * 60);
    s.vx *= damp; s.vy *= damp;
    s.x += s.vx * dt; s.y += s.vy * dt;
    if (s.life <= 0) shards.splice(i, 1);
  }
}

function updateRings(dt) {
  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i];
    r.life -= dt; r.r += r.vr * dt;
    if (r.life <= 0 || r.r < 0) rings.splice(i, 1);
  }
}

function updateMotes(dt) {
  for (const m of motes) {
    m.ph += dt * m.sp;
    m.x += m.drift * dt;
    m.y -= dt * m.sp * 9;
    const wy = cam.y - 1700, wx = cam.x - 1700;
    if (m.y < wy - 100) m.y += 3400;
    if (m.x < wx - 100) m.x += 3400; else if (m.x > wx + 3500) m.x -= 3400;
  }
}

function updateWave(dt) {
  if (!wave.active) return;
  wave.t += dt;
  if (wave.boss) {
    const bossE = enemies.find(e => e.boss && e.alive);
    if (!bossE) {
      wave.defeatT += dt;
      if (wave.defeatT > 2.4) { wave.boss = false; wave.active = false; nextWave(); }
    }
  } else {
    wave.spawnT += dt;
    for (let i = wave.spawnQueue.length - 1; i >= 0; i--) {
      const q = wave.spawnQueue[i];
      if (wave.spawnT >= q.t) {
        wave.spawnQueue.splice(i, 1);
        const p = edgePoint();
        spawnEnemy(q.kind, p.x, p.y);
      }
    }
    const alive = enemies.filter(e => e.alive).length;
    if (wave.spawnQueue.length === 0 && alive === 0) {
      wave.clearT += dt;
      if (wave.clearT > 1.1) {
        wave.active = false;
        addScore(30 + wave.n * 18);
        nextWave();
      }
    }
  }
  updateWaveHud();
  checkStory();
}

function checkStory() {
  const entry = Story.newestTail(wave.n);
  if (entry && Save.markSeen(entry.id) && wave.n > 1) toast('КОДЕКС · ' + entry.title.toUpperCase(), 2000);
}

function nextWave() { startWave(wave.n + 1); }

/* ---------------- HUD ---------------- */
const el = {
  lum: document.getElementById('lumVal'),
  hpFill: document.getElementById('hpFill'),
  hpText: document.getElementById('hpText'),
  combo: document.getElementById('combo'),
  dash: document.getElementById('ab-dash'),
  nova: document.getElementById('ab-nova'),
  radiant: document.getElementById('ab-radiant'),
  guard: document.getElementById('ab-guard'),
};
function setCooldown(elx, rem, total) {
  if (rem > 0) {
    elx.classList.add('cooling'); elx.classList.remove('ready');
    elx.style.setProperty('--p', (100 - rem / total * 100) + '%');
  } else {
    elx.classList.remove('cooling'); elx.classList.add('ready');
    elx.style.setProperty('--p', '100%');
  }
}
function flashAbil(id) {
  const e = el[id]; if (!e) return;
  e.classList.remove('flash'); void e.offsetWidth; e.classList.add('flash');
}
function updateHud() {
  el.lum.textContent = Math.floor(run.lumens).toLocaleString('ru-RU');
  el.hpFill.style.width = clamp(player.hp / player.maxHp, 0, 1) * 100 + '%';
  el.hpText.textContent = Math.max(0, Math.round(player.hp));
  el.combo.textContent = run.combo > 1.01 ? '×' + run.combo.toFixed(1) + '  РАЗГОН' : '';
  el.combo.classList.toggle('on', run.combo > 1.01);
  setCooldown(el.dash, player.dashCd, cdOf('dash'));
  setCooldown(el.nova, player.nova, cdOf('nova'));
  setCooldown(el.radiant, player.radiant, cdOf('radiant'));
  setCooldown(el.guard, player.guard, cdOf('guard'));
}

/* ---------------- camera ---------------- */
function screenToWorld(sx, sy) {
  return { x: (sx - G.W / 2) / cam.zoom + cam.x, y: (sy - G.H / 2) / cam.zoom + cam.y };
}
function updateCamera(dt) {
  let tx = arena.x, ty = arena.y, tz = baseZoom();
  if (G.state === 'playing' && player.alive) {
    tx = lerp(arena.x, player.x, .55);
    ty = lerp(arena.y, player.y, .55);
    if (mouse.moved) {
      const wm = screenToWorld(mouse.x, mouse.y);
      tx += (wm.x - player.x) * .05; ty += (wm.y - player.y) * .05;
    }
    const d = Math.hypot(player.x - arena.x, player.y - arena.y);
    tz = baseZoom() * (1 - clamp(d / (arena.r * 1.6), 0, 1) * .05);
  } else if (G.state === 'title') tz = baseZoom() * .93;
  const k = 1 - Math.pow(.0025, dt);
  cam.x = lerp(cam.x, tx, k);
  cam.y = lerp(cam.y, ty, k);
  cam.zoom = lerp(cam.zoom, tz, k * .8);
}

/* ---------------- drawing ---------------- */
const Scanlines = { canvas: null, pattern: null };

/* Baked art layers: the heavy static floor inlay and the nebula backdrop are
   rendered once into offscreen canvases and blitted afterwards. */
const LayerCache = (() => {
  let floor = null, floorKey = '', bgImg = null;

  function bakeFloor() {
    const w = Math.max(16, Math.ceil(arena.r * 2.5 * G.dpr));
    if (!floor) floor = document.createElement('canvas');
    if (floor.width !== w) { floor.width = w; floor.height = w; }
    const g = floor.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, w, w);
    g.scale(w / (arena.r * 2.5), w / (arena.r * 2.5));
    const cx = arena.r * 1.25, cy = arena.r * 1.25, r = arena.r;

    let grd = g.createRadialGradient(cx, cy, r * .1, cx, cy, r * 1.22);
    grd.addColorStop(0, 'rgba(34,41,70,.92)');
    grd.addColorStop(.42, 'rgba(17,22,40,.78)');
    grd.addColorStop(.86, 'rgba(8,11,22,.35)');
    grd.addColorStop(1, 'rgba(4,6,14,0)');
    g.fillStyle = grd; g.beginPath(); g.arc(cx, cy, r * 1.25, 0, TAU); g.fill();

    const ring = (rr, col, lw, dash) => {
      g.beginPath(); g.arc(cx, cy, rr, 0, TAU);
      g.setLineDash(dash || []); g.strokeStyle = col; g.lineWidth = lw; g.stroke(); g.setLineDash([]);
    };
    ring(r - 16, 'rgba(255,207,136,.20)', 2.2);
    ring(r - 2, 'rgba(255,207,136,.11)', 1.2);
    ring(r - 58, 'rgba(255,217,160,.09)', 1.1);
    ring(r * .35, 'rgba(255,217,160,.07)', 1);
    ring(r * .62, 'rgba(160,180,255,.055)', 1, [4, 14]);
    ring(r * .9, 'rgba(160,180,255,.045)', 1, [2, 10]);

    const runes = 72;
    for (let k = 0; k < runes; k++) {
      const a = k / runes * TAU, rad = r - 30;
      const len = 6 + (k % 6 === 0 ? 16 : 0) + (k % 3 === 0 ? 4 : 0);
      g.globalAlpha = .32 + .16 * Math.sin(k * .5);
      g.strokeStyle = '#ffd9a0'; g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
      g.lineTo(cx + Math.cos(a) * (rad - len), cy + Math.sin(a) * (rad - len));
      if (k % 6 === 0) {
        g.lineTo(cx + Math.cos(a + .045) * (rad - len * .3), cy + Math.sin(a + .045) * (rad - len * .3));
        g.lineTo(cx + Math.cos(a - .02) * (rad - len * .75), cy + Math.sin(a - .02) * (rad - len * .75));
      }
      g.stroke();
    }
    g.globalAlpha = 1;

    for (let pass = 0; pass < 2; pass++) {
      const base = r * (pass ? .54 : .79), rot = pass ? Math.PI / 12 : 0;
      g.beginPath();
      for (let k = 0; k < 12; k++) {
        const a = rot + k / 12 * TAU - Math.PI / 2;
        const b = rot + (k + 5) / 12 * TAU - Math.PI / 2;
        g.moveTo(cx + Math.cos(a) * base, cy + Math.sin(a) * base);
        g.lineTo(cx + Math.cos(b) * base, cy + Math.sin(b) * base);
      }
      g.strokeStyle = pass ? 'rgba(255,217,160,.11)' : 'rgba(255,217,160,.085)';
      g.lineWidth = 1.4; g.stroke();
    }

    g.strokeStyle = 'rgba(159,182,255,.075)'; g.lineWidth = 1;
    for (let k = 0; k < 48; k++) {
      const a = k / 48 * TAU;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r * .2, cy + Math.sin(a) * r * .2);
      g.lineTo(cx + Math.cos(a) * r * .95, cy + Math.sin(a) * r * .95);
      g.stroke();
    }

    const rnd = mulberry32(99);
    for (let i = 0; i < 2200; i++) {
      const a = rnd() * TAU, d = Math.sqrt(rnd()) * r * 1.05;
      const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d, s = .6 + rnd() * 2.2;
      g.fillStyle = rnd() < .5 ? `rgba(255,240,210,${.02 + rnd() * .045})` : `rgba(120,150,255,${.015 + rnd() * .035})`;
      g.fillRect(x, y, s, s);
    }

    g.lineWidth = 1;
    for (let k = 0; k < 26; k++) {
      const rr = r * (.3 + k * .03), off = k * .21;
      g.globalAlpha = .045; g.strokeStyle = '#cfe0ff';
      g.beginPath();
      for (let s = 0; s <= 40; s++) {
        const a = off + s / 40 * TAU * .5;
        const wob = rr + Math.sin(s * .7 + k) * 6;
        s ? g.lineTo(cx + Math.cos(a) * wob, cy + Math.sin(a) * wob)
          : g.moveTo(cx + Math.cos(a) * wob, cy + Math.sin(a) * wob);
      }
      g.stroke();
    }
    g.globalAlpha = 1;
    return floor;
  }

  function getFloor() {
    const key = Math.round(arena.r) + ':' + G.dpr;
    if (key !== floorKey) { floorKey = key; bakeFloor(); }
    return floor;
  }

  function getBackground() {
    const w = Math.max(2, Math.ceil(G.W / 2)), h = Math.max(2, Math.ceil(G.H / 2));
    if (bgImg && bgImg.width === w && bgImg.height === h) return bgImg;
    if (!bgImg) bgImg = document.createElement('canvas');
    bgImg.width = w; bgImg.height = h;
    const g = bgImg.getContext('2d'), cx = w * .5, cy = h * .45, R = Math.max(w, h) * .85;
    g.fillStyle = '#020308'; g.fillRect(0, 0, w, h);
    const grd = g.createRadialGradient(cx, cy, 0, cx, cy, R);
    grd.addColorStop(0, '#0d1222'); grd.addColorStop(.5, '#060810'); grd.addColorStop(1, '#020308');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    const neb = ['#3a2e6b', '#123a52', '#4a2a3f', '#1c2a5c'];
    for (let o = 0; o < 4; o++) {
      const rr = R * (.28 + o * .14);
      g.globalAlpha = .05; g.fillStyle = neb[o];
      for (let k = 0; k < 5; k++) {
        g.beginPath();
        g.arc(cx + Math.cos(k * 1.3 + o) * rr * .4, cy + Math.sin(k * .9 + o) * rr * .35, rr * (.5 + k * .08), 0, TAU);
        g.fill();
      }
    }
    g.globalAlpha = 1;
    return bgImg;
  }

  return { getFloor, getBackground };
})();

/* Bloom: downsample the frame, blur it twice, add it back with 'lighter'. */
const BLOOM_W = 420, BLOOM_H = 262;
const cBright = document.createElement('canvas');
const cBlurA = document.createElement('canvas');
const cBlurB = document.createElement('canvas');
cBright.width = cBlurA.width = cBlurB.width = BLOOM_W;
cBright.height = cBlurA.height = cBlurB.height = BLOOM_H;
const gBright = cBright.getContext('2d', { alpha: false });
const gBlurA = cBlurA.getContext('2d', { alpha: false });
const gBlurB = cBlurB.getContext('2d', { alpha: false });

function bloomPass(strength) {
  if (strength <= .02) return;
  gBright.globalCompositeOperation = 'source-over';
  gBright.globalAlpha = 1;
  gBright.drawImage(cv, 0, 0, BLOOM_W, BLOOM_H);
  gBlurA.globalCompositeOperation = 'source-over';
  gBlurA.globalAlpha = 1;
  gBlurA.filter = 'blur(1.8px)';
  gBlurA.drawImage(cBright, 0, 0);
  gBlurA.filter = 'none';
  gBlurB.globalCompositeOperation = 'copy';
  gBlurB.globalAlpha = 1;
  gBlurB.drawImage(cBlurA, 0, 0);
  ctx.save();
  ctx.setTransform(G.dpr, 0, 0, G.dpr, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = Math.min(1, strength) * .55;
  ctx.drawImage(cBlurB, 0, 0, G.W, G.H);
  ctx.globalAlpha = Math.min(1, strength) * .18;
  ctx.drawImage(cBlurA, -4, -4, G.W + 8, G.H + 8);
  ctx.restore();
}


function drawFloor(t) {
  const { x, y, r } = arena;
  // baked inlay art
  ctx.globalAlpha = 1;
  ctx.drawImage(LayerCache.getFloor(), x - r * 1.25, y - r * 1.25, r * 2.5, r * 2.5);
  // living light
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const breathe = .5 + .5 * Math.sin(t * .6);
  glowArc(ctx, x, y - r * .1, r * (1.02 + breathe * .07), .085 + breathe * .05);
  const a0 = t * .12;
  ctx.globalAlpha = .10; ctx.strokeStyle = '#ffe4b0'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x, y, r * .99, a0, a0 + 1.15); ctx.stroke();
  ctx.globalAlpha = .05;
  ctx.beginPath(); ctx.arc(x, y, r * .86, -a0 * 1.6, -a0 * 1.6 + .7); ctx.stroke();
  if (player.alive && player.hp / player.maxHp < .35) {
    glowArc(ctx, player.x, player.y, 160, .09 + (Math.sin(t * 5) * .5 + .5) * .07);
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

function drawDust(t) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < motes.length; i++) {
    const m = motes[i];
    const par = 1 - m.z * .55;
    const x = (m.x - cam.x) * par + cam.x + Math.sin(m.ph * .7) * 10;
    const y = (m.y - cam.y) * par + cam.y + Math.cos(m.ph * .5) * 8;
    const tw = .45 + .55 * Math.sin(m.ph * 1.7);
    ctx.globalAlpha = (.09 + .16 * tw) * (.3 + m.z * .7);
    ctx.fillStyle = m.hue ? '#bff0ff' : '#ffe2ae';
    ctx.beginPath(); ctx.arc(x, y, m.sz * (.8 + tw * .3), 0, TAU); ctx.fill();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

function drawPillars(t) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < pillars.length; i++) {
    const p = pillars[i];
    const fl = .55 + .45 * Math.sin(t * 1.7 + p.ph) * Math.sin(t * .43 + p.ph * 2);
    glowArc(ctx, p.x, p.y - p.h * .45, p.w * 8 + fl * 30, .07 + fl * .05);
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

function drawShadows() {
  ctx.globalAlpha = .26;
  ctx.fillStyle = '#000';
  for (const e of enemies) {
    const k = e.boss ? 1.6 : 1;
    ctx.beginPath();
    ctx.ellipse(e.x + e.r * .35, e.y + e.r * .75 * k, e.r * .75 * k, e.r * .32 * k, 0, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawRings() {
  for (const r of rings) {
    const k = r.life / r.max;
    const col = ['#ffd9a0', '#fff6e6', '#c9a6ff', '#ff7aa8', '#9ff4ff'][r.col] || '#ffd9a0';
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ringOn(ctx, r.x, r.y, r.r, k * .9, Math.max(1, r.w * k), col);
    ringOn(ctx, r.x, r.y, r.r * .9, k * .35, Math.max(.6, r.w * k * .5), '#ffffff');
    if (r.warn) {
      ctx.globalAlpha = (1 - k) * .22;
      ctx.fillStyle = '#ff5fa0';
      ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }
}

function drawStar(g, x, y, r, points, inner, rot, fill, alpha = 1) {
  g.save(); g.beginPath(); g.translate(x, y); g.rotate(rot);
  for (let i = 0; i < points * 2; i++) {
    const a = i / (points * 2) * TAU - Math.PI / 2;
    const rr = i % 2 ? r * inner : r;
    i ? g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : g.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  g.closePath(); g.globalAlpha = alpha; g.fillStyle = fill; g.fill(); g.globalAlpha = 1; g.restore();
}
function drawPolygon(g, x, y, r, sides, rot, fill, stroke = null, lw = 1.5) {
  g.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = i / sides * TAU + rot;
    i ? g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r) : g.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  g.closePath();
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
}

function drawPlayer(t) {
  const p = player;
  if (!p.alive) return;
  const flick = p.inv > 0 ? (Math.sin(G.time * 60) > 0 ? 1 : .35) : 1;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < p.trail.length; i++) {
    const tr = p.trail[i];
    const k = i / p.trail.length;
    glowArc(ctx, tr.x, tr.y, 8 + k * 16, (1 - k) * .34);
  }
  if (p.guardT > 0) {
    const k = p.guardT / 1.6;
    glowArc(ctx, p.x, p.y, 48, .35 + .4 * k);
    ringOn(ctx, p.x, p.y, 42 + Math.sin(t * 20) * 2, .5 + .4 * k, 2, '#ffe2a8');
  }
  if (p.inv > .5) ringOn(ctx, p.x, p.y, 60 + Math.sin(t * 9) * 6, .3 + .2 * Math.sin(t * 9), 1.6, '#fff8e8');
  glowArc(ctx, p.x, p.y, 118, .26);
  ctx.restore();

  // body: layered crystal star
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.globalAlpha = flick;
  drawStar(ctx, 0, 0, p.r * 1.95, 4, .3, t * .7, 'rgba(255,236,190,.7)');
  drawStar(ctx, 0, 0, p.r * 1.3, 4, .3, -t * 1.1, 'rgba(255,250,235,.95)');
  ctx.beginPath(); ctx.arc(0, 0, p.r * .55, 0, TAU);
  ctx.fillStyle = '#fffdf6'; ctx.fill();
  ctx.restore();
  ctx.globalAlpha = 1;

  const a = p.aim, rec = -p.kick * 7;
  ctx.save();
  ctx.translate(p.x, p.y); ctx.rotate(a);
  ctx.globalAlpha = .92;
  ctx.beginPath();
  ctx.moveTo(10 + rec, -4.5); ctx.lineTo(26 + rec, 0); ctx.lineTo(10 + rec, 4.5);
  ctx.fillStyle = '#fff4d8'; ctx.fill();
  ctx.restore();
  if (p.kick > .35) {
    const s = (p.kick - .35) / .65;
    glowArc(ctx, p.x + Math.cos(a) * (28 + rec), p.y + Math.sin(a) * (28 + rec), 26 * s + 10, .8 * s);
  }
  const pulse = (t * .8) % 1;
  ringOn(ctx, p.x, p.y, 26 + pulse * 46, (1 - pulse) * .3, 1.4 + (1 - pulse) * 2.2, 'rgba(255,235,190,.9)');
  ctx.globalAlpha = 1;
}

function drawEnemy(e, t) {
  const hurt = e.hurt, flashW = e.flashT > 0, stunGlow = e.stun > 0;
  switch (e.kind) {
    case 'mote':
      glowArc(ctx, e.x, e.y, e.r * 2.6, .42 + hurt * .4 + (stunGlow ? .25 : 0));
      drawStar(ctx, e.x, e.y, e.r * (.95 + Math.sin(t * 4 + e.ph) * .1), 4, .45, t * 2 + e.ph, flashW ? '#fff' : 'rgba(196,160,255,.95)');
      drawStar(ctx, e.x, e.y, e.r * .55, 4, .45, -t * 3, 'rgba(255,240,255,.9)');
      break;
    case 'shardling':
      glowArc(ctx, e.x, e.y, e.r * 2.4, .4 + hurt * .35);
      drawPolygon(ctx, e.x, e.y, e.r, 3, t * 3.2 + e.ph, flashW ? '#fff' : 'rgba(214,140,255,.95)', 'rgba(255,255,255,.4)', 1.5);
      break;
    case 'drifter':
      glowArc(ctx, e.x, e.y, e.r * 3, .36 + hurt * .35);
      drawPolygon(ctx, e.x, e.y, e.r, 6, t * .9 + e.ph, 'rgba(150,110,235,.55)', flashW ? '#fff' : 'rgba(210,170,255,.9)', 2);
      drawPolygon(ctx, e.x, e.y, e.r * .55, 6, -t * 1.6, 'rgba(240,220,255,.85)', null);
      break;
    case 'sentinel':
      glowArc(ctx, e.x, e.y, e.r * 2.6, .3 + (e.atk > 0 ? .4 : 0) + hurt * .3);
      drawPolygon(ctx, e.x, e.y, e.r, 3, e.aim + Math.PI / 2, flashW ? '#fff' : 'rgba(120,90,200,.9)', 'rgba(255,140,200,.8)', 2);
      drawPolygon(ctx, e.x, e.y, e.r * .5, 3, e.aim + Math.PI / 2 + Math.PI, 'rgba(255,120,180,.95)', null);
      if (e.cd < .35) {
        const k = 1 - e.cd / .35;
        ctx.globalAlpha = k * .5; ctx.beginPath();
        ctx.arc(e.x, e.y, e.r * 1.8, e.aim - .35, e.aim + .35);
        ctx.lineTo(e.x, e.y); ctx.fillStyle = '#ff7ac0'; ctx.fill(); ctx.globalAlpha = 1;
      }
      break;
    case 'echo': {
      glowArc(ctx, e.x, e.y, e.r * 3.4, .38 + hurt * .35);
      const rot = t * .6 + e.ph;
      for (let k = 0; k < 2; k++) {
        drawPolygon(ctx, e.x + Math.cos(rot + k * Math.PI) * 10, e.y + Math.sin(rot + k * Math.PI) * 10,
          e.r * .62, 4, -rot * 1.4, flashW ? '#fff' : 'rgba(175,120,255,.55)', 'rgba(235,210,255,.85)', 1.5);
      }
      drawStar(ctx, e.x, e.y, e.r * .55, 6, .5, rot, 'rgba(255,245,255,.95)');
      if (e.cd < .5) glowArc(ctx, e.x, e.y, e.r * (2 + (1 - e.cd / .5) * 3), (1 - e.cd / .5) * .5);
      break;
    }
    case 'guardian':
    case 'zenith': {
      const Z = e.kind === 'zenith';
      const R = e.r, rot = t * .35 + e.ph;
      glowArc(ctx, e.x, e.y, R * 4.4, .3 + (e.atk > 0 ? .3 : 0));
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ringOn(ctx, e.x, e.y, R * 2.1, .32, 3, Z ? '#ff9ad0' : '#cdb2ff');
      ringOn(ctx, e.x, e.y, R * 1.55, .2, 2, Z ? '#ffd0ea' : '#e8dcff');
      ctx.restore();
      drawPolygon(ctx, e.x, e.y, R, 6, rot, flashW ? '#fff' : (Z ? 'rgba(90,30,80,.9)' : 'rgba(70,50,140,.9)'), 'rgba(255,255,255,.5)', 2.5);
      drawPolygon(ctx, e.x, e.y, R * .72, 6, -rot * 1.6, (Z ? 'rgba(255,120,190,.55)' : 'rgba(200,160,255,.55)'), null);
      drawStar(ctx, e.x, e.y, R * .5, Z ? 4 : 6, .35, rot * 2.2, Z ? 'rgba(255,230,245,.98)' : 'rgba(245,235,255,.98)');
      for (let k = 0; k < 4; k++) {
        const a = rot * 1.4 + k / 4 * TAU;
        const rr = R * (1.5 + Math.sin(t * 1.3 + k) * .12);
        glowArc(ctx, e.x + Math.cos(a) * rr, e.y + Math.sin(a) * rr, 11, .8);
      }
      break;
    }
  }
  if (!e.boss && e.hp < e.maxHp) {
    const w = e.r * 2.2, k = clamp(e.hp / e.maxHp, 0, 1);
    ctx.globalAlpha = .5; ctx.fillStyle = '#ff9ac0';
    ctx.fillRect(e.x - w / 2, e.y - e.r - 12, w * k, 2); ctx.globalAlpha = 1;
  }
}

function drawEnemyBullets() {
  for (const b of ebullets) {
    glowArc(ctx, b.x, b.y, b.r * 3.0, .55);
    ctx.beginPath(); ctx.arc(b.x, b.y, b.r * .64, 0, TAU);
    ctx.fillStyle = b.col === 3 ? '#ffd0e4' : b.col === 2 ? '#e6d6ff' : '#fff2d6'; ctx.fill();
  }
}

function drawBullets() {
  for (const b of bullets) {
    glowArc(ctx, b.x, b.y, 15, .5);
    ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.ang);
    ctx.fillStyle = 'rgba(255,250,230,.95)';
    ctx.beginPath(); ctx.ellipse(0, 0, 9, 2.6, 0, 0, TAU); ctx.fill();
    ctx.restore();
  }
}

function drawShards(t) {
  for (const s of shards) {
    const a = s.life < 3 ? (.4 + .6 * (Math.sin(t * 18) > 0 ? 1 : .3)) : 1;
    glowArc(ctx, s.x, s.y, 20, .55 * a);
    drawStar(ctx, s.x, s.y, 7 + Math.sin(t * 5 + s.ph) * 1, 4, .35, t * 2, `rgba(255,240,200,${a})`);
  }
}

/* ---------------- main render ---------------- */
function render(dt) {
  const t = G.time;
  ctx.setTransform(G.dpr, 0, 0, G.dpr, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.drawImage(LayerCache.getBackground(), 0, 0, G.W, G.H);

  let shx = 0, shy = 0;
  if (G.shake > .2) {
    shx = rand(-1, 1) * G.shake; shy = rand(-1, 1) * G.shake;
    G.shake *= Math.pow(.0008, dt);
  } else G.shake = 0;

  ctx.save();
  ctx.translate(G.W / 2 + shx, G.H / 2 + shy);
  ctx.scale(cam.zoom, cam.zoom);
  ctx.translate(-cam.x, -cam.y);

  drawFloor(t);
  drawDust(t);
  drawShadows();
  drawRings();
  particles.draw(ctx, 0);
  drawShards(t);
  for (const e of enemies) drawEnemy(e, t);
  drawBullets();
  drawEnemyBullets();
  drawPlayer(t);
  drawPillars(t);
  particles.draw(ctx, 1);
  ctx.restore();

  bloomPass(G.bloom * (1 + run.heat * .25));

  // colour grade + vignette
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = `rgba(${60 + run.heat * 30 | 0},0,40,${.10 + run.heat * .10})`;
  ctx.fillRect(0, 0, G.W, G.H);
  ctx.restore();
  const vg = ctx.createRadialGradient(G.W / 2, G.H / 2, Math.min(G.W, G.H) * .18, G.W / 2, G.H / 2, Math.max(G.W, G.H) * .72);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(.6, 'rgba(0,0,0,.20)');
  vg.addColorStop(1, 'rgba(0,0,0,.82)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, G.W, G.H);

  if (G.flash > .01) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = `rgba(${G.flashCol[0]},${G.flashCol[1]},${G.flashCol[2]},${Math.min(1, G.flash)})`;
    ctx.fillRect(0, 0, G.W, G.H); ctx.restore();
    G.flash *= Math.pow(.0004, dt);
    if (G.flash < .01) G.flash = 0;
  }

  if (G.H > 500) {
    if (!Scanlines.canvas) {
      Scanlines.canvas = document.createElement('canvas');
      Scanlines.canvas.width = 8; Scanlines.canvas.height = 3;
      const sg = Scanlines.canvas.getContext('2d');
      sg.fillStyle = 'rgba(0,0,0,.10)'; sg.fillRect(0, 0, 8, 1);
    }
    if (!Scanlines.pattern) Scanlines.pattern = ctx.createPattern(Scanlines.canvas, 'repeat');
    if (Scanlines.pattern) {
      ctx.save(); ctx.globalAlpha = .45; ctx.fillStyle = Scanlines.pattern;
      ctx.fillRect(0, 0, G.W, G.H); ctx.restore();
    }
  }
}

/* ---------------- flow ---------------- */
let saveT = 0;
let banked = false;

/* write the current descent into the persistent save */
function snapshot(extra) {
  if (!player.alive && !(extra && extra.dead)) return;
  Save.snapshot({
    wave: wave.n, lumens: Math.floor(run.lumens), shards: run.shards,
    bestCombo: +run.bestCombo.toFixed(2), at: Date.now(), ...(extra || {}),
  });
}
function applyStats() {
  player.maxHp = 100 + bonus('vigor');
  player.speed = 335 * (1 + bonus('stride'));
}

function resetRun() {
  enemies.length = 0; bullets.length = 0; ebullets.length = 0; shards.length = 0; rings.length = 0;
  particles.clear();
  applyStats();
  Object.assign(player, {
    x: arena.x, y: arena.y + 120, vx: 0, vy: 0, hp: player.maxHp, inv: 1.2, alive: true,
    dashCd: 0, dashT: 0, nova: 0, radiant: 0, guard: 0, guardT: 0, fireCd: 0, trail: [],
  });
  Object.assign(run, { lumens: 0, shards: 0, combo: 1, comboT: 0, bestCombo: 1, heat: 0, kills: 0 });
  banked = false;
  arena.idx = 0;
  const A = ARENA_POS[0];
  arena.x = A.x; arena.y = A.y; arena.r = A.r;
  wave.n = 0; wave.t = 0; wave.active = false; wave.spawnQueue = []; wave.boss = null; wave.bossE = null;
  cam.x = arena.x; cam.y = arena.y;
  saveT = 0;
  G.state = 'playing';
  startWave(1);
  updateHud();
}

/* open the gates exactly as they were left */
function resumeRun() {
  const snap = Save.data.lastRun;
  if (!snap || snap.wave <= 1) { startGame(); return; }
  Audio2.ensure();
  ['screen-title', 'screen-over', 'screen-pause'].forEach(id => document.getElementById(id).classList.add('hidden'));
  document.getElementById('hud').classList.remove('hidden');
  resetRun();
  wave.n = snap.wave;
  run.lumens = snap.lumens; run.shards = snap.shards; run.bestCombo = snap.bestCombo || 1;
  Save.clearSnapshot();
  startWave(wave.n);
  updateHud();
  toast('СПУСК ПРОДОЛЖАЕТСЯ — ВОЛНА ' + wave.n, 2200);
}

function startGame() {
  Audio2.ensure();
  UI.hideAll();
  document.getElementById('hud').classList.remove('hidden');
  document.getElementById('toast').classList.remove('on');
  resetRun();
}

/* bank 30% of the run into the meta currency (once per run) */
function bankResult() {
  if (banked) return;
  banked = true;
  const amount = Math.floor(run.lumens * .3);
  if (amount > 0) Save.bank(amount);
  const d = Save.data;
  d.runs++;
  d.best = Math.max(d.best || 0, Math.floor(run.lumens));
  d.bestWave = Math.max(d.bestWave || 0, wave.n);
  d.kills = (d.kills || 0) + run.kills;
  Save.save();
  UI.bankLine();
  UI.continueLine();
}

function setPaused(p) {
  if (p && G.state === 'playing') {
    G.state = 'paused';
    document.getElementById('screen-pause').classList.remove('hidden');
    snapshot({ paused: true });
    UI.refreshPauseSave();
  } else if (!p && G.state === 'paused') {
    G.state = 'playing';
    document.getElementById('screen-pause').classList.add('hidden');
  }
}

function showGameOver() {
  bankResult();
  snapshot({ dead: true });
  UI.showGameOver({ lumens: run.lumens, wave: wave.n, shards: run.shards, bestCombo: run.bestCombo });
}

function quitWithSave() { saveRun(); }
function saveRun() {
  snapshot({ paused: true });
  Audio2.sfx.ui();
  backToMenu();
}

function backToMenu() {
  G.state = 'title';
  UI.back();
  document.getElementById('screen-over').classList.add('hidden');
  document.getElementById('screen-pause').classList.add('hidden');
  document.getElementById('hud').classList.add('hidden');
  resetAmbientScene();
}
function resetAmbientScene() {
  enemies.length = 0; bullets.length = 0; ebullets.length = 0; shards.length = 0; rings.length = 0;
  particles.clear();
  arena.idx = 0;
  const A = ARENA_POS[0];
  arena.x = A.x; arena.y = A.y; arena.r = A.r;
  player.x = arena.x; player.y = arena.y; player.alive = false; player.trail = [];
  cam.x = arena.x; cam.y = arena.y; cam.zoom = baseZoom();
}

function loadBest() { return +(localStorage.getItem('lightwell.best') || 0); }
function saveBest(v) { try { localStorage.setItem('lightwell.best', String(Math.floor(v))); } catch (e) { } }
function refreshBest() { try { UI.bankLine(); UI.continueLine(); } catch (e) { } }

/* ---------------- keys ---------------- */
function handleKey(e) {
  const k = e.code;
  if (k === 'KeyM') { Audio2.setMuted(!Audio2.muted); toast(Audio2.muted ? 'ЗВУК ВЫКЛ' : 'ЗВУК ВКЛ', 900); return; }
  if (G.state === 'title') {
    if (k === 'Enter' || k === 'Space') startGame();
    else if (k === 'KeyC') resumeRun();
    return;
  }
  if (G.state === 'dead') {
    if (k === 'Enter' || k === 'Space') startGame();
    if (k === 'Escape') backToMenu();
    return;
  }
  if (G.state === 'paused') { if (k === 'KeyP' || k === 'Escape' || k === 'Enter') setPaused(false); return; }
  if (G.state === 'playing') {
    if (k === 'KeyP' || k === 'Escape') { setPaused(true); return; }
    if (k === 'Space') tryNova();
    else if (k === 'ShiftLeft' || k === 'ShiftRight') tryDash();
    else if (k === 'KeyE') tryRadiant();
    else if (k === 'KeyQ') tryGuard();
  }
}

document.getElementById('startBtn').addEventListener('click', () => { Audio2.ensure(); Audio2.sfx.ui(); startGame(); });
document.getElementById('contBtn').addEventListener('click', () => { Audio2.ensure(); Audio2.sfx.ui(); resumeRun(); });
document.getElementById('saveQuitBtn').addEventListener('click', () => quitWithSave());
document.getElementById('resumeBtn').addEventListener('click', () => { Audio2.sfx.ui(); setPaused(false); });
document.getElementById('quitBtn').addEventListener('click', () => { Audio2.sfx.ui(); backToMenu(); });
document.getElementById('retryBtn').addEventListener('click', () => { Audio2.ensure(); Audio2.sfx.ui(); startGame(); });
document.getElementById('menuBtn').addEventListener('click', () => { Audio2.sfx.ui(); backToMenu(); });

/* ---------------- loop ---------------- */
let last = performance.now(), acc = 0;
const STEP = 1 / 120;
function frame(now) {
  let raw = (now - last) / 1000;
  last = now;
  raw = Math.min(Math.max(raw, 0), .1);
  G.hitstop = Math.max(0, G.hitstop - raw);
  G.slowmo = Math.max(0, G.slowmo - raw);

  let scale = 1;
  if (G.hitstop > 0) scale = .12;
  else if (G.slowmo > 0) scale = lerp(1, .35, Math.min(1, G.slowmo * 2.5));
  acc += raw * scale;
  let steps = 0;
  while (acc >= STEP && steps < 4) { update(STEP); acc -= STEP; steps++; }
  if (steps >= 4) acc = 0;

  render(raw);
  requestAnimationFrame(frame);
}

UI.boot();
refreshBest();
resetAmbientScene();
requestAnimationFrame(frame);

/* ---------------- test hooks (harmless in the browser) ---------------- */
window.__LW = { G, player, run, wave, enemies, bullets, ebullets, shards, rings, particles, arena, cam, startWave, hurtPlayer, startGame, resumeRun, saveRun, snapshot, backToMenu, setPaused, UI, mouse };

})();
