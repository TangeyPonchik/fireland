// Материалы, текстура атласа и небо — без циклических импортов.

import * as THREE from 'three';

export function createAtlasTexture(atlas) {
  const tex = new THREE.CanvasTexture(atlas.canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function createMaterials(atlasTexture) {
  const opaque = new THREE.MeshLambertMaterial({
    map: atlasTexture,
    vertexColors: true,
  });

  // Листва: непрозрачные пиксели должны быть по-настоящему непрозрачными.
  // Раньше opacity 0.82 + alphaTest 0.1 делали листву «марлей»: сквозь неё
  // просвечивали стволы и небо, а стопки листвы наслаивались друг на друга.
  // Теперь прозрачность задаёт ТОЛЬКО альфа текстуры (дырки между листьями),
  // а alphaTest отсекает полупрозрачные края — как в Minecraft.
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

  // Стекло и лёд: плотная прозрачность по альфе текстуры.
  // depthWrite: true — иначе сквозь стекло «просвечивают» блоки за ним
  // в произвольном порядке (у листвы, например, это допустимо, у стекла нет).
  // alphaTest отсекает полностью прозрачные пиксели, чтобы они не писали глубину.
  const glass = new THREE.MeshLambertMaterial({
    map: atlasTexture,
    vertexColors: true,
    transparent: true,
    opacity: 1.0,
    depthWrite: true,
    alphaTest: 0.02,
    side: THREE.DoubleSide,
  });

  // Вода — отдельный материал: у него свой шейдер с волнами и бликами.
  // depthWrite:false — вода не пишет глубину. С записью в глубину меши воды
  // разных чанков в прозрачном проходе three сортирует только по расстоянию
  // до центра меша, и дальний чанк, отрисованный раньше ближнего, отсекал
  // ближнюю воду, хотя она ближе к камере. Внешне это и было «вода не
  // отображается»: одни куски пропадали, другие мигали при повороте.
  // depthTest остаётся включённым: земля и листва правильно перекрывают воду.
  // side: FrontSide — у воды мешер строит только внешние грани; DoubleSide
  // давал двойное затемнение и тёмные пятна на поверхности.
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

// Небо: градиент + солнце + процедурные облака
export function createSky() {
  const geo = new THREE.SphereGeometry(600, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    // ВАЖНО: сенсорная палитра в сЦветовом пространстве Three.
    // Шейдер возвращает цвета в линейном виде, иначе при post-processing
    // и sRGB-выводе всё уходит в чёрный.
    uniforms: {
      uTop: { value: new THREE.Color(0x3b7fc4).convertSRGBToLinear() },
      uBottom: { value: new THREE.Color(0xcfe8f8).convertSRGBToLinear() },
      uSunDir: { value: new THREE.Vector3(0.35, 0.82, 0.22).normalize() },
      uTime: { value: 0 },
    },
    vertexShader: `varying vec3 vDir;
      void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uTop, uBottom, uSunDir; uniform float uTime; varying vec3 vDir;
      #include <common>
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
      float noise(vec2 p){
        vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        float a=hash(i), b=hash(i+vec2(1.0,0.0)), c=hash(i+vec2(0.0,1.0)), d=hash(i+vec2(1.0,1.0));
        return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
      }
      float fbm(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<5;i++){ v+=a*noise(p); p*=2.0; a*=0.5; } return v; }
      void main(){
        vec3 dir = normalize(vDir);
        float h = clamp(dir.y*0.5+0.5, 0.0, 1.0);
        vec3 col = mix(uBottom, uTop, pow(h, 0.85));
        float sd = max(dot(dir, normalize(uSunDir)), 0.0);
        col += vec3(1.0,0.93,0.78) * pow(sd, 400.0) * 1.8;
        col += vec3(1.0,0.88,0.66) * pow(sd, 10.0) * 0.09;
        if (dir.y > 0.02) {
          vec2 cuv = dir.xz / (dir.y + 0.3) * 1.25 + vec2(uTime*0.0035, uTime*0.0013);
          float c = smoothstep(0.52, 0.8, fbm(cuv*2.4));
          float fade = smoothstep(0.02, 0.35, dir.y);
          col = mix(col, vec3(0.96,0.98,1.0), c*0.7*fade);
        }
        gl_FragColor = vec4(col, 1.0);
        // перевод в цветовое пространство вывода (sRGB / линейное — по настройкам рендерера)
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(geo, mat);
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  return sky;
}

// Постобработка: цветокоррекция и виньетка.
// Работает в линейном пространстве: сцена пишется в таргет БЕЗ sRGB-кодирования,
// финальный проход делает цветокоррекцию в линейном виде и кодирует в sRGB один раз.
export class PostFX {
  constructor(renderer) {
    this.renderer = renderer;
    const size = renderer.getSize(new THREE.Vector2());
    this.target = new THREE.WebGLRenderTarget(size.x, size.y, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      type: THREE.HalfFloatType, // HDR: яркие блики не срезаются в 1.0
    });
    this.target.texture.colorSpace = THREE.NoColorSpace;

    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.target.texture },
        uTime: { value: 0 },
        uVignette: { value: 0.16 },
        uSaturation: { value: 1.5 },
        // 1.04 практически не читался: при якоре 0.18 разница < 1 уровня 8-бит.
        // 1.08 даёт заметный, но не «жёсткий» контраст в линейном пространстве.
        uContrast: { value: 1.05 },
        uExposure: { value: 0.75 },
      },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime, uVignette, uSaturation, uContrast, uExposure; varying vec2 vUv;
        void main(){
          vec2 uv = vUv;
          vec3 col = texture2D(tDiffuse, uv).rgb;   // линейный HDR

          // экспозиция
          col *= uExposure;

          // ВАЖНО: здесь БЫЛ ACES-тонмаппинг, и он убивал насыщенность.
          // Любой filmic-тонмаппинг сжимает яркие каналы к одному уровню —
          // насыщенный зелёный (0,0.8,0) превращался в блёклый (0.6,0.75,0.65),
          // а сцена в целом — в серую пелену. Для воксельной игры нужен
          // другой характер: ярко, сочно, «как в Minecraft». Поэтому вместо
          // сжатия — мягкий клип с сохранением насыщенности (Reinhard по
          // максимуму канала): цвет не тянет к серому, пока не упрётся.
          col = col / (1.0 + max(max(col.r, col.g), col.b) * 1.8);
          col = min(col, vec3(1.0));

          // насыщенность (в линейном пространстве, по яркости)
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = mix(vec3(luma), col, uSaturation);

          // контраст вокруг средней точки
          col = (col - 0.18) * uContrast + 0.18;
          col = max(col, vec3(0.0));

          // виньетка — мягкая, только по краям
          vec2 p = uv - 0.5;
          float vig = 1.0 - dot(p, p) * uVignette * 2.0;
          col *= clamp(vig, 0.0, 1.0);

          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  resize(w, h) { this.target.setSize(w, h); }

  render(scene, camera, time) {
    this.material.uniforms.uTime.value = time;
    const r = this.renderer;
    r.setRenderTarget(this.target);
    r.clear();
    r.render(scene, camera);
    r.setRenderTarget(null);
    r.render(this.scene, this.cam);
  }
}
