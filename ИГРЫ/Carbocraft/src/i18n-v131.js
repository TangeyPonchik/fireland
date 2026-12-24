// Строки v1.3.1 «Hot World» для EN и ZH. Хинди целиком живёт в i18n-hi.js
// (он включает и старые, и новые ключи, чтобы не зависеть от английского).

export const EN_V131 = {
  'Carbocraft v1.3.1: Hot World': 'Carbocraft v1.3.1: Hot World',
  'v1.3.1: Hot World': 'v1.3.1: Hot World',
  'в этой вкладке пока пусто': 'this tab is empty',
  'лава': 'lava', 'компьютер': 'computer',
  'Жизнь мира: stop_all — время, погода, жидкости и игрок заморожены. /life play — продолжить':
    'World life: stop_all — time, weather, fluids and the player are frozen. Use /life play to resume',
  'Жизнь мира: stop — время, погода и жидкости остановлены; игрок может двигаться':
    'World life: stop — time, weather and fluids are paused; the player can still move',
  'Жизнь мира: play — время, погода и жидкости идут':
    'World life: play — time, weather and fluids are running',
  '/life [stop|stop_all|play] — управление временем мира': '/life [stop|stop_all|play] — control world time',
  '/setblock <x> <y> <z> <блок> — поставить блок (можно ~ и {x}/{y}/{z})':
    '/setblock <x> <y> <z> <block> — place a block (~ and {x}/{y}/{z} allowed)',
  '/fill <x1> <y1> <z1> <x2> <y2> <z2> <блок> — заполнить область (до 4096 блоков)':
    '/fill <x1> <y1> <z1> <x2> <y2> <z2> <block> — fill an area (up to 4096 blocks)',
  '/reset, /reset new, /reset new <сид> — перегенерация с двойным подтверждением':
    '/reset, /reset new, /reset new <seed> — regenerate the world with double confirmation',
  '/tp <x> <y> <z> — телепорт по координатам (можно ~)': '/tp <x> <y> <z> — teleport to coordinates (~ is allowed)',
  '/pos, /seed — позиция и сид; /clear — очистить журнал': '/pos, /seed — position and seed; /clear — clear the log',
  'Подтвердите перегенерацию мира в диалоге.': 'Confirm world regeneration in the dialog.',
  'Нужны числовые координаты (можно ~).': 'Numeric coordinates are required (~ is allowed).',
  'Высота должна быть от 0 до {max}.': 'Height must be between 0 and {max}.',
  'Неизвестный блок: {name}': 'Unknown block: {name}',
  'Не удалось изменить блок.': 'Could not change the block.',
  'Блок установлен: X {x}, Y {y}, Z {z} → {block}': 'Block placed: X {x}, Y {y}, Z {z} → {block}',
  'Слишком большой объём: {n} блоков (максимум {max})': 'Area too large: {n} blocks (maximum {max})',
  'Заполнено блоков: {n}': 'Filled blocks: {n}',
  'Компьютер': 'Computer',
  'Команда… например /setblock ~ ~-1 ~ stone': 'Command… for example /setblock ~ ~-1 ~ stone',
  'Список команд выполняется по очереди с паузой 0,2 с. ~ и {x}/{y}/{z} считаются от этого блока.':
    'Commands run one by one with a 0.2 s pause. ~ and {x}/{y}/{z} are relative to this block.',
  'Сохранить': 'Save', 'Выполнить': 'Run', 'Закрыть': 'Close', '+ Добавить команду': '+ Add command',
  'Подсказка': 'Hint',
  'Доступны все команды консоли, а также /setblock, /fill, /life и /reset. /fill — до 4096 блоков. Максимум 64 строки; ошибка останавливает программу. /reset требует подтверждения и останавливает программу.':
    'All console commands are available, plus /setblock, /fill, /life and /reset. /fill is limited to 4096 blocks. Up to 64 lines; any error stops the program. /reset needs confirmation and stops the program.',
  'Журнал': 'Log',
  'Переместить команду выше': 'Move command up', 'Переместить команду ниже': 'Move command down',
  'Удалить команду': 'Delete command',
  'Запуск программы: {n} команд.': 'Starting program: {n} commands.',
  'Ошибка в строке {n}: {err}': 'Error on line {n}: {err}',
  'Программа выполнена: {n} команд.': 'Program finished: {n} commands.',
  'Программа остановлена из-за ошибки: {err}': 'Program stopped due to an error: {err}',
  'Программа остановлена: ожидает подтверждения /reset.': 'Program stopped: awaiting /reset confirmation.',
  'Программа остановлена.': 'Program stopped.',
  'Слишком много команд: {n}. Максимум — {max}.': 'Too many commands: {n}. Maximum is {max}.',
  'Программа сохранена: {n} команд.': 'Program saved: {n} commands.',
  'Добавьте хотя бы одну команду.': 'Add at least one command.',
  'Не удалось запустить программу: {err}': 'Could not start the program: {err}',
  'Программа ещё выполняется': 'A program is still running',
  'Компьютер открыт. Программа хранится в этом блоке; при сносе блока она удаляется.':
    'Computer opened. The program belongs to this block and is deleted when the block is removed.',
  'ВЫ УВЕРЕНЫ?': 'ARE YOU SURE?',
  'Нет, я случайно!': 'No, I clicked by accident!',
  'Я знаю что делаю, не мешайте!': 'I know what I am doing, leave me alone!',
  'ТОЧНО!?': 'REALLY!?',
  'Нет, я опять случайно нажал!': 'No, I clicked by accident again!',
  'ДА, ДА! Я УВЕРЕН В ЭТОМ!!!': 'YES, YES! I AM SURE ABOUT THIS!!!',
  'Мир будет перегенерирован. Новый сид: {seed}. Правки блоков будут стёрты, программы Компьютеров сохранятся.':
    'The world will be regenerated. New seed: {seed}. Block edits will be erased; Computer programs will be preserved.',
  'Последнее предупреждение. Сид: {seed}. Это действие нельзя отменить кнопкой «Назад»; старые правки останутся только в версиях.':
    'Final warning. Seed: {seed}. This cannot be undone with Back; old edits will remain only in Versions.',
  'Перегенерация мира отменена.': 'World regeneration cancelled.',
  'Не удалось перегенерировать мир: нет активного мира.': 'Could not regenerate the world: no active world.',
  'Не удалось перегенерировать мир: {err}': 'Could not regenerate the world: {err}',
  'Carbocraft · сид {seed}\nFPS {fps}   чанков {chunks}   меш {mesh} мс   {hour}:00 · {q}\nX {x}  Y {y}  Z {z}\n{mode}   блок: {block}\n{weather}':
    'Carbocraft · seed {seed}\nFPS {fps}   chunks {chunks}   mesh {mesh} ms   {hour}:00 · {q}\nX {x}  Y {y}  Z {z}\n{mode}   block: {block}\n{weather}',
};

export const ZH_V131 = {
  'Carbocraft v1.3.1: Hot World': 'Carbocraft v1.3.1：炽热世界',
  'v1.3.1: Hot World': 'v1.3.1：炽热世界',
  'в этой вкладке пока пусто': '此分类为空',
  'лава': '熔岩', 'компьютер': '计算机',
  'Жизнь мира: stop_all — время, погода, жидкости и игрок заморожены. /life play — продолжить':
    '世界生命：stop_all——时间、天气、液体和玩家已冻结；输入 /life play 继续',
  'Жизнь мира: stop — время, погода и жидкости остановлены; игрок может двигаться':
    '世界生命：stop——时间、天气和液体已暂停，玩家仍可移动',
  'Жизнь мира: play — время, погода и жидкости идут':
    '世界生命：play——时间、天气和液体正在运行',
  '/life [stop|stop_all|play] — управление временем мира': '/life [stop|stop_all|play] —— 控制世界时间',
  '/setblock <x> <y> <z> <блок> — поставить блок (можно ~ и {x}/{y}/{z})':
    '/setblock <x> <y> <z> <方块> —— 放置方块（可用 ~ 和 {x}/{y}/{z}）',
  '/fill <x1> <y1> <z1> <x2> <y2> <z2> <блок> — заполнить область (до 4096 блоков)':
    '/fill <x1> <y1> <z1> <x2> <y2> <z2> <方块> —— 填充区域（最多 4096 格）',
  '/reset, /reset new, /reset new <сид> — перегенерация с двойным подтверждением':
    '/reset、/reset new、/reset new <种子> —— 二次确认后重新生成世界',
  '/tp <x> <y> <z> — телепорт по координатам (можно ~)': '/tp <x> <y> <z> —— 按坐标传送（可用 ~）',
  '/pos, /seed — позиция и сид; /clear — очистить журнал': '/pos、/seed —— 位置与种子；/clear —— 清空日志',
  'Подтвердите перегенерацию мира в диалоге.': '请在对话框中确认重新生成世界。',
  'Нужны числовые координаты (можно ~).': '需要数字坐标（可用 ~）。',
  'Высота должна быть от 0 до {max}.': '高度必须在 0 到 {max} 之间。',
  'Неизвестный блок: {name}': '未知方块：{name}',
  'Не удалось изменить блок.': '无法更改方块。',
  'Блок установлен: X {x}, Y {y}, Z {z} → {block}': '已放置方块：X {x}，Y {y}，Z {z} → {block}',
  'Слишком большой объём: {n} блоков (максимум {max})': '区域过大：{n} 格（最多 {max} 格）',
  'Заполнено блоков: {n}': '已填充方块：{n}',
  'Компьютер': '计算机',
  'Команда… например /setblock ~ ~-1 ~ stone': '命令……例如 /setblock ~ ~-1 ~ stone',
  'Список команд выполняется по очереди с паузой 0,2 с. ~ и {x}/{y}/{z} считаются от этого блока.':
    '命令会依次执行，间隔 0.2 秒。~ 与 {x}/{y}/{z} 以该方块为原点。',
  'Сохранить': '保存', 'Выполнить': '执行', 'Закрыть': '关闭', '+ Добавить команду': '+ 添加命令',
  'Подсказка': '提示',
  'Доступны все команды консоли, а также /setblock, /fill, /life и /reset. /fill — до 4096 блоков. Максимум 64 строки; ошибка останавливает программу. /reset требует подтверждения и останавливает программу.':
    '支持所有控制台命令，以及 /setblock、/fill、/life 和 /reset。/fill 最多 4096 格。最多 64 行；任意错误都会停止程序。/reset 需要确认并会停止程序。',
  'Журнал': '日志',
  'Переместить команду выше': '上移命令', 'Переместить команду ниже': '下移命令',
  'Удалить команду': '删除命令',
  'Запуск программы: {n} команд.': '开始执行程序：{n} 条命令。',
  'Ошибка в строке {n}: {err}': '第 {n} 行出错：{err}',
  'Программа выполнена: {n} команд.': '程序执行完毕：{n} 条命令。',
  'Программа остановлена из-за ошибки: {err}': '程序因错误而停止：{err}',
  'Программа остановлена: ожидает подтверждения /reset.': '程序已停止：等待确认 /reset。',
  'Программа остановлена.': '程序已停止。',
  'Слишком много команд: {n}. Максимум — {max}.': '命令过多：{n} 条。最多 {max} 条。',
  'Программа сохранена: {n} команд.': '程序已保存：{n} 条命令。',
  'Добавьте хотя бы одну команду.': '请至少添加一条命令。',
  'Не удалось запустить программу: {err}': '无法启动程序：{err}',
  'Программа ещё выполняется': '程序仍在运行',
  'Компьютер открыт. Программа хранится в этом блоке; при сносе блока она удаляется.':
    '计算机已打开。程序保存在该方块中，拆除方块时会一并删除。',
  'ВЫ УВЕРЕНЫ?': '您确定吗？',
  'Нет, я случайно!': '不，我不小心点的！',
  'Я знаю что делаю, не мешайте!': '我知道自己在做什么，别拦我！',
  'ТОЧНО!?': '真的确定吗！？',
  'Нет, я опять случайно нажал!': '不，我又不小心点了！',
  'ДА, ДА! Я УВЕРЕН В ЭТОМ!!!': '是，是！我对此非常确定！！！',
  'Мир будет перегенерирован. Новый сид: {seed}. Правки блоков будут стёрты, программы Компьютеров сохранятся.':
    '世界将重新生成。新种子：{seed}。方块修改会被清除，计算机程序会保留。',
  'Последнее предупреждение. Сид: {seed}. Это действие нельзя отменить кнопкой «Назад»; старые правки останутся только в версиях.':
    '最后警告。种子：{seed}。此操作无法用“返回”撤销；旧修改只会保留在版本中。',
  'Перегенерация мира отменена.': '已取消重新生成世界。',
  'Не удалось перегенерировать мир: нет активного мира.': '无法重新生成世界：没有活动世界。',
  'Не удалось перегенерировать мир: {err}': '无法重新生成世界：{err}',
  'Carbocraft · сид {seed}\nFPS {fps}   чанков {chunks}   меш {mesh} мс   {hour}:00 · {q}\nX {x}  Y {y}  Z {z}\n{mode}   блок: {block}\n{weather}':
    'Carbocraft · 种子 {seed}\nFPS {fps}   区块 {chunks}   网格 {mesh} 毫秒   {hour}:00 · {q}\nX {x}  Y {y}  Z {z}\n{mode}   方块：{block}\n{weather}',
};
