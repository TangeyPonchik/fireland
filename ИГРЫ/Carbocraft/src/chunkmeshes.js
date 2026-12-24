// Меши чанков: сборка геометрии (с AO и светом факелов) в сцену Three.

import * as THREE from 'three';
import { CHUNK } from './world.js?v=1310';
import { buildChunkGeometry } from './mesher.js?v=1310';
import { fillLight } from './water.js?v=1310';

// Материал, который писал бы в буфер теней от прозрачных объектов, дороже
// всего остального в кадре. Растения и решётка тени не дают намеренно.

export function chunkMeshesFor(scene, world, chunk, materials, atlas, biomeTints) {
  disposeChunkMeshes(scene, chunk);

  // Пересвет ДО сборки геометрии: мешер запекает свет в vertex-цвета.
  // Раньше fillLight вызывался после buildChunkGeometry, и чанк собирался
  // со СТАРЫМИ уровнями света — снёс факел, а «пятно» света оставалось
  // на месте до следующей пересборки.
  // Пересвет нужен при первой сборке и после изменения блоков (World.setBlock
  // поднимает lightDirty). Пересборка только из-за поворота/границы соседей
  // больше не запускает BFS заново.
  if (!chunk.light || chunk.lightDirty) {
    fillLight(world, chunk);
    chunk.lightDirty = false;
  }

  const built = buildChunkGeometry(world, chunk, atlas, biomeTints);
  const { opaque, transparent, plants, glass, water, lava } = built;
  const ox = chunk.cx * CHUNK, oz = chunk.cz * CHUNK;

  if (opaque) {
    const m = new THREE.Mesh(opaque, materials.opaque);
    m.position.set(ox, 0, oz);
    m.matrixAutoUpdate = false; m.updateMatrix();
    m.castShadow = true;
    m.receiveShadow = true;
    m.renderOrder = 0;
    scene.add(m);
    chunk.mesh = m;
  }

  if (transparent) {
    const m = new THREE.Mesh(transparent, materials.transparent);
    m.position.set(ox, 0, oz);
    m.matrixAutoUpdate = false; m.updateMatrix();
    m.receiveShadow = true;
    m.renderOrder = 1;
    scene.add(m);
    chunk.transMesh = m;
  }

  if (plants) {
    const m = new THREE.Mesh(plants, materials.plants);
    m.position.set(ox, 0, oz);
    m.matrixAutoUpdate = false; m.updateMatrix();
    m.receiveShadow = true;
    // Факел — тоже «растение» в мешере, поэтому тени от прозрачных крестов
    // включаем: иначе столбик факела и его огонёк не отбрасывают тень вовсе.
    m.castShadow = true;
    m.renderOrder = 2;
    scene.add(m);
    chunk.plantMesh = m;
  }

  if (glass) {
    const m = new THREE.Mesh(glass, materials.glass);
    m.position.set(ox, 0, oz);
    m.matrixAutoUpdate = false; m.updateMatrix();
    m.castShadow = true;
    m.receiveShadow = true;
    m.renderOrder = 3; // после листвы/воды, чтобы смешивание было предсказуемым
    scene.add(m);
    chunk.glassMesh = m;
  }

  if (water) {
    const m = new THREE.Mesh(water, materials.water);
    m.position.set(ox, 0, oz);
    m.matrixAutoUpdate = false; m.updateMatrix();
    m.receiveShadow = true;
    // Вода рисуется ПОСЛЕ листвы и стекла: её материал не пишет глубину
    // (depthWrite:false), и если её меш попадёт раньше, земля/листва
    // закрасят уже нарисованную воду.
    m.renderOrder = 4;
    scene.add(m);
    chunk.waterMesh = m;
  }

  if (lava) {
    const m = new THREE.Mesh(lava, materials.lava);
    m.position.set(ox, 0, oz);
    m.matrixAutoUpdate = false; m.updateMatrix();
    m.receiveShadow = true;
    m.renderOrder = 5;
    scene.add(m);
    chunk.lavaMesh = m;
  }

  // Свет уже залит до сборки меша (см. начало функции).
  chunk.lightDirty = false;

  // Собрано без соседей — пересоберём, когда они подгрузятся.
  chunk.dirty = built.needsNeighbors === true;
}

export function disposeChunkMeshes(scene, chunk) {
  for (const key of ['mesh', 'transMesh', 'plantMesh', 'glassMesh', 'waterMesh', 'lavaMesh']) {
    const m = chunk[key];
    if (m) {
      scene.remove(m);
      m.geometry.dispose();
      chunk[key] = null;
    }
  }
}
