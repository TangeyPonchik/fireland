// Минимальная заглушка three.js — только то, что нужно чистым модулям
// (mesher.js) при запуске под Node. Никакого WebGL: BufferGeometry,
// BufferAttribute и Color живут в JS и от GPU не зависят.

export class BufferAttribute {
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
export class InstancedBufferAttribute extends BufferAttribute {
  constructor(arr, size) { super(arr, size); this.needsUpdate = false; }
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
  multiplyScalar(s) { this.r *= s; this.g *= s; this.b *= s; return this; }
  copy(c) { this.r = c.r; this.g = c.g; this.b = c.b; return this; }
  getHex() {
    const c = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
    return ((c(this.r) << 16) | (c(this.g) << 8) | c(this.b)) >>> 0;
  }
  lerp(c, t) {
    this.r += (c.r - this.r) * t; this.g += (c.g - this.g) * t; this.b += (c.b - this.b) * t;
    return this;
  }
  clone() { const c = new Color(); c.r = this.r; c.g = this.g; c.b = this.b; return c; }
}

export class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  clone() { return new Vector3(this.x, this.y, this.z); }
  normalize() {
    const l = Math.hypot(this.x, this.y, this.z) || 1;
    this.x /= l; this.y /= l; this.z /= l; return this;
  }
  // Поворот вокруг Y, затем X (порядок YXZ, как у камеры игрока).
  applyEuler(e) {
    const cy = Math.cos(e.y), sy = Math.sin(e.y);
    const cx = Math.cos(e.x), sx = Math.sin(e.x);
    const x1 = this.x * cy + this.z * sy;
    const z1 = -this.x * sy + this.z * cy;
    const y2 = this.y * cx - z1 * sx;
    const z2 = this.y * sx + z1 * cx;
    this.x = x1; this.y = y2; this.z = z2;
    return this;
  }
}

export class Euler {
  constructor(x = 0, y = 0, z = 0, order = 'XYZ') { this.x = x; this.y = y; this.z = z; this.order = order; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
}

export const SRGBColorSpace = 'srgb';

// ---------- Заглушки для проверки связывания main.js (tests/wiring.mjs) ----------
// Это не настоящий three: цель — чтобы модуль загрузился и прошёл кадры без
// ссылок на несуществующие поля. Геометрию/цвет они не считают.

export class Object3D {
  constructor() {
    this.children = [];
    this.position = new Vector3(); this.rotation = { x: 0, y: 0, z: 0, order: 'XYZ', set() {} };
    this.scale = new Vector3(1, 1, 1);
    this.quaternion = { copy() {}, set() {} };
    this.visible = true; this.matrix = {}; this.matrixAutoUpdate = true;
    this.renderOrder = 0; this.frustumCulled = true;
  }
  add(o) { this.children.push(o); return this; }
  remove(o) { this.children = this.children.filter((c) => c !== o); return this; }
  updateMatrix() {}
  updateMatrixWorld() {}
  copy(v) { this.position.copy(v.position || v); return this; }
}
export class Scene extends Object3D { constructor() { super(); this.fog = null; } }
export class Group extends Object3D {}
export class Mesh extends Object3D {
  constructor(geo, mat) { super(); this.geometry = geo; this.material = mat; this.castShadow = false; this.receiveShadow = false; }
}
export class InstancedMesh extends Mesh {
  constructor(geo, mat, count) {
    super(geo, mat); this.count = 0; this.maxCount = count;
    this.instanceMatrix = { needsUpdate: false, setUsage() {} };
    this.instanceColor = null;
  }
  setMatrixAt() {}
  setColorAt() {}
}
export class LineSegments extends Object3D {}
export class Points extends Object3D {
  constructor(geo, mat) { super(); this.geometry = geo; this.material = mat; this.frustumCulled = true; }
}
export class PerspectiveCamera extends Object3D {
  constructor(fov = 75, aspect = 1, near = 0.1, far = 1000) {
    super(); this.fov = fov; this.aspect = aspect; this.near = near; this.far = far;
  }
  updateProjectionMatrix() {}
  getSize(v) { return v.set ? v.set(1280, 800) : v; }
}
export class OrthographicCamera extends Object3D { constructor() { super(); } }
export class Object3D_dummy {}

export const MathUtils = {
  smoothstep: (x, min, max) => {
    if (x <= min) return 0;
    if (x >= max) return 1;
    const t = (x - min) / (max - min);
    return t * t * (3 - 2 * t);
  },
};

export class Vector2 {
  constructor(x = 0, y = 0) { this.x = x; this.y = y; }
  set(x, y) { this.x = x; this.y = y; return this; }
}

export class PlaneGeometry { constructor() { this.attributes = {}; } }
export class BoxGeometry { constructor() { this.attributes = {}; } }
export class SphereGeometry { constructor() { this.attributes = {}; } }
export class RingGeometry { constructor() { this.attributes = {}; this.drawRange = { start: 0, count: Infinity }; } setDrawRange(s, c) { this.drawRange = { start: s, count: c }; } }
export class EdgesGeometry { constructor() { this.attributes = {}; } }

class Material {
  constructor(opts = {}) { Object.assign(this, opts); this.uniforms = this.uniforms || {}; this.needsUpdate = false; }
  dispose() {}
}
export class MeshLambertMaterial extends Material {}
export class MeshBasicMaterial extends Material {}
export class LineBasicMaterial extends Material {}
export class PointsMaterial extends Material {}
export class ShaderMaterial extends Material {}

export class CanvasTexture {
  constructor(canvas) { this.image = canvas; this.needsUpdate = true; }
  dispose() {}
}

export class DataTexture {
  constructor(data, w, h, format) {
    this.image = { data, width: w, height: h }; this.format = format; this.needsUpdate = false;
  }
  dispose() {}
}

export class DepthTexture {
  constructor(w, h) {
    this.image = { width: w, height: h }; this.format = 0; this.type = 0;
    this.minFilter = 0; this.magFilter = 0; this.needsUpdate = false;
  }
  dispose() {}
}

export class WebGLRenderTarget {
  constructor(w, h, opts = {}) {
    this.width = w; this.height = h; this.texture = { colorSpace: '' };
    this.depthBuffer = opts.depthBuffer !== false; this.texture.colorSpace = '';
    this.depthTexture = opts.depthTexture || null;
  }
  setSize(w, h) {
    this.width = w; this.height = h;
    if (this.depthTexture) { this.depthTexture.image.width = w; this.depthTexture.image.height = h; }
  }
  dispose() {}
}

export class WebGLRenderer {
  constructor() {
    this.domElement = {
      style: {}, width: 0, height: 0, addEventListener() {}, removeEventListener() {},
      requestPointerLock() { return null; },
    };
    this._ratio = 1;
    this.shadowMap = { enabled: false, type: 0, autoUpdate: true, needsUpdate: false };
    this.outputColorSpace = '';
    this.capabilities = { getMaxAnisotropy: () => 16 };
    this.renderCalls = 0;
  }
  setSize(w, h) { this.domElement.width = w; this.domElement.height = h; }
  getSize(v) { return v.set ? v.set(1280, 800) : v; }
  setPixelRatio(v) { this._ratio = v; }
  getPixelRatio() { return this._ratio; }
  setRenderTarget() {}
  clear() {}
  render() { this.renderCalls++; }
  setAnimationLoop() {}
  dispose() {}
}

export class Light extends Object3D {
  constructor(color = 0xffffff, intensity = 1) {
    super(); this.color = new Color(color); this.intensity = intensity; this.target = new Object3D();
  }
}
export class HemisphereLight extends Light { constructor(sky, ground, i) { super(sky, i); this.groundColor = new Color(ground); } }
export class AmbientLight extends Light {}
export class DirectionalLight extends Light {
  constructor(color, intensity) {
    super(color, intensity);
    this.castShadow = false;
    this.shadow = {
      mapSize: { x: 512, y: 512, set(x, y) { this.x = x; this.y = y; } },
      camera: { left: -1, right: 1, top: 1, bottom: -1, near: 1, far: 100, updateProjectionMatrix() {} },
      bias: 0, normalBias: 0, map: null,
    };
  }
}

export class FogExp2 {
  constructor(color, density) { this.color = new Color(color); this.density = density; }
}

export class Clock {
  constructor() { this.elapsedTime = 0; }
  getDelta() { return 1 / 60; }
}

export const NearestFilter = 1;
export const NearestMipmapLinearFilter = 2;
export const LinearFilter = 3;
export const ClampToEdgeWrapping = 4;
export const RepeatWrapping = 5;
export const DoubleSide = 6;
export const FrontSide = 7;
export const BackSide = 8;
export const HalfFloatType = 9;
export const UnsignedIntType = 10;
export const DepthFormat = 11;
export const RGBAFormat = 12;
export const NoColorSpace = '';
export const BasicShadowMap = 0;
export const PCFShadowMap = 1;
export const PCFSoftShadowMap = 2;
