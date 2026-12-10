// Кастомные GLSL-эффекты Carbocraft.
//
// Все шейдеры подключаются через onBeforeCompile к стандартным материалам
// three.js, чтобы сохранить освещение и тени, но добавить свои эффекты:
//   1. Воздушная перспектива — дальние блоки уходят в цвет неба.
//   2. Улучшенное затенение — контурный свет и полусферическая подсветка.
//   3. Вода — волны по времени, блики от солнца.
//
// Правки вставляются ТОЧЕЧНО в уже существующие чанки шейдера three
// (onBeforeCompile), поэтому освещение и тени не переписываем заново.

// ---------- 1. Воздушная перспектива + контурный свет ----------

// Объявляется и в вершинном, и во фрагментном шейдере — varying общий.
// ВАЖНО: cameraPosition/viewMatrix во фрагментном шейдере three НЕ объявлены
// (они только в вершинном), поэтому позицию камеры передаём своим uniform'ом.
const AERIAL_PARS = /* glsl */`
  uniform vec3 uSkyColor;
  uniform float uAerialStrength;
  uniform float uAerialFar;
  uniform vec3 uCamPos;
  varying vec3 vAerialWorldPos;
`;

const AERIAL_VERTEX = /* glsl */`
  // Мировая позиция: нужна для расстояния до камеры и смешивания с небом
  vAerialWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
`;

const AERIAL_FRAGMENT = /* glsl */`
  {
    float aerialDist = length(vAerialWorldPos - uCamPos);
    // smoothstep убирает жёсткую «полосу» перехода
    float aerialF = smoothstep(uAerialFar * 0.35, uAerialFar, aerialDist) * uAerialStrength;
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uSkyColor, clamp(aerialF, 0.0, 1.0));

    // Контурный свет: грани, повёрнутые от камеры, чуть темнее.
    float rim = 1.0 - clamp(abs(normal.z), 0.0, 1.0);
    gl_FragColor.rgb *= 1.0 - rim * 0.10;
  }
`;

// ---------- 2. Вода: волны и блики ----------

const WATER_PARS_VERT = /* glsl */`
  uniform float uTime;
  uniform float uWaveAmp;
  uniform float uWaveSpeed;
  varying vec3 vWaterWorld;

  // Сумма синусоид вместо текстуры нормалей: дёшево и без доп. ассетов
  float waveHeight(vec2 p, float t) {
    return sin(p.x * 0.7 + t * 1.3) * 0.5
         + sin(p.y * 0.9 - t * 1.1) * 0.3
         + sin((p.x + p.y) * 0.45 + t * 0.7) * 0.2;
  }
`;

const WATER_PARS_FRAG = /* glsl */`
  uniform float uTime;
  uniform float uWaveAmp;
  uniform float uWaveSpeed;
  uniform vec3 uSunDir;
  uniform vec3 uWaterTint;
  uniform vec3 uWaterHighlight;
  uniform vec3 uCamPos;
  varying vec3 vWaterWorld;
`;

const WATER_VERTEX = /* glsl */`
  {
    // Волнуем только верх по мировой высоте: поверхность воды живая,
    // но блоки под водой не двигаются.
    vec4 wWorld = modelMatrix * vec4(transformed, 1.0);
    float wh = waveHeight(wWorld.xz, uTime * uWaveSpeed);
    transformed.y += wh * uWaveAmp;
    vWaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
  }
`;

const WATER_FRAGMENT = /* glsl */`
  {
    vec2 p = vWaterWorld.xz;
    float t = uTime * uWaveSpeed;
    // Производные высоты -> наклон волны -> нормаль
    float dx = cos(p.x * 0.7 + t * 1.3) * 0.35
             + cos((p.x + p.y) * 0.45 + t * 0.7) * 0.09;
    float dz = cos(p.y * 0.9 - t * 1.1) * 0.27
             + cos((p.x + p.y) * 0.45 + t * 0.7) * 0.09;
    vec3 waveN = normalize(vec3(-dx * uWaveAmp * 8.0, 1.0, -dz * uWaveAmp * 8.0));

    // Блик: угол между нормалью волны и половинным вектором
    vec3 viewDir = normalize(uCamPos - vWaterWorld);
    vec3 halfVec = normalize(viewDir + normalize(uSunDir));
    float spec = pow(max(dot(waveN, halfVec), 0.0), 80.0);

    // Цвет воды: раньше подмешивали всего 22% собственного тона, и текстура
    // давала серо-голубую плёнку. 45% + более глубокий тон дают читаемую воду.
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uWaterTint, 0.45);
    gl_FragColor.rgb += uWaterHighlight * spec * 1.5;
  }
`;

// ---------- Сборка ----------

// Общие uniform'ы: один объект на игру, чтобы из настроек менять сразу всё.
export function createSharedUniforms(THREE) {
  return {
    uSkyColor: { value: new THREE.Color(0xcfe8f8).convertSRGBToLinear() },
    uAerialStrength: { value: 0.55 },
    uAerialFar: { value: 220 },
    uCamPos: { value: new THREE.Vector3() },
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.35, 0.82, 0.22).normalize() },
  };
}

// Врезает код в шейдер three по якорям.
// Если якоря нет — эффект просто не применяется, без падения игры.
function injectAfter(shader, stage, anchor, code) {
  const src = shader[stage];
  if (!src.includes(anchor)) return false;
  shader[stage] = src.replace(anchor, anchor + '\n' + code);
  return true;
}

// Материал блоков: воздушная перспектива + контурный свет.
export function applyBlockShaders(material, shared) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);

    // varying нужен в обеих стадиях
    shader.vertexShader = AERIAL_PARS + shader.vertexShader;
    shader.fragmentShader = AERIAL_PARS + shader.fragmentShader;

    injectAfter(shader, 'vertexShader', '#include <begin_vertex>', AERIAL_VERTEX);
    // Цвет правим после основного освещения, но ДО конвертации в sRGB
    injectAfter(shader, 'fragmentShader', '#include <opaque_fragment>', AERIAL_FRAGMENT);
  };
  material.customProgramCacheKey = () => 'carbocraft-blocks';
  return material;
}

// Материал воды: волны и блики.
// Специфичные для воды uniform'ы создаём ОДИН раз на игру: onBeforeCompile
// может вызываться повторно при пересборке программы.
export function createWaterUniforms(THREE) {
  return {
    uWaveAmp: { value: 0.045 },
    uWaveSpeed: { value: 1.0 },
    uWaterTint: { value: new THREE.Color(0x1b4f9e).convertSRGBToLinear() },
    uWaterHighlight: { value: new THREE.Color(0xffffff).convertSRGBToLinear() },
  };
}

export function applyWaterShaders(material, shared, waterUniforms) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, waterUniforms);

    shader.vertexShader = WATER_PARS_VERT + shader.vertexShader;
    shader.fragmentShader = WATER_PARS_FRAG + shader.fragmentShader;

    injectAfter(shader, 'vertexShader', '#include <begin_vertex>', WATER_VERTEX);
    injectAfter(shader, 'fragmentShader', '#include <opaque_fragment>', WATER_FRAGMENT);
  };
  material.customProgramCacheKey = () => 'carbocraft-water';
  return material;
}

// Обновление времени каждый кадр — от него зависят волны и туман.
// Позицию камеры тоже передаём вручную (в фрагменте three её нет).
export function updateShaders(shared, time, camera) {
  shared.uTime.value = time;
  if (camera) shared.uCamPos.value.copy(camera.position);
}
