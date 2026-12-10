// Меши чанков: сборка геометрии (с AO) в сцену Three.

import * as THREE from 'three';
import { CHUNK } from './world.js';
import { buildChunkGeometry } from './mesher.js';

export function chunkMeshesFor(scene, world, chunk, materials, atlas, biomeTints) {
  disposeChunkMeshes(scene, chunk);
  const built = buildChunkGeometry(world, chunk, atlas, biomeTints);
  const { opaque, transparent, plants, glass, water } = built;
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
    m.castShadow = false;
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
    m.renderOrder = 1;
    scene.add(m);
    chunk.waterMesh = m;
  }

  // Собрано без соседей — пересоберём, когда они подгрузятся.
  chunk.dirty = built.needsNeighbors === true;
}

export function disposeChunkMeshes(scene, chunk) {
  for (const key of ['mesh', 'transMesh', 'plantMesh', 'glassMesh', 'waterMesh']) {
    const m = chunk[key];
    if (m) {
      scene.remove(m);
      m.geometry.dispose();
      chunk[key] = null;
    }
  }
}
