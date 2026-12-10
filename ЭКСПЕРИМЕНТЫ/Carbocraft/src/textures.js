// Процедурные шестнадцатеричные текстуры 16×16, генерируются в рантайме.
// Никаких внешних файлов — весь атлас рисуется кодом на Canvas.

export const TILE = 16;          // размер тайла в пикселях
export const ATLAS_COLS = 16;    // тайлов в ряду
export const ATLAS_SIZE = TILE * ATLAS_COLS;

// Детерминированный ГПСЧ (mulberry32)
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : v | 0; }

function shade(hex, f) {
  const r = clamp255(((hex >> 16) & 255) * f);
  const g = clamp255(((hex >> 8) & 255) * f);
  const b = clamp255((hex & 255) * f);
  return (r << 16) | (g << 8) | b;
}

function put(img, x, y, hex, a = 255) {
  const i = (y * TILE + x) * 4;
  img.data[i] = (hex >> 16) & 255;
  img.data[i + 1] = (hex >> 8) & 255;
  img.data[i + 2] = hex & 255;
  img.data[i + 3] = a;
}

// Базовый «шумной» тайл: вариации яркости по пиксельному шуму
function noisyTile(img, base, seed, variance = 0.14, extra = null) {
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      let hex = shade(base, 1 + (r() - 0.5) * 2 * variance);
      if (extra) hex = extra(x, y, hex, r);
      put(img, x, y, hex);
    }
  }
}

// --- Генераторы отдельных тайлов ---

function tileStone(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  noisyTile(img, 0x8b8b8b, seed, 0.16, (x, y, hex, rand) => {
    // выдающиеся «пятна» камня
    if (rand() > 0.86) return shade(hex, 0.82);
    if (rand() > 0.94) return shade(hex, 1.16);
    return hex;
  });
  return img;
}

function tileDirt(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  noisyTile(img, 0x8b6b43, seed, 0.15, (x, y, hex, rand) => {
    if (rand() > 0.9) return shade(hex, 0.8);
    if (rand() > 0.88) return shade(hex, 1.14);
    return hex;
  });
  return img;
}

function tileGrassTop(seed) {
  const img = new ImageData(TILE, TILE);
  noisyTile(img, 0x5fa33c, seed, 0.18, (x, y, hex, rand) => {
    if (rand() > 0.85) return shade(hex, 0.86);
    if (rand() > 0.9) return shade(hex, 1.1);
    return hex;
  });
  return img;
}

// Боковая грань травы: верхняя полоса зелени, ниже — земля
function tileGrassSide(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const dirt = shade(0x8b6b43, 1 + (r() - 0.5) * 0.3);
      // неровная граница травы
      const edge = 3 + Math.floor(r() * 3);
      if (y < edge || (y === edge && r() > 0.4)) {
        put(img, x, y, shade(0x5fa33c, 1 + (r() - 0.5) * 0.3));
      } else {
        put(img, x, y, dirt);
      }
    }
  }
  return img;
}

function tileSand(seed) {
  const img = new ImageData(TILE, TILE);
  noisyTile(img, 0xd9cc93, seed, 0.1, (x, y, hex, rand) => {
    if (rand() > 0.95) return shade(hex, 0.88);
    return hex;
  });
  return img;
}

function tileWoodSide(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const stripe = (x % 4 === 0) ? 0.82 : 1 + (r() - 0.5) * 0.16;
      put(img, x, y, shade(0x6b4a2a, stripe));
    }
  }
  return img;
}

function tileWoodTop(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  const cx = 7.5, cy = 7.5;
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const d = Math.hypot(x - cx, y - cy);
      const ring = Math.sin(d * 1.9) * 0.12 + 1;
      put(img, x, y, shade(0x9c7a4e, ring + (r() - 0.5) * 0.08));
    }
  }
  return img;
}

function tileLeaves(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const v = r();
      if (v > 0.28) {
        put(img, x, y, shade(0x3f8b2f, 0.85 + r() * 0.4));
      } else {
        // дырки — с прозрачностью
        put(img, x, y, 0x2c6a20, 0);
      }
    }
  }
  return img;
}

function tileWater(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const wave = Math.sin((x * 0.7 + y * 1.3)) * 0.09;
      // Насыщеннее и темнее прежнего: через альфу и освещение светлый
      // голубой уходил в цвет неба, и вода сливалась с горизонтом.
      put(img, x, y, shade(0x1f5fb8, 1 + wave + (r() - 0.5) * 0.1), 225);
    }
  }
  return img;
}

function tileBedrock(seed) {
  const img = new ImageData(TILE, TILE);
  noisyTile(img, 0x3a3a3a, seed, 0.3);
  return img;
}

function tileSnow(seed) {
  const img = new ImageData(TILE, TILE);
  noisyTile(img, 0xf2f6fa, seed, 0.05);
  return img;
}

function tilePlanks(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const board = Math.floor(y / 4);
      let v = 1 + (r() - 0.5) * 0.1;
      if (y % 4 === 0) v *= 0.8;
      const offset = (board % 2) * 8;
      if ((x + offset) % 8 === 0) v *= 0.85;
      put(img, x, y, shade(0xa8854f, v));
    }
  }
  return img;
}

function tileCobble(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  const cells = [];
  for (let i = 0; i < 9; i++) {
    cells.push({
      x: (i % 3) * 5 + 1 + r() * 2,
      y: Math.floor(i / 3) * 5 + 1 + r() * 2,
      tone: 0.85 + r() * 0.35,
    });
  }
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      let best = null, bd = 1e9;
      for (const c of cells) {
        const d = Math.hypot(x - c.x, y - c.y);
        if (d < bd) { bd = d; best = c; }
      }
      let hex = shade(0x8a8a8a, best.tone + (r() - 0.5) * 0.08);
      if (bd > 2.4) hex = shade(0x5e5e5e, 1 + (r() - 0.5) * 0.1);
      put(img, x, y, hex);
    }
  }
  return img;
}

function tileTallGrass(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      put(img, x, y, 0, 0);
    }
  }
  for (let i = 0; i < 26; i++) {
    const x = Math.floor(r() * TILE);
    const h = 4 + Math.floor(r() * 9);
    for (let y = 0; y < h; y++) {
      const yy = TILE - 1 - y;
      const xx = Math.max(0, Math.min(TILE - 1, x + (r() > 0.7 ? (r() > 0.5 ? 1 : -1) : 0)));
      put(img, xx, yy, shade(0x5d9e33, 0.8 + r() * 0.4));
    }
  }
  return img;
}

function tileFlower(seed, petalColor) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) put(img, x, y, 0, 0);
  // стебель
  for (let y = 7; y < TILE - 1; y++) put(img, 7, y, shade(0x4e7f2a, 1), 255);
  put(img, 6, 11, shade(0x4e7f2a, 0.9), 255);
  put(img, 8, 10, shade(0x4e7f2a, 0.9), 255);
  // лепестки
  const petals = [[7, 5], [6, 6], [8, 6], [7, 7], [6, 4], [8, 4], [7, 3]];
  for (const [px, py] of petals) put(img, px, py, shade(petalColor, 0.9 + r() * 0.2), 255);
  put(img, 7, 6, shade(0xffd24a, 1), 255);
  return img;
}

function tileGravel(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const v = r();
      let hex = 0x8a8078;
      if (v > 0.7) hex = 0x9c948c;
      else if (v < 0.2) hex = 0x6e6660;
      put(img, x, y, shade(hex, 1 + (r() - 0.5) * 0.12));
    }
  }
  return img;
}

// --- Строительные блоки ---

// Песчаник: плотные горизонтальные слои, светлее песка
function tileSandstone(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    // послойная структура: каждый 4-й ряд темнее (шов между пластами)
    const band = Math.floor(y / 4);
    let layer = 1 + ((band % 2) ? 0.04 : -0.03);
    if (y % 4 === 0) layer *= 0.9;
    for (let x = 0; x < TILE; x++) {
      put(img, x, y, shade(0xd9c98f, layer * (1 + (r() - 0.5) * 0.08)));
    }
  }
  return img;
}

// Верх песчаника: ровнее, без слоёв
function tileSandstoneTop(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      put(img, x, y, shade(0xdfcf98, 1 + (r() - 0.5) * 0.07));
    }
  }
  return img;
}

// Глина: мягкий голубовато-серый, с редкими пятнами
function tileClay(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  noisyTile(img, 0x9fa4b0, seed, 0.07, (x, y, hex, rand) => {
    if (rand() > 0.92) return shade(hex, 0.94);
    return hex;
  });
  return img;
}

// Гладкий камень: почти без шума, лёгкая текстура
function tileSmoothStone(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      put(img, x, y, shade(0xa0a0a0, 1 + (r() - 0.5) * 0.05));
    }
  }
  return img;
}

// Кирпич: кладка со смещением, швы светлым раствором
function tileBricks(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  const BRICK = 0x9a4b38, MORTAR = 0xc2b6a8;
  for (let y = 0; y < TILE; y++) {
    const row = Math.floor(y / 4);
    const offset = (row % 2) * 8;
    for (let x = 0; x < TILE; x++) {
      const isMortar = (y % 4 === 0) || ((x + offset) % 8 === 0);
      if (isMortar) {
        put(img, x, y, shade(MORTAR, 1 + (r() - 0.5) * 0.06));
      } else {
        put(img, x, y, shade(BRICK, 1 + (r() - 0.5) * 0.14));
      }
    }
  }
  return img;
}

// Каменный кирпич: крупные блоки с тёмными швами
function tileStoneBricks(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  const BASE = 0x8f8f8f, SEAM = 0x6a6a6a;
  for (let y = 0; y < TILE; y++) {
    const row = Math.floor(y / 8);
    const offset = (row % 2) * 8;
    for (let x = 0; x < TILE; x++) {
      const isSeam = (y % 8 === 0) || ((x + offset) % 16 === 0);
      if (isSeam) put(img, x, y, shade(SEAM, 1 + (r() - 0.5) * 0.06));
      else put(img, x, y, shade(BASE, 1 + (r() - 0.5) * 0.10));
    }
  }
  return img;
}

// Мшистый булыжник: тот же булыжник плюс зелёные пятна мха
function tileMossyCobble(seed) {
  const img = tileCobble(seed);
  const r = rng(seed + 7919);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      // «островки» мха, тяготеющие к краям камней
      if (r() > 0.62) {
        const i = (y * TILE + x) * 4;
        const base = (img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2];
        // подмешиваем зелень к существующему камню, сохраняя освещённость
        const green = shade(0x4e7a3a, 1 + (r() - 0.5) * 0.25);
        const t = 0.62 + r() * 0.3;
        const mr = (((green >> 16) & 255) * t + ((base >> 16) & 255) * (1 - t)) | 0;
        const mg = (((green >> 8) & 255) * t + ((base >> 8) & 255) * (1 - t)) | 0;
        const mb = ((green & 255) * t + (base & 255) * (1 - t)) | 0;
        put(img, x, y, (mr << 16) | (mg << 8) | mb);
      }
    }
  }
  return img;
}

// Гранит: розовато-серый с крупной крапинкой
function tileGranite(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  noisyTile(img, 0x9d6f63, seed, 0.12, (x, y, hex, rand) => {
    if (rand() > 0.78) return shade(0xb58b7d, 1 + (rand() - 0.5) * 0.2);
    if (rand() > 0.9) return shade(0x7d5a4f, 1 + (rand() - 0.5) * 0.15);
    return hex;
  });
  return img;
}

// Диорит: светлый с тёмными вкраплениями
function tileDiorite(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  noisyTile(img, 0xc6c6c6, seed, 0.08, (x, y, hex, rand) => {
    if (rand() > 0.8) return shade(0x8f8f8f, 1 + (rand() - 0.5) * 0.18);
    return hex;
  });
  return img;
}

// Андезит: средний серый, ровная мелкая зернистость
function tileAndesite(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  noisyTile(img, 0x8a8a8a, seed, 0.09, (x, y, hex, rand) => {
    if (rand() > 0.85) return shade(0x747474, 1 + (rand() - 0.5) * 0.12);
    return hex;
  });
  return img;
}

// Обсидиан: почти чёрный с фиолетовым отливом и редкими бликами
function tileObsidian(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  noisyTile(img, 0x1f1626, seed, 0.22, (x, y, hex, rand) => {
    if (rand() > 0.9) return shade(0x4a3a63, 1 + (rand() - 0.5) * 0.3);
    return hex;
  });
  return img;
}

// Призмарин: бирюзовый камень с ромбовидным узором
function tilePrismarine(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      // ромбы: |dx|+|dy| от центра клетки 8×8
      const cx = x % 8, cy = y % 8;
      const d = Math.abs(cx - 3.5) + Math.abs(cy - 3.5);
      let v = d < 2.5 ? 1.06 : (d < 4 ? 0.96 : 0.88);
      put(img, x, y, shade(0x5fa596, v * (1 + (r() - 0.5) * 0.1)));
    }
  }
  return img;
}

// Тёмные доски: ёлочка темнее обычных
function tileDarkPlanks(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const board = Math.floor(y / 4);
      let v = 1 + (r() - 0.5) * 0.1;
      if (y % 4 === 0) v *= 0.8;
      const offset = (board % 2) * 8;
      if ((x + offset) % 8 === 0) v *= 0.85;
      put(img, x, y, shade(0x5a3a24, v));
    }
  }
  return img;
}

// Стекло: голубоватое, прозрачное — рама по краю и блик
function tileGlass(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const edge = x === 0 || y === 0 || x === TILE - 1 || y === TILE - 1;
      if (edge) {
        // полупрозрачная рама
        put(img, x, y, shade(0xc8e6f2, 1 + (r() - 0.5) * 0.08), 210);
        continue;
      }
      // блик по диагонали
      const glare = (x + y >= 4 && x + y <= 7) || (x + y >= 10 && x + y <= 12);
      put(img, x, y, shade(glare ? 0xd8f0fa : 0x9fd3e8, 1 + (r() - 0.5) * 0.06), glare ? 90 : 40);
    }
  }
  return img;
}

// Лёд: голубой, прозрачнее стекла, с трещинами
function tileIce(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      let v = 1 + (r() - 0.5) * 0.08;
      // редкие светлые «трещины»
      if ((x * 7 + y * 3) % 23 === 0) v *= 1.18;
      put(img, x, y, shade(0xa8d8ea, v), 165);
    }
  }
  return img;
}

// --- Атлас ---

// Реестр тайлов: имя -> номер в атласе (сетка 16×16)
export const TILES = {
  stone: 0,
  dirt: 1,
  grass_top: 2,
  grass_side: 3,
  sand: 4,
  wood_side: 5,
  wood_top: 6,
  leaves: 7,
  water: 8,
  bedrock: 9,
  snow: 10,
  planks: 11,
  cobble: 12,
  tall_grass: 13,
  flower_red: 14,
  flower_yellow: 15,
  gravel: 16,
  // новые строительные блоки
  sandstone: 17,
  sandstone_top: 18,
  clay: 19,
  smooth_stone: 20,
  bricks: 21,
  stone_bricks: 22,
  mossy_cobble: 23,
  granite: 24,
  diorite: 25,
  andesite: 26,
  obsidian: 27,
  prismarine: 28,
  dark_planks: 29,
  glass: 30,
  ice: 31,
};

export const TILE_DEFS = [
  ['stone', () => tileStone(11)],
  ['dirt', () => tileDirt(22)],
  ['grass_top', () => tileGrassTop(33)],
  ['grass_side', () => tileGrassSide(44)],
  ['sand', () => tileSand(55)],
  ['wood_side', () => tileWoodSide(66)],
  ['wood_top', () => tileWoodTop(77)],
  ['leaves', () => tileLeaves(88)],
  ['water', () => tileWater(99)],
  ['bedrock', () => tileBedrock(101)],
  ['snow', () => tileSnow(112)],
  ['planks', () => tilePlanks(123)],
  ['cobble', () => tileCobble(134)],
  ['tall_grass', () => tileTallGrass(145)],
  ['flower_red', () => tileFlower(156, 0xd2445a)],
  ['flower_yellow', () => tileFlower(167, 0xf2c53d)],
  ['gravel', () => tileGravel(178)],
  ['sandstone', () => tileSandstone(189)],
  ['sandstone_top', () => tileSandstoneTop(201)],
  ['clay', () => tileClay(213)],
  ['smooth_stone', () => tileSmoothStone(225)],
  ['bricks', () => tileBricks(237)],
  ['stone_bricks', () => tileStoneBricks(249)],
  ['mossy_cobble', () => tileMossyCobble(261)],
  ['granite', () => tileGranite(273)],
  ['diorite', () => tileDiorite(285)],
  ['andesite', () => tileAndesite(297)],
  ['obsidian', () => tileObsidian(309)],
  ['prismarine', () => tilePrismarine(321)],
  ['dark_planks', () => tileDarkPlanks(333)],
  ['glass', () => tileGlass(345)],
  ['ice', () => tileIce(357)],
];

// Строит атлас на canvas и возвращает { canvas, uvOf(name) }
export function buildAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_SIZE;
  canvas.height = ATLAS_SIZE;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  const coords = {};
  TILE_DEFS.forEach(([name, make], i) => {
    const img = make();
    const gx = i % ATLAS_COLS;
    const gy = Math.floor(i / ATLAS_COLS);
    coords[name] = { gx, gy };
    ctx.putImageData(img, gx * TILE, gy * TILE);
  });

  // UV-координаты: возвращает [u0, v0, u1, v1] (в системе текстурных координат Three).
  // Атлас хранится в обычной сетке: ряд 0 — сверху холста.
  // Для CanvasTexture Three ставит flipY=true, поэтому v-координата инвертируется
  // уже при выборке: ряд 0 атласа окажется сверху. Вычисляем честно от этого.
  const uvOf = (name) => {
    const c = coords[name];
    if (!c) return [0, 0, 1 / ATLAS_COLS, 1 / ATLAS_COLS];
    const u0 = c.gx / ATLAS_COLS;
    const u1 = (c.gx + 1) / ATLAS_COLS;
    // при flipY=true текстура переворачивается: верхний ряд холста = v≈1
    const vTop = 1 - c.gy / ATLAS_COLS;
    const vBottom = 1 - (c.gy + 1) / ATLAS_COLS;
    return [u0, vBottom, u1, vTop];
  };

  return { canvas, uvOf, coords, tile: TILE };
}
