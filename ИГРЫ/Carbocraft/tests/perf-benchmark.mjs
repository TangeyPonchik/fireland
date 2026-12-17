// Микробенчмарк CPU-горячих путей Carbocraft (без DOM/WebGL).
// Запуск: node --import ./tests/register.mjs tests/perf-benchmark.mjs
// Меряет медиану из 7 прогонов после прогрева: сборку 25 чанков, пересвет,
// 1 млн поисков чанка/блока и совместную сборку «свет + меш».
import { performance } from 'node:perf_hooks';
import { World } from '../src/world.js';
import { buildChunkGeometry } from '../src/mesher.js';
import { fillLight } from '../src/water.js';
import { buildAtlas } from '../src/textures.js';

globalThis.ImageData = class ImageData {
  constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); }
};
globalThis.document = {
  createElement() {
    return {
      width: 0, height: 0,
      getContext() {
        this._ctx ||= {
          createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
          putImageData() {}, fillRect() {}, fillStyle: '', imageSmoothingEnabled: false,
        };
        return this._ctx;
      },
    };
  },
};

const atlas = buildAtlas();
const w = new World(20260101);
const chunks = [];
for (let z = -3; z <= 3; z++) for (let x = -3; x <= 3; x++) chunks.push(w.ensureChunk(x, z));
const inner = chunks.filter((c) => Math.abs(c.cx) <= 2 && Math.abs(c.cz) <= 2);
const tints = { plains: { grass: 0x77b84a, leaves: 0x3f8b2f } };

function bench(label, fn, rounds = 7) {
  fn();
  const times = [];
  for (let i = 0; i < rounds; i++) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  console.log(`${label.padEnd(24)} median ${times[rounds >> 1].toFixed(2)} ms   min ${times[0].toFixed(2)} ms`);
}

let sink = 0;
globalThis.__sink = () => sink;
bench('mesher: 25 chunks', () => { for (const c of inner) buildChunkGeometry(w, c, atlas, tints); });
bench('fillLight: 25 chunks', () => { for (const c of inner) fillLight(w, c); });
bench('getChunk: 1,000,000', () => {
  for (let i = 0; i < 1e6; i++) sink += w.getChunk((i % 7) - 3, ((i / 7) | 0) % 7) ? 1 : 0;
});
bench('blockAt: 1,000,000', () => {
  for (let i = 0; i < 1e6; i++) sink += w.blockAt((i % 32) - 16, (i % 60) + 10, (((i / 32) | 0) % 32) - 16);
});
bench('light + mesh: 25 chunks', () => {
  for (const c of inner) {
    fillLight(w, c);
    buildChunkGeometry(w, c, atlas, tints);
  }
});
console.log('sink', sink & 1);
