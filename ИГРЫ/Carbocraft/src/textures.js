// Процедурные шестнадцатеричные текстуры 16×16, генерируются в рантайме.
// Никаких внешних файлов — весь атлас рисуется кодом на Canvas.

export const TILE = 16;          // размер тайла в пикселях
// Поля вокруг тайла: 2 пикселя повтора края. 1 не хватало: мип-уровень
// «в 4 раза меньше» усредняет 4×4 пикселя, и при поле в 1 пиксель крайние
// тексели тайла всё равно подмешивали соседа — блоки расчерчивались сеткой.
// 2 достаточно, чтобы каждый мип-уровень (кроме 4×4 и меньше) оставался
// внутри своей ячейки, а UV берутся строго по внутренним 16×16.
export const PAD = 2;
export const CELL = TILE + PAD * 2; // шаг сетки в атласе
export const ATLAS_COLS = 16;    // тайлов в ряду
export const ATLAS_ROWS = 8;     // рядов в атласе (16×8 = 128 тайлов)
export const ATLAS_SIZE = CELL * ATLAS_COLS;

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

// Прочитать пиксель тайла (для наложения: гипс поверх камня, тропа и т.п.)
function get(img, x, y) {
  const i = (y * TILE + x) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]];
}

// Смешать color поверх img с коэффициентом t (0..1). Используется для
// «растительной» темы новых тайлов, чтобы не дублировать генераторы.
function overlay(img, x, y, hex, t) {
  const [r0, g0, b0, a0] = get(img, x, y);
  const r1 = (hex >> 16) & 255, g1 = (hex >> 8) & 255, b1 = hex & 255;
  put(img, x, y, (((r0 * (1 - t) + r1 * t) | 0) << 16) | (((g0 * (1 - t) + g1 * t) | 0) << 8) | ((b0 * (1 - t) + b1 * t) | 0), a0);
}

// Базовый «шумной» тайл: вариации яркости по пиксельному шуму.
// ГПСЧ один и передаётся в extra: создавать внутри rng(seed) второй генератор
// и по-ошибке брать из него значение значило бы терять шаг последовательности.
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
      // Плотность поднята: при 0.28 «дырок» крона выглядела решетом, и
      // непрозрачные пиксели теперь настоящие (alphaTest 0.5), так что
      // каждый прокол в текстуре виден как дыра насквозь.
      if (v > 0.14) {
        put(img, x, y, shade(0x3f8b2f, 0.85 + r() * 0.4));
      } else {
        // Дырки — только там, где листва реально просвечивает.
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
  noisyTile(img, 0xc6c6c6, seed, 0.08, (x, y, hex, rand) => {
    if (rand() > 0.8) return shade(0x8f8f8f, 1 + (rand() - 0.5) * 0.18);
    return hex;
  });
  return img;
}

// Андезит: средний серый, ровная мелкая зернистость
function tileAndesite(seed) {
  const img = new ImageData(TILE, TILE);
  noisyTile(img, 0x8a8a8a, seed, 0.09, (x, y, hex, rand) => {
    if (rand() > 0.85) return shade(0x747474, 1 + (rand() - 0.5) * 0.12);
    return hex;
  });
  return img;
}

// Обсидиан: почти чёрный с фиолетовым отливом и редкими бликами
function tileObsidian(seed) {
  const img = new ImageData(TILE, TILE);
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

// --- Функциональные блоки ---

// Печь: каменная кладка с тёмным устьем и огнём внутри
function tileFurnaceFront(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      let hex = shade(0x7d7d7d, 1 + (r() - 0.5) * 0.14);
      // рамка кладки
      if (x === 0 || y === 0 || x === TILE - 1 || y === TILE - 1) hex = shade(0x5a5a5a, 1 + (r() - 0.5) * 0.1);
      put(img, x, y, hex);
    }
  }
  // устье 8×5 в нижней половине
  for (let y = 8; y < 14; y++) {
    for (let x = 4; x < 12; x++) {
      const inTop = y === 8;
      if (inTop) put(img, x, y, shade(0x3a3a3a, 1 + (r() - 0.5) * 0.1));
      else if (y >= 12) put(img, x, y, shade(0xf0a03c, 0.9 + r() * 0.3)); // огонь
      else put(img, x, y, shade(0x241a12, 1 + (r() - 0.5) * 0.2));
    }
  }
  return img;
}

function tileFurnaceSide(seed) {
  const img = new ImageData(TILE, TILE);
  noisyTile(img, 0x7d7d7d, seed, 0.12, (x, y, hex, rand) => {
    // горизонтальные швы кладки
    if (y % 5 === 0) return shade(0x5f5f5f, 1 + (rand() - 0.5) * 0.08);
    return hex;
  });
  return img;
}

// Факел: тонкая деревянная палочка (4 пикселя в ширину — четверть блока)
// от самого низа до верха и огонёк в верхних 4 строках. Пустых строк над
// огоньком нет: верх картинки = верх пламени (иначе на модели «кольцо» и
// «пустота» над палочкой).
// Направление: низ картинки (y=15) = основание, верх (y=0) = кончик огня.
const TORCH_X0 = 6;   // палочка занимает x 6..9
const TORCH_Y0 = 0;   // верх картинки
function tileTorch(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) put(img, x, y, 0, 0);

  // палочка: 4 пикселя, левый/правый край — тёмная обводка для объёма
  for (let y = TORCH_Y0 + 4; y < TILE; y++) {
    put(img, TORCH_X0 + 0, y, shade(0x5a3c1e, 0.92 + r() * 0.1));
    put(img, TORCH_X0 + 1, y, shade(0x9a6b3c, 0.9 + r() * 0.16));
    put(img, TORCH_X0 + 2, y, shade(0x8a5d31, 0.88 + r() * 0.16));
    put(img, TORCH_X0 + 3, y, shade(0x4a3018, 0.92 + r() * 0.1));
  }

  // огонёк: 4×4 пикселя в самых верхних строках (y 0..3) — жёлтое ядро
  // сверху, оранжевый низ
  const flame = [
    [TORCH_Y0 + 0, 6, 9, 0xfff3b0],
    [TORCH_Y0 + 1, 6, 9, 0xffd76a],
    [TORCH_Y0 + 2, 6, 9, 0xffa63a],
    [TORCH_Y0 + 3, 6, 9, 0xff8a2e],
  ];
  for (const [y, x0, x1, hex] of flame) {
    for (let x = x0; x <= x1; x++) put(img, x, y, shade(hex, 0.94 + r() * 0.12));
  }
  put(img, 7, TORCH_Y0, 0xfffbe0); put(img, 8, TORCH_Y0, 0xfffbe0);
  return img;
}

// Светящийся камень: тёмно-жёлтый с вкраплениями света
function tileGlowstone(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const speck = r();
      let hex = 0x8a7040;
      if (speck > 0.72) hex = 0xe8c765;
      else if (speck > 0.45) hex = 0xc4a051;
      put(img, x, y, shade(hex, 0.9 + r() * 0.22));
    }
  }
  return img;
}

// Дренажная решётка: тёмная решётка, сквозь ячейки видно дно
function tileGrate(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      // Прутки должны быть связной решёткой, а не набором отдельных
      // квадратиков-шахматки: горизонтальные и вертикальные полосы
      // пересекаются (ИЛИ), между ними остаются квадратные ячейки.
      const bar = x % 4 < 2 || y % 4 < 2;
      if (bar) put(img, x, y, shade(0x4c4c4c, 1 + (r() - 0.5) * 0.12), 255);
      else put(img, x, y, 0x000000, 0);
    }
  }
  return img;
}

// --- Атлас: новые тайлы (формы и материалы) ---

// Дверь: обычное полотно — вертикальные доски, две поперечины, ручка.
// Тайл ЦЕЛИКОМ — одна сторона двери; верхняя половина (DOOR_TOP) берёт
// верх тайла, нижняя — низ. Никаких «составных» половин: на клетку идёт
// вся ширина.
function tileDoor(seed, base, trim) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  const plank = (x, y, k = 1) => {
    let v = (1 + (r() - 0.5) * 0.12) * k;
    if (x % 5 === 0) v *= 0.78;
    return shade(base, v);
  };
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) put(img, x, y, plank(x, y));
  }
  // поперечины и ручка
  for (let x = 0; x < TILE; x++) { put(img, x, 2, trim); put(img, x, 13, trim); }
  put(img, 11, 7, trim); put(img, 11, 8, trim); put(img, 10, 8, trim);
  put(img, 12, 7, shade(trim, 0.8)); put(img, 12, 8, shade(trim, 0.8));
  return img;
}

// Верхняя половина двери: тот же генератор (в MC обе половины — одна
// картинка; верх берёт верхние 8 строк, низ — нижние 8).
function tileDoorTop(seed, base, trim) {
  return tileDoor(seed, base, trim);
}

// Кровать (вид сверху), тайл 16×16: ВЕРХ картинки (y 0..5, v ≈ 1) — подушка,
// ниже (y 5..15) — одеяло, по периметру — деревянная рама. Это целая кровать
// в MC: изголовье берёт верх тайла (подушку), ноги — низ (одеяло), мешер
// выбирает половину по направлению (bedTopUV в mesher.js). Боковые грани
// кровати в mesher рисуются досками (не этой картинкой).
const FRAME = 0x6d4a2c;
function tileBed(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  const frame = () => shade(FRAME, 0.95 + r() * 0.1);
  // одеяло (всё поле)
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      if (x === 0 || y === 0 || x === TILE - 1 || y === TILE - 1) { put(img, x, y, frame()); continue; }
      let v = 0.95 + r() * 0.08;
      if ((x + y) % 5 === 0) v *= 0.9;
      put(img, x, y, shade(0xb43a46, v));
    }
  }
  // шов под подушкой
  for (let x = 1; x < TILE - 1; x++) put(img, x, 6, shade(0x8f2f3a, 0.95));
  // подушка: белая, в верхней части (y 1..5), с тенью по краям
  for (let y = 1; y <= 5; y++) {
    for (let x = 2; x <= 13; x++) {
      const edge = x === 2 || x === 13 || y === 1 || y === 5;
      const v = edge ? 0.86 + r() * 0.05 : 0.97 + r() * 0.04;
      put(img, x, y, shade(0xf4f1e8, v));
    }
  }
  return img;
}

// Стеклянная панель: рамка по краю и светлый диагональный блик. Полотно
// НЕ почти-прозрачное: под панелью видно траву, и при альфе 36 панель
// выглядела чёрным прямоугольником (трава за ней темнела из-за
// непрозрачной рамки). Альфа полотна ~95 — «стекло», но читаемое.
function tilePaneGlass(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const edge = x === 0 || y === 0 || x === TILE - 1 || y === TILE - 1;
      if (edge) { put(img, x, y, shade(0xbcd8e6, 1 + (r() - 0.5) * 0.08), 235); continue; }
      // блик по диагонали (как у стекла). Полотно почти непрозрачное (альфа
      // 215): сквозь альфу 95 под панелью просвечивала трава, и панель
      // читалась как тёмно-серая пластина, а не как стекло.
      const glare = (x + y === 6) || (x + y === 7) || (x + y === 15);
      put(img, x, y, shade(glare ? 0xe4f4ff : 0xc2e2f2, 1 + (r() - 0.5) * 0.05), glare ? 245 : 215);
    }
  }
  return img;
}

// Забор: вертикальные доски (тянутся по высоте блока) без рамки.
function tileFence(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      let v = 1 + (r() - 0.5) * 0.14;
      const joint = (x % 6 === 0);
      if (joint) v *= 0.8;
      put(img, x, y, shade(0xa8854f, v));
    }
  }
  return img;
}

// Лестница: перекладины на фоне — прозрачные щели между ступеньками.
function tileLadder(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) put(img, x, y, 0, 0);
  }
  for (let y = 0; y < TILE; y++) { put(img, 2, y, shade(0x8b6b43, 0.95 + r() * 0.1)); put(img, 13, y, shade(0x8b6b43, 0.95 + r() * 0.1)); }
  for (let y = 3; y < TILE; y += 5) {
    for (let x = 3; x < 13; x++) put(img, x, y, shade(0xa8854f, 0.95 + r() * 0.1));
  }
  return img;
}

// Фонарь: тайл 16×16 БЕЗ прозрачных полей — железная рамка по самому краю
// (2 пикселя) и светящееся стекло внутри. Коробка ½×½×½ в модели (emitLamp),
// так что грань = вся картинка = рамка по контуру + стекло. Раньше по краю
// тайла было прозрачное поле 2 px — на коробке получались «дырки» по
// контуру и было видно пустоту внутри.
function tileLamp(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed + 17);
  const IRON = 0x4a4d52;
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const edge = x < 2 || y < 2 || x > TILE - 3 || y > TILE - 3;
      if (edge) {
        const hi = x === 0 || y === 0 ? 1.25 : 1;
        const rivet = (x === 1 || x === TILE - 2) && (y === 1 || y === TILE - 2);
        put(img, x, y, shade(rivet ? 0x6f7378 : IRON, hi * (0.94 + r() * 0.1)));
        continue;
      }
      const d = Math.hypot(x - 7.5, y - 7.5) / 6;
      const v = 1.15 - d * 0.4 + (r() - 0.5) * 0.08;
      put(img, x, y, shade(0xffd978, Math.max(0.7, v)));
    }
  }
  put(img, 5, 5, 0xfff8dc); put(img, 6, 5, 0xfff8dc); put(img, 5, 6, 0xfff8dc);
  return img;
}

// Крепление фонаря (когда он висит на стене): деревянный кронштейн и
// железо дужек — узкая полоса в нижней части тайла, чтобы модель-скоба
// (emitWallLamp в mesher.js) не растягивала на брусок весь тайл фонаря.
function tileLampItem(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) put(img, x, y, 0, 0);
  // деревянный кронштейн вдоль низа картинки
  for (let x = 1; x <= 14; x++) {
    put(img, x, 13, shade(0x4a3018, 0.9 + r() * 0.1));
    put(img, x, 14, shade(0x8a5d31, 0.9 + r() * 0.15));
  }
  // железная скоба
  for (let x = 11; x <= 13; x++) put(img, x, 15, shade(0x4a4d52, 0.95 + r() * 0.1));
  return img;
}

// Гипс: почти белый с мелкой шероховатостью и точечными пятнами.
function tilePlaster(seed) {
  const img = new ImageData(TILE, TILE);
  noisyTile(img, 0xe8e2d4, seed, 0.05, (x, y, hex, rand) => {
    if (rand() > 0.94) return shade(hex, 0.94);
    return hex;
  });
  return img;
}

// Известняк: тёплый светло-серый, с тонкими горизонтальными жилками.
function tileLimestone(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      let v = 1 + (r() - 0.5) * 0.09;
      if ((y % 5 === 0) && r() > 0.45) v *= 0.93;
      put(img, x, y, shade(0xcfc6b2, v));
    }
  }
  return img;
}

// Сланцевая плитка: тёмные пластины с тонкими швами.
function tileSlate(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    const row = (y / 4) | 0;
    const off = (row % 2) * 8;
    for (let x = 0; x < TILE; x++) {
      let v = 1 + (r() - 0.5) * 0.08;
      if (y % 4 === 0 || (x + off) % 8 === 0) v *= 0.75;
      put(img, x, y, shade(0x4a5058, v));
    }
  }
  return img;
}

// Тропа: утрамбованная земля сверху — темнеющая в «ложбинку».
function tilePathTop(seed) {
  const img = tileDirt(seed);
  const r = rng(seed + 5);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const v = 0.86 + (r() - 0.5) * 0.1;
      const [pr, pg, pb] = get(img, x, y);
      put(img, x, y, ((pr * v) | 0) << 16 | ((pg * v) | 0) << 8 | ((pb * v) | 0));
    }
  }
  // редкие камешки
  for (let i = 0; i < 6; i++) put(img, (r() * TILE) | 0, (r() * TILE) | 0, 0x8f8578);
  return img;
}

// Глубинный камень: тёмный сланец в крапинку.
function tileDeepslate(seed) {
  const img = new ImageData(TILE, TILE);
  noisyTile(img, 0x3d4046, seed, 0.18, (x, y, hex, rand) => {
    if (rand() > 0.86) return shade(hex, 0.8);
    if (rand() > 0.92) return shade(hex, 1.25);
    return hex;
  });
  return img;
}

// Стекло в раме: то же стекло, но с яркой рамой — «эффектный» край окна.
function tileGlassFrame(seed) {
  const img = tileGlass(seed);
  const r = rng(seed + 3);
  for (let i = 0; i < TILE; i++) {
    put(img, i, 0, shade(0xf2f6fa, 1 + (r() - 0.5) * 0.05), 235);
    put(img, i, TILE - 1, shade(0xe6f0f6, 1 + (r() - 0.5) * 0.05), 235);
    put(img, 0, i, shade(0xf2f6fa, 1 + (r() - 0.5) * 0.05), 235);
    put(img, TILE - 1, i, shade(0xe6f0f6, 1 + (r() - 0.5) * 0.05), 235);
  }
  return img;
}

// Выщербленный каменный кирпич: та же кладка с трещинами.
function tileStoneBricksCracked(seed) {
  const img = tileStoneBricks(seed);
  const r = rng(seed + 11);
  let x = 3 + ((r() * 10) | 0), y = 1 + ((r() * TILE) | 0);
  for (let i = 0; i < 14; i++) {
    if (x >= 0 && x < TILE && y >= 0 && y < TILE) put(img, x, y, 0x5a5a5a);
    x += r() > 0.5 ? 1 : -1;
    y += r() > 0.4 ? 1 : 0;
  }
  return img;
}

// Бревно без коры: светлее бок, вертикальные волокна.
function tileLogSide(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      let v = 1 + (r() - 0.5) * 0.1;
      if (x % 4 === 0) v *= 0.9;
      put(img, x, y, shade(0xb39a72, v));
    }
  }
  return img;
}

// --- v1.3: текстуры новых биомов (16×16, генерируются кодом) ---

// Плотный лёд: светлее обычного, почти непрозрачный, с прожилками.
function tilePackedIce(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      let v = 1 + (r() - 0.5) * 0.1;
      if ((x * 5 + y * 3) % 19 === 0) v *= 1.12;
      if ((x * 3 + y * 7) % 23 === 0) v *= 0.9;
      put(img, x, y, shade(0x9fd6ee, v), 232);
    }
  }
  return img;
}

// Синий лёд: глубокий голубой с диагональными трещинами.
function tileBlueIce(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      let v = 1 + (r() - 0.5) * 0.08;
      if ((x + y * 2) % 11 === 0) v *= 1.22;
      if ((x * 2 + y) % 17 === 0) v *= 0.85;
      put(img, x, y, shade(0x4f9fe0, v), 232);
    }
  }
  return img;
}

// Ледяной кирпич: кладка из голубых блоков со светлой расшивкой.
function tileIceBricks(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const row = Math.floor(y / 4);
      const off = (row % 2) * 8;
      let v = 1 + (r() - 0.5) * 0.1;
      let hex = shade(0x8fd0ea, v);
      if (y % 4 === 0 || (x + off) % 8 === 0) hex = shade(0xd8f2ff, 0.95);
      put(img, x, y, hex);
    }
  }
  return img;
}

// Ледяные шипы: прозрачный фон и несколько острых кристаллических пиков.
function tileIceSpikes(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) put(img, x, y, 0, 0);
  const spikes = [[2, 7, 0xa8e6ff], [5, 11, 0xcff2ff], [8, 6, 0x8fd8f4], [10, 12, 0xe3f8ff], [13, 8, 0xa8e6ff]];
  for (const [sx, hh, col] of spikes) {
    for (let k = 0; k < hh; k++) {
      const yy = TILE - 1 - k;
      put(img, sx, yy, shade(col, 0.85 + r() * 0.3), 255);
      if (k < hh * 0.55 && sx + 1 < TILE) put(img, sx + 1, yy, shade(col, 0.72 + r() * 0.2), 255);
    }
  }
  return img;
}

// Светящийся кристалл: тёмная оправа и яркая грань в центре.
function tileCrystal(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const d = Math.abs(x - 7.5) + Math.abs(y - 7.5);
      let hex = shade(0x5fc8f0, 0.72 + r() * 0.22);
      if (d < 4) hex = shade(0xc9f6ff, 0.9 + r() * 0.22);
      if ((x - y) % 5 === 0 && d < 7) hex = shade(0xffffff, 0.96);
      if (x === 0 || y === 0 || x === TILE - 1 || y === TILE - 1) hex = shade(0x2a5f86, 1);
      put(img, x, y, hex);
    }
  }
  return img;
}

// Бревно джунглей: тёмная зелёно-коричневая кора с вертикальными полосами.
function tileJungleLogSide(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      let v = 1 + (r() - 0.5) * 0.12;
      if ((x * 11 + Math.floor(y / 5)) % 7 === 0) v *= 0.8;
      if (x % 5 === 0) v *= 0.9;
      put(img, x, y, shade(0x5b6f36, v));
    }
  }
  return img;
}

// Срез бревна джунглей: годовые кольца тёплого оливкового оттенка.
function tileJungleLogTop(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  const cx = 7.5, cy = 7.5;
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const d = Math.hypot(x - cx, y - cy);
      const ring = Math.sin(d * 1.9) * 0.12 + 1;
      put(img, x, y, shade(0x8f8a52, ring + (r() - 0.5) * 0.08));
    }
  }
  return img;
}

// Доски джунглей: тёплое красновато-коричневое дерево.
function tileJunglePlanks(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const board = Math.floor(y / 4);
      let v = 1 + (r() - 0.5) * 0.1;
      if (y % 4 === 0) v *= 0.8;
      if ((x + (board % 2) * 8) % 8 === 0) v *= 0.85;
      put(img, x, y, shade(0xa96a3d, v));
    }
  }
  return img;
}

// Листва джунглей: густая, насыщенно-зелёная, с редкими просветами.
function tileJungleLeaves(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const v = r();
      if (v > 0.1) put(img, x, y, shade(0x2f9a36, 0.78 + r() * 0.45));
      else put(img, x, y, 0x1f6a28, 0);
    }
  }
  return img;
}

// Лианы: прозрачный фон и несколько вьющихся зелёных прядей.
function tileVines(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) put(img, x, y, 0, 0);
  for (const sx of [2, 5, 9, 12]) {
    let x = sx;
    for (let y = 0; y < TILE; y++) {
      put(img, x, y, shade(0x3f7a2a, 0.8 + r() * 0.4), 255);
      if (r() > 0.55) {
        const nx = Math.max(0, Math.min(TILE - 1, x + (r() > 0.5 ? 1 : -1)));
        put(img, nx, y, shade(0x5a9a3a, 0.8 + r() * 0.4), 255);
      }
      if (r() > 0.65) x += r() > 0.5 ? 1 : -1;
      x = Math.max(1, Math.min(14, x));
    }
  }
  return img;
}

// Бамбук: три зелёных стволика с коленцами.
function tileBamboo(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) put(img, x, y, 0, 0);
  for (const sx of [3, 8, 12]) {
    for (let y = 0; y < TILE; y++) {
      const node = y % 5 === 0;
      const col = shade(node ? 0xb8d86a : 0x6aa83c, 0.9 + r() * 0.2);
      put(img, sx, y, col, 255);
      if (sx + 1 < TILE) put(img, sx + 1, y, shade(col, 0.82), 255);
      if (node && sx + 2 < TILE) put(img, sx + 2, y, shade(0x8fc050, 1), 255);
    }
  }
  return img;
}

// Папоротник: расходятся перистые вайи.
function tileFern(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) put(img, x, y, 0, 0);
  for (let k = 0; k < 8; k++) {
    const y = TILE - 1 - k;
    put(img, 7, y, shade(0x5aae42, 1), 255);
    for (const dir of [-1, 1]) {
      const off = Math.round(k * 0.9);
      if (off > 0) {
        put(img, 7 + dir * off, y, shade(0x4e9a3a, 0.85 + r() * 0.3), 255);
        put(img, 7 + dir * (off - 1), y, shade(0x3f8230, 0.85 + r() * 0.2), 255);
      }
    }
  }
  return img;
}

// Базальт: тёмный камень с вертикальными столбчатыми стыками.
function tileBasalt(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      let v = 1 + (r() - 0.5) * 0.14;
      if (x % 5 === 0) v *= 0.72;
      if (y % 7 === 0) v *= 0.86;
      put(img, x, y, shade(0x4c4c56, v));
    }
  }
  return img;
}

// Вулканический пепел: светлый порошковый грунт с тёмными крупинками.
function tileAsh(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      let hex = shade(0x8f8a86, 1 + (r() - 0.5) * 0.16);
      if (r() > 0.9) hex = shade(0x625d5c, 1);
      put(img, x, y, hex);
    }
  }
  return img;
}

// Магма: тёмная порода, пронизанная раскалёнными оранжевыми трещинами.
function tileMagma(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      let hex = shade(0x3b1d14, 0.9 + r() * 0.2);
      const crack = (x * 7 + y * 11) % 17 === 0 || (x + 2 * y) % 13 === 0;
      if (crack) hex = shade(0xff8a2a, 0.85 + r() * 0.3);
      else if (r() > 0.9) hex = shade(0xd45a1a, 1);
      put(img, x, y, hex);
    }
  }
  return img;
}

// Вулканический кирпич: тёмная кладка с пепельно-красной расшивкой.
function tileVolcanicBricks(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const row = Math.floor(y / 4);
      const off = (row % 2) * 8;
      let hex = shade(0x51413c, 1 + (r() - 0.5) * 0.14);
      if (y % 4 === 0 || (x + off) % 8 === 0) hex = shade(0x8a6a55, 0.95);
      put(img, x, y, hex);
    }
  }
  return img;
}

// Обугленное бревно: чёрная кора с тлеющими красными прожилками.
function tileCharredLog(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      let hex = shade(0x2c2624, 1 + (r() - 0.5) * 0.2);
      if ((x * 5 + y * 3) % 19 === 0) hex = shade(0x8a4a2a, 0.9 + r() * 0.2);
      else if (x % 4 === 0) hex = shade(0x1b1614, 1);
      put(img, x, y, hex);
    }
  }
  return img;
}

// v1.3.1: лава — раскалённая оранжевая масса с тёмными корками и жёлтыми
// прожилками. Альфа чуть ниже 255: жидкость должна просвечивать у берега.
function tileLava(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const wave = Math.sin(x * 0.82 + y * 0.37) * 0.5
        + Math.sin(x * 0.31 - y * 0.91 + 1.7) * 0.38
        + Math.sin((x + y) * 0.63) * 0.2;
      const v = wave + (r() - 0.5) * 0.3;
      let hex = 0xd83a08;
      if (v > 0.55) hex = 0xffd25a;
      else if (v > 0.25) hex = 0xff8a1d;
      else if (v > -0.15) hex = 0xf2560c;
      else if (v < -0.55) hex = 0x6f1808;
      put(img, x, y, shade(hex, 1 + (r() - 0.5) * 0.12), 238);
    }
  }
  // Несколько ярких пузырей, чтобы поток читался даже при слабом освещении.
  for (let k = 0; k < 9; k++) {
    const x = 1 + Math.floor(r() * (TILE - 2)), y = 1 + Math.floor(r() * (TILE - 2));
    put(img, x, y, 0xffef9a, 248);
    if (x + 1 < TILE) put(img, x + 1, y, 0xffc23e, 242);
  }
  return img;
}

// v1.3.1: Компьютер — тёмный корпус, светящийся бирюзовый экран и ряд
// маленьких кнопок внизу. Рисуется на всех гранях куба как панель.
function tileComputer(seed) {
  const img = new ImageData(TILE, TILE);
  const r = rng(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const frame = x === 0 || y === 0 || x === TILE - 1 || y === TILE - 1;
      let hex = 0x2c343d;
      let alpha = 255;
      if (frame) {
        hex = (x === 0 || y === 0) ? 0x65717b : 0x1c2228;
      } else if (x >= 2 && x <= 13 && y >= 2 && y <= 10) {
        // Экран: тёмно-бирюзовый фон, строки «кода» и блик.
        hex = 0x0a3a3d;
        const row = y - 2;
        if (y === 2 || y === 10 || x === 2 || x === 13) hex = 0x39c7b0;
        else if ((row === 1 || row === 4) && x >= 4 && x <= 9) hex = 0x89ffe4;
        else if (row === 2 && x >= 4 && x <= 11) hex = 0x2ba99b;
        else if (row === 5 && x >= 5 && x <= 10) hex = 0x4de0c8;
        else if (row === 6 && x >= 4 && x <= 7) hex = 0x1f7b76;
        else hex = shade(0x0a3a3d, 0.9 + r() * 0.14 + (y - 2) * 0.012);
      } else if (y >= 12 && y <= 13) {
        hex = x === 3 ? 0x63e6c8 : (x === 5 ? 0xf3b44a : (x === 7 ? 0xdc5d5d : 0x3c4752));
        if (x < 3 || x > 8) hex = 0x263039;
      } else if (y >= 14) {
        hex = 0x20272e;
      }
      put(img, x, y, hex, alpha);
    }
  }
  return img;
}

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
  ['furnace_front', () => tileFurnaceFront(369)],
  ['furnace_side', () => tileFurnaceSide(381)],
  ['torch', () => tileTorch(393)],
  ['glowstone', () => tileGlowstone(405)],
  ['grate', () => tileGrate(417)],

  // --- формы и новые материалы ---
  ['door_oak', () => tileDoor(429, 0xb08d56, 0x6d6f74)],
  ['door_dark', () => tileDoor(441, 0x6d4a2c, 0x8f9298)],
  // Верхняя половина двери берёт ТУ ЖЕ картинку, что нижняя (как в MC):
  // отдельный тайл-дубль не нужен и давал несовпадение половинок.
  ['door_oak_top', () => tileDoor(429, 0xb08d56, 0x6d6f74)],
  ['bed', () => tileBed(443)],
  ['lamp_item', () => tileLampItem(445)],
  ['pane_glass', () => tilePaneGlass(453)],
  ['fence_oak', () => tileFence(465)],
  ['ladder', () => tileLadder(477)],
  ['lamp', () => tileLamp(489)],
  ['plaster', () => tilePlaster(501)],
  ['limestone', () => tileLimestone(513)],
  ['slate', () => tileSlate(525)],
  ['path_top', () => tilePathTop(537)],
  ['deepslate', () => tileDeepslate(549)],
  ['glass_frame', () => tileGlassFrame(561)],
  ['stone_bricks_cracked', () => tileStoneBricksCracked(573)],
  ['log_side', () => tileLogSide(585)],
  // --- v1.3: Wild Biomes! ---
  ['packed_ice', () => tilePackedIce(601)],
  ['blue_ice', () => tileBlueIce(613)],
  ['ice_bricks', () => tileIceBricks(625)],
  ['ice_spikes', () => tileIceSpikes(637)],
  ['crystal', () => tileCrystal(649)],
  ['jungle_log_side', () => tileJungleLogSide(661)],
  ['jungle_log_top', () => tileJungleLogTop(673)],
  ['jungle_planks', () => tileJunglePlanks(685)],
  ['jungle_leaves', () => tileJungleLeaves(697)],
  ['vines', () => tileVines(709)],
  ['bamboo', () => tileBamboo(721)],
  ['fern', () => tileFern(733)],
  ['basalt', () => tileBasalt(745)],
  ['ash', () => tileAsh(757)],
  ['magma', () => tileMagma(769)],
  ['volcanic_bricks', () => tileVolcanicBricks(781)],
  ['charred_log', () => tileCharredLog(793)],
  // --- v1.3.1: Hot World ---
  ['lava', () => tileLava(805)],
  ['computer', () => tileComputer(817)],
];

// Реестр тайлов: имя -> номер в атласе. Номер — позиция в TILE_DEFS, поэтому
// добавить тайл можно одной строкой, без правки второго списка (раньше два
// списка расходились, и забытая строка в TILES давала «пустой» блок).
export const TILES = Object.fromEntries(TILE_DEFS.map(([name], i) => [name, i]));

// Строит атлас на canvas и возвращает { canvas, uvOf(name) }
export function buildAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_SIZE;
  canvas.height = CELL * ATLAS_ROWS;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  const coords = {};
  TILE_DEFS.forEach(([name, make], i) => {
    const img = make();
    const gx = i % ATLAS_COLS;
    const gy = Math.floor(i / ATLAS_COLS);
    coords[name] = { gx, gy };
    const x0 = gx * CELL + PAD;
    const y0 = gy * CELL + PAD;
    ctx.putImageData(img, x0, y0);

    // Поля вокруг тайла: крайние пиксели повторяются наружу.
    // Без них мип-уровни подмешивали соседний тайл атласа, и каждая грань
    // получала тёмную рамку — блоки земли/травы «расчерчивались» сеткой.
    const px = (x, y) => {
      const i4 = (y * TILE + x) * 4;
      return [img.data[i4], img.data[i4 + 1], img.data[i4 + 2], img.data[i4 + 3]];
    };
    // Собираем расширенный блок (CELL×CELL) и пишем его одним куском
    const ext = new ImageData(CELL, CELL);
    for (let ey = 0; ey < CELL; ey++) {
      for (let ex = 0; ex < CELL; ex++) {
        // координаты внутри тайла с зажимом на края
        const tx = Math.min(TILE - 1, Math.max(0, ex - PAD));
        const ty = Math.min(TILE - 1, Math.max(0, ey - PAD));
        const c = px(tx, ty);
        const di = (ey * CELL + ex) * 4;
        ext.data[di] = c[0]; ext.data[di + 1] = c[1]; ext.data[di + 2] = c[2]; ext.data[di + 3] = c[3];
      }
    }
    ctx.putImageData(ext, gx * CELL, gy * CELL);
  });

  // UV-координаты: возвращает [u0, v0, u1, v1] (в системе текстурных координат Three).
  // Атлас хранится в обычной сетке: ряд 0 — сверху холста.
  // Для CanvasTexture Three ставит flipY=true, поэтому v-координата инвертируется
  // уже при выборке: ряд 0 атласа окажется сверху. Вычисляем честно от этого.
  //
  // UV указывают на ВНУТРЕННИЕ 16×16 (минуя поля PAD): выборка на мип-уровнях
  // может подмешивать поля, а они содержат те же крайние пиксели — шва нет.
  const height = canvas.height;
  // UV одного тайла неизменны: мешер запрашивает их на каждом блоке и каждой
  // грани. Кэш убирает десятки тысяч одинаковых массивов на чанк.
  const uvCache = Object.create(null);
  const uvOf = (name) => {
    const hit = uvCache[name];
    if (hit) return hit;
    const c = coords[name];
    if (!c) {
      const fallback = [0, 0, 1 / ATLAS_COLS, TILE / height];
      uvCache[name] = fallback;
      return fallback;
    }
    const u0 = (c.gx * CELL + PAD) / ATLAS_SIZE;
    const u1 = (c.gx * CELL + PAD + TILE) / ATLAS_SIZE;
    // при flipY=true текстура переворачивается: верхний ряд холста = v≈1
    const vTop = 1 - (c.gy * CELL + PAD) / height;
    const vBottom = 1 - (c.gy * CELL + PAD + TILE) / height;
    const uv = [u0, vBottom, u1, vTop];
    uvCache[name] = uv;
    return uv;
  };

  return { canvas, uvOf, coords, tile: TILE, cell: CELL, pad: PAD, height };
}
