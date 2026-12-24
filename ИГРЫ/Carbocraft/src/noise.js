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

  // Влажность и «вулканизм» — отдельные каналы, чтобы новые биомы не
  // сдвигали границы старых: температура (biomeMap) и высота решают, как
  // прежде, а эти два шума лишь выбирают вариант внутри тёплых/жарких зон.
  moistureMap(x, z) {
    return this.fbm2(x * 0.0023 - 517, z * 0.0023 + 941, 3, 2, 0.55);
  }

  volcanicMap(x, z) {
    return this.fbm2(x * 0.0026 + 811, z * 0.0026 + 259, 3, 2, 0.5);
  }

  // Непрерывный шум для выбора наземного биома. Отдельный экземпляр не нужен:
  // координаты сдвинуты далеко друг от друга, поэтому значения независимы от
  // рельефа, а сид мира всё равно участвует в хеше.
  landClimate(x, z) {
    return this.fbm2(x * 0.0018 + 333, z * 0.0018 - 777, 3, 2, 0.5);
  }

  landGroupRoll(x, z) {
    return this.fbm2(x * 0.0052 - 1409, z * 0.0052 + 2711, 3, 2, 0.5);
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
  ice_caves:{ grass: 0x9fc4b0, leaves: 0x6f9f9f, fog: 0xcfe9ff, sky: 0xbfe0ff },
  jungle:  { grass: 0x4c9a2e, leaves: 0x2e8b1e, fog: 0xa8d8c0, sky: 0x8fd0b8 },
  volcanic:{ grass: 0x8a7a5c, leaves: 0x6b5a45, fog: 0xd9a08a, sky: 0xc98f7f },
  lava_sea:{ grass: 0x8f5f45, leaves: 0x75513e, fog: 0xd58a63, sky: 0xc77d5f },
};

// ---------- v1.3.1: равновероятные наземные биомы ----------
// Старая карта выдавала лес почти на всей тёплой суше: пороги температуры
// были подобраны под «среднее» FBM, а не под реальные квантили. Теперь климат
// переводится в равномерное [0..1) через общую CDF, а группы делятся ровно:
// снег 1/8, умеренный пояс 3/8 (равнины/лес/джунгли), горы 1/8,
// жаркий пояс 3/8 (пустыня/вулкан/лавовое море). Внутри тройки биомы делятся
// ещё на три равные части. Итог: каждый из 8 наземных биомов получает ~12.5%
// суши — лес больше не «съедает» остальных, а жаркие биомы соседствуют.
export const LAND_BIOMES = [
  'snow', 'plains', 'forest', 'jungle', 'mountains', 'desert', 'volcanic', 'lava_sea',
];
export const BIOME_GROUPS = {
  mild: ['plains', 'forest', 'jungle'],
  hot: ['desert', 'volcanic', 'lava_sea'],
};

// Квантильная таблица FBM (3 октавы, lac=2, gain=0.5). Распределение FBM не
// зависит от сида и сдвига, поэтому таблица строится один раз на модуль.
let FBM_CDF = null;
function buildFbmCdf() {
  const n = new Noise(0x51f15e);
  const vals = [];
  for (let j = 0; j < 96; j++) {
    for (let i = 0; i < 96; i++) {
      vals.push(n.fbm2(i * 0.713 + 1.31, j * 1.137 - 2.17, 3, 2, 0.5));
    }
  }
  vals.sort((a, b) => a - b);
  return Float64Array.from(vals);
}
export function fbmCdf(v) {
  if (!FBM_CDF) FBM_CDF = buildFbmCdf();
  let lo = 0, hi = FBM_CDF.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (FBM_CDF[mid] <= v) lo = mid + 1; else hi = mid;
  }
  return lo / FBM_CDF.length;
}

export function landBiomeAt(x, z, noise) {
  const climate = fbmCdf(noise.landClimate(x, z));
  if (climate < 0.125) return 'snow';
  if (climate < 0.5 || climate >= 0.625) {
    const hot = climate >= 0.625;
    const roll = fbmCdf(noise.landGroupRoll(x, z));
    const group = hot ? BIOME_GROUPS.hot : BIOME_GROUPS.mild;
    return group[roll < 1 / 3 ? 0 : (roll < 2 / 3 ? 1 : 2)];
  }
  return 'mountains';
}

export function biomeAt(x, z, noise, height, waterLevel) {
  if (height <= waterLevel + 1) return 'beach';
  return landBiomeAt(x, z, noise);
}
