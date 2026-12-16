// Материалы, текстура атласа и небо — без циклических импортов.

import * as THREE from 'three';

export function createAtlasTexture(atlas) {
  const tex = new THREE.CanvasTexture(atlas.canvas);
  // Nearest для «пиксельного» вида, но мипы ОБЯЗАТЕЛЬНЫ: без них дальние
  // тайлы мерцают, а при масштабе браузера 110% каждый тексель «плывёт»
  // и картинка мылится. Поля PAD=2 в атласе не дают мипам подмешивать
  // соседний тайл.
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  // Анизотропия: на косых полах и стенах текстура не «расчерчивается» полосами.
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

// Настройка анизотропии под возможности GPU: максимум, но не больше 16.
export function setAnisotropy(tex, renderer, want = 8) {
  if (!tex) return;
  const max = renderer && renderer.capabilities ? renderer.capabilities.getMaxAnisotropy() : want;
  const v = Math.min(want, Math.max(1, max || 1));
  if (tex.anisotropy !== v) { tex.anisotropy = v; tex.needsUpdate = true; }
}

export function createMaterials(atlasTexture) {
  const opaque = new THREE.MeshLambertMaterial({
    map: atlasTexture,
    vertexColors: true,
  });

  // Листва: прозрачность задаёт ТОЛЬКО альфа текстуры (дырки между листьями),
  // alphaTest отсекает полупрозрачные края — как в Minecraft.
  const transparent = new THREE.MeshLambertMaterial({
    map: atlasTexture,
    vertexColors: true,
    transparent: true,
    opacity: 1,
    depthWrite: true,
    side: THREE.DoubleSide,
    alphaTest: 0.5,
  });

  const plants = new THREE.MeshLambertMaterial({
    map: atlasTexture,
    vertexColors: true,
    transparent: true,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
  });

  // Стекло/лёд/панель: глубину пишем, чтобы сквозь стекло не просвечивало
  // в произвольном порядке; alphaTest отсекает полностью прозрачные пиксели.
  const glass = new THREE.MeshLambertMaterial({
    map: atlasTexture,
    vertexColors: true,
    transparent: true,
    opacity: 1.0,
    depthWrite: true,
    alphaTest: 0.02,
    side: THREE.DoubleSide,
  });

  // Вода — отдельный материал: свой шейдер с волнами и бликами.
  // depthWrite:false — меши воды разных чанков не отсекают друг друга.
  const water = new THREE.MeshLambertMaterial({
    map: atlasTexture,
    vertexColors: true,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    side: THREE.FrontSide,
    alphaTest: 0.05,
  });

  return { opaque, transparent, plants, glass, water };
}

// Небо: градиент + солнце + процедурные облака.
// Цвет неба и солнца меняется от времени суток (uDay 1 = полдень, 0 = ночь).
export function createSky() {
  const geo = new THREE.SphereGeometry(600, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      // Ясное чистое небо «как летом»: глубокая синева сверху, светлая у
      // горизонта. Раньше верх был приглушённо-синим и небо выглядело серым.
      uTop: { value: new THREE.Color(0x3f8fe0).convertSRGBToLinear() },
      uBottom: { value: new THREE.Color(0xd6ecff).convertSRGBToLinear() },
      uDusk: { value: new THREE.Color(0xffb27a).convertSRGBToLinear() },
      uNight: { value: new THREE.Color(0x0a1230).convertSRGBToLinear() },
      uSunDir: { value: new THREE.Vector3(0.35, 0.82, 0.22).normalize() },
      uTime: { value: 0 },
      // 0..1: 1 — день, 0 — ночь
      uDay: { value: 1 },
      // 1 в сумерках — подкрашиваем горизонт закатом
      uDuskMix: { value: 0 },
    },
    vertexShader: `varying vec3 vDir;
      void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uTop, uBottom, uDusk, uNight, uSunDir; uniform float uTime, uDay, uDuskMix; varying vec3 vDir;
      #include <common>
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
      float noise(vec2 p){
        vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        float a=hash(i), b=hash(i+vec2(1.0,0.0)), c=hash(i+vec2(0.0,1.0)), d=hash(i+vec2(1.0,1.0));
        return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
      }
      float fbm(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<5;i++){ v+=a*noise(p); p*=2.0; a*=0.5; } return v; }
      float hash3(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7)))*43758.5453); }
      void main(){
        vec3 dir = normalize(vDir);
        float h = clamp(dir.y*0.5+0.5, 0.0, 1.0);
        // день: градиент синий сверху -> светлый снизу; ночь: почти чёрный.
        vec3 dayCol = mix(uBottom, uTop, pow(h, 0.85));
        vec3 nightCol = mix(uNight * 1.4, uNight * 0.5, pow(h, 0.6));
        vec3 col = mix(nightCol, dayCol, clamp(uDay, 0.0, 1.0));
        // закат у горизонта
        float horizon = smoothstep(0.6, 0.0, abs(dir.y - 0.05));
        col = mix(col, uDusk, uDuskMix * horizon * 0.75);
        float sd = max(dot(dir, normalize(uSunDir)), 0.0);
        col += vec3(1.0,0.93,0.78) * pow(sd, 420.0) * 1.8 * clamp(uDay * 1.2, 0.0, 1.0);
        col += vec3(1.0,0.88,0.66) * pow(sd, 12.0) * 0.1 * max(uDay, uDuskMix * 0.8);
        // Луна: небольшой слабый диск напротив солнца
        float md = max(dot(dir, -normalize(uSunDir)), 0.0);
        col += vec3(0.75,0.82,1.0) * smoothstep(0.9994, 0.9997, md) * (1.0 - uDay) * 1.6;
        if (dir.y > 0.02) {
          vec2 cuv = dir.xz / (dir.y + 0.3) * 1.25 + vec2(uTime*0.0035, uTime*0.0013);
          float c = smoothstep(0.5, 0.78, fbm(cuv*2.4));
          float fade = smoothstep(0.02, 0.35, dir.y);
          // облака днём белые, ночью тусклые серо-синие
          vec3 cloudCol = mix(vec3(0.10,0.12,0.18), vec3(0.97,0.98,1.0), clamp(uDay*1.1, 0.0, 1.0));
          col = mix(col, cloudCol, c * 0.7 * fade * (0.35 + 0.65 * clamp(uDay + 0.15, 0.0, 1.0)));
        }
        // звёзды ночью
        float star = step(0.9992, hash3(floor(dir * 220.0))) * (1.0 - clamp(uDay * 2.2, 0.0, 1.0));
        col += vec3(0.9, 0.95, 1.0) * star * 0.8 * smoothstep(0.0, 0.25, dir.y);
        gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(geo, mat);
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  return sky;
}

// Постобработка: HDR-таргет + экспозиция + «художественная» кривая + свечение
// ярких участков + виньетка.
//
// Почему так. Раньше здесь был Reinhard по максимуму канала ПОСЛЕ
// умножения на 0.75: любая яркость за 1 резалась, и картинка выходила тусклой
// и серой. Теперь:
//   - сцена рендерится в HDR (half-float), без потери яркости;
//   - экспозиция — только множитель, тонмаппинг даёт «плёнка» (Narkowicz ACES
//     с приподнятым белым), он сохраняет насыщенность цветов;
//   - bloom вытаскивает факелы и светокамень — это и есть «вау-эффект».
export class PostFX {
  constructor(renderer) {
    this.renderer = renderer;
    const size = renderer.getSize(new THREE.Vector2());
    const dpr = renderer.getPixelRatio();
    const w = Math.max(2, Math.floor(size.x * dpr));
    const h = Math.max(2, Math.floor(size.y * dpr));
    const rtOpts = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      type: THREE.HalfFloatType, // HDR: яркие блики не срезаются в 1.0
      colorSpace: THREE.NoColorSpace,
    };
    this.target = new THREE.WebGLRenderTarget(w, h, rtOpts);
    this.target.texture.colorSpace = THREE.NoColorSpace;
    // Полуразрешение для bloom: дешево и мыльно-мягко, как надо.
    this.bloomA = new THREE.WebGLRenderTarget(Math.max(1, w >> 1), Math.max(1, h >> 1), rtOpts);
    this.bloomB = new THREE.WebGLRenderTarget(Math.max(1, w >> 1), Math.max(1, h >> 1), rtOpts);
    this.bloomA.depthBuffer = false;
    this.bloomB.depthBuffer = false;

    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    // Проход «яркое -> размытие»
    this.brightMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.target.texture },
        uThreshold: { value: 0.95 },
        uKnee: { value: 0.4 },
        uTexel: { value: new THREE.Vector2(1 / w, 1 / h) },
      },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `uniform sampler2D tDiffuse; uniform float uThreshold, uKnee; uniform vec2 uTexel; varying vec2 vUv;
        vec3 tap(vec2 uv){ return texture2D(tDiffuse, uv).rgb; }
        void main(){
          vec3 col = tap(vUv) * 0.36
            + tap(vUv + uTexel * vec2( 1.0, 0.0)) * 0.16
            + tap(vUv + uTexel * vec2(-1.0, 0.0)) * 0.16
            + tap(vUv + uTexel * vec2(0.0,  1.0)) * 0.16
            + tap(vUv + uTexel * vec2(0.0, -1.0)) * 0.16;
          float l = max(max(col.r, col.g), col.b);
          float k = max(0.0, l - uThreshold) / max(l, 1e-4);
          k = smoothstep(0.0, uKnee, k) * step(uThreshold, l);
          gl_FragColor = vec4(col * k, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
    this.blurMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.bloomA.texture },
        uTexel: { value: new THREE.Vector2(1 / (w >> 1), 1 / (h >> 1)) },
        uDir: { value: new THREE.Vector2(1, 0) },
      },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 uTexel, uDir; varying vec2 vUv;
        void main(){
          vec2 o = uTexel * uDir;
          vec3 c = texture2D(tDiffuse, vUv).rgb * 0.227027;
          c += texture2D(tDiffuse, vUv + o * 1.3846).rgb * 0.316216;
          c += texture2D(tDiffuse, vUv - o * 1.3846).rgb * 0.316216;
          c += texture2D(tDiffuse, vUv + o * 3.2308).rgb * 0.070270;
          c += texture2D(tDiffuse, vUv - o * 3.2308).rgb * 0.070270;
          gl_FragColor = vec4(c, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });

    // Финальный композит
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.target.texture },
        tBloom: { value: this.bloomA.texture },
        uTime: { value: 0 },
        uVignette: { value: 0.13 },
        uSaturation: { value: 1.18 },
        uContrast: { value: 1.06 },
        uExposure: { value: 1.15 },
        uBloom: { value: 0.55 },
        uDay: { value: 1 },
        uDesat: { value: 0 },
      },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `uniform sampler2D tDiffuse, tBloom; uniform float uTime, uVignette, uSaturation, uContrast, uExposure, uBloom, uDay, uDesat; varying vec2 vUv;
        vec3 aces(vec3 x){
          // Narkowicz ACES: сохраняет насыщенность и не даёт серой пелены.
          const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
          return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
        }
        void main(){
          vec2 uv = vUv;
          vec3 col = texture2D(tDiffuse, uv).rgb;   // линейный HDR
          // Ночь: чуть холоднее и темнее по краям — цвет «синей ночи» с
          // оранжевыми факелами даёт максимальный контраст.
          vec3 bloom = texture2D(tBloom, uv).rgb;
          col *= uExposure;
          col += bloom * uBloom;
          col = aces(col);
          // насыщенность в линейном пространстве
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = mix(vec3(luma), col, uSaturation);
          // контраст вокруг средней точки
          col = (col - 0.42) * uContrast + 0.42;
          col = max(col, vec3(0.0));
          // ночная тонировка: синие тени
          float nightT = clamp(1.0 - uDay, 0.0, 1.0);
          col = mix(col, col * vec3(0.78, 0.86, 1.12), nightT * 0.55);
          // лёгкая десатурация к ночи
          col = mix(col, vec3(dot(col, vec3(0.299,0.587,0.114))), uDesat * nightT);
          // виньетка
          vec2 p = uv - 0.5;
          float vig = 1.0 - dot(p, p) * uVignette * 2.0;
          col *= clamp(vig, 0.0, 1.0);
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
      depthTest: false,
      depthWrite: false,
    });

    this.brightQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.brightMat);
    this.brightQuad.frustumCulled = false;
    this.scene.add(this.brightQuad);
    this.blurQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.blurMat);
    this.blurQuad.frustumCulled = false;
    this.blurScene = new THREE.Scene();
    this.blurScene.add(this.blurQuad);
    this.finalScene = new THREE.Scene();
    const finalQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    finalQuad.frustumCulled = false;
    this.finalScene.add(finalQuad);
  }

  resize(w, h) {
    const dpr = this.renderer.getPixelRatio();
    const W = Math.max(2, Math.floor(w * dpr)), H = Math.max(2, Math.floor(h * dpr));
    this.target.setSize(W, H);
    this.bloomA.setSize(Math.max(1, W >> 1), Math.max(1, H >> 1));
    this.bloomB.setSize(Math.max(1, W >> 1), Math.max(1, H >> 1));
    this.brightMat.uniforms.uTexel.value.set(1 / W, 1 / H);
    this.blurMat.uniforms.uTexel.value.set(2 / W, 2 / H);
  }

  render(scene, camera, time) {
    this.material.uniforms.uTime.value = time;
    this.brightMat.uniforms.tDiffuse.value = this.target.texture;
    this.material.uniforms.tDiffuse.value = this.target.texture;
    this.material.uniforms.tBloom.value = this.bloomA.texture;

    const r = this.renderer;
    r.setRenderTarget(this.target);
    r.clear();
    r.render(scene, camera);

    if (this.material.uniforms.uBloom.value > 0.001) {
      // яркое -> A, blur A->B (горизонтально), B->A (вертикально)
      this.brightMat.uniforms.tDiffuse.value = this.target.texture;
      r.setRenderTarget(this.bloomA);
      r.clear();
      r.render(this.scene, this.cam);
      this.blurMat.uniforms.uDir.value.set(1, 0);
      this.blurMat.uniforms.tDiffuse.value = this.bloomA.texture;
      r.setRenderTarget(this.bloomB);
      r.clear();
      r.render(this.blurScene, this.cam);
      this.blurMat.uniforms.uDir.value.set(0, 1);
      this.blurMat.uniforms.tDiffuse.value = this.bloomB.texture;
      r.setRenderTarget(this.bloomA);
      r.clear();
      r.render(this.blurScene, this.cam);
    }

    r.setRenderTarget(null);
    r.render(this.finalScene, this.cam);
  }
}
