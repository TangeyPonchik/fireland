// Реестр блоков Carbocraft.
// id -> { name, tiles: {top, side, bottom} | {all}, solid, opaque, plant,
//         transparent, glass, tint, light, occluder, noShadow,
//         hardness, shape }
//
// Метаданные формы (shape) читает мешер:
//   'cube'      — обычный куб (по умолчанию);
//   'cross'     — два скрещённых квада (трава, цветы, факел);
//   'torch'     — факел: тонкий столбик с огоньком;
//   'lamp'      — небольшой светильник из светокамня;
//   'steps'     — ступени из 3 «половинок» по 4/16 блока высотой;
//   'slab'      — плита в полблока;
//   'pane'      — стеклянная панель (вместо полного блока и тоньше);
//   'fence'     — забор: низкий столб и одна–две жерди;
//   'door'      — нижняя половина двери; 'door_top' — верхняя (см. ниже);
//   'bed'       — половина кровати (ноги / изголовье), две клетки подряд.
//
// Поворотные блоки (двери, ступени, лестница, кровать) хранят поворот в chunk.meta —
// отдельном Uint8Array, а в blocks лежит только id. Без метаданных любая
// «форма» была бы одинаковой во всех клетках, и дом из разных дверей
// выглядел бы как один и тот же кривой куб.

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
  // строительные блоки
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

  // --- новые «формы» ---
  // Дверь: проём клетки, грань выбирается поворотом (meta). Проходит сквозь
  // себя свет и воду, но не игрока — как в MC.
  DOOR_OAK: 36,
  DOOR_DARK: 37,
  // Ступени: профиль 4/4/8 по 16-й доле блока. Поворот — meta (4 варианта).
  STAIRS_COBBLE: 38,
  STAIRS_STONE_BRICK: 39,
  STAIRS_PLANKS: 40,
  // Плита: полблока. Поворот ничего не значит, но хранится для «пола/потолка».
  SLAB_STONE: 41,
  SLAB_SANDSTONE: 42,
  // Стеклянная панель: висит между соседями, тоньше блока.
  PANE_GLASS: 43,
  // Забор: столб + жерди, соединяется с другими заборами.
  FENCE_OAK: 44,
  // Лестница: ступенчатый профиль 1/4..4/4 вверх. Поворот — meta.
  LADDER: 45,
  // Светильник: небольшой куб из светокамня, свет 15, тёплый.
  LAMP: 46,
  // Блоки из новых материалов: гипс, известняк, сланцевая плитка.
  PLASTER: 47,
  LIMESTONE: 48,
  SLATE: 49,
  // Тропа: верх другой (утрамбованная земля), бок — обычная земля.
  PATH: 50,
  // Утёсный камень / тёмный камень для пещер.
  DEEPSLATE: 51,
  // Стёкла с рамой: цветное стекло (два оттенка), краше и «эффектнее».
  GLASS_FRAME: 52,
  // Печатка/каменный кирпич, выщербленный — для декора.
  STONE_BRICKS_CRACKED: 53,
  // Брёвна в коре для брёвна без сердцевины.
  LOG_COLUMN: 54,
  // Дверь в 2 блока: ставится одной операцией, занимает клетку и клетку над
  // ней. Верхняя половина помнит, что она «верх», нижняя — что «низ», и
  // каждая рисует свою половину текстуры (отдельные тайлы).
  DOOR_TOP: 55,
  // Кровать: лечь можно, выспавшись — утро. Стоит на полу, неполный блок.
  BED: 56,
  // Верхняя половина кровати (изголовье): кровать занимает ДВЕ клетки вдоль
  // поворота. В инвентаре её нет — ставится только вместе с BED.
  BED_TOP: 57,

  // --- v1.3: блоки новых биомов ---
  // Ледяные пещеры
  ICE_SPIKES: 58,
  PACKED_ICE: 59,
  BLUE_ICE: 60,
  ICE_BRICKS: 61,
  CRYSTAL: 62,
  // Джунгли
  JUNGLE_LOG: 63,
  JUNGLE_PLANKS: 64,
  JUNGLE_LEAVES: 65,
  VINE: 66,
  BAMBOO: 67,
  FERN: 68,
  // Вулканические равнины
  BASALT: 69,
  ASH: 70,
  MAGMA: 71,
  VOLCANIC_BRICKS: 72,
  CHARRED_LOG: 73,

  // --- v1.3.1: Hot World ---
  LAVA: 74,
  COMPUTER: 75,
};

// id -> группа в инвентаре (вкладки). Внутри группы порядок = PLACEABLE.
export const GROUPS = [
  { id: 'nature', title: 'Природа' },
  { id: 'stone', title: 'Камень' },
  { id: 'wood', title: 'Дерево' },
  { id: 'glass', title: 'Стекло и лёд' },
  { id: 'decor', title: 'Декор и формы' },
  { id: 'light', title: 'Свет и утилиты' },
];

// occluder — «закрывает» ли блок соседнюю грань (и считается ли он в AO).
const C = (name, tile, extra = {}) => ({ name, tiles: { all: tile }, solid: true, opaque: true, ...extra });
const T = (name, tiles, extra = {}) => ({ name, tiles, solid: true, opaque: true, ...extra });

export const BLOCKS = {
  [B.AIR]:          { name: 'воздух', tiles: null, solid: false, opaque: false },
  [B.GRASS]:        T('трава', { top: 'grass_top', side: 'grass_side', bottom: 'dirt' }, { tint: 'grass', hardness: 0.6 }),
  [B.DIRT]:         C('земля', 'dirt', { hardness: 0.5 }),
  [B.STONE]:        C('камень', 'stone', { hardness: 1.5 }),
  [B.COBBLE]:       C('булыжник', 'cobble', { hardness: 2 }),
  [B.SAND]:         C('песок', 'sand', { hardness: 0.5 }),
  [B.GRAVEL]:       C('гравий', 'gravel', { hardness: 0.6 }),
  [B.WOOD]:         T('бревно', { top: 'wood_top', side: 'wood_side', bottom: 'wood_top' }, { hardness: 1.2 }),
  [B.WOOD_TOP]:     C('бревно', 'wood_top', { hardness: 1.2 }),
  [B.LEAVES]:       C('листва', 'leaves', { opacity: 1, tint: 'leaves', hardness: 0.2, occluder: true, transparent: true }),
  [B.WATER]:        C('вода', 'water', { solid: false, opaque: false, occluder: false, liquid: true, transparent: true }),
  [B.BEDROCK]:      C('бедрок', 'bedrock', { hardness: Infinity }),
  [B.SNOW]:         C('снег', 'snow', { hardness: 0.4 }),
  [B.PLANKS]:       C('доски', 'planks', { hardness: 0.9 }),
  [B.TALL_GRASS]:   C('трава', 'tall_grass', { solid: false, plant: true, shape: 'cross', tint: 'grass', transparent: true, hardness: 0.05 }),
  [B.FLOWER_RED]:   C('мак', 'flower_red', { solid: false, plant: true, shape: 'cross', transparent: true, hardness: 0.05 }),
  [B.FLOWER_YELLOW]:C('одуванчик', 'flower_yellow', { solid: false, plant: true, shape: 'cross', transparent: true, hardness: 0.05 }),
  [B.SANDSTONE]:    T('песчаник', { top: 'sandstone_top', side: 'sandstone', bottom: 'sandstone_top' }, { hardness: 1 }),
  // --- строительные блоки ---
  [B.SANDSTONE_SMOOTH]: C('гладкий песчаник', 'sandstone_top', { hardness: 1 }),
  [B.CLAY]:         C('глина', 'clay', { hardness: 0.7 }),
  [B.SMOOTH_STONE]: C('гладкий камень', 'smooth_stone', { hardness: 1.6 }),
  [B.BRICKS]:       C('кирпич', 'bricks', { hardness: 1.8 }),
  [B.STONE_BRICKS]: C('каменный кирпич', 'stone_bricks', { hardness: 1.7 }),
  [B.MOSSY_COBBLE]: C('мшистый булыжник', 'mossy_cobble', { hardness: 2 }),
  [B.GRANITE]:      C('гранит', 'granite', { hardness: 1.5 }),
  [B.DIORITE]:      C('диорит', 'diorite', { hardness: 1.5 }),
  [B.ANDESITE]:     C('андезит', 'andesite', { hardness: 1.5 }),
  [B.OBSIDIAN]:     C('обсидиан', 'obsidian', { hardness: 4 }),
  [B.PRISMARINE]:   C('призмарин', 'prismarine', { hardness: 1.8 }),
  [B.DARK_PLANKS]:  C('тёмные доски', 'dark_planks', { hardness: 0.9 }),
  // Прозрачные: glass — отдельная категория отрисовки (см. mesher.js).
  [B.GLASS]:        C('стекло', 'glass', { opaque: false, occluder: true, transparent: true, glass: true, hardness: 0.3 }),
  [B.ICE]:          C('лёд', 'ice', { opaque: false, occluder: true, transparent: true, glass: true, hardness: 0.4 }),

  // --- функциональные блоки ---
  [B.FURNACE]:      T('печь', { top: 'furnace_side', side: 'furnace_front', bottom: 'furnace_side' }, { hardness: 2 }),
  // Факел: свой профиль (тонкий столбик + огонёк), второй свет 14.
  [B.TORCH]:        { name: 'факел', tiles: { all: 'torch' }, solid: false, opaque: false, plant: true, shape: 'torch', transparent: true, light: 14, hardness: 0.02, emissive: true, noCull: true },
  [B.GLOWSTONE]:    C('светокамень', 'glowstone', { light: 15, emissive: true, hardness: 0.4 }),
  [B.GRATE]:        C('решётка', 'grate', { opaque: false, occluder: false, transparent: true, noShadow: true, opacity: 1, hardness: 1.2 }),

  // --- новые формы ---
  // Дверь: непрозрачная (не видно сквозь), но НЕ occluder — грань под ней и
  // рядом рисуется. Проходит сквозь свет и воду: в реестре не opaque.
  // Текстура — обычная дверная (одна на обе половины): панели, ручка,
  // накладки. Никаких составных половин: половина двери (верх/низ) берётся
  // из тайла по высоте, как в MC. Мешер рисует полотно по meta 0..3
  // (0 и 3 — закрыта у z=0/z=1, 1 и 2 — открыта вправо/влево).
  // Без lightPass: дверь — occluder (перекрывает грань соседа), а её
  // собственная форма тонкая, свет мимо неё идёт через соседние клетки.
  [B.DOOR_OAK]:     { name: 'дубовая дверь', tiles: { all: 'door_oak' }, solid: true, opaque: true, shape: 'door', transparent: false, hardness: 0.8 },
  [B.DOOR_DARK]:    { name: 'тёмная дверь', tiles: { all: 'door_dark' }, solid: true, opaque: true, shape: 'door', transparent: false, hardness: 0.8 },
  [B.STAIRS_COBBLE]:      { name: 'ступени из булыжника', tiles: { all: 'cobble' }, solid: true, opaque: true, shape: 'steps', hardness: 2, thin: true },
  [B.STAIRS_STONE_BRICK]: { name: 'ступени из каменного кирпича', tiles: { all: 'stone_bricks' }, solid: true, opaque: true, shape: 'steps', hardness: 1.7, thin: true },
  [B.STAIRS_PLANKS]:      { name: 'ступени из досок', tiles: { all: 'planks' }, solid: true, opaque: true, shape: 'steps', hardness: 0.9, thin: true },
  [B.SLAB_STONE]:   { name: 'плита из камня', tiles: { all: 'smooth_stone' }, solid: true, opaque: true, shape: 'slab', hardness: 1.6, thin: true },
  [B.SLAB_SANDSTONE]: { name: 'плита из песчаника', tiles: { all: 'sandstone' }, solid: true, opaque: true, shape: 'slab', hardness: 1, thin: true },
  [B.PANE_GLASS]:   { name: 'стеклянная панель', tiles: { all: 'pane_glass' }, solid: true, opaque: false, occluder: false, transparent: true, glass: true, shape: 'pane', hardness: 0.3, thin: true },
  // Забор и лестница — «древесные» и полупрозрачные: материал transparent
  // (альфа-тест по текстуре), чтобы просветы в резьбе были настоящими
  // дырками, а не тёмными пикселями на непрозрачной доске.
  [B.FENCE_OAK]:    { name: 'забор', tiles: { all: 'fence_oak' }, solid: true, opaque: false, occluder: false, transparent: true, shape: 'fence', hardness: 1, thin: true },
  // Лестница — лист у стены: на неё ЗАЛЕЗАЮТ (см. player.js), сама тело не
  // держит: solid:false, иначе игрок застревал прямо в полотне лестницы.
  [B.LADDER]:       { name: 'лестница', tiles: { all: 'ladder' }, solid: false, opaque: false, transparent: true, shape: 'ladder', hardness: 1, thin: true, climb: true },
  // Светильник — lantern.occluder (неполный куб): он не перекрывает грани
  // соседей, иначе в его «щелях» мелькала бы изнанка стены (X-Ray).
  [B.LAMP]:         { name: 'светильник', tiles: { all: 'lamp' }, solid: true, opaque: false, occluder: false, shape: 'lamp', light: 15, emissive: true, hardness: 0.4, thin: true, noCull: true },
  [B.PLASTER]:      C('гипс', 'plaster', { hardness: 0.8 }),
  [B.LIMESTONE]:    C('известняк', 'limestone', { hardness: 1.5 }),
  [B.SLATE]:        C('сланцевая плитка', 'slate', { hardness: 1.8 }),
  [B.PATH]:         T('тропа', { top: 'path_top', side: 'dirt', bottom: 'dirt' }, { hardness: 0.55 }),
  [B.DEEPSLATE]:    C('глубинный камень', 'deepslate', { hardness: 2.5 }),
  [B.GLASS_FRAME]:  C('стекло в раме', 'glass_frame', { opaque: false, occluder: true, transparent: true, glass: true, hardness: 0.3 }),
  [B.STONE_BRICKS_CRACKED]: C('выщербленный камень', 'stone_bricks_cracked', { hardness: 1.7 }),
  [B.LOG_COLUMN]:   T('бревно (без коры)', { top: 'wood_top', side: 'log_side', bottom: 'wood_top' }, { hardness: 1.2 }),

  // Верхняя половина двери: та же текстура, что у нижней (tileFor даст
  // door_oak/door_dark), а mesher берёт верхнюю половину тайла по
  // isDoorTop. Отдельный тайл не нужен — в MC верх и низ двери рисуются
  // из одной картинки.
  [B.DOOR_TOP]:     { name: 'верх двери', tiles: { all: 'door_oak' }, solid: true, opaque: true, shape: 'door_top', transparent: false, hardness: 0.8, edgeTiles: { side: 'planks' } },
  // Кровать: две клетки, каждая — неполный блок 9/16 высотой. Текстура —
  // обычная целая кровать (одеяло + подушка в одном тайле), как в MC:
  // где подушка, решает КЛЕТКА (meta), а не половина текстуры. Верхняя
  // грань каждого блока показывает одну и ту же кровать целиком — поэтому
  // на двух клетках читается одна кровать, а не две разные картинки.
  [B.BED]:          { name: 'кровать', tiles: { all: 'bed' }, solid: true, opaque: true, shape: 'bed', thin: true, hardness: 0.4 },
  [B.BED_TOP]:      { name: 'изголовье кровати', tiles: { all: 'bed' }, solid: true, opaque: true, shape: 'bed_top', thin: true, hardness: 0.4 },

  // --- v1.3: биомы ---
  // Ледяные пещеры: шипы — как трава (скрещённые квады), плотный и синий
  // лёд — плотные «стеклянные» кубы, кристалл — источник света.
  [B.ICE_SPIKES]:   { name: 'ледяные шипы', tiles: { all: 'ice_spikes' }, solid: false, opaque: false, plant: true, shape: 'cross', transparent: true, hardness: 0.1 },
  [B.PACKED_ICE]:   C('плотный лёд', 'packed_ice', { opaque: false, occluder: true, transparent: true, glass: true, hardness: 0.5 }),
  [B.BLUE_ICE]:     C('синий лёд', 'blue_ice', { opaque: false, occluder: true, transparent: true, glass: true, hardness: 0.6 }),
  [B.ICE_BRICKS]:   C('ледяной кирпич', 'ice_bricks', { hardness: 1.2 }),
  [B.CRYSTAL]:      C('светящийся кристалл', 'crystal', { light: 12, emissive: true, hardness: 0.9 }),
  // Джунгли: своё дерево, лиана лазает как лестница (shape 'ladder'),
  // бамбук и папоротник — декоративные растения со скрещёнными квадами.
  [B.JUNGLE_LOG]:   T('бревно джунглей', { top: 'jungle_log_top', side: 'jungle_log_side', bottom: 'jungle_log_top' }, { hardness: 1.2 }),
  [B.JUNGLE_PLANKS]: C('доски джунглей', 'jungle_planks', { hardness: 0.9 }),
  [B.JUNGLE_LEAVES]: C('листва джунглей', 'jungle_leaves', { opacity: 1, tint: 'leaves', hardness: 0.2, occluder: true, transparent: true }),
  [B.VINE]:         { name: 'лианы', tiles: { all: 'vines' }, solid: false, opaque: false, transparent: true, shape: 'ladder', hardness: 0.3, thin: true, climb: true },
  [B.BAMBOO]:       { name: 'бамбук', tiles: { all: 'bamboo' }, solid: false, opaque: false, plant: true, shape: 'cross', transparent: true, tint: 'grass', hardness: 0.2 },
  [B.FERN]:         { name: 'папоротник', tiles: { all: 'fern' }, solid: false, opaque: false, plant: true, shape: 'cross', transparent: true, tint: 'grass', hardness: 0.05 },
  // Вулканические равнины: магма светится, но остаётся твёрдым блоком
  // (жидкой лавы в этом обновлении нет — отдельная симуляция не нужна).
  [B.BASALT]:       C('базальт', 'basalt', { hardness: 2 }),
  [B.ASH]:          C('вулканический пепел', 'ash', { hardness: 0.5 }),
  [B.MAGMA]:        C('магма', 'magma', { light: 11, emissive: true, hardness: 1.2 }),
  [B.VOLCANIC_BRICKS]: C('вулканический кирпич', 'volcanic_bricks', { hardness: 1.8 }),
  [B.CHARRED_LOG]:  T('обугленное бревно', { top: 'charred_log', side: 'charred_log', bottom: 'charred_log' }, { hardness: 1 }),

  // --- v1.3.1: Hot World ---
  // Лава — второй жидкий блок. Уровни и источники хранятся в тех же массивах
  // чанка, что и у воды: в одной клетке не может быть одновременно двух
  // жидкостей. Светится и проходит через отдельный шейдер/материал.
  [B.LAVA]:         C('лава', 'lava', { solid: false, opaque: false, occluder: false, liquid: true, transparent: true, light: 12, emissive: true }),
  // Компьютер — командный блок с редактором программ. Экран светится слабо,
  // чтобы блок было видно в пещерах и тёмных постройках.
  [B.COMPUTER]:     C('компьютер', 'computer', { light: 6, emissive: true, hardness: 2 }),
};

// Что вода может залить: воздух и растения (в них вода «стоит» и топит ростки).
export const isOpenForWater = (id) => id === B.AIR || isPlant(id);

// Плоский список всех блоков (инвентарь строится из него, по группам).
// DOOR_TOP в инвентаре не нужна: она ставится только вместе с дверью
// (см. placeBlock в main.js), иначе игрок получил бы «висящий» осколок.
export const PLACEABLE = Object.keys(BLOCKS).map(Number)
  .filter((id) => id !== B.AIR && id !== B.DOOR_TOP && id !== B.BED_TOP);

// Хотбар на 9 слотов; h-индекс выходит за 9 — см. hotbar.js (вторая строка).
export const HOTBAR_SIZE = 9;
export const HOTBAR_ITEMS = [
  B.GRASS, B.DIRT, B.STONE, B.COBBLE, B.PLANKS, B.WOOD, B.TORCH, B.GLASS, B.DOOR_OAK,
];

export const isSolid = (id) => !!BLOCKS[id] && BLOCKS[id].solid === true;
export const isOpaque = (id) => !!BLOCKS[id] && BLOCKS[id].opaque === true;
export const isLiquid = (id) => !!BLOCKS[id] && BLOCKS[id].liquid === true;
export const isPlant = (id) => !!BLOCKS[id] && BLOCKS[id].plant === true;
export const isAir = (id) => id === B.AIR;
export const isTransparent = (id) => !!BLOCKS[id] && BLOCKS[id].transparent === true;
// Стекло/лёд: прозрачные, но с плотным видом — отдельный материал и правила граней.
export const isGlass = (id) => !!BLOCKS[id] && BLOCKS[id].glass === true;
// «Закрывает» ли блок соседнюю грань геометрически: только полные кубы.
// Двери, ступени, плиты, фонарь и прочие неполные формы грань не закрывают:
// между ними и соседом остаётся пустота, и грань обязана быть нарисована,
// иначе через неё видна «изнанка мира» (X-Ray). Светильник раньше был
// «opaque и не thin» — он перекрывал грани и резал их без просвета.
export const occludes = (id) => !!BLOCKS[id] && BLOCKS[id].opaque === true && !isThin(id);
// Пропускает ли свет (Voxel-освещение по уровням).
export const lightPasses = (id) => {
  const b = BLOCKS[id];
  if (!b) return true;
  if (b.opaque !== true) return true;
  return b.lightPass === true; // дверь и прочие «тонкие стены»
};
// Блок затеняет vertex-AO вокруг себя: камень, листва, стекло — но не решётка.
export const shades = (id) => !!BLOCKS[id] && (BLOCKS[id].occluder === true || BLOCKS[id].opaque === true);
// Источник света: 0..15.
export const lightOf = (id) => (BLOCKS[id] && BLOCKS[id].light) || 0;

// Твёрдость (секунды «голой рукой», ×2 звучит как камень).
export const hardnessOf = (id) => {
  const b = BLOCKS[id];
  if (!b) return 0;
  return b.hardness ?? 1;
};

// Форма блока: 'cube' по умолчанию.
export const shapeOf = (id) => (BLOCKS[id] && BLOCKS[id].shape) || 'cube';
// Блок «тонкий» (не полный куб): ступени, плиты, панель, забор, лестница, светильник.
export const isThin = (id) => {
  const b = BLOCKS[id];
  if (!b) return false;
  if (b.thin) return true;
  const s = b.shape;
  return s === 'steps' || s === 'slab' || s === 'pane' || s === 'fence' || s === 'ladder' ||
    s === 'lamp' || s === 'torch' || s === 'cross' || s === 'door' || s === 'door_top' ||
    s === 'bed' || s === 'bed_top';
};

// Дверь — обе половины: по ним определяем «это дверь» при постановке/сносе,
// чтобы верхняя половина не оставалась висеть в воздухе.
export const isDoor = (id) => id === B.DOOR_OAK || id === B.DOOR_DARK;
export const isDoorTop = (id) => id === B.DOOR_TOP;

// Кровать — обе половины (ноги и изголовье).
export const isBed = (id) => id === B.BED || id === B.BED_TOP;

// Лестница: на неё лезут (см. Player.climbCheck).
export const isClimbable = (id) => !!BLOCKS[id] && BLOCKS[id].climb === true;

// ---------- ЕДИНАЯ ГЕОМЕТРИЯ БЛОКОВ ----------
// ВСЯ видимая и твёрдая геометрия (мешер, рейкаст, коллизия игрока) берётся
// отсюда. Раньше формы и коллизии расходились между mesher.js/player.js/
// blocks.js — отсюда «невидимые стены» и «торчащие штуки».
// Коробка = [x0,y0,z0,x1,y1,z1] в долях клетки (0..1).
// Направления поворота везде: 0=+X, 1=+Z, 2=−X, 3=−Z (вперёд).
// Сторона стены для настенных: 0=−X, 1=−Z, 2=+X, 3=+Z.
const DIR_FWD = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const DIR_WALL = [[-1, 0], [0, -1], [1, 0], [0, 1]];
export const DIRS_FWD = DIR_FWD;
export const DIRS_WALL = DIR_WALL;

// Дверь: 3/16 толщиной у КРАЯ клетки (как в MC).
// m&3: 0 — закрыта у z=0 (петли у x=0), 3 — закрыта у z=1 (петли у x=1),
//      1 — открыта на 90° внутрь +X (петли у x=0), 2 — открыта внутрь −X (петли у x=1).
export const DOOR_T = 0.1875;
export function doorHitAbox(m) {
  const m3 = m & 3;
  if (m3 === 0) return { lo: [0, 0, 0], hi: [1, 1, DOOR_T] };
  if (m3 === 3) return { lo: [0, 0, 1 - DOOR_T], hi: [1, 1, 1] };
  if (m3 === 1) return { lo: [0, 0, 0], hi: [DOOR_T, 1, 1] };
  return { lo: [1 - DOOR_T, 0, 0], hi: [1, 1, 1] };
}
// Ось/сторона петли для двери (для поворота полотна в мешере).
export function doorHinge(m) {
  const m3 = m & 3;
  if (m3 === 0 || m3 === 1) return { x: 0, z: 0 };
  // Состояния 2 и 3 — одна створка на петле в углу (1, 1):
  // m=3 закрыта вдоль z=1, m=2 открыта вдоль x=1.
  return { x: 1, z: 1 };
}

function lampBoxes(mv) {
  if (mv === 0) return [[0.25, 0, 0.25, 0.75, 0.5, 0.75]];
  const d = DIR_WALL[mv & 3];
  // коробка ½×½×½ прижата к стене: от стены на 0..0.5, y 0.25..0.75
  if (d[0] < 0) return [[0, 0.25, 0.25, 0.5, 0.75, 0.75]];
  if (d[0] > 0) return [[0.5, 0.25, 0.25, 1, 0.75, 0.75]];
  if (d[1] < 0) return [[0.25, 0.25, 0, 0.75, 0.75, 0.5]];
  return [[0.25, 0.25, 0.5, 0.75, 0.75, 1]];
}
function torchBoxes(mv) {
  // mv===0 — напольный факел (4/16 × 10/16 × 4/16, MC: 7..9 по X/Z, 0..10 по Y).
  if (mv === 0) return [[0.4375, 0, 0.4375, 0.5625, 0.625, 0.5625]];
  const d = DIR_WALL[mv & 3];
  if (d[0] < 0) return [[0, 0.5, 0.375, 0.375, 1, 0.625]];
  if (d[0] > 0) return [[0.625, 0.5, 0.375, 1, 1, 0.625]];
  if (d[1] < 0) return [[0.375, 0.5, 0, 0.625, 1, 0.375]];
  return [[0.375, 0.5, 0.625, 0.625, 1, 1]];
}
function bedBoxes() {
  // Матрас занимает всю клетку по X/Z: половины кровати стыкуются без щели.
  // Раньше каждая половина отступала от краёв на 0.02, давая зазор 0.04.
  // Спинка у изголовья добавляется отдельно; боковые грани — доски.
  return [[0, 0, 0, 1, 0.5625, 1]];
}

// Сторона «голова» кровати (направление m) — угол клетки, к которому она
// примыкает; спинка у головы.
function bedFrameBox(shape, mv) {
  // спинка стоит у края головы: для BED_TOP (голова) — край +d, для BED — нет
  const d = DIR_FWD[mv & 3];
  const t = 0.0625, h = 0.875, y0 = 0.5625; // толщина, верх и основание над матрасом
  // локальные координаты края-головы: x или z = 1 при положительном d, 0 при отрицательном
  let b;
  if (d[0] > 0) b = [1 - t, y0, 0, 1, h, 1];
  else if (d[0] < 0) b = [0, y0, 0, t, h, 1];
  else if (d[1] > 0) b = [0, y0, 1 - t, 1, h, 1];
  else b = [0, y0, 0, 1, h, t];
  void shape;
  return b;
}

// Видимые коробки блока (в долях клетки). opts: {neighbor(idAt)} — чтобы
// забор/панель знали о соседях (панель рисуется по осям, см. shape==='pane').
export function shapeBoxes(id, m = 0, opts = {}) {
  const shape = shapeOf(id);
  const mv = m & 7;
  switch (shape) {
    case 'slab':
      return [(mv & 1) ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1]];
    case 'steps': {
      const d = DIR_FWD[mv & 3];
      const half = d[0] > 0 ? [0.5, 0.5, 0, 1, 1, 1]
        : d[0] < 0 ? [0, 0.5, 0, 0.5, 1, 1]
          : d[1] > 0 ? [0, 0.5, 0.5, 1, 1, 1]
            : [0, 0.5, 0, 1, 1, 0.5];
      return [[0, 0, 0, 1, 0.5, 1], half];
    }
    case 'door':
    case 'door_top': {
      const b = doorHitAbox(mv);
      return [[b.lo[0], b.lo[1], b.lo[2], b.hi[0], b.hi[1], b.hi[2]]];
    }
    case 'bed': {
      return bedBoxes();
    }
    case 'bed_top': {
      return [...bedBoxes(), bedFrameBox(shape, mv)];
    }
    case 'pane': {
      // Столбик + тонкое полотно. Одиночная панель — не крошечный столбик
      // 2×2 пикселя, а полноразмерная стеклянная перегородка вдоль X.
      // Если сосед есть по X или Z, полотно тянется по всей этой оси; при
      // соседях по обеим осям получается крест, как у стеклянных панелей MC.
      const T = 0.0625, Y0 = 0.19;
      const nb = (dx, dz) => {
        const v = opts.neighbor ? opts.neighbor(dx, dz) : 0;
        if (v === id) return true;
        const d = BLOCKS[v];
        if (!d) return false;
        if (d.glass === true && shapeOf(v) === 'cube') return true;
        // Как в MC: панель примыкает и к глухим полным блокам (доски, брёвна,
        // камень). Без этого окно в стене дома оставалось поперёк проёма.
        return d.transparent !== true && occludes(v);
      };
      const linkX = nb(1, 0) || nb(-1, 0);
      const linkZ = nb(0, 1) || nb(0, -1);
      const out = [[0.5 - T, 0, 0.5 - T, 0.5 + T, 1, 0.5 + T]];
      if (linkX || !linkZ) {
        out.push([0.5 + T, Y0, 0.5 - T, 1, 1, 0.5 + T]);
        out.push([0, Y0, 0.5 - T, 0.5 - T, 1, 0.5 + T]);
      }
      if (linkZ) {
        out.push([0.5 - T, Y0, 0.5 + T, 0.5 + T, 1, 1]);
        out.push([0.5 - T, Y0, 0, 0.5 + T, 1, 0.5 - T]);
      }
      return out;
    }
    case 'fence': {
      const out = [[0.375, 0, 0.375, 0.625, 1, 0.625]];
      const nb = (dx, dz) => opts.neighbor && opts.neighbor(dx, dz) === id;
      if (nb(1, 0)) { out.push([0.625, 0.4, 0.4375, 1, 0.6, 0.5625], [0.625, 0.7, 0.4375, 1, 0.9, 0.5625]); }
      if (nb(-1, 0)) { out.push([0, 0.4, 0.4375, 0.375, 0.6, 0.5625], [0, 0.7, 0.4375, 0.375, 0.9, 0.5625]); }
      if (nb(0, 1)) { out.push([0.4375, 0.4, 0.625, 0.5625, 0.6, 1], [0.4375, 0.7, 0.625, 0.5625, 0.9, 1]); }
      if (nb(0, -1)) { out.push([0.4375, 0.4, 0, 0.5625, 0.6, 0.375], [0.4375, 0.7, 0, 0.5625, 0.9, 0.375]); }
      return out;
    }
    case 'ladder': {
      // тонкий лист у стены: meta = сторона стены (0=−X, 1=−Z, 2=+X, 3=+Z)
      const T = 0.03125, W = 0.0625;
      const m4 = mv & 3;
      if (m4 === 0) return [[0, 0, W, T, 1, 1 - W]];
      if (m4 === 2) return [[1 - T, 0, W, 1, 1, 1 - W]];
      if (m4 === 1) return [[W, 0, 0, 1 - W, 1, T]];
      return [[W, 0, 1 - T, 1 - W, 1, 1]];
    }
    case 'lamp':
      return lampBoxes(mv);
    case 'torch':
      return torchBoxes(mv);
    default:
      return [[0, 0, 0, 1, 1, 1]];
  }
}

// Коллизия: реальная твёрдая часть блока. Тонкие декорации (цветы, трава,
// лестница, факел) не мешают; панель/забор — по своим коробкам; дверь — по
// полотну (открытая занимает 3/16 по другой оси). Вода не solid-фильтруется
// до вызова (isSolid в player.js).
export function collisionBoxes(id, m = 0, opts = {}) {
  const shape = shapeOf(id);
  if (shape === 'cross' || shape === 'ladder') return [];
  if (shape === 'lamp') return lampBoxes(m & 7);
  if (shape === 'torch') return torchBoxes(m & 7);
  return shapeBoxes(id, m, opts);
}

// Сторона стены, к которой примыкает коробка (для culling граней): возвращает
// массив флагов [−X, +X, −Z, +Z], true если коробка доходит до этой грани.
export function boxTouch(b) {
  const e = 1e-4;
  return {
    nx: b[0] <= e, px: b[3] >= 1 - e,
    ny: b[1] <= e, py: b[4] >= 1 - e,
    nz: b[2] <= e, pz: b[5] >= 1 - e,
  };
}

// Центр видимой части блока — для рейкаста/подсветки/частиц.
export function selectionBox(id, m = 0, opts = {}) {
  const boxes = shapeBoxes(id, m, opts);
  if (!boxes.length) return [0, 0, 0, 1, 1, 1];
  let x0 = 1, y0 = 1, z0 = 1, x1 = 0, y1 = 0, z1 = 0;
  for (const b of boxes) {
    x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); z0 = Math.min(z0, b[2]);
    x1 = Math.max(x1, b[3]); y1 = Math.max(y1, b[4]); z1 = Math.max(z1, b[5]);
  }
  return [x0, y0, z0, x1, y1, z1];
}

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

// Вкладка инвентаря для блока.
export function groupOf(id) {
  if (id === B.GRASS || id === B.DIRT || id === B.SAND || id === B.GRAVEL || id === B.CLAY ||
      id === B.SNOW || id === B.TALL_GRASS || id === B.FLOWER_RED || id === B.FLOWER_YELLOW ||
      id === B.PATH || id === B.LEAVES || id === B.SANDSTONE || id === B.ICE_SPIKES ||
      id === B.JUNGLE_LEAVES || id === B.VINE || id === B.BAMBOO || id === B.FERN ||
      id === B.ASH) return 'nature';
  if (id === B.WOOD || id === B.WOOD_TOP || id === B.PLANKS || id === B.DARK_PLANKS || id === B.LOG_COLUMN ||
      id === B.FENCE_OAK || id === B.LADDER || id === B.STAIRS_PLANKS ||
      id === B.DOOR_OAK || id === B.DOOR_DARK || id === B.BED ||
      id === B.JUNGLE_LOG || id === B.JUNGLE_PLANKS || id === B.CHARRED_LOG) return 'wood';
  if (id === B.GLASS || id === B.ICE || id === B.PANE_GLASS || id === B.GLASS_FRAME ||
      id === B.PACKED_ICE || id === B.BLUE_ICE || id === B.ICE_BRICKS) return 'glass';
  if (id === B.TORCH || id === B.GLOWSTONE || id === B.LAMP || id === B.FURNACE || id === B.WATER ||
      id === B.GRATE || id === B.CRYSTAL || id === B.MAGMA || id === B.LAVA || id === B.COMPUTER) return 'light';
  if (id === B.STAIRS_COBBLE || id === B.STAIRS_STONE_BRICK || id === B.SLAB_STONE || id === B.SLAB_SANDSTONE || id === B.BRICKS) return 'decor';
  return 'stone';
}
