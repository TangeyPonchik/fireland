import * as THREE from 'three';
import { World, CHUNK, HEIGHT, WATER_LEVEL } from './world.js';
import { B, BLOCKS, PLACEABLE, HOTBAR_ITEMS, HOTBAR_SIZE, isSolid, isPlant, isLiquid, iconTile } from './blocks.js';
import { buildAtlas, TILES } from './textures.js';
import { WaterSim } from './water.js';
import { createAtlasTexture, createMaterials, createSky, PostFX } from './materials.js';
import { chunkMeshesFor, disposeChunkMeshes } from './chunkmeshes.js';
import { Player } from './player.js';
import { createMenuUI } from './menu.js';
import { save as saveSettings } from './settings.js';
import {
  createSharedUniforms, createWaterUniforms,
  applyBlockShaders, applyWaterShaders, updateShaders,
} from './shaders.js';

// ---------- Конфиг ----------
const params = new URLSearchParams(location.search);
const SEED = Number(params.get('seed')) || 20260101;
const SAVE_EVERY = 5000;
// Шаг привязки солнца к сетке теней, в текселях карты. Чем больше, тем реже
// пересчитывается shadow map при движении и тем ровнее FPS.
const SHADOW_ANCHOR_TEXELS = 8;

// Изменяемые из настроек (начальные значения = умолчаниям settings.js)
let viewRadius = 6;                  // радиус чанков
let frameBudgetMs = 6;               // сколько мс на построение чанков за кадр
let fogMultiplier = 1;               // множитель плотности тумана
let showItemNameEnabled = true;
// Симуляция воды: шагов в секунду (настройки «Вода и свет»)
let waterSpeed = 4;

// ---------- Палитра биомов для оттенков ----------
const biomeTints = {
  plains:    { grass: 0x77b84a, leaves: 0x3f8b2f },
  forest:    { grass: 0x5f9e38, leaves: 0x2f7a26 },
  beach:     { grass: 0x8fbf5a, leaves: 0x4e8f3a },
  desert:    { grass: 0xbba94f, leaves: 0x6e7f3a },
  snow:      { grass: 0x9fc4b0, leaves: 0x5f8f7f },
  mountains: { grass: 0x7c9f5e, leaves: 0x3e7a44 },
};

// ---------- Рендерер ----------
// antialias включается только если позволяет настройка (см. ниже):
// MSAA стоит дорого на больших разрешениях, а постобработка его и так сглаживает.
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
// PCFSoftShadowMap делает 16 выборок текстуры на пиксель — это дорого.
// PCFShadowMap даёт 9 выборок при почти том же виде: мягкие края сохраняются.
renderer.shadowMap.type = THREE.PCFShadowMap;
// Самая большая экономия: затенённая сцена пересчитывается не каждый кадр,
// а только когда сдвинулось солнце или изменилась геометрия.
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;
document.body.appendChild(renderer.domElement);

// ---------- Сцена ----------
const scene = new THREE.Scene();
// Цвет тумана = цвет нижней части неба (см. uBottom в materials.js).
// Держим его в одном месте, чтобы горизонт не «отклеивался» от неба.
const SKY_FOG_COLOR = new THREE.Color(0xcfe8f8);
scene.fog = new THREE.FogExp2(SKY_FOG_COLOR.getHex(), 0.0075);

const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.08, 700);

// Свет
// Суммарная интенсивность ≈ 5.9 (было 8.1): при экспозиции 1.18 и HDR-таргете
// это оставляет запас до клипа по всему диапазону, а тени AO остаются читаемыми.
const hemi = new THREE.HemisphereLight(0xdff0ff, 0x6a7a5a, 2.2);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xfff2d8, 2.6);
sun.position.set(80, 140, 60);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera;
sc.near = 1; sc.far = 320;
// Камера теней «подгоняется» в applySettings (shadowRadius). Начальные значения
// обязаны совпадать с def из settings.js, иначе до первого применения настроек
// тени светили в пустоту.
sc.left = -40; sc.right = 40; sc.top = 40; sc.bottom = -40;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.035;
scene.add(sun);
scene.add(sun.target);

const ambient = new THREE.AmbientLight(0xffffff, 0.7);
scene.add(ambient);

// Небо
const sky = createSky();
scene.add(sky);

// ---------- Атлас и материалы ----------
const atlas = buildAtlas();
const atlasTexture = createAtlasTexture(atlas);
const materials = createMaterials(atlasTexture);

// ---------- Шейдеры ----------
// Воздушная перспектива + контурный свет на всех твёрдых блоках,
// волны и блики на воде. Uniform'ы общие: меняем один объект — меняется всё.
const shaderUniforms = createSharedUniforms(THREE);
shaderUniforms.uAerialFar.value = viewRadius * 16 * 1.6; // дальность тумана от viewDistance
const waterUniforms = createWaterUniforms(THREE);
applyBlockShaders(materials.opaque, shaderUniforms);
applyBlockShaders(materials.plants, shaderUniforms);
applyBlockShaders(materials.glass, shaderUniforms);
applyWaterShaders(materials.water, shaderUniforms, waterUniforms);

// ---------- Мир и игрок ----------
const world = new World(SEED);
const loadedEdits = world.loadEdits();
if (world.droppedEdits) console.warn(`Carbocraft: отброшено ${world.droppedEdits} битых правок мира`);
const player = new Player(world, camera);
// Симуляция воды: уровни, растекание, высыхание
const waterSim = new WaterSim(world);

const post = new PostFX(renderer);

// ---------- Хотбар и инвентарь ----------
const hotbarEl = document.getElementById('hotbar');
const invGrid = document.getElementById('inv-grid');
const invEl = document.getElementById('inventory');
const pauseEl = document.getElementById('pause');
const statsEl = document.getElementById('stats');
const itemNameEl = document.getElementById('item-name');

let inventoryOpen = false;

// Иконки блоков: вырезаем тайл из атласа в canvas для <img>
const iconCache = new Map();
function iconUrl(id) {
  if (iconCache.has(id)) return iconCache.get(id);
  const name = iconTile(id);
  if (!name) return '';
  const c = atlas.coords[name];
  if (!c) return '';
  const T = atlas.tile || 16;
  // В атласе у каждого тайла есть поля PAD — берём именно внутренние 16×16,
  // иначе в иконку попадала бы рамка повторов.
  const cell = atlas.cell || T;
  const pad = atlas.pad || 0;
  const sx = c.gx * cell + pad;
  const sy = c.gy * cell + pad;
  const canvas = document.createElement('canvas');
  canvas.width = 32; canvas.height = 32;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(atlas.canvas, sx, sy, T, T, 0, 0, 32, 32);
  const url = canvas.toDataURL();
  iconCache.set(id, url);
  return url;
}

function buildHotbar() {
  hotbarEl.innerHTML = '';
  hotbarSlots.forEach((id, i) => {
    const slot = document.createElement('div');
    slot.className = 'slot' + (i === activeSlot ? ' active' : '');
    slot.title = BLOCKS[id].name;

    const num = document.createElement('div');
    num.className = 'num';
    num.textContent = i + 1;
    slot.appendChild(num);

    const img = document.createElement('img');
    img.src = iconUrl(id);
    img.alt = BLOCKS[id].name;
    slot.appendChild(img);

    // Клик — выбрать слот; отпускание перетаскиваемого блока — положить его сюда.
    // Раньше на слоте висели И click, И mouseup, и при броске блока оба
    // вызывали assignSlot: слот переписывался дважды, а document-обработчик
    // mouseup срабатывал раньше и вообще отменял бросок. Теперь бросок
    // обрабатывается только в mouseup, причём с stopPropagation.
    slot.addEventListener('mouseup', (e) => {
      if (dragBlockId !== null) {
        e.stopPropagation();
        assignSlot(i);
      }
    });
    slot.addEventListener('click', (e) => {
      e.stopPropagation();
      if (dragBlockId === null) selectSlot(i);
    });

    hotbarEl.appendChild(slot);
  });
}

let itemNameTimer = 0;
function showItemName() {
  if (!showItemNameEnabled) return;
  const name = BLOCKS[selectedBlockId()].name;
  itemNameEl.textContent = name;
  itemNameEl.classList.add('show');
  clearTimeout(itemNameTimer);
  itemNameTimer = setTimeout(() => itemNameEl.classList.remove('show'), 1400);
}

// Текущий блок — это содержимое активного слота хотбара, а не позиция в PLACEABLE.
function selectedBlockId() {
  return hotbarSlots[activeSlot] ?? HOTBAR_ITEMS[0];
}

// Выбрать слот по номеру (цифры 1-9, колесо мыши)
function setHotbar(i) {
  const n = ((i % HOTBAR_SIZE) + HOTBAR_SIZE) % HOTBAR_SIZE;
  activeSlot = n;
  buildHotbar();
  buildInventory();
  showItemName();
}

// ---------- Хотбар как набор слотов ----------
// Каждый из 9 слотов хранит свой id блока. Можно перетащить любой блок
// из инвентаря в конкретный слот — как в Minecraft.
const hotbarSlots = HOTBAR_ITEMS.slice();
let dragBlockId = null;      // блок, который «в курсоре» при перетаскивании
let activeSlot = 0;          // индекс выбранного слота (0..8)

// Иконка блока, которая следует за курсором при перетаскивании
const dragGhost = document.createElement('div');
dragGhost.id = 'drag-ghost';
dragGhost.style.display = 'none';
document.body.appendChild(dragGhost);

function moveGhost(x, y) {
  dragGhost.style.left = (x - 20) + 'px';
  dragGhost.style.top = (y - 20) + 'px';
}

function startDrag(id, ev) {
  dragBlockId = id;
  dragGhost.innerHTML = '';
  const img = document.createElement('img');
  img.src = iconUrl(id);
  dragGhost.appendChild(img);
  dragGhost.style.display = 'block';
  moveGhost(ev.clientX, ev.clientY);
}

function endDrag() {
  dragBlockId = null;
  dragGhost.style.display = 'none';
}

document.addEventListener('mousemove', (e) => {
  if (dragBlockId !== null) moveGhost(e.clientX, e.clientY);
});

// Положить перетаскиваемый блок в слот
function assignSlot(slotIndex) {
  if (dragBlockId === null || slotIndex < 0 || slotIndex >= HOTBAR_SIZE) return;
  hotbarSlots[slotIndex] = dragBlockId;
  activeSlot = slotIndex;
  endDrag();
  buildHotbar();
  buildInventory();
  showItemName();
}

// Клик по слоту хотбара — выбрать его
function selectSlot(slotIndex) {
  if (slotIndex < 0 || slotIndex >= HOTBAR_SIZE) return;
  activeSlot = slotIndex;
  buildHotbar();
  buildInventory();
  showItemName();
}

function buildInventory() {
  invGrid.innerHTML = '';
  PLACEABLE.forEach((id, i) => {
    const cell = document.createElement('div');
    const inSlider = hotbarSlots.indexOf(id);
    cell.className = 'inv-cell' + (inSlider >= 0 ? ' in-hotbar' : '');

    const img = document.createElement('img');
    img.src = iconUrl(id);
    img.alt = BLOCKS[id].name;
    cell.appendChild(img);

    const tip = document.createElement('div');
    tip.className = 'inv-tip';
    tip.textContent = BLOCKS[id].name;
    cell.appendChild(tip);

    // Клик по блоку берёт его «в курсор»; дальше отпускаешь над слотом хотбара.
    // Двойной клик — быстро положить в активный слот.
    cell.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      startDrag(id, e);
    });
    cell.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      // Раньше здесь вызывался assignSlot(activeSlot) ДО того, как dblclick
      // вообще мог случиться: первый mousedown уже начинал «перетаскивание»,
      // и к моменту dblclick dragBlockId был сброшен — двойной клик не работал.
      // Теперь блок кладём напрямую.
      endDrag();
      hotbarSlots[activeSlot] = id;
      buildHotbar();
      buildInventory();
      showItemName();
    });

    invGrid.appendChild(cell);
  });
}

function showInventory() {
  inventoryOpen = true;
  buildInventory();
  invEl.classList.remove('hidden');
  // Поднимаем хотбар над инвентарём: туда кладут блоки перетаскиванием
  document.body.classList.add('inv-open');
  player.releaseWithoutPause();
  player.uiOpen = true;
  player.keys.clear();
}

function hideInventory() {
  inventoryOpen = false;
  invEl.classList.add('hidden');
  document.body.classList.remove('inv-open');
  player.uiOpen = false;
  endDrag();
  if (!document.pointerLockElement) {
    try { player.lock(); } catch (e) {}
  }
}

// Отпускание мыши где угодно вне слота — отменяет перетаскивание.
// Обработчик висит на document, поэтому в фазе ПЕРЕХВАТА (capture): слот
// хотбара должен успеть получить свой mouseup первым.
document.addEventListener('mouseup', (e) => {
  if (dragBlockId !== null && !(e.target && e.target.closest && e.target.closest('.slot'))) endDrag();
});
document.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && dragBlockId !== null) endDrag();
});

// Esc внутри инвентаря закрывает инвентарь
invEl.addEventListener('click', (e) => { if (e.target === invEl) hideInventory(); });

// ---------- Чанки ----------
const chunkQueue = [];

function updateQueue() {
  const pcx = Math.floor(player.pos.x / CHUNK);
  const pcz = Math.floor(player.pos.z / CHUNK);

  // Кольцо +1 чанк сверх видимого радиуса: чанк на краю держит грани от
  // соседа за собой. Без этого сосед никогда не генерировался, грань не
  // рисовалась (см. neighborReady в mesher.js) — и на краю оставались
  // дыры в пустоту.
  const genRadius = viewRadius + 1;

  const wanted = [];
  for (let dz = -genRadius; dz <= genRadius; dz++) {
    for (let dx = -genRadius; dx <= genRadius; dx++) {
      const d2 = dx * dx + dz * dz;
      if (d2 > (genRadius + 0.5) * (genRadius + 0.5)) continue;
      const cx = pcx + dx, cz = pcz + dz;
      // Чанк уже здесь: он точно сгенерирован
      if (world.getChunk(cx, cz)) continue;
      // Очередь перестраивается каждый кадр — просто проверять наличие
      // недостаточно: чанк, помеченный dirty из-за неполных соседей, исчезает
      // из очереди, но уже лежит в world.chunks и в пересборку не попадает,
      // а ставить его некуда. Поэтому смотрим на очередь как на множество без
      // повторов: приоритет — по расстоянию, ближние первыми.
      wanted.push({ cx, cz, d2 });
    }
  }
  wanted.sort((a, b) => a.d2 - b.d2);
  chunkQueue.length = 0;
  for (let i = 0; i < wanted.length; i++) chunkQueue.push(wanted[i]);

  // Выгрузка далёких. Правки — нет: они нужны, чтобы мир восстановился
  // при возвращении. Раньше выгружается любая правка — а это диск и
  // лаг при быстром полёте. Ключ правок работает по локальным координатам,
  // так что при перегенерации они применяются снова.
  for (const [, chunk] of world.chunks) {
    const dx = chunk.cx - pcx, dz = chunk.cz - pcz;
    if (dx * dx + dz * dz > (genRadius + 2.5) * (genRadius + 2.5)) {
      disposeChunkMeshes(scene, chunk);
      world.removeChunk(chunk.cx, chunk.cz);
    }
  }
}

// Бюджет по ВРЕМЕНИ, а не по количеству чанков: меш одного чанка занимает
// 10-30 мс, и «2 чанка за кадр» давали рывки до 100 мс. Теперь строим,
// пока не вышли за frameBudgetMs — кадр остаётся ровным.
//
// Но проверять бюджет ДО начала чанка недостаточно: один чанк бывает дороже
// всего бюджета (пещеры, много растений), и кадр всё равно проваливался.
// Поэтому есть ещё два ограничителя:
//   MESH_MAX_PER_FRAME — сколько чанков максимум за кадр (сглаживает всплески);
//   MESH_BACKLOG — если очередь длиннее, бюджет кадра растёт: иначе на быстром
//   полёте чанки не успевают и мир «догоняет» игрока.
const MESH_MAX_PER_FRAME = 2;
const MESH_BACKLOG = 24;
const MESH_BACKLOG_BUDGET = 12; // мс, когда очередь разрослась
// Среднее время построения одного меша — для HUD и настройки «Время на чанки»
let meshMsAvg = 0;

function processQueue() {
  const t0 = performance.now();
  let changed = false;

  // Бюджет кадра: базовый из настроек + растяжение при большом дефиците чанков.
  const budget = chunkQueue.length > MESH_BACKLOG
    ? Math.max(frameBudgetMs, MESH_BACKLOG_BUDGET)
    : frameBudgetMs;
  // Средняя цена чанка в этом кадре: если предыдущий чанк уже съел бюджет,
  // следующий не начинаем — но хотя бы один чанк за кадр всегда даём.
  let built = 0;
  const canBuild = () => built < MESH_MAX_PER_FRAME && performance.now() - t0 < budget;
  const measure = (ms) => {
    // Скользящее среднее по последнему чанку — для HUD/диагностики.
    meshMsAvg = meshMsAvg === 0 ? ms : meshMsAvg * 0.8 + ms * 0.2;
  };

  // Снимаем с очереди до тех пор, пока укладываемся в бюджет.
  // shift() из массива — O(n) на каждый вызов; очередь перестраивается
  // каждый кадр, поэтому копим «сколько сняли» и режем один раз в конце.
  let take = 0;
  while (take < chunkQueue.length && canBuild()) {
    const { cx, cz } = chunkQueue[take++];
    if (world.getChunk(cx, cz)) continue;
    const ct0 = performance.now();
    const c = world.ensureChunk(cx, cz);
    chunkMeshesFor(scene, world, c, materials, atlas, biomeTints);
    measure(performance.now() - ct0);
    built++;
    changed = true;
  }
  if (take) chunkQueue.splice(0, take);

  // Перегенерация изменённых чанков — тоже в рамках остатка бюджета.
  // Чанк, помеченный из-за отсутствия соседей, пересобираем ТОЛЬКО когда
  // все четыре соседа уже есть. И ТОЛЬКО в пределах видимого радиуса:
  // далёкие dirty-чанки (и правки в них) ждут следующего visit'а.
  for (const [, c] of world.chunks) {
    if (!c.dirty) continue;
    if (!canBuild()) break;
    const ddx = c.cx - Math.floor(player.pos.x / CHUNK);
    const ddz = c.cz - Math.floor(player.pos.z / CHUNK);
    if (ddx * ddx + ddz * ddz > (viewRadius + 2) * (viewRadius + 2)) continue;
    const nReady =
      !!world.getChunk(c.cx + 1, c.cz) && !!world.getChunk(c.cx - 1, c.cz) &&
      !!world.getChunk(c.cx, c.cz + 1) && !!world.getChunk(c.cx, c.cz - 1);
    if (!nReady) continue;
    const ct0 = performance.now();
    chunkMeshesFor(scene, world, c, materials, atlas, biomeTints);
    measure(performance.now() - ct0);
    built++;
    changed = true;
  }

  // Геометрия изменилась — тени нужно пересчитать (autoUpdate выключен).
  // Тени пересчитываются один раз в кадр, а не на каждый изменённый чанк.
  if (changed) renderer.shadowMap.needsUpdate = true;
  return built;
}

// ---------- Рейкаст ----------
function raycast(maxDist = 6.5) {
  // Без мутации сглаживания глаза (см. eyePositionSteady) и без новых
  // THREE.Vector3 на каждый вызов: луч строится каждый кадр.
  const origin = player.eyePositionSteady();
  const dir = player.lookDirection();

  let x = Math.floor(origin.x), y = Math.floor(origin.y), z = Math.floor(origin.z);
  const sx = Math.sign(dir.x), sy = Math.sign(dir.y), sz = Math.sign(dir.z);
  const dX = sx !== 0 ? Math.abs(1 / dir.x) : Infinity;
  const dY = sy !== 0 ? Math.abs(1 / dir.y) : Infinity;
  const dZ = sz !== 0 ? Math.abs(1 / dir.z) : Infinity;

  const bound = (p, s) => s > 0 ? Math.floor(p) + 1 - p : (s < 0 ? p - Math.floor(p) : Infinity);
  let tX = dX * bound(origin.x, sx);
  let tY = dY * bound(origin.y, sy);
  let tZ = dZ * bound(origin.z, sz);

  let face = null, t = 0;

  for (let i = 0; i < 256; i++) {
    const id = world.blockAt(x, y, z);
    // Вода не является «целью» прицела: сквозь неё видно дно, иначе нельзя
    // сломать блок под водой.
    if (id !== B.AIR && !isLiquid(id)) {
      // point без clone-вектора и без матриц: только для HUD/частиц
      return { x, y, z, id, face, px: origin.x + dir.x * t, py: origin.y + dir.y * t, pz: origin.z + dir.z * t };
    }
    if (tX < tY && tX < tZ) { x += sx; t = tX; tX += dX; face = [-sx, 0, 0]; }
    else if (tY < tZ) { y += sy; t = tY; tY += dY; face = [0, -sy, 0]; }
    else { z += sz; t = tZ; tZ += dZ; face = [0, 0, -sz]; }
    if (t > maxDist) break;
  }
  return null;
}

// Подсветка выбранного блока — рамка в стиле Minecraft
const highlight = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004)),
  new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.55, depthTest: true })
);
highlight.visible = false;
scene.add(highlight);

// ---------- Взаимодействие ----------
// Ставим блок в (x,y,z) с учётом правил воды: вода из инвентаря — это источник,
// всё остальное вытесняет воду и будит симуляцию.
function setBlockAndWake(x, y, z, id) {
  if (y < 0 || y >= HEIGHT) return false;
  if (id === B.WATER) {
    waterSim.placeSource(x, y, z);
  } else {
    if (!world.setBlock(x, y, z, id)) return false;
    // Блок мог перекрыть путь воде — соседям нужно проснуться
    waterSim.wake(x, y, z);
  }
  renderer.shadowMap.needsUpdate = true;
  return true;
}

function breakBlock() {
  const hit = raycast();
  if (!hit) return;
  if (hit.id === B.BEDROCK) return;
  // Воду нельзя «сломать» в воздух — так она бы пропадала насовсем и берег
  // неприятно осыхал. Пока вместо этого блок заменяется на воздух, и текущая
  // вода рядом тут же заполняет дыру: это выглядит как тоннель в воде.
  world.setBlock(hit.x, hit.y, hit.z, B.AIR);
  waterSim.wake(hit.x, hit.y, hit.z);
  // Свет мог измениться (убрали или закрыли источник) — соседние чанки
  // должны пересветиться, иначе факел «светит» из старого места.
  world.markDirtyAround(hit.x, hit.y, hit.z);
  renderer.shadowMap.needsUpdate = true;
}

function placeBlock() {
  const hit = raycast();
  if (!hit || !hit.face) return;
  const x = hit.x + hit.face[0], y = hit.y + hit.face[1], z = hit.z + hit.face[2];
  if (y < 0 || y >= HEIGHT) return;

  const p = player.pos;
  const overlapX = x + 1 > p.x - 0.3 && x < p.x + 0.3;
  const overlapZ = z + 1 > p.z - 0.3 && z < p.z + 0.3;
  const overlapY = y + 1 > p.y && y < p.y + player.bodyHeight;
  if (overlapX && overlapY && overlapZ) return;

  const id = selectedBlockId();
  const target = world.blockAt(x, y, z);
  // Растения и вода вытесняются любым блоком; в твёрдый блок не ставим.
  if (target !== B.AIR && !isPlant(target) && !isLiquid(target)) return;

  // Факел в воздухе не держится — только на твёрдой опоре снизу.
  if (id === B.TORCH && !isSolid(world.blockAt(x, y - 1, z))) return;

  const prev = target;
  if (!setBlockAndWake(x, y, z, id)) return;
  // Свет мог измениться у соседей: заблокировали или открыли путь свету
  if (prev !== id) world.markDirtyAround(x, y, z);
}

let mouseHold = null;
let lastButton = 0;
renderer.domElement.addEventListener('mousedown', (e) => {
  if (!player.enabled || inventoryOpen) return;
  if (e.button === 0) { breakBlock(); mouseHold = 0; lastButton = 0; }
  if (e.button === 2) { placeBlock(); mouseHold = 0; lastButton = 2; }
});
window.addEventListener('mouseup', () => { mouseHold = null; });
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());

// Клавиши
window.addEventListener('keydown', (e) => {
  if (!player.enabled || player.lockedOut) return;

  if (e.code === 'KeyE') {
    e.preventDefault();
    if (inventoryOpen) hideInventory();
    else if (worldStarted) showInventory(); // до старта мира инвентарь не нужен
    return;
  }

  if (e.code === 'Escape') return; // обрабатывается отдельным обработчиком паузы

  if (inventoryOpen) return;

  if (e.code.startsWith('Digit')) {
    const n = Number(e.code.slice(5));
    if (n >= 1 && n <= HOTBAR_SIZE) setHotbar(n - 1);
  }
});

player.onHotbarStep = (dir) => {
  if (inventoryOpen || !player.enabled || player.paused) return;
  // Шагаем от активного слота по кругу. Раньше позиция бралась из HOTBAR_ITEMS,
  // и если в слоте лежал строительный блок, которого там нет, indexOf давал -1
  // и колесо сбрасывало выбор на первый слот.
  setHotbar(activeSlot + dir);
};

// ---------- Меню / пауза ----------
const btnResume = document.getElementById('btn-resume');
const btnSave = document.getElementById('btn-save');
const btnRestart = document.getElementById('btn-restart');
const loadingEl = document.getElementById('loading');
const ldMsg = document.getElementById('ld-msg');
const ldBar = document.getElementById('ld-bar');
const ldPct = document.getElementById('ld-pct');

function setLoadProgress(frac, text) {
  const p = Math.max(0, Math.min(1, frac));
  if (ldMsg && text) ldMsg.textContent = text;
  if (ldBar) ldBar.style.width = (p * 100).toFixed(1) + '%';
  if (ldPct) ldPct.textContent = Math.round(p * 100) + '%';
}

// Захват мыши: меню уже спрятано, клик приходит на канвас, браузер
// считает это пользовательским жестом — pointer lock должен сработать.
function startPlaying() {
  pauseEl.classList.add('hidden');
  player.paused = false;
  player.uiOpen = false;
  player.lockedOut = false;
  player.enabled = true;          // управление работает и без захвата
  if (!player.dom) player.attach(renderer.domElement);
  player.tryLock();               // пробуем захватить мышь
  player.setCursorHidden(true);
  // Повторная попытка на следующем кадре — после того как меню гарантированно скрыто
  requestAnimationFrame(() => { player.enabled = true; player.tryLock(); });
}

btnResume.addEventListener('click', startPlaying);

// Мышь не захватилась или отпущена — показываем подсказку, но играем дальше
player.onLockChange = (locked) => {
  player.setCursorHidden(locked || player.rawFallback);
  const hint = document.getElementById('lock-hint');
  if (!hint) return;
  if (locked) {
    // Захват вернулся — подсказка больше не нужна
    hint.classList.add('hidden');
    clearTimeout(hint._t);
    return;
  }
  // Пока идёт повторная попытка захвата (следующий кадр), не мечемся с текстом:
  // показываем подсказку только если захвата так и нет.
  clearTimeout(hint._t);
  hint._t = setTimeout(() => {
    if (document.pointerLockElement === renderer.domElement) return;
    hint.textContent = player.rawFallback
      ? 'Мышь не захвачена браузером — обзор работает мышью без захвата. Esc — пауза.'
      : 'Кликните по игре, чтобы вернуть захват мыши';
    hint.classList.remove('hidden');
    clearTimeout(hint._tHide);
    hint._tHide = setTimeout(() => hint.classList.add('hidden'), 4000);
  }, 120);
};

btnSave.addEventListener('click', () => {
  const ok = world.saveEdits();
  btnSave.textContent = ok ? 'Сохранено ✓' : 'Ошибка сохранения';
  setTimeout(() => { btnSave.textContent = 'Сохранить мир'; }, 1500);
  // Настройки сохранялись только с задержкой 250 мс после последнего
  // изменения ползунка, а при закрытии вкладки — не сохранялись вовсе.
  // Здесь же — вторая точка сохранения: и игрок получает ощутимое «всё сохранено».
  saveSettings(ui.values());
});

btnRestart.addEventListener('click', () => {
  localStorage.removeItem(`carbocraft2:edits:${SEED}`);
  location.href = location.pathname + '?seed=' + Math.floor(Math.random() * 1e9);
});

// Пауза по Esc (иначе браузер отпускает мышь и игра продолжалась бы вслепую).
// Пока мир не запущен — пауза не нужна, главное меню и так на экране.
// Если открыт экран настроек/«Об игре», Esc закрывает его (см. menu.js), и
// пауза не всплывает: раньше один Esc и закрывал настройки, и ставил паузу,
// после которой ничего не говорило о том, как вернуть управление.
document.addEventListener('keydown', (e) => {
  if (e.code !== 'Escape') return;
  if (!worldStarted) return;
  if (debugOverlayOpen()) return;
  if (inventoryOpen) { hideInventory(); return; }
  // Экран настроек/«Об игре», открытый из паузы, сам вернёт управление
  pauseEl.classList.remove('hidden');
  player.enabled = false;
  player.paused = true;
  player.keys.clear();
  player.setCursorHidden(false);
  if (document.pointerLockElement) document.exitPointerLock();
});

// Открыт ли экран меню поверх игры (настройки/«Об игре»)
function debugOverlayOpen() {
  for (const id of ['settings', 'about']) {
    const el = document.getElementById(id);
    if (el && !el.classList.contains('hidden')) return true;
  }
  return false;
}

// ---------- Спавн ----------
function findSpawn() {
  for (let r = 0; r < 40; r += 2) {
    for (let a = 0; a < Math.PI * 2; a += 0.4) {
      const x = Math.floor(Math.cos(a) * r * 4);
      const z = Math.floor(Math.sin(a) * r * 4);
      const h = world.continentAt(x, z);
      if (h > WATER_LEVEL + 2 && h < HEIGHT - 20) return { x, z, h };
    }
  }
  return { x: 0, z: 0, h: world.continentAt(0, 0) };
}

// ---------- Старт ----------
// Мир строится по нажатию «Играть», а не при загрузке страницы.
// Генерация идёт порциями по кадрам, чтобы браузер не замерзал:
// 113 чанков разом блокировали главный поток на секунды.
// Объявлены ДО обработчиков клавиш выше: те читают worldStarted, а let-
// объявление ниже попадает в TDZ и роняет обработчик, если строка не успела
// выполниться.
let worldStarted = false;
let starting = false;

// Дать браузеру перерисовать кадр (и обновить прогресс) перед следующей порцией.
// ВАЖНО: именно setTimeout, а не requestAnimationFrame — rAF не вызывает колбэк,
// если вкладка неактивна или на экране тяжёлый оверлей, и await повис бы навсегда.
const yieldFrame = () => new Promise((res) => setTimeout(res, 0));

async function boot(onProgress) {
  const spawn = findSpawn();
  player.setPosition(spawn.x + 0.5, spawn.h + 2.2, spawn.z + 0.5);
  player.yaw = Math.PI * 0.3;
  player.pitch = -0.12;

  // Генерируем чанки стартового радиуса порциями
  updateQueue();
  const targets = chunkQueue.slice();
  const total = targets.length;
  let done = 0;
  for (const { cx, cz } of targets) {
    world.ensureChunk(cx, cz);
    done++;
    // порции мелкие: один чанк ~10 мс, чтобы прогресс-бар реально двигался
    if (done % 4 === 0) {
      // total может быть 0 (чанки уже в памяти) — иначе на прогресс-бар уходит NaN
      onProgress?.(total ? done / total * 0.7 : 0, `Генерация рельефа… ${done}/${total}`);
      await yieldFrame();
    }
  }

  // Последний чанк, если число не кратно 4: без этого прогресс мог застрять
  // на 69% — и мир «внезапно» готов, без промежуточного кадра.
  if (total && done % 4 !== 0) {
    onProgress?.(0.7, `Генерация рельефа… ${done}/${total}`);
    await yieldFrame();
  }

  updateQueue();

  // Меши ближних чанков — тоже порциями. Все меши строятся ТОЛЬКО теперь:
  // раньше рендер уже работал, пока генерировались чанки, и у чанков без
  // меша вместо геометрии был вакуум. Здесь же достаточно мешить ближнее
  // кольцо — остальное processQueue доберёт по бюджету кадра.
  const near = chunkQueue.slice(0, 20);
  let built = 0;
  for (const { cx, cz } of near) {
    const c = world.getChunk(cx, cz);
    if (!c) continue;
    chunkMeshesFor(scene, world, c, materials, atlas, biomeTints);
    built++;
    if (near.length) {
      onProgress?.(0.7 + built / near.length * 0.28, `Построение геометрии… ${built}/${near.length}`);
    }
    await yieldFrame();
  }

  // Поставить игрока на твёрдую поверхность (не в блок и не в воду)
  let y = Math.min(spawn.h + 1, HEIGHT - 3);
  for (let tryY = y; tryY < HEIGHT - 3; tryY++) {
    const below = world.blockAt(spawn.x, tryY - 1, spawn.z);
    const here = world.blockAt(spawn.x, tryY, spawn.z);
    const above = world.blockAt(spawn.x, tryY + 1, spawn.z);
    if (isSolid(below) && !isSolid(here) && !isSolid(above)) { y = tryY; break; }
  }
  player.setPosition(spawn.x + 0.5, y + 0.2, spawn.z + 0.5);
  player.update(0.016); // применить камеру сразу

  buildHotbar();
  buildInventory();
  starting = false;
  worldStarted = true;
}

// ---------- Цикл ----------
const clock = new THREE.Clock();
let acc = 0, frames = 0, fps = 0;
let saveTimer = 0, lastSaveOk = true;
let lastHit = null;
// Аккумулятор воды: симуляция идёт с частотой waterSpeed шагов в секунду,
// а не каждый кадр — заливка BFS на 10+ блоков каждый кадр съела бы FPS.
let waterAcc = 0;
// Сколько миллисекунд кадра разрешено симуляции воды. Один проход tick()
// обрабатывает до 400 блоков и у больших разливов занимал десятки мс —
// это и были рывки при постановке воды.
const WATER_TICK_BUDGET_MS = 2;
// Данные геометрии изменились в этом кадре (вода) — тень пересчитываем один раз
let waterChangedThisFrame = false;
let lastHudText = '';
// Последняя позиция «якоря» теней: тени пересчитываются только при сдвиге
const shadowSunAnchor = { x: NaN, y: NaN, z: NaN };

function frame() {
  const dt = Math.min(clock.getDelta(), 0.1);
  const t = clock.elapsedTime;

  // До нажатия «Играть» мир не генерируем: показываем только небо в главном меню.
  if (!worldStarted) {
    sky.position.copy(camera.position);
    sky.material.uniforms.uTime.value = t;
    post.render(scene, camera, t);
    requestAnimationFrame(frame);
    return;
  }

  player.update(dt);
  updateQueue();
  processQueue();

  // ---- Вода: порция симуляции по расписанию (не каждый кадр) ----
  // Бюджет по времени, а не «полный проход»: если вода пролезла по 400 блоков,
  // проход растягивается на несколько кадров, и кадр не проваливается.
  if (waterSim.enabled !== false) {
    waterAcc += dt;
    if (waterAcc >= 1 / waterSpeed) {
      waterAcc = 0;
      const t0 = performance.now();
      let n = 0;
      for (let pass = 0; pass < 4 && performance.now() - t0 < WATER_TICK_BUDGET_MS; pass++) {
        n += waterSim.tick(player.pos);
        if (!waterSim.active.size) break;
      }
      if (n) {
        // Изменения воды пересобираем чанками в обычном бюджете кадра;
        // флаг dirty ставит world.setBlock внутри симуляции.
        // Тень пересчитываем НЕ здесь: ниже есть не более одного пересчёта
        // на кадр для всех изменений.
        waterChangedThisFrame = true;
      }
    }
  }

  // Динамический shot нужен только для подсветки и «удержания» мыши:
  // считаем его раз в кадр и ТОЛЬКО когда реально нужно.
  const wantShot = player.enabled && !inventoryOpen && !player.paused;
  const hit = wantShot ? raycast() : null;
  lastHit = hit;
  if (hit) {
    highlight.visible = true;
    highlight.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
  } else highlight.visible = false;

  // Удержание мыши: повторное действие с интервалом. Хит берём свежий,
  // а не кадровой давности: иначе удержание «промахивалось» мимо блока.
  if (mouseHold !== null && wantShot) {
    mouseHold += dt;
    if (mouseHold > 0.2) {
      mouseHold = 0;
      if (lastButton === 0) breakBlock(); else placeBlock();
    }
  }

  // Солнце следует за игроком. Обновляем карту теней только при сдвиге, но
  // якорь привязываем к ТЕКСЕЛЮ карты теней, а не к грубой сетке 4 блока:
  // иначе при переходе границы тень прыгает на несколько блоков и «мерцает»
  // относительно геометрии.
  const shadowWorldSize = sun.shadow.camera.right * 2;
  // Шаг привязки — 8 текселей (2 блока при карте 2048 и ширине 80). Мельче
  // нельзя: привязка к 1 текселю пересчитывала тень почти каждый кадр, и
  // shadow map на 2048² съедала половину кадра на каждом шаге.
  const texelSize = shadowWorldSize / Math.max(1, sun.shadow.mapSize.x);
  const snapStep = texelSize * SHADOW_ANCHOR_TEXELS;
  const snap = (v) => Math.round(v / snapStep) * snapStep;
  const anchorX = snap(player.pos.x);
  const anchorZ = snap(player.pos.z);
  if (anchorX !== shadowSunAnchor.x || anchorZ !== shadowSunAnchor.z
      || Math.abs(player.pos.y - shadowSunAnchor.y) > 4) {
    shadowSunAnchor.x = anchorX;
    shadowSunAnchor.y = player.pos.y;
    shadowSunAnchor.z = anchorZ;
    // Сдвиг якоря требует полного прохода shadow map по всей сцене.
    // Шаг привязки — SHADOW_ANCHOR_TEXELS текселей: тень «прыгает» незаметно,
    // а пересчитывается в разы реже, чем при шаге в один тексель.
    sun.position.set(anchorX + 80, player.pos.y + 140, anchorZ + 60);
    sun.target.position.set(anchorX, player.pos.y, anchorZ);
    sun.target.updateMatrixWorld();
    renderer.shadowMap.needsUpdate = true;
  }

  // Тени пересчитываются МАКСИМУМ один раз за кадр — здесь, перед рендером:
  // изменения геометрии (чанки, вода, блоки) копятся флагами и применяются
  // одним проходом. Раньше needsUpdate дёргался из нескольких мест, и в
  // неудачном кадре shadow map пересчитывалась дважды или трижды.
  if (waterChangedThisFrame) renderer.shadowMap.needsUpdate = true;

  // Небо
  sky.position.copy(camera.position);
  sky.material.uniforms.uTime.value = t;

  // Туман.
  // Было: плотность зависела от ВЫСОТЫ камеры (0.0045 + (HEIGHT-camY)*0.00004).
  // Когда игрок взлетал на 50-60, «недостача до неба» раздувала плотность до
  // клампа, и на горизонте всё сливалось в одну бледно-голубую пелену — вода
  // выглядела плоской светлой плоскостью, а текстуры «теряли контраст».
  // Туман должен прятать только ДАЛЁКИЕ чанки (у границы прорисовки), а не
  // зависеть от того, на какой высоте мы находимся.
  //
  // Дальность прорисовки — viewRadius*16 блоков; туман начинается примерно
  // с 55% этой дистанции и полностью закрывает к 100%.
  // Дальность прорисовки в блоках. Нижняя граница 32, а не 48: при viewRadius=2
  // (32 блока) жёсткий пол в 48 делал туман слишком заметным уже на 32 блоках.
  const renderDist = Math.max(32, viewRadius * CHUNK);
  // k=0.7 подобран по замерам: на 32 блоках ~5% (почти не видно), на 64 ~20%,
  // у границы прорисовки ~39% — достаточно, чтобы чанки не «появлялись».
  scene.fog.density = (0.7 / renderDist) * fogMultiplier;
  scene.fog.color.copy(SKY_FOG_COLOR);

  // Шейдеры: время для волн, позиция камеры для воздушной перспективы
  updateShaders(shaderUniforms, t, camera);

  // Автосохранение
  saveTimer += dt * 1000;
  if (saveTimer > SAVE_EVERY) { saveTimer = 0; lastSaveOk = world.saveEdits(); }

  post.render(scene, camera, t);
  waterChangedThisFrame = false;

  // Статистика: обновляем текст ТОЛЬКО когда цифры изменились.
  // Раньше textContent писался 2 раза в секунду строкой на трёх строках —
  // это раскладка текста и перерисовка DOM прямо в кадре.
  acc += dt; frames++;
  if (acc >= 0.5) {
    fps = Math.round(frames / acc); acc = 0; frames = 0;
    const mode = player.flying ? 'полёт' : (player.inWater ? 'в воде' : (player.onGround ? 'земля' : 'воздух'));
    const blockName = (BLOCKS[selectedBlockId()] || BLOCKS[B.GRASS]).name;
    const hud =
      `Carbocraft · seed ${SEED}\n` +
      `FPS ${fps}   чанков ${world.chunks.size}   меш ${meshMsAvg.toFixed(1)} мс\n` +
      `X ${player.pos.x.toFixed(1)}  Y ${player.pos.y.toFixed(1)}  Z ${player.pos.z.toFixed(1)}\n` +
      `${mode}   блок: ${blockName}`;
    if (hud !== lastHudText) { statsEl.textContent = hud; lastHudText = hud; }
  }

  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  post.resize(innerWidth, innerHeight);
});

window.addEventListener('beforeunload', () => world.saveEdits());

// Диагностика (можно вызывать из консоли)
window.__carbocraft = {
  world, player, scene, camera, renderer, post,
  setExposure(v) { post.material.uniforms.uExposure.value = v; return v; },
  getExposure() { return post.material.uniforms.uExposure.value; },
  setSaturation(v) { post.material.uniforms.uSaturation.value = v; return v; },
  get stats() { return { chunks: world.chunks.size, edits: countEdits(), saveOk: lastSaveOk }; },
  meshStats() {
    let meshes = 0, verts = 0;
    for (const [, c] of world.chunks) {
      for (const k of ['mesh', 'transMesh', 'plantMesh', 'glassMesh', 'waterMesh']) {
        if (c[k]) { meshes++; verts += c[k].geometry.attributes.position.count; }
      }
    }
    return { chunks: world.chunks.size, meshes, verts };
  },
  save() { return world.saveEdits(); },
  look(yaw, pitch) { player.yaw = yaw; player.pitch = pitch; },
  teleport(x, y, z) { player.setPosition(x, y, z); },
};

function countEdits() { let n = 0; for (const [, m] of world.edits) n += m.size; return n; }

// ---------- Применение настроек ----------
// Единственная точка, где значения из меню попадают в движок.
// Вызывается при каждом изменении ползунка и один раз при старте.
function applySettings(s) {
  // Постобработка и свет: значения только из настроек и никогда не из
  // «текущих» (getExposure) — иначе сохранённый пониженный экспонент
  // затягивал бы кадр в темноту при каждом открытии меню.
  post.material.uniforms.uExposure.value = s.exposure;
  post.material.uniforms.uContrast.value = s.contrast;
  post.material.uniforms.uSaturation.value = s.saturation;
  post.material.uniforms.uVignette.value = s.vignette;
  hemi.intensity = s.hemiIntensity;
  sun.intensity = s.sunIntensity;
  ambient.intensity = s.ambientIntensity;

  // Плотность тумана — множитель к базе, которую цикл считает по высоте
  fogMultiplier = s.fogDensity;

  // Качество
  const prevPixelRatio = renderer.getPixelRatio();
  viewRadius = s.viewDistance;
  frameBudgetMs = s.frameBudgetMs;
  // Воздушная перспектива должна заканчиваться там же, где мир
  if (shaderUniforms) shaderUniforms.uAerialFar.value = s.viewDistance * 16 * 1.6;
  const wantRatio = Math.min(devicePixelRatio, s.pixelRatio);
  if (Math.abs(prevPixelRatio - wantRatio) > 1e-3) renderer.setPixelRatio(wantRatio);

  if (sun.shadow.mapSize.x !== s.shadowMapSize) {
    sun.shadow.mapSize.set(s.shadowMapSize, s.shadowMapSize);
    // Старая карта теней должна быть выброшена, иначе размер не применится
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  // Область теней: раньше условие `right !== s.shadowRadius` сравнивало правую
  // границу (80) с радиусом (8) и подтягивало камеру к 8 — область теней
  // сжималась до 16×16 блоков вокруг игрока, и дальше тени просто исчезали.
  const shadowCam = sun.shadow.camera;
  const wantR = s.shadowRadius;
  if (shadowCam.right !== wantR) {
    shadowCam.left = -wantR; shadowCam.right = wantR;
    shadowCam.top = wantR; shadowCam.bottom = -wantR;
    // far обязан доставать до игрока: солнце стоит за 140 блоков по Y
    shadowCam.far = Math.max(320, wantR * 4 + 200);
    shadowCam.updateProjectionMatrix();
  }
  // После любой правки теней их нужно пересчитать
  if (renderer.shadowMap) renderer.shadowMap.needsUpdate = true;

  // Качество теней: пересоздание карты при смене типа обязательно.
  // Проверяем РЕАЛЬНОЕ изменение: применение настроек вызывается на каждый
  // ползунок, и раньше каждый раз заново создавалась карта теней и
  // перекомпилировались все материалы — подтормаживание на каждом клике.
  const shadowTypes = [THREE.BasicShadowMap, THREE.PCFShadowMap, THREE.PCFSoftShadowMap];
  const wantType = shadowTypes[s.shadowQuality] ?? THREE.PCFShadowMap;
  if (renderer.shadowMap.type !== wantType) {
    renderer.shadowMap.type = wantType;
    // Все материалы надо пересобрать: тип теней вшит в шейдер
    for (const m of Object.values(materials)) m.needsUpdate = true;
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  if (renderer.shadowMap.autoUpdate !== !!s.shadowAutoUpdate) {
    renderer.shadowMap.autoUpdate = s.shadowAutoUpdate;
    renderer.shadowMap.needsUpdate = true;
  }

  // Управление
  camera.fov = s.fov;
  camera.updateProjectionMatrix();
  player.tuning.mouseSensitivity = s.mouseSensitivity;
  player.tuning.invertY = s.invertY;
  player.tuning.walkSpeed = s.walkSpeed;
  player.tuning.flySpeed = s.flySpeed;
  player.tuning.jumpHeight = s.jumpHeight;

  // Интерфейс
  statsEl.style.display = s.showHud ? '' : 'none';
  statsEl.style.fontSize = (12 * s.hudScale).toFixed(1) + 'px';
  const ch = document.getElementById('crosshair');
  if (ch) { ch.style.width = ch.style.height = s.crosshairSize + 'px'; }
  showItemNameEnabled = s.showItemName;

  // Вода и свет
  waterSim.enabled = s.waterSim !== false;
  waterSpeed = Math.max(1, s.waterSpeed || 4);

  // Яркость света факелов — на уровне шейдера, без пересборки мешей
  if (shaderUniforms.uLightGain) shaderUniforms.uLightGain.value = s.lightSources;
}

// ---------- Запуск ----------
const ui = createMenuUI({
  async onPlay() {
    if (worldStarted || starting) return;
    starting = true;
    loadingEl.classList.remove('hidden');
    setLoadProgress(0, 'Подготовка…');

    // Даём браузеру нарисовать экран загрузки ДО любой тяжёлой работы.
    // Без этой паузы первый тяжёлый вызов идёт в том же тике, что и клик,
    // и полоса так и не появляется на экране.
    await new Promise((r) => setTimeout(r, 30));

    try {
      await boot(setLoadProgress);
      loadingEl.classList.add('hidden');
      startPlaying();
    } catch (err) {
      starting = false;
      loadingEl.classList.add('hidden');
      ui.openMain();
      window.showError?.('Не удалось создать мир: ' + (err && err.message ? err.message : err));
      console.error('[boot] ошибка генерации мира:', err);
    }
  },
  onApplySettings: applySettings,
  onResetSettings: applySettings,
  // Пока поверх игры открыт экран настроек/«Об игре», персонаж не управляется:
  // иначе клавиши и мышь из UI уходят в игру (а WASD-игрок и вовсе «терялся»
  // после закрытия настроек).
  onOverlayChange(open) {
    player.lockedOut = open;
    if (open) {
      player.keys.clear();
      player.uiOpen = true;
      if (document.pointerLockElement) document.exitPointerLock();
    } else if (!inventoryOpen) {
      player.uiOpen = false;
    }
  },
  getStats: () => ({
    seed: SEED,
    blocks: Object.keys(BLOCKS).length - 1, // без воздуха
    tiles: Object.keys(TILES).length,
    chunks: world.chunks.size,
    playing: worldStarted,
  }),
});

const initialSettings = ui.values();
applySettings(initialSettings);
requestAnimationFrame(frame);
console.log('Carbocraft запущен · сид', SEED, '· меню до генерации мира');
