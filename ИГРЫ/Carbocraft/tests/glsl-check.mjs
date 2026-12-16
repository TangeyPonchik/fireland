// Проверка GLSL-строк шейдеров без WebGL.
// Ловит самый коварный класс ошибок: повторное объявление uniform/varying/attribute.
// Оно валит компиляцию программы, three.js откатывается на сломанный шейдер,
// и материал (например вода) просто перестаёт рисоваться — без ошибки в консоли,
// которую видно на экране.
//
// Запуск: node --import ./tests/register.mjs tests/glsl-check.mjs
//
// Скрипт повторяет ту же сборку строк, что и onBeforeCompile в shaders.js,
// только вместо реального чанка three подставляет заглушку с якорем
// '#include <begin_vertex>' и '#include <opaque_fragment>'.

import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/shaders.js', import.meta.url), 'utf8');

// Достаём объявления блоков из исходника (по имени переменной).
function extractBlock(name) {
  const re = new RegExp(`const ${name} = /\\* glsl \\*/\\x60([\\s\\S]*?)\\x60;`);
  const m = src.match(re);
  if (!m) throw new Error(`Не найден блок ${name}`);
  return m[1];
}

const blocks = {};
for (const name of [
  'AERIAL_PARS', 'AERIAL_ATTRIB', 'AERIAL_VERTEX', 'AERIAL_FRAGMENT',
  'WATER_PARS_VERT', 'WATER_PARS_FRAG', 'WATER_VERTEX', 'WATER_FRAGMENT',
]) blocks[name] = extractBlock(name);

// Какие строки реально склеиваются для каждого материала.
const VERT_STUB = 'void main(){ vec3 transformed = vec3(0.0); vec4 color = vec4(1.0); }\n#include <begin_vertex>\n';
const FRAG_STUB = 'void main(){ vec4 gl_FragColor = vec4(0.0);}\n#include <opaque_fragment>\n';

const programs = {
  // Блоки/растения/стекло — applyBlockShaders
  blocks: {
    vertex: blocks.AERIAL_ATTRIB + blocks.AERIAL_PARS + VERT_STUB + '\n' + blocks.AERIAL_VERTEX,
    fragment: blocks.AERIAL_PARS + FRAG_STUB + '\n' + blocks.AERIAL_FRAGMENT,
  },
  // Вода — applyWaterShaders
  water: {
    vertex: blocks.AERIAL_ATTRIB + blocks.WATER_PARS_VERT + blocks.AERIAL_PARS + VERT_STUB + '\n' + blocks.AERIAL_VERTEX + blocks.WATER_VERTEX,
    fragment: blocks.AERIAL_PARS + blocks.WATER_PARS_FRAG + FRAG_STUB + '\n' + blocks.AERIAL_FRAGMENT + blocks.WATER_FRAGMENT,
  },
};

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

// Собираем объявления: тип имя;
const DECL = /\b(uniform|varying|attribute|in|out)\s+(\w+)\s+(\w+)\s*;/g;

for (const [progName, stages] of Object.entries(programs)) {
  console.log(`\n== ${progName} ==`);
  for (const [stage, code] of Object.entries(stages)) {
    const seen = new Map();
    const dups = [];
    let m;
    DECL.lastIndex = 0;
    while ((m = DECL.exec(code))) {
      const key = m[3];
      if (seen.has(key)) dups.push(`${key} (${seen.get(key)} + ${m[1]})`);
      else seen.set(key, m[1]);
    }
    check(`${progName}.${stage}: нет повторных объявлений`, dups.length === 0, dups.join(', '));
    // attribute запрещён во фрагментном шейдере
    if (stage === 'fragment') {
      check(`${progName}.${stage}: нет attribute во фрагменте`, !/\battribute\b/.test(code));
    }
  }

  // Каждый varying, прочитанный во фрагменте, должен быть записан в вершинной стадии
  const varyingsFrag = new Set();
  let m;
  DECL.lastIndex = 0;
  while ((m = DECL.exec(stages.fragment))) if (m[1] === 'varying') varyingsFrag.add(m[3]);
  const varyingsVert = new Set();
  DECL.lastIndex = 0;
  while ((m = DECL.exec(stages.vertex))) if (m[1] === 'varying') varyingsVert.add(m[3]);
  const missing = [...varyingsFrag].filter(v => !varyingsVert.has(v));
  check(`${progName}: все varying фрагмента объявлены в вершинном`, missing.length === 0, missing.join(', '));

  // Используемые имена должны быть объявлены (грубая, но полезная проверка
  // на забытые объявления вроде aLight)
  const declared = new Set([...varyingsVert, ...varyingsFrag]);
  let m2;
  DECL.lastIndex = 0;
  for (const st of ['vertex', 'fragment']) {
    DECL.lastIndex = 0;
    while ((m2 = DECL.exec(stages[st]))) declared.add(m2[3]);
  }
  const used = new Set();
  // Раскраска факелов теперь идёт через uTorchColor/uTorchPower/uDay — их
  // тоже проверяем: забытое объявление даёт ошибку компиляции.
  const IDENT = /\b(aLight|vBlockLight|vAerialWorldPos|vWaterWorld|uTorchColor|uTorchPower|uDay|uWaveAmp)\b/g;
  for (const st of ['vertex', 'fragment']) {
    let m3; IDENT.lastIndex = 0;
    while ((m3 = IDENT.exec(stages[st]))) used.add(m3[1]);
  }
  const undeclared = [...used].filter(u => !declared.has(u));
  check(`${progName}: нет необъявленных имён`, undeclared.length === 0, undeclared.join(', '));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
