/* GTA VIBE LINE — player vehicle physics (simpler & more responsive than NPC traffic). */
'use strict';
const PlayerCar = (() => {
  // local clock so this module does not depend on game.js internals
  let PERF = 0;
  function drive(car, dt, throttle, steer) {
    PERF += dt;
    const accel = 520, revAccel = 300, brake = 700;
    const f = { x: Math.cos(car.angle), y: Math.sin(car.angle) };
    const fwd = car.vx * f.x + car.vy * f.y;

    if (throttle > 0) {
      if (fwd < 0) { car.vx -= f.x * brake * dt; car.vy -= f.y * brake * dt; }
      else { car.vx += f.x * accel * dt; car.vy += f.y * accel * dt; }
    } else if (throttle < 0) {
      if (fwd > 0) { car.vx -= f.x * brake * dt; car.vy -= f.y * brake * dt; }
      else { car.vx -= f.x * revAccel * dt; car.vy -= f.y * revAccel * dt; }
    }

    // steering: turn only while actually rolling, then re-project velocity onto the heading
    const dir = fwd >= 0 ? 1 : -1;
    car.angle += steer * 3.2 * Math.min(1, Math.abs(fwd) / 120 + (fwd === 0 ? 0.35 : 0)) * dir * dt;
    const f2 = { x: Math.cos(car.angle), y: Math.sin(car.angle) };
    const spd2 = Math.hypot(car.vx, car.vy);
    car.vx = f2.x * spd2; car.vy = f2.y * spd2;

    // drag + speed cap
    const damp = Math.pow(0.993, dt * 60);
    car.vx *= damp; car.vy *= damp;
    const s2 = car.speed;
    const cap = car.maxSpeed;
    if (s2 > cap) { car.vx = car.vx / s2 * cap; car.vy = car.vy / s2 * cap; }

    // ---- collision FIRST, movement second -------------------------------------
    // A car is a long box: test nose / centre / tail against the block rectangles.
    // We keep the last known-good pose and only commit a move that is collision free,
    // otherwise we slide the car back to the kerb and bleed speed once (not per frame).
    const halfLen = car.len * 0.42, halfWid = car.wid * 0.5;
    const samples = [halfLen, 0, -halfLen];
    const nf = { x: Math.cos(car.angle), y: Math.sin(car.angle) };

    let blocked = false;
    for (const s of samples) {
      const sx = car.x + nf.x * s, sy = car.y + nf.y * s;
      const r = WORLD.resolve(sx, sy, halfWid);
      if (r.x !== sx || r.y !== sy) { blocked = true; break; }
    }
    if (blocked) {
      // Already touching geometry. Without this escape the car would stand here
      // forever: it spawns overlapping a block and every frame is treated as a hit.
      // Nudge it toward open asphalt so the next frame is free.
      let best = null, bestD = 1e9;
      for (let k = 0; k < 8; k++) {
        const a = k / 8 * TAU, dx = Math.cos(a) * 14, dy = Math.sin(a) * 14;
        const tx = car.x + dx, ty = car.y + dy;
        if (!WORLD.solidAt(tx, ty)) { const d = Math.abs(Math.sin(a)) + Math.abs(Math.cos(a)); if (d < bestD) { bestD = d; best = { x: tx, y: ty }; } }
      }
      if (best) { car.x = best.x; car.y = best.y; }
      const impact = car.speed;
      car.vx *= 0.35; car.vy *= 0.35;
      if (impact > 120 && car.lastCrashAt !== Math.round(PERF * 10)) {
        car.hp -= (impact - 120) * 0.25;
        car.lastCrash = impact;
        car.lastCrashAt = Math.round(PERF * 10);
      }
      return; // do not integrate: we are against something
    }

    const nextX = car.x + car.vx * dt;
    const nextY = car.y + car.vy * dt;
    let hit = null;
    for (const s of samples) {
      const sx = nextX + nf.x * s, sy = nextY + nf.y * s;
      const r = WORLD.resolve(sx, sy, halfWid);
      if (r.x !== sx || r.y !== sy) { hit = { x: r.x - sx, y: r.y - sy }; break; }
    }
    if (hit) {
      // impact against a building: slide along the kerb instead of sticking to it
      const impact = car.speed;
      car.x += hit.x; car.y += hit.y;
      // remove only the component pushing into the obstacle, keep the tangential glide
      const len = Math.hypot(hit.x, hit.y) || 1;
      const nx = hit.x / len, ny = hit.y / len;
      const into = car.vx * -nx + car.vy * -ny;
      if (into > 0) { car.vx += nx * into * 1.15; car.vy += ny * into * 1.15; }
      car.vx *= 0.6; car.vy *= 0.6;
      if (impact > 120 && car.lastCrashAt !== Math.round(PERF * 10)) {
        car.hp -= (impact - 120) * 0.28;
        car.lastCrash = impact;
        car.lastCrashAt = Math.round(PERF * 10);
      }
    } else {
      car.x = nextX; car.y = nextY;
    }
    car.x = clamp(car.x, 60, WORLD.W - 60);
    car.y = clamp(car.y, 60, WORLD.H - 60);
  }
  return { drive };
})();
