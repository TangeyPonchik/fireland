import * as THREE from 'three';
import { World, CHUNK, HEIGHT, WATER_LEVEL, LAVA_LEVEL } from './world.js?v=1310';
import {
  B, BLOCKS, PLACEABLE, HOTBAR_ITEMS, HOTBAR_SIZE, GROUPS, isSolid, isPlant, isLiquid,
  iconTile, shapeOf, hardnessOf, groupOf, isDoor, isDoorTop, isBed, selectionBox, occludes, shapeBoxes,
} from './blocks.js?v=1310';
import { buildAtlas, TILES } from './textures.js?v=1310';
import { WaterSim } from './water.js?v=1310';
import { LavaSim, LAVA_TICK_SECONDS } from './lava.js?v=1310';
import {
  ProgramRunner, normalizeProgram, cleanProgramLine, parseSetBlock, parseFill,
  parseCoordinate, normalizeLifeArg, parseResetArgs, MAX_PROGRAM_LINES,
} from './computer.js?v=1310';
import { createAtlasTexture, createMaterials, createSky, PostFX, setAnisotropy } from './materials.js?v=1310';
import { chunkMeshesFor, disposeChunkMeshes } from './chunkmeshes.js?v=1310';
import { Player } from './player.js?v=1310';
import { createMenuUI } from './menu.js?v=1310';
import {
  effectsForQuality, qualityPreset,
} from './settings.js?v=1310';
import { storage } from './storage.js?v=1310';
import {
  loadWorlds, migrateLegacyWorlds, getWorldRecord, createWorldRecord,
  touchWorldRecord, pickWorldSeed, trashWorldRecord, restoreWorldRecord, purgeWorldRecord, loadTrash, clearTrash,
  resetAllProgressData,
} from './worlds.js?v=1310';
import {
  tr, tf, setLanguage, translateDom, getLanguage,
} from './i18n.js?v=1310';
import {
  capturePlayerState, normalizePlayerState, applyPlayerState, isSafePlayerPosition,
} from './playerstate.js?v=1310';
import { WeatherSystem, morningFogAt } from './weather.js?v=1310';
import { biomeAt } from './noise.js?v=1310';
import { EditHistory } from './history.js?v=1310';
import {
  brushPlan, floodFillPlan, copyRegion, pastePlan, applyPlan, expandSymmetry,
  NEXT_SYMMETRY, normalizeSymmetry, MAX_FILL_CELLS, MAX_REGION_CELLS,
} from './buildtools.js?v=1310';
import {
  restoreVersion, deleteVersion, createManualVersion, captureVersionBeforeSave,
  EDITS_PREFIX, META_PREFIX,
} from './versions.js?v=1310';
import {
  addGalleryPhoto, loadGallery, deleteGalleryPhoto, clearGallery,
} from './gallery.js?v=1310';
import { BreakProgress, BreakParticles } from './breaking.js?v=1310';
import {
  createSharedUniforms, createWaterUniforms,
  applyBlockShaders, applyWaterShaders, updateShaders,
} from './shaders.js?v=1310';

// ---------- Конфиг ----------
const params = new URLSearchParams(location.search);
const DEFAULT_SEED = 20260101;
const querySeed = Number(params.get('seed')) || null;
let pendingQuerySeed = querySeed;
const requestedWorldId = params.get('world');
// Старые одиночные сохранения из carbocraft2:edits:<seed> становятся
// записями реестра при первом запуске новой версии.
migrateLegacyWorlds();
let activeWorld = requestedWorldId ? getWorldRecord(requestedWorldId) : null;
const SEED = activeWorld ? activeWorld.seed : (querySeed || DEFAULT_SEED);
const SAVE_EVERY = 5000;
const ONBOARDED_KEY = 'carbocraft3:onboarded:v1';
// Шаг привязки солнца к сетке теней, в текселях карты. Чем больше, тем реже
// пересчитывается shadow map при движении и тем ровнее FPS.
const SHADOW_ANCHOR_TEXELS = 8;
// Полные сутки при dayLength = 20 минут (как в MC): небо «крутится» заметно,
// но день успевает прожить. Раньше сутки длились 8 минут, и ночь наступала,
// пока игрок обустраивался — отсюда жалоба «ночь наступает слишком быстро».
// Изменяемые из настроек (начальные значения = умолчаниям settings.js)
let viewRadius = 6;
let frameBudgetMs = 5;
let fogMultiplier = 0.85;
let showItemNameEnabled = true;
let waterSpeed = 4;
let dayNightEnabled = true;
let dayLengthMinutes = 20;
let currentQuality = 'medium';

// Время суток: 0..1 по суткам. 0.25 — полдень, 0.75 — полночь (MC-подобно).
let timeOfDay = 0.25;
// 1 — полный день, 0 — глубокая ночь. Считается из timeOfDay с плавным
// переходом: сумерки длятся около 12% суток.
let daylight = 1;

// ---------- Палитра биомов для оттенков ----------
const biomeTints = {
  plains:    { grass: 0x77b84a, leaves: 0x3f8b2f },
  forest:    { grass: 0x5f9e38, leaves: 0x2f7a26 },
  beach:     { grass: 0x8fbf5a, leaves: 0x4e8f3a },
  desert:    { grass: 0xbba94f, leaves: 0x6e7f3a },
  snow:      { grass: 0x9fc4b0, leaves: 0x5f8f7f },
  mountains: { grass: 0x7c9f5e, leaves: 0x3e7a44 },
  ice_caves: { grass: 0x9fc4b0, leaves: 0x6f9f9f },
  jungle:    { grass: 0x4c9a2e, leaves: 0x2e8b1e },
  volcanic:  { grass: 0x8a7a5c, leaves: 0x6b5a45 },
  lava_sea:  { grass: 0x8f5f45, leaves: 0x75513e },
};

// ---------- Рендерер ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(computePixelRatio(1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
// PCFShadowMap даёт 9 выборок почти без потерь качества против PCFSoft (16).
renderer.shadowMap.type = THREE.PCFShadowMap;
// Затенённая сцена пересчитывается не каждый кадр, а только когда сдвинулось
// солнце или изменилась геометрия.
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;
// Пиксельные текстуры: без сглаживания масштабировать иконки в UI.
renderer.domElement.style.imageRendering = 'auto';
document.body.appendChild(renderer.domElement);

// Масштаб рендера. sharpMode:
//   0 — как браузер (DPR браузера, может быть 1.1 и мылить);
//   1 — сглажено: DPR браузера × pixelRatio;
//   2 — резко: окно в физических пикселях (devicePixelRatio), кадр рендерится
//       1:1 без «дробных» текселей. Именно из-за этого при масштабе Windows
//       110% (браузерный DPR = 1.1) всё размывалось.
function computePixelRatio(pixelSetting, sharpMode) {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const base = sharpMode === 0 ? dpr : sharpMode === 1 ? dpr : Math.ceil(dpr);
  return Math.max(0.5, Math.min(4, base * pixelSetting));
}
function applyPixelRatio(pixelSetting, sharpMode) {
  const want = computePixelRatio(pixelSetting, sharpMode);
  if (Math.abs(renderer.getPixelRatio() - want) > 1e-3) {
    renderer.setPixelRatio(want);
    renderer.setSize(innerWidth, innerHeight);
    post.resize(innerWidth, innerHeight);
  }
}

// ---------- Сцена ----------
const scene = new THREE.Scene();
// Цвет тумана = цвет нижней части неба (см. uBottom в materials.js).
const SKY_FOG_COLOR = new THREE.Color(0xcfe8f8);
scene.fog = new THREE.FogExp2(SKY_FOG_COLOR.getHex(), 0.0065);

const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.08, 700);

// Свет
const hemi = new THREE.HemisphereLight(0xdff0ff, 0x6a7a5a, 2.35);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xfff2d8, 2.7);
sun.position.set(80, 140, 60);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera;
sc.near = 1; sc.far = 320;
sc.left = -40; sc.right = 40; sc.top = 40; sc.bottom = -40;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.035;
scene.add(sun);
scene.add(sun.target);

const ambient = new THREE.AmbientLight(0xffffff, 0.55);
scene.add(ambient);

// Небо
const sky = createSky();
scene.add(sky);

// ---------- Атлас и материалы ----------
const atlas = buildAtlas();
const atlasTexture = createAtlasTexture(atlas);
setAnisotropy(atlasTexture, renderer, 8);
const materials = createMaterials(atlasTexture);

// ---------- Шейдеры ----------
const shaderUniforms = createSharedUniforms(THREE);
shaderUniforms.uAerialFar.value = viewRadius * 16 * 1.6;
const waterUniforms = createWaterUniforms(THREE);
const lavaUniforms = createWaterUniforms(THREE);
lavaUniforms.uWaveAmp.value = 0.022;
lavaUniforms.uWaveSpeed.value = 0.34;
lavaUniforms.uWaterTint = { value: new THREE.Color(0xff7a1a).convertSRGBToLinear() };
lavaUniforms.uWaterHighlight = { value: new THREE.Color(0xffe2a0).convertSRGBToLinear() };
applyBlockShaders(materials.opaque, shaderUniforms);
applyBlockShaders(materials.plants, shaderUniforms);
applyBlockShaders(materials.glass, shaderUniforms);
applyBlockShaders(materials.transparent, shaderUniforms);
applyWaterShaders(materials.water, shaderUniforms, waterUniforms);
applyWaterShaders(materials.lava, shaderUniforms, lavaUniforms);

// ---------- Мир и игрок ----------
const world = new World(SEED, activeWorld ? activeWorld.storageId : `preview-${SEED}`);
const loadedEdits = activeWorld ? world.loadEdits() : 0;
if (world.droppedEdits) console.warn(`Carbocraft: отброшено ${world.droppedEdits} битых правок мира`);
const player = new Player(world, camera);
const waterSim = new WaterSim(world);
const lavaSim = new LavaSim(world);
const history = new EditHistory({ limit: 100 });
world.onEdit = (change) => history.record(change);
const weather = new WeatherSystem((SEED ^ 0x9e3779b9) >>> 0);
// Режим жизни мира v1.3.1: play — всё идёт, stop — стоят время/погода/жидкости,
// stop_all — дополнительно заморожен игрок (см. /life).
let lifeMode = activeWorld && (activeWorld.life === 'stop' || activeWorld.life === 'stop_all')
  ? activeWorld.life : 'play';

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

// ---------- Хотбар как набор слотов ----------
const hotbarSlots = HOTBAR_ITEMS.slice();
let dragBlockId = null;
let activeSlot = 0;

function blockName(id) {
  return tr((BLOCKS[id] || BLOCKS[B.GRASS]).name);
}

function buildHotbar() {
  hotbarEl.innerHTML = '';
  hotbarSlots.forEach((id, i) => {
    const slot = document.createElement('div');
    slot.className = 'slot' + (i === activeSlot ? ' active' : '');
    slot.title = blockName(id);

    const num = document.createElement('div');
    num.className = 'num';
    num.textContent = i + 1;
    slot.appendChild(num);

    const img = document.createElement('img');
    img.src = iconUrl(id);
    img.alt = blockName(id);
    slot.appendChild(img);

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
  const name = blockName(selectedBlockId());
  itemNameEl.textContent = name;
  itemNameEl.classList.add('show');
  clearTimeout(itemNameTimer);
  itemNameTimer = setTimeout(() => itemNameEl.classList.remove('show'), 1400);
}

function selectedBlockId() {
  return hotbarSlots[activeSlot] ?? HOTBAR_ITEMS[0];
}

function setHotbar(i) {
  const n = ((i % HOTBAR_SIZE) + HOTBAR_SIZE) % HOTBAR_SIZE;
  activeSlot = n;
  buildHotbar();
  buildInventory();
  showItemName();
}

// Иконка блока, которая следует за курсором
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

function assignSlot(slotIndex) {
  if (dragBlockId === null || slotIndex < 0 || slotIndex >= HOTBAR_SIZE) return;
  hotbarSlots[slotIndex] = dragBlockId;
  activeSlot = slotIndex;
  endDrag();
  buildHotbar();
  buildInventory();
  showItemName();
}

function selectSlot(slotIndex) {
  if (slotIndex < 0 || slotIndex >= HOTBAR_SIZE) return;
  activeSlot = slotIndex;
  buildHotbar();
  buildInventory();
  showItemName();
}

// ---------- Инвентарь ----------
// Вкладки по материалам: 54 блока в одной сетке — это «простыня», в которой
// дверь не найти. Группы и порядок см. GROUPS/groupOf в blocks.js.
let invGroup = GROUPS[0].id;
let invTabsEl = null;
let invSearchEl = null;
let invSearch = '';
const INVENTORY_TOOLS_TAB = { id: '__tools', title: 'Инструменты' };

function buildInventory() {
  if (!invGrid) return;
  const parent = invGrid.parentElement;
  if (!invTabsEl) {
    invTabsEl = document.createElement('div');
    invTabsEl.id = 'inv-tabs';
    invTabsEl.className = 'tabs inv-tabs';
    parent.insertBefore(invTabsEl, invGrid);
  }
  if (!invSearchEl) {
    invSearchEl = document.createElement('input');
    invSearchEl.type = 'search';
    invSearchEl.id = 'inv-search';
    invSearchEl.className = 'inv-search';
    invSearchEl.setAttribute('data-i18n-skip', '');
    invSearchEl.addEventListener('mousedown', (e) => e.stopPropagation());
    invSearchEl.addEventListener('input', () => {
      invSearch = invSearchEl.value || '';
      buildInventory();
    });
    parent.insertBefore(invSearchEl, invTabsEl);
  }
  invSearchEl.placeholder = tr('Поиск блока…');
  if (invSearchEl.value !== invSearch) invSearchEl.value = invSearch;
  invTabsEl.innerHTML = '';
  for (const g of [...GROUPS, INVENTORY_TOOLS_TAB]) {
    const t = document.createElement('div');
    t.className = 'tab' + (g.id === invGroup ? ' active' : '') + (g.id === '__tools' ? ' tools-tab' : '');
    t.textContent = g.id === '__tools' ? tr('Инструменты строителя') : tr(g.title);
    if (g.id === '__tools') t.title = tr('Последняя вкладка: заливка, кисть, регион, симметрия, Undo/Redo и пипетка');
    t.addEventListener('mousedown', (e) => e.stopPropagation());
    t.addEventListener('click', (e) => {
      e.stopPropagation();
      invSearch = '';
      invSearchEl.value = '';
      invGroup = g.id;
      buildInventory();
    });
    invTabsEl.appendChild(t);
  }

  invGrid.innerHTML = '';
  const query = invSearch.trim().toLowerCase();
  const showTools = invGroup === '__tools' && !query;
  invGrid.classList.toggle('builder-mode', showTools);
  if (showTools) {
    renderBuilderPanel(invGrid);
    return;
  }
  let items;
  if (query) items = PLACEABLE.filter((id) => blockName(id).toLowerCase().includes(query));
  else items = PLACEABLE.filter((id) => groupOf(id) === invGroup);
  for (const id of items) {
    const cell = document.createElement('div');
    const inSlider = hotbarSlots.indexOf(id);
    cell.className = 'inv-cell' + (inSlider >= 0 ? ' in-hotbar' : '');
    cell.title = blockName(id);

    const img = document.createElement('img');
    img.src = iconUrl(id);
    img.alt = blockName(id);
    cell.appendChild(img);

    const tip = document.createElement('div');
    tip.className = 'inv-tip';
    tip.textContent = blockName(id);
    cell.appendChild(tip);

    cell.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      startDrag(id, e);
    });
    cell.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      endDrag();
      hotbarSlots[activeSlot] = id;
      buildHotbar();
      buildInventory();
      showItemName();
    });

    invGrid.appendChild(cell);
  }
  // Пустая вкладка не должна выглядеть «сломанной»
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'inv-empty';
    empty.textContent = query ? tr('Ничего не найдено') : tr('в этой вкладке пока пусто');
    invGrid.appendChild(empty);
  }
}

function showInventory() {
  inventoryOpen = true;
  // Поиск не должен «прятать» вкладку инструментов при следующем открытии.
  invSearch = '';
  // Если игрок уже выбрал инструмент, открываем сразу его вкладку.
  if (toolMode !== 'build') invGroup = '__tools';
  buildInventory();
  invEl.classList.remove('hidden');
  document.body.classList.add('inv-open');
  player.releaseWithoutPause();
  player.uiOpen = true;
  player.keys.clear();
  breakProg.reset();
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

document.addEventListener('mouseup', (e) => {
  if (dragBlockId !== null && !(e.target && e.target.closest && e.target.closest('.slot'))) endDrag();
});
document.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && dragBlockId !== null) endDrag();
});

invEl.addEventListener('click', (e) => { if (e.target === invEl) hideInventory(); });

// ---------- Чанки ----------
const chunkQueue = [];

function updateQueue(center = player.pos) {
  const pcx = Math.floor(center.x / CHUNK);
  const pcz = Math.floor(center.z / CHUNK);
  const genRadius = viewRadius + 1;
  const wanted = [];
  for (let dz = -genRadius; dz <= genRadius; dz++) {
    for (let dx = -genRadius; dx <= genRadius; dx++) {
      const d2 = dx * dx + dz * dz;
      if (d2 > (genRadius + 0.5) * (genRadius + 0.5)) continue;
      const cx = pcx + dx, cz = pcz + dz;
      if (world.getChunk(cx, cz)) continue;
      wanted.push({ cx, cz, d2 });
    }
  }
  wanted.sort((a, b) => a.d2 - b.d2);
  chunkQueue.length = 0;
  for (let i = 0; i < wanted.length; i++) chunkQueue.push(wanted[i]);

  for (const [, chunk] of world.chunks) {
    const dx = chunk.cx - pcx, dz = chunk.cz - pcz;
    if (dx * dx + dz * dz > (genRadius + 2.5) * (genRadius + 2.5)) {
      disposeChunkMeshes(scene, chunk);
      world.removeChunk(chunk.cx, chunk.cz);
    }
  }
}

// Бюджет по ВРЕМЕНИ, а не по количеству чанков.
const MESH_MAX_PER_FRAME = 2;
const MESH_BACKLOG = 24;
const MESH_BACKLOG_BUDGET = 12;
let meshMsAvg = 0;

function processQueue(center = player.pos) {
  const t0 = performance.now();
  let changed = false;

  const budget = chunkQueue.length > MESH_BACKLOG
    ? Math.max(frameBudgetMs, MESH_BACKLOG_BUDGET)
    : frameBudgetMs;
  let built = 0;
  const canBuild = () => built < MESH_MAX_PER_FRAME && performance.now() - t0 < budget;
  const measure = (ms) => {
    meshMsAvg = meshMsAvg === 0 ? ms : meshMsAvg * 0.8 + ms * 0.2;
  };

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

  // Перегенерация изменённых чанков в рамках остатка бюджета.
  const pcx = Math.floor(center.x / CHUNK);
  const pcz = Math.floor(center.z / CHUNK);
  for (const [, c] of world.chunks) {
    if (!c.dirty) continue;
    if (!canBuild()) break;
    const ddx = c.cx - pcx, ddz = c.cz - pcz;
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

  if (changed) renderer.shadowMap.needsUpdate = true;
  return built;
}

// ---------- Рейкаст ----------
// Двойник AABB-пересечения коробки (доли клетки) лучом. Возвращает t
// входа или Infinity.
function rayBox(ox, oy, oz, dx, dy, dz, x0, y0, z0, x1, y1, z1) {
  let tmin = -Infinity, tmax = Infinity;
  for (const [o, d, a, b] of [[ox, dx, x0, x1], [oy, dy, y0, y1], [oz, dz, z0, z1]]) {
    if (Math.abs(d) < 1e-9) { if (o < a || o > b) return Infinity; continue; }
    let t1 = (a - o) / d, t2 = (b - o) / d;
    if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    if (tmin > tmax) return Infinity;
  }
  return tmax < 0 ? Infinity : Math.max(tmin, 0);
}
function raycast(maxDist = 6.5) {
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
    // Вода не является «целью» прицела: сквозь неё видно дно.
    if (id !== B.AIR && !isLiquid(id)) {
      // Цель — только если луч реально пересекает коробку блока (плиту,
      // ступень, дверь, панель…); луч, прошедший мимо неполного блока,
      // летит дальше. Раньше «попадался» любой блок в клетке — можно было
      // сломать плиту, целясь в воздух над ней.
      const m = world.metaAt ? world.metaAt(x, y, z) : 0;
      const boxes = shapeBoxes(id, m, { neighbor: (dx, dz) => world.blockAt(x + dx, y, z + dz) });
      let best = Infinity, bestFace = face;
      for (const b of boxes) {
        if (b[0] <= 1e-4 && b[1] <= 1e-4 && b[2] <= 1e-4 && b[3] >= 1 - 1e-4 && b[4] >= 1 - 1e-4 && b[5] >= 1 - 1e-4) {
          best = t; bestFace = face; break; // полный куб — клетка уже на луче
        }
        const tb = rayBox(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z,
          x + b[0], y + b[1], z + b[2], x + b[3], y + b[4], z + b[5]);
        if (tb < best && tb <= maxDist) { best = tb; bestFace = null; }
      }
      if (best !== Infinity) {
        // грань попадания для неполных блоков вычисляем по точке входа
        if (!bestFace) {
          const px = origin.x + dir.x * best, py = origin.y + dir.y * best, pz = origin.z + dir.z * best;
          const lx = px - x, ly = py - y, lz = pz - z;
          const d0 = [lx, 1 - lx, ly, 1 - ly, lz, 1 - lz];
          const fi = d0.indexOf(Math.min(...d0));
          bestFace = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]][fi];
          return { x, y, z, id, face: bestFace, px, py, pz, partial: true };
        }
        return { x, y, z, id, face: bestFace, px: origin.x + dir.x * best, py: origin.y + dir.y * best, pz: origin.z + dir.z * best };
      }
      // луч прошёл мимо коробок — летим дальше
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

// ---------- Инструменты строителя ----------
// Рамка выделенного региона (A → B). Толщина линии не зависит от масштаба.
const regionBox = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
  new THREE.LineBasicMaterial({ color: 0x59d7ff, transparent: true, opacity: 0.95, depthTest: false })
);
regionBox.visible = false;
regionBox.renderOrder = 9;
scene.add(regionBox);

let toolMode = 'build';          // build | fill | brush | region | paste | pick
let brushRadius = 1;             // 1..5 (сторона 1,3,5,7,9)
let symmetry = 'off';            // off | x | z | xz
let regionA = null;
let regionB = null;
let regionClipboard = null;
let photoMode = false;

function updateRegionBox() {
  if (!regionA) { regionBox.visible = false; return; }
  regionBox.visible = true;
  if (!regionB) {
    regionBox.position.set(regionA.x + 0.5, regionA.y + 0.5, regionA.z + 0.5);
    regionBox.scale.set(0.18, 0.18, 0.18);
    return;
  }
  const minX = Math.min(regionA.x, regionB.x), minY = Math.min(regionA.y, regionB.y), minZ = Math.min(regionA.z, regionB.z);
  const maxX = Math.max(regionA.x, regionB.x), maxY = Math.max(regionA.y, regionB.y), maxZ = Math.max(regionA.z, regionB.z);
  regionBox.position.set((minX + maxX + 1) / 2, (minY + maxY + 1) / 2, (minZ + maxZ + 1) / 2);
  regionBox.scale.set(maxX - minX + 1.004, maxY - minY + 1.004, maxZ - minZ + 1.004);
}

function toolHintText() {
  if (toolMode === 'fill' || toolMode === 'brush') return tr('ЛКМ — применить · ПКМ — выйти · Esc — к режиму сборки');
  if (toolMode === 'region') return tr('ЛКМ — угол A, затем угол B · C — копировать · V — вставить');
  if (toolMode === 'paste') return tr('ЛКМ — поставить скопированный регион · Esc — отмена');
  if (toolMode === 'pick') return tr('ЛКМ — взять блок под прицелом · ПКМ — выйти');
  return '';
}

function updateToolUI() {
  updateRegionBox();
}

function setToolMode(mode) {
  toolMode = ['build', 'fill', 'brush', 'region', 'paste', 'pick'].includes(mode) ? mode : 'build';
  if (toolMode === 'paste' && !regionClipboard) {
    toolMode = 'build';
    flashHint(tr('Буфер региона пуст'));
  }
  if (toolMode === 'region' && !(regionA && !regionB)) { regionA = null; regionB = null; }
  mouseLeftDown = false;
  breakProg.reset();
  updateToolUI();
  // Плавающей панели больше нет, поэтому о выбранном режиме сообщает
  // короткая подсказка вверху экрана.
  flashHint(toolMode === 'build' ? tr('Режим сборки') : toolHintText());
}

function cycleBrushRadius() {
  brushRadius = brushRadius >= 5 ? 1 : brushRadius + 1;
  updateToolUI();
  flashHint(tf('Кисть: {n} блок(ов)', { n: brushRadius * brushRadius }));
}

function cycleSymmetry() {
  symmetry = NEXT_SYMMETRY[normalizeSymmetry(symmetry)];
  updateToolUI();
}

const toolSounds = { last: 0 };
function afterToolCells(x, y, z, oldId, newId) {
  waterSim.wake(x, y, z);
  lavaSim.wake(x, y, z);
  world.markDirtyAround(x, y, z);
  renderer.shadowMap.needsUpdate = true;
}

function toolApply(label, cells, hintText) {
  let applied = 0;
  history.run(label, () => {
    applied = applyPlan(world, cells, afterToolCells);
  });
  updateToolUI();
  if (hintText) flashHint(hintText(applied));
  return applied;
}

function applyHistoryCell(cell, state) {
  world.setBlock(cell.x, cell.y, cell.z, state.id);
  // setMeta всегда вызываем явно: setBlock сбрасывает поворот в 0.
  world.setMeta(cell.x, cell.y, cell.z, state.meta & 7);
  // Если отменяется операция, снёсшая Компьютер, возвращаем и его программу.
  if (state.id === B.COMPUTER && Array.isArray(state.program)) {
    world.setProgram(cell.x, cell.y, cell.z, state.program);
  }
  afterToolCells(cell.x, cell.y, cell.z);
}

function undoLast() {
  const entry = history.undo(applyHistoryCell);
  updateToolUI();
  flashHint(entry ? tf('Отменено: {label}', { label: tr(entry.label) }) : tr('Нечего отменять'));
  if (inventoryOpen && invGroup === '__tools') buildInventory();
}

function redoLast() {
  const entry = history.redo(applyHistoryCell);
  updateToolUI();
  flashHint(entry ? tf('Повторено: {label}', { label: tr(entry.label) }) : tr('Нечего повторять'));
  if (inventoryOpen && invGroup === '__tools') buildInventory();
}

function copySelectedRegion() {
  if (!regionA || !regionB) { flashHint(tr('Нет выделенного региона')); return false; }
  const clip = copyRegion(world, regionA, regionB, { maxCells: MAX_REGION_CELLS });
  if (!clip) { flashHint(tf('Регион слишком большой (максимум {n} блоков)', { n: MAX_REGION_CELLS })); return false; }
  regionClipboard = clip;
  updateToolUI();
  flashHint(tf('Регион скопирован: {n} блоков', { n: clip.total }));
  if (inventoryOpen && invGroup === '__tools') buildInventory();
  return true;
}

function selectRegionCorner(hit) {
  const p = { x: hit.x, y: hit.y, z: hit.z };
  if (!regionA || (regionA && regionB)) { regionA = p; regionB = null; }
  else regionB = p;
  updateToolUI();
  if (inventoryOpen && invGroup === '__tools') buildInventory();
}

function handleToolClick(hit) {
  if (toolMode === 'build' || photoMode) return false;
  if (toolMode === 'region') {
    if (hit) selectRegionCorner(hit);
    return true;
  }
  if (!hit) return true;
  const origin = { x: Math.floor(player.pos.x), y: Math.floor(player.pos.y), z: Math.floor(player.pos.z) };
  const id = selectedBlockId();
  if (toolMode === 'pick') {
    setToolMode('build');
    pickBlockFromHit(hit);
    return true;
  }
  if (toolMode === 'fill') {
    const plan = floodFillPlan(world, hit, id, { limit: MAX_FILL_CELLS });
    const cells = symmetry === 'off' ? plan : expandSymmetry(plan, origin, symmetry);
    toolApply('Заливка', cells, (n) => tf('Залито блоков: {n}', { n }));
    return true;
  }
  if (toolMode === 'brush') {
    const plan = brushPlan({ x: hit.x, y: hit.y, z: hit.z }, brushRadius, id);
    const cells = symmetry === 'off' ? plan : expandSymmetry(plan, origin, symmetry);
    toolApply('Кисть', cells, (n) => tf('Кисть: {n} блок(ов)', { n }));
    return true;
  }
  if (toolMode === 'paste') {
    if (!regionClipboard || !hit.face) return true;
    const target = { x: hit.x + hit.face[0], y: hit.y + hit.face[1], z: hit.z + hit.face[2] };
    const plan = pastePlan(regionClipboard, target, symmetry, target);
    toolApply('Вставка региона', plan, (n) => tf('Регион вставлен: {n} блоков', { n }));
    return true;
  }
  return false;
}

function pickBlockFromHit(hit) {
  if (!hit || !PLACEABLE.includes(hit.id)) {
    flashHint(tr('Этот блок нельзя выбрать'));
    return false;
  }
  hotbarSlots[activeSlot] = hit.id;
  buildHotbar();
  buildInventory();
  showItemName();
  flashHint(tf('Выбран блок: {name}', { name: blockName(hit.id) }));
  return true;
}

// Последняя вкладка инвентаря — «Инструменты». Плавающей панели в HUD нет:
// игрок открывает E, выбирает режим, и инвентарь закрывается для работы.
function renderBuilderPanel(container) {
  const panel = document.createElement('div');
  panel.className = 'builder-panel';
  const addSection = (title) => {
    const sec = document.createElement('div');
    sec.className = 'builder-section';
    const h = document.createElement('div');
    h.className = 'builder-title';
    h.textContent = tr(title);
    sec.appendChild(h);
    const row = document.createElement('div');
    row.className = 'builder-row';
    sec.appendChild(row);
    panel.appendChild(sec);
    return { sec, row };
  };
  const addBtn = (row, label, opts = {}) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tool-btn' + (opts.active ? ' active' : '');
    btn.textContent = label;
    btn.disabled = !!opts.disabled;
    if (opts.title) btn.title = opts.title;
    btn.addEventListener('mousedown', (e) => e.stopPropagation());
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      opts.onClick();
    });
    row.appendChild(btn);
    return btn;
  };

  const historySec = addSection('История инструментов');
  addBtn(historySec.row, tr('Отменить'), {
    disabled: !history.canUndo, title: 'Ctrl+Z', onClick: undoLast,
  });
  addBtn(historySec.row, tr('Повторить'), {
    disabled: !history.canRedo, title: 'Ctrl+Y', onClick: redoLast,
  });
  const histNote = document.createElement('div');
  histNote.className = 'builder-note';
  histNote.textContent = tr('Undo/Redo отменяет только операции инструментов: заливку, кисть, вставку региона. Обычное ломание и установка блоков не отменяются.');
  historySec.sec.appendChild(histNote);

  const modesSec = addSection('Режим инструмента');
  const chooseMode = (mode) => {
    const next = toolMode === mode ? 'build' : mode;
    setToolMode(next);
    hideInventory();
  };
  const modeLabel = { build: tr('Сборка'), fill: tr('Заливка'), brush: tr('Кисть'), region: tr('Регион'), paste: tr('Вставить'), pick: tr('Пипетка') };
  for (const mode of ['build', 'fill', 'brush', 'region', 'paste', 'pick']) {
    addBtn(modesSec.row, modeLabel[mode], {
      active: toolMode === mode,
      disabled: mode === 'paste' && !regionClipboard,
      title: mode === 'pick' ? 'ЛКМ / СКМ' : undefined,
      onClick: () => chooseMode(mode),
    });
  }
  addBtn(modesSec.row, tf('Размер кисти: {n}', { n: brushRadius }), {
    onClick: () => { cycleBrushRadius(); if (inventoryOpen) buildInventory(); },
  });
  const hint = document.createElement('div');
  hint.className = 'builder-note';
  hint.textContent = toolHintText() || tr('Выберите режим: после выбора инвентарь закроется, и инструмент будет работать по ЛКМ. ПКМ или Esc возвращают к сборке.');
  modesSec.sec.appendChild(hint);

  const regionSec = addSection('Регион и симметрия');
  addBtn(regionSec.row, tr('Выделить регион'), {
    active: toolMode === 'region',
    onClick: () => chooseMode('region'),
  });
  addBtn(regionSec.row, tr('Скопировать регион'), {
    disabled: !(regionA && regionB),
    title: 'C',
    onClick: () => { copySelectedRegion(); },
  });
  const symLabel = symmetry === 'off' ? 'выкл' : symmetry.toUpperCase();
  addBtn(regionSec.row, tr(`Симметрия: ${symLabel}`), {
    active: symmetry !== 'off',
    title: 'M',
    onClick: () => { cycleSymmetry(); flashHint(tr(`Симметрия: ${symmetry === 'off' ? 'выкл' : symmetry.toUpperCase()}`)); if (inventoryOpen) buildInventory(); },
  });
  const regionNote = document.createElement('div');
  regionNote.className = 'builder-note';
  regionNote.textContent = regionA
    ? (regionB
      ? tf('Регион выбран: {n} блоков. Нажмите «Скопировать регион», затем «Вставить» и укажите место в мире.', {
        n: (Math.abs(regionA.x - regionB.x) + 1) * (Math.abs(regionA.y - regionB.y) + 1) * (Math.abs(regionA.z - regionB.z) + 1),
      })
      : tr('Угол A выбран. Вернитесь в игру и кликните ЛКМ по второму углу B.'))
    : tr('Горячие клавиши: R — регион, C — копировать, V — вставить, M — симметрия, F — заливка, B — кисть. СКМ — пипетка.');
  regionSec.sec.appendChild(regionNote);

  container.appendChild(panel);
}

// ---------- Ломание с удержанием ЛКМ ----------
const breakProg = new BreakProgress();
const particles = new BreakParticles(160);

// Частицы разрушения — один InstancedMesh на все фрагменты.
const PART_MAX = 160;
const particleGeo = new THREE.BoxGeometry(1, 1, 1);
const particleMat = new THREE.MeshLambertMaterial({ vertexColors: false, color: 0xffffff });
const particleMesh = new THREE.InstancedMesh(particleGeo, particleMat, PART_MAX);
particleMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(PART_MAX * 3), 3);
particleMesh.frustumCulled = false;
particleMesh.count = 0;
particleMesh.castShadow = false;
scene.add(particleMesh);

// Кольцо прогресса: тонкий тор вокруг курсора-блока.
const ringMat = new THREE.MeshBasicMaterial({
  color: 0xffffff, transparent: true, opacity: 0.85, depthTest: false, side: THREE.DoubleSide,
});
const ringGeo = new THREE.RingGeometry(0.26, 0.34, 32, 1, 0, Math.PI * 2);
const ring = new THREE.Mesh(ringGeo, ringMat);
ring.visible = false;
ring.renderOrder = 10;
scene.add(ring);
// Кольцо должно всегда смотреть на камеру: это плоский ring на плоскости
// XY, повёрнутый по камере каждый кадр.

// ---------- Погода: капли, снежинки, гроза ----------
const RAIN_COUNT = 650;
const SNOW_COUNT = 480;
const rainPositions = new Float32Array(RAIN_COUNT * 2 * 3);
const rainGeo = new THREE.BufferGeometry();
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
const rainMat = new THREE.LineBasicMaterial({ color: 0xb8d6f0, transparent: true, opacity: 0, depthWrite: false });
const rainMesh = new THREE.LineSegments(rainGeo, rainMat);
rainMesh.frustumCulled = false;
rainMesh.visible = false;
scene.add(rainMesh);

const snowPositions = new Float32Array(SNOW_COUNT * 3);
const snowGeo = new THREE.BufferGeometry();
snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
const snowMat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.13, transparent: true, opacity: 0, depthWrite: false, sizeAttenuation: true });
const snowPoints = new THREE.Points(snowGeo, snowMat);
snowPoints.frustumCulled = false;
snowPoints.visible = false;
scene.add(snowPoints);

const rainDrops = [];
const snowFlakes = [];
let weatherParticlesSeeded = false;

function seedWeatherParticles(center) {
  rainDrops.length = 0;
  snowFlakes.length = 0;
  for (let i = 0; i < RAIN_COUNT; i++) {
    rainDrops.push({
      x: center.x + (Math.random() - 0.5) * 44,
      y: center.y - 10 + Math.random() * 30,
      z: center.z + (Math.random() - 0.5) * 44,
      speed: 22 + Math.random() * 12,
      len: 0.45 + Math.random() * 0.45,
    });
  }
  for (let i = 0; i < SNOW_COUNT; i++) {
    snowFlakes.push({
      x: center.x + (Math.random() - 0.5) * 42,
      y: center.y - 8 + Math.random() * 26,
      z: center.z + (Math.random() - 0.5) * 42,
      speed: 1.1 + Math.random() * 1.7,
      phase: Math.random() * Math.PI * 2,
    });
  }
  weatherParticlesSeeded = true;
}

function updateWeatherVisuals(dt, center, ws) {
  if (!weatherParticlesSeeded) seedWeatherParticles(center);
  const dxc = Math.abs(center.x - (rainDrops[0]?.x ?? center.x));
  const dzc = Math.abs(center.z - (rainDrops[0]?.z ?? center.z));
  if (dxc > 80 || dzc > 80) seedWeatherParticles(center);
  const showRain = (ws.kind === 'rain' || ws.kind === 'thunder') && ws.intensity > 0.02;
  const showSnow = ws.kind === 'snow' && ws.intensity > 0.02;
  rainMesh.visible = showRain;
  snowPoints.visible = showSnow;

  if (showRain) {
    for (let i = 0; i < RAIN_COUNT; i++) {
      const d = rainDrops[i];
      d.y -= d.speed * dt;
      d.x += 2.6 * dt;
      if (d.y < center.y - 9 || Math.abs(d.x - center.x) > 30 || Math.abs(d.z - center.z) > 30) {
        d.x = center.x + (Math.random() - 0.5) * 44;
        d.y = center.y + 14 + Math.random() * 10;
        d.z = center.z + (Math.random() - 0.5) * 44;
      }
      const k = i * 6;
      rainPositions[k] = d.x; rainPositions[k + 1] = d.y; rainPositions[k + 2] = d.z;
      rainPositions[k + 3] = d.x - 0.09; rainPositions[k + 4] = d.y - d.len; rainPositions[k + 5] = d.z + 0.04;
    }
    rainGeo.attributes.position.needsUpdate = true;
    rainMat.opacity = 0.58 * ws.intensity;
  }

  if (showSnow) {
    for (let i = 0; i < SNOW_COUNT; i++) {
      const s = snowFlakes[i];
      s.y -= s.speed * dt;
      s.phase += dt * 0.8;
      s.x += Math.sin(s.phase) * 0.45 * dt;
      if (s.y < center.y - 8 || Math.abs(s.x - center.x) > 30 || Math.abs(s.z - center.z) > 30) {
        s.x = center.x + (Math.random() - 0.5) * 42;
        s.y = center.y + 12 + Math.random() * 10;
        s.z = center.z + (Math.random() - 0.5) * 42;
      }
      const k = i * 3;
      snowPositions[k] = s.x; snowPositions[k + 1] = s.y; snowPositions[k + 2] = s.z;
    }
    snowGeo.attributes.position.needsUpdate = true;
    snowMat.opacity = 0.88 * ws.intensity;
  }
  const flashEl = document.getElementById('lightning-flash');
  if (flashEl) flashEl.style.opacity = String(Math.min(0.55, ws.flash * 0.5));
}

function playThunderSound() {
  const ac = ensureAudio();
  if (!ac) return;
  if (ac.state === 'suspended') ac.resume().catch(() => {});
  const dur = 1.9;
  const buf = ac.createBuffer(1, Math.floor(ac.sampleRate * dur), ac.sampleRate);
  const data = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / data.length;
    last = last * 0.985 + (Math.random() * 2 - 1) * 0.015;
    data[i] = last * (1 - t) * (1 - t) * 5;
  }
  const src = ac.createBufferSource();
  src.buffer = buf;
  const filter = ac.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 180;
  const gain = ac.createGain();
  gain.gain.value = 0.45;
  src.connect(filter).connect(gain).connect(ac.destination);
  src.start();
}
weather.onThunder = playThunderSound;

function currentBiome(px, pz) {
  const x = Math.floor(px), z = Math.floor(pz);
  const h = world.continentAt(x, z);
  return biomeAt(x, z, world.noise, h, WATER_LEVEL);
}

function weatherLabel(ws) {
  if (ws.kind === 'rain') return tr('Погода: дождь');
  if (ws.kind === 'snow') return tr('Погода: снег');
  if (ws.kind === 'thunder') return tr('Погода: гроза');
  if (morningFogAt(timeOfDay) > 0.18) return tr('Утро · туман');
  return tr('Погода: ясно');
}

// Цвет частиц: средний цвет тайла блока.
function blockColor(id) {
  const name = iconTile(id) || 'stone';
  const c = atlas.coords[name];
  if (!c) return [0.6, 0.6, 0.6];
  const ctx = atlas.canvas.getContext('2d');
  const T = atlas.tile;
  const pxr = ctx.getImageData(c.gx * atlas.cell + atlas.pad, c.gy * atlas.cell + atlas.pad, T, T).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < pxr.length; i += 4) {
    if (pxr[i + 3] < 128) continue;
    r += pxr[i]; g += pxr[i + 1]; b += pxr[i + 2]; n++;
  }
  if (!n) return [0.6, 0.6, 0.6];
  return [r / n / 255, g / n / 255, b / n / 255];
}

// Звук разрушения/установки: короткий «щелчок» из WebAudio, без файлов.
let audioCtx = null;
function ensureAudio() {
  if (audioCtx) return audioCtx;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  try { audioCtx = new Ctx(); } catch { audioCtx = null; }
  return audioCtx;
}
function playBreakSound(id) {
  const ac = ensureAudio();
  if (!ac) return;
  if (ac.state === 'suspended') ac.resume().catch(() => {});
  const dur = 0.14;
  const buf = ac.createBuffer(1, Math.floor(ac.sampleRate * dur), ac.sampleRate);
  const data = buf.getChannelData(0);
  // Сыпучий шум для земли/песка, сухой «тук» для камня.
  const soft = id === B.DIRT || id === B.GRASS || id === B.SAND || id === B.GRAVEL || id === B.SNOW;
  for (let i = 0; i < data.length; i++) {
    const t = i / data.length;
    data[i] = (Math.random() * 2 - 1) * (1 - t) * (soft ? 0.5 : 0.32);
  }
  const src = ac.createBufferSource();
  src.buffer = buf;
  const filter = ac.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = soft ? 900 : 2400;
  const gain = ac.createGain();
  gain.gain.value = soft ? 0.22 : 0.3;
  src.connect(filter).connect(gain).connect(ac.destination);
  src.start();
}
function playPlaceSound() {
  const ac = ensureAudio();
  if (!ac) return;
  if (ac.state === 'suspended') ac.resume().catch(() => {});
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(320, ac.currentTime);
  osc.frequency.exponentialRampToValueAtTime(160, ac.currentTime + 0.08);
  gain.gain.setValueAtTime(0.16, ac.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.12);
  osc.connect(gain).connect(ac.destination);
  osc.start();
  osc.stop(ac.currentTime + 0.13);
}

function breakBlockAt(x, y, z) {
  const id = world.blockAt(x, y, z);
  if (id === B.AIR || id === B.BEDROCK) return false;
  // Дверь — два блока: сносим обе половины. Иначе верхняя «половинка»
  // висела бы в воздухе, а её нижняя часть оставалась бы с ручкой.
  if (isDoor(id) || isDoorTop(id)) {
    const baseY = isDoorTop(id) ? y - 1 : y;
    let col = null;
    for (const dy of [0, 1]) {
      const bid = world.blockAt(x, baseY + dy, z);
      if (isDoor(bid) || isDoorTop(bid)) {
        if (!col) col = blockColor(bid);
        world.setBlock(x, baseY + dy, z, B.AIR);
        particles.emit(x, baseY + dy, z, col, 8);
      }
    }
    waterSim.wake(x, baseY, z);
    lavaSim.wake(x, baseY, z);
    world.markDirtyAround(x, baseY, z);
    renderer.shadowMap.needsUpdate = true;
    playBreakSound(col ? B.PLANKS : id);
    return true;
  }
  // Кровать — тоже два блока: снос любой половины убирает обе, иначе
  // изголовье висело бы в воздухе (и в инвентаре его нет — «мусор»).
  if (isBed(id)) {
    const base = bedBaseAt(x, y, z);
    const cells = base ? [[base.x, base.z], [x, z]] : [[x, z]];
    if (base) {
      const d = [[1, 0], [0, 1], [-1, 0], [0, -1]][base.m];
      cells.push([base.x + d[0], base.z + d[1]]);
    }
    const col = blockColor(B.BED);
    for (const [cx, cz] of cells) {
      if (!isBed(world.blockAt(cx, y, cz))) continue;
      world.setBlock(cx, y, cz, B.AIR);
      waterSim.wake(cx, y, cz);
      lavaSim.wake(cx, y, cz);
      particles.emit(cx, y, cz, col, 8);
    }
    world.markDirtyAround(x, y, z);
    renderer.shadowMap.needsUpdate = true;
    playBreakSound(id);
    return true;
  }
  world.setBlock(x, y, z, B.AIR);
  waterSim.wake(x, y, z);
  lavaSim.wake(x, y, z);
  // Свет мог измениться (убрали или закрыли источник) — соседние чанки
  // должны пересветиться, иначе факел «светит» из старого места.
  world.markDirtyAround(x, y, z);
  renderer.shadowMap.needsUpdate = true;
  // Частицы + звук
  const col = blockColor(id);
  particles.emit(x, y, z, col, shapeOf(id) === 'cross' ? 4 : 10);
  playBreakSound(id);
  return true;
}

// ---------- Взаимодействие ----------
function setBlockAndWake(x, y, z, id, mv = 0) {
  if (y < 0 || y >= HEIGHT) return false;
  if (id === B.WATER) {
    waterSim.placeSource(x, y, z);
    lavaSim.wake(x, y, z);
  } else if (id === B.LAVA) {
    lavaSim.placeSource(x, y, z);
    waterSim.wake(x, y, z);
  } else {
    if (!world.setBlock(x, y, z, id)) return false;
    if (mv) world.setMeta(x, y, z, mv);
    waterSim.wake(x, y, z);
    lavaSim.wake(x, y, z);
  }
  renderer.shadowMap.needsUpdate = true;
  return true;
}

// Поворот дверей/ступеней/лестниц/кровати относительно игрока и грани установки.
// Ступень «смотрит» на игрока, закрытая дверь — у СВОЕЙ стены (полотно
// рядом с той гранью, куда поставили), кровать — головой от игрока.
// ВАЖНО: для двери этот meta — то же значение, по которому мешер рисует
// полотно (0 закрыта у z=0, 3 закрыта у z=1, 1 и 2 — открыта), поэтому
// поворот ПКМ и ломание «где нарисовано» совпадают.
function metaForPlacement(id, face, x, y, z) {
  const shape = shapeOf(id);
  if (shape === 'slab') {
    // Плита приклеивается к верхней половине, если ставят на НИЗ блока
    // (face -1 по Y) — «потолочная» плита.
    return (face && face[1] === -1) ? 1 : 0;
  }
  if (!(shape === 'steps' || shape === 'door' || shape === 'ladder' || shape === 'bed')) return 0;
  // Направление «от игрока к блоку» по горизонтали
  const dx = (x + 0.5) - player.pos.x;
  const dz = (z + 0.5) - player.pos.z;
  const useX = Math.abs(dx) > Math.abs(dz);
  if (shape === 'ladder') {
    // Лестница прижимается к стене, по которой поставили: 0 → −X, 1 → −Z,
    // 2 → +X, 3 → +Z (мешер рисует полосу у этой стены).
    if (!(face && face[1] === 0)) {
      // поставили на пол/потолок — лестница идёт в стену за игроком
      return useX ? (dx > 0 ? 0 : 2) : (dz > 0 ? 1 : 3);
    }
    if (face[0] === 1) return 0;   // стена −X от клетки
    if (face[0] === -1) return 2;  // стена +X
    if (face[2] === 1) return 1;   // стена −Z
    return 3;                      // стена +Z
  }
  const toward = useX ? (dx > 0 ? 0 : 2) : (dz > 0 ? 1 : 3);
  if (shape === 'steps') return toward; // полка «на игрока»
  if (shape === 'bed') return toward;   // голова смотрит от игрока
  // Дверь: полотно в плоскости стены, у её поверхности (как в MC).
  // face — нормаль грани, к которой примыкает новая клетка. Поэтому
  // face[0]===+1 означает стену у x=0 новой клетки (meta 1), face[2]===+1 —
  // стену у z=0 (meta 0). Раньше оси были перепутаны, и дверь ставилась
  // поперёк проёма, а не вплотную к стене.
  if (face && face[0] === 1) return 1;   // полотно у x=0
  if (face && face[0] === -1) return 2;  // полотно у x=1
  if (face && face[2] === 1) return 0;   // полотно у z=0
  if (face && face[2] === -1) return 3;  // полотно у z=1
  return toward;
}

function placeBlock() {
  const hit = raycast();
  if (!hit || !hit.face) return;
  const x = hit.x + hit.face[0], y = hit.y + hit.face[1], z = hit.z + hit.face[2];
  if (y < 0 || y >= HEIGHT) return;

  const p = player.pos;
  const id = selectedBlockId();
  // Дверь, кровать и лестница «шире» одной клетки — для них ниже есть свои
  // проверки в паре, а голова/палец игрока — по каждой из двух клеток.
  const overlapX = x + 1 > p.x - 0.3 && x < p.x + 0.3;
  const overlapZ = z + 1 > p.z - 0.3 && z < p.z + 0.3;
  const overlapY = y + 1 > p.y && y < p.y + player.bodyHeight;
  // Не ставим блок себе «в тело» — но плиту/ступень можно положить под ноги
  // (верх ≤ 0.5) или кровать рядом. Для блоков с маленькой коробкой (торшер/
  // факел) пересечение по габаритам не считаем: они не мешают.
  const thinSmall = shapeOf(id) === 'bed' || shapeOf(id) === 'torch' || shapeOf(id) === 'lamp' ||
    shapeOf(id) === 'pane' || shapeOf(id) === 'fence' || shapeOf(id) === 'ladder';
  if (!thinSmall && overlapX && overlapY && overlapZ) return;

  const target = world.blockAt(x, y, z);
  if (target !== B.AIR && !isPlant(target) && !isLiquid(target)) return;

  // Факел и фонарь держатся на твёрдой опоре снизу — ИЛИ на стене сбоку:
  // тогда они «висят» на этой стене (направление пишется в meta, и мешер
  // рисует их настенными). Раньше поставить их на стену было нельзя.
  const mounted = (id === B.TORCH || id === B.LAMP) ? wallMountMeta(hit.face) : -1;
  if (id === B.TORCH || id === B.LAMP) {
    if (mounted < 0 && !isSolid(world.blockAt(x, y - 1, z))) return;
    // настенный — нужна СТЕНА с той стороны, куда прицел (иначе висит в воздухе)
    if (mounted >= 0) {
      const d = mounted === 0 ? [-1, 0] : mounted === 2 ? [1, 0] : mounted === 1 ? [0, -1] : [0, 1];
      if (!occludes(world.blockAt(x + d[0], y, z + d[1]))) return;
    }
  }
  // Дверь и «висельники» тоже требуют опору, как в MC.
  if (shapeOf(id) === 'door' && !isSolid(world.blockAt(x, y - 1, z))) return;

  // Дверь занимает ДВА блока: нижнюю ставим на пол, а сверху — «верх двери».
  // Пространство для верха обязательно свободно (как в MC: в потолок не
  // поставить), иначе дверь «проткнула» бы стену.
  if (shapeOf(id) === 'door') {
    if (y + 1 >= HEIGHT) return;
    const above = world.blockAt(x, y + 1, z);
    if (above !== B.AIR && !isPlant(above) && !isLiquid(above)) return;
    // Нельзя ставить дверь себе в голову — иначе игрок окажется внутри.
    const overlapTopY = y + 2 > p.y && y + 1 < p.y + player.bodyHeight;
    if (overlapX && overlapTopY && overlapZ) return;
    const mv = metaForPlacement(id, hit.face, x, y, z);
    if (!setBlockAndWake(x, y, z, id, mv)) return;
    setBlockAndWake(x, y + 1, z, B.DOOR_TOP, mv);
    world.markDirtyAround(x, y, z);
    world.markDirtyAround(x, y + 1, z);
    playPlaceSound();
    return;
  }

  // Кровать занимает ДВЕ клетки вдоль поворота: вторая клетка — в
  // направлении meta 0 → +X, 1 → +Z, 2 → −X, 3 → −Z. Как у двери: без
  // свободного места для изголовья кровать не ставится.
  if (shapeOf(id) === 'bed') {
    const mv = metaForPlacement(id, hit.face, x, y, z);
    const d = [[1, 0], [0, 1], [-1, 0], [0, -1]][mv];
    const hx = x + d[0], hz = z + d[1];
    // ноги кровати не должны стоять в игроке
    if (overlapX && overlapY && overlapZ) return;
    const above = world.blockAt(hx, y, hz);
    if (above !== B.AIR && !isPlant(above) && !isLiquid(above)) return;
    const overlapHead = hx + 1 > p.x - 0.3 && hx < p.x + 0.3 && hz + 1 > p.z - 0.3 && hz < p.z + 0.3 && overlapY;
    if (overlapHead) return;
    if (!setBlockAndWake(x, y, z, id, mv)) return;
    setBlockAndWake(hx, y, hz, B.BED_TOP, mv);
    world.markDirtyAround(x, y, z);
    world.markDirtyAround(hx, y, hz);
    playPlaceSound();
    return;
  }

  const mv = metaForPlacement(id, hit.face, x, y, z);
  // Настенный факел/фонарь: направление на стену — в meta.
  const placeMeta = mounted >= 0 ? mounted : mv;
  const prev = target;
  if (!setBlockAndWake(x, y, z, id, placeMeta)) return;
  if (prev !== id) world.markDirtyAround(x, y, z);
  playPlaceSound();
}

// meta настенного блока (факел/фонарь) по грани, к которой он приложен:
// 0 → стена −X, 1 → стена −Z, 2 → стена +X, 3 → стена +Z. −1 — не стена
// (поставили на пол или на потолок).
function wallMountMeta(face) {
  if (!face || face[1] !== 0) return -1;
  if (face[0] === 1) return 0;
  if (face[0] === -1) return 2;
  if (face[2] === 1) return 1;
  if (face[2] === -1) return 3;
  return -1;
}

// Найти основание кровати по данным о её половине (нижняя или изголовье).
function bedBaseAt(x, y, z) {
  const id = world.blockAt(x, y, z);
  if (isBed(id)) {
    const m = world.metaAt(x, y, z) & 3;
    const d = [[1, 0], [0, 1], [-1, 0], [0, -1]][m];
    if (id === B.BED) return { x, y, z, m };
    return { x: x - d[0], y, z: z - d[1], m };
  }
  return null;
}

// ПКМ по двери/ступени поворачивает блок, а не ставит новый (как в MC).
function rotateAt(hit) {
  const shape = shapeOf(hit.id);
  if (!(shape === 'door' || shape === 'door_top' || shape === 'steps' || shape === 'ladder' ||
        shape === 'slab' || shape === 'bed' || shape === 'bed_top')) return false;
  const cur = world.metaAt(hit.x, hit.y, hit.z);
  // Дверь — не колесо из четырёх положений: у неё две пары положений
  // «закрыто/открыто» вокруг одной и той же петли (0↔1 и 2↔3).
  // Прибавление единицы по кругу уводило створку на другую петлю.
  const next = (shape === 'slab' || shape === 'door' || shape === 'door_top') ? (cur ^ 1) : ((cur + 1) & 3);
  if (shape === 'ladder') {
    // Лестницу можно повернуть только к реальной стене. Иначе ПКМ отрывал
    // её от опоры и оставлял висеть в воздухе.
    const walls = [[-1, 0], [0, -1], [1, 0], [0, 1]];
    for (let step = 1; step < 4; step++) {
      const cand = (cur + step) & 3, d = walls[cand];
      if (!occludes(world.blockAt(hit.x + d[0], hit.y, hit.z + d[1]))) continue;
      world.setMeta(hit.x, hit.y, hit.z, cand);
      renderer.shadowMap.needsUpdate = true;
      playPlaceSound();
      return true;
    }
    return false;
  } else if (shape === 'door' || shape === 'door_top') {
    // Дверь — два блока: поворачиваем обе половины вместе, иначе верх
    // окажется под другим углом и «разломится».
    const baseY = isDoorTop(hit.id) ? hit.y - 1 : hit.y;
    world.setMeta(hit.x, baseY, hit.z, next);
    world.setMeta(hit.x, baseY + 1, hit.z, next);
  } else if (shape === 'bed' || shape === 'bed_top') {
    // Кровать тоже два блока: поворот у обеих половин, иначе изголовье
    // окажется под другим углом и кровать «развалится» на две.
    const base = bedBaseAt(hit.x, hit.y, hit.z);
    if (!base) return false;
    const d = [[1, 0], [0, 1], [-1, 0], [0, -1]][next];
    const hx = base.x + d[0], hz = base.z + d[1];
    const head = world.blockAt(hx, base.y, hz);
    if (head !== B.AIR && !isPlant(head) && !isLiquid(head)) return false;
    // Старое изголовье убираем, иначе кровать «растягивалась» бы на три клетки.
    const dOld = [[1, 0], [0, 1], [-1, 0], [0, -1]][base.m];
    const ox = base.x + dOld[0], oz = base.z + dOld[1];
    if (world.blockAt(ox, base.y, oz) === B.BED_TOP) world.setBlock(ox, base.y, oz, B.AIR);
    world.setMeta(base.x, base.y, base.z, next);
    world.setBlock(hx, base.y, hz, B.BED_TOP);
    world.setMeta(hx, base.y, hz, next);
    world.markDirtyAround(ox, base.y, oz);
    world.markDirtyAround(hx, base.y, hz);
  } else {
    world.setMeta(hit.x, hit.y, hit.z, next);
  }
  renderer.shadowMap.needsUpdate = true;
  playPlaceSound();
  return true;
}

// Обычные ломание/установка/поворот в историю строителя не попадают:
// по решению игрока Undo/Redo отменяет только операции инструментов.
function doBreakBlock(x, y, z) {
  return breakBlockAt(x, y, z);
}
function doPlaceBlock() {
  return placeBlock();
}
function doRotateAt(hit) {
  return rotateAt(hit);
}

function handleBuilderHotkey(e) {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.code === 'KeyZ') {
    e.preventDefault();
    if (e.shiftKey) redoLast(); else undoLast();
    return true;
  }
  if (mod && e.code === 'KeyY') { e.preventDefault(); redoLast(); return true; }
  if (mod || e.altKey) return false;
  if (e.code === 'KeyF') { setToolMode(toolMode === 'fill' ? 'build' : 'fill'); return true; }
  if (e.code === 'KeyB') {
    if (toolMode === 'brush') cycleBrushRadius(); else setToolMode('brush');
    return true;
  }
  if (e.code === 'KeyR') { setToolMode(toolMode === 'region' ? 'build' : 'region'); return true; }
  if (e.code === 'KeyM') { cycleSymmetry(); return true; }
  if (e.code === 'KeyC') { copySelectedRegion(); return true; }
  if (e.code === 'KeyV') { setToolMode('paste'); return true; }
  if (e.code === 'KeyQ') { setToolMode(toolMode === 'pick' ? 'build' : 'pick'); return true; }
  return false;
}

// ---------- Мышь ----------
let mouseLeftDown = false;
let mouseRightHold = 0;
renderer.domElement.addEventListener('mousedown', (e) => {
  if (!player.enabled || inventoryOpen || player.paused) return;
  // stop_all — «полная заморозка»: мышь управляет только обзором, а не
  // ломанием/установкой. T, E и Esc обрабатываются отдельными слушателями.
  if (lifeMode === 'stop_all') return;
  ensureAudio();
  if (e.button === 1) {
    // Пипетка: средняя кнопка мыши берёт блок под прицелом в активный слот.
    e.preventDefault();
    pickBlockFromHit(raycast());
    return;
  }
  if (e.button === 0) {
    const hit = raycast();
    if (toolMode !== 'build') {
      // Инструменты работают по клику, без удержания и без автоповтора.
      handleToolClick(hit);
      return;
    }
    mouseLeftDown = true;
    // Мгновенная первая проверка: мгновенно ломаются только «мягкие» блоки.
    if (hit) {
      const dur = BreakProgress.duration(hardnessOf(hit.id));
      if (dur <= 0.06) doBreakBlock(hit.x, hit.y, hit.z);
    }
  }
  if (e.button === 2) {
    e.preventDefault();
    if (toolMode !== 'build') {
      // ПКМ в режиме инструмента возвращает к обычной сборке.
      setToolMode('build');
      return;
    }
    const hit = raycast();
    // Компьютер — интерактивный блок: ПКМ открывает редактор, а не ставит
    // выбранный блок на его место.
    if (hit && hit.id === B.COMPUTER) {
      openComputer(hit);
      return;
    }
    // Кровать: ПКМ по ней (в темноте) — лечь спать до утра. Кнопка на паузе
    // для этого не нужна и путала: сон должен быть действием в мире.
    if (hit && isBed(hit.id) && trySleep()) return;
    if (hit && doRotateAt(hit)) return;
    doPlaceBlock();
    mouseRightHold = 0.3; // задержка перед автоповтором ПКМ
  }
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) { mouseLeftDown = false; breakProg.reset(); }
  if (e.button === 2) { mouseRightHold = 0; }
});
window.addEventListener('blur', () => { mouseLeftDown = false; mouseRightHold = 0; breakProg.reset(); });
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());

// Клавиши
window.addEventListener('keydown', (e) => {
  if (!player.enabled || player.lockedOut) return;

  if (e.code === 'KeyE') {
    e.preventDefault();
    if (inventoryOpen) hideInventory();
    else if (worldStarted) showInventory();
    return;
  }

  if (e.code === 'Escape') return;

  if (inventoryOpen) return;

  // Консоль разработчика: T открывает панель команд внизу экрана.
  if (e.code === 'KeyT') {
    e.preventDefault();
    openConsole();
    return;
  }

  if (handleBuilderHotkey(e)) return;

  if (e.code.startsWith('Digit')) {
    const n = Number(e.code.slice(5));
    if (n >= 1 && n <= HOTBAR_SIZE) setHotbar(n - 1);
  }
});

player.onHotbarStep = (dir) => {
  if (inventoryOpen || !player.enabled || player.paused) return;
  setHotbar(activeSlot + dir);
};

// ---------- Сон ----------
// Заменил кнопку «Спать до утра» в паузе: сон — это действие в мире
// (как кровать в MC), а не пункт меню. Спать можно только ночью; утро
// наступает сразу, и в сумраке видно, как «рассветает».
let sleepFlash = 0;
function trySleep() {
  // Ночь — когда солнце уже зашло (daylight < 0.35). Днём лежать бессмысленно.
  if (daylight > 0.35) {
    flashHint(tr('Спать можно только ночью'));
    return true; // клик по кровати обработан, блок не ставим
  }
  timeOfDay = 0.25; // полдень следующего дня
  updateDayNight(true);
  sleepFlash = 1;
  flashHint(tr('Доброе утро!'));
  return true;
}

let hintTimer = 0;
function flashHint(text) {
  const hint = document.getElementById('lock-hint');
  if (!hint) return;
  hint.textContent = text;
  hint.classList.remove('hidden');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => hint.classList.add('hidden'), 2200);
}

// ---------- Меню / пауза ----------
const btnResume = document.getElementById('btn-resume');
const btnRestart = document.getElementById('btn-restart');
const btnExitMain = document.getElementById('btn-exit-main');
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

function startPlaying() {
  pauseEl.classList.add('hidden');
  photoMode = false;
  document.body.classList.remove('photo-mode');
  document.body.classList.add('in-game');
  player.paused = false;
  player.uiOpen = false;
  player.lockedOut = false;
  player.enabled = true;
  // После любого «сидения» в меню/паузе в Set клавиш могли остаться
  // нажатия, у которых keyup не дошёл (потеря фокуса, потеря захвата мыши):
  // тогда персонаж «сам идёт» или не реагирует. Чистим при возврате в игру.
  player.keys.clear();
  player.sprinting = false;
  player.crouching = false;
  mouseLeftDown = false;
  if (!player.dom) player.attach(renderer.domElement);
  player.tryLock();
  player.setCursorHidden(true);
  requestAnimationFrame(() => { player.enabled = true; player.tryLock(); });
  updateToolUI();
}

function currentPlayerSnapshot() {
  return capturePlayerState({ player, activeSlot, hotbarSlots, timeOfDay });
}

function persistCurrentWorld(played = true) {
  if (!activeWorld || suppressAutoSave) return false;
  const ok = world.saveEdits();
  // Состояние игрока пишем в той же записи реестра, что и правки: при
  // следующем открытии мира позиция, камера, слот, время и полёт вернутся.
  if (ok) {
    const updated = touchWorldRecord(activeWorld.id, {
      now: Date.now(), played, player: currentPlayerSnapshot(), life: lifeMode,
    });
    if (updated) activeWorld = updated;
  }
  return ok;
}

function worldUrl(id, play = false) {
  return location.pathname + '?world=' + encodeURIComponent(id) + (play ? '&play=1' : '');
}

function createNewWorldAndOpen() {
  // Старый мир не стирается: сохраняем его правки и создаём отдельную запись
  // в реестре. Новый мир сразу открывается по URL с play=1.
  if (worldStarted && activeWorld) persistCurrentWorld(true);
  // ?seed=… из отладочной ссылки используем для первого нового мира, затем
  // переходим на обычный случайный seed.
  const seed = pendingQuerySeed !== null ? pendingQuerySeed : pickWorldSeed();
  pendingQuerySeed = null;
  const rec = createWorldRecord(seed);
  // IndexedDB пишется асинхронно: дожидаемся реестра и правок, иначе переход
  // по ссылке может прервать запись и новый мир не появится в списке.
  // В localStorage-режиме (фолбэк/тесты) запись синхронна — переходим сразу.
  if (storage.mode === 'indexeddb') storage.flush().then(() => { location.href = worldUrl(rec.id, true); });
  else location.href = worldUrl(rec.id, true);
  return rec.id;
}

function exitToMainMenu() {
  if (activeWorld) persistCurrentWorld(true);
  if (document.pointerLockElement) document.exitPointerLock();
  const target = activeWorld ? worldUrl(activeWorld.id, false) : location.pathname;
  if (storage.mode === 'indexeddb') storage.flush().then(() => { location.href = target; });
  else location.href = target;
}

btnResume.addEventListener('click', startPlaying);
const btnPhotoPause = document.getElementById('btn-photo');
if (btnPhotoPause) btnPhotoPause.addEventListener('click', enterPhotoMode);
const btnPhotoExport = document.getElementById('btn-photo-export');
if (btnPhotoExport) btnPhotoExport.addEventListener('click', exportPhoto);
const btnPhotoExit = document.getElementById('btn-photo-exit');
if (btnPhotoExit) btnPhotoExit.addEventListener('click', exitPhotoMode);
player.onResumeFromPause = () => {
  if (worldStarted && !debugOverlayOpen() && !inventoryOpen) startPlaying();
};

// Клик по холсту с активной «паузой» тоже должен возвращать в игру:
// после долгого сидения в настройках/паузе кнопка «Продолжить» могла не
// нажиматься из-за перехвата фокуса, и человек оставался с мёртвым
// управлением. Пока пауза видна — клик по игре её закрывает.
renderer.domElement.addEventListener('mousedown', () => {
  // Клик по холсту во время паузы (панель паузы поверх игры) — вернуться
  // в игру. Если открыты настройки/«Об игре» — нет (там свои кнопки).
  if (player.paused && worldStarted && !debugOverlayOpen() &&
      !pauseEl.classList.contains('hidden')) startPlaying();
});

player.onLockChange = (locked, reason) => {
  player.setCursorHidden(locked || player.rawFallback);
  if (locked) {
    const hint = document.getElementById('lock-hint');
    if (!hint) return;
    hint.classList.add('hidden');
    clearTimeout(hint._t);
    return;
  }
  // Браузер забирает Esc себе и снимает захват мыши, не доставляя keydown.
  // Поэтому пауза включается и по событию pointerlockchange: иначе игра
  // продолжала бы идти без мыши. Отказ захвата (error) и намеренные выходы
  // (инвентарь, фоторежим, оверлеи) сюда не попадают.
  if (reason === 'change' && worldStarted && !photoMode && !player.paused
      && !player.uiOpen && !player.lockedOut && performance.now() >= consoleResumeGuard) {
    pauseGame();
  }
  const hint = document.getElementById('lock-hint');
  if (!hint) return;
  clearTimeout(hint._t);
  hint._t = setTimeout(() => {
    if (document.pointerLockElement === renderer.domElement) return;
    // На паузе, в инвентаре и поверхностных экранах подсказка о захвате мыши
    // не нужна: управление там всё равно выключено.
    if (player.paused || inventoryOpen || player.lockedOut || photoMode) return;
    hint.textContent = player.rawFallback
      ? tr('Мышь не захвачена браузером — обзор работает мышью без захвата. Esc — пауза.')
      : tr('Кликните по игре, чтобы вернуть захват мыши');
    hint.classList.remove('hidden');
    clearTimeout(hint._tHide);
    hint._tHide = setTimeout(() => hint.classList.add('hidden'), 4000);
  }, 120);
};

if (btnExitMain) btnExitMain.addEventListener('click', exitToMainMenu);
btnRestart.addEventListener('click', createNewWorldAndOpen);

function pauseGame() {
  if (!worldStarted || player.paused || photoMode || debugOverlayOpen()) return;
  pauseEl.classList.remove('hidden');
  player.enabled = false;
  player.paused = true;
  pausedNeedsRender = true;
  player.keys.clear();
  player.setCursorHidden(false);
  breakProg.reset();
  mouseLeftDown = false;
  if (document.pointerLockElement) document.exitPointerLock();
  updateToolUI();
}

document.addEventListener('keydown', (e) => {
  if (e.code !== 'Escape') return;
  // Только что закрытая консоль не должна тем же нажатием открыть паузу.
  if (performance.now() < consoleResumeGuard) return;
  if (!worldStarted) return;
  if (debugOverlayOpen()) return;
  if (photoMode) { exitPhotoMode(); return; }
  // Сначала закрываем инвентарь: иначе Esc в открытой вкладке инструментов
  // только сбрасывал режим, а сам инвентарь оставался открытым.
  if (inventoryOpen) { hideInventory(); return; }
  if (toolMode !== 'build') { setToolMode('build'); return; }
  pauseGame();
});

function debugOverlayOpen() {
  for (const id of ['settings', 'about', 'worlds', 'versions', 'gallery', 'onboarding', 'dev-console',
    'computer-ui', 'reset-confirm-1', 'reset-confirm-2']) {
    const el = document.getElementById(id);
    if (!el || el.classList.contains('hidden')) continue;
    return true;
  }
  return false;
}

// ---------- Консоль (T) ----------
// Небольшая внутриигровая консоль: открывается на T, выполняет команды по
// Enter, хранит историю (стрелки вверх/вниз). Пока она открыта, игра стоит
// на паузе (как в меню паузы), но панель паузы скрыта.
let consoleOpen = false;
// Короткая защита от «двойного» срабатывания Esc: консоль закрывается, а
// тот же keydown не должен сразу открыть паузу.
let consoleResumeGuard = 0;
const devConsoleEl = document.getElementById('dev-console');
const consoleLogEl = document.getElementById('console-log');
const consoleInputEl = document.getElementById('console-input');
const consoleHistory = [];
let consoleHistoryPos = -1;
const CONSOLE_BIOME_ALIASES = {
  beach: 'beach', 'пляж': 'beach',
  plains: 'plains', 'равнины': 'plains', 'равнина': 'plains',
  forest: 'forest', 'лес': 'forest',
  desert: 'desert', 'пустыня': 'desert',
  snow: 'snow', 'снег': 'snow', 'снежный': 'snow',
  mountains: 'mountains', 'mountain': 'mountains', 'горы': 'mountains',
  jungle: 'jungle', 'джунгли': 'jungle',
  volcanic: 'volcanic', 'вулкан': 'volcanic',
  'вулканические равнины': 'volcanic', 'вулканические_равнины': 'volcanic',
  ice_caves: 'ice_caves', ice: 'ice_caves', 'лёд': 'ice_caves', 'лед': 'ice_caves',
  'ледяные пещеры': 'ice_caves', 'ледяные_пещеры': 'ice_caves',
  lava_sea: 'lava_sea', 'lava sea': 'lava_sea', 'лавовое море': 'lava_sea',
  'лавовое_море': 'lava_sea', 'море лавы': 'lava_sea', 'море_лавы': 'lava_sea',
};
const CONSOLE_BIOME_LIST = 'beach, plains, forest, desert, snow, mountains, jungle, volcanic, ice_caves, lava_sea';
const CONSOLE_ICE_BLOCKS = new Set([B.ICE, B.PACKED_ICE, B.BLUE_ICE]);
const CONSOLE_TIME_ALIASES = {
  day: 0.25, noon: 0.25, morning: 0.15, evening: 0.52, sunset: 0.52, night: 0.82, midnight: 0.75,
};
const CONSOLE_WEATHER_ALIASES = {
  auto: 'auto', clear: 'clear', rain: 'rain', snow: 'snow', thunder: 'thunder',
  'авто': 'auto', 'ясно': 'clear', 'дождь': 'rain', 'снег': 'snow', 'гроза': 'thunder',
};

function consolePrint(text, cls = '') {
  if (!consoleLogEl) return;
  const line = document.createElement('div');
  if (cls) line.className = cls;
  line.textContent = String(text);
  consoleLogEl.appendChild(line);
  while (consoleLogEl.children.length > 80) consoleLogEl.removeChild(consoleLogEl.firstChild);
  consoleLogEl.scrollTop = consoleLogEl.scrollHeight;
}

function consoleBiomeSpot(biome) {
  // Ищем ближайший чанк с нужным биомом (кольцами от игрока). Для ice_caves
  // биом-источник — снег: затем ищем внутри чанка воздушную полость в
  // ледяном поясе с ледяным полом.
  const maxRing = 160; // чанков ≈ 2560 блоков
  const wantIce = biome === 'ice_caves';
  const wantLava = biome === 'lava_sea';
  const targetBiome = wantIce ? 'snow' : biome;
  const pcx = Math.floor(player.pos.x / CHUNK), pcz = Math.floor(player.pos.z / CHUNK);
  const samples = [[8, 8], [4, 4], [12, 4], [4, 12], [12, 12], [8, 2], [2, 8], [14, 8], [8, 14]];
  let snowTries = 0;
  for (let r = 0; r <= maxRing; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const cx = pcx + dx, cz = pcz + dz;
        let hitX = 0, hitZ = 0, matched = false;
        for (const [ox, oz] of samples) {
          const wx = cx * CHUNK + ox, wz = cz * CHUNK + oz;
          const h = world.continentAt(wx, wz);
          if (biomeAt(wx, wz, world.noise, h, WATER_LEVEL) === targetBiome) {
            matched = true; hitX = wx; hitZ = wz; break;
          }
        }
        if (!matched) continue;
        const c = world.getChunk(cx, cz) || world.ensureChunk(cx, cz);
        if (!c) continue;
        if (wantLava) {
          // На остров/берег Лавового моря: поверхность должна быть твёрдой
          // и находиться выше уровня лавы, иначе игрок окажется в потоке.
          for (let lz = 0; lz < CHUNK; lz++) {
            for (let lx = 0; lx < CHUNK; lx++) {
              const bi = lz * CHUNK + lx;
              if (c.biome && c.biome[bi] !== 9) continue; // lava_sea
              const h = c.heights ? c.heights[bi] : 0;
              if (h <= LAVA_LEVEL) continue;
              const top = Math.max(1, Math.min(HEIGHT - 3, h + 24));
              for (let y = top; y >= Math.max(1, h - 2); y--) {
                const i = (y << 8) | (lz << 4) | lx;
                if (isSolid(c.blocks[i]) && !isSolid(c.blocks[i + 256]) && !isSolid(c.blocks[i + 512])) {
                  return {
                    x: cx * CHUNK + lx + 0.5, y: y + 1.05, z: cz * CHUNK + lz + 0.5,
                    biome: 'lava_sea',
                  };
                }
              }
            }
          }
          continue;
        }
        if (wantIce) {
          snowTries++;
          const lx0 = hitX - cx * CHUNK, lz0 = hitZ - cz * CHUNK;
          const h0 = c.heights ? c.heights[lz0 * CHUNK + lx0] : null;
          // Ищем полость в пределах чанка; если её нет — пробуем другой снежный чанк.
          for (let lz = 0; lz < CHUNK; lz++) {
            for (let lx = 0; lx < CHUNK; lx++) {
              const bi = lz * CHUNK + lx;
              if (c.biome && c.biome[bi] !== 4) continue; // snow
              const h = c.heights ? c.heights[bi] : h0;
              const wx = cx * CHUNK + lx, wz = cz * CHUNK + lz;
              for (let y = 6; y <= h - 5; y++) {
                const i = (y << 8) | (lz << 4) | lx;
                if (c.blocks[i] !== B.AIR) continue;
                if (!CONSOLE_ICE_BLOCKS.has(c.blocks[i - 256])) continue;
                if (c.blocks[i + 256] !== B.AIR || c.blocks[i + 512] !== B.AIR) continue;
                if (world.iceZoneAt(wx, y, wz) <= 0.56) continue;
                return { x: wx + 0.5, y: y + 0.05, z: wz + 0.5, biome: 'ice_caves' };
              }
            }
          }
          if (snowTries >= 48) return null;
          continue;
        }
        // Верхняя точка поверхности в колонке-образце: ищем сверху вниз
        // твёрдый блок с двумя свободными клетками над ним.
        const lx = hitX - cx * CHUNK, lz = hitZ - cz * CHUNK;
        const h = c.heights ? c.heights[lz * CHUNK + lx] : world.continentAt(hitX, hitZ);
        const top = Math.max(1, Math.min(HEIGHT - 3, h + 24));
        for (let y = top; y >= Math.max(1, h - 2); y--) {
          const i = (y << 8) | (lz << 4) | lx;
          const n1 = c.blocks[i + 256], n2 = c.blocks[i + 512];
          // Над твёрдой опорой не должно быть воды/лавы: иначе /teleport
          // volcanic мог поставить игрока в русло лавовой реки.
          if (isSolid(c.blocks[i]) && !isSolid(n1) && !isSolid(n2)
              && n1 !== B.LAVA && n2 !== B.LAVA && n1 !== B.WATER && n2 !== B.WATER) {
            return { x: hitX + 0.5, y: y + 1.05, z: hitZ + 0.5, biome: targetBiome };
          }
        }
        const topBlock = c.getLocal(lx, h, lz);
        if (topBlock === B.AIR || topBlock === B.LAVA) continue;
        return { x: hitX + 0.5, y: h + 2.2, z: hitZ + 0.5, biome: targetBiome };
      }
    }
  }
  return null;
}

function consoleTeleport(x, y, z) {
  player.setPosition(x, y, z);
  player.vel.set(0, 0, 0);
  updateQueue();
  renderer.shadowMap.needsUpdate = true;
}

// ---------- Общий исполнитель команд (консоль и Компьютер) ----------
function cmdInfo(text, type = 'ok') { return { text, type }; }
function cmdResult(ok, ...entries) {
  const lines = [];
  for (const e of entries) {
    if (typeof e === 'string') lines.push(cmdInfo(e, ok ? 'ok' : 'err'));
    else if (e) lines.push(e);
  }
  return { ok, lines };
}
function cmdErr(...entries) { return cmdResult(false, ...entries); }
function cmdUsage(usage) { return cmdErr(tf('Использование: {usage}', { usage })); }

function lifeStatusLines(mode = lifeMode) {
  if (mode === 'stop_all') {
    return [cmdInfo(tr('Жизнь мира: stop_all — время, погода, жидкости и игрок заморожены. /life play — продолжить'), 'ok')];
  }
  if (mode === 'stop') {
    return [cmdInfo(tr('Жизнь мира: stop — время, погода и жидкости остановлены; игрок может двигаться'), 'ok')];
  }
  return [cmdInfo(tr('Жизнь мира: play — время, погода и жидкости идут'), 'ok')];
}

function applyLifeMode(mode) {
  lifeMode = mode === 'stop' || mode === 'stop_all' ? mode : 'play';
  // После stop_all нельзя «доехать» зажатой клавишей: сбрасываем ввод.
  player.keys.clear();
  player.sprinting = false;
  player.crouching = false;
  mouseLeftDown = false;
  mouseRightHold = 0;
  breakProg.reset();
}

function ensureCommandChunk(x, z) {
  const cx = x >> 4, cz = z >> 4;
  if (!world.getChunk(cx, cz)) world.ensureChunk(cx, cz);
}

// Установка блока командой (не инструментом). Вода/лава ставятся источником
// уровня 8; пробуждаем обе симуляции, чтобы соседние потоки отреагировали.
function commandPlaceBlock(x, y, z, id) {
  if (y < 0 || y >= HEIGHT) return false;
  ensureCommandChunk(x, z);
  if (!world.setBlock(x, y, z, id)) return false;
  if (id === B.WATER || id === B.LAVA) world.setWater(x, y, z, 8, true);
  waterSim.wake(x, y, z);
  lavaSim.wake(x, y, z);
  world.markDirtyAround(x, y, z);
  return true;
}

// Единый исполнитель: текст результата и структура не зависят от того, кто
// ввёл команду. Консоль печатает lines, Компьютер — журнал и последовательный
// запуск. origin нужен для ~ и {x}/{y}/{z}; у консоли это позиция игрока.
function executeCommand(rawLine, { source = 'console', origin = null } = {}) {
  const raw = String(rawLine || '').trim();
  if (!raw) return { ok: true, lines: [] };
  const body = raw.startsWith('/') ? raw.slice(1) : raw;
  const parts = body.split(/\s+/);
  const cmd = (parts.shift() || '').toLowerCase();
  const args = parts;
  const rest = args.join(' ');
  const org = origin || { x: player.pos.x, y: player.pos.y, z: player.pos.z };
  const usage = (s) => cmdUsage(s);

  if (cmd === 'help' || cmd === '?') {
    return {
      ok: true,
      lines: [
        '/teleport <биом> — к ближайшему биому',
        '/tp <x> <y> <z> — телепорт по координатам (можно ~)',
        '/collision <on|off> — столкновения блоков',
        '/time <day|noon|evening|midnight|0..1> — время суток',
        '/weather <clear|rain|snow|thunder|auto> — погода',
        '/fly <on|off> — полёт',
        '/life [stop|stop_all|play] — управление временем мира',
        '/setblock <x> <y> <z> <блок> — поставить блок (можно ~ и {x}/{y}/{z})',
        '/fill <x1> <y1> <z1> <x2> <y2> <z2> <блок> — заполнить область (до 4096 блоков)',
        '/reset, /reset new, /reset new <сид> — перегенерация с двойным подтверждением',
        '/pos, /seed — позиция и сид; /clear — очистить журнал',
      ].map((text) => cmdInfo(tr(text), 'info')).concat([
        cmdInfo(tf('Доступные биомы: {list}', { list: CONSOLE_BIOME_LIST }), 'info'),
      ]),
    };
  }
  if (cmd === 'clear' || cmd === 'cls') {
    return { ok: true, clearLog: true, lines: [cmdInfo(tr('Консоль очищена'), 'ok')] };
  }
  if (cmd === 'exit' || cmd === 'close' || cmd === 'q') return { ok: true, lines: [], close: true };
  if (cmd === 'seed') {
    return cmdResult(true, tf('Сид: {seed}', { seed: activeWorld ? activeWorld.seed : SEED }));
  }
  if (cmd === 'pos') {
    return cmdResult(true,
      tf('Позиция: X {x}, Y {y}, Z {z}', {
        x: Math.round(player.pos.x * 10) / 10,
        y: Math.round(player.pos.y * 10) / 10,
        z: Math.round(player.pos.z * 10) / 10,
      }),
      tf('Биом: {biome}', { biome: currentBiome(player.pos.x, player.pos.z) }));
  }
  if (cmd === 'teleport' || cmd === 'biome') {
    if (!rest) return cmdUsage('/teleport <биом>');
    const key = rest.toLowerCase();
    const biome = CONSOLE_BIOME_ALIASES[key];
    if (!biome) {
      return cmdErr(tf('Неизвестный биом: {name}. Доступные биомы: {list}', { name: rest, list: CONSOLE_BIOME_LIST }));
    }
    const spot = consoleBiomeSpot(biome);
    if (!spot) return cmdErr(tf('Биом «{biome}» не найден в радиусе {n} блоков', { biome, n: 2560 }));
    consoleTeleport(spot.x, spot.y, spot.z);
    return cmdResult(true, tf('Телепорт: {biome} → X {x}, Y {y}, Z {z}', {
      biome: spot.biome, x: Math.round(spot.x), y: Math.round(spot.y), z: Math.round(spot.z),
    }));
  }
  if (cmd === 'tp') {
    const px = parseCoordinate(args[0], org, 'x');
    const py = parseCoordinate(args[1], org, 'y');
    const pz = parseCoordinate(args[2], org, 'z');
    if (px === null || py === null || pz === null) return cmdErr(tr('Нужны числовые координаты: /tp <x> <y> <z>'));
    const y = Math.max(-20, Math.min(HEIGHT + 40, py));
    consoleTeleport(px, y, pz);
    return cmdResult(true, tf('Телепорт: X {x}, Y {y}, Z {z}', {
      x: Math.round(px * 10) / 10, y: Math.round(y * 10) / 10, z: Math.round(pz * 10) / 10,
    }));
  }
  if (cmd === 'collision' || cmd === 'noclip') {
    const a = (args[0] || '').toLowerCase();
    if (a === 'off' || a === '0' || a === 'false' || a === 'выкл') {
      player.noclip = true;
      return cmdResult(true, tr('Столкновения выключены — можно проходить сквозь блоки'));
    }
    if (a === 'on' || a === '1' || a === 'true' || a === 'вкл') {
      if (player.collides(player.pos.x, player.pos.y, player.pos.z)) {
        let lifted = false;
        for (let dy = 1; dy <= 8; dy++) {
          if (!player.collides(player.pos.x, player.pos.y + dy, player.pos.z)) {
            player.setPosition(player.pos.x, player.pos.y + dy, player.pos.z);
            lifted = true;
            break;
          }
        }
        if (!lifted) return cmdErr(tr('Не удалось включить столкновения: нет свободного места рядом'));
      }
      player.noclip = false;
      return cmdResult(true, tr('Столкновения включены'));
    }
    return { ok: true, lines: [usage('/collision <on|off>').lines[0],
      cmdInfo(tf('Столкновения: {state}', { state: tr(player.noclip ? 'выкл' : 'вкл') }), 'ok')] };
  }
  if (cmd === 'time') {
    let v = args[0];
    if (v === 'set' || v === 'установить') v = args[1];
    if (v === undefined) return usage('/time <day|noon|evening|midnight|0..1>');
    let t = CONSOLE_TIME_ALIASES[String(v).toLowerCase()];
    if (t === undefined) {
      t = Number(v);
      if (!Number.isFinite(t)) return cmdErr(tr('Неизвестное время. Пример: /time day или /time 0.25'));
    }
    timeOfDay = ((t % 1) + 1) % 1;
    updateDayNight(true);
    pausedNeedsRender = true;
    return cmdResult(true, tf('Время суток: {value}', { value: timeOfDay.toFixed(2) }));
  }
  if (cmd === 'weather') {
    const a = (args[0] || '').toLowerCase();
    const kind = CONSOLE_WEATHER_ALIASES[a];
    if (!kind) return usage('/weather <clear|rain|snow|thunder|auto>');
    weather.setOverride(kind);
    if (!weather.enabled) {
      return { ok: false, lines: [cmdInfo(tr('Погода отключена в настройках'), 'err'),
        cmdInfo(tf('Погода: {value}', { value: kind }), 'ok')] };
    }
    return cmdResult(true, tf('Погода: {value}', { value: kind }));
  }
  if (cmd === 'fly') {
    const a = (args[0] || '').toLowerCase();
    let on;
    if (a === '') on = !player.flying;
    else if (a === 'on' || a === '1' || a === 'true' || a === 'вкл') on = true;
    else if (a === 'off' || a === '0' || a === 'false' || a === 'выкл') on = false;
    else return usage('/fly <on|off>');
    player.flying = on;
    if (on) player.vel.y = 0;
    return cmdResult(true, tr(on ? 'Полёт включён' : 'Полёт выключен'));
  }
  if (cmd === 'life') {
    const mode = normalizeLifeArg(args[0]);
    if (mode === undefined) return usage('/life [stop|stop_all|play]');
    if (mode === null) return { ok: true, lines: lifeStatusLines() };
    applyLifeMode(mode);
    persistCurrentWorld(true);
    return { ok: true, lines: lifeStatusLines(mode) };
  }
  if (cmd === 'reset') {
    const plan = parseResetArgs(args, activeWorld ? activeWorld.seed : SEED, () => pickWorldSeed());
    if (plan.error) return usage('/reset | /reset new | /reset new <сид>');
    requestResetConfirmation(plan.seed, source, plan.mode);
    return {
      ok: true, resetRequested: true, stopProgram: true,
      lines: [cmdInfo(tr('Подтвердите перегенерацию мира в диалоге.'), 'info')],
    };
  }
  if (cmd === 'setblock') {
    const plan = parseSetBlock(args, org);
    if (plan.error === 'usage') return usage('/setblock <x> <y> <z> <блок>');
    if (plan.error === 'coords') return cmdErr(tr('Нужны числовые координаты (можно ~).'));
    if (plan.error === 'height') return cmdErr(tf('Высота должна быть от 0 до {max}.', { max: HEIGHT - 1 }));
    if (plan.error === 'block') return cmdErr(tf('Неизвестный блок: {name}', { name: args[3] || '' }));
    if (!commandPlaceBlock(plan.x, plan.y, plan.z, plan.id)) return cmdErr(tr('Не удалось изменить блок.'));
    renderer.shadowMap.needsUpdate = true;
    return cmdResult(true, tf('Блок установлен: X {x}, Y {y}, Z {z} → {block}', {
      x: plan.x, y: plan.y, z: plan.z, block: blockName(plan.id),
    }));
  }
  if (cmd === 'fill') {
    const plan = parseFill(args, org);
    if (plan.error === 'usage') return usage('/fill <x1> <y1> <z1> <x2> <y2> <z2> <блок>');
    if (plan.error === 'coords') return cmdErr(tr('Нужны числовые координаты (можно ~).'));
    if (plan.error === 'height') return cmdErr(tf('Высота должна быть от 0 до {max}.', { max: HEIGHT - 1 }));
    if (plan.error === 'block') return cmdErr(tf('Неизвестный блок: {name}', { name: args[6] || '' }));
    if (plan.error === 'volume') {
      return cmdErr(tf('Слишком большой объём: {n} блоков (максимум {max})', { n: plan.volume, max: plan.max }));
    }
    let placed = 0;
    for (let y = plan.minY; y <= plan.maxY; y++) {
      for (let z = plan.minZ; z <= plan.maxZ; z++) {
        for (let x = plan.minX; x <= plan.maxX; x++) {
          if (commandPlaceBlock(x, y, z, plan.id)) placed++;
        }
      }
    }
    renderer.shadowMap.needsUpdate = true;
    // Один общий markDirty вокруг всего объёма: setBlock уже пометил чанки,
    // а границы должны пересобраться и у соседей.
    world.markDirtyAround(plan.minX, plan.minY, plan.minZ);
    world.markDirtyAround(plan.maxX, plan.maxY, plan.maxZ);
    return cmdResult(true, tf('Заполнено блоков: {n}', { n: placed }));
  }
  return cmdErr(tf('Неизвестная команда: {cmd}. Введите /help.', { cmd }));
}

function consoleRunCommand(rawLine) {
  const raw = String(rawLine || '').trim();
  if (!raw) return;
  consolePrint('> ' + raw, 'console-echo');
  const res = executeCommand(raw, { source: 'console' });
  if (res.clearLog && consoleLogEl) consoleLogEl.innerHTML = '';
  for (const line of res.lines || []) {
    consolePrint(line.text, line.type === 'err' ? 'console-err' : (line.type === 'ok' ? 'console-ok' : ''));
  }
  if (res.close) closeConsole();
}

function openConsole() {
  if (consoleOpen || !worldStarted || photoMode || player.paused || debugOverlayOpen() || inventoryOpen) return;
  if (!devConsoleEl || !consoleInputEl || !consoleLogEl) return;
  consoleOpen = true;
  // Сначала штатная пауза (мир замирает, захват мыши снимается), затем
  // прячем панель паузы и показываем консоль.
  pauseGame();
  if (pauseEl) pauseEl.classList.add('hidden');
  player.uiOpen = true;
  devConsoleEl.classList.remove('hidden');
  const title = document.getElementById('console-title');
  if (title) title.textContent = tr('Консоль');
  const hint = document.getElementById('console-hint');
  if (hint) hint.textContent = tr('T — консоль · Esc — закрыть');
  consoleInputEl.placeholder = tr('Команда… (/help — список)');
  if (!consoleLogEl.children.length) consolePrint(tr('Добро пожаловать в консоль. /help — список команд.'), 'console-ok');
  consoleInputEl.value = '';
  consoleHistoryPos = consoleHistory.length;
  setTimeout(() => { try { consoleInputEl.focus(); } catch { /* ignore */ } }, 0);
}

function closeConsole() {
  if (!consoleOpen) return;
  consoleOpen = false;
  consoleResumeGuard = performance.now() + 350;
  if (devConsoleEl) devConsoleEl.classList.add('hidden');
  if (consoleInputEl) { try { consoleInputEl.blur(); } catch { /* ignore */ } }
  // Возвращаемся в игру тем же путём, что и с паузы.
  if (player.paused) startPlaying();
  else { player.uiOpen = false; }
}

if (consoleInputEl) {
  consoleInputEl.addEventListener('keydown', (e) => {
    // Скрытый input сохраняет фокус после закрытия консоли; без этой проверки
    // его обработчик перехватывал бы T и не давал открыть консоль снова.
    if (!consoleOpen) return;
    if (e.code === 'Enter') {
      e.preventDefault();
      const line = consoleInputEl.value;
      if (line.trim()) {
        consoleHistory.push(line);
        if (consoleHistory.length > 60) consoleHistory.shift();
        consoleRunCommand(line);
      }
      consoleInputEl.value = '';
      consoleHistoryPos = consoleHistory.length;
      return;
    }
    if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
      e.preventDefault();
      if (!consoleHistory.length) return;
      if (e.code === 'ArrowUp') consoleHistoryPos = Math.max(0, consoleHistoryPos - 1);
      else consoleHistoryPos = Math.min(consoleHistory.length, consoleHistoryPos + 1);
      consoleInputEl.value = consoleHistoryPos < consoleHistory.length ? consoleHistory[consoleHistoryPos] : '';
      return;
    }
    // Пустой ввод + T — закрыть консоль той же клавишей, которой открыли.
    if (e.code === 'KeyT' && consoleInputEl.value === '') { e.preventDefault(); e.stopPropagation(); closeConsole(); return; }
    e.stopPropagation();
  });
}
if (devConsoleEl) devConsoleEl.addEventListener('click', (e) => {
  if (consoleInputEl && e.target !== consoleInputEl) { try { consoleInputEl.focus(); } catch { /* ignore */ } }
});
// Escape закрывает консоль до того, как его увидит обработчик паузы.
window.addEventListener('keydown', (e) => {
  if (!consoleOpen || e.code !== 'Escape') return;
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();
  closeConsole();
}, true);

// ---------- Компьютер (v1.3.1) ----------
let computerOpen = false;
let computerOrigin = null;
let computerRunner = null;
const computerEl = document.getElementById('computer-ui');
const computerRowsEl = document.getElementById('computer-rows');
const computerStatusEl = document.getElementById('computer-status');
const computerRunBtn = document.getElementById('computer-run');
const computerSaveBtn = document.getElementById('computer-save');
const computerAddBtn = document.getElementById('computer-add');
const computerCloseBtn = document.getElementById('computer-close');

function computerLog(text, type = 'info') {
  if (!computerStatusEl) return;
  const line = document.createElement('div');
  line.className = 'computer-log-line' + (type === 'err' ? ' err' : (type === 'ok' ? ' ok' : ''));
  line.textContent = String(text);
  computerStatusEl.appendChild(line);
  while (computerStatusEl.children.length > 120) computerStatusEl.removeChild(computerStatusEl.firstChild);
  computerStatusEl.scrollTop = computerStatusEl.scrollHeight;
}
function computerClearLog() { if (computerStatusEl) computerStatusEl.innerHTML = ''; }

function computerReadRows() {
  if (!computerRowsEl) return [];
  return [...computerRowsEl.querySelectorAll('input.computer-command')].map((el) => el.value);
}
function computerRenumberRows() {
  if (!computerRowsEl) return;
  [...computerRowsEl.querySelectorAll('.computer-row')].forEach((row, i) => {
    const no = row.querySelector('.computer-line-no');
    if (no) no.textContent = String(i + 1);
  });
}
function computerBuildRows(lines = []) {
  if (!computerRowsEl) return;
  computerRowsEl.innerHTML = '';
  const src = Array.isArray(lines) && lines.length ? lines : [''];
  for (const line of src.slice(0, MAX_PROGRAM_LINES)) computerAppendRow(line);
  computerRenumberRows();
}
function computerAppendRow(value = '') {
  if (!computerRowsEl) return;
  const row = document.createElement('div');
  row.className = 'computer-row';
  const no = document.createElement('span');
  no.className = 'computer-line-no';
  row.appendChild(no);
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'computer-command';
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.setAttribute('data-i18n-skip', '');
  input.placeholder = tr('Команда… например /setblock ~ ~-1 ~ stone');
  input.value = String(value ?? '');
  input.addEventListener('keydown', (e) => {
    if (e.code === 'Enter') { e.preventDefault(); runComputerProgram(); }
    e.stopPropagation();
  });
  row.appendChild(input);
  const makeBtn = (act, symbol, titleKey) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'computer-mini';
    b.textContent = symbol;
    b.title = tr(titleKey);
    b.setAttribute('aria-label', tr(titleKey));
    b.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      const lines = computerReadRows();
      const i = [...computerRowsEl.querySelectorAll('.computer-row')].indexOf(row);
      if (act === 'up' && i > 0) { [lines[i - 1], lines[i]] = [lines[i], lines[i - 1]]; }
      else if (act === 'down' && i >= 0 && i < lines.length - 1) { [lines[i + 1], lines[i]] = [lines[i], lines[i + 1]]; }
      else if (act === 'del') {
        lines.splice(i, 1);
        if (!lines.length) lines.push('');
      } else return;
      computerBuildRows(lines);
      const j = act === 'up' ? Math.max(0, i - 1) : (act === 'down' ? Math.min(lines.length - 1, i + 1) : Math.min(i, lines.length - 1));
      const next = computerRowsEl.querySelectorAll('input.computer-command')[j];
      if (next) next.focus();
    });
    return b;
  };
  row.appendChild(makeBtn('up', '↑', 'Переместить команду выше'));
  row.appendChild(makeBtn('down', '↓', 'Переместить команду ниже'));
  row.appendChild(makeBtn('del', '✕', 'Удалить команду'));
  computerRowsEl.appendChild(row);
}

function refreshComputerLanguage() {
  const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
  set('computer-title', tr('Компьютер'));
  set('computer-hint', tr('Список команд выполняется по очереди с паузой 0,2 с. ~ и {x}/{y}/{z} считаются от этого блока.'));
  set('computer-save', tr('Сохранить'));
  set('computer-run', tr('Выполнить'));
  set('computer-close', tr('Закрыть'));
  set('computer-add', tr('+ Добавить команду'));
  set('computer-help-title', tr('Подсказка'));
  set('computer-help', tr('Доступны все команды консоли, а также /setblock, /fill, /life и /reset. /fill — до 4096 блоков. Максимум 64 строки; ошибка останавливает программу. /reset требует подтверждения и останавливает программу.'));
  set('computer-status-title', tr('Журнал'));
  if (computerRowsEl) {
    for (const el of computerRowsEl.querySelectorAll('input.computer-command')) {
      el.placeholder = tr('Команда… например /setblock ~ ~-1 ~ stone');
    }
  }
}

function computerRunnerEvent(ev) {
  if (!ev) return;
  if (ev.type === 'start') {
    if (computerRunBtn) computerRunBtn.disabled = true;
    computerLog(tf('Запуск программы: {n} команд.', { n: ev.count }), 'info');
    return;
  }
  if (ev.type === 'result') {
    const res = ev.result || {};
    if (res.clearLog) computerClearLog();
    for (const line of res.lines || []) computerLog(line.text, line.type || (ev.ok ? 'ok' : 'err'));
    if (ev.ok === false) computerLog(tf('Ошибка в строке {n}: {err}', { n: ev.index + 1, err: ev.error || 'error' }), 'err');
    if (res.stopProgram && computerRunner && computerRunner.running) computerRunner.stop('reset');
    if (res.close) closeComputerUI();
    return;
  }
  if (ev.type === 'end') {
    if (computerRunBtn) computerRunBtn.disabled = false;
    if (ev.reason === 'done') computerLog(tf('Программа выполнена: {n} команд.', { n: ev.count }), 'ok');
    else if (ev.reason === 'error') computerLog(tf('Программа остановлена из-за ошибки: {err}', { err: ev.error || 'error' }), 'err');
    else if (ev.reason === 'reset') computerLog(tr('Программа остановлена: ожидает подтверждения /reset.'), 'info');
    else computerLog(tr('Программа остановлена.'), 'info');
  }
}
if (computerRunner === null) {
  computerRunner = new ProgramRunner({
    execute: (line, meta) => executeCommand(line, { source: 'computer', origin: meta.origin }),
  });
}

function saveComputerProgram({ quiet = false } = {}) {
  if (!computerOrigin) return false;
  const raw = computerReadRows();
  const nonEmpty = raw.filter((l) => cleanProgramLine(l));
  if (nonEmpty.length > MAX_PROGRAM_LINES) {
    computerLog(tf('Слишком много команд: {n}. Максимум — {max}.', { n: nonEmpty.length, max: MAX_PROGRAM_LINES }), 'err');
    return false;
  }
  const lines = normalizeProgram(raw);
  world.setProgram(computerOrigin.x, computerOrigin.y, computerOrigin.z, lines);
  persistCurrentWorld(true);
  if (!quiet) {
    computerLog(tf('Программа сохранена: {n} команд.', { n: lines.length }), 'ok');
    computerBuildRows(lines);
  }
  return true;
}

function runComputerProgram() {
  if (!computerOrigin) return false;
  if (computerRunner && computerRunner.running) return false;
  const raw = computerReadRows();
  const nonEmpty = raw.filter((l) => cleanProgramLine(l));
  if (!nonEmpty.length) { computerLog(tr('Добавьте хотя бы одну команду.'), 'err'); return false; }
  if (nonEmpty.length > MAX_PROGRAM_LINES) {
    computerLog(tf('Слишком много команд: {n}. Максимум — {max}.', { n: nonEmpty.length, max: MAX_PROGRAM_LINES }), 'err');
    return false;
  }
  if (!saveComputerProgram({ quiet: true })) return false;
  const lines = normalizeProgram(raw);
  const started = computerRunner.start(lines, computerOrigin, { onEvent: computerRunnerEvent });
  if (!started.ok) {
    computerLog(tf('Не удалось запустить программу: {err}', { err: started.error }), 'err');
    return false;
  }
  return true;
}

function openComputer(hit) {
  if (computerOpen) return true;
  if (!hit || !computerEl || !worldStarted) return true;
  if (computerRunner && computerRunner.running) { flashHint(tr('Программа ещё выполняется')); return true; }
  computerOpen = true;
  computerOrigin = { x: hit.x, y: hit.y, z: hit.z };
  pauseGame();
  if (pauseEl) pauseEl.classList.add('hidden');
  player.uiOpen = true;
  refreshComputerLanguage();
  computerClearLog();
  const program = world.getProgram(hit.x, hit.y, hit.z);
  computerBuildRows(program || ['']);
  computerEl.classList.remove('hidden');
  computerLog(tr('Компьютер открыт. Программа хранится в этом блоке; при сносе блока она удаляется.'), 'info');
  const first = computerRowsEl ? computerRowsEl.querySelector('input.computer-command') : null;
  setTimeout(() => { try { first?.focus(); } catch { /* ignore */ } }, 0);
  return true;
}

function closeComputerUI() {
  if (!computerOpen) return;
  computerOpen = false;
  if (computerRunner && computerRunner.running) computerRunner.cancel();
  computerOrigin = null;
  if (computerEl) computerEl.classList.add('hidden');
  for (const el of computerRowsEl ? computerRowsEl.querySelectorAll('input') : []) { try { el.blur(); } catch { /* ignore */ } }
  if (player.paused) startPlaying();
  else player.uiOpen = false;
}

if (computerSaveBtn) computerSaveBtn.addEventListener('click', (e) => { e.preventDefault(); saveComputerProgram(); });
if (computerRunBtn) computerRunBtn.addEventListener('click', (e) => { e.preventDefault(); runComputerProgram(); });
if (computerCloseBtn) computerCloseBtn.addEventListener('click', (e) => { e.preventDefault(); closeComputerUI(); });
if (computerAddBtn) computerAddBtn.addEventListener('click', (e) => {
  e.preventDefault();
  const count = computerReadRows().length;
  if (count >= MAX_PROGRAM_LINES) {
    computerLog(tf('Слишком много команд: {n}. Максимум — {max}.', { n: count, max: MAX_PROGRAM_LINES }), 'err');
    return;
  }
  computerAppendRow('');
  computerRenumberRows();
  const inputs = computerRowsEl ? computerRowsEl.querySelectorAll('input.computer-command') : [];
  inputs[inputs.length - 1]?.focus();
});
if (computerEl) computerEl.addEventListener('click', (e) => { if (e.target === computerEl) closeComputerUI(); });
window.addEventListener('keydown', (e) => {
  if (!computerOpen || e.code !== 'Escape') return;
  e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  closeComputerUI();
}, true);

// ---------- /reset: двойное подтверждение и перегенерация ----------
let pendingReset = null;
const resetConfirm1El = document.getElementById('reset-confirm-1');
const resetConfirm2El = document.getElementById('reset-confirm-2');

function refreshResetLanguage() {
  const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
  set('reset-title-1', tr('ВЫ УВЕРЕНЫ?'));
  set('reset-no-1', tr('Нет, я случайно!'));
  set('reset-yes-1', tr('Я знаю что делаю, не мешайте!'));
  set('reset-title-2', tr('ТОЧНО!?'));
  set('reset-no-2', tr('Нет, я опять случайно нажал!'));
  set('reset-yes-2', tr('ДА, ДА! Я УВЕРЕН В ЭТОМ!!!'));
  if (pendingReset) {
    set('reset-summary-1', tf('Мир будет перегенерирован. Новый сид: {seed}. Правки блоков будут стёрты, программы Компьютеров сохранятся.', { seed: pendingReset.seed }));
    set('reset-summary-2', tf('Последнее предупреждение. Сид: {seed}. Это действие нельзя отменить кнопкой «Назад»; старые правки останутся только в версиях.', { seed: pendingReset.seed }));
  }
}
function notifyCommandSource(source, text, type = 'info') {
  if (source === 'console') {
    consolePrint(text, type === 'err' ? 'console-err' : (type === 'ok' ? 'console-ok' : ''));
  } else if (source === 'computer') {
    computerLog(text, type);
  } else {
    flashHint(text);
  }
}
function hideResetModals() {
  if (resetConfirm1El) resetConfirm1El.classList.add('hidden');
  if (resetConfirm2El) resetConfirm2El.classList.add('hidden');
}
function requestResetConfirmation(seed, source, mode = 'same') {
  pendingReset = { seed: Number(seed) | 0, source, mode };
  refreshResetLanguage();
  if (resetConfirm2El) resetConfirm2El.classList.add('hidden');
  if (resetConfirm1El) resetConfirm1El.classList.remove('hidden');
  setTimeout(() => { try { document.getElementById('reset-no-1')?.focus(); } catch { /* ignore */ } }, 0);
}
function cancelResetConfirmation() {
  if (!pendingReset) { hideResetModals(); return; }
  const { source } = pendingReset;
  pendingReset = null;
  hideResetModals();
  notifyCommandSource(source, tr('Перегенерация мира отменена.'), 'info');
}
function confirmResetFirst() {
  if (!pendingReset) return;
  if (resetConfirm1El) resetConfirm1El.classList.add('hidden');
  if (resetConfirm2El) resetConfirm2El.classList.remove('hidden');
  setTimeout(() => { try { document.getElementById('reset-no-2')?.focus(); } catch { /* ignore */ } }, 0);
}
async function confirmResetSecond() {
  if (!pendingReset) return;
  const plan = pendingReset;
  pendingReset = null;
  hideResetModals();
  await performWorldReset(plan);
}
async function performWorldReset(plan) {
  if (!activeWorld) {
    notifyCommandSource(plan.source, tr('Не удалось перегенерировать мир: нет активного мира.'), 'err');
    return;
  }
  const id = activeWorld.id, sid = activeWorld.storageId;
  // Главный предохранитель: после очистки и до перезагрузки никакой
  // автосейв/beforeunload не должен вернуть старые правки обратно.
  suppressAutoSave = true;
  try {
    // Сохраняем текущее состояние и программы, затем делаем снимок для «Версий».
    world.saveEdits();
    try { captureVersionBeforeSave(sid, { now: Date.now(), reason: 'auto' }); } catch { /* не мешаем сбросу */ }
    storage.removeItem(EDITS_PREFIX + sid);
    storage.removeItem(META_PREFIX + sid);
    // Программы лежат в отдельном ключе и намеренно не удаляются.
    const updated = touchWorldRecord(id, {
      now: Date.now(), played: true, seed: plan.seed, player: null, life: 'play',
    });
    if (updated) activeWorld = updated;
    const target = worldUrl(id, true);
    if (storage.mode === 'indexeddb') {
      await storage.flush();
      location.href = target;
    } else {
      location.href = target;
    }
  } catch (err) {
    suppressAutoSave = false;
    notifyCommandSource(plan.source, tf('Не удалось перегенерировать мир: {err}', { err: String(err && err.message ? err.message : err) }), 'err');
  }
}
document.getElementById('reset-no-1')?.addEventListener('click', (e) => { e.preventDefault(); cancelResetConfirmation(); });
document.getElementById('reset-yes-1')?.addEventListener('click', (e) => { e.preventDefault(); confirmResetFirst(); });
document.getElementById('reset-no-2')?.addEventListener('click', (e) => { e.preventDefault(); cancelResetConfirmation(); });
document.getElementById('reset-yes-2')?.addEventListener('click', (e) => { e.preventDefault(); confirmResetSecond(); });
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Escape' || !pendingReset) return;
  e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  cancelResetConfirmation();
}, true);

// ---------- Спавн ----------
function findSpawn() {
  for (let r = 0; r < 40; r += 2) {
    for (let a = 0; a < Math.PI * 2; a += 0.4) {
      const x = Math.floor(Math.cos(a) * r * 4);
      const z = Math.floor(Math.sin(a) * r * 4);
      const h = world.continentAt(x, z);
      const b = biomeAt(x, z, world.noise, h, WATER_LEVEL);
      // Не спавним в лавовом море и в вулканических равнинах: там нет урона,
      // но игрок может появиться над руслом лавы. Ищем обычную сушу.
      if (b !== 'lava_sea' && b !== 'volcanic' && h > WATER_LEVEL + 2 && h < HEIGHT - 20) {
        return { x, z, h };
      }
    }
  }
  return { x: 0, z: 0, h: world.continentAt(0, 0) };
}

// Точка «с видом»: ищем воду в радиусе 40 блоков от спавна и ставим камеру
// так, чтобы смотреть на неё с берега. Возвращает null, если воды рядом нет.
function findScenicView(spawn) {
  let best = null;
  for (let r = 8; r <= 40; r += 4) {
    for (let a = 0; a < Math.PI * 2; a += 0.5) {
      const wx = Math.round(spawn.x + Math.cos(a) * r);
      const wz = Math.round(spawn.z + Math.sin(a) * r);
      if (world.continentAt(wx, wz) > WATER_LEVEL) continue;
      best = { x: wx, z: wz };
      break;
    }
    if (best) break;
  }
  if (!best) return null;
  // Становимся на расстоянии 14 блоков от воды и смотрим на неё.
  const dx = best.x - spawn.x, dz = best.z - spawn.z;
  const len = Math.hypot(dx, dz) || 1;
  const px = Math.round(best.x - (dx / len) * 14);
  const pz = Math.round(best.z - (dz / len) * 14);
  const h = world.continentAt(px, pz);
  if (h <= WATER_LEVEL) return null;
  // yaw = направление взгляда в системе игрока (см. Player.lookDirection):
  // forward = (−sin(yaw), ·, −cos(yaw)), нужен вектор от точки к воде.
  const fx = best.x - px, fz = best.z - pz;
  const yaw = Math.atan2(-fx, -fz);
  return { x: px + 0.5, y: h + 1.05, z: pz + 0.5, yaw };
}

// ---------- Старт ----------
let worldStarted = false;
let starting = false;

const yieldFrame = () => new Promise((res) => setTimeout(res, 0));

async function boot(onProgress) {
  const spawn = findSpawn();
  const fallbackState = {
    x: spawn.x + 0.5, y: spawn.h + 2.2, z: spawn.z + 0.5,
    yaw: Math.PI * 0.3, pitch: -0.12, selectedSlot: 0, hotbar: null,
    timeOfDay: 0.25, flying: false,
  };
  const savedState = normalizePlayerState(activeWorld?.player || null, fallbackState);
  const trySavedPos = !!(savedState && savedState.y >= 1 && savedState.y <= HEIGHT - 2);
  if (trySavedPos) {
    // Загружаем чанки вокруг сохранённой позиции, а не только вокруг спавна.
    player.setPosition(savedState.x, savedState.y, savedState.z);
    player.yaw = savedState.yaw;
    player.pitch = savedState.pitch;
  } else {
    player.setPosition(spawn.x + 0.5, spawn.h + 2.2, spawn.z + 0.5);
    player.yaw = Math.PI * 0.3;
    player.pitch = -0.12;
  }

  updateQueue();
  const targets = chunkQueue.slice();
  const total = targets.length;
  let done = 0;
  for (const { cx, cz } of targets) {
    world.ensureChunk(cx, cz);
    done++;
    if (done % 4 === 0) {
      onProgress?.(total ? done / total * 0.7 : 0, `${tr('Генерация рельефа…')} ${done}/${total}`);
      await yieldFrame();
    }
  }
  if (total && done % 4 !== 0) {
    onProgress?.(0.7, `${tr('Генерация рельефа…')} ${done}/${total}`);
    await yieldFrame();
  }

  updateQueue();
  const near = chunkQueue.slice(0, 20);
  let built = 0;
  for (const { cx, cz } of near) {
    const c = world.getChunk(cx, cz);
    if (!c) continue;
    chunkMeshesFor(scene, world, c, materials, atlas, biomeTints);
    built++;
    if (near.length) {
      onProgress?.(0.7 + built / near.length * 0.28, `${tr('Построение геометрии…')} ${built}/${near.length}`);
    }
    await yieldFrame();
  }

  let restoredPosition = false;
  if (trySavedPos && isSafePlayerPosition(world, savedState.x, savedState.y, savedState.z, isSolid)) {
    player.setPosition(savedState.x, savedState.y, savedState.z);
    player.yaw = savedState.yaw;
    player.pitch = savedState.pitch;
    player.flying = savedState.flying;
    player.update(0.016);
    restoredPosition = true;
  } else {
    // Поставить игрока на твёрдую поверхность (не в блок и не в воду).
    let y = Math.min(spawn.h + 1, HEIGHT - 3);
    for (let tryY = y; tryY < HEIGHT - 3; tryY++) {
      const below = world.blockAt(spawn.x, tryY - 1, spawn.z);
      const here = world.blockAt(spawn.x, tryY, spawn.z);
      const above = world.blockAt(spawn.x, tryY + 1, spawn.z);
      if (isSolid(below) && !isSolid(here) && !isSolid(above)) { y = tryY; break; }
    }
    player.setPosition(spawn.x + 0.5, y + 0.2, spawn.z + 0.5);
    player.update(0.016);
    // Сохранённая позиция оказалась внутри блоков/вне мира — подгружаем
    // окрестность спавна. Иначе загруженные дальние чанки просто уйдут из виду.
    if (trySavedPos) updateQueue();

    // «Вау» с первых секунд: спавн с видом на воду, если она есть в пределах
    // 40 блоков. Для нового мира или аварийного спавна.
    if (!savedState || !trySavedPos) {
      const viewpoint = findScenicView(spawn);
      if (viewpoint) {
        player.setPosition(viewpoint.x, viewpoint.y, viewpoint.z);
        player.yaw = viewpoint.yaw;
        player.pitch = -0.10;
      }
    }
  }

  // Восстанавливаем выбранный слот, раскладку хотбара, время суток и полёт.
  if (savedState) {
    if (Array.isArray(savedState.hotbar)) {
      for (let i = 0; i < HOTBAR_SIZE; i++) {
        const id = savedState.hotbar[i];
        if (id !== null && PLACEABLE.includes(id)) hotbarSlots[i] = id;
      }
    }
    activeSlot = Math.max(0, Math.min(HOTBAR_SIZE - 1, savedState.selectedSlot));
    timeOfDay = savedState.timeOfDay;
    if (!restoredPosition) player.flying = false;
    updateDayNight(true);
  }

  buildHotbar();
  buildInventory();
  updateToolUI();
  starting = false;
  worldStarted = true;
  document.body.classList.add('in-game');
}

// ---------- День и ночь ----------
const SUN_DIR = new THREE.Vector3();
const DUSK_COLOR = new THREE.Color(0xff9a5a);
const FLASH_COLOR = new THREE.Color(0xe7f0ff);
const NIGHT_HEMI_SKY = new THREE.Color(0x22315e);
const NIGHT_HEMI_GROUND = new THREE.Color(0x101322);
const DAY_HEMI_SKY = new THREE.Color(0xdff0ff);
const DAY_HEMI_GROUND = new THREE.Color(0x6a7a5a);

// Плавная функция освещённости суток: 1 днём, 0 ночью, 0..1 на заре/закате.
// Своя smoothstep, а не THREE.MathUtils: MathUtils в сборке three доступен,
// но зависимость от него ничем не оправдана, а его отсутствие трижды
// роняло именно эту функцию (ошибка в кадре → время суток не двигалось).
function smoothstep01(x, lo, hi) {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}
function daylightAt(t) {
  // t=0.25 полдень, t=0.75 полночь.
  // Раньше здесь было sin((t − 0.25)·2π) — знак перепутан: на t=0.25
  // получался sin(0)=0, и полдень выглядел сумерками, а t=0.5 (вечер) —
  // полным днём. Солнце выше всего в полдень: cos(2π(t − 0.25)).
  const sunHeight = Math.cos((t - 0.25) * Math.PI * 2); // 1 — полдень, −1 — полночь
  // День почти до горизонта, затем быстрые сумерки. Границы подобранs по
  // тестам: синус на полпути между полднем и горизонтом = 0.707, и это
  // должно быть уже «полный день» — иначе день выглядел сумеречным.
  return smoothstep01(sunHeight, -0.05, 0.45);
}

function updateDayNight(force = false) {
  const t = timeOfDay;
  // Направление солнца согласовано с daylightAt: в полдень (t=0.25) оно
  // в зените, к 18:00 опускается к горизонту. Раньше здесь стоял sin(ang)
  // для высоты — солнце оказывалось в зените вечером, а в полдень висело
  // у горизонта огромным диском и давало длинные тени при дневном свете.
  const ang = (t - 0.25) * Math.PI * 2;
  const sx = Math.sin(ang), cy = Math.cos(ang);
  SUN_DIR.set(sx * 0.85, cy, sx * 0.45).normalize();
  if (SUN_DIR.y < 0.02) {
    // Ночью «солнце» превращается в луну (слабая подсветка сверху).
    SUN_DIR.set(-sx * 0.6, Math.max(0.25, -cy * 0.9), -sx * 0.35).normalize();
  }

  daylight = daylightAt(t);
  // Сила света: днём полная, ночью ~0.16 — в MC ночью светло ровно настолько,
  // чтобы различать контуры, но тени от факелов были заметны.
  const sunK = 0.16 + 0.84 * daylight;
  sun.intensity = baseSettings.sunIntensity * sunK;
  hemi.intensity = baseSettings.hemiIntensity * (0.22 + 0.78 * daylight);
  ambient.intensity = baseSettings.ambientIntensity * (0.35 + 0.65 * daylight);

  // Цвета: на закате тёплые, ночью холодные синие.
  const dusk = Math.max(0, 1 - Math.abs(daylight - 0.5) * 2) * (daylight > 0.02 ? 1 : 0);
  sun.color.copy(new THREE.Color(0xfff2d8));
  if (dusk > 0.01) sun.color.lerp(DUSK_COLOR, dusk * 0.55);
  hemi.color.copy(DAY_HEMI_SKY).lerp(NIGHT_HEMI_SKY, 1 - daylight);
  hemi.groundColor.copy(DAY_HEMI_GROUND).lerp(NIGHT_HEMI_GROUND, 1 - daylight);
  scene.fog.color.copy(SKY_FOG_COLOR).multiplyScalar(0.10 + 0.90 * daylight);
  // Вспышка молнии кратко подсвечивает сцену и туман.
  const flash = weather.state.flash;
  if (flash > 0.001) {
    sun.intensity += flash * 2.2;
    hemi.intensity += flash * 1.5;
    ambient.intensity += flash * 1.0;
    scene.fog.color.lerp(FLASH_COLOR, Math.min(0.65, flash * 0.55));
  }

  // Небо
  sky.material.uniforms.uDay.value = daylight;
  sky.material.uniforms.uDuskMix.value = dusk;
  sky.material.uniforms.uSunDir.value.copy(SUN_DIR);

  // Шейдеры: факелы ночью чуть ярче (см. AERIAL_FRAGMENT)
  shaderUniforms.uDay.value = daylight;
  shaderUniforms.uSkyColor.value.copy(SKY_FOG_COLOR).multiplyScalar(0.10 + 0.90 * daylight);

  // Постобработка: ночная тонировка
  post.material.uniforms.uDay.value = daylight;

  renderer.shadowMap.needsUpdate = true;
  return force;
}

function tickDayNight(dt) {
  if (dayNightEnabled) {
    const len = Math.max(60, dayLengthMinutes * 60);
    timeOfDay = (timeOfDay + dt / len) % 1;
  }
  // Обновляем освещение только когда заметно поменялось: пересчёт цветов
  // каждый кадр — это лишние аллокации и дёрганье shadow map.
  const prev = daylight;
  const now = daylightAt(timeOfDay);
  if (Math.abs(now - prev) > 0.004 || Math.abs(sun.position.x) < 1e-9) {
    updateDayNight();
  }
}

// ---------- Фоторежим ----------
// Свободная камера: WASD + Пробел/Shift, обзор — перетаскиванием мыши.
// HUD скрывается CSS-классом body.photo-mode, а экспорт рисует PNG с
// водяным знаком сида прямо из WebGL-канваса.
const photo = {
  pos: new THREE.Vector3(),
  yaw: 0,
  pitch: 0,
  keys: new Set(),
  dragging: false,
  hintTimer: 0,
};
let activeColorblind = 'off';

function enterPhotoMode() {
  if (!worldStarted || photoMode) return;
  if (inventoryOpen) hideInventory();
  pauseEl.classList.add('hidden');
  ui.hideAll();
  photo.pos.set(player.pos.x, player.pos.y + player.eyeHeight(), player.pos.z);
  photo.yaw = player.yaw;
  photo.pitch = player.pitch;
  photo.keys.clear();
  photo.dragging = false;
  photoMode = true;
  document.body.classList.add('photo-mode');
  document.body.classList.remove('inv-open');
  player.enabled = false;
  player.lockedOut = true;
  player.paused = false;
  player.keys.clear();
  mouseLeftDown = false;
  breakProg.reset();
  if (document.pointerLockElement) document.exitPointerLock();
  player.setCursorHidden(false);
  const bar = document.getElementById('photo-bar');
  if (bar) bar.classList.remove('hidden');
  updatePhotoBar();
  updateToolUI();
  flashPhotoHint(tr('Фоторежим включён · P / Esc — выход'));
}

function exitPhotoMode() {
  if (!photoMode) return;
  photoMode = false;
  photo.keys.clear();
  photo.dragging = false;
  document.body.classList.remove('photo-mode');
  const bar = document.getElementById('photo-bar');
  if (bar) bar.classList.add('hidden');
  player.lockedOut = false;
  player.enabled = true;
  player.paused = false;
  player.uiOpen = false;
  camera.position.copy(player.eyePositionSteady());
  camera.rotation.order = 'YXZ';
  player.applyToCamera(0);
  player.setCursorHidden(true);
  updateToolUI();
  player.tryLock();
}

function updatePhotoBar() {
  const exp = document.getElementById('btn-photo-export');
  if (exp) exp.textContent = tr('Экспорт PNG');
  const exit = document.getElementById('btn-photo-exit');
  if (exit) exit.textContent = tr('Выйти');
  const controls = document.getElementById('photo-controls');
  if (controls) controls.textContent = tr('WASD — движение · Пробел / Shift — вверх / вниз · Ctrl — быстрее · ЛКМ + мышь — обзор · P / Esc — выход');
}

function flashPhotoHint(text) {
  const el = document.getElementById('photo-hint');
  if (!el) return;
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(photo.hintTimer);
  photo.hintTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function updatePhotoCamera(dt) {
  const k = photo.keys;
  const boost = (k.has('ControlLeft') || k.has('ControlRight')) ? 3 : 1;
  const speed = 10 * boost * dt;
  const sin = Math.sin(photo.yaw), cos = Math.cos(photo.yaw);
  let fwd = 0, side = 0, up = 0;
  if (k.has('KeyW') || k.has('ArrowUp')) fwd += 1;
  if (k.has('KeyS') || k.has('ArrowDown')) fwd -= 1;
  if (k.has('KeyD') || k.has('ArrowRight')) side += 1;
  if (k.has('KeyA') || k.has('ArrowLeft')) side -= 1;
  if (k.has('Space')) up += 1;
  if (k.has('ShiftLeft') || k.has('ShiftRight')) up -= 1;
  photo.pos.x += (-sin * fwd + cos * side) * speed;
  photo.pos.z += (-cos * fwd - sin * side) * speed;
  photo.pos.y = Math.max(-20, Math.min(HEIGHT + 40, photo.pos.y + up * speed));
  camera.position.copy(photo.pos);
  camera.rotation.order = 'YXZ';
  camera.rotation.set(photo.pitch, photo.yaw, 0);
}

const PHOTO_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight',
  'ControlLeft', 'ControlRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
window.addEventListener('keydown', (e) => {
  if (!photoMode) return;
  if (e.code === 'Escape' || e.code === 'KeyP') { e.preventDefault(); exitPhotoMode(); return; }
  if (e.code === 'F2') { e.preventDefault(); exportPhoto(); return; }
  if (PHOTO_KEYS.has(e.code)) { e.preventDefault(); photo.keys.add(e.code); }
});
window.addEventListener('keyup', (e) => { if (photoMode) photo.keys.delete(e.code); });
window.addEventListener('blur', () => { if (photoMode) { photo.keys.clear(); photo.dragging = false; } });
document.addEventListener('mousemove', (e) => {
  if (!photoMode || !photo.dragging) return;
  const sens = 0.0024 * (player.tuning.mouseSensitivity || 1);
  photo.yaw -= (e.movementX || 0) * sens;
  photo.pitch -= (e.movementY || 0) * sens * (player.tuning.invertY ? -1 : 1);
  const lim = Math.PI / 2 - 0.001;
  photo.pitch = Math.max(-lim, Math.min(lim, photo.pitch));
});
renderer.domElement.addEventListener('mousedown', (e) => {
  if (!photoMode || e.button !== 0) return;
  photo.dragging = true;
  e.preventDefault();
});
window.addEventListener('mouseup', () => { photo.dragging = false; });

const COLORBLIND_MATRICES = {
  protanopia: [[0.567, 0.433, 0], [0.558, 0.442, 0], [0, 0.242, 0.758]],
  deuteranopia: [[0.625, 0.375, 0], [0.7, 0.3, 0], [0, 0.3, 0.7]],
  tritanopia: [[0.95, 0.05, 0], [0, 0.433, 0.567], [0, 0.475, 0.525]],
};
function applyColorblindPixels(ctx, w, h, mode) {
  const m = COLORBLIND_MATRICES[mode];
  if (!m) return;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    d[i] = Math.max(0, Math.min(255, m[0][0] * r + m[0][1] * g + m[0][2] * b));
    d[i + 1] = Math.max(0, Math.min(255, m[1][0] * r + m[1][1] * g + m[1][2] * b));
    d[i + 2] = Math.max(0, Math.min(255, m[2][0] * r + m[2][1] * g + m[2][2] * b));
  }
  ctx.putImageData(img, 0, 0);
}

function exportPhoto() {
  if (!worldStarted) return;
  try {
    // Рисуем актуальный кадр синхронно и сразу копируем его в 2D-канвас.
    const t = clock.elapsedTime;
    updatePhotoCamera(0);
    sky.position.copy(camera.position);
    post.render(scene, camera, t);
    const src = renderer.domElement;
    const canvas = document.createElement('canvas');
    canvas.width = src.width; canvas.height = src.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(src, 0, 0);
    // В прямом (не HDR) режиме цветокоррекции нет — применяем матрицу вручную.
    if (post.mode === 'direct' && activeColorblind !== 'off') {
      applyColorblindPixels(ctx, canvas.width, canvas.height, activeColorblind);
    }
    const unit = Math.max(1, canvas.width / 1600);
    const fontSize = Math.round(24 * unit);
    const pad = Math.round(22 * unit);
    const label = `Carbocraft · seed ${SEED}`;
    ctx.font = `600 ${fontSize}px "Segoe UI", Arial, sans-serif`;
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(label).width;
    const bx = canvas.width - tw - pad * 2;
    const by = canvas.height - fontSize - pad * 2;
    ctx.fillStyle = 'rgba(8, 12, 18, 0.62)';
    ctx.fillRect(bx, by, tw + pad * 1.6, fontSize * 1.75);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = Math.max(1, unit);
    ctx.strokeRect(bx + 0.5, by + 0.5, tw + pad * 1.6 - 1, fontSize * 1.75 - 1);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.fillText(label, bx + pad * 0.8, by + fontSize * 0.9);

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const name = `carbocraft-seed-${SEED}-${stamp}.png`;
    canvas.toBlob((blob) => {
      if (!blob) { flashPhotoHint(tr('Экспорт не удался')); return; }
      photo.lastExport = {
        name, width: canvas.width, height: canvas.height, watermark: label,
        type: blob.type, size: blob.size,
      };
      // Копия снимка попадает во внутриигровую галерею (data URL в хранилище).
      try {
        const reader = new FileReader();
        reader.onload = () => {
          const item = addGalleryPhoto({
            dataUrl: String(reader.result || ''), seed: SEED, createdAt: Date.now(),
            width: canvas.width, height: canvas.height, name, watermark: label,
          });
          if (item) {
            photo.lastGalleryId = item.id;
            if (ui && typeof ui.refreshGallery === 'function') ui.refreshGallery();
          }
        };
        reader.readAsDataURL(blob);
      } catch { /* галерея не должна мешать экспорту PNG */ }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      flashPhotoHint(tf('PNG сохранён: {name}', { name }));
    }, 'image/png');
  } catch (err) {
    console.warn('Carbocraft: не удалось экспортировать фото:', err);
    flashPhotoHint(tr('Экспорт не удался'));
  }
}

// ---------- Цикл ----------
const clock = new THREE.Clock();
let acc = 0, frames = 0, fps = 0;
let saveTimer = 0, lastSaveOk = true;
let waterAcc = 0;
let lavaAcc = 0;
let simTime = 0;
const WATER_TICK_BUDGET_MS = 2;
const LAVA_TICK_BUDGET_MS = 1.5;
let waterChangedThisFrame = false;
let lastHudText = '';
const shadowSunAnchor = { x: NaN, y: NaN, z: NaN };
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
// Кадр в паузе рисуется один раз (вход в паузу / смена настроек), не каждый кадр.
let pausedNeedsRender = false;
let lastWeatherFlash = 0;
let suppressAutoSave = false;

function frame() {
  // Вкладка скрыта (свёрнута, другой таб, меню ОС): rAF не вызывается
  // браузером, и по возвращении накапливается огромный dt и «залипшие»
  // клавиши/захват мыши. Не рисуем в скрытом состоянии вовсе — при
  // возвращении следующий кадр просто продолжится с нового момента.
  if (document.hidden) {
    requestAnimationFrame(frame);
    return;
  }
  const dt = Math.min(clock.getDelta(), 0.1);
  const lifeRunning = lifeMode === 'play';
  if (worldStarted && lifeRunning) simTime += dt;
  const t = simTime;
  const menuT = clock.elapsedTime;

  if (!worldStarted) {
    sky.position.copy(camera.position);
    sky.material.uniforms.uTime.value = menuT;
    updateDayNight();
    post.render(scene, camera, menuT);
    requestAnimationFrame(frame);
    return;
  }

  // Фоторежим: свободная камера, мир и погода продолжают жить, HUD скрыт.
  if (photoMode) {
    updatePhotoCamera(dt);
    updateQueue(photo.pos);
    processQueue(photo.pos);
    const ws = lifeRunning
      ? weather.update(dt, { timeOfDay, biome: currentBiome(photo.pos.x, photo.pos.z) })
      : weather.state;
    if (lifeRunning) tickDayNight(dt);
    if (ws.flash > 0.001 || lastWeatherFlash > 0.001) updateDayNight();
    lastWeatherFlash = ws.flash;
    if (lifeRunning) updateWeatherVisuals(dt, photo.pos, ws);

    const shadowWorldSize = sun.shadow.camera.right * 2;
    const texelSize = shadowWorldSize / Math.max(1, sun.shadow.mapSize.x);
    const snapStep = texelSize * SHADOW_ANCHOR_TEXELS;
    const snap = (v) => Math.round(v / snapStep) * snapStep;
    const anchorX = snap(photo.pos.x), anchorZ = snap(photo.pos.z);
    if (anchorX !== shadowSunAnchor.x || anchorZ !== shadowSunAnchor.z
        || Math.abs(photo.pos.y - shadowSunAnchor.y) > 4) {
      shadowSunAnchor.x = anchorX; shadowSunAnchor.y = photo.pos.y; shadowSunAnchor.z = anchorZ;
      renderer.shadowMap.needsUpdate = true;
    }
    sun.position.set(anchorX + SUN_DIR.x * 140, photo.pos.y + Math.max(20, SUN_DIR.y * 160), anchorZ + SUN_DIR.z * 140);
    sun.target.position.set(anchorX, photo.pos.y, anchorZ);
    sun.target.updateMatrixWorld();
    sky.position.copy(camera.position);
    sky.material.uniforms.uTime.value = t;
    const renderDist = Math.max(32, viewRadius * CHUNK);
    scene.fog.density = (0.62 / renderDist) * fogMultiplier *
      (1 + ws.fog * 6.5 + ws.intensity * (ws.kind === 'snow' ? 0.8 : 1.8));
    updateShaders(shaderUniforms, t, camera);

    saveTimer += dt * 1000;
    if (saveTimer > SAVE_EVERY) {
      saveTimer = 0;
      const queued = persistCurrentWorld(true);
      if (queued) storage.flush().then((ok) => { lastSaveOk = ok; });
      else lastSaveOk = false;
    }
    post.render(scene, camera, t);
    requestAnimationFrame(frame);
    return;
  }

  // Пауза: мир замирает. Раньше кадр всё равно считал воду, день/ночь,
  // чанки и рендерил сцену — на долгой паузе/в меню это копило нагрузку и
  // «лаг» после возврата. Рисуем только редкую «замороженную» картинку.
  if (player.paused) {
    // Не рендерим каждый кадр в паузе: «лаг» при возврате. Достаточно одного
    // кадра при входе в паузу/после изменения настроек (флаг pausedNeedsRender).
    if (pausedNeedsRender) {
      pausedNeedsRender = false;
      updateDayNight();
      post.render(scene, camera, t);
    }
    requestAnimationFrame(frame);
    return;
  }

  // stop_all замораживает игрока (движение, прыжки, установка/ломание).
  // Взгляд мышью при этом работает: yaw/pitch меняет mousemove, не update.
  if (lifeMode === 'stop_all') player.keys.clear();
  else player.update(dt);
  updateQueue();
  processQueue();
  const ws = lifeRunning
    ? weather.update(dt, { timeOfDay, biome: currentBiome(player.pos.x, player.pos.z) })
    : weather.state;
  if (lifeRunning) {
    tickDayNight(dt);
    if (ws.flash > 0.001 || lastWeatherFlash > 0.001) updateDayNight();
    lastWeatherFlash = ws.flash;
    updateWeatherVisuals(dt, player.pos, ws);
  }

  // ---- Вода и лава: только при /life play (stop/stop_all замораживают) ----
  if (lifeRunning && waterSim.enabled !== false) {
    waterAcc += dt;
    if (waterAcc >= 1 / waterSpeed) {
      waterAcc = 0;
      const t0 = performance.now();
      let n = 0;
      for (let pass = 0; pass < 4 && performance.now() - t0 < WATER_TICK_BUDGET_MS; pass++) {
        n += waterSim.tick(player.pos);
        if (!waterSim.active.size) break;
      }
      if (n) waterChangedThisFrame = true;
    }
  }
  if (lifeRunning && waterSim.enabled !== false) {
    lavaAcc += dt;
    if (lavaAcc >= LAVA_TICK_SECONDS) {
      lavaAcc = 0;
      const t0 = performance.now();
      let n = 0;
      for (let pass = 0; pass < 2 && performance.now() - t0 < LAVA_TICK_BUDGET_MS; pass++) {
        n += lavaSim.tick(player.pos);
        if (!lavaSim.active.size) break;
      }
      if (n) waterChangedThisFrame = true;
    }
  }

  const wantShot = player.enabled && !inventoryOpen && !player.paused && !photoMode && lifeMode !== 'stop_all';
  const hit = wantShot ? raycast() : null;
  if (hit) {
    highlight.visible = true;
    // Рамка выделения — по РЕАЛЬНОЙ форме блока (плита/ступени/дверь/кровать
    // выделяются по своей коробке), а не по всей клетке.
    const sb = selectionBox(hit.id, world.metaAt ? world.metaAt(hit.x, hit.y, hit.z) : 0);
    highlight.position.set(hit.x + (sb[0] + sb[3]) / 2, hit.y + (sb[1] + sb[4]) / 2, hit.z + (sb[2] + sb[5]) / 2);
    highlight.scale.set(Math.max(0.02, sb[3] - sb[0]), Math.max(0.02, sb[4] - sb[1]), Math.max(0.02, sb[5] - sb[2]));
  } else highlight.visible = false;

  // ---- Ломание блоков: держим ЛКМ — копится прогресс ----
  if (mouseLeftDown && wantShot && toolMode === 'build') {
    const res = breakProg.hold(dt, hit, hardnessOf, doBreakBlock);
    if (res === 'done') {
      // Серия: следующий блок начнём после паузы, чтобы не «прощёлкивать».
      breakProg.target = null;
    }
  } else {
    breakProg.idle(dt);
    if (mouseLeftDown && !wantShot) { mouseLeftDown = false; }
  }

  // Кольцо прогресса: висит перед блоком, повёрнуто к камере.
  if (breakProg.target && breakProg.fraction > 0.02) {
    const tg = breakProg.target;
    ring.visible = true;
    ring.position.set(tg.x + 0.5, tg.y + 0.65, tg.z + 0.5);
    ring.quaternion.copy(camera.quaternion);
    ring.scale.setScalar(0.9);
    // Дуга 0..2π по прогрессу: видно, сколько ещё осталось.
    ringGeo.setDrawRange(0, Math.max(6, Math.floor(32 * 2 * breakProg.fraction)) * 3);
    ringMat.opacity = 0.85;
  } else ring.visible = false;

  // Автоповтор ПКМ: ставит блоки, пока держишь (как в MC раз в 0.2 с).
  if (mouseRightHold > 0 && toolMode === 'build') {
    mouseRightHold -= dt;
    if (mouseRightHold <= 0 && wantShot) {
      mouseRightHold = 0.22;
      const h2 = raycast();
      if (!h2 || !doRotateAt(h2)) doPlaceBlock();
    }
  }

  // Частицы
  particles.update(dt);
  let pc = 0;
  for (const p of particles.parts) {
    _dummy.position.set(p.x, p.y, p.z);
    _dummy.rotation.set(p.x * 3 + p.life * 9, p.z * 4 + p.life * 7, 0);
    const s = p.size * Math.min(1, p.life / 0.25);
    _dummy.scale.set(s, s, s);
    _dummy.updateMatrix();
    particleMesh.setMatrixAt(pc, _dummy.matrix);
    _color.setRGB(p.color[0], p.color[1], p.color[2]);
    particleMesh.setColorAt(pc, _color);
    pc++;
    if (pc >= PART_MAX) break;
  }
  particleMesh.count = pc;
  particleMesh.instanceMatrix.needsUpdate = true;
  if (particleMesh.instanceColor) particleMesh.instanceColor.needsUpdate = true;

  // Солнце следует за игроком.
  const shadowWorldSize = sun.shadow.camera.right * 2;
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
    renderer.shadowMap.needsUpdate = true;
  }
  // Позиция солнца: вращается по времени суток, но привязана к игроку.
  sun.position.set(
    anchorX + SUN_DIR.x * 140,
    player.pos.y + Math.max(20, SUN_DIR.y * 160),
    anchorZ + SUN_DIR.z * 140,
  );
  sun.target.position.set(anchorX, player.pos.y, anchorZ);
  sun.target.updateMatrixWorld();

  if (waterChangedThisFrame) renderer.shadowMap.needsUpdate = true;

  // Небо
  sky.position.copy(camera.position);
  sky.material.uniforms.uTime.value = t;

  // Туман: прячет далёкие чанки у границы прорисовки.
  const renderDist = Math.max(32, viewRadius * CHUNK);
  scene.fog.density = (0.62 / renderDist) * fogMultiplier *
    (1 + ws.fog * 6.5 + ws.intensity * (ws.kind === 'snow' ? 0.8 : 1.8));

  updateShaders(shaderUniforms, t, camera);

  saveTimer += dt * 1000;
  if (saveTimer > SAVE_EVERY) {
    saveTimer = 0;
    const queued = persistCurrentWorld(true);
    if (queued) storage.flush().then((ok) => { lastSaveOk = ok; });
    else lastSaveOk = false;
  }

  post.render(scene, camera, t);
  waterChangedThisFrame = false;

  acc += dt; frames++;
  if (acc >= 0.5) {
    fps = Math.round(frames / acc); acc = 0; frames = 0;
    const mode = tr(player.flying ? 'полёт' : (player.inWater ? 'в воде' : (player.onGround ? 'земля' : 'воздух')));
    const curBlockName = blockName(selectedBlockId());
    const hour = Math.floor(((timeOfDay + 0.25) % 1) * 24);
    const qLabel = tr(qualityPreset(currentQuality).label);
    let hud;
    if (getLanguage() === 'en') {
      hud = `Carbocraft · seed ${SEED}\nFPS ${fps}   chunks ${world.chunks.size}   mesh ${meshMsAvg.toFixed(1)} ms   ${hour}:00 · ${qLabel}\n` +
        `X ${player.pos.x.toFixed(1)}  Y ${player.pos.y.toFixed(1)}  Z ${player.pos.z.toFixed(1)}\n` +
        `${mode}   block: ${curBlockName}\n${weatherLabel(ws)}`;
    } else if (getLanguage() === 'zh') {
      hud = `Carbocraft · 种子 ${SEED}\nFPS ${fps}   区块 ${world.chunks.size}   网格 ${meshMsAvg.toFixed(1)} 毫秒   ${hour}:00 · ${qLabel}\n` +
        `X ${player.pos.x.toFixed(1)}  Y ${player.pos.y.toFixed(1)}  Z ${player.pos.z.toFixed(1)}\n` +
        `${mode}   方块：${curBlockName}\n${weatherLabel(ws)}`;
    } else if (getLanguage() === 'hi') {
      hud = tf('Carbocraft · сид {seed}\nFPS {fps}   чанков {chunks}   меш {mesh} мс   {hour}:00 · {q}\nX {x}  Y {y}  Z {z}\n{mode}   блок: {block}\n{weather}', {
        seed: SEED, fps, chunks: world.chunks.size, mesh: meshMsAvg.toFixed(1), hour, q: qLabel,
        x: player.pos.x.toFixed(1), y: player.pos.y.toFixed(1), z: player.pos.z.toFixed(1),
        mode, block: curBlockName, weather: weatherLabel(ws),
      });
    } else {
      hud = `Carbocraft · seed ${SEED}\nFPS ${fps}   чанков ${world.chunks.size}   меш ${meshMsAvg.toFixed(1)} мс   ${hour}:00 · ${qLabel}\n` +
        `X ${player.pos.x.toFixed(1)}  Y ${player.pos.y.toFixed(1)}  Z ${player.pos.z.toFixed(1)}\n` +
        `${mode}   блок: ${curBlockName}\n${weatherLabel(ws)}`;
    }
    if (hud !== lastHudText) { statsEl.textContent = hud; lastHudText = hud; }
  }

  requestAnimationFrame(frame);
}

// Возврат во вкладку после долгого простоя в меню/настройках/паузе: сбрасываем
// накопленные клавиши (их keyup мог не дойти) и, если игра активна, а мыши не
// захвачены — заново просим захват. Браузер требует «жест пользователя» для
// requestPointerLock, поэтому пробуем и при следующем клике (оно уже есть в
// Player.attach через клик по холсту).
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    player.keys.clear();
    player.sprinting = false;
    mouseLeftDown = false;
    breakProg.reset();
    // Свёрнутая вкладка может быть закрыта без beforeunload: сохраняем правки
    // заранее и запускаем запись в IndexedDB, пока у страницы ещё есть время.
    if (worldStarted && activeWorld && !suppressAutoSave) { persistCurrentWorld(true); storage.flush(); }
    return;
  }
  // Сбросить накопившуюся «пустоту» кадров и не дать времени мира прыгнуть
  // на минуты вперёд.
  clock.getDelta();
  // После долгого простоя (свёрнутая вкладка/меню ОС) requestPointerLock без
  // жеста пользователя отклоняется браузером — не зовём его здесь, а
  // включаем резервный обзор мышью, чтобы игрок не оказался «без управления».
  // На следующем клике по холсту pointer lock запросится снова (Player.attach).
  if (!player.paused && !inventoryOpen && player.enabled && !player.lockedOut &&
      document.pointerLockElement !== renderer.domElement) {
    player.rawFallback = true;
  }
});

window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(computePixelRatio(baseSettings.pixelRatio, baseSettings.sharpMode));
  renderer.setSize(innerWidth, innerHeight);
  post.resize(innerWidth, innerHeight);
});

window.addEventListener('beforeunload', () => {
  // Не создаём «пустое» сохранение, если игрок только смотрел главное меню.
  // Здесь только ставим запись в очередь; основной заслон от потери правок —
  // автосохранение раз в 5 с и сохранение при скрытии вкладки (выше).
  if (worldStarted && activeWorld && !suppressAutoSave) persistCurrentWorld(true);
});

// Диагностика (можно вызывать из консоли)
window.__carbocraft = {
  world, player, scene, camera, renderer, post,
  weather, history,
  setExposure(v) { post.material.uniforms.uExposure.value = v; return v; },
  getExposure() { return post.material.uniforms.uExposure.value; },
  setSaturation(v) { post.material.uniforms.uSaturation.value = v; return v; },
  setTimeOfDay(v) { timeOfDay = ((v % 1) + 1) % 1; updateDayNight(true); },
  get daylight() { return daylight; },
  getTimeOfDay() { return timeOfDay; },
  get stats() { return { chunks: world.chunks.size, edits: countEdits(), saveOk: lastSaveOk }; },
  get storageMode() { return storage.mode; },
  flushStorage() { return storage.flush(); },
  get quality() { return currentQuality; },
  get postMode() { return post.mode; },
  get activeWorld() { return activeWorld; },
  get lifeMode() { return lifeMode; },
  get resetPending() { return pendingReset ? { ...pendingReset } : null; },
  get computerState() {
    return { open: computerOpen, origin: computerOrigin ? { ...computerOrigin } : null, running: !!computerRunner?.running };
  },
  get worlds() { return listSavedWorlds(); },
  get trash() { return loadTrash(); },
  get gallery() { return loadGallery(); },
  sunDirection() { return { x: SUN_DIR.x, y: SUN_DIR.y, z: SUN_DIR.z }; },
  meshStats() {
    let meshes = 0, verts = 0;
    for (const [, c] of world.chunks) {
      for (const k of ['mesh', 'transMesh', 'plantMesh', 'glassMesh', 'waterMesh', 'lavaMesh']) {
        if (c[k]) { meshes++; verts += c[k].geometry.attributes.position.count; }
      }
    }
    return { chunks: world.chunks.size, meshes, verts };
  },
  save() { return persistCurrentWorld(true); },
  savePlayer() { return persistCurrentWorld(true); },
  get playerState() { return currentPlayerSnapshot(); },
  get started() { return worldStarted; },
  getWeatherState() { return { ...weather.state, label: weatherLabel(weather.state), biome: currentBiome(player.pos.x, player.pos.z) }; },
  setWeather(kind) { return weather.setOverride(kind); },
  tools: {
    get mode() { return toolMode; }, get brushRadius() { return brushRadius; }, get symmetry() { return symmetry; },
    get regionA() { return regionA; }, get regionB() { return regionB; }, get clipboard() { return regionClipboard; },
    setMode: setToolMode, cycleBrush: cycleBrushRadius, cycleSymmetry, copy: copySelectedRegion, undo: undoLast, redo: redoLast,
  },
  photo: { enter: enterPhotoMode, exit: exitPhotoMode, export: exportPhoto, get active() { return photoMode; }, state: photo },
  look(yaw, pitch) { player.yaw = yaw; player.pitch = pitch; },
  teleport(x, y, z) { player.setPosition(x, y, z); },
  ring,
  breakProg,
  // Точки входа для диагностики взаимодействий (рейкаст/поворот/постановка).
  metaForPlacement,
  placeBlock: doPlaceBlock,
  rotateAt: doRotateAt,
  breakBlockAt: doBreakBlock,
  rebuildInventory: buildInventory,
};

function countEdits() { let n = 0; for (const [, m] of world.edits) n += m.size; return n; }

// ---------- Применение настроек ----------
let baseSettings = { sunIntensity: 2.7, hemiIntensity: 2.35, ambientIntensity: 0.55, pixelRatio: 1, sharpMode: 2 };
let appliedLanguage = null;

function applySettings(s) {
  // Язык применяем до пересборки контролов/подсказок. translateDom обновляет
  // статическую разметку, refreshUiLanguage — динамические подписи игры.
  const langChanged = s.language !== appliedLanguage;
  if (langChanged) {
    appliedLanguage = s.language;
    setLanguage(s.language);
  }
  translateDom(document.body);
  if (langChanged) refreshUiLanguage();

  const preset = qualityPreset(s.quality);
  const fx = effectsForQuality(s.quality, s.antialias);
  currentQuality = preset.value;
  baseSettings = {
    sunIntensity: s.sunIntensity,
    hemiIntensity: s.hemiIntensity,
    ambientIntensity: s.ambientIntensity,
    pixelRatio: s.pixelRatio,
    sharpMode: s.sharpMode,
  };

  post.material.uniforms.uExposure.value = s.exposure;
  post.material.uniforms.uContrast.value = s.contrast;
  post.material.uniforms.uSaturation.value = s.saturation;
  post.material.uniforms.uVignette.value = s.vignette;
  post.material.uniforms.uBloom.value = s.bloom;
  const cbIndex = s.colorblind === 'protanopia' ? 1 : s.colorblind === 'deuteranopia' ? 2 : s.colorblind === 'tritanopia' ? 3 : 0;
  activeColorblind = cbIndex ? s.colorblind : 'off';
  post.material.uniforms.uColorBlind.value = cbIndex;

  fogMultiplier = s.fogDensity;

  const prevPixelRatio = renderer.getPixelRatio();
  viewRadius = s.viewDistance;
  frameBudgetMs = s.frameBudgetMs;
  if (shaderUniforms) shaderUniforms.uAerialFar.value = s.viewDistance * 16 * 1.6;

  // Масштаб картинки
  applyPixelRatio(s.pixelRatio, s.sharpMode);
  if (Math.abs(prevPixelRatio - renderer.getPixelRatio()) > 1e-3) {
    post.resize(innerWidth, innerHeight);
  }

  // Тени: «Ужасное» полностью отключает shadow pass и перекомпилирует
  // материалы без shadow-sampler'ов. Остальные пресеты их включают.
  const shadowsWere = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = fx.shadows;
  sun.castShadow = fx.shadows;
  if (shadowsWere !== fx.shadows) {
    for (const m of Object.values(materials)) m.needsUpdate = true;
  }

  if (sun.shadow.mapSize.x !== s.shadowMapSize) {
    sun.shadow.mapSize.set(s.shadowMapSize, s.shadowMapSize);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  const shadowCam = sun.shadow.camera;
  const wantR = s.shadowRadius;
  if (shadowCam.right !== wantR) {
    shadowCam.left = -wantR; shadowCam.right = wantR;
    shadowCam.top = wantR; shadowCam.bottom = -wantR;
    shadowCam.far = Math.max(320, wantR * 4 + 200);
    shadowCam.updateProjectionMatrix();
  }
  if (renderer.shadowMap) renderer.shadowMap.needsUpdate = true;

  const shadowTypes = [THREE.BasicShadowMap, THREE.PCFShadowMap, THREE.PCFSoftShadowMap];
  const wantType = shadowTypes[s.shadowQuality] ?? THREE.PCFShadowMap;
  if (renderer.shadowMap.type !== wantType) {
    renderer.shadowMap.type = wantType;
    for (const m of Object.values(materials)) m.needsUpdate = true;
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  if (renderer.shadowMap.autoUpdate !== !!s.shadowAutoUpdate) {
    renderer.shadowMap.autoUpdate = s.shadowAutoUpdate;
    renderer.shadowMap.needsUpdate = true;
  }

  camera.fov = s.fov;
  camera.updateProjectionMatrix();
  player.tuning.mouseSensitivity = s.mouseSensitivity;
  player.tuning.invertY = s.invertY;
  player.tuning.walkSpeed = s.walkSpeed;
  player.tuning.flySpeed = s.flySpeed;
  player.tuning.flyAccel = s.flyAccel;
  player.tuning.jumpHeight = s.jumpHeight;

  statsEl.style.display = s.showHud ? '' : 'none';
  statsEl.style.fontSize = (12 * s.hudScale).toFixed(1) + 'px';
  // Масштаб интерфейса и контраст HUD — через CSS-переменные, чтобы их
  // подхватили и меню, и панель инструментов, и фотопанель.
  const rootStyle = document.documentElement.style;
  const setCssVar = (name, value) => { if (rootStyle && typeof rootStyle.setProperty === 'function') rootStyle.setProperty(name, value); };
  setCssVar('--ui-scale', String(Math.max(0.8, Math.min(1.5, s.uiScale || 1))));
  const hc = Math.max(0.5, Math.min(2, s.hudContrast || 1));
  const hudAlpha = Math.min(0.94, 0.28 + hc * 0.28);
  const hudBorder = Math.min(0.9, 0.04 + hc * 0.24);
  setCssVar('--hud-bg', `rgba(10, 14, 20, ${hudAlpha.toFixed(3)})`);
  setCssVar('--hud-border', `rgba(255, 255, 255, ${hudBorder.toFixed(3)})`);
  document.body.classList.toggle('colorblind-mode', cbIndex > 0);
  if (document.body.dataset) document.body.dataset.colorblind = cbIndex ? s.colorblind : 'off';
  const ch = document.getElementById('crosshair');
  if (ch) { ch.style.width = ch.style.height = s.crosshairSize + 'px'; }
  showItemNameEnabled = s.showItemName;

  waterSim.enabled = s.waterSim !== false;
  waterSpeed = Math.max(1, s.waterSpeed || 4);

  dayNightEnabled = s.dayNight !== false;
  weather.setEnabled(s.weatherEvents !== false);
  // `|| 20`, а не `|| 8`: у игроков, которых уже есть сохранённые настройки,
  // старый дефолт 8 минут иначе навсегда перебивал новый.
  dayLengthMinutes = Math.max(4, s.dayLength || 20);

  if (shaderUniforms.uTorchPower) shaderUniforms.uTorchPower.value = s.lightSources;

  // Ступени графики. Среднее остаётся прежним HDR-конвейером (плюс FXAA по
  // тумблеру), High/Ultra включают SSAO, многослойный bloom, улучшенное небо
  // и воду; Ultra добавляет sharpen, зерно и 20 лучей AO.
  const visualQuality = preset.value === 'ultra' ? 2 : preset.value === 'high' ? 1 : 0;
  shaderUniforms.uQuality.value = visualQuality;
  sky.material.uniforms.uSkyDetail.value = fx.skyDetail;
  post.setOptions({
    mode: fx.mode,
    bloomIterations: fx.bloomIterations,
    aoStrength: fx.aoStrength,
    aoRadius: fx.aoRadius,
    fxaa: fx.fxaa,
    sharpen: fx.sharpen,
    grain: fx.grain,
    quality: fx.quality,
  });
  // В прямом режиме постшейдер не выполняется — цветокоррекцию для
  // дальтоников накладываем CSS-фильтром на канвас (SVG feColorMatrix).
  renderer.domElement.style.filter = (fx.mode === 'direct' && cbIndex)
    ? `url(#cb-${s.colorblind})` : '';

  // Сила света зависит от времени суток — пересчитать немедленно.
  updateDayNight(true);
  pausedNeedsRender = true;
}

function refreshUiLanguage() {
  if (btnResume) btnResume.textContent = tr('Продолжить');
  if (btnRestart) btnRestart.textContent = tr('Новый мир');
  if (btnExitMain) btnExitMain.textContent = tr('Выйти в главное меню');
  const ps = document.getElementById('btn-pause-settings');
  if (ps) ps.textContent = tr('Настройки');
  const pa = document.getElementById('btn-pause-about');
  if (pa) pa.textContent = tr('Об игре');
  const pg = document.getElementById('btn-pause-gallery');
  if (pg) pg.textContent = tr('Галерея');
  const userHint = document.getElementById('lock-hint');
  if (userHint) userHint.textContent = tr('Кликните по игре, чтобы захватить мышь');
  const consoleTitle = document.getElementById('console-title');
  if (consoleTitle) consoleTitle.textContent = tr('Консоль');
  const consoleHint = document.getElementById('console-hint');
  if (consoleHint) consoleHint.textContent = tr('T — консоль · Esc — закрыть');
  if (consoleInputEl) consoleInputEl.placeholder = tr('Команда… (/help — список)');
  refreshComputerLanguage();
  refreshResetLanguage();
  buildHotbar();
  buildInventory();
  updateToolUI();
  updatePhotoBar();
  lastHudText = '';
  if (ui && typeof ui.refreshLanguage === 'function') ui.refreshLanguage();
}

// ---------- Запуск ----------
async function playActiveWorld() {
  if (worldStarted || starting) return;
  if (!activeWorld) { ui.openWorlds(); return; }
  const rec = getWorldRecord(activeWorld.id);
  if (!rec) {
    activeWorld = null;
    ui.openWorlds();
    return;
  }
  activeWorld = touchWorldRecord(activeWorld.id, { now: Date.now(), played: true }) || activeWorld;
  starting = true;
  loadingEl.classList.remove('hidden');
  setLoadProgress(0, tr('Подготовка…'));

  await new Promise((r) => setTimeout(r, 30));

  try {
    await boot(setLoadProgress);
    loadingEl.classList.add('hidden');
    startPlaying();
  } catch (err) {
    starting = false;
    loadingEl.classList.add('hidden');
    ui.openMain();
    window.showError?.(tr('Не удалось создать мир: ') + (err && err.message ? err.message : err));
    console.error('[boot] ошибка генерации мира:', err);
  }
}

function listSavedWorlds() {
  return loadWorlds().map((w) => ({ ...w, active: !!activeWorld && activeWorld.id === w.id }));
}

function openSavedWorld(id) {
  const rec = getWorldRecord(id);
  if (!rec) { ui.openWorlds(); return; }
  if (activeWorld && activeWorld.id === id &&
      world.seed === rec.seed && world.storageId === rec.storageId) {
    // Мир уже загружен в память (например, после выхода в главное меню):
    // запускаем без лишней перезагрузки страницы.
    playActiveWorld();
    return;
  }
  location.href = worldUrl(id, true);
}

function removeSavedWorld(id) {
  const removed = trashWorldRecord(id, { now: Date.now() });
  if (activeWorld && activeWorld.id === id) {
    // Мир уже в корзине: не позволяем beforeunload записать его правки
    // обратно в реестр активных миров.
    suppressAutoSave = true;
    activeWorld = null;
  }
  storage.flush();
  if (removed) flashHint(tf('Мир перемещён в корзину: {name}', { name: removed.name }));
  return listSavedWorlds();
}

function listTrashWorlds() {
  return loadTrash();
}

function restoreTrashedWorld(id) {
  const rec = restoreWorldRecord(id, { now: Date.now() });
  storage.flush();
  return rec;
}

function purgeTrashedWorld(id) {
  const ok = purgeWorldRecord(id);
  storage.flush();
  return ok;
}

function clearTrashWorlds() {
  const n = clearTrash();
  storage.flush();
  if (n) flashHint(tf('Корзина очищена: удалено миров — {n}', { n }));
  return n;
}

function saveManualWorldVersion(worldRec) {
  if (!worldRec) return null;
  // Для открытого мира сначала фиксируем актуальные блоки и состояние игрока.
  if (activeWorld && activeWorld.id === worldRec.id && worldStarted) persistCurrentWorld(true);
  const version = createManualVersion(worldRec.storageId, { now: Date.now() });
  storage.flush();
  return version;
}

function removeGalleryItem(id) {
  const ok = deleteGalleryPhoto(id);
  storage.flush();
  return ok;
}

function clearGalleryAll() {
  const ok = clearGallery();
  storage.flush();
  return ok;
}

async function resetGameProgress() {
  // Сначала запрещаем автосохранение, иначе кадр/beforeunload успеет вернуть
  // только что удалённые ключи мира обратно в хранилище.
  suppressAutoSave = true;
  resetAllProgressData();
  await storage.flush();
  if (document.pointerLockElement) document.exitPointerLock();
  location.href = location.pathname;
}

async function restoreWorldVersion(worldRec, versionId) {
  if (!worldRec) return false;
  // Перед восстановлением сохраняем актуальные правки и состояние игрока,
  // чтобы даже несохранённые за последние 5 секунд изменения не потерялись.
  if (worldStarted && activeWorld && activeWorld.id === worldRec.id) persistCurrentWorld(true);
  const restored = restoreVersion(worldRec.storageId, versionId);
  if (!restored) return false;
  await storage.flush();
  flashHint(tr('Версия восстановлена. Мир перезагружается…'));
  if (activeWorld && activeWorld.id === worldRec.id) {
    suppressAutoSave = true;
    location.href = worldUrl(worldRec.id, true);
  }
  return true;
}

function removeWorldVersion(worldRec, versionId) {
  const ok = deleteVersion(worldRec.storageId, versionId);
  storage.flush();
  return ok;
}

const ui = createMenuUI({
  onOpenWorld: openSavedWorld,
  onNewWorld: createNewWorldAndOpen,
  onDeleteWorld: removeSavedWorld,
  getWorlds: listSavedWorlds,
  getTrash: listTrashWorlds,
  onRestoreWorld: restoreTrashedWorld,
  onPurgeWorld: purgeTrashedWorld,
  onClearTrash: clearTrashWorlds,
  onRestoreVersion: restoreWorldVersion,
  onDeleteVersion: removeWorldVersion,
  onSaveVersion: saveManualWorldVersion,
  getGallery: () => loadGallery(),
  onDeleteGalleryItem: removeGalleryItem,
  onClearGallery: clearGalleryAll,
  onResetProgress: resetGameProgress,
  onApplySettings: applySettings,
  onResetSettings: applySettings,
  onOverlayChange(open) {
    player.lockedOut = open;
    if (open) {
      player.keys.clear();
      player.uiOpen = true;
      mouseLeftDown = false;
      breakProg.reset();
      if (document.pointerLockElement) document.exitPointerLock();
    } else if (!inventoryOpen) {
      player.uiOpen = false;
    }
  },
  getStats: () => ({
    seed: SEED,
    blocks: PLACEABLE.length,
    tiles: Object.keys(TILES).length,
    chunks: world.chunks.size,
    playing: worldStarted,
  }),
});

const initialSettings = ui.values();
applySettings(initialSettings);
requestAnimationFrame(frame);
// Переход из «Миров» (открыть существующий или создать новый) ставит play=1:
// после перезагрузки сразу запускаем выбранный мир, без повторного клика.
if (activeWorld && params.get('play') === '1') {
  try { history.replaceState(null, '', worldUrl(activeWorld.id, false)); } catch { /* ignore */ }
  ui.hideAll();
  playActiveWorld();
} else if (!storage.getItem(ONBOARDED_KEY)) {
  // Первый запуск: выбор языка, базовая настройка и обучение.
  ui.openOnboarding();
}
console.log('Carbocraft запущен · сид', SEED, '· меню до генерации мира');
