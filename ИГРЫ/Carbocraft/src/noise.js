// Шум для генерации мира: value-noise + симплексоподобный FBM.
// Детерминирован от сида.

export class Noise {
  constructor(seed = 1337) {
    this.seed = seed | 0;
  }

  hash2(x, y) {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(this.seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967295;
  }

  hash3(x, y, z) {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647) ^ Math.imul(this.seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967295;
  }

  static smooth(t) { return t * t * (3 - 2 * t); }
  static lerp(a, b, t) { return a + (b - a) * t; }

  value2(x, y) {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = Noise.smooth(x - x0), fy = Noise.smooth(y - y0);
    const a = Noise.lerp(this.hash2(x0, y0), this.hash2(x0 + 1, y0), fx);
    const b = Noise.lerp(this.hash2(x0, y0 + 1), this.hash2(x0 + 1, y0 + 1), fx);
    return Noise.lerp(a, b, fy);
  }

  value3(x, y, z) {
    const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
    const fx = Noise.smooth(x - x0), fy = Noise.smooth(y - y0), fz = Noise.smooth(z - z0);
    const x00 = Noise.lerp(this.hash3(x0, y0, z0), this.hash3(x0 + 1, y0, z0), fx);
    const x10 = Noise.lerp(this.hash3(x0, y0 + 1, z0), this.hash3(x0 + 1, y0 + 1, z0), fx);
    const x01 = Noise.lerp(this.hash3(x0, y0, z0 + 1), this.hash3(x0 + 1, y0, z0 + 1), fx);
    const x11 = Noise.lerp(this.hash3(x0, y0 + 1, z0 + 1), this.hash3(x0 + 1, y0 + 1, z0 + 1), fx);
    return Noise.lerp(Noise.lerp(x00, x10, fy), Noise.lerp(x01, x11, fy), fz);
  }

  fbm2(x, y, oct = 4, lac = 2, gain = 0.5) {
    let amp = 1, freq = 1, sum = 0, norm = 0;
    for (let i = 0; i < oct; i++) {
      sum += this.value2(x * freq, y * freq) * amp;
      norm += amp; amp *= gain; freq *= lac;
    }
    return sum / norm;
  }

  fbm3(x, y, z, oct = 3, lac = 2, gain = 0.5) {
    let amp = 1, freq = 1, sum = 0, norm = 0;
    for (let i = 0; i < oct; i++) {
      sum += this.value3(x * freq, y * freq, z * freq) * amp;
      norm += amp; amp *= gain; freq *= lac;
    }
    return sum / norm;
  }

  // Биомная «карта» в [0..1] с плавными переходами
  biomeMap(x, z) {
    return this.fbm2(x * 0.0021 + 333, z * 0.0021 - 777, 3, 2, 0.55);
  }
}

// Палитра биомов: цвет травы/листвы/неба для каждого
export const BIOMES = {
  plains:  { grass: 0x6fae42, leaves: 0x3f8b2f, fog: 0x9fd0f0, sky: 0x8fc7ee },
  forest:  { grass: 0x5f9e38, leaves: 0x2f7a26, fog: 0x9ccbe8, sky: 0x8abfe8 },
  beach:   { grass: 0x8fbf5a, leaves: 0x4e8f3a, fog: 0xaad7ee, sky: 0x9bcdf0 },
  desert:  { grass: 0xbba94f, leaves: 0x6e7f3a, fog: 0xf0d9a8, sky: 0xf2dcae },
  snow:    { grass: 0x8fb9a0, leaves: 0x5f8f7f, fog: 0xe7f2ff, sky: 0xd9e9f7 },
  mountains:{ grass: 0x7c9f5e, leaves: 0x3e7a44, fog: 0xb7d2e6, sky: 0xa9c9e8 },
};

export function biomeAt(x, z, noise, height, waterLevel) {
  const m = noise.biomeMap(x, z);
  const temp = m;
  if (height <= waterLevel + 1) return 'beach';
  if (temp > 0.72) return 'desert';
  if (temp < 0.33) return 'snow';
  if (height > 52) return 'mountains';
  if (temp > 0.55) return 'forest';
  return 'plains';
}
