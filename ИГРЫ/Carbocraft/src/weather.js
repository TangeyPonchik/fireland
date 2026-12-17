// Погода Carbocraft: расписание событий, утренний туман, привязка осадков
// к биому и вспышки грозы. Визуальные объекты живут в main.js; здесь —
// чистая логика, которую можно проверять под Node.

export const WEATHER_KINDS = ['clear', 'rain', 'snow', 'thunder'];
export const WEATHER_OVERRIDES = ['auto', ...WEATHER_KINDS];

export function hourAt(timeOfDay) {
  return ((((Number(timeOfDay) || 0) + 0.25) % 1) + 1) % 1 * 24;
}

// 0..1: сильнее всего туман около 6–7 утра, к 10 часам рассеивается.
export function morningFogAt(timeOfDay) {
  const h = hourAt(timeOfDay);
  if (h < 4.5 || h > 10.5) return 0;
  const x = (h - 4.5) / 6; // 0..1
  return Math.pow(Math.sin(Math.PI * x), 1.25);
}

// В зимнем биоме любые осадки выпадают снегом. Явное «снег» (override)
// работает в любом биоме — это удобно для проверки и скриншотов.
export function resolveWeatherKind(scheduled, biome) {
  if (scheduled !== 'rain' && scheduled !== 'snow' && scheduled !== 'thunder') return 'clear';
  if (biome === 'snow') return 'snow';
  // Над вулканическими равнинами не бывает дождя и грозы: жаркий пепельный
  // воздух остаётся ясным, даже если в расписании стоит дождь.
  if (biome === 'volcanic') return 'clear';
  return scheduled;
}

function mulberry32(seed) {
  let a = (Number(seed) || 1) >>> 0;
  return function rand() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const EVENT_MIN = { clear: 45, rain: 35, snow: 35, thunder: 25 };
const EVENT_SPAN = { clear: 80, rain: 45, snow: 45, thunder: 35 };

export class WeatherSystem {
  constructor(seed = 1, { rng = mulberry32(seed), firstDelay = 24 } = {}) {
    this.rng = rng;
    this.override = 'auto';
    this.scheduled = 'clear';
    this.kind = 'clear';
    this.intensity = 0;
    this.targetIntensity = 0;
    this.timer = firstDelay;
    this.fog = 0;
    this.flash = 0;
    this.nextFlash = 2;
    this.lastThunderAt = 0;
    this.onThunder = null;
    this.time = 0;
    this.enabled = true;
  }

  // Настройка «Погодные события»: выключение мгновенно убирает осадки,
  // грозу и утренний туман; при включении события возвращаются через 12–24 с.
  setEnabled(on) {
    on = !!on;
    if (this.enabled === on) return;
    this.enabled = on;
    if (!on) {
      this.override = 'auto';
      this.scheduled = 'clear';
      this.kind = 'clear';
      this.intensity = 0;
      this.targetIntensity = 0;
      this.fog = 0;
      this.morningFog = 0;
      this.flash = 0;
      this.nextFlash = 1.8;
    } else {
      this.timer = 12 + this.rng() * 12;
    }
  }

  setOverride(kind) {
    if (!WEATHER_OVERRIDES.includes(kind)) return false;
    this.override = kind;
    if (kind !== 'auto') {
      this.scheduled = kind;
      this.targetIntensity = kind === 'clear' ? 0 : 1;
      this.timer = EVENT_MIN[kind] + this.rng() * EVENT_SPAN[kind];
    }
    return true;
  }

  pickNext() {
    const r = this.rng();
    // Автоматические события: ясно / дождь / гроза. Снег получается из
    // дождя или грозы, когда игрок находится в зимнем биоме.
    if (r < 0.46) return 'clear';
    if (r < 0.84) return 'rain';
    return 'thunder';
  }

  update(dt, { timeOfDay = 0.25, biome = 'plains' } = {}) {
    dt = Math.max(0, Math.min(Number(dt) || 0, 0.25));
    if (!this.enabled) {
      this.scheduled = 'clear';
      this.kind = 'clear';
      this.intensity = 0;
      this.targetIntensity = 0;
      this.fog = 0;
      this.morningFog = 0;
      this.flash = 0;
      return this.state;
    }
    this.time += dt;
    this.timer -= dt;

    if (this.override !== 'auto') {
      this.scheduled = this.override;
      this.targetIntensity = this.override === 'clear' ? 0 : 1;
      if (this.timer <= 0) this.timer = 60;
    } else if (this.timer <= 0) {
      // Смена происходит, когда предыдущие осадки уже почти исчезли.
      if (this.targetIntensity > 0 && this.intensity > 0.08) {
        this.timer = 1.5;
      } else {
        this.scheduled = this.pickNext();
        this.targetIntensity = this.scheduled === 'clear' ? 0 : 1;
        this.timer = EVENT_MIN[this.scheduled] + this.rng() * EVENT_SPAN[this.scheduled];
      }
    }

    const rate = this.targetIntensity > this.intensity ? 0.22 : 0.32;
    this.intensity += Math.max(-rate * dt, Math.min(rate * dt, this.targetIntensity - this.intensity));
    this.intensity = Math.max(0, Math.min(1, this.intensity));
    this.kind = this.intensity < 0.03 ? 'clear' : resolveWeatherKind(this.scheduled, biome);

    const morning = morningFogAt(timeOfDay);
    // Утренний туман не зависит от дождя; осадки добавляют свою дымку.
    const rainFog = (this.kind === 'rain' || this.kind === 'thunder') ? 0.34 * this.intensity : 0.12 * this.intensity;
    this.fog = Math.min(1, Math.max(morning, rainFog));
    this.morningFog = morning;

    this.flash = Math.max(0, this.flash - dt * 2.8);
    if (this.kind === 'thunder' && this.intensity > 0.45) {
      this.nextFlash -= dt;
      if (this.nextFlash <= 0) {
        this.flash = 0.9 + this.rng() * 0.5;
        this.nextFlash = 3.5 + this.rng() * 7;
        this.lastThunderAt = this.time;
        if (typeof this.onThunder === 'function') this.onThunder();
      }
    } else {
      this.nextFlash = Math.min(this.nextFlash, 1.8);
    }
    return this.state;
  }

  get state() {
    return {
      scheduled: this.scheduled,
      kind: this.kind,
      intensity: this.intensity,
      fog: this.fog,
      flash: this.flash,
      morningFog: this.morningFog || 0,
    };
  }
}
