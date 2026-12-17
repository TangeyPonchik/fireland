// Игрок: плавное управление в духе Minecraft — инерция, ускорение, приседание.

import * as THREE from 'three';
import { isSolid, B, isClimbable, collisionBoxes, shapeOf } from './blocks.js?v=1300e';
import { HEIGHT } from './world.js?v=1300e';

const WATER_ID = B.WATER;
// Скорость лазанья по лестнице (как в MC: ~2.35 блока/сек вверх, вниз
// быстрее — сползаем).
const CLIMB_SPEED = 2.4;
// Допуск AABB: касание гранью — ещё не столкновение (иначе игрок «прилипал»
// бы к плитам/ступеням и не мог на них встать).
const EPS_DOOR_AABB = 1e-4;

const WIDTH = 0.6;
const BODY_H = 1.8;
const CROUCH_H = 1.5;
const EYE_NORMAL = 1.62;
const EYE_CROUCH = 1.32;

const GRAVITY = 32;
const JUMP_SPEED = 9.0;
const WALK_SPEED = 4.3;
// Бег был 5.8 против ходьбы 4.3 — всего +35%, и на глаз двойное W в настройках
// по умолчанию def walkSpeed=4.8 почти не читалось. Теперь +60% от ходьбы.
const SPRINT_FACTOR = 1.6;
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
  // Насколько быстро полёт набирает и сбрасывает скорость (было жёстко 10).
  flyAccel: 10,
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
    this.inWater = false;
    this.onLadder = false;
    this.flying = false;
    // Режим прохождения сквозь блоки (консоль: /collision off).
    this.noclip = false;
    this.crouching = false;
    // Желание присесть (клавиша зажата) и фактический присед. Фактический
    // не снимается, пока над головой потолок: иначе игрок «выпрямлялся бы»
    // в потолок и проваливался в него.
    this.wantCrouch = false;
    this.sprinting = false;
    this.enabled = false;
    this.keys = new Set();
    this.tuning = { ...DEFAULT_TUNING };
    this.suppressPause = false;
    this.rawFallback = false;
    // Игра на паузе: мышь/действия не должны менять состояние
    this.paused = false;
    // Открыт инвентарь: клики по канвасу — это работа с UI, не «прогрев управления»
    this.uiOpen = false;
    // Открыт полноэкранный UI поверх игры (настройки/«Об игре» из паузы):
    // клавиши в нём не должны попадать в игру
    this.lockedOut = false;
    this.lastLockError = null;
    this._lastSpaceTime = 0;
    this._lastWTime = 0;
    this._eyeH = EYE_NORMAL;
    this._bob = 0;
    // Переиспользуемые векторы: луч/камера/коллизии вызываются каждый кадр,
    // поэтому не создаём по несколько Vector3/Euler на кадр.
    this._eye = new THREE.Vector3();
    this._lookDir = new THREE.Vector3();
    this._lookEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  }

  attach(dom) {
    this.dom = dom;

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') { this.keys.clear(); return; }
      // Двойной пробел / двойное W не должны срабатывать «сквозь» паузу:
      // после выхода из меню первый же Tab разворачивал полёт.
      if (this.paused || this.uiOpen || this.lockedOut) return;
      // Клавиши копим, даже если управление сейчас выключено: включить его
      // может другой обработчик на этом же событии (main.js), и тогда W,
      // нажатое первым, не должно теряться.
      if (this.enabled) {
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

    // Клик по холсту: пробуем захват и включаем управление.
    // ВАЖНО: срабатывает ТОЛЬКО по самому канвасу. Раньше обработчик висел на
    // документе и «включал управление» при кликах по панели инвентаря — из-за
    // этого игра продолжала принимать WASD, пока был открыт инвентарь.
    // Проверка — по паузе и UI, а не по enabled: раньше клик по игре после
    // случайной потери pointer lock не возвращал WASD.
    dom.addEventListener('mousedown', () => {
      // В инвентаре/настройках клик по холсту — не игровой. В обычной паузе
      // клик по холсту возвращает управление (main.js startPlaying снимает
      // pause), поэтому здесь пускаем дальше и включаем enabled.
      if (this.uiOpen || this.lockedOut) return;
      if (this.paused) {
        if (this.onResumeFromPause) this.onResumeFromPause();
        return;
      }
      this.enabled = true;
      if (document.pointerLockElement !== dom) this.tryLock();
    });

    // Прогрев жеста: нажатие клавиши в игре тоже возвращает управление.
    // Проверка по pointer lock убрана: браузер может отпустить мышь сам,
    // и тогда WASD «не оживал» до клика по канвасу.
    window.addEventListener('keydown', () => {
      if (!this.paused && !this.uiOpen) this.enabled = true;
    });

    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === dom;
      this.lastLockError = null;
      if (locked) { this.rawFallback = false; }
      // enabled НЕ трогаем: выход из захвата мыши (Esc отпускает её ещё до
      // нашей паузы) не должен выключать управление — терялся WASD.
      // Включение управления — только startPlaying(), клик по канвасу и клавиши.
      if (this.onLockChange) this.onLockChange(locked, 'change');
    });

    document.addEventListener('pointerlockerror', () => {
      this.lastLockError = 'pointerlockerror';
      this.rawFallback = true;          // включаем обзор по движению мыши
      if (this.onLockChange) this.onLockChange(false, 'error');
    });

    // Обзор без pointer lock: обычная мышь над окном игры.
    // Раньше оба mousemove (основной и «сырой») обрабатывались одновременно,
    // пока браузер не ответил на запрос захвата: обзор шёл вдвое быстрее.
    window.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === dom) return; // обычный путь
      if (!this.rawFallback || !this.enabled || this.paused) return;
      const sens = 0.0045 * this.tuning.mouseSensitivity;
      this.yaw -= (e.movementX || 0) * sens;
      this.pitch -= (e.movementY || 0) * sens * (this.tuning.invertY ? -1 : 1);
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
        // Promise-форма: отказ (например, «сначала был Esc») — не повод
        // останавливать игру. Остаёмся на обзоре обычной мышью, управление
        // (WASD/клики) продолжает работать.
        r.then(() => { this.rawFallback = false; })
         .catch((err) => {
            this.rawFallback = true;
            this.lastLockError = (err && err.message) || 'rejected';
            if (this.onLockChange) this.onLockChange(false, 'error');
         });
      }
    } catch (e) {
      this.rawFallback = true;
      this.lastLockError = e && e.message;
      if (this.onLockChange) this.onLockChange(false, 'error');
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

  eyePosition() {
    this.eyeHeight();
    return this._eye.set(this.pos.x, this.pos.y + this._eyeH, this.pos.z);
  }

  // То же, но без мутации сглаживания глаза: луч из камеры (raycast) каждый
  // кадр вызывал eyeHeight(), который приближал _eyeH к цели — от этого глаз
  // «полз» быстрее, когда луч частый. Теперь сглаживание живёт только в
  // applyToCamera, а луч берёт текущее значение как есть.
  eyePositionSteady() { return this._eye.set(this.pos.x, this.pos.y + this._eyeH, this.pos.z); }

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
    // Качение при ходьбе (лёгкое): мир «отвечает» на движение.
    this.camera.rotation.z = Math.cos(this._bob * 0.5) * 0.0035 * Math.min(1, speed / 4);
    // Бег: чуть шире угол обзора и сильнее покачивание — ощущение скорости.
    this.camera.updateMatrixWorld();
  }

  lookDirection() {
    this._lookEuler.set(this.pitch, this.yaw, 0, 'YXZ');
    return this._lookDir.set(0, 0, -1).applyEuler(this._lookEuler).normalize();
  }

  collides(px, py, pz) {
    // Приседание (Shift) — как в MC: уже в кадре под потолком и на краю
    // блока можно присесть, а если голова уже упирается — не встать, пока
    // не отойдёшь.
    let hh = this.bodyHeight;
    if (this.wantCrouch && !this.flying && hh > CROUCH_H) {
      if (this.collidesWith(px, py, pz, CROUCH_H)) hh = CROUCH_H;
    } else if (!this.wantCrouch && hh < BODY_H && this.collidesWith(px, py, pz, BODY_H)) {
      hh = CROUCH_H;
    }
    return this.collidesWith(px, py, pz, hh);
  }

  // Проверка коллизии для заданной высоты тела (двери — по своему полотну).
  collidesWith(px, py, pz, h) {
    const w = this.world;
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
          const id = w.blockAt(x, y, z);
          if (id === B.AIR || !isSolid(id)) continue;
          // Полные кубы — подавляющее большинство твёрдых блоков. Раньше для
          // каждого из них создавался массив коробок и замыкание neighbor;
          // прямой AABB даёт тот же результат без аллокаций.
          if (shapeOf(id) === 'cube') {
            if (px + WIDTH / 2 > x + EPS_DOOR_AABB && px - WIDTH / 2 < x + 1 - EPS_DOOR_AABB &&
                py + h > y + EPS_DOOR_AABB && py < y + 1 - EPS_DOOR_AABB &&
                pz + WIDTH / 2 > z + EPS_DOOR_AABB && pz - WIDTH / 2 < z + 1 - EPS_DOOR_AABB) return true;
            continue;
          }
          // Форма блока — не обязательно полный куб: проверяем настоящие
          // коробки (плита/ступени/кровать/дверь/панель/забор/фонарь/факел).
          // Раньше любой solid-блок считался кубом — из-за этого неполные
          // блоки были «невидимыми стенами» на всю клетку: на плиту нельзя
          // встать, к двери не подойти, под лестницу не пройти.
          const meta = w.metaAt ? w.metaAt(x, y, z) : 0;
          const boxes = collisionBoxes(id, meta, {
            neighbor: (dx, dz) => w.blockAt(x + dx, y, z + dz),
          });
          for (let i = 0; i < boxes.length; i++) {
            const b = boxes[i];
            const bx0 = x + b[0], by0 = y + b[1], bz0 = z + b[2];
            const bx1 = x + b[3], by1 = y + b[4], bz1 = z + b[5];
            if (px + WIDTH / 2 > bx0 + EPS_DOOR_AABB && px - WIDTH / 2 < bx1 - EPS_DOOR_AABB &&
                py + h > by0 + EPS_DOOR_AABB && py < by1 - EPS_DOOR_AABB &&
                pz + WIDTH / 2 > bz0 + EPS_DOOR_AABB && pz - WIDTH / 2 < bz1 - EPS_DOOR_AABB) return true;
          }
        }
    return false;
  }

  // Лестница: лист у стены (meta 0=−X, 1=−Z, 2=+X, 3=+Z — сторона стены).
  // В MC «держится» за лестницу, если тело смотрит на неё (W) и стоит
  // вплотную к стене: лезем ВВЕРХ, если голова не упёрлась в блок, иначе
  // — вперёд по стене. Без ввода — сползаем вниз (медленно).
  // Возвращает {m,x,y,z, dirX, dirZ, wallX, wallZ} для клетки, где сейчас
  // находится тело (по ногам и по голове), или null.
  climbCheck(px, py, pz, h = this.bodyHeight) {
    const w = this.world;
    const y0 = Math.floor(py + 0.01), y1 = Math.floor(py + h - 0.01);
    const minX = Math.floor(px - WIDTH / 2 + EPS), maxX = Math.floor(px + WIDTH / 2 - EPS);
    const minZ = Math.floor(pz - WIDTH / 2 + EPS), maxZ = Math.floor(pz + WIDTH / 2 - EPS);
    // Как в MC: лазим, если лестница есть в клетке, где находится тело
    // (ноги или голова) — без «полосы» у стены. Лестница и так висит на
    // стене: подойти к ней вплотную нельзя (стена мешает), поэтому
    // «близость» и так есть. Порог 0.12 оставлял игрока без лазанья, когда
    // его центр стоял чуть дальше от стены, чем 0.38 — отсюда «нельзя
    // подняться, а назад держит».
    for (let y = y0; y <= y1; y++) {
      for (let x = minX; x <= maxX; x++) {
        for (let z = minZ; z <= maxZ; z++) {
          if (!isClimbable(w.blockAt(x, y, z))) continue;
          const m = w.metaAt ? (w.metaAt(x, y, z) & 3) : 0;
          const d = m === 0 ? [-1, 0] : m === 2 ? [1, 0] : m === 1 ? [0, -1] : [0, 1];
          // Тело «на лестнице», если оно в той же клетке или тянется к
          // стене: центр дальше от стены, чем на 0.25 — всё равно считаем
          // игрока на лестнице, пока он не отошёл на пол-клетки.
          const local = d[0] ? (px - (x + 0.5)) * d[0] : (pz - (z + 0.5)) * d[1];
          if (local > -0.2) return { m, x, y, z, dirX: d[0], dirZ: d[1] };
        }
      }
    }
    return null;
  }

  // Есть ли вода в ногах/поясе игрока
  isInWater() {
    const w = this.world;
    const y0 = Math.floor(this.pos.y + 0.1), y1 = Math.floor(this.pos.y + this.bodyHeight * 0.6);
    const x = Math.floor(this.pos.x), z = Math.floor(this.pos.z);
    for (let y = y0; y <= y1; y++) {
      if (w.blockAt(x, y, z) === WATER_ID) return true;
    }
    return false;
  }

  update(dt) {
    // Сдвиги меньше ~1e-4 блока не меняют позицию в коллизиях и тратят время
    // на while-протяжки в move(); 0.1 с — потолок при зависании вкладки.
    dt = Math.min(dt, 0.1);

    // Управление выключено — значит, сознательно: пауза, меню или открытый
    // инвентарь. Раньше здесь проверялся pointer lock: браузер может отпустить
    // мышь сам (Esc, потеря фокуса, ошибка запроса), и игрок переставал
    // реагировать на WASD, хотя игры это не требовала. Клавиши и так
    // накапливаются только при включённом управлении (см. attach()), поэтому
    // флаг enabled — единственный источник истины.
    if (!this.enabled) { this.applyToCamera(dt); return; }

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
    // Здесь лишь снимаем бег, если игрок перестал идти вперёд.
    if (fwd <= 0) this.sprinting = false;
    // Присед — на Shift (как в MC). Ctrl тоже работает: он был в игре раньше,
    // и игрокам с привычкой к нему не нужно переучиваться. В полёте Shift —
    // снижение, приседа там нет.
    this.wantCrouch = !this.flying &&
      (k.has('ShiftLeft') || k.has('ShiftRight') || k.has('ControlLeft') || k.has('ControlRight'));
    if (this.wantCrouch) this.crouching = true;
    else if (this.crouching && !this.collides(this.pos.x, this.pos.y, this.pos.z)) this.crouching = false;
    if (this.flying) this.crouching = false;

    // Лестница: полоса у стены. Пока игрок в ней — он медленно сползает и
    // может лезть вверх (Space/W) и вниз (Shift/Ctrl).
    const ladder = this.flying ? null : this.climbCheck(this.pos.x, this.pos.y, this.pos.z, this.bodyHeight);
    this.onLadder = !!ladder;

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

      // Раньше ускорение разгона/торможения в полёте было жёстко равно 10;
      // теперь его можно настроить в «Управлении».
      const a = Math.max(1, Number(this.tuning.flyAccel) || 10);
      this.vel.x += (desiredX - this.vel.x) * Math.min(1, a * dt);
      this.vel.y += (desiredY - this.vel.y) * Math.min(1, a * dt);
      this.vel.z += (desiredZ - this.vel.z) * Math.min(1, a * dt);
    } else {
      const baseWalk = this.tuning.walkSpeed;
      // присед и бег масштабируются от базовой скорости ходьбы; на лестнице
      // шаг медленнее, чтобы не «съезжать» с неё боком
      const maxSpeed = this.crouching
        ? baseWalk * (CROUCH_SPEED / WALK_SPEED)
        : (this.sprinting ? baseWalk * SPRINT_FACTOR : baseWalk) * (ladder ? 0.6 : 1);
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
        // В воде прыжок слабее и тратит меньше: полноценный 9.5 бросал
        // игрока из воды на 3 блока вверх, как в лаве у смешариков.
        this.vel.y = this.inWater ? this.tuning.jumpHeight * 0.45 : this.tuning.jumpHeight;
        this.onGround = false;
      }

      // Лестница (как в MC): W/Space — вверх, Shift/Ctrl — вниз, без ввода —
      // медленно сползаем. «Прилипание» к лестнице проверяем заново на
      // КАЖДОМ кадре после вероятного сдвига, а не по старой позиции: иначе
      // после первого шага игрок «уезжал» из полосы и падал.
      this._ladderHolds = false;
      const lad = ladder;
      if (lad) {
        const up = k.has('Space') || k.has('KeyW');
        const down = this.wantCrouch || k.has('KeyS');
        // вверх — если над головой нет блока
        const blocked = this.collidesWith(this.pos.x, this.pos.y + 0.2, this.pos.z, this.bodyHeight);
        if (up && !blocked) this.vel.y = CLIMB_SPEED;
        else if (down) this.vel.y = this.onGround ? -0.3 : -CLIMB_SPEED;
        else this.vel.y = this.onGround ? 0 : Math.max(this.vel.y, -1.4);
        this._ladderHolds = true;
      }

      if (this._ladderHolds) {
        // высота на лестнице уже задана — свободное падение не применяем
      } else if (this.inWater) {
        // Плавучесть: вода гасит падение и медленно тянет вверх —
        // без этого вода ощущалась как лестница вверх.
        this.vel.y -= GRAVITY * 0.35 * dt;
        this.vel.y *= 1 - Math.min(1, 3.2 * dt);
        if (this.vel.y < -4) this.vel.y = -4;
      } else {
        this.vel.y -= GRAVITY * dt;
        if (this.vel.y < -60) this.vel.y = -60;
      }
    }

    this.move(this.vel.x * dt, this.vel.y * dt, this.vel.z * dt);
    // Пере-проверка лестницы ПОСЛЕ движения: если игрок всё ещё у листа —
    // обнуляем гравитационную скорость (он «висит» на лестнице, а не падает).
    if (!this.flying && this.vel.y < 0 && this.climbCheck(this.pos.x, this.pos.y, this.pos.z, this.bodyHeight)) {
      this.vel.y = Math.max(this.vel.y, -1.4);
    }

    // Погружение: центр тела в воде (воду не считаем твёрдой — она не в collides)
    this.inWater = this.isInWater();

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
      noclip: this.noclip,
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

    if (this.noclip) {
      // Столкновения выключены: двигаемся точно по вектору скорости.
      p.x += dx; p.y += dy; p.z += dz;
      this.onGround = false;
      this.inWater = false;
      return;
    }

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
    this.inWater = false;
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
