// Долговременное хранилище Carbocraft.
//
// Раньше все данные (настройки, реестр миров, правки блоков) лежали в
// localStorage: ~5 МБ на origin, синхронные операции в главном потоке.
// Теперь это IndexedDB, но интерфейс остаётся синхронным, как у localStorage:
// игра читает настройки, реестр и правки на верхнем уровне main.js до первого
// кадра, а IndexedDB асинхронен. Компромисс — кэш в памяти:
//   - initStorage() открывает БД, один раз читает все записи в Map и переносит
//     данные старой версии из localStorage (только ключи carbocraft*);
//   - getItem/key/length читают кэш синхронно;
//   - setItem/removeItem сразу обновляют кэш и ставят операцию в очередь
//     записи в IndexedDB; flush() ждёт завершения очереди и сообщает результат.
// Если IndexedDB недоступна (приватный режим, старый браузер, Node-тесты),
// всё работает напрямую через localStorage, как раньше.

export const DB_NAME = 'carbocraft';
export const DB_VERSION = 1;
export const STORE_NAME = 'kv';
const KEY_PREFIX = 'carbocraft';
const CHANNEL_NAME = 'carbocraft-storage';

const LS = () => globalThis.localStorage;

let db = null;
let mode = 'localstorage';        // 'indexeddb' | 'localstorage'
let cache = new Map();            // key -> string (только при mode === 'indexeddb')
let lastError = null;
let channel = null;

// Очередь записи: key -> строка (put) или null (delete).
// Map схлопывает повторные записи одного ключа до последнего значения.
const queue = new Map();
let running = null;               // Promise текущей записи или null

// ---------- Публичный синхронный фасад ----------

export const storage = {
  get mode() { return mode; },
  get lastError() { return lastError; },

  getItem(key) {
    key = String(key);
    if (mode !== 'indexeddb') {
      const ls = LS();
      try { return ls ? ls.getItem(key) : null; } catch { return null; }
    }
    return cache.has(key) ? cache.get(key) : null;
  },

  setItem(key, value) {
    key = String(key);
    value = String(value);
    if (mode !== 'indexeddb') {
      const ls = LS();
      if (!ls) return false;
      ls.setItem(key, value);       // может бросить QuotaExceeded — ловят вызывающие
      return true;
    }
    cache.set(key, value);
    enqueue(key, value);
    return true;
  },

  removeItem(key) {
    key = String(key);
    if (mode !== 'indexeddb') {
      const ls = LS();
      if (!ls) return;
      ls.removeItem(key);
      return;
    }
    cache.delete(key);
    enqueue(key, null);
  },

  // Как Storage.key(i)/length — для обхода ключей (миграция старых миров).
  key(i) {
    if (mode !== 'indexeddb') {
      const ls = LS();
      try { return ls ? ls.key(i) : null; } catch { return null; }
    }
    return [...cache.keys()][i] ?? null;
  },

  get length() {
    if (mode !== 'indexeddb') {
      const ls = LS();
      try { return ls ? ls.length : 0; } catch { return 0; }
    }
    return cache.size;
  },

  // Ждёт, пока очередь записи в IndexedDB опустеет. true — всё записано без ошибок.
  // Вызывать перед навигацией (переход на другой мир/выход в меню), когда важна
  // долговечность только что сделанных изменений; в localStorage-режиме — сразу true.
  async flush() {
    while (running) await running;
    if (queue.size) {         // прошлая запись сорвалась — одна повторная попытка
      running = drain();
      while (running) await running;
    }
    return lastError === null;
  },
};

// ---------- Очередь записи ----------

function enqueue(key, value) {
  queue.set(key, value);
  if (!running) running = drain();
}

async function drain() {
  lastError = null;
  let failed = null;
  try {
    while (queue.size) {
      if (!db) throw new Error('IndexedDB не инициализирована');
      failed = [...queue];
      queue.clear();
      await writeBatch(failed);
      notifyOtherTabs(failed);
      failed = null;
    }
  } catch (e) {
    lastError = e;
    // Возвращаем несохранённые ключи в очередь (если их уже не перезаписали
    // более свежим значением), чтобы следующая запись или flush их повторила.
    // Сам по себе drain() больше не запускается — иначе бесконечный цикл.
    if (failed) for (const [k, v] of failed) if (!queue.has(k)) queue.set(k, v);
    console.warn('Carbocraft: не удалось сохранить данные в IndexedDB:', e);
  } finally {
    running = null;
  }
}

function writeBatch(batch) {
  return new Promise((resolve, reject) => {
    let tx;
    try { tx = db.transaction(STORE_NAME, 'readwrite'); } catch (e) { reject(e); return; }
    const store = tx.objectStore(STORE_NAME);
    for (const [key, value] of batch) {
      if (value === null) store.delete(key);
      else store.put(value, key);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('ошибка транзакции IndexedDB'));
    tx.onabort = () => reject(tx.error || new Error('транзакция IndexedDB прервана'));
  });
}

// Другие вкладки с той же игрой держат свой кэш; после успешной записи
// сообщаем им новые значения, чтобы реестр миров и настройки не расходились.
function notifyOtherTabs(batch) {
  if (!channel) return;
  try { channel.postMessage({ type: 'writes', entries: batch }); } catch { /* канал закрыт */ }
}

function setupChannel() {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || msg.type !== 'writes' || !Array.isArray(msg.entries)) return;
      for (const [key, value] of msg.entries) {
        if (queue.has(key)) continue;   // у этой вкладки ещё не записано своё значение
        if (value === null) cache.delete(key); else cache.set(key, value);
      }
    };
  } catch { channel = null; }
}

// ---------- Инициализация и миграция ----------

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB недоступна')); return; }
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VERSION); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains(STORE_NAME)) d.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('не удалось открыть IndexedDB'));
    req.onblocked = () => reject(new Error('открытие IndexedDB заблокировано другой вкладкой'));
  });
}

function readAll(database) {
  return new Promise((resolve, reject) => {
    const out = [];
    let tx;
    try { tx = database.transaction(STORE_NAME, 'readonly'); } catch (e) { reject(e); return; }
    const req = tx.objectStore(STORE_NAME).openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (cur) { out.push([cur.key, cur.value]); cur.continue(); }
      else resolve(out);
    };
    req.onerror = () => reject(req.error || new Error('не удалось прочитать IndexedDB'));
    tx.onabort = () => reject(tx.error || new Error('чтение IndexedDB прервано'));
  });
}

function legacyEntries() {
  const out = [];
  let ls = null;
  try { ls = LS(); } catch { ls = null; }
  if (!ls) return out;
  try {
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      if (typeof key === 'string' && key.startsWith(KEY_PREFIX)) {
        const value = ls.getItem(key);
        if (typeof value === 'string') out.push([key, value]);
      }
    }
  } catch { /* localStorage недоступен — переносить нечего */ }
  return out;
}

function clearLegacyLocalStorage() {
  let ls = null;
  try { ls = LS(); } catch { ls = null; }
  if (!ls) return;
  try {
    const keys = [];
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      if (typeof key === 'string' && key.startsWith(KEY_PREFIX)) keys.push(key);
    }
    for (const key of keys) ls.removeItem(key);
  } catch { /* ignore */ }
}

// Вызывается один раз до импорта main.js (см. index.html).
// Ошибки не пробрасываются: при любой проблеме с IndexedDB игра продолжает
// работать на localStorage, как до замены.
export async function initStorage() {
  if (mode === 'indexeddb') return storage;

  let opened = null;
  try { opened = await openDb(); }
  catch (e) {
    console.warn('Carbocraft: IndexedDB недоступна, используется localStorage:', e);
    return storage;
  }

  let entries;
  try { entries = await readAll(opened); }
  catch (e) {
    console.warn('Carbocraft: не удалось прочитать IndexedDB, используется localStorage:', e);
    try { opened.close(); } catch { /* ignore */ }
    return storage;
  }

  cache = new Map(entries);
  db = opened;
  mode = 'indexeddb';
  lastError = null;
  setupChannel();

  // Перенос данных старой версии. Ключи, которые уже есть в IndexedDB, не
  // перезаписываем (IDB — источник истины). После успешной записи удаляем
  // перенесённые ключи из localStorage, чтобы не хранить данные дважды.
  const legacy = legacyEntries().filter(([key]) => !cache.has(key));
  if (legacy.length) {
    try {
      await writeBatch(legacy);
      for (const [key, value] of legacy) cache.set(key, value);
      clearLegacyLocalStorage();
      console.log(`Carbocraft: перенесено в IndexedDB записей из localStorage: ${legacy.length}`);
    } catch (e) {
      // Не удаляем старые ключи — перенос повторится при следующем запуске.
      // В этой сессии данные всё равно должны быть видны: кладём их в кэш
      // (дальнейшие записи по этим ключам уйдут в IndexedDB обычным путём).
      for (const [key, value] of legacy) cache.set(key, value);
      console.warn('Carbocraft: не удалось перенести данные из localStorage:', e);
    }
  } else {
    clearLegacyLocalStorage();
  }
  return storage;
}
