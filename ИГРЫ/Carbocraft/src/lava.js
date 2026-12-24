// Симуляция лавы (v1.3.1).
//
// Правила намеренно похожи на воду, но лава медленнее (тик раз в 0.5 с),
// растекается только на 4 блока от источника и не поднимается вверх. Уровни
// 1..8 и флаг источника хранятся в общих жидкостных массивах чанка.
// При контакте с водой источник лавы становится обсидианом, а поток —
// булыжником; вода при этом не меняется.

import { B, isOpenForWater } from './blocks.js?v=1310';
import { HEIGHT } from './world.js?v=1310';

export const LAVA_MAX_LEVEL = 8;
export const LAVA_FLOW_RADIUS = 4;
export const LAVA_TICK_SECONDS = 0.5;
// Порог, ниже которого поток уже не расходится вбок: 8(источник) → 7 → 6 → 5 → 4.
export const LAVA_MIN_SPREAD_LEVEL = LAVA_MAX_LEVEL - LAVA_FLOW_RADIUS;
export const LAVA_SIM_RADIUS = 48;
export const LAVA_BUDGET = 160;

const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIRS6 = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

function canHold(id) { return isOpenForWater(id); }

export class LavaSim {
  constructor(world) {
    this.world = world;
    this.active = new Set();
    this.pending = new Set();
    this.lastChanged = 0;
    this.enabled = true;
  }

  wake(x, y, z) {
    const put = (px, py, pz) => {
      if (py < 0 || py >= HEIGHT) return;
      this.pending.add(`${px},${py},${pz}`);
    };
    put(x, y, z);
    put(x + 1, y, z); put(x - 1, y, z);
    put(x, y + 1, z); put(x, y - 1, z);
    put(x, y, z + 1); put(x, y, z - 1);
  }

  wakeNow(x, y, z) { this.pending.add(`${x},${y},${z}`); }

  // Игрок поставил лаву: полный источник, который не высыхает.
  placeSource(x, y, z) {
    this.world.setBlock(x, y, z, B.LAVA);
    this.world.setLava(x, y, z, LAVA_MAX_LEVEL, true);
    this.wake(x, y, z);
  }

  // Есть ли вода рядом (включая верх/низ). Возвращает true, если контакт был.
  quenchAt(x, y, z, src) {
    const w = this.world;
    for (const [dx, dy, dz] of DIRS6) {
      if (w.blockAt(x + dx, y + dy, z + dz) !== B.WATER) continue;
      const replacement = src ? B.OBSIDIAN : B.COBBLE;
      w.setBlock(x, y, z, replacement);
      // Сама вода не загорается и не меняется; соседние клетки лавы тоже
      // должны увидеть новый твёрдый блок и пересчитать поток.
      this.wake(x, y, z);
      return true;
    }
    return false;
  }

  tick(playerPos, budget = LAVA_BUDGET) {
    const world = this.world;
    let changed = 0;
    const r2 = LAVA_SIM_RADIUS * LAVA_SIM_RADIUS;
    const prev = this.active;
    prev.clear();
    this.active = this.pending;
    this.pending = prev;

    while (this.active.size && changed < budget) {
      const key = this.active.values().next().value;
      this.active.delete(key);
      const parts = key.split(',');
      const x = +parts[0], y = +parts[1], z = +parts[2];
      if (y <= 0 || y >= HEIGHT) continue;
      if (playerPos) {
        const dx = x - playerPos.x, dy = y - playerPos.y, dz = z - playerPos.z;
        if (dx * dx + dy * dy + dz * dz > r2) continue;
      }
      if (world.blockAt(x, y, z) !== B.LAVA) continue;
      const src = world.isLavaSource(x, y, z);
      const lv = world.lavaLevelAt(x, y, z);

      // 0. Вода рядом: остужаем именно лаву, воду оставляем как есть.
      if (this.quenchAt(x, y, z, src)) { changed++; continue; }

      // 1. Вниз. Как и у воды, поток не становится источником.
      const belowId = world.blockAt(x, y - 1, z);
      if (canHold(belowId)) {
        const fallLevel = src ? LAVA_MAX_LEVEL : lv;
        world.setBlock(x, y - 1, z, B.LAVA);
        world.setLava(x, y - 1, z, fallLevel, false);
        this.wake(x, y - 1, z);
        changed++;
        continue;
      }

      // 2. Вбок — только на твёрдой опоре и только если уровень > 4.
      const belowSolid = belowId !== B.AIR && !canHold(belowId) && belowId !== B.LAVA;
      if (belowSolid && lv > LAVA_MIN_SPREAD_LEVEL) {
        const spreadLevel = lv - 1;
        for (const [dx, dz] of DIRS4) {
          const nb = world.blockAt(x + dx, y, z + dz);
          if (!canHold(nb)) continue;
          const cur = nb === B.LAVA ? world.lavaLevelAt(x + dx, y, z + dz) : 0;
          if (spreadLevel > cur) {
            world.setBlock(x + dx, y, z + dz, B.LAVA);
            world.setLava(x + dx, y, z + dz, spreadLevel, false);
            this.wake(x + dx, y, z + dz);
            changed++;
          }
        }
      }

      // 3. Подпитка сверху/сбоку или высыхание. Источники не трогаем.
      if (src) continue;
      const above = y + 1 < HEIGHT ? world.blockAt(x, y + 1, z) : B.AIR;
      const fedFromAbove = above === B.LAVA;
      let target = fedFromAbove ? world.lavaLevelAt(x, y + 1, z) : 0;
      if (!fedFromAbove) {
        for (const [dx, dz] of DIRS4) {
          const nb = world.blockAt(x + dx, y, z + dz);
          if (nb !== B.LAVA) continue;
          const nlv = world.lavaLevelAt(x + dx, y, z + dz);
          const feed = Math.max(0, nlv - 1);
          if (feed > target) target = feed;
        }
      }
      if (target <= 0) {
        world.setBlock(x, y, z, B.AIR);
        this.wake(x, y, z);
        changed++;
      } else if (target !== lv) {
        world.setLava(x, y, z, target, false);
        this.wake(x, y, z);
        changed++;
      }
    }
    this.lastChanged = changed;
    return changed;
  }
}
