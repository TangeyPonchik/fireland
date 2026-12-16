// Экспорт процедурных текстур Carbocraft в PNG-файлы (папка assets/).
//
// Текстуры по-прежнему рисуются кодом в textures.js (это и есть «исходник»),
// но теперь рядом лежит папка assets/ — те же самые тайлы 16×16 в PNG.
// Запуск: node --import ./tests/register.mjs tools/export-sprites.mjs
//
// PNG пишется вручную (zlib + CRC), без зависимостей: файлы должны
// открываться в любом редакторе и грепаться глазами, а библиотека ради
// одного ImageData — лишний вес.

import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { TILE_DEFS, TILE } from '../src/textures.js';

// ---------- PNG ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  const body = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;      // бит на канал
  ihdr[9] = 6;      // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  // каждая строка: фильтр 0 + пиксели
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowAt = y * (width * 4 + 1);
    raw[rowAt] = 0;
    rgba.copy(raw, rowAt + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- Минимальный canvas/ImageData для Node ----------
globalThis.ImageData = class ImageData {
  constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); }
};

const outDir = new URL('../assets/', import.meta.url);
mkdirSync(outDir, { recursive: true });

let n = 0;
const made = [];
for (const [name, make] of TILE_DEFS) {
  const img = make();
  // ImageData -> Buffer (RGBA)
  const buf = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength);
  // Копия: PNG-кодировщик читает буфер, а ImageData мог переиспользоваться.
  const png = encodePNG(TILE, TILE, Buffer.from(buf));
  writeFileSync(new URL(name + '.png', outDir), png);
  made.push(name);
  n++;
}
console.log(`Экспортировано ${n} тайлов в assets/ (${TILE}×${TILE})`);
console.log(made.join(', '));
