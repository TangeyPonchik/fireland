/* GTA VIBE LINE — main game: player, driving, police heat, missions, rendering. */
'use strict';
(() => {
const cv = document.getElementById('view');
const ctx = cv.getContext('2d', { alpha: false });
const particles = new Particles(1200);

const G = {
  state: 'title', t: 0, money: 0, wanted: 0, heat: 0, hideT: 0,
  paused: false, phoneOpen: false, phoneTab: 'missions',
  player: null, car: null, mission: null, missionCooldown: 0,
  bustedT: 0, toastT: 0, prompt: '',
  time: 0, cops: [], peds: [], cars: [], stats: { earned: 0, wrecks: 0, miles: 0, missions: 0 },
};

/* ---------------- resize ---------------- */
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  G.W = Math.floor(innerWidth); G.H = Math.floor(innerHeight);
  cv.width = Math.floor(G.W * dpr); cv.height = Math.floor(G.H * dpr);
  cv.style.width = G.W + 'px'; cv.style.height = G.H + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  G.dpr = dpr;
  CAM.zoom = clamp(Math.min(G.W, G.H) / 760, .62, 1.18);
}
addEventListener('resize', resize);
resize();

/* ---------------- DOM ---------------- */
const $ = id => document.getElementById(id);
const el = {
  hud: $('hud'), cash: $('cash'), rank: $('rank'), hpFill: $('hpFill'), wanted: $('wanted'),
  radio: $('radio'), heat: $('heat'), toast: $('toast'), prompt: $('prompt'), hpPips: $('hpPips'),
  title: $('screen-title'), pause: $('screen-pause'), busted: $('screen-busted'),
  bustedLine: $('bustedLine'), saveLine: $('saveLine'), phone: $('phone'), phoneScreen: $('phoneScreen'),
  continueBtn: $('continueBtn'), resumeBtn: $('resumeBtn'), retryBtn: $('retryBtn'), menuBtn: $('menuBtn'),
  startBtn: $('startBtn'), saveQuitBtn: $('saveQuitBtn'),
};
function toast(msg, dur = 2.2) {
  el.toast.textContent = msg; el.toast.classList.add('on'); G.toastT = dur;
}

/* ---------------- spawn helpers ---------------- */
function spawnPeds(n) {
  for (let i = 0; i < n; i++) {
    const p = randRoad(); G.peds.push(new Ped(p.x + rand(-60, 60), p.y + rand(-60, 60)));
  }
}
function spawnCars(n) {
  for (let i = 0; i < n; i++) {
    const p = randRoad();
    G.cars.push(new Vehicle(p.x, p.y, Math.random() < .15 ? 'taxi' : 'traffic'));
  }
}
function spawnPlayer() {
  const p = randRoad();
  G.player = { x: p.x, y: p.y, vx: 0, vy: 0, angle: -Math.PI / 2, hp: 100, punch: 0, r: 9, car: null };
}

/* ---------------- driving / walking ---------------- */
function enterExitCar() {
  const p = G.player;
  if (p.car) {
    const c = p.car;
    p.x = c.x - Math.cos(c.angle) * (c.len * .5 + 16);
    p.y = c.y - Math.sin(c.angle) * (c.len * .5 + 16);
    c.driver = null; c.throttle = 0; p.car = null;
    Sound.sfx.ui();
    return;
  }
  let best = null, bd = 1e9;
  for (const c of G.cars) {
    if (c.dead || c.kind === 'police') continue;
    const d = Math.hypot(c.x - p.x, c.y - p.y);
    if (d < bd) { bd = d; best = c; }
  }
  if (best && bd < 70) {
    if (best.driver === 'npc') {
      best.stolen = true; best.driver = 'player';
      G.wanted = Math.max(G.wanted, 1);
      G.hideT = 6;
      toast('Угнали машину! +1 звезда', 2);
      Sound.sfx.pickup();
    }
    best.driver = 'player';
    p.car = best; p.x = best.x; p.y = best.y;
    Sound.sfx.ui();
  } else toast('Рядом нет машины', 1.2);
}

function updatePlayer(dt) {
  const p = G.player;
  if (!p) return;
  if (p.car) {
    const c = p.car;
    const ax = INPUT.axis();
    const throttle = ax.y < 0 ? 1 : ax.y > 0 ? -1 : 0;
    const steer = ax.x;
    PlayerCar.drive(c, dt, throttle, steer); window.__PC = window.__PC || []; if (window.__PC.length < 12) window.__PC.push([throttle, steer, Math.round(c.speed), Math.round(c.x), Math.round(c.y)]);
    // boost
    if (INPUT.keys.Space && c.hp > 2) {
      c.vx += Math.cos(c.angle) * 320 * dt; c.vy += Math.sin(c.angle) * 320 * dt;
      c.hp -= 6 * dt;
      if (Math.random() < .5) particles.emit(c.x - Math.cos(c.angle) * 24, c.y - Math.sin(c.angle) * 24, rand(-40, 40), rand(-40, 40), .3, 3, 3);
    }
    p.x = c.x; p.y = c.y;
    if (c.hp <= 0) { // wreck: thrown out
      p.car = null; c.driver = null;
      p.hp -= 25; G.stats.wrecks++;
      particles.burst(c.x, c.y, 26, 320, 4, 1);
      Sound.sfx.crash(6);
      toast('Машина разбита', 1.6);
      checkDeath();
    }
    return;
  }
  const ax = INPUT.axis();
  const sp = 175;
  p.vx = lerp(p.vx, ax.x * sp, dt * 12);
  p.vy = lerp(p.vy, ax.y * sp, dt * 12);
  p.x += p.vx * dt; p.y += p.vy * dt;
  if (ax.x || ax.y) p.angle = Math.atan2(ax.y, ax.x);
  const r = WORLD.resolve(p.x, p.y, p.r);
  p.x = r.x; p.y = r.y;
  p.punch = Math.max(0, p.punch - dt);
  if (INPUT.keys.Space && p.punch <= 0) {
    p.punch = .35; Sound.sfx.crash(1);
    for (const ped of G.peds) if (Math.hypot(ped.x - p.x, ped.y - p.y) < 40) ped.flee = 1.5;
    for (const c of G.cars) if (!c.dead && Math.hypot(c.x - p.x, c.y - p.y) < 46) { c.hp -= 6; G.wanted = Math.max(G.wanted, 1); G.hideT = 6; }
  }
}
function carStats(c, throttle, dt) {
  // track distance for stats
  G.stats.miles += c.speed * dt * .0006;
}

/* ---------------- wanted level ---------------- */
function updateWanted(dt) {
  if (G.wanted <= 0) {
    G.hideT = 0;
    return;
  }
  // hide from police for 12 seconds to lose a star
  const copNear = G.cops.some(c => !c.dead && Math.hypot(c.x - G.player.x, c.y - G.player.y) < 420);
  if (copNear) G.hideT = 12;
  else G.hideT -= dt;
  if (G.hideT <= 0) {
    G.wanted = Math.max(0, G.wanted - 1);
    G.hideT = 8;
    toast(G.wanted > 0 ? 'Розыск снижен' : 'Погоня завершена', 1.6);
  }
  // spawn/recycle cops
  const want = Math.min(4, G.wanted);
  const active = G.cops.filter(c => !c.dead).length;
  if (active < want * 2 + 1) {
    const a = rand(0, TAU), d = 900;
    const c = new Vehicle(G.player.x + Math.cos(a) * d, G.player.y + Math.sin(a) * d, 'police');
    c.hp = c.maxHp = 180 + G.wanted * 60;
    G.cops.push(c);
  }
  for (const c of G.cops) policeStep(c, dt, G.player, G.wanted);
  // ram damage
  for (const c of G.cops) {
    if (c.dead) continue;
    if (Math.hypot(c.x - G.player.x, c.y - G.player.y) < 48) G.player.hp -= 14 * dt;
  }
  checkDeath();
}
function checkDeath() {
  if (G.player.hp <= 0) {
    G.player.hp = 0;
    busted();
  }
}
function busted() {
  if (G.state === 'busted') return;
  G.state = 'busted';
  Sound.sfx.busted();
  const fine = Math.floor(G.money * .25);
  G.money = Math.max(0, G.money - fine);
  el.bustedLine.textContent = 'Штраф: $' + fine.toLocaleString('ru-RU') + '. Иногда проще уехать.';
  el.busted.classList.remove('hidden');
  el.hud.classList.add('hidden');
  commitSave();
}

/* ---------------- missions ---------------- */
function startMission(id) {
  const def = MISSIONS.find(m => m.id === id) || MISSIONS[0];
  const rnd = mulberry32((Date.now() & 0xffff) + G.time * 1000);
  G.mission = new Mission(def, rnd);
  toast('МИССИЯ · ' + def.title, 2.4);
  Sound.sfx.mission();
}
function updateMission(dt) {
  const m = G.mission;
  if (!m || !m.active) {
    G.missionCooldown -= dt;
    if (G.missionCooldown <= 0 && G.state === 'playing') { G.missionCooldown = 6; startMission(pick(MISSIONS).id); }
    return;
  }
  m.t -= dt;
  if (m.t <= 0) { m.active = false; toast('Миссия провалена', 2); G.missionCooldown = 8; return; }
  const goal = m.goal();
  if (!goal) return;
  const d = Math.hypot(goal.x - G.player.x, goal.y - G.player.y);
  if (d < 125) {
    if (m.def.id === 'taxi' && m.stage === 0) {
      m.stage = 1; toast('Пассажир на борту', 1.6); Sound.sfx.pickup();
    } else {
      const bonus = Math.round(m.def.reward * clamp(m.t / m.def.time, .3, 1));
      m.active = false; G.missionCooldown = 10;
      G.money += bonus; G.stats.earned += bonus; G.stats.missions++;
      toast('+$' + bonus.toLocaleString('ru-RU'), 2.2);
      Sound.sfx.money();
      commitSave();
    }
  }
}

/* ---------------- police/ped/car world updates ---------------- */
function updateWorld(dt) {
  for (const c of G.cars) {
    if (c.dead) continue;
    if (c.driver === 'npc') trafficStep(c, dt);
    else if (c.driver !== 'player' && c.kind !== 'police') c.integrate(dt);
  }
  // collisions car-to-car
  for (let i = 0; i < G.cars.length; i++) {
    for (let j = i + 1; j < G.cars.length; j++) {
      const a = G.cars[i], b = G.cars[j];
      if (a.dead && b.dead) continue;
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
      const min = (a.wid + b.wid) * .5;
      if (d < min && d > 0) {
        const over = (min - d) / 2;
        const nx = dx / d, ny = dy / d;
        a.x -= nx * over; a.y -= ny * over; b.x += nx * over; b.y += ny * over;
        const rel = Math.hypot(a.vx - b.vx, a.vy - b.vy);
        if (rel > 90) {
          const dmg = rel * .12;
          a.hp -= dmg; b.hp -= dmg;
          particles.burst((a.x + b.x) / 2, (a.y + b.y) / 2, 8, 200, 2.5, 3);
          Sound.sfx.crash(rel / 60);
          if (a.hp <= 0) { a.dead = true; G.stats.wrecks++; }
          if (b.hp <= 0) { b.dead = true; G.stats.wrecks++; }
        }
        const push = rel * .35;
        a.vx -= nx * push; a.vy -= ny * push; b.vx += nx * push; b.vy += ny * push;
      }
    }
  }
  for (const p of G.peds) p.update(dt, G.player);
  // collect burned-out cars
  for (const c of G.cars) if (c.dead) c.wreckT += dt;
}
function recycle() {
  const px = G.player.x, py = G.player.y;
  G.cars = G.cars.filter(c => c.driver === 'player' || Math.hypot(c.x - px, c.y - py) < 1900);
  G.cops = G.cops.filter(c => !c.dead && Math.hypot(c.x - px, c.y - py) < 2200);
  G.peds = G.peds.filter(p => Math.hypot(p.x - px, p.y - py) < 1600);
  while (G.cars.filter(c => c.driver === 'npc').length < 45) spawnCars(1);
  while (G.peds.length < 70) spawnPeds(1);
}

/* ---------------- camera ---------------- */
function updateCamera(dt) {
  const p = G.player;
  const tz = p && p.car ? clamp(CAM.baseZoom * (1 + Math.min(p.car.speed, 320) / 900), .6, 1.35) : clamp(CAM.baseZoom, .6, 1.3);
  CAM.zoom = lerp(CAM.zoom, tz, 1 - Math.pow(.002, dt));
  if (!p) return;
  const k = 1 - Math.pow(.0016, dt);
  CAM.x = lerp(CAM.x, p.x, k);
  CAM.y = lerp(CAM.y, p.y, k);
}
CAM.baseZoom = 1;

/* ---------------- rendering ---------------- */
function drawWorld() {
  const z = CAM.zoom;
  ctx.save();
  ctx.translate(G.W / 2, G.H / 2);
  ctx.scale(z, z);
  ctx.translate(-CAM.x, -CAM.y);

  const viewL = CAM.x - G.W / 2 / z - 200, viewR = CAM.x + G.W / 2 / z + 200;
  const viewT = CAM.y - G.H / 2 / z - 200, viewB = CAM.y + G.H / 2 / z + 200;

  // asphalt
  ctx.fillStyle = '#0b0f18';
  ctx.fillRect(viewL, viewT, viewR - viewL, viewB - viewT);

  // road markings (center dashes)
  ctx.strokeStyle = 'rgba(255,215,150,.13)';
  ctx.lineWidth = 3;
  ctx.setLineDash([22, 26]);
  for (let bx = 0; bx <= WORLD.COLS; bx++) {
    const x = bx * WORLD.CELL + WORLD.ROAD / 2;
    if (x < viewL || x > viewR) continue;
    ctx.beginPath(); ctx.moveTo(x, Math.max(0, viewT)); ctx.lineTo(x, Math.min(WORLD.H, viewB)); ctx.stroke();
  }
  for (let by = 0; by <= WORLD.ROWS; by++) {
    const y = by * WORLD.CELL + WORLD.ROAD / 2;
    if (y < viewT || y > viewB) continue;
    ctx.beginPath(); ctx.moveTo(Math.max(0, viewL), y); ctx.lineTo(Math.min(WORLD.W, viewR), y); ctx.stroke();
  }
  ctx.setLineDash([]);

  // blocks
  for (const b of WORLD.blocks) {
    if (b.x + b.w < viewL || b.x > viewR || b.y + b.h < viewT || b.y > viewB) continue;
    if (b.type === 'water') {
      const g = ctx.createLinearGradient(b.x, b.y, b.x, b.y + b.h);
      g.addColorStop(0, '#0a1c33'); g.addColorStop(1, '#0d2847');
      ctx.fillStyle = g; ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.strokeStyle = 'rgba(110,231,255,.10)'; ctx.lineWidth = 2;
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.arc(b.x + b.w * .5, b.y + b.h * .5, 40 + i * 34 + Math.sin(G.t + i) * 5, 0, TAU);
        ctx.stroke();
      }
    } else if (b.type === 'lot') {
      ctx.fillStyle = '#0f141d'; ctx.fillRect(b.x, b.y, b.w, b.h);
      // parked cars
      ctx.fillStyle = 'rgba(255,255,255,.10)';
      const pw = 34, ph = 44;
      for (let ly = 0; ly < 3; ly++) {
        for (let lx = 0; lx < 2; lx++) {
          ctx.fillRect(b.x + 26 + lx * 60, b.y + 22 + ly * 56, pw, ph);
        }
      }
    } else if (b.type === 'park') {
      ctx.fillStyle = '#0e2418'; ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.fillStyle = '#173a26';
      for (let i = 0; i < 12; i++) {
        const px = b.x + 30 + ((i * 97) % (b.w - 60));
        const py = b.y + 30 + ((i * 61) % (b.h - 60));
        ctx.beginPath(); ctx.arc(px, py, 22, 0, TAU); ctx.fill();
      }
    } else {
      ctx.fillStyle = '#111826'; ctx.fillRect(b.x, b.y, b.w, b.h);
      for (const s of b.sub) {
        // fake 3D: offset roof
        const off = 10;
        ctx.fillStyle = 'rgba(0,0,0,.45)';
        ctx.fillRect(s.x + off * .5, s.y + off * .5, s.w, s.h);
        ctx.fillStyle = s.pal.body;
        ctx.fillRect(s.x, s.y, s.w, s.h);
        ctx.fillStyle = s.pal.roof;
        ctx.fillRect(s.x + 8, s.y + 8, s.w - 16, s.h - 16);
        // windows grid
        ctx.fillStyle = 'rgba(255,220,140,.06)';
        const cols = Math.max(2, Math.floor(s.w / 26)), rows = Math.max(2, Math.floor(s.h / 26));
        for (let wy = 0; wy < rows; wy++) for (let wx = 0; wx < cols; wx++) {
          if (((wx + wy + s.floors) % 4) === 0) continue;
          ctx.fillRect(s.x + 12 + wx * (s.w - 24) / cols, s.y + 12 + wy * (s.h - 24) / rows, 8, 8);
        }
        // neon trim
        ctx.strokeStyle = s.pal.neon; ctx.lineWidth = 2;
        ctx.strokeRect(s.x + 8, s.y + 8, s.w - 16, s.h - 16);
      }
    }
  }

  // mission markers
  const m = G.mission;
  if (m && m.active) {
    const goal = m.goal();
    if (goal) {
      const pulse = .5 + .5 * Math.sin(G.t * 4);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const grd = ctx.createRadialGradient(goal.x, goal.y, 0, goal.x, goal.y, 70);
      grd.addColorStop(0, `rgba(255,215,120,${.35 + pulse * .3})`);
      grd.addColorStop(1, 'rgba(255,180,60,0)');
      ctx.fillStyle = grd;
      ctx.beginPath(); ctx.arc(goal.x, goal.y, 70, 0, TAU); ctx.fill();
      ctx.restore();
      ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(goal.x, goal.y, 34 + pulse * 6, 0, TAU); ctx.stroke();
      ctx.fillStyle = '#ffd27a'; ctx.font = '600 12px "Segoe UI"'; ctx.textAlign = 'center';
      ctx.fillText(m.def.title.toUpperCase(), goal.x, goal.y - 48);
      ctx.textAlign = 'left';
    }
  }

  // cars
  for (const c of G.cars) drawCar(c);
  for (const c of G.cops) drawCar(c);
  // peds
  for (const p of G.peds) {
    ctx.fillStyle = p.panic > 0 ? '#ffd27a' : p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 1; ctx.stroke();
  }
  // player on foot
  if (G.player && !G.player.car) {
    const p = G.player;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.fillStyle = '#fff4d8';
    ctx.beginPath(); ctx.arc(0, 0, 8, 0, TAU); ctx.fill();
    if (p.punch > 0) {
      ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, 16 + (0.35 - p.punch) * 40, -0.9, 0.9); ctx.stroke();
    }
    ctx.restore();
  }
  particles.draw(ctx);
  ctx.restore();
}

function drawCar(c) {
  if (c.dead) {
    ctx.fillStyle = '#20140e';
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.angle);
    ctx.fillRect(-c.len / 2, -c.wid / 2, c.len, c.wid);
    ctx.restore();
    if (Math.random() < .3) particles.emit(c.x + rand(-6, 6), c.y + rand(-6, 6), rand(-20, 20), rand(-40, -10), rand(.4, .9), 3, 3);
    return;
  }
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate(c.angle);
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,.45)';
  ctx.fillRect(-c.len / 2 + 3, -c.wid / 2 + 4, c.len, c.wid);
  // body
  ctx.fillStyle = c.color;
  ctx.beginPath();
  ctx.roundRect(-c.len / 2, -c.wid / 2, c.len, c.wid, 6);
  ctx.fill();
  // windshield
  ctx.fillStyle = 'rgba(10,16,26,.85)';
  ctx.beginPath(); ctx.roundRect(c.len * .06, -c.wid * .34, c.len * .3, c.wid * .68, 3); ctx.fill();
  ctx.beginPath(); ctx.roundRect(-c.len * .4, -c.wid * .34, c.len * .22, c.wid * .68, 3); ctx.fill();
  // headlights
  ctx.fillStyle = 'rgba(255,240,200,.9)';
  ctx.fillRect(c.len / 2 - 4, -c.wid / 2 + 3, 4, 5);
  ctx.fillRect(c.len / 2 - 4, c.wid / 2 - 8, 4, 5);
  // damaged tint
  if (c.hp < c.maxHp * .5) { ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fillRect(-c.len / 2, -c.wid / 2, c.len, c.wid); }
  ctx.restore();
  // siren for police
  if (c.siren > 0) {
    const pulse = Math.sin(G.t * 12) > 0;
    for (let i = 0; i < 2; i++) {
      const off = (i - .5) * c.wid * .5;
      const x = c.x + Math.cos(c.angle + Math.PI / 2) * off;
      const y = c.y + Math.sin(c.angle + Math.PI / 2) * off;
      const g2 = ctx.createRadialGradient(x, y, 0, x, y, 60);
      const col = (i === 0) === pulse ? '255,60,90' : '90,160,255';
      g2.addColorStop(0, `rgba(${col},.55)`); g2.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = g2; ctx.beginPath(); ctx.arc(x, y, 60, 0, TAU); ctx.fill();
    }
  }
}

function drawMinimap() {
  const R = 62, cx = G.W - R - 24, cy = G.H - R - 24;
  const scale = 0.022;
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.clip();
  ctx.fillStyle = '#060a12'; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  for (const b of WORLD.blocks) {
    const bx = cx + (b.x - CAM.x) * scale, by = cy + (b.y - CAM.y) * scale;
    ctx.fillStyle = b.type === 'water' ? '#12395e' : b.type === 'park' ? '#14341f' : '#1b2438';
    ctx.fillRect(bx, by, Math.max(1, b.w * scale), Math.max(1, b.h * scale));
  }
  // cops
  for (const c of G.cops) { if (c.dead) continue; ctx.fillStyle = '#5aa0ff'; ctx.fillRect(cx + (c.x - CAM.x) * scale - 1.5, cy + (c.y - CAM.y) * scale - 1.5, 3, 3); }
  // mission goal
  if (G.mission && G.mission.active) {
    const g = G.mission.goal();
    if (g) { ctx.fillStyle = '#ffd27a'; ctx.beginPath(); ctx.arc(cx + (g.x - CAM.x) * scale, cy + (g.y - CAM.y) * scale, 3, 0, TAU); ctx.fill(); }
  }
  // player
  ctx.fillStyle = '#fff2d0';
  ctx.beginPath(); ctx.arc(cx, cy, 3.5, 0, TAU); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,220,160,.5)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke();
}

/* ---------------- HUD ---------------- */
let hudAcc = 0;
function updateHUD(dt) {
  hudAcc += dt;
  el.cash.textContent = '$' + Math.floor(G.money).toLocaleString('ru-RU');
  el.rank.textContent = rankFor(G.money);
  const hp = clamp(G.player ? G.player.hp : 0, 0, 100);
  el.hpFill.style.width = hp + '%';
  el.hpFill.style.background = G.player && G.player.hp < 40 ? 'linear-gradient(90deg,#ff3b5c,#ff7a8a)' : '';
  // segmented health, readable at a glance and centred under the action
  {
    const PIP = 10, filled = Math.ceil(hp / 100 * PIP);
    let html = '';
    for (let i = 0; i < PIP; i++) {
      html += '<i class="' + (i < filled ? 'on' : '') + (hp < 40 && i < filled ? ' low' : '') + '"></i>';
    }
    if (el.hpPips && el.hpPips.__v !== html) { el.hpPips.innerHTML = html; el.hpPips.__v = html; }
  }
  if (hudAcc > .1) {
    hudAcc = 0;
    let stars = '';
    for (let i = 0; i < 5; i++) stars += `<span class="star ${i < G.wanted ? 'on' : ''}"></span>`;
    el.wanted.innerHTML = stars;
    el.radio.textContent = 'RADIO · ' + Sound.station;
    el.heat.textContent = G.wanted > 0 ? 'ПОГОНЯ · ' + Math.ceil(Math.max(0, G.hideT)) + 'с' : 'СПОКОЙНО';
  }
  if (G.toastT > 0) { G.toastT -= dt; if (G.toastT <= 0) el.toast.classList.remove('on'); }
  // prompt
  let pr = '';
  if (G.player) {
    if (G.player.car) pr = 'F — выйти · SPACE — буст';
    else {
      const near = G.cars.some(c => !c.dead && c.kind !== 'police' && Math.hypot(c.x - G.player.x, c.y - G.player.y) < 70);
      if (near) pr = 'F — угнать машину';
    }
  }
  if (pr !== G.prompt) {
    G.prompt = pr;
    if (pr) { el.prompt.textContent = pr; el.prompt.classList.remove('hidden'); }
    else el.prompt.classList.add('hidden');
  }
}

/* ---------------- phone ---------------- */
function renderPhone() {
  if (!G.phoneOpen) return;
  I('phoneScreen');
  if (G.phoneTab === 'missions') {
    const rows = MISSIONS.map(m => {
      const active = G.mission && G.mission.active && G.mission.def.id === m.id;
      return `<div class="mission ${active ? 'active' : ''}" data-mission="${m.id}">
        <b>${m.title}</b><span>${m.desc}</span><span>$${m.reward} · ${m.time}с${active ? ' · В РАБОТЕ' : ''}</span></div>`;
    }).join('');
    el.phoneScreen.innerHTML = `<div style="font-size:9px;letter-spacing:.24em;color:#7d6e57;margin-bottom:8px">ЗАДАНИЯ</div>${rows}
      <div style="font-size:9.5px;color:#6c5a3f;margin-top:10px">Жми на карточку, чтобы взять задание.</div>`;
    el.phoneScreen.querySelectorAll('[data-mission]').forEach(node => {
      node.addEventListener('click', () => {
        startMission(node.dataset.mission);
        G.phoneOpen = false; el.phone.classList.add('hidden');
        renderPhone();
      });
    });
  } else if (G.phoneTab === 'map') {
    el.phoneScreen.innerHTML = `<div style="font-size:9px;letter-spacing:.24em;color:#7d6e57;margin-bottom:8px">КАРТА РАЙОНА</div>
      <div style="display:grid;grid-template-columns:repeat(9,1fr);gap:2px">${WORLD.blocks.map(b =>
      `<div style="aspect-ratio:1;background:${b.type === 'water' ? '#12395e' : b.type === 'park' ? '#14341f' : '#1b2438'};border-radius:2px"></div>`).join('')}</div>
      <div style="margin-top:10px;color:#7d6e57;font-size:9.5px">Блоки с водой — это океан на юге.</div>`;
  } else {
    const s = G.stats;
    el.phoneScreen.innerHTML = `<div style="font-size:9px;letter-spacing:.24em;color:#7d6e57;margin-bottom:8px">СТАТИСТИКА</div>
      <div class="stat-row"><span>Заработано</span><span>$${s.earned.toLocaleString('ru-RU')}</span></div>
      <div class="stat-row"><span>Миссий</span><span>${s.missions}</span></div>
      <div class="stat-row"><span>Разбито машин</span><span>${s.wrecks}</span></div>
      <div class="stat-row"><span>Пробег</span><span>${s.miles.toFixed(1)} км</span></div>
      <div class="stat-row"><span>Розыск</span><span>${G.wanted}/5</span></div>`;
  }
}
function I() { }

/* ---------------- flow ---------------- */
function newGame() {
  G.money = 0; G.wanted = 0; G.heat = 0; G.hideT = 0;
  G.peds.length = 0; G.cars.length = 0; G.cops.length = 0;
  G.stats = { earned: 0, wrecks: 0, miles: 0, missions: 0 };
  spawnPlayer();
  spawnCars(45); spawnPeds(70);
  CAM.x = G.player.x; CAM.y = G.player.y; CAM.zoom = 1;
  G.state = 'playing';
  G.missionCooldown = 3;
  Sound.ensure();
  toast('Добро пожаловать в Vibe Line', 2.6);
  updateUILines();
}
function beginFromTitle(fresh) {
  el.title.classList.add('hidden'); el.busted.classList.add('hidden');
  el.hud.classList.remove('hidden');
  if (!fresh) loadGame(); else newGame();
}
function loadGame() {
  const s = Store.load();
  if (!s) return newGame();
  G.money = s.money || 0; G.wanted = Math.min(2, s.wanted || 0);
  G.stats = Object.assign({ earned: 0, wrecks: 0, miles: 0, missions: 0 }, s.stats || {});
  G.peds.length = 0; G.cars.length = 0; G.cops.length = 0;
  spawnPlayer();
  spawnCars(45); spawnPeds(70);
  CAM.x = G.player.x; CAM.y = G.player.y;
  G.state = 'playing';
  Sound.ensure();
  toast('С возвращением', 2);
  updateUILines();
}
function commitSave() {
  if (!G.player) return;
  Store.save({
    money: G.money, wanted: G.wanted, stats: G.stats, at: Date.now(),
    pos: { x: G.player.x, y: G.player.y },
  });
  updateUILines();
}
function updateUILines() {
  const s = Store.load();
  el.continueBtn.classList.toggle('hidden', !s);
  el.saveLine.textContent = s ? 'сохранено: $' + Math.floor(s.money).toLocaleString('ru-RU') : 'прогресса пока нет';
}
function setPaused(p) {
  if (p && G.state === 'playing') {
    G.state = 'paused'; el.pause.classList.remove('hidden'); commitSave();
  } else if (!p && G.state === 'paused') {
    G.state = 'playing'; el.pause.classList.add('hidden');
  }
}
function goMenu() {
  G.state = 'title'; G.phoneOpen = false;
  el.phone.classList.add('hidden'); el.pause.classList.add('hidden'); el.busted.classList.add('hidden');
  el.hud.classList.add('hidden'); el.title.classList.remove('hidden');
  updateUILines();
}

/* ---------------- main loop ---------------- */
let last = performance.now();
function frame(now) {
  const dt = Math.min(.05, (now - last) / 1000);
  last = now;
  G.t += dt;
  G.time += dt;

  if (G.state === 'playing') {
    updatePlayer(dt);
    updateWorld(dt);
    updateWanted(dt);
    updateMission(dt);
    recycle();
    updateCamera(dt);
    particles.update(dt);
    Sound.update();
    if (Math.sin(G.t * .3) > .999) G.stats.miles += 0;
    commitTimer -= dt;
    if (commitTimer <= 0) { commitTimer = 15; commitSave(); }
  } else {
    particles.update(dt);
    Sound.update();
  }
  renderPhone();
  updateHUD(dt);

  ctx.setTransform(G.dpr, 0, 0, G.dpr, 0, 0);
  ctx.fillStyle = '#04060c';
  ctx.fillRect(0, 0, G.W, G.H);
  drawWorld();
  drawMinimap();

  requestAnimationFrame(frame);
}
let commitTimer = 15;

/* ---------------- inputs ---------------- */
addEventListener('keydown', e => {
  INPUT.keys[e.code] = true;
  if (e.code === 'Enter') {
    if (G.state === 'title') beginFromTitle(true);
    else if (G.state === 'busted') { el.busted.classList.add('hidden'); newGame(); }
  }
  if (e.code === 'KeyF' && G.state === 'playing') enterExitCar();
  if (e.code === 'KeyP' && G.state === 'playing') {
    G.phoneOpen = !G.phoneOpen;
    el.phone.classList.toggle('hidden', !G.phoneOpen);
  }
  if (e.code === 'KeyR' && G.state === 'playing') toast('RADIO · ' + Sound.nextStation(), 1.6);
  if (e.code === 'Escape') {
    if (G.state === 'playing' || G.state === 'paused') setPaused(G.state === 'playing');
  }
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
}, { passive: false });
addEventListener('keyup', e => { INPUT.keys[e.code] = false; });
cv.addEventListener('pointerdown', () => { if (G.state === 'title') beginFromTitle(true); });

el.startBtn.addEventListener('click', () => beginFromTitle(true));
el.continueBtn.addEventListener('click', () => beginFromTitle(false));
el.resumeBtn.addEventListener('click', () => setPaused(false));
el.saveQuitBtn.addEventListener('click', () => { commitSave(); goMenu(); });
el.retryBtn.addEventListener('click', () => { el.busted.classList.add('hidden'); newGame(); });
el.menuBtn.addEventListener('click', () => goMenu());
document.querySelectorAll('.ptab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.ptab').forEach(t => t.classList.remove('on'));
    tab.classList.add('on');
    G.phoneTab = tab.dataset.tab;
    Sound.sfx.ui();
  });
});

/* ---------------- boot ---------------- */
updateUILines();
requestAnimationFrame(frame);

/* test hooks */
window.__GTA = { G, WORLD, CAM, INPUT, Vehicle, Ped, MISSIONS, newGame, beginFromTitle, enterExitCar, startMission, busted, Sound, Store, commitSave, goMenu, setPaused };
})();
