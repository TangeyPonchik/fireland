// Игрок: плавное управление в духе Minecraft — инерция, ускорение, приседание.

import * as THREE from 'three';
import { isSolid } from './blocks.js';
import { HEIGHT } from './world.js';

const WIDTH = 0.6;
const BODY_H = 1.8;
const CROUCH_H = 1.5;
const EYE_NORMAL = 1.62;
const EYE_CROUCH = 1.32;

const GRAVITY = 32;
const JUMP_SPEED = 9.0;
const WALK_SPEED = 4.3;
const SPRINT_SPEED = 5.8;
const CROUCH_SPEED = 1.6;
// Скорость полёта задаётся настройкой flySpeed (см. DEFAULT_TUNING); бег
// в полёте не действует, поэтому отдельной «быстрой» скорости нет.

// Настройки, приходящие из меню (settings.js). Значения по умолчанию
// совпадают с константами выше, поэтому без настроек поведение не меняется.
export const DEFAULT_TUNING = {
  mouseSensitivity: 1,
  invertY: false,
  walkSpeed: 4.3,
  flySpeed: 12,
  // Сила прыжка (не высота!). При GRAVITY=32 пик пути = v²/(2g).
  // v=8.2 давал пик 0.983 блока — на блок залезть было НЕЛЬЗЯ.
  // v=9.5 даёт ~1.33 блока: уверенно преодолевает 1 блок с запасом.
  jumpHeight: 9.5,
};

const GROUND_ACCEL = 42;
const AIR_ACCEL = 9;
const GROUND_FRICTION = 26;

const EPS = 1e-3;

export class Player {
  constructor(world, camera) {
    this.world = world;
    this.camera = camera;
    this.pos = new THREE.Vector3(0, 60, 0);
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = 0;
    this.onGround = false;
    this.flying = false;
    this.crouching = false;
    this.sprinting = false;
    this.enabled = false;
    this.keys = new Set();
    this.tuning = { ...DEFAULT_TUNING };
    this.suppressPause = false;
    this.rawFallback = false;
    this.lastLockError = null;
    this._lastSpaceTime = 0;
    this._lastWTime = 0;
    this._eyeH = EYE_NORMAL;
    this._bob = 0;
  }

  attach(dom) {
    this.dom = dom;

    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (e.code === 'Escape') { this.keys.clear(); return; }
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        const now = performance.now();
        if (now - this._lastSpaceTime < 300) {
          this.flying = !this.flying;
          this.vel.y = 0;
          this._lastSpaceTime = 0;
        } else this._lastSpaceTime = now;
      }
      // Двойное W — бег (как в Minecraft). Отпускание W бег снимает.
      if (e.code === 'KeyW' && !e.repeat) {
        const now = performance.now();
        if (now - this._lastWTime < 300) {
          this.sprinting = true;
          this._lastWTime = 0;
        } else this._lastWTime = now;
      }
      if (!e.repeat) this.keys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      // Отпустил W — бег закончился
      if (e.code === 'KeyW') this.sprinting = false;
    });
    window.addEventListener('blur', () => { this.keys.clear(); this.sprinting = false; });

    document.addEventListener('mousemove', (e) => {
      if (!this.enabled) return;
      const sens = 0.0018 * this.tuning.mouseSensitivity;
      this.yaw -= e.movementX * sens;
      this.pitch -= e.movementY * sens * (this.tuning.invertY ? -1 : 1);
      const lim = Math.PI / 2 - 0.001;
      this.pitch = Math.max(-lim, Math.min(lim, this.pitch));
    });

    // Клик по холсту: пробуем захват; при неудаче включаем «мышь без захвата»
    dom.addEventListener('mousedown', () => {
      // Клик по игре всегда означает «мы на месте» — включаем управление
      this.enabled = true;
      if (document.pointerLockElement !== dom) this.tryLock();
    });

    // Прогрев жеста: первое нажатие клавиши в игре тоже возвращает управление
    window.addEventListener('keydown', () => {
      if (this.pos && !this.enabled && document.pointerLockElement === this.dom) this.enabled = true;
    });

    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === dom;
      this.lastLockError = null;
      if (locked) { this.rawFallback = false; }
      this.enabled = true;              // игра идёт в любом случае
      if (this.onLockChange) this.onLockChange(locked);
    });

    document.addEventListener('pointerlockerror', () => {
      this.lastLockError = 'pointerlockerror';
      this.rawFallback = true;          // включаем обзор по движению мыши
      this.enabled = true;
      if (this.onLockChange) this.onLockChange(false);
    });

    // Обзор без pointer lock: обычная мышь над окном игры
    window.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === dom) return; // обычный путь
      if (!this.rawFallback || !this.enabled) return;
      // Приближаем «сырое» движение: у обычного события movementX/Y оно есть тоже
      const sens = 0.0045;
      this.yaw -= (e.movementX || 0) * sens;
      this.pitch -= (e.movementY || 0) * sens;
      const lim = Math.PI / 2 - 0.001;
      this.pitch = Math.max(-lim, Math.min(lim, this.pitch));
    });

    dom.addEventListener('wheel', (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      if (this.onHotbarStep) this.onHotbarStep(Math.sign(e.deltaY));
    }, { passive: false });
  }

  // Прячем курсор, когда играем
  setCursorHidden(hidden) {
    document.body.style.cursor = hidden ? 'none' : '';
  }

  tryLock() {
    if (!this.dom || typeof this.dom.requestPointerLock !== 'function') {
      this.rawFallback = true;
      return false;
    }
    try {
      const r = this.dom.requestPointerLock();
      if (r && typeof r.then === 'function') {
        r.then(() => { this.rawFallback = false; })
         .catch((err) => {
           // Не удалось — продолжаем с «сырой» мышью
           this.rawFallback = true;
           this.lastLockError = (err && err.message) || 'rejected';
         });
      }
    } catch (e) {
      this.rawFallback = true;
      this.lastLockError = e && e.message;
      return false;
    }
    return true;
  }

  // Совместимость: прежнее имя
  lock() { return this.tryLock(); }

  releaseWithoutPause() {
    this.suppressPause = true;
    if (document.pointerLockElement) document.exitPointerLock();
    setTimeout(() => { this.suppressPause = false; }, 0);
  }

  setPosition(x, y, z) { this.pos.set(x, y, z); this.vel.set(0, 0, 0); }

  get bodyHeight() { return this.crouching ? CROUCH_H : BODY_H; }

  eyeHeight() {
    const target = this.crouching ? EYE_CROUCH : EYE_NORMAL;
    this._eyeH += (target - this._eyeH) * 0.25;
    return this._eyeH;
  }

  eyePosition() { return new THREE.Vector3(this.pos.x, this.pos.y + this.eyeHeight(), this.pos.z); }

  applyToCamera(dt) {
    const eye = this.eyePosition();
    // покачивание при ходьбе
    const speed = Math.hypot(this.vel.x, this.vel.z);
    if (this.onGround && !this.flying && speed > 0.5) this._bob += dt * speed * 2.2;
    else this._bob += (0 - this._bob) * 0.08;
    const bobY = Math.sin(this._bob) * 0.035 * Math.min(1, speed / 4);
    const bobX = Math.cos(this._bob * 0.5) * 0.02 * Math.min(1, speed / 4);

    this.camera.position.set(eye.x + bobX, eye.y + bobY, eye.z);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch;
  }

  lookDirection() {
    return new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ')).normalize();
  }

  collides(px, py, pz) {
    const w = this.world;
    const h = this.bodyHeight;
    const minX = Math.floor(px - WIDTH / 2 + EPS);
    const maxX = Math.floor(px + WIDTH / 2 - EPS);
    const minY = Math.floor(py + EPS);
    const maxY = Math.floor(py + h - EPS);
    const minZ = Math.floor(pz - WIDTH / 2 + EPS);
    const maxZ = Math.floor(pz + WIDTH / 2 - EPS);

    for (let x = minX; x <= maxX; x++)
      for (let y = minY; y <= maxY; y++)
        for (let z = minZ; z <= maxZ; z++) {
          if (y < 0) return true;
          if (y >= HEIGHT) continue;
          if (isSolid(w.blockAt(x, y, z))) return true;
        }
    return false;
  }

  update(dt) {
    dt = Math.min(dt, 0.05);

    // Если меню/пауза скрыты, а управление выключено — это ошибка состояния,
    // а не осознанная пауза. Не запираем игрока.
    if (!this.enabled) {
      if (this.dom && document.pointerLockElement === this.dom) this.enabled = true;
      else { this.applyToCamera(dt); return; }
    }

    // Ввод
    const k = this.keys;
    let fwd = 0, side = 0;
    if (k.has('KeyW')) fwd += 1;
    if (k.has('KeyS')) fwd -= 1;
    if (k.has('KeyD')) side += 1;
    if (k.has('KeyA')) side -= 1;
    if (k.has('ArrowUp')) this.pitch += dt * 1.8;
    if (k.has('ArrowDown')) this.pitch -= dt * 1.8;
    if (k.has('ArrowLeft')) this.yaw += dt * 1.8;
    if (k.has('ArrowRight')) this.yaw -= dt * 1.8;

    // Бег включается ТОЛЬКО двойным W (см. обработчик keydown ниже).
    // Shift бегом не управляет — он оставлен для снижения в полёте.
    // Здесь лишь снимаем бег, если игрок перестал идти вперёд.
    if (fwd <= 0) this.sprinting = false;
    this.crouching = (k.has('ControlLeft') || k.has('ControlRight')) && !this.flying;

    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    let wx = (-sin * fwd + cos * side);
    let wz = (-cos * fwd - sin * side);
    const wlen = Math.hypot(wx, wz);
    if (wlen > 1e-4) { wx /= wlen; wz /= wlen; } else { wx = 0; wz = 0; }

    if (this.flying) {
      // В полёте бег не действует: двойное W — это ускорение шага по земле,
      // а не «режим полёта». Скорость полёта задаётся настройкой.
      const speed = this.tuning.flySpeed;
      const desiredX = wx * speed, desiredZ = wz * speed;
      let vy = 0;
      if (k.has('Space')) vy += 1;
      if (k.has('ShiftLeft') || k.has('ShiftRight') || k.has('ControlLeft') || k.has('ControlRight')) vy -= 1;
      const desiredY = vy * speed;

      const a = 10;
      this.vel.x += (desiredX - this.vel.x) * Math.min(1, a * dt);
      this.vel.y += (desiredY - this.vel.y) * Math.min(1, a * dt);
      this.vel.z += (desiredZ - this.vel.z) * Math.min(1, a * dt);
    } else {
      const baseWalk = this.tuning.walkSpeed;
      // присед и бег масштабируются от базовой скорости ходьбы
      const maxSpeed = this.crouching
        ? baseWalk * (CROUCH_SPEED / WALK_SPEED)
        : (this.sprinting ? baseWalk * (SPRINT_SPEED / WALK_SPEED) : baseWalk);
      const desiredX = wx * maxSpeed, desiredZ = wz * maxSpeed;
      const accel = this.onGround ? GROUND_ACCEL : AIR_ACCEL;

      // ускорение к желаемой скорости
      const dx = desiredX - this.vel.x, dz = desiredZ - this.vel.z;
      const dlen = Math.hypot(dx, dz);
      const maxStep = accel * dt;
      if (dlen > 1e-5) {
        const s = Math.min(1, maxStep / dlen);
        this.vel.x += dx * s;
        this.vel.z += dz * s;
      }

      // трение на земле без ввода
      if (this.onGround && wlen < 1e-4) {
        const fr = GROUND_FRICTION * dt;
        const sp = Math.hypot(this.vel.x, this.vel.z);
        if (sp > 1e-4) {
          const s = Math.max(0, sp - fr) / sp;
          this.vel.x *= s; this.vel.z *= s;
        } else { this.vel.x = 0; this.vel.z = 0; }
      }

      if (k.has('Space') && this.onGround) {
        this.vel.y = this.tuning.jumpHeight;
        this.onGround = false;
      }

      this.vel.y -= GRAVITY * dt;
      if (this.vel.y < -60) this.vel.y = -60;
    }

    this.move(this.vel.x * dt, this.vel.y * dt, this.vel.z * dt);

    if (this.pos.y < -30) { this.setPosition(this.pos.x, HEIGHT + 10, this.pos.z); }

    this.applyToCamera(dt);
  }

  // Отладочная информация: видно из консоли через __carbocraft.player.debug()
  debug() {
    return {
      enabled: this.enabled,
      pos: { x: +this.pos.x.toFixed(2), y: +this.pos.y.toFixed(2), z: +this.pos.z.toFixed(2) },
      vel: { x: +this.vel.x.toFixed(2), y: +this.vel.y.toFixed(2), z: +this.vel.z.toFixed(2) },
      keys: [...this.keys],
      onGround: this.onGround,
      flying: this.flying,
      crouching: this.crouching,
      yaw: +this.yaw.toFixed(2),
      pitch: +this.pitch.toFixed(2),
      pointerLocked: document.pointerLockElement === this.dom,
      rawFallback: this.rawFallback,
      lastLockError: this.lastLockError,
    };
  }

  move(dx, dy, dz) {
    const p = this.pos;

    if (dx !== 0) {
      if (!this.collides(p.x + dx, p.y, p.z)) p.x += dx;
      else {
        const s = Math.sign(dx) * 0.02;
        let m = 0;
        while (Math.abs(m + s) <= Math.abs(dx) && !this.collides(p.x + m + s, p.y, p.z)) m += s;
        p.x += m;
        this.vel.x = 0;
      }
    }

    if (dz !== 0) {
      if (!this.collides(p.x, p.y, p.z + dz)) p.z += dz;
      else {
        const s = Math.sign(dz) * 0.02;
        let m = 0;
        while (Math.abs(m + s) <= Math.abs(dz) && !this.collides(p.x, p.y, p.z + m + s)) m += s;
        p.z += m;
        this.vel.z = 0;
      }
    }

    this.onGround = false;
    if (dy !== 0) {
      if (!this.collides(p.x, p.y + dy, p.z)) p.y += dy;
      else {
        const s = Math.sign(dy) * 0.02;
        let m = 0;
        while (Math.abs(m + s) <= Math.abs(dy) && !this.collides(p.x, p.y + m + s, p.z)) m += s;
        p.y += m;
        if (dy < 0) this.onGround = true;
        this.vel.y = 0;
      }
    }

    if (!this.onGround && this.collides(p.x, p.y - 0.03, p.z)) {
      this.onGround = true;
      if (this.vel.y < 0) this.vel.y = 0;
    }
  }
}
