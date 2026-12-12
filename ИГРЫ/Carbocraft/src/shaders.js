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
  // Яркость света источников (факелы/светокамень). Свет хранится в отдельном
  // атрибуте aLight (1 — у источника, ниже — дальше), поэтому настройка
  // просто смешивает его с «без света»: 1 — как задумано, 0 — факелы не светят.
  uniform float uLightGain;
  varying vec3 vAerialWorldPos;
  varying float vBlockLight;
`;

const AERIAL_VERTEX = /* glsl */`
  // Мировая позиция: нужна для расстояния до камеры и смешивания с небом
  vAerialWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
  // Освещённость от факелов: 1 — полностью освещено, 0 — темно.
  vBlockLight = aLight;
`;

// Атрибут aLight объявляется ТОЛЬКО в вершинном шейдере: AERIAL_PARS выше
// вставляется в обе стадии, а `attribute` в фрагментном шейдере — ошибка
// компиляции. Без этого объявления GLSL-программа не собиралась, three
// откатывался на сломанный шейдер, и материалы (в первую очередь вода)
// рендерились неправильно.
const AERIAL_ATTRIB = /* glsl */`
  attribute float aLight;
`;

const AERIAL_FRAGMENT = /* glsl */`
  {
    // Свет факелов: aLight — множитель 0..1 поверх дневного света
    // (0.06 без факела рядом, 1.0 у источника; см. lightMul в mesher.js).
    // Настройка uLightGain смешивает его с «нет света»: 1 — как задумано,
    // 0 — факелы не влияют, а сцена остаётся дневной.
    // ВАЖНО: без факела множитель равен 1.0 — раньше здесь было
    // mix(0.55, 1.0, bl) и вся сцена без факелов затемнялась почти вдвое.
    float bl = clamp(vBlockLight * uLightGain, 0.0, 1.0);
    // Дневной уровень 1.0, у факела до 1.06 — факел лишь чуть усиливает
    // участок, а не «включает» свет.
    gl_FragColor.rgb *= 1.0 + 0.06 * bl;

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
//
// ВАЖНО: вода теперь подключает и общий AERIAL_PARS (там уже объявлены
// uTime, uCamPos и varying), поэтому в собственных блоках воды эти
// объявления НЕ дублируются. Повторная декларация uniform/varying —
// ошибка компиляции GLSL: программа не собиралась, и вода просто
// не рисовалась (материал оставался «пустым»).

const WATER_PARS_VERT = /* glsl */`
  // uTime/uWaveSpeed приходят из AERIAL_PARS
  varying vec3 vWaterWorld;
`;

const WATER_PARS_FRAG = /* glsl */`
  // uTime и uWaveSpeed приходят из createSharedUniforms (applyWaterShaders
  // кладёт их в shader.uniforms), но AERIAL_PARS их НЕ объявляет: он вставляет
  // только uSkyColor/uAerial*/uCamPos/uLightGain. Раньше объявления не было
  // вовсе — шейдер не компилировался на этапе линковки программы, и вода
  // не рисовалась. Повторно здесь их объявлять нельзя: если их когда-нибудь
  // добавят в AERIAL_PARS, получится ошибка «redefinition».
  uniform float uTime;
  uniform float uWaveSpeed;
  uniform float uWaveAmp;
  uniform vec3 uSunDir;
  uniform vec3 uWaterTint;
  uniform vec3 uWaterHighlight;
  // vWaterWorld объявлен в vertex-стадии; во фрагменте нужен свой varying
  varying vec3 vWaterWorld;
`;

const WATER_VERTEX = /* glsl */`
  {
    // Волны — ТОЛЬКО в цвете/нормали, без сдвига вершин.
    // Раньше здесь было transformed.y += waveHeight(worldXZ): функция считается
    // от мировой позиции, а у общих рёбер соседних кубов XZ совпадает лишь
    // приблизительно — края расходились, и поверхность воды распадалась на
    // отдельные плитки с щелями. Геометрия воды обязана оставаться плоской.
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

    // Блик: угол между нормалью волны и половинным вектором.
    vec3 viewDir = normalize(uCamPos - vWaterWorld);
    vec3 halfVec = normalize(viewDir + normalize(uSunDir));
    float spec = pow(max(dot(waveN, halfVec), 0.0), 80.0);

    // Цвет воды: лёгкое подмешивание собственного тона к текстуре.
    // Было 0.55 — вода становилась плоской синей плёнкой, потому что тон
    // (uWaterTint) почти перекрывал текстуру. 0.28 сохраняет и рисунок
    // текстуры, и глубинный оттенок.
    // Блик ослаблен и клампится: было +1.5*spec, и на солнце вода
    // превращалась в белые пересвеченные пятна.
    vec3 base = mix(gl_FragColor.rgb, uWaterTint, 0.28);
    gl_FragColor.rgb = min(base + uWaterHighlight * spec * 0.25, vec3(1.0));
  }
`;

// ---------- Сборка ----------

// Общие uniform'ы: один объект на игру, чтобы из настроек менять сразу всё.
export function createSharedUniforms(THREE) {
  return {
    uSkyColor: { value: new THREE.Color(0xcfe8f8).convertSRGBToLinear() },
    uLightGain: { value: 1 },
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

    // varying нужен в обеих стадиях; attribute — только в вершинной
    shader.vertexShader = AERIAL_ATTRIB + AERIAL_PARS + shader.vertexShader;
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

    // Вода получает тот же механизм света источников, что и блоки: иначе
    // факелы под водой не подсвечивали воду, а uLightGain игнорировался.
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
