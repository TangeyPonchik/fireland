// Реестр блоков нового мира Carbocraft.
// id -> { name, tiles: {top, side, bottom} | single, solid, opaque, liquid, plant,
//         transparent, biomeTint, hardness, light, occluder, noShadow }

export const B = {
  AIR: 0,
  GRASS: 1,
  DIRT: 2,
  STONE: 3,
  COBBLE: 4,
  SAND: 5,
  GRAVEL: 6,
  WOOD: 7,
  WOOD_TOP: 8,
  LEAVES: 9,
  WATER: 10,
  BEDROCK: 11,
  SNOW: 12,
  PLANKS: 13,
  TALL_GRASS: 14,
  FLOWER_RED: 15,
  FLOWER_YELLOW: 16,
  SANDSTONE: 17,
  // новые строительные блоки
  SANDSTONE_SMOOTH: 18,
  CLAY: 19,
  SMOOTH_STONE: 20,
  BRICKS: 21,
  STONE_BRICKS: 22,
  MOSSY_COBBLE: 23,
  GRANITE: 24,
  DIORITE: 25,
  ANDESITE: 26,
  OBSIDIAN: 27,
  PRISMARINE: 28,
  DARK_PLANKS: 29,
  GLASS: 30,
  ICE: 31,
  // функциональные блоки
  FURNACE: 32,
  TORCH: 33,
  GLOWSTONE: 34,
  GRATE: 35,
};

// occluder — «закрывает» ли блок соседнюю грань (и считает ambient occlusion).
// Раньше AO считался по opaque, и листва (opaque:false) не затеняла стыки —
// крона сливалась с воздухом, а стекло, наоборот, было и видимым, и невидимым.
export const BLOCKS = {
  [B.AIR]:          { name: 'воздух', tiles: null, solid: false, opaque: false },
  [B.GRASS]:        { name: 'трава', tiles: { top: 'grass_top', side: 'grass_side', bottom: 'dirt' }, solid: true, opaque: true, tint: 'grass' },
  [B.DIRT]:         { name: 'земля', tiles: { all: 'dirt' }, solid: true, opaque: true },
  [B.STONE]:        { name: 'камень', tiles: { all: 'stone' }, solid: true, opaque: true },
  [B.COBBLE]:       { name: 'булыжник', tiles: { all: 'cobble' }, solid: true, opaque: true },
  [B.SAND]:         { name: 'песок', tiles: { all: 'sand' }, solid: true, opaque: true },
  [B.GRAVEL]:       { name: 'гравий', tiles: { all: 'gravel' }, solid: true, opaque: true },
  [B.WOOD]:         { name: 'бревно', tiles: { top: 'wood_top', side: 'wood_side', bottom: 'wood_top' }, solid: true, opaque: true },
  [B.WOOD_TOP]:     { name: 'бревно', tiles: { all: 'wood_top' }, solid: true, opaque: true },
  [B.LEAVES]:       { name: 'листва', tiles: { all: 'leaves' }, solid: true, opaque: false, occluder: true, transparent: true, tint: 'leaves' },
  [B.WATER]:        { name: 'вода', tiles: { all: 'water' }, solid: false, opaque: false, liquid: true, transparent: true },
  [B.BEDROCK]:      { name: 'бедрок', tiles: { all: 'bedrock' }, solid: true, opaque: true },
  [B.SNOW]:         { name: 'снег', tiles: { all: 'snow' }, solid: true, opaque: true },
  [B.PLANKS]:       { name: 'доски', tiles: { all: 'planks' }, solid: true, opaque: true },
  [B.TALL_GRASS]:   { name: 'трава', tiles: { all: 'tall_grass' }, solid: false, opaque: false, plant: true, transparent: true, tint: 'grass' },
  [B.FLOWER_RED]:   { name: 'мак', tiles: { all: 'flower_red' }, solid: false, opaque: false, plant: true, transparent: true },
  [B.FLOWER_YELLOW]:{ name: 'одуванчик', tiles: { all: 'flower_yellow' }, solid: false, opaque: false, plant: true, transparent: true },
  [B.SANDSTONE]:    { name: 'песчаник', tiles: { top: 'sandstone_top', side: 'sandstone', bottom: 'sandstone_top' }, solid: true, opaque: true },
  // --- новые строительные блоки ---
  [B.SANDSTONE_SMOOTH]: { name: 'гладкий песчаник', tiles: { all: 'sandstone_top' }, solid: true, opaque: true },
  [B.CLAY]:         { name: 'глина', tiles: { all: 'clay' }, solid: true, opaque: true },
  [B.SMOOTH_STONE]: { name: 'гладкий камень', tiles: { all: 'smooth_stone' }, solid: true, opaque: true },
  [B.BRICKS]:       { name: 'кирпич', tiles: { all: 'bricks' }, solid: true, opaque: true },
  [B.STONE_BRICKS]: { name: 'каменный кирпич', tiles: { all: 'stone_bricks' }, solid: true, opaque: true },
  [B.MOSSY_COBBLE]: { name: 'мшистый булыжник', tiles: { all: 'mossy_cobble' }, solid: true, opaque: true },
  [B.GRANITE]:      { name: 'гранит', tiles: { all: 'granite' }, solid: true, opaque: true },
  [B.DIORITE]:      { name: 'диорит', tiles: { all: 'diorite' }, solid: true, opaque: true },
  [B.ANDESITE]:     { name: 'андезит', tiles: { all: 'andesite' }, solid: true, opaque: true },
  [B.OBSIDIAN]:     { name: 'обсидиан', tiles: { all: 'obsidian' }, solid: true, opaque: true },
  [B.PRISMARINE]:   { name: 'призмарин', tiles: { all: 'prismarine' }, solid: true, opaque: true },
  [B.DARK_PLANKS]:  { name: 'тёмные доски', tiles: { all: 'dark_planks' }, solid: true, opaque: true },
  // Прозрачные: glass = отдельная категория отрисовки (см. mesher.js).
  // occluder:true даёт AO вокруг стёкол, но грань стекло↔стекло всё равно не рисуется.
  [B.GLASS]:        { name: 'стекло', tiles: { all: 'glass' }, solid: true, opaque: false, occluder: true, transparent: true, glass: true },
  [B.ICE]:          { name: 'лёд', tiles: { all: 'ice' }, solid: true, opaque: false, occluder: true, transparent: true, glass: true },

  // --- Функциональные блоки ---
  // Печь: фронт с огнём, остальные грани — кладка.
  [B.FURNACE]:      { name: 'печь', tiles: { top: 'furnace_side', side: 'furnace_front', bottom: 'furnace_side' }, solid: true, opaque: true },
  // Факел: крест, рисуется во второй (прозрачной) категории, сам светит.
  [B.TORCH]:        { name: 'факел', tiles: { all: 'torch' }, solid: false, opaque: false, plant: true, transparent: true, light: 14 },
  // Светящийся блок: ёмкий источник света (свет 15 = максимум).
  [B.GLOWSTONE]:    { name: 'светокамень', tiles: { all: 'glowstone' }, solid: true, opaque: true, light: 15 },
  // Решётка: твёрдая, прозрачная, не затеняет (грань за ней видна), без тени.
  [B.GRATE]:        { name: 'решётка', tiles: { all: 'grate' }, solid: true, opaque: false, occluder: false, transparent: true, noShadow: true },
};

// Проходим ли блок для воды: только воздух и растения (трава/цветы).
// Решётка воду НЕ пропускает: блок в одном вокселе хранит либо решётку,
// либо воду, поэтому «вода сквозь решётку» потребовала бы отдельного слоя.
export const isOpenForWater = (id) => id === B.AIR || isPlant(id);

export const PLACEABLE = [
  B.GRASS, B.DIRT, B.STONE, B.COBBLE, B.SAND, B.GRAVEL, B.WOOD,
  B.PLANKS, B.LEAVES, B.WATER, B.SNOW, B.TALL_GRASS, B.FLOWER_RED, B.FLOWER_YELLOW,
  // строительные
  B.SANDSTONE, B.SANDSTONE_SMOOTH, B.CLAY, B.SMOOTH_STONE, B.BRICKS,
  B.STONE_BRICKS, B.MOSSY_COBBLE, B.GRANITE, B.DIORITE, B.ANDESITE,
  B.OBSIDIAN, B.PRISMARINE, B.DARK_PLANKS,
  // прозрачные
  B.GLASS, B.ICE,
  // функциональные
  B.FURNACE, B.TORCH, B.GLOWSTONE, B.GRATE,
];

// Хотбар: ровно 9 слотов. Содержимое задаётся HOTBAR_ITEMS ниже и
// переопределяется пользователем (перетаскивание из инвентаря).
// Каждый элемент — валидный id из PLACEABLE.
export const HOTBAR_ITEMS = [
  B.GRASS, B.DIRT, B.STONE, B.COBBLE, B.SAND, B.WOOD, B.PLANKS, B.TORCH, B.WATER,
];
export const HOTBAR_SIZE = HOTBAR_ITEMS.length; // 9

export const isSolid = (id) => !!BLOCKS[id] && BLOCKS[id].solid === true;
export const isOpaque = (id) => !!BLOCKS[id] && BLOCKS[id].opaque === true;
export const isLiquid = (id) => !!BLOCKS[id] && BLOCKS[id].liquid === true;
export const isPlant = (id) => !!BLOCKS[id] && BLOCKS[id].plant === true;
export const isAir = (id) => id === B.AIR;
export const isTransparent = (id) => !!BLOCKS[id] && BLOCKS[id].transparent === true;
// Стекло/лёд: прозрачные, но с плотным видом — отдельный материал и правила граней.
export const isGlass = (id) => !!BLOCKS[id] && BLOCKS[id].glass === true;
// Поверхность, которая «закрывает» соседнюю грань геометрически (грань не рисуется).
// Только полностью непрозрачные: стекло и листва occluder'ы для AO, но грань
// за ними видна, а решётка не перекрывает ничего.
export const occludes = (id) => !!BLOCKS[id] && BLOCKS[id].opaque === true;
// Блок затеняет vertex-AO вокруг себя: камень, листва, стекло — но не решётка.
export const shades = (id) => !!BLOCKS[id] && (BLOCKS[id].occluder === true || BLOCKS[id].opaque === true);
// Источник света: 0..15.
export const lightOf = (id) => (BLOCKS[id] && BLOCKS[id].light) || 0;

// Тайл для конкретной грани: 'top' | 'side' | 'bottom'
export function tileFor(id, face) {
  const b = BLOCKS[id];
  if (!b || !b.tiles) return null;
  const t = b.tiles;
  if (t.all) return t.all;
  return t[face] || t.side || t.all || null;
}

// Тайл для иконки в инвентаре/хотбаре
export function iconTile(id) {
  const b = BLOCKS[id];
  if (!b || !b.tiles) return null;
  return b.tiles.side || b.tiles.all || b.tiles.top || null;
}
