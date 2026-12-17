// Кастомные GLSL-эффекты Carbocraft.
//
// Все шейдеры подключаются через onBeforeCompile к стандартным материалам
// three.js, чтобы сохранить освещение и тени, но добавить свои эффекты:
//   1. Воздушная перспектива — дальние блоки уходят в цвет неба.
//   2. Свет факелов — ТОЧЕЧНЫЙ, тёплый: он не «выключается» на солнце, а
//      складывается с дневным (как в MC — факел виден днём только в тени).
//   3. Вода — волны, блики.
//
// Правки вставляются ТОЧЕЧНО в уже существующие чанки шейдера three
// (onBeforeCompile), поэтому освещение и тени не переписываем заново.

// ---------- 1. Воздушная перспектива + свет факелов ----------

// Объявляется и в вершинном, и в фрагментном шейдере: uniform'ы общие,
// varying — общий между стадиями. cameraPosition во фрагментном шейдере
// three НЕ объявлен, поэтому позицию камеры передаём своим uniform'ом.
const AERIAL_PARS = /* glsl */`
  uniform vec3 uSkyColor;
  uniform float uAerialStrength;
  uniform float uAerialFar;
  uniform vec3 uCamPos;
  // Мир освещён: ночью множитель < 1; факелы получают чуть больше яркости,
  // чтобы в темноте они читались, а днём — нет.
  uniform float uDay;
  uniform vec3 uTorchColor;
  uniform float uTorchPower;
  uniform float uQuality;
  varying vec3 vAerialWorldPos;
  varying float vBlockLight;
`;

// Атрибут aLight объявляется ТОЛЬКО в вершинном шейдере: AERIAL_PARS
// вставляется в обе стадии, а `attribute` во фрагменте — ошибка компиляции.
const AERIAL_ATTRIB = /* glsl */`
  attribute float aLight;
`;

const AERIAL_VERTEX = /* glsl */`
  vAerialWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
  // 0..1 — насколько блок освещён факелом (см. lightFactor в mesher.js).
  vBlockLight = aLight;
`;

const AERIAL_FRAGMENT = /* glsl */`
  {
    float bl = clamp(vBlockLight, 0.0, 1.0);
    // Свет факела — АДДИТИВНЫЙ тёплый, а не «множитель дневного», поэтому
    // он не исчезает на солнце и не зеленеет: раньше цвет факела умножался
    // на текстуру, и на зелёной траве получался зелёный факел.
    // Ночью свет факела чуть поднимается (uDay<1) — на тёмной сцене он
    // должен читаться так же, как в MC, где факел относительно ярче ночью.
    float torchGain = uTorchPower * mix(1.9, 1.0, clamp(uDay, 0.0, 1.0));
    vec3 torch = uTorchColor * (bl * bl * 0.85 + bl * 0.15) * torchGain;
    gl_FragColor.rgb += torch * gl_FragColor.rgb * 0.6 + torch * 0.06;

    float aerialDist = length(vAerialWorldPos - uCamPos);
    // smoothstep убирает жёсткую «полосу» перехода
    float aerialF = smoothstep(uAerialFar * 0.35, uAerialFar, aerialDist) * uAerialStrength;
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uSkyColor, clamp(aerialF, 0.0, 1.0));

    // Контурный свет: грани, повёрнутые от камеры, чуть темнее.
    float rim = 1.0 - clamp(abs(normal.z), 0.0, 1.0);
    gl_FragColor.rgb *= 1.0 - rim * 0.06;
  }
`;

// ---------- 2. Вода: волны и блики ----------
//
// Вода подключает тот же AERIAL_PARS (uTime и uCamPos там не объявлены,
// но объявлены здесь — дублировать нельзя).
const WATER_PARS_VERT = /* glsl */`
  varying vec3 vWaterWorld;
`;

const WATER_PARS_FRAG = /* glsl */`
  uniform float uTime;
  uniform float uWaveSpeed;
  uniform float uWaveAmp;
  uniform vec3 uSunDir;
  uniform vec3 uWaterTint;
  uniform vec3 uWaterHighlight;
  varying vec3 vWaterWorld;
`;

const WATER_VERTEX = /* glsl */`
  {
    // Волны — ТОЛЬКО в цвете/нормали, без сдвига вершин: у общих рёбер
    // соседних кубов геометрия обязана оставаться плоской.
    vWaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
  }
`;

const WATER_FRAGMENT = /* glsl */`
  {
    vec2 p = vWaterWorld.xz;
    float t = uTime * uWaveSpeed;
    float dx = cos(p.x * 0.7 + t * 1.3) * 0.35
             + cos((p.x + p.y) * 0.45 + t * 0.7) * 0.09;
    float dz = cos(p.y * 0.9 - t * 1.1) * 0.27
             + cos((p.x + p.y) * 0.45 + t * 0.7) * 0.09;
    vec3 waveN = normalize(vec3(-dx * uWaveAmp * 8.0, 1.0, -dz * uWaveAmp * 8.0));

    vec3 viewDir = normalize(uCamPos - vWaterWorld);
    vec3 halfVec = normalize(viewDir + normalize(uSunDir));
    float spec = pow(max(dot(waveN, halfVec), 0.0), 80.0);

    vec3 base = mix(gl_FragColor.rgb, uWaterTint, 0.28);
    base += uWaterHighlight * spec * 0.25;
    // Высокое/Ультра: более живая вода — вторичная рябь, френелевский
    // отблеск неба на скользящих углах и два луча солнечных искр.
    // Среднее и ниже идут прежней веткой без изменений.
    if (uQuality > 0.5) {
      float micro = cos(p.x * 3.7 + p.y * 2.3 + t * 2.9) * 0.5
                  + cos(p.y * 5.1 - p.x * 1.9 - t * 2.1) * 0.5;
      vec3 detailN = normalize(waveN + vec3(
        cos(p.x * 2.9 + t * 1.9) + micro * 0.55,
        0.0,
        sin(p.y * 3.3 - t * 2.2) - micro * 0.55
      ) * uWaveAmp * 2.2);
      float fres = pow(1.0 - clamp(dot(detailN, viewDir), 0.0, 1.0), 3.0);
      vec3 skyRef = mix(uWaterTint, uSkyColor, 0.72);
      // Лёгкое углубление тона: исходная вода на ярком солнце почти
      // выбеливается, а глубокий синий + отражение неба читаются лучше.
      vec3 deep = mix(base, uWaterTint * (1.05 + 0.20 * uDay), 0.64 + 0.05 * uQuality);
      deep += vec3(0.08, 0.24, 0.38) * micro * 0.03 * uQuality;
      base = mix(deep, skyRef, clamp((0.08 + fres * 0.55) * (0.65 + 0.2 * uQuality), 0.0, 0.5));
      float ndh = max(dot(detailN, halfVec), 0.0);
      // Узкие искры: высокие степени не дают всему водоёму выбеливаться,
      // когда солнце в зените и half-vector почти совпадает с нормалью.
      float glint = pow(ndh, 1200.0);
      float sheen = pow(ndh, 64.0);
      base += uWaterHighlight * (glint * 0.30 + sheen * 0.025) * (0.35 + 0.65 * uDay);
      base += vec3(0.12, 0.30, 0.44) * micro * 0.03 * uQuality;
    }
    gl_FragColor.rgb = min(base, vec3(1.0));
  }
`;

// ---------- Сборка ----------

// Общие uniform'ы: один объект на игру, чтобы из настроек менять сразу всё.
export function createSharedUniforms(THREE) {
  return {
    uSkyColor: { value: new THREE.Color(0xcfe8f8).convertSRGBToLinear() },
    uDay: { value: 1 },
    // Тёплый оранжевый факела (как у огня MC): умножается на цвет блока —
    // насыщенность текстуры сохраняется, свет не вымывает её в белый.
    uTorchColor: { value: new THREE.Color(0xffb45e).convertSRGBToLinear() },
    uTorchPower: { value: 1.2 },
    // 0 — Среднее и ниже; 1 — Высокое; 2 — Ультра. Управляет только
    // дополнительными деталями шейдеров, не базовым освещением.
    uQuality: { value: 0 },
    uAerialStrength: { value: 0.62 },
    uAerialFar: { value: 260 },
    uCamPos: { value: new THREE.Vector3() },
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.35, 0.82, 0.22).normalize() },
  };
}

// Врезает код в шейдер three по якорям. Если якоря нет — эффект просто не
// применяется, без падения игры.
function injectAfter(shader, stage, anchor, code) {
  const src = shader[stage];
  if (!src.includes(anchor)) return false;
  shader[stage] = src.replace(anchor, anchor + '\n' + code);
  return true;
}

// Материал блоков: воздушная перспектива + свет факелов.
export function applyBlockShaders(material, shared) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.vertexShader = AERIAL_ATTRIB + AERIAL_PARS + shader.vertexShader;
    shader.fragmentShader = AERIAL_PARS + shader.fragmentShader;
    injectAfter(shader, 'vertexShader', '#include <begin_vertex>', AERIAL_VERTEX);
    injectAfter(shader, 'fragmentShader', '#include <opaque_fragment>', AERIAL_FRAGMENT);
  };
  material.customProgramCacheKey = () => 'carbocraft-blocks';
  return material;
}

// Материал воды: волны и блики.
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
    shader.vertexShader = AERIAL_ATTRIB + WATER_PARS_VERT + AERIAL_PARS + shader.vertexShader;
    shader.fragmentShader = AERIAL_PARS + WATER_PARS_FRAG + shader.fragmentShader;
    injectAfter(shader, 'vertexShader', '#include <begin_vertex>', AERIAL_VERTEX + WATER_VERTEX);
    injectAfter(shader, 'fragmentShader', '#include <opaque_fragment>', AERIAL_FRAGMENT + WATER_FRAGMENT);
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
