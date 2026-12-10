/* GTA VIBE LINE — world actors: traffic AI, pedestrians, police, missions. */
'use strict';

/* ---------------- vehicles ---------------- */
const CAR_KINDS = {
  traffic: { len: 46, wid: 22, hp: 100, speed: 190, colors: ['#3b6ea8', '#a84a4a', '#4a8a5a', '#8a7a4a', '#5a5f7a', '#6f4a8a'] },
  sport: { len: 52, wid: 24, hp: 140, speed: 300, colors: ['#ff6ec7', '#6ee7ff', '#ffd27a'] },
  taxi: { len: 48, wid: 23, hp: 120, speed: 200, colors: ['#ffcf3a'] },
  police: { len: 50, wid: 23, hp: 180, speed: 280, colors: ['#1b2b4a'] },
};

class Vehicle {
  constructor(x, y, kind = 'traffic', color) {
    const k = CAR_KINDS[kind];
    this.x = x; this.y = y; this.angle = -Math.PI / 2;
    this.vx = 0; this.vy = 0; this.kind = kind;
    this.len = k.len; this.wid = k.wid; this.maxHp = k.hp; this.hp = k.hp;
    this.color = color || k.colors[Math.floor(Math.random() * k.colors.length)];
    this.maxSpeed = k.speed;
    this.driver = kind === 'traffic' || kind === 'taxi' ? 'npc' : kind === 'police' ? 'police' : null;
    this.throttle = 0; this.steer = 0;
    this.dead = false; this.stolen = false;
    this.siren = 0;
    this.waitT = 0;
    this.patrol = { tx: x, ty: y, idle: 0 };
    this.wreckT = 0;
  }
  get speed() { return Math.hypot(this.vx, this.vy); }

  forward() { return { x: Math.cos(this.angle), y: Math.sin(this.angle) }; }

  drive(dt, throttle, steer) {
    const accel = 340, brake = 420, grip = .965, turn = 2.4;
    const f = this.forward();
    const s = this.speed;
    if (throttle > 0) { this.vx += f.x * accel * throttle * dt; this.vy += f.y * accel * throttle * dt; }
    else if (throttle < 0) {
      if (s > 8) { this.vx -= f.x * brake * dt; this.vy -= f.y * brake * dt; }
      else { this.vx -= f.x * accel * .5 * dt; this.vy -= f.y * accel * .5 * dt; }
    }
    // propulsion baseline when the gearbox asks for it
    if (Math.abs(throttle) > 0) this.throttle = throttle;
    // steering scales with speed
    if (s > 12) {
      const sp = clamp(s / this.maxSpeed, 0, 1.4);
      this.angle += steer * turn * (0.35 + sp * .65) * dt * Math.sign(throttle >= 0 ? 1 : -1);
    }
    // lateral grip: kill sideways velocity
    const nf = this.forward();
    const fwd = this.vx * nf.x + this.vy * nf.y;
    const side = this.vx * -nf.y + this.vy * nf.x;
    this.vx = nf.x * fwd + -nf.y * side * grip;
    this.vy = nf.y * fwd + nf.x * side * grip;
    // drag + cap
    const damp = Math.pow(.995, dt * 60);
    this.vx *= damp; this.vy *= damp;
    const sp2 = this.speed;
    if (sp2 > this.maxSpeed) { this.vx = this.vx / sp2 * this.maxSpeed; this.vy = this.vy / sp2 * this.maxSpeed; }
    this.integrate(dt);
  }
  integrate(dt) {
    this.x += this.vx * dt; this.y += this.vy * dt;
    const r = WORLD.resolve(this.x, this.y, this.wid * .52);
    if (r.x !== this.x || r.y !== this.y) {
      // hit a building: lose speed, take damage
      const impact = this.speed;
      this.vx *= .15; this.vy *= .15;
      this.x = r.x; this.y = r.y;
      if (impact > 120) this.hp -= (impact - 120) * .35;
      if (this.hp <= 0 && !this.dead) { this.dead = true; this.wreckT = 0; }
    }
    // keep cars on the map (the city ends at WORLD.W/H)
    this.x = clamp(this.x, 40, WORLD.W - 40);
    this.y = clamp(this.y, 40, WORLD.H - 40);
  }
  repair() { this.hp = this.maxHp; this.dead = false; }
}

/* ---------------- pedestrians ---------------- */
class Ped {
  constructor(x, y) {
    this.x = x; this.y = y; this.vx = 0; this.vy = 0;
    this.r = 7; this.hp = 40;
    this.angle = rand(0, TAU);
    this.wander = rand(0, TAU);
    this.speed = rand(38, 62);
    this.flee = 0;
    this.color = pick(['#e6c39a', '#c78d63', '#8d5a3b', '#f0d9b5', '#b87a4d']);
    this.panic = 0;
  }
  update(dt, player) {
    const dx = this.x - player.x, dy = this.y - player.y;
    const d = Math.hypot(dx, dy);
    if (d < 190 && player.hp > 0) { this.flee = 1.2; this.panic = 1; }
    if (this.flee > 0) {
      this.flee -= dt;
      const s = this.speed * 2.1;
      this.vx = dx / (d || 1) * s; this.vy = dy / (d || 1) * s;
      this.angle = Math.atan2(this.vy, this.vx);
    } else {
      this.wander += rand(-1, 1) * dt * 1.6;
      this.vx = Math.cos(this.wander) * this.speed;
      this.vy = Math.sin(this.wander) * this.speed;
      this.angle = this.wander;
    }
    this.x += this.vx * dt; this.y += this.vy * dt;
    // peds live on the sidewalk: stay out of the block interiors but keep the player solidity
    if (this.panic <= 0) {
      const r = WORLD.resolve(this.x, this.y, this.r);
      if (r.x !== this.x || r.y !== this.y) { this.wander += Math.PI * .7; this.x = r.x; this.y = r.y; }
    }
    this.panic = Math.max(0, this.panic - dt);
    // pedestrians are not solid: they wander anywhere, collisions push them off buildings
  }
}

/* ---------------- traffic brain ---------------- */
function trafficStep(car, dt) {
  if (car.dead) return;
  // simple lane-following: aim at the block-grid direction, stop near player
  const speed = car.speed;
  // raycast ahead
  const f = car.forward();
  const ax = car.x + f.x * 70, ay = car.y + f.y * 70;
  const blocker = WORLD.solidAt(ax, ay);
  if (blocker) {
    car.drive(dt, .9, car.steerDir || 1);
    car.steerDir = car.steerDir || (Math.random() < .5 ? 1 : -1);
    return;
  }
  // drift toward road centre lines
  const cx = Math.round(car.x / WORLD.CELL) * WORLD.CELL + WORLD.CELL / 2;
  const cy = Math.round(car.y / WORLD.CELL) * WORLD.CELL + WORLD.CELL / 2;
  const target = Math.abs(car.x - cx) < Math.abs(car.y - cy) ? { x: cx, y: car.y + (cy - car.y || 1) * 1 } : { x: car.x, y: cy };
  let desired = Math.atan2(target.y - car.y, target.x - car.x);
  let dA = ((desired - car.angle + Math.PI * 3) % TAU) - Math.PI;
  car.drive(dt, .55, clamp(dA * 1.6, -1, 1));
}

/* ---------------- police brain ---------------- */
function policeStep(car, dt, target, wanted) {
  if (car.dead) { car.siren = Math.max(0, car.siren - dt); return; }
  const dx = target.x - car.x, dy = target.y - car.y;
  const d = Math.hypot(dx, dy) || 1;
  const desired = Math.atan2(dy, dx);
  let dA = ((desired - car.angle + Math.PI * 3) % TAU) - Math.PI;
  const close = d < 120;
  car.siren = wanted > 0 ? 1 : 0;
  const throttle = close ? -.35 : Math.min(1, d / 320 + .35);
  car.drive(dt, throttle, clamp(dA * 2.2, -1, 1));
  if (d < 42 && wanted > 0) {
    // ramming contact damage
    car.vx *= .6; car.vy *= .6;
  }
}

/* ---------------- mission ---------------- */
const MISSIONS = [
  { id: 'deliver', title: 'Доставка', desc: 'Довези груз на жёлтую точку. Опоздание = меньше денег.', time: 75, reward: 900 },
  { id: 'taxi', title: 'Ночной таксист', desc: 'Подбери пассажира и довези, не разбив машину.', time: 90, reward: 700 },
  { id: 'escape', title: 'Уйти от копов', desc: 'Держись на колёсах и стряхни погоню.', time: 60, reward: 1200 },
];

class Mission {
  constructor(def, rnd) {
    this.def = def; this.t = def.time; this.active = true; this.stage = 0;
    this.pickup = null; this.drop = null;
    if (def.id === 'taxi') this.pickup = randRoad(rnd);
    this.drop = randRoad(rnd);
    this.fail = false;
  }
  goal() {
    if (!this.active) return null;
    if (this.def.id === 'taxi' && this.stage === 0) return this.pickup;
    return this.drop;
  }
}
function randRoad(rnd) {
  const r = rnd || Math.random;
  // pick a road centre line: half of the crossings are x-roads, half are y-roads
  const bx = Math.floor(r() * WORLD.COLS), by = Math.floor(r() * WORLD.ROWS);
  const base = bx * WORLD.CELL + WORLD.CELL / 2;
  const baseY = by * WORLD.CELL + WORLD.CELL / 2;
  if (r() < .5) return { x: base + 60, y: baseY + (r() < .5 ? 1 : -1) * 60 };
  return { x: base + (r() < .5 ? 1 : -1) * 60, y: baseY + 60 };
}

/* ---------------- rank ---------------- */
function rankFor(wallet) {
  if (wallet < 1000) return 'Пешеход';
  if (wallet < 5000) return 'Курьер';
  if (wallet < 20000) return 'Гонщик';
  if (wallet < 60000) return 'Крёстный';
  return 'Легенда Вайба';
}
