// Материалы, текстура атласа, небо и HDR-постобработка — без циклических импортов.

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

  // Лава — отдельный материал на том же волновом шейдере, но с медленной
  // рябью, оранжевой подкраской и собственным свечением. depthWrite:false,
  // как у воды, чтобы меши соседних чанков не перекрывали друг друга.
  const lava = new THREE.MeshLambertMaterial({
    map: atlasTexture,
    vertexColors: true,
    transparent: true,
    opacity: 0.93,
    depthWrite: false,
    side: THREE.FrontSide,
    alphaTest: 0.05,
    emissive: new THREE.Color(0xff4a10),
    emissiveIntensity: 0.42,
  });

  return { opaque, transparent, plants, glass, water, lava };
}

// Небо: градиент + солнце + процедурные облака.
// Цвет неба и солнца меняется от времени суток (uDay 1 = полдень, 0 = ночь).
// uSkyDetail: 0 — базовые облака (Среднее), 1 — объёмнее и с подсветкой
// краёв (Высокое), 2 — дополнительный слой высоких перистых облаков (Ультра).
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
      uSkyDetail: { value: 0 },
    },
    vertexShader: `varying vec3 vDir;
      void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uTop, uBottom, uDusk, uNight, uSunDir; uniform float uTime, uDay, uDuskMix, uSkyDetail; varying vec3 vDir;
      #include <common>
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
      float noise(vec2 p){
        vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        float a=hash(i), b=hash(i+vec2(1.0,0.0)), c=hash(i+vec2(0.0,1.0)), d=hash(i+vec2(1.0,1.0));
        return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
      }
      float fbm(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<5;i++){ v+=a*noise(p); p*=2.0; a*=0.5; } return v; }
      // Для High/Ultra: больше октав и плавный масштаб, чтобы облака не были
      // «пластиковыми» пятнами. Ветвь uSkyDetail==0 оставляет Среднее как было.
      float cloudField(vec2 p, float detail){
        float v=0.0, a=0.5;
        for(int i=0;i<5;i++){ v+=a*noise(p); p*=2.03; a*=0.5; }
        if (detail > 0.5) { v += a*noise(p); p*=2.01; a*=0.5; }
        if (detail > 1.5) { v += a*noise(p); }
        return v;
      }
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
          float fade = smoothstep(0.02, 0.35, dir.y);
          float cloudLight = 0.35 + 0.65 * clamp(uDay + 0.15, 0.0, 1.0);
          // облака днём белые, ночью тусклые серо-синие
          vec3 cloudCol = mix(vec3(0.10,0.12,0.18), vec3(0.97,0.98,1.0), clamp(uDay*1.1, 0.0, 1.0));
          if (uSkyDetail > 0.5) {
            float base = cloudField(cuv*2.4, uSkyDetail);
            float fine = fbm(cuv*6.1 + vec2(17.0, -9.0));
            float shape = base + (fine - 0.5) * 0.28;
            float c = smoothstep(0.48, 0.76, shape);
            vec2 sunFlat = normalize(uSunDir.xz + vec2(1e-4));
            float toward = cloudField((cuv + sunFlat * 0.06) * 2.4, uSkyDetail);
            float rim = clamp((base - toward) * 2.6 + 0.10, 0.0, 1.0);
            vec3 cloudShade = cloudCol * mix(0.74, 1.0, smoothstep(0.34, 0.78, fine));
            vec3 sunTint = vec3(1.0, 0.90, 0.74) * rim * 0.28 * max(uDay, 0.18);
            col = mix(col, cloudShade + sunTint, c * 0.74 * fade * cloudLight);
            if (uSkyDetail > 1.5) {
              vec2 wuv = cuv * 1.45 + vec2(-uTime * 0.0020, uTime * 0.0012) + vec2(7.3, 2.1);
              float wisp = smoothstep(0.52, 0.82, fbm(wuv * 2.1));
              col = mix(col, cloudShade * 1.04 + sunTint * 0.7, wisp * 0.20 * fade * clamp(uDay + 0.2, 0.0, 1.0));
            }
          } else {
            float c = smoothstep(0.5, 0.78, fbm(cuv*2.4));
            col = mix(col, cloudCol, c * 0.7 * fade * cloudLight);
          }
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

// Постобработка v2: ленивый HDR-конвейер с переключаемыми ступенями.
//
//   direct — «Ужасное»/«Низкое»: сцена рисуется прямо в канвас, HDR-таргеты
//            и пост-проходы не выделяются и не считаются.
//   hdr    — «Среднее»: прежний HDR + ACES + bloom + виньетка (+ FXAA).
//   high   — добавляет depth-based SSAO, двухпроходный bloom, FXAA.
//   ultra  — 20 лучей SSAO, трёхпроходный bloom, FXAA + adaptive sharpen и
//            лёгкое зерно плёнки. Всё это включается только на старших пресетах.
export class PostFX {
  constructor(renderer) {
    this.renderer = renderer;
    this.mode = 'hdr';
    this.target = null;
    this.depthTexture = null;
    this.bloomA = null;
    this.bloomB = null;
    this.aoTarget = null;
    this.bloomIterations = 1;
    this._W = 2;
    this._H = 2;
    this._AO_W = 1;
    this._AO_H = 1;

    // 1×1 белая текстура: когда AO выключен, финальный шейдер читает её и
    // получает множитель 1.0 без отдельной ветки в горячем фрагменте.
    this.whiteTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
    this.whiteTex.needsUpdate = true;

    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    // Проход «яркое -> размытие». 5 выборок на texel — дешёвый bright-pass.
    this.brightMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        uThreshold: { value: 0.95 },
        uKnee: { value: 0.4 },
        uTexel: { value: new THREE.Vector2(1 / 2, 1 / 2) },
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
        tDiffuse: { value: null },
        uTexel: { value: new THREE.Vector2(1 / 1, 1 / 1) },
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

    // Depth-based contact AO. Это не геометрический SSAO с нормалями, а
    // устойчивая к шуму оценка по линейной глубине: сосед, который ближе к
    // камере, затеняет край. Полуразрешение + 20 лучей.
    this.aoMat = new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: null },
        uTexel: { value: new THREE.Vector2(1, 1) },
        uNear: { value: 0.08 },
        uFar: { value: 700 },
        uRadius: { value: 0.75 },
        uStrength: { value: 0.0 },
        uPixelScale: { value: 1.0 },
      },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `uniform sampler2D tDepth; uniform vec2 uTexel;
        uniform float uNear, uFar, uRadius, uStrength, uPixelScale;
        varying vec2 vUv;
        float eyeDepthAt(vec2 uv){
          float d = texture2D(tDepth, uv).x;
          float z = d * 2.0 - 1.0;
          return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
        }
        float hash12(vec2 p){
          return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
        }
        float aoSample(float i, vec2 uv, float rot, float maxR, float cz){
          float a = rot + i * 2.39996323;
          float frac = fract(i * 0.6180339 + rot * 0.1);
          float rad = maxR * (0.35 + 0.65 * frac);
          vec2 off = vec2(cos(a), sin(a)) * rad * uTexel;
          float sd = eyeDepthAt(clamp(uv + off, vec2(0.0), vec2(1.0)));
          float diff = cz - sd;
          float bias = max(0.035, cz * 0.0025);
          float o = clamp((diff - bias) / (uRadius * 3.5 + 0.12), 0.0, 1.0);
          return o * (1.0 - rad / (maxR + 1.0));
        }
        void main(){
          float raw = texture2D(tDepth, vUv).x;
          if (raw >= 0.99999) { gl_FragColor = vec4(1.0); return; }
          float cz = eyeDepthAt(vUv);
          float maxR = clamp(uRadius * uPixelScale / max(cz, 0.1), 1.0, 16.0);
          float rot = hash12(vUv * vec2(1920.0, 1080.0)) * 6.2831853;
          // 20 выборок развёрнуты вручную: внутри цикла D3D-компилятор
          // предупреждал о неявных градиентах при выборке глубины.
          float occ = 0.0;
          ${Array.from({ length: 20 }, (_, i) => `occ += aoSample(${i}.0, vUv, rot, maxR, cz);`).join('\n          ')}
          float ao = clamp(1.0 - (occ / 20.0) * uStrength * 2.2, 0.0, 1.0);
          gl_FragColor = vec4(vec3(ao), 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });

    // Финальный композит: FXAA (High/Ultra/Среднее при включённом сглаживании),
    // adaptive sharpen + зерно только Ультра, затем ACES и цветокоррекция.
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tBloom: { value: null },
        tAO: { value: this.whiteTex },
        uTime: { value: 0 },
        uVignette: { value: 0.13 },
        uSaturation: { value: 1.18 },
        uContrast: { value: 1.06 },
        uExposure: { value: 1.15 },
        uBloom: { value: 0.55 },
        uDay: { value: 1 },
        uDesat: { value: 0 },
        uFxaa: { value: 1 },
        uSharpen: { value: 0 },
        uGrain: { value: 0 },
        uColorBlind: { value: 0 },
        uTexel: { value: new THREE.Vector2(1 / 2, 1 / 2) },
      },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `uniform sampler2D tDiffuse, tBloom, tAO;
        uniform float uTime, uVignette, uSaturation, uContrast, uExposure, uBloom, uDay, uDesat;
        uniform float uFxaa, uSharpen, uGrain;
        uniform int uColorBlind;
        uniform vec2 uTexel;
        varying vec2 vUv;
        vec3 aces(vec3 x){
          // Narkowicz ACES: сохраняет насыщенность и не даёт серой пелены.
          const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
          return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
        }
        float hdrLuma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
        vec3 fxaaHDR(vec2 uv, vec3 col){
          vec2 px = uTexel;
          vec3 nw = texture2D(tDiffuse, uv + px * vec2(-1.0,  1.0)).rgb;
          vec3 ne = texture2D(tDiffuse, uv + px * vec2( 1.0,  1.0)).rgb;
          vec3 sw = texture2D(tDiffuse, uv + px * vec2(-1.0, -1.0)).rgb;
          vec3 se = texture2D(tDiffuse, uv + px * vec2( 1.0, -1.0)).rgb;
          vec3 n  = texture2D(tDiffuse, uv + px * vec2( 0.0,  1.0)).rgb;
          vec3 s  = texture2D(tDiffuse, uv + px * vec2( 0.0, -1.0)).rgb;
          vec3 e  = texture2D(tDiffuse, uv + px * vec2( 1.0,  0.0)).rgb;
          vec3 w  = texture2D(tDiffuse, uv + px * vec2(-1.0,  0.0)).rgb;
          float lNW = hdrLuma(nw), lNE = hdrLuma(ne), lSW = hdrLuma(sw), lSE = hdrLuma(se);
          float lN = hdrLuma(n), lS = hdrLuma(s), lE = hdrLuma(e), lW = hdrLuma(w);
          float lC = hdrLuma(col);
          float lMin = min(lC, min(min(lNW, lNE), min(min(lSW, lSE), min(min(lN, lS), min(lE, lW)))));
          float lMax = max(lC, max(max(lNW, lNE), max(max(lSW, lSE), max(max(lN, lS), max(lE, lW)))));
          if (lMax - lMin > max(0.04, lMax * 0.10)) {
            vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
            float dirReduce = max((lNW + lNE + lSW + lSE) * 0.25 * 0.125, 1.0 / 128.0);
            float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
            dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * px;
            vec3 a = 0.5 * (texture2D(tDiffuse, uv + dir * (1.0 / 3.0 - 0.5)).rgb
                          + texture2D(tDiffuse, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
            vec3 b = a * 0.5 + 0.25 * (texture2D(tDiffuse, uv - dir * 0.5).rgb
                                     + texture2D(tDiffuse, uv + dir * 0.5).rgb);
            float lB = hdrLuma(b);
            if (lB < lMin || lB > lMax) col = a; else col = b;
          }
          return col;
        }
        void main(){
          vec2 uv = vUv;
          vec3 col = texture2D(tDiffuse, uv).rgb;   // линейный HDR
          if (uFxaa > 0.5) col = fxaaHDR(uv, col);
          if (uSharpen > 0.001) {
            vec3 blur = (texture2D(tDiffuse, uv + vec2(uTexel.x, 0.0)).rgb
                       + texture2D(tDiffuse, uv - vec2(uTexel.x, 0.0)).rgb
                       + texture2D(tDiffuse, uv + vec2(0.0, uTexel.y)).rgb
                       + texture2D(tDiffuse, uv - vec2(0.0, uTexel.y)).rgb) * 0.25;
            col += (col - blur) * uSharpen;
            col = max(col, vec3(0.0));
          }
          // Контактное затенение из AO-буфера (1.0, если AO выключен).
          col *= texture2D(tAO, uv).r;
          vec3 bloom = texture2D(tBloom, uv).rgb;
          col *= uExposure;
          col += bloom * uBloom;
          col = aces(col);
          // Цветокоррекция — ПОСЛЕ перевода в sRGB-подобное пространство.
          // Раньше насыщенность и контраст применялись к линейному HDR:
          // у травы/дерева красный или зелёный канал уходил в минус и
          // обрезался в 0, получались кислотно-зелёные и чисто-красные блоки.
          // Теперь ACES даёт мягкий тон, а насыщенность работает в [0..1].
          gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
          #include <colorspace_fragment>
          col = gl_FragColor.rgb;
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          // Ограничиваем насыщенность так, чтобы ни один канал не ушёл в
          // минус: иначе даже в sRGB трава с низким красным становилась
          // чисто-зелёной. Это мягкий vibrance-подход вместо грубого клипа.
          vec3 below = vec3(luma) - col;
          float maxSat = 10.0;
          if (below.r > 1e-4) maxSat = min(maxSat, luma / below.r);
          if (below.g > 1e-4) maxSat = min(maxSat, luma / below.g);
          if (below.b > 1e-4) maxSat = min(maxSat, luma / below.b);
          float satAmt = min(max(0.0, uSaturation), maxSat);
          col = mix(vec3(luma), col, satAmt);
          // контраст вокруг средней точки
          col = (col - 0.42) * uContrast + 0.42;
          // Коррекция восприятия для дальтоников (матрицы в sRGB-пространстве).
          if (uColorBlind == 1) {
            col = vec3(dot(col, vec3(0.567, 0.433, 0.0)),
                       dot(col, vec3(0.558, 0.442, 0.0)),
                       dot(col, vec3(0.0, 0.242, 0.758)));
          } else if (uColorBlind == 2) {
            col = vec3(dot(col, vec3(0.625, 0.375, 0.0)),
                       dot(col, vec3(0.700, 0.300, 0.0)),
                       dot(col, vec3(0.0, 0.300, 0.700)));
          } else if (uColorBlind == 3) {
            col = vec3(dot(col, vec3(0.950, 0.050, 0.0)),
                       dot(col, vec3(0.0, 0.433, 0.567)),
                       dot(col, vec3(0.0, 0.475, 0.525)));
          }
          col = clamp(col, 0.0, 1.0);
          // ночная тонировка: синие тени
          float nightT = clamp(1.0 - uDay, 0.0, 1.0);
          col = mix(col, col * vec3(0.78, 0.86, 1.12), nightT * 0.55);
          // лёгкая десатурация к ночи
          col = mix(col, vec3(dot(col, vec3(0.299,0.587,0.114))), uDesat * nightT);
          // виньетка
          vec2 p = uv - 0.5;
          float vig = 1.0 - dot(p, p) * uVignette * 2.0;
          col *= clamp(vig, 0.0, 1.0);
          if (uGrain > 0.0001) {
            float n = fract(sin(dot(uv * vec2(1234.5, 7654.3) + vec2(uTime * 0.37, uTime * 0.19), vec2(12.9898, 78.233))) * 43758.5453);
            col += (n - 0.5) * uGrain;
          }
          gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });

    this.brightQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.brightMat);
    this.brightQuad.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.brightQuad);
    this.blurQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.blurMat);
    this.blurQuad.frustumCulled = false;
    this.blurScene = new THREE.Scene();
    this.blurScene.add(this.blurQuad);
    this.aoScene = new THREE.Scene();
    this.aoQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.aoMat);
    this.aoQuad.frustumCulled = false;
    this.aoScene.add(this.aoQuad);
    this.finalScene = new THREE.Scene();
    const finalQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    finalQuad.frustumCulled = false;
    this.finalScene.add(finalQuad);

    // Цели создаются только для HDR-режима (см. setOptions).
    this._allocateTargets();
  }

  _bufferSize() {
    const size = this.renderer.getSize(new THREE.Vector2());
    const dpr = this.renderer.getPixelRatio();
    return [Math.max(2, Math.floor(size.x * dpr)), Math.max(2, Math.floor(size.y * dpr))];
  }

  _allocateTargets() {
    if (this.target) return;
    const [W, H] = this._bufferSize();
    this._W = W; this._H = H;
    const rtOpts = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      type: THREE.HalfFloatType, // HDR: яркие блики не срезаются в 1.0
      colorSpace: THREE.NoColorSpace,
    };
    this.target = new THREE.WebGLRenderTarget(W, H, rtOpts);
    this.target.texture.colorSpace = THREE.NoColorSpace;
    // Глубина нужна только для AO High/Ultra, но DepthTexture в WebGL2 почти
    // не стоит по памяти; без неё включить SSAO на лету было бы нельзя.
    this.depthTexture = new THREE.DepthTexture(W, H);
    this.depthTexture.format = THREE.DepthFormat;
    this.depthTexture.type = THREE.UnsignedIntType;
    this.depthTexture.minFilter = THREE.NearestFilter;
    this.depthTexture.magFilter = THREE.NearestFilter;
    this.target.depthTexture = this.depthTexture;

    const bw = Math.max(1, W >> 1), bh = Math.max(1, H >> 1);
    const bloomOpts = { ...rtOpts, depthBuffer: false };
    this.bloomA = new THREE.WebGLRenderTarget(bw, bh, bloomOpts);
    this.bloomB = new THREE.WebGLRenderTarget(bw, bh, bloomOpts);
    this.aoTarget = new THREE.WebGLRenderTarget(bw, bh, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      colorSpace: THREE.NoColorSpace,
    });
    this._AO_W = bw; this._AO_H = bh;
    this._syncTargetUniforms();
  }

  _releaseTargets() {
    if (!this.target) return;
    this.renderer.setRenderTarget(null);
    this.target.dispose();
    this.depthTexture.dispose();
    this.bloomA.dispose();
    this.bloomB.dispose();
    this.aoTarget.dispose();
    this.target = null; this.depthTexture = null;
    this.bloomA = null; this.bloomB = null; this.aoTarget = null;
    this.material.uniforms.tAO.value = this.whiteTex;
  }

  _syncTargetUniforms() {
    if (!this.target) return;
    const W = this._W, H = this._H;
    const bw = Math.max(1, W >> 1), bh = Math.max(1, H >> 1);
    this.brightMat.uniforms.uTexel.value.set(1 / W, 1 / H);
    this.blurMat.uniforms.uTexel.value.set(1 / bw, 1 / bh);
    this.aoMat.uniforms.uTexel.value.set(1 / bw, 1 / bh);
    this.material.uniforms.uTexel.value.set(1 / W, 1 / H);
  }

  // options: { mode, bloomIterations, aoStrength, aoRadius, fxaa,
  //            sharpen, grain, quality }
  setOptions(opts = {}) {
    if (opts.mode) {
      this.mode = opts.mode;
      if (this.mode === 'direct') this._releaseTargets();
      else if (!this.target) this._allocateTargets();
    }
    if (Number.isFinite(opts.bloomIterations)) this.bloomIterations = Math.max(0, opts.bloomIterations | 0);
    if (Number.isFinite(opts.aoRadius)) this.aoMat.uniforms.uRadius.value = opts.aoRadius;
    if (Number.isFinite(opts.aoStrength)) this.aoMat.uniforms.uStrength.value = opts.aoStrength;
    const u = this.material.uniforms;
    if (opts.fxaa !== undefined) u.uFxaa.value = opts.fxaa ? 1 : 0;
    if (Number.isFinite(opts.sharpen)) u.uSharpen.value = opts.sharpen;
    if (Number.isFinite(opts.grain)) u.uGrain.value = opts.grain;
  }

  resize(w, h) {
    if (!this.target) return;
    const dpr = this.renderer.getPixelRatio();
    const W = Math.max(2, Math.floor(w * dpr)), H = Math.max(2, Math.floor(h * dpr));
    this._W = W; this._H = H;
    this.target.setSize(W, H);
    // В трёх r160 setSize у RT обновляет и depthTexture.image, но выставляем
    // размеры явно — это не зависит от версии/реализации.
    this.depthTexture.image.width = W;
    this.depthTexture.image.height = H;
    const bw = Math.max(1, W >> 1), bh = Math.max(1, H >> 1);
    this.bloomA.setSize(bw, bh);
    this.bloomB.setSize(bw, bh);
    this.aoTarget.setSize(bw, bh);
    this._AO_W = bw; this._AO_H = bh;
    this._syncTargetUniforms();
  }

  render(scene, camera, time) {
    const r = this.renderer;
    if (this.mode === 'direct' || !this.target) {
      r.setRenderTarget(null);
      r.render(scene, camera);
      return;
    }

    const u = this.material.uniforms;
    u.uTime.value = time;
    this.brightMat.uniforms.tDiffuse.value = this.target.texture;

    r.setRenderTarget(this.target);
    r.clear();
    r.render(scene, camera);

    const doAO = this.aoMat.uniforms.uStrength.value > 0.001 && this.aoTarget;
    if (doAO) {
      const a = this.aoMat.uniforms;
      a.tDepth.value = this.depthTexture;
      a.uNear.value = camera.near;
      a.uFar.value = camera.far;
      a.uPixelScale.value = 0.5 * this._AO_H * camera.projectionMatrix.elements[5];
      r.setRenderTarget(this.aoTarget);
      r.clear();
      r.render(this.aoScene, this.cam);
      u.tAO.value = this.aoTarget.texture;
    } else {
      u.tAO.value = this.whiteTex;
    }

    if (u.uBloom.value > 0.001 && this.bloomIterations > 0) {
      this.blurMat.uniforms.tDiffuse.value = this.target.texture;
      r.setRenderTarget(this.bloomA);
      r.clear();
      r.render(this.scene, this.cam);
      for (let i = 0; i < this.bloomIterations; i++) {
        // A -> B горизонтально, B -> A вертикально. Повторные проходы
        // расширяют ореол и убирают ступеньки у ярких источников.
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
    }

    u.tDiffuse.value = this.target.texture;
    u.tBloom.value = this.bloomA.texture;
    r.setRenderTarget(null);
    r.render(this.finalScene, this.cam);
  }
}
