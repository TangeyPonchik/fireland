// Ломание блока с удержанием ЛКМ.
//
// Раньше каждый клик сразу удалял блок, а «удержание» срабатывало раз в 0.2 с —
// это и было «блоки не ломаются быстро зажатием». Теперь как в Minecraft:
//   - у каждого блока своя твёрдость (секунды);
//   - держишь ЛКМ — идёт прогресс, кольцо-индикатор заполняется;
//   - отпустил или перевёл прицел на другой блок — прогресс сбрасывается;
//   - сломал — рядом появляются частицы («облачко» цвета блока) и звук.
// Модуль не знает о DOM и Three: ему передают «что сломать» и получают
// событие о завершении. Так его можно проверить в тестах без браузера.

export const BREAK_REPEAT_DELAY = 0.22; // пауза между блоками при удержании

export class BreakProgress {
  constructor() {
    // текущая цель: { x, y, z, id, total }
    this.target = null;
    this.progress = 0;
    this.repeatCooldown = 0;
    // idle — ЛКМ не зажата; breaking — идёт ломание
    this.state = 'idle';
  }

  reset() {
    this.target = null;
    this.progress = 0;
    this.state = 'idle';
  }

  // Сколько секунд ломать блок. Твёрдость 0 — мгновенно (трава, цветы).
  // Формула как в MC по духу: камень дольше дерева, трава почти сразу.
  static duration(hardness) {
    if (!Number.isFinite(hardness)) return Infinity;
    return Math.max(0.05, hardness * 0.55);
  }

  // Начать/продолжить ломание. hit — результат raycast (x,y,z,id).
  // Возвращает 'progress' | 'done' | 'idle'.
  hold(dt, hit, hardnessOf, breakFn) {
    if (!hit) { this.reset(); return 'idle'; }
    // Пауза между блоками в серии: раньше repeatCooldown уменьшался только
    // в idle(), а при зажатой ЛКМ idle() не вызывался — блоки «прощёлкивались»
    // без обещанной задержки.
    if (this.repeatCooldown > 0) {
      this.repeatCooldown = Math.max(0, this.repeatCooldown - dt);
      this.target = null;
      this.progress = 0;
      return 'progress';
    }
    const total = BreakProgress.duration(hardnessOf(hit.id));
    if (!Number.isFinite(total)) { this.reset(); return 'blocked'; }
    if (!this.target || this.target.x !== hit.x || this.target.y !== hit.y || this.target.z !== hit.z || this.target.id !== hit.id) {
      this.target = { x: hit.x, y: hit.y, z: hit.z, id: hit.id, total };
      this.progress = 0;
      this.state = 'breaking';
    }
    this.state = 'breaking';
    this.progress += dt;
    if (this.progress >= this.target.total) {
      const t = this.target;
      this.progress = 0;
      this.target = null;
      this.repeatCooldown = BREAK_REPEAT_DELAY;
      breakFn(t.x, t.y, t.z);
      return 'done';
    }
    return 'progress';
  }

  // Тик, когда ЛКМ не зажата: гасим прогресс и выдерживаем паузу
  // перед следующим блоком при серии удержания.
  idle(dt) {
    if (this.state === 'breaking') this.reset();
    if (this.repeatCooldown > 0) this.repeatCooldown = Math.max(0, this.repeatCooldown - dt);
  }

  // 0..1 — для кольца прогресса.
  get fraction() {
    if (!this.target) return 0;
    return Math.min(1, this.progress / this.target.total);
  }
}

// Частицы разрушения: копим точки в одном буфере, не создаём объекты каждый
// кадр. Каждая частица — маленький квад со своей скоростью.
export class BreakParticles {
  constructor(max = 120) {
    this.max = max;
    this.parts = []; // { x,y,z, vx,vy,vz, life, maxLife, size, color:[r,g,b] }
  }

  emit(x, y, z, color, count = 10) {
    for (let i = 0; i < count; i++) {
      if (this.parts.length >= this.max) this.parts.shift();
      const a = Math.random() * Math.PI * 2;
      const sp = 1.2 + Math.random() * 2.2;
      this.parts.push({
        x: x + 0.5 + (Math.random() - 0.5) * 0.7,
        y: y + 0.5 + (Math.random() - 0.5) * 0.7,
        z: z + 0.5 + (Math.random() - 0.5) * 0.7,
        vx: Math.cos(a) * sp,
        vy: 1.8 + Math.random() * 2.4,
        vz: Math.sin(a) * sp,
        life: 0.55 + Math.random() * 0.35,
        maxLife: 0.9,
        size: 0.07 + Math.random() * 0.07,
        color,
      });
    }
  }

  update(dt) {
    const g = -14;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.life -= dt;
      if (p.life <= 0) { this.parts.splice(i, 1); continue; }
      p.vy += g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.vx *= 1 - Math.min(1, 1.6 * dt);
      p.vz *= 1 - Math.min(1, 1.6 * dt);
    }
  }
}
