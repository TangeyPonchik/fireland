import * as THREE from 'three';
import { World, CHUNK, HEIGHT, WATER_LEVEL } from './world.js';
import {
  B, BLOCKS, PLACEABLE, HOTBAR_ITEMS, HOTBAR_SIZE, GROUPS, isSolid, isPlant, isLiquid,
  iconTile, shapeOf, hardnessOf, groupOf, isDoor, isDoorTop, isBed, selectionBox, occludes, shapeBoxes,
} from './blocks.js';
import { buildAtlas, TILES } from './textures.js';
import { WaterSim } from './water.js';
import { createAtlasTexture, createMaterials, createSky, PostFX, setAnisotropy } from './materials.js';
import { chunkMeshesFor, disposeChunkMeshes } from './chunkmeshes.js';
import { Player } from './player.js';
import { createMenuUI } from './menu.js';
import {
  save as saveSettings, effectsForQuality, qualityPreset,
} from './settings.js';
import {
  loadWorlds, migrateLegacyWorlds, getWorldRecord, createWorldRecord,
  deleteWorldRecord, touchWorldRecord, pickWorldSeed,
} from './worlds.js';
import { BreakProgress, BreakParticles } from './breaking.js';
import {
  createSharedUniforms, createWaterUniforms,
  applyBlockShaders, applyWaterShaders, updateShaders,
} from './shaders.js';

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
applyBlockShaders(materials.opaque, shaderUniforms);
applyBlockShaders(materials.plants, shaderUniforms);
applyBlockShaders(materials.glass, shaderUniforms);
applyBlockShaders(materials.transparent, shaderUniforms);
applyWaterShaders(materials.water, shaderUniforms, waterUniforms);

// ---------- Мир и игрок ----------
const world = new World(SEED, activeWorld ? activeWorld.storageId : `preview-${SEED}`);
const loadedEdits = activeWorld ? world.loadEdits() : 0;
if (world.droppedEdits) console.warn(`Carbocraft: отброшено ${world.droppedEdits} битых правок мира`);
const player = new Player(world, camera);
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

function buildInventory() {
  if (!invGrid) return;
  if (!invTabsEl) {
    invTabsEl = document.createElement('div');
    invTabsEl.id = 'inv-tabs';
    invTabsEl.className = 'tabs inv-tabs';
    invGrid.parentElement.insertBefore(invTabsEl, invGrid);
  }
  invTabsEl.innerHTML = '';
  for (const g of GROUPS) {
    const t = document.createElement('div');
    t.className = 'tab' + (g.id === invGroup ? ' active' : '');
    t.textContent = g.title;
    t.addEventListener('mousedown', (e) => e.stopPropagation());
    t.addEventListener('click', (e) => {
      e.stopPropagation();
      invGroup = g.id;
      buildInventory();
    });
    invTabsEl.appendChild(t);
  }

  invGrid.innerHTML = '';
  const items = PLACEABLE.filter((id) => groupOf(id) === invGroup);
  for (const id of items) {
    const cell = document.createElement('div');
    const inSlider = hotbarSlots.indexOf(id);
    cell.className = 'inv-cell' + (inSlider >= 0 ? ' in-hotbar' : '');
    cell.title = BLOCKS[id].name;

    const img = document.createElement('img');
    img.src = iconUrl(id);
    img.alt = BLOCKS[id].name;
    cell.appendChild(img);

    const tip = document.createElement('div');
    tip.className = 'inv-tip';
    tip.textContent = BLOCKS[id].name;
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
    empty.textContent = 'в этой вкладке пока пусто';
    invGrid.appendChild(empty);
  }
}

function showInventory() {
  inventoryOpen = true;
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

function updateQueue() {
  const pcx = Math.floor(player.pos.x / CHUNK);
  const pcz = Math.floor(player.pos.z / CHUNK);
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

function processQueue() {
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
  const pcx = Math.floor(player.pos.x / CHUNK);
  const pcz = Math.floor(player.pos.z / CHUNK);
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
      particles.emit(cx, y, cz, col, 8);
    }
    world.markDirtyAround(x, y, z);
    renderer.shadowMap.needsUpdate = true;
    playBreakSound(id);
    return true;
  }
  world.setBlock(x, y, z, B.AIR);
  waterSim.wake(x, y, z);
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
  } else {
    if (!world.setBlock(x, y, z, id)) return false;
    if (mv) world.setMeta(x, y, z, mv);
    waterSim.wake(x, y, z);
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

// ---------- Мышь ----------
let mouseLeftDown = false;
let mouseRightHold = 0;
renderer.domElement.addEventListener('mousedown', (e) => {
  if (!player.enabled || inventoryOpen || player.paused) return;
  ensureAudio();
  if (e.button === 0) {
    mouseLeftDown = true;
    // Мгновенная первая проверка: мгновенно ломаются только «мягкие» блоки.
    const hit = raycast();
    if (hit) {
      const dur = BreakProgress.duration(hardnessOf(hit.id));
      if (dur <= 0.06) breakBlockAt(hit.x, hit.y, hit.z);
    }
  }
  if (e.button === 2) {
    e.preventDefault();
    const hit = raycast();
    // Кровать: ПКМ по ней (в темноте) — лечь спать до утра. Кнопка на паузе
    // для этого не нужна и путала: сон должен быть действием в мире.
    if (hit && isBed(hit.id) && trySleep()) return;
    if (hit && rotateAt(hit)) return;
    placeBlock();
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
    flashHint('Спать можно только ночью');
    return true; // клик по кровати обработан, блок не ставим
  }
  timeOfDay = 0.25; // полдень следующего дня
  updateDayNight(true);
  sleepFlash = 1;
  flashHint('Доброе утро!');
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
const btnSave = document.getElementById('btn-save');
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
}

function persistCurrentWorld(played = true) {
  if (!activeWorld) return false;
  const ok = world.saveEdits();
  touchWorldRecord(activeWorld.id, { now: Date.now(), played });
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
  location.href = worldUrl(rec.id, true);
  return rec.id;
}

function exitToMainMenu() {
  if (activeWorld) persistCurrentWorld(true);
  if (document.pointerLockElement) document.exitPointerLock();
  location.href = activeWorld ? worldUrl(activeWorld.id, false) : location.pathname;
}

btnResume.addEventListener('click', startPlaying);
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

player.onLockChange = (locked) => {
  player.setCursorHidden(locked || player.rawFallback);
  const hint = document.getElementById('lock-hint');
  if (!hint) return;
  if (locked) {
    hint.classList.add('hidden');
    clearTimeout(hint._t);
    return;
  }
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
  if (activeWorld) touchWorldRecord(activeWorld.id, { now: Date.now(), played: true });
  btnSave.textContent = ok ? 'Сохранено ✓' : 'Ошибка сохранения';
  setTimeout(() => { btnSave.textContent = 'Сохранить мир'; }, 1500);
  saveSettings(ui.values());
});

if (btnExitMain) btnExitMain.addEventListener('click', exitToMainMenu);
btnRestart.addEventListener('click', createNewWorldAndOpen);

document.addEventListener('keydown', (e) => {
  if (e.code !== 'Escape') return;
  if (!worldStarted) return;
  if (debugOverlayOpen()) return;
  if (inventoryOpen) { hideInventory(); return; }
  pauseEl.classList.remove('hidden');
  player.enabled = false;
  player.paused = true;
  pausedNeedsRender = true;
  player.keys.clear();
  player.setCursorHidden(false);
  breakProg.reset();
  mouseLeftDown = false;
  if (document.pointerLockElement) document.exitPointerLock();
});

function debugOverlayOpen() {
  for (const id of ['settings', 'about', 'worlds']) {
    const el = document.getElementById(id);
    if (!el || el.classList.contains('hidden')) continue;
    return true;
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
  player.setPosition(spawn.x + 0.5, spawn.h + 2.2, spawn.z + 0.5);
  player.yaw = Math.PI * 0.3;
  player.pitch = -0.12;

  updateQueue();
  const targets = chunkQueue.slice();
  const total = targets.length;
  let done = 0;
  for (const { cx, cz } of targets) {
    world.ensureChunk(cx, cz);
    done++;
    if (done % 4 === 0) {
      onProgress?.(total ? done / total * 0.7 : 0, `Генерация рельефа… ${done}/${total}`);
      await yieldFrame();
    }
  }
  if (total && done % 4 !== 0) {
    onProgress?.(0.7, `Генерация рельефа… ${done}/${total}`);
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
  player.update(0.016);

  // «Вау» с первых секунд: спавн с видом на воду, если она есть в пределах
  // 40 блоков. Иначе игрок появляется в глубине леса и мир кажется однообразным.
  const viewpoint = findScenicView(spawn);
  if (viewpoint) {
    player.setPosition(viewpoint.x, viewpoint.y, viewpoint.z);
    player.yaw = viewpoint.yaw;
    player.pitch = -0.10;
  }

  buildHotbar();
  buildInventory();
  starting = false;
  worldStarted = true;
}

// ---------- День и ночь ----------
const SUN_DIR = new THREE.Vector3();
const DUSK_COLOR = new THREE.Color(0xff9a5a);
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

// ---------- Цикл ----------
const clock = new THREE.Clock();
let acc = 0, frames = 0, fps = 0;
let saveTimer = 0, lastSaveOk = true;
let waterAcc = 0;
const WATER_TICK_BUDGET_MS = 2;
let waterChangedThisFrame = false;
let lastHudText = '';
const shadowSunAnchor = { x: NaN, y: NaN, z: NaN };
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
// Кадр в паузе рисуется один раз (вход в паузу / смена настроек), не каждый кадр.
let pausedNeedsRender = false;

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
  const t = clock.elapsedTime;

  if (!worldStarted) {
    sky.position.copy(camera.position);
    sky.material.uniforms.uTime.value = t;
    updateDayNight();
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

  player.update(dt);
  updateQueue();
  processQueue();
  tickDayNight(dt);

  // ---- Вода: порция симуляции по расписанию (не каждый кадр) ----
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
      if (n) waterChangedThisFrame = true;
    }
  }

  const wantShot = player.enabled && !inventoryOpen && !player.paused;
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
  if (mouseLeftDown && wantShot) {
    const res = breakProg.hold(dt, hit, hardnessOf, breakBlockAt);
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
  if (mouseRightHold > 0) {
    mouseRightHold -= dt;
    if (mouseRightHold <= 0 && wantShot) {
      mouseRightHold = 0.22;
      const h2 = raycast();
      if (!h2 || !rotateAt(h2)) placeBlock();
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
  scene.fog.density = (0.62 / renderDist) * fogMultiplier;

  updateShaders(shaderUniforms, t, camera);

  saveTimer += dt * 1000;
  if (saveTimer > SAVE_EVERY) { saveTimer = 0; lastSaveOk = world.saveEdits(); }

  post.render(scene, camera, t);
  waterChangedThisFrame = false;

  acc += dt; frames++;
  if (acc >= 0.5) {
    fps = Math.round(frames / acc); acc = 0; frames = 0;
    const mode = player.flying ? 'полёт' : (player.inWater ? 'в воде' : (player.onGround ? 'земля' : 'воздух'));
    const blockName = (BLOCKS[selectedBlockId()] || BLOCKS[B.GRASS]).name;
    const hour = Math.floor(((timeOfDay + 0.25) % 1) * 24);
    const hud =
      `Carbocraft · seed ${SEED}\n` +
      `FPS ${fps}   чанков ${world.chunks.size}   меш ${meshMsAvg.toFixed(1)} мс   ${hour}:00 · ${qualityPreset(currentQuality).label}\n` +
      `X ${player.pos.x.toFixed(1)}  Y ${player.pos.y.toFixed(1)}  Z ${player.pos.z.toFixed(1)}\n` +
      `${mode}   блок: ${blockName}`;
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
  if (worldStarted && activeWorld) world.saveEdits();
});

// Диагностика (можно вызывать из консоли)
window.__carbocraft = {
  world, player, scene, camera, renderer, post,
  setExposure(v) { post.material.uniforms.uExposure.value = v; return v; },
  getExposure() { return post.material.uniforms.uExposure.value; },
  setSaturation(v) { post.material.uniforms.uSaturation.value = v; return v; },
  setTimeOfDay(v) { timeOfDay = ((v % 1) + 1) % 1; updateDayNight(true); },
  get daylight() { return daylight; },
  getTimeOfDay() { return timeOfDay; },
  get stats() { return { chunks: world.chunks.size, edits: countEdits(), saveOk: lastSaveOk }; },
  get quality() { return currentQuality; },
  get postMode() { return post.mode; },
  get activeWorld() { return activeWorld; },
  get worlds() { return listSavedWorlds(); },
  sunDirection() { return { x: SUN_DIR.x, y: SUN_DIR.y, z: SUN_DIR.z }; },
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
  ring,
  breakProg,
  // Точки входа для диагностики взаимодействий (рейкаст/поворот/постановка).
  metaForPlacement,
  placeBlock,
  rotateAt,
  breakBlockAt,
  rebuildInventory: buildInventory,
};

function countEdits() { let n = 0; for (const [, m] of world.edits) n += m.size; return n; }

// ---------- Применение настроек ----------
let baseSettings = { sunIntensity: 2.7, hemiIntensity: 2.35, ambientIntensity: 0.55, pixelRatio: 1, sharpMode: 2 };

function applySettings(s) {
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
  player.tuning.jumpHeight = s.jumpHeight;

  statsEl.style.display = s.showHud ? '' : 'none';
  statsEl.style.fontSize = (12 * s.hudScale).toFixed(1) + 'px';
  const ch = document.getElementById('crosshair');
  if (ch) { ch.style.width = ch.style.height = s.crosshairSize + 'px'; }
  showItemNameEnabled = s.showItemName;

  waterSim.enabled = s.waterSim !== false;
  waterSpeed = Math.max(1, s.waterSpeed || 4);

  dayNightEnabled = s.dayNight !== false;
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

  // Сила света зависит от времени суток — пересчитать немедленно.
  updateDayNight(true);
  pausedNeedsRender = true;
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
  setLoadProgress(0, 'Подготовка…');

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
  deleteWorldRecord(id);
  if (activeWorld && activeWorld.id === id) {
    // Если удалили выбранный, но ещё не запущенный мир, не позволяем
    // beforeunload/следующий запуск записать его правки обратно.
    activeWorld = null;
  }
  return listSavedWorlds();
}

const ui = createMenuUI({
  onOpenWorld: openSavedWorld,
  onNewWorld: createNewWorldAndOpen,
  onDeleteWorld: removeSavedWorld,
  getWorlds: listSavedWorlds,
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
    blocks: Object.keys(BLOCKS).length - 1,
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
}
console.log('Carbocraft запущен · сид', SEED, '· меню до генерации мира');
