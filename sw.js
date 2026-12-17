// ============================================
// FireLand · Service Worker · v27.13.2
// Кэширует лаунчер и его скрипты (маскот fireek.mp4 — вне precache)
// ============================================

const CACHE_NAME = 'fireland-v27.15.1';
const CACHE_VERSION = '27.15.1';

// Что кэшируем при установке
const PRECACHE_URLS = [
  './',
  './index.html',
  './supabase.js?v=101',
  './style.css?v=101',
  './storage.js?v=101',
  './games.js?v=101',
  './profile.js?v=101',
  './sound.js?v=101',
  './streak.js?v=101',
  './device.js?v=101',
  './leaderboard.js?v=101',
  './script.js?v=101',
  './messenger.js?v=101',
  './manifest.json'
];

// Ключ кэша без query-строки. Игры и утилиты открываются с ?v=<timestamp>
// (см. openGame), поэтому при старом кэшировании каждый запуск создавал
// новую запись в кэше, а офлайн не находил уже сохранённую страницу.
function cacheKey(request) {
  const u = new URL(request.url);
  return u.origin + u.pathname;
}

// ============================================
// INSTALL — кэшируем всё
// ============================================
self.addEventListener('install', (event) => {
  console.log('[SW] Install v' + CACHE_VERSION);
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const results = await Promise.allSettled(
        PRECACHE_URLS.map(url =>
          cache.add(url).catch(err => {
            console.warn('[SW] Не удалось закэшировать:', url, err);
          })
        )
      );
      console.log('[SW] Precache:', results.filter(r => r.status === 'fulfilled').length, '/', PRECACHE_URLS.length);
      return self.skipWaiting();
    })
  );
});

// ============================================
// ACTIVATE — удаляем старые кэши
// ============================================
self.addEventListener('activate', (event) => {
  console.log('[SW] Activate v' + CACHE_VERSION);
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter(key => key !== CACHE_NAME).map(key => {
          console.log('[SW] Удаляю старый кэш:', key);
          return caches.delete(key);
        })
      );
    }).then(() => self.clients.claim())
  );
});

// ============================================
// FETCH — отдаём из кэша, если офлайн
// ============================================
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (url.origin !== self.location.origin) return;
  if (request.method !== 'GET') return;

  // ✅ НЕ кэшируем range-запросы (видео/аудио 206)
  if (request.headers.has('range')) return;

  // Network-first для HTML
  if (request.headers.get('accept')?.includes('text/html')) {
    event.respondWith(
      fetch(request)
        .then(response => {
          // ✅ Проверяем, что 200 и НЕ partial
          if (response.ok && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(cacheKey(request), clone));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(cacheKey(request));
          if (cached) return cached;
          // Запасной index.html — только для самого лаунчера. Иначе офлайн
          // в iframe игры открывался бы лаунчер вместо сообщения об ошибке.
          const scopePath = new URL('./', self.location.href).pathname;
          if (url.pathname === scopePath || url.pathname.endsWith('/index.html')) {
            return caches.match('./index.html');
          }
          return new Response('Офлайн: эта страница ещё не сохранена в кэш.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        })
    );
    return;
  }

  // Cache-first для всего остального
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then(cached => {
      if (cached) {
        fetch(request).then(response => {
          // ✅ Только 200, не 206
          if (response.ok && response.status === 200) {
            caches.open(CACHE_NAME).then(cache => cache.put(cacheKey(request), response));
          }
        }).catch(() => {});
        return cached;
      }
      return fetch(request).then(response => {
        // ✅ Только 200, не 206
        if (response.ok && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(cacheKey(request), clone));
        }
        return response;
      });
    })
  );
});

// ============================================
// MESSAGE
// ============================================
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
  if (event.data === 'GET_VERSION') {
    event.ports[0].postMessage({ version: CACHE_VERSION });
  }
});

console.log('[SW] Загружено v' + CACHE_VERSION);
