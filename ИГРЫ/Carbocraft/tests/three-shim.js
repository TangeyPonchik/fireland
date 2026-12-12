// Минимальная заглушка three.js — только то, что нужно чистым модулям
// (mesher.js) при запуске под Node. Никакого WebGL: BufferGeometry,
// BufferAttribute и Color живут в JS и от GPU не зависят.

class BufferAttribute {
  constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; this.count = array.length / itemSize; }
  getX(i) { return this.array[i * this.itemSize]; }
  getY(i) { return this.array[i * this.itemSize + 1]; }
  getZ(i) { return this.array[i * this.itemSize + 2]; }
}

export class Float32BufferAttribute extends BufferAttribute {
  constructor(arr, size) { super(new Float32Array(arr), size); }
}
export class Uint16BufferAttribute extends BufferAttribute {
  constructor(arr, size) { super(new Uint16Array(arr), size); }
}
export class Uint32BufferAttribute extends BufferAttribute {
  constructor(arr, size) { super(new Uint32Array(arr), size); }
}

export class BufferGeometry {
  constructor() { this.attributes = {}; this.index = null; this.boundingSphere = null; }
  setAttribute(name, attr) { this.attributes[name] = attr; return this; }
  setIndex(x) {
    this.index = (x instanceof BufferAttribute) ? x
      : (x.length > 65535 ? new Uint32BufferAttribute(x, 1) : new Uint16BufferAttribute(x, 1));
    return this;
  }
  computeVertexNormals() {
    // Для тестов достаточно того, что атрибут появился и не нулевой
    const pos = this.attributes.position;
    const n = new Float32Array(pos.array.length);
    for (let i = 1; i < n.length; i += 3) n[i] = 1;
    this.attributes.normal = new Float32BufferAttribute(n, 3);
  }
  computeBoundingSphere() { this.boundingSphere = { center: { x: 0, y: 0, z: 0 }, radius: 100 }; }
  dispose() {}
}

export class Color {
  constructor(hex = 0xffffff) { this.setHex(hex); }
  setHex(hex) { this.r = ((hex >> 16) & 255) / 255; this.g = ((hex >> 8) & 255) / 255; this.b = (hex & 255) / 255; return this; }
  convertSRGBToLinear() {
    const f = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    this.r = f(this.r); this.g = f(this.g); this.b = f(this.b);
    return this;
  }
}

export class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  clone() { return new Vector3(this.x, this.y, this.z); }
}

export const SRGBColorSpace = 'srgb';
