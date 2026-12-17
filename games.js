// ============================================
// FireLand · games.js · v27.0.6 + OVERRIDE77 + LASTFRONTIER
// Данные игр + вкладки + UI игр + меню + таймер
// ============================================

// ============================================
// ДАННЫЕ
// ============================================
const GAMES = [
{id:'proryv1',name:'Прорыв 1',icon:'💻',genre:'RPG, Стратегия',difficulty:3,description:'Сражайся с 20 врагами, прокачивай ВПН и прорывайся через систему. Каждый враг уникален: от охранников РКН до самого Максута Шадаева. Покупай улучшения, ищи аптечки и докажи, что интернет — это свобода.',bg:'linear-gradient(135deg, #ff6b35, #e83040, #cc2244)'},
{id:'dom',name:'ДОМ',icon:'🏚️',genre:'Хоррор, Текстовый квест',difficulty:4,description:'Атмосферный текстовый квест в старом доме. Исследуй комнаты, собирай предметы, разгадывай тайны прошлого. Три вещи нужны, чтобы выбраться: ключ, свеча и фотография. Настоящий ужас в каждом углу.',bg:'linear-gradient(135deg, #8a7f7a, #b5a89e, #d4c8bd, #9a8e85)'},
{id:'cooking',name:'Великая кулинария',icon:'🍳',genre:'Симулятор, Крафт',difficulty:3,description:'Стань настоящим шеф-поваром! Смешивай ингредиенты, создавай новые рецепты, улучшай свою кухню и зарабатывай монеты. Чем сложнее рецепт — тем больше награда.',bg:'linear-gradient(135deg, #f7971e, #ffd200, #f9a825)'},
{id:'dom2',name:'ДОМ 2',icon:'🩸',genre:'Хоррор, Выживание',difficulty:5,description:'10 лет спустя ты вернулся. Найди 3 якоря. Сожги их. Освободи детей, которых дом держит. 5 концовок, живой таймкод, система разрушения. Настоящий хоррор. Дом помнит тебя.',bg:'linear-gradient(135deg, #6a0f0f, #a81818, #d62828, #8a1010)'},
{ id: 'proryv2', name: 'Прорыв 2', icon: '🛡️', genre: 'RPG, Текстовая, Пошаговая', difficulty: 4, description: 'Продолжение легендарной текстовой RPG. Сражайся с 20 уникальными врагами (от охранников РКН до Цензуры), угадывай их слабости (ВПН, Обман или Чай), прокачивай VPN от базового до КИБЕРПОРТАЛ X. Покупай улучшения, собирай аптечки и докажи, что интернет — это свобода!', bg: 'linear-gradient(135deg, #7a4aff, #4a1a8a, #2a0a6a)' },
{id:'kontrabandist',name:'Косм. контрабандист',icon:'🚀',genre:'Симулятор, Экономика',difficulty:4,description:'Стань капитаном космического корабля! Торгуй ресурсами, уклоняйся от пиратов, выполняй контракты и строй свою империю в открытом космосе.',bg:'linear-gradient(135deg, #0a1628, #1a3a6a, #0a2a5a)'},
{id:'robo26',name:'Robo-Cleaner 2.6',icon:'🤖',genre:'Экшен, Боевик',difficulty:4,description:'Сражайся с роботами-захватчиками в пошаговых битвах. Улучшай оружие, броню, героев и очищай город от машин. Каждый бой — это вызов.',bg:'linear-gradient(135deg, #2a3a4a, #4a5a6a, #3a4a5a)'},
{id:'fight',name:'БИТВА СИЛЬНЕЙШИХ',icon:'👊',genre:'Файтинг, Мультиплеер',difficulty:3,description:'Сражайся с друзьями на одном экране! Выбери персонажа и управляй им с геймпада. Докажи, кто достоин звания сильнейшего бойца.',bg:'linear-gradient(135deg, #cc2b5e, #753a88, #4a1a6a)'},
{id:'miner',name:'Шахтёр',icon:'⛏️',genre:'Кликер, Экономика',difficulty:2,description:'Отправляйся в шахты разных планет! Добывай руду, улучшай кирку, плавь слитки и продавай ресурсы. Чем глубже — тем ценнее находки.',bg:'linear-gradient(135deg, #2c3e50, #4a6a3a, #3a5a2a)'},
// 👇 LASTFRONTIER — обновлённое описание
{id:'lastfrontier',name:'Последний рубеж',icon:'🧟',genre:'Автобаттлер, Карточная, RPG',difficulty:4,description:'Автобаттлер в мире зомби-апокалипсиса v8.1. 76 уникальных карт (common → mythic → exclusive), 10 глав кампании, 50 уровней, 10 боссов, 15 артефактов, система резерва, прокачка карт до 10 уровня, достижения, ежедневная награда, авто-бой со скоростями ×1/×2/×4/×8 и экспорт/импорт сохранений. Собери всех зомби и стань укротителем вируса!',bg:'linear-gradient(135deg, #2e4a2e, #0d1a0d, #66ff66)'},
{id:'proryv3',name:'Прорыв 3',icon:'🌐',genre:'RPG, Стратегия, Финал',difficulty:5,description:'Финальная часть трилогии Прорыва! Выбери одну из четырёх фракций: Работник РКН, Хакер, Журналист или Инженер. Прокачивай VPN, сражайся с 25 уникальными врагами — от простого охранника до самого Максута Шадаева. Победи финального босса ЦЕНЗУРУ и освободи интернет!',bg:'linear-gradient(135deg, #c9418a, #a04ac9, #7a4ae0, #c9418a)'},
{id:'snakebattle',name:'Snakes Battle',icon:'🐍',genre:'Онлайн · PvP · Командный',difficulty:5,description:'Командные бои змеек — красные против синих, до 20 игроков. Управляй мышью, свайпами или геймпадом: ешь гранулы, расти, убивай врагов. Монеты за убийства → скины и боксы. Дорастёшь до 500 длины — придёт БОСС-ЗМЕЯ. Стань королём змеек!',bg:'linear-gradient(135deg, #05f138, #b8cf33, #05f138, #b8cf33)'},
{id:'pcgamer',name:'Компьютер Геймера',icon:'🎮',genre:'Симулятор, Стратегия',difficulty:4,description:'Собери игровой ПК мечты с нуля! Начни с GT 580 и i5-3570, прокачивай железо, выбирай сложность, покупай игры в Steam или качай пиратку. Стримь, майни, побеждай в турнирах и стань легендой киберспорта. 5 сложностей, 4 темы оформления, десятки апгрейдов и случайные события.',bg:'linear-gradient(135deg, #00f0ff, #ff00aa, #a855f7)'},
{ id: 'proryv4', name: 'Прорыв 4', icon: '💥', genre: 'Экшен, Платформер, RPG', difficulty: 5, description: 'Финальная битва за свободный интернет! 90 уровней, 3 главы (Финал, Очистка, Машина), 9 боссов и 17 уровней прокачки VPN — от базового до цепной молнии и сингулярности. Собирай крипту, покупай апгрейды, используй Прокси (Q) и уничтожь Искусственный Интеллект. Трилогия завершена — настало время Машины.', bg: 'linear-gradient(135deg, #07050b, #4a2348, #c9412f, #e39a63)' },
// 👇 OVERRIDE 77
{id:'override77',name:'OVERRIDE 77',icon:'🎯',genre:'Шутер, 3D, Тактический',difficulty:5,description:'Тактический 3D-шутер от первого лица. 24 вида оружия (пистолеты, ПП, винтовки, снайперки, дробовики, пулемёты), 4 карты (FOUNDRY, CITADEL, RIFT, COLONY), выбор стороны T/CT, магазин с закупкой, раунды, бомба, AI-враги, система брони и денег, реалистичные прицелы и FPS-счётчик. Полноценный CS-подобный геймплей прямо в браузере.',bg:'linear-gradient(135deg, #ff8800, #ff4400, #8b0000)'},
// 👇 CARBOCRAFT
{id:'carbocraft',name:'Carbocraft',icon:'🌍',genre:'Песочница, Воксельная, Выживание',difficulty:2,description:'Воксельная песочница в браузере на Three.js. Бесконечный процедурный мир генерируется из сида: континенты, биомы (лес, пустыня, снег, горы), пещеры, деревья, вода с волнами. 30 видов блоков и 32 процедурные 16×16-текстуры, нарисованные кодом — ни одного файла-картинки. Копай, строй, летай на двойном пробеле, перетаскивай блоки из инвентаря в хотбар. Собственный мешер чанков с Ambient Occlusion, тени от солнца, HDR-постобработка и отдельная вкладка настроек с 27 параметрами (экспозиция, туман, дальность прорисовки, тени, FOV). Мир и настройки сохраняются в браузере, сид меняется через ?seed=.',bg:'linear-gradient(135deg, #7ec850, #3f7a24, #8b6b43)'}
];

const UTILITIES = [
{id:'fireshop',name:'FireShop 3D',icon:'🎨',genre:'3D-редактор · Photoshop',difficulty:5,description:'Полноценный 3D/2D-редактор прямо в браузере. 3D-примитивы, свет, HDRI-окружение, покраска объектов, кисть-текстура, экспорт в GLB и PNG. 2D-режим с кистью, заливкой, фильтрами и текстом. Работает на Three.js.',bg:'linear-gradient(135deg, #ff6b35, #f7931e, #ffcd3c)',file:'УТИЛИТЫ/FireShop.html'},
  {
    id: 'musibox',
    name: 'Musibox Pro',
    icon: '🎧',
    genre: 'Музыка · Секвенсор · Студия',
    difficulty: 2,
    description: 'Создавай свою музыку! Множество треков — барабаны, басы, синты и вокал. Кликай по персонажам, комбинируй биты, лови бонусы за комбинации. Запиши и скачай свой микс — настоящая студия звукозаписи в браузере!',
    bg: 'linear-gradient(135deg, #4dabf7, #9775fa, #f783ac)',
    file: 'УТИЛИТЫ/Musibox Pro/main.html'
  },
{id:'cpstest',name:'Тест автокликера',icon:'⚡',genre:'Утилита · Тест',difficulty:1,description:'Проверь скорость своего автокликера или мыши. Показывает количество кликов и CPS (клики в секунду) в реальном времени. Оценивает скорость как «медленно / быстро / супер-скорость».',bg:'linear-gradient(135deg, #1a1a2e, #e94560, #0f3460)',file:'УТИЛИТЫ/тест cps.html'},
{ id: 'hypercalc', name: 'HYPERCALC', icon: '🧮', genre: 'Утилита · 20 в 1', difficulty: 4, description: 'Мощный калькулятор с 20 режимами в стиле киберпанк. Здесь есть всё: научные вычисления (sin, cos, log), программирование (HEX, BIN, OCT, битовые операции), конвертеры валют, длины, массы, температуры, а также ИМТ, кредитный калькулятор, расчёт чаевых и разница дат. Неоновый интерфейс, горячие клавиши и мгновенный результат.', bg: 'linear-gradient(135deg, #00f0ff, #ff00e0, #7cff00)', file: 'УТИЛИТЫ/HYPERCALC.html' },
{
    id: 'datagenerator',
    name: 'Генератор данных',
    icon: '🎲',
    genre: 'Утилита · Генератор',
    difficulty: 2,
    description: 'Генератор паролей, логинов, ников и email-адресов. Настрой длину пароля, включи заглавные/строчные/цифры/символы, исключи похожие символы (0/O, l/1). Стили логинов (слово+цифры, слово_слово, случайный), ников (геймерский xX_Nick_Xx, leet, эстетичный), email (имя.фамилия, имя+цифры, ник+цифры). Оценка надёжности пароля по энтропии. Всё генерируется локально в браузере — ничего не отправляется на сервер.',
    bg: 'linear-gradient(135deg, #667eea, #764ba2)',
    file: 'УТИЛИТЫ/Генератор данных.html'
  },
  {
    id: 'reversecalc',
    name: 'Обратный калькулятор',
    icon: '🔢',
    genre: 'Утилита · Математика',
    difficulty: 2,
    description: 'Введи целое число — калькулятор найдёт, какими путями его можно получить: арифметика, дроби, степени, факториалы, комбинаторика, корни и составные выражения. Варианты отсортированы по красоте; нажми на карточку, чтобы скопировать выражение. Работает полностью локально.',
    bg: 'linear-gradient(135deg, #6ea8fe, #8b5cf6, #22d3ee)',
    file: 'УТИЛИТЫ/Обратный калькулятор.html'
  }
];

const GAME_FILES = {
proryv1:'ИГРЫ/Прорыв.html',
cooking:'ИГРЫ/Великая кулинария.html',
proryv2:'ИГРЫ/Прорыв 2.html',
kontrabandist:'ИГРЫ/Космический контробандист.html',
robo26:'ИГРЫ/Robo-cleaner2.0.html',
fight:'ИГРЫ/БИТВА СИЛЬНЕЙШИХ.html',
miner:'ИГРЫ/Шахтер/Шахтер.html',
lastfrontier:'ИГРЫ/ПОСЛЕДНИЙ РУБЕЖ.html',
proryv3:'ИГРЫ/Прорыв 3.html',
proryv4: 'ИГРЫ/Прорыв 4/Прорыв 4.html',
dom:'ИГРЫ/ДОМ.html',
dom2:'ИГРЫ/ДОМ 2.html',
pcgamer:'ИГРЫ/Компьютер Геймера.html',
snakebattle:'ИГРЫ/snakebattle.html',
// 👇 OVERRIDE 77
override77:'ИГРЫ/OVERRIDE 77/main.html',
// 👇 CARBOCRAFT
carbocraft:'ИГРЫ/Carbocraft/index.html',
musibox:'УТИЛИТЫ/Musibox Pro/main.html',
fireshop:'УТИЛИТЫ/FireShop.html',
cpstest:'УТИЛИТЫ/тест cps.html',
hypercalc: 'УТИЛИТЫ/HYPERCALC.html',
datagenerator: 'УТИЛИТЫ/Генератор данных.html',
reversecalc: 'УТИЛИТЫ/Обратный калькулятор.html'
};

// ============================================
// ХЕЛПЕР
// ============================================
function getState() {
  return window.state || null;
}

function gamesFormatTime(sec) {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (h > 0) return `${h}ч ${m}м`;
  if (m > 0) return `${m}м ${s}с`;
  return `${s}с`;
}

// ============================================
// ВКЛАДКИ
// ============================================
function initTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
      if (btn.dataset.tab === 'quests') {
        if (typeof window.renderQuests === 'function') window.renderQuests();
        const s = getState();
        if (s && s.todayStats) s.todayStats.questsViewed = true;
        if (typeof window.updateQuestProgress === 'function') window.updateQuestProgress();
      }
      if (btn.dataset.tab === 'leaderboard') {
        if (typeof window.refreshLeaderboard === 'function') window.refreshLeaderboard();
      }
      if (btn.dataset.tab === 'chat') {
        if (typeof window.onChatTabOpen === 'function') window.onChatTabOpen();
      }
      if (btn.dataset.tab === 'utilities') {
        renderUtilities();
      }
    });
  });
}

// ============================================
// UI ИГР
// ============================================
let isGameOpen = false;
let menuHideTimer = null;
let backBtnListenersAdded = false;
let isMenuVisible = false;
let isMenuOpen = false;
let menuRafPending = false;
let currentGameStartTime = 0;
let sessionXpStart = 0;
let sessionAchEarned = [];
let sessionStartTotalTime = 0;
let tickInterval = null;
let lastTickTime = 0;
let lastPlayedGameId = null;

let gameTouchStartX = 0;
let gameTouchStartY = 0;
let gameTouchStartTime = 0;

function toggleFavorite(gameId, event) {
  if (event) event.stopPropagation();
  const s = getState();
  if (!s) return;
  if (!s.favorites) s.favorites = [];
  const idx = s.favorites.indexOf(gameId);
  if (idx >= 0) s.favorites.splice(idx, 1);
  else {
    s.favorites.push(gameId);
    if (typeof window.unlockAch === 'function') window.unlockAch('favorite_add');
    if (s.todayStats) s.todayStats.favAdded = (s.todayStats.favAdded || 0) + 1;
    if (typeof window.updateQuestProgress === 'function') window.updateQuestProgress();
  }
  if (typeof window.saveState === 'function') window.saveState();
  renderGames();
  renderUtilities();
}

function selectGame(gameId) {
  const game = GAMES.find(g => g.id === gameId);
  if (!game) return;
  const s = getState();
  if (!s) return;
  s.selectedGameId = gameId;
  s.selectedUtilityId = null;
  if (typeof window.saveState === 'function') window.saveState();
  document.querySelectorAll('#gameGrid .game-card').forEach(card => {
    card.classList.toggle('selected', card.dataset.gameId === gameId);
  });
  document.querySelectorAll('#utilGrid .game-card').forEach(card => card.classList.remove('selected'));
  document.getElementById('noGameSelected').style.display = 'none';
  const detailEl = document.getElementById('gameDetail');
  detailEl.style.display = 'flex';
  const stars = '⭐'.repeat(game.difficulty) + '☆'.repeat(5 - game.difficulty);
  const playedTime = (s.playTime && s.playTime[gameId]) || 0;
  const timeStr = playedTime > 0 ? gamesFormatTime(playedTime) : 'не играл';
  const isFav = s.favorites && s.favorites.includes(gameId);
  detailEl.innerHTML = `
    <div class="icon">${game.icon}</div>
    <div class="name">${game.name}</div>
    <div class="genre">🎭 ${game.genre}</div>
    <div class="difficulty">${stars}</div>
    <div class="description">${game.description}</div>
    <div style="font-size:14px;color:var(--text-secondary);font-weight:600;margin-bottom:14px;">⏱️ Проведено времени: <span style="color:var(--accent-secondary)">${timeStr}</span></div>
    <div style="display:flex;gap:10px;align-items:center;">
      <button class="play-btn" id="playFromDetail">🎮 Играть</button>
      <button class="fav-btn-detail" id="favFromDetail" style="background:${isFav?'var(--accent-secondary)':'var(--bg-card)'};border:1px solid var(--border);color:${isFav?'#060a1a':'var(--text)'};padding:16px 20px;border-radius:40px;font-size:22px;cursor:pointer;">${isFav?'⭐':'☆'}</button>
    </div>`;
  document.getElementById('playFromDetail').addEventListener('click', () => openGame(gameId));
  document.getElementById('favFromDetail').addEventListener('click', (e) => {
    toggleFavorite(gameId, e);
    selectGame(gameId);
  });
}

function selectUtility(utilId) {
  const util = UTILITIES.find(u => u.id === utilId);
  if (!util) return;
  const s = getState();
  if (!s) return;
  s.selectedUtilityId = utilId;
  s.selectedGameId = null;
  if (typeof window.saveState === 'function') window.saveState();
  document.querySelectorAll('#utilGrid .game-card').forEach(card => {
    card.classList.toggle('selected', card.dataset.gameId === utilId);
  });
  document.querySelectorAll('#gameGrid .game-card').forEach(card => card.classList.remove('selected'));
  document.getElementById('noUtilSelected').style.display = 'none';
  const detailEl = document.getElementById('utilDetail');
  detailEl.style.display = 'flex';
  const stars = '⭐'.repeat(util.difficulty) + '☆'.repeat(5 - util.difficulty);
  const playedTime = (s.playTime && s.playTime[utilId]) || 0;
  const timeStr = playedTime > 0 ? gamesFormatTime(playedTime) : 'не использовал';
  const isFav = s.favorites && s.favorites.includes(utilId);
  detailEl.innerHTML = `
    <div class="icon">${util.icon}</div>
    <div class="name">${util.name}</div>
    <div class="genre">🎭 ${util.genre}</div>
    <div class="difficulty">${stars}</div>
    <div class="description">${util.description}</div>
    <div style="font-size:14px;color:var(--text-secondary);font-weight:600;margin-bottom:14px;">⏱️ Проведено времени: <span style="color:var(--accent-secondary)">${timeStr}</span></div>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
      <button class="play-btn util-play-btn" id="playFromDetailUtil">🛠️ Открыть</button>
      <button class="play-btn util-newtab-btn" id="newTabFromDetailUtil" style="background:var(--bg-card);border:1px solid var(--border);color:var(--text);padding:16px 20px;border-radius:40px;font-size:16px;cursor:pointer;">↗ В новой вкладке</button>
      <button class="fav-btn-detail" id="favFromDetailUtil" style="background:${isFav?'var(--accent-secondary)':'var(--bg-card)'};border:1px solid var(--border);color:${isFav?'#060a1a':'var(--text)'};padding:16px 20px;border-radius:40px;font-size:22px;cursor:pointer;">${isFav?'⭐':'☆'}</button>
    </div>`;
  document.getElementById('playFromDetailUtil').addEventListener('click', () => openGame(utilId));
  document.getElementById('newTabFromDetailUtil').addEventListener('click', () => {
    window.open(util.file, '_blank', 'noopener');
  });
  document.getElementById('favFromDetailUtil').addEventListener('click', (e) => {
    toggleFavorite(utilId, e);
    selectUtility(utilId);
  });
}

function clearSelection() {
  const s = getState();
  if (s) {
    s.selectedGameId = null;
    s.selectedUtilityId = null;
    if (typeof window.saveState === 'function') window.saveState();
  }
  document.querySelectorAll('.game-card').forEach(card => card.classList.remove('selected'));
  const ng = document.getElementById('noGameSelected'); if (ng) ng.style.display = 'flex';
  const gd = document.getElementById('gameDetail'); if (gd) { gd.style.display = 'none'; gd.innerHTML = ''; }
  const nu = document.getElementById('noUtilSelected'); if (nu) nu.style.display = 'flex';
  const ud = document.getElementById('utilDetail'); if (ud) { ud.style.display = 'none'; ud.innerHTML = ''; }
}

function renderGames() {
  const grid = document.getElementById('gameGrid');
  if (!grid) return;
  grid.innerHTML = '';
  const s = getState();
  if (!s) return;
  const favs = s.favorites || [];
  const filtered = [...GAMES].sort((a, b) => {
    const af = favs.includes(a.id) ? 0 : 1;
    const bf = favs.includes(b.id) ? 0 : 1;
    return af - bf;
  });
  document.getElementById('gamesCount').textContent = filtered.length;
  filtered.forEach(game => grid.appendChild(createGameCard(game)));
}

function renderUtilities() {
  const grid = document.getElementById('utilGrid');
  if (!grid) return;
  grid.innerHTML = '';
  const s = getState();
  if (!s) return;
  const favs = s.favorites || [];
  const filtered = [...UTILITIES].sort((a, b) => {
    const af = favs.includes(a.id) ? 0 : 1;
    const bf = favs.includes(b.id) ? 0 : 1;
    return af - bf;
  });
  document.getElementById('utilCount').textContent = filtered.length;
  filtered.forEach(util => grid.appendChild(createUtilityCard(util)));
}

function createGameCard(game) {
  const card = document.createElement('div');
  card.className = 'game-card';
  card.dataset.gameId = game.id;
  const s = getState();
  if (s && s.selectedGameId === game.id) card.classList.add('selected');
  const isFav = s && s.favorites && s.favorites.includes(game.id);
  card.innerHTML = `
    <button class="fav-btn ${isFav ? 'active' : ''}" data-fav-id="${game.id}">${isFav ? '⭐' : '☆'}</button>
    <div class="card-bg" style="background:${game.bg};"></div>
    <div class="card-content"><span class="icon">${game.icon}</span><div class="name">${game.name}</div></div>`;
  card.addEventListener('click', (e) => {
    if (e.target.closest('.fav-btn')) return;
    selectGame(game.id);
  });
  card.querySelector('.fav-btn').addEventListener('click', (e) => toggleFavorite(game.id, e));
  return card;
}

function createUtilityCard(util) {
  const card = document.createElement('div');
  card.className = 'game-card util-card';
  card.dataset.gameId = util.id;
  const s = getState();
  if (s && s.selectedUtilityId === util.id) card.classList.add('selected');
  const isFav = s && s.favorites && s.favorites.includes(util.id);
  card.innerHTML = `
    <div class="exp-badge" style="background:linear-gradient(135deg,#22c55e,#16a34a);">УТИЛИТА</div>
    <button class="fav-btn ${isFav ? 'active' : ''}" data-fav-id="${util.id}">${isFav ? '⭐' : '☆'}</button>
    <div class="card-bg" style="background:${util.bg};"></div>
    <div class="card-content"><span class="icon">${util.icon}</span><div class="name">${util.name}</div></div>`;
  card.addEventListener('click', (e) => {
    if (e.target.closest('.fav-btn')) return;
    selectUtility(util.id);
  });
  card.querySelector('.fav-btn').addEventListener('click', (e) => toggleFavorite(util.id, e));
  return card;
}

// ============================================
// МЕНЮ ИГРЫ
// ============================================
function checkGameMenuVisibility(e) {
  if (!isGameOpen) return;
  if (menuRafPending) return;
  menuRafPending = true;
  requestAnimationFrame(() => {
    menuRafPending = false;
    const wrapper = document.getElementById('gameMenuWrapper');
    const dropdown = document.getElementById('gameMenuDropdown');
    if (!wrapper || !dropdown) return;
    const isInTopZone = e.clientX < 80 && e.clientY < 80;
    if (isInTopZone) {
      if (!isMenuVisible) { isMenuVisible = true; wrapper.classList.add('visible'); }
      clearTimeout(menuHideTimer);
    } else {
      if (isMenuOpen) return;
      clearTimeout(menuHideTimer);
      menuHideTimer = setTimeout(() => {
        if (isMenuOpen) return;
        wrapper.classList.remove('visible');
        isMenuVisible = false;
      }, 5000);
    }
  });
}

function addGameMenuListeners() {
  if (backBtnListenersAdded) return;
  document.addEventListener('mousemove', checkGameMenuVisibility);
  document.addEventListener('touchstart', handleGameTouchStart, { passive: true });
  document.addEventListener('touchend', handleGameTouchEnd, { passive: true });
  if (window.matchMedia('(hover: none) and (pointer: coarse)').matches) {
    const wrapper = document.getElementById('gameMenuWrapper');
    if (wrapper) wrapper.classList.add('visible');
  }
  showMenuSwipeHint();
  backBtnListenersAdded = true;
}

function handleGameTouchStart(e) {
  if (!isGameOpen) return;
  const t = e.touches[0];
  if (!t) return;
  gameTouchStartX = t.clientX;
  gameTouchStartY = t.clientY;
  gameTouchStartTime = Date.now();
}

function handleGameTouchEnd(e) {
  if (!isGameOpen) return;
  const t = e.changedTouches[0];
  if (!t) return;
  const dx = t.clientX - gameTouchStartX;
  const dy = t.clientY - gameTouchStartY;
  const dt = Date.now() - gameTouchStartTime;
  if (dt < 400 && dy > 80 && Math.abs(dx) < 60 && gameTouchStartY < window.innerHeight * 0.4) {
    toggleGameMenu();
    return;
  }
  if (dt < 400 && dy < -80 && Math.abs(dx) < 60) {
    closeGameMenu();
  }
}

function toggleGameMenu() {
  const dropdown = document.getElementById('gameMenuDropdown');
  const wrapper = document.getElementById('gameMenuWrapper');
  if (!dropdown || !wrapper) return;
  wrapper.classList.add('visible');
  const nowOpen = dropdown.classList.toggle('open');
  isMenuOpen = nowOpen;
  if (typeof window.vibrateDevice === 'function') window.vibrateDevice();
}

function showMenuSwipeHint() {
  if (!window.matchMedia('(hover: none) and (pointer: coarse)').matches) return;
  let hint = document.querySelector('.game-menu-swipe-hint');
  if (!hint) {
    hint = document.createElement('div');
    hint.className = 'game-menu-swipe-hint';
    hint.textContent = '⬇ Свайп вниз для меню';
    const container = document.getElementById('gameFrameContainer');
    if (container) container.appendChild(hint);
  }
  hint.classList.add('show');
  setTimeout(() => hint.classList.remove('show'), 3500);
}

function removeGameMenuListeners() {
  document.removeEventListener('mousemove', checkGameMenuVisibility);
  document.removeEventListener('touchstart', handleGameTouchStart);
  document.removeEventListener('touchend', handleGameTouchEnd);
  backBtnListenersAdded = false;
  const wrapper = document.getElementById('gameMenuWrapper');
  const dropdown = document.getElementById('gameMenuDropdown');
  if (wrapper) wrapper.classList.remove('visible');
  if (dropdown) dropdown.classList.remove('open');
  isMenuVisible = false;
  isMenuOpen = false;
  clearTimeout(menuHideTimer);
}

function closeGameMenu() {
  const dropdown = document.getElementById('gameMenuDropdown');
  if (dropdown) dropdown.classList.remove('open');
  isMenuOpen = false;
}

function showGameSkeleton() {
  const sk = document.getElementById('gameSkeleton');
  if (sk) { sk.classList.remove('hidden'); sk.style.display = 'flex'; }
}

function hideGameSkeleton() {
  const sk = document.getElementById('gameSkeleton');
  if (sk) {
    sk.classList.add('hidden');
    setTimeout(() => { sk.style.display = 'none'; }, 400);
  }
}

// ============================================
// ОТКРЫТИЕ / ЗАКРЫТИЕ ИГРЫ
// ============================================
function openGame(gameId) {
  const s = getState();
  if (!s) { console.warn('[games] state не готов'); return; }
  const container = document.getElementById('gameFrameContainer');
  const iframe = document.getElementById('gameIframe');
  const file = GAME_FILES[gameId];
  if (!file) { alert('❌ Файл не найден: ' + gameId); return; }
  const isUtil = UTILITIES.some(u => u.id === gameId);

  s.lastGameId = gameId;
  s.lastGameTime = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

  currentGameStartTime = Date.now();
  sessionStartTotalTime = s.totalTime || 0;
  sessionXpStart = s.totalXp || 0;
  sessionAchEarned = [];

  if (typeof window.saveState === 'function') window.saveState();
  updateLastGameBar();
  const achBefore = new Set(s.achievements || []);
  // Сначала фиксируем снимок достижений, потом начисляем достижения за запуск:
  // иначе они попадают в achBefore и не показываются в итогах сессии.
  checkGameAchievements(gameId);
  if (typeof window.hideMascot === 'function') window.hideMascot();
  document.body.classList.add('game-active');
  showGameSkeleton();
  try { iframe.src = 'about:blank'; } catch (e) {}
  iframe.onload = null;
  iframe.onerror = null;
  if (isUtil) {
    iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-pointer-lock allow-popups allow-forms allow-modals allow-downloads allow-orientation-lock allow-top-navigation-by-user-activation');
  } else {
    iframe.removeAttribute('sandbox');
  }
  iframe.setAttribute('allow', 'fullscreen; gamepad; autoplay; accelerometer; gyroscope; magnetometer; microphone; camera; clipboard-read; clipboard-write; picture-in-picture');
  let loadHandled = false;
  const onLoad = () => { if (loadHandled) return; loadHandled = true; hideGameSkeleton(); };
  iframe.onload = onLoad;
  iframe.onerror = onLoad;
  const cacheBusted = file + (file.includes('?') ? '&' : '?') + 'v=' + Date.now();
  requestAnimationFrame(() => { iframe.src = cacheBusted; });
  container.style.display = 'block';
  isGameOpen = true;
  setTimeout(() => { if (isGameOpen) hideGameSkeleton(); }, 4000);
  startTimeTicker(gameId);
  addGameMenuListeners();
  const achTrackInterval = setInterval(() => {
    if (!isGameOpen) { clearInterval(achTrackInterval); return; }
    const st = getState();
    if (!st || !st.achievements) return;
    st.achievements.forEach(id => {
      if (!achBefore.has(id) && !sessionAchEarned.includes(id)) sessionAchEarned.push(id);
    });
  }, 1000);
}

function closeGame() {
  if (!isGameOpen) return;
  document.body.classList.remove('game-active');
  const container = document.getElementById('gameFrameContainer');
  const iframe = document.getElementById('gameIframe');
  const sessionTime = Math.floor((Date.now() - currentGameStartTime) / 1000);
  const s = getState();
  if (s) {
    if (s.totalTime >= sessionStartTotalTime) {
      const trackedSessionTime = Math.max(0, s.totalTime - (sessionStartTotalTime || 0));
      const missedTime = Math.max(0, sessionTime - trackedSessionTime);
      if (missedTime > 0 && missedTime < 3600) {
        s.totalTime += missedTime;
        if (s.lastGameId) {
          if (!s.playTime) s.playTime = {};
          s.playTime[s.lastGameId] = (s.playTime[s.lastGameId] || 0) + missedTime;
        }
      }
    }
  }
  const sessionXp = s ? (s.totalXp - sessionXpStart) : 0;
  container.style.display = 'none';
  iframe.src = 'about:blank';
  isGameOpen = false;
  stopTimeTicker();
  removeGameMenuListeners();
  hideGameSkeleton();
  if (typeof window.showMascot === 'function') window.showMascot();
  if (sessionTime >= 5 && s) showPostGameScreen(s.lastGameId, sessionTime, sessionXp, sessionAchEarned);
  if (typeof window.saveState === 'function') window.saveState(true);
}

function showPostGameScreen(gameId, sessionTime, xpGained, achEarned) {
  const ALL = [...GAMES, ...UTILITIES];
  const game = ALL.find(g => g.id === gameId);
  if (!game) return;
  lastPlayedGameId = gameId;
  document.getElementById('pgIcon').textContent = game.icon;
  document.getElementById('pgName').textContent = game.name;
  const mm = Math.floor(sessionTime / 60), ss = sessionTime % 60;
  document.getElementById('pgSessionTime').textContent = mm > 0 ? `${mm}м ${ss}с` : `${ss}с`;
  document.getElementById('pgXpGained').textContent = '+' + Math.max(0, xpGained);
  document.getElementById('pgAchGained').textContent = achEarned.length;
  const achInfo = document.getElementById('pgAchInfo');
  if (achEarned.length > 0) {
    const ACH = window.ACHIEVEMENTS || [];
    const names = achEarned.map(id => {
      const a = ACH.find(x => x.id === id);
      return a ? `${a.icon} ${a.name}` : '';
    }).filter(Boolean);
    achInfo.innerHTML = `<b>🏆 Новые достижения:</b><br>${names.join('<br>')}`;
    achInfo.style.display = 'block';
  } else {
    achInfo.style.display = 'none';
  }
  document.getElementById('postGameModal').classList.add('show');
}

function updateLastGameBar() {
  const bar = document.getElementById('lastGameBar');
  const icon = document.getElementById('lastGameIcon');
  const name = document.getElementById('lastGameName');
  const time = document.getElementById('lastGameTime');
  const playBtn = document.getElementById('lastGamePlayBtn');
  const s = getState();
  if (!s) return;
  if (s.lastGameId) {
    const ALL = [...GAMES, ...UTILITIES];
    const game = ALL.find(g => g.id === s.lastGameId);
    if (game) {
      icon.textContent = game.icon;
      name.textContent = game.name;
      time.textContent = s.lastGameTime ? `⏱️ ${s.lastGameTime}` : '';
      bar.classList.add('show');
      playBtn.onclick = () => openGame(game.id);
      return;
    }
  }
  bar.classList.remove('show');
}

// ============================================
// ТАЙМЕР
// ============================================
function startTimeTicker(gameId) {
  if (tickInterval) clearInterval(tickInterval);
  lastTickTime = Date.now();
  tickInterval = setInterval(() => {
    const now = Date.now();
    const elapsed = Math.floor((now - lastTickTime) / 1000);
    if (elapsed < 1) return;
    const cappedElapsed = Math.min(elapsed, 5);
    lastTickTime += cappedElapsed * 1000;
    const s = getState();
    if (!s) return;
    s.totalTime += cappedElapsed;
    if (!s.playTime[gameId]) s.playTime[gameId] = 0;
    s.playTime[gameId] += cappedElapsed;
    if (!s.temporalParadox) s.temporalParadox = { level: 1, totalAccumulated: 0 };
    s.temporalParadox.totalAccumulated += cappedElapsed;
    checkParadox();
    const today = typeof window.todayStr === 'function' ? window.todayStr() : new Date().toISOString().slice(0, 10);
    if (!s.todayStats || s.todayStats.date !== today) {
      s.todayStats = {
        date: today, gamesPlayed: [], timeSpent: 0, utilPlayed: [], favPlayed: [],
        achEarned: 0, favAdded: 0, nickSet: false, themeChanged: false,
        fullscreenUsed: false, profileViewed: false, settingsViewed: false,
        questsViewed: false, favTimeSpent: 0, caseOpened: 0
      };
    }
    s.todayStats.timeSpent += cappedElapsed;
    if (s.favorites && s.favorites.includes(gameId)) {
      s.todayStats.favTimeSpent = (s.todayStats.favTimeSpent || 0) + cappedElapsed;
    }
    const totalMin = Math.floor(s.totalTime / 60);
    if (typeof window.unlockAch === 'function') {
      if (totalMin >= 1) window.unlockAch('time_1min');
      if (totalMin >= 10) window.unlockAch('time_10min');
      if (totalMin >= 30) window.unlockAch('time_30min');
      if (totalMin >= 60) window.unlockAch('time_1hour');
      if (totalMin >= 300) window.unlockAch('time_5hours');
      const h = new Date().getHours();
      if (h >= 0 && h < 5) window.unlockAch('night_owl');
      if (h >= 5 && h < 7) window.unlockAch('early_bird');
      if (h >= 12 && h < 14) window.unlockAch('lunch_time');
    }
    if (typeof window.updateQuestProgress === 'function') window.updateQuestProgress();
    updateLastGameBar();
    if (typeof window.updateLevelDisplay === 'function') window.updateLevelDisplay();
    if (typeof window.checkLevelAchievements === 'function') window.checkLevelAchievements();
    if (typeof window.saveState === 'function') window.saveState();
  }, 1000);
}

function stopTimeTicker() {
  if (tickInterval) clearInterval(tickInterval);
}

function checkParadox() {
  let guard = 0;
  const MAX_ITERATIONS = 100;
  let changed = false;
  const s = getState();
  if (!s) return;
  if (!s.temporalParadox) s.temporalParadox = { level: 1, totalAccumulated: 0 };
  const getInfo = window.getParadoxLevelInfo || function () { return { minutes: 30, xp: 100 }; };
  const getLvl = window.getLevelFromTotalXp || function (xp) { return { level: 1 }; };
  while (guard++ < MAX_ITERATIONS) {
    const p = s.temporalParadox;
    const info = getInfo(p.level);
    const neededSeconds = info.minutes * 60;
    if (neededSeconds < 1) break;
    if (p.totalAccumulated < neededSeconds) break;
    p.totalAccumulated -= neededSeconds;
    s.totalXp += info.xp;
    p.level++;
    changed = true;
    const lvlInfo = getLvl(s.totalXp);
    const oldLevel = s.level;
    s.level = lvlInfo.level;
    if (typeof window.showParadoxToast === 'function') window.showParadoxToast(p.level - 1, info.xp);
    if (s.level > oldLevel && typeof window.showLevelUpToast === 'function') {
      setTimeout(() => window.showLevelUpToast(s.level), 800);
    }
  }
  if (changed) {
    const pm = document.getElementById('profileModal');
    if (pm && pm.classList.contains('show') && typeof window.renderAchievements === 'function') {
      window.renderAchievements();
    }
  }
}

// ============================================
// ДОСТИЖЕНИЯ ИГРЫ
// ============================================
function checkGameAchievements(gameId) {
  const s = getState();
  if (!s) return;
  const isUtil = UTILITIES.some(u => u.id === gameId);
  const today = typeof window.todayStr === 'function' ? window.todayStr() : new Date().toISOString().slice(0, 10);
  const unlock = window.unlockAch || function () {};
  if (!s.achievements) s.achievements = [];
  if (!s.playedGames) s.playedGames = [];
  if (!s.todayStats || s.todayStats.date !== today) {
    s.todayStats = {
      date: today, gamesPlayed: [], timeSpent: 0, utilPlayed: [], favPlayed: [],
      achEarned: 0, favAdded: 0, nickSet: false, themeChanged: false,
      fullscreenUsed: false, profileViewed: false, settingsViewed: false,
      questsViewed: false, favTimeSpent: 0, caseOpened: 0
    };
  }
  if (!s.todayStats.utilPlayed) s.todayStats.utilPlayed = [];
  if (isUtil) {
    unlock('first_util');
    if (!s.todayStats.utilPlayed.includes(gameId)) s.todayStats.utilPlayed.push(gameId);
  }
  if (s.favorites && s.favorites.includes(gameId)) {
    if (!s.todayStats.favPlayed.includes(gameId)) s.todayStats.favPlayed.push(gameId);
  }
  if (!s.todayStats.gamesPlayed.includes(gameId)) s.todayStats.gamesPlayed.push(gameId);
  if (!s.playedGames.includes(gameId)) {
    s.playedGames.push(gameId);
    unlock('first_game');
    if (s.playedGames.length >= 5) unlock('five_games');
    if (s.playedGames.filter(g => GAMES.some(x => x.id === g)).length >= GAMES.length) unlock('all_games');
    const gameAch = {
      proryv1: 'proryv1_win', dom: 'dom_escape', dom2: 'dom2_burner',
      cooking: 'cooking_chef', proryv2: 'proryv2_win', kontrabandist: 'cosmo_pilot',
      robo26: 'robo_hunter', fight: 'fighter', miner: 'miner_pro',
      musibox: 'musibox_dj', lastfrontier: 'zombie_survivor',
      proryv3: 'proryv3_win', snakebattle: 'first_snake',
      // 👇 OVERRIDE 77 — достижение за первый запуск
      override77: 'override77_first'
      // 👇 virus_tamer НЕ здесь — оно выдаётся только через postMessage,
      //    когда игрок соберёт всех зомби в «Последнем Рубеже»
    };
    if (gameAch[gameId]) unlock(gameAch[gameId]);
    if (s.playedGames.includes('proryv1') && s.playedGames.includes('proryv2') && s.playedGames.includes('proryv3')) {
      unlock('proryv_trilogy');
    }
  }
  // «Мастер утилит» проверяем ПОСЛЕ добавления текущей утилиты в playedGames:
  // раньше последняя утилита не засчитывалась до повторного запуска.
  if (isUtil) {
    const utilsPlayed = s.playedGames.filter(g => UTILITIES.some(u => u.id === g));
    if (utilsPlayed.length >= UTILITIES.length) unlock('all_utils');
  }
  s.gamesOpened = (s.gamesOpened || 0) + 1;
  if (s.gamesOpened >= 5) unlock('repeat_5');
  if (s.gamesOpened >= 25) unlock('repeat_25');
  const now = Date.now();
  s.gameOpenTimes = (s.gameOpenTimes || []).filter(t => now - t < 60000);
  s.gameOpenTimes.push(now);
  if (s.gameOpenTimes.length >= 3) unlock('speedrun');
  if (typeof window.updateQuestProgress === 'function') window.updateQuestProgress();
  if (typeof window.saveState === 'function') window.saveState();
}

// ============================================
// ЭКСПОРТ
// ============================================
window.GAMES = GAMES;
window.UTILITIES = UTILITIES;
window.GAME_FILES = GAME_FILES;
window.gamesFormatTime = gamesFormatTime;
window.initTabs = initTabs;
window.toggleFavorite = toggleFavorite;
window.selectGame = selectGame;
window.selectUtility = selectUtility;
window.clearSelection = clearSelection;
window.renderGames = renderGames;
window.renderUtilities = renderUtilities;
window.createGameCard = createGameCard;
window.createUtilityCard = createUtilityCard;
window.openGame = openGame;
window.closeGame = closeGame;
window.showPostGameScreen = showPostGameScreen;
window.updateLastGameBar = updateLastGameBar;
window.startTimeTicker = startTimeTicker;
window.stopTimeTicker = stopTimeTicker;
window.checkParadox = checkParadox;
window.checkGameAchievements = checkGameAchievements;
window.showGameSkeleton = showGameSkeleton;
window.hideGameSkeleton = hideGameSkeleton;
window.addGameMenuListeners = addGameMenuListeners;
window.removeGameMenuListeners = removeGameMenuListeners;
window.closeGameMenu = closeGameMenu;

window.toggleGameMenu = toggleGameMenu;
window.handleGameTouchStart = handleGameTouchStart;
window.handleGameTouchEnd = handleGameTouchEnd;
window.showMenuSwipeHint = showMenuSwipeHint;

Object.defineProperty(window, 'isGameOpen', {
  get() { return isGameOpen; },
  set(v) { isGameOpen = v; },
  configurable: true
});
Object.defineProperty(window, 'currentGameStartTime', {
  get() { return currentGameStartTime; },
  set(v) { currentGameStartTime = v; },
  configurable: true
});
Object.defineProperty(window, 'sessionStartTotalTime', {
  get() { return sessionStartTotalTime; },
  set(v) { sessionStartTotalTime = v; },
  configurable: true
});
Object.defineProperty(window, 'sessionXpStart', {
  get() { return sessionXpStart; },
  set(v) { sessionXpStart = v; },
  configurable: true
});
Object.defineProperty(window, 'sessionAchEarned', {
  get() { return sessionAchEarned; },
  set(v) { sessionAchEarned = v; },
  configurable: true
});

if (window.location.hostname === 'localhost' || window.location.protocol === 'file:') {
  console.log('[games.js] Загружено v27.0.6:', GAMES.length, 'игр,', UTILITIES.length, 'утилит + OVERRIDE77 + LASTFRONTIER');
}
