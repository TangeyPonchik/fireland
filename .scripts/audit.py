"""
FireLand · быстрый аудит проекта.

Проверяет:
  1. Все пути к играм/утилитам из games.js существуют на диске.
  2. Все локальные ресурсы из index.html (css/js/иконки/видео) на месте.
  3. Нет обращений getElementById() к несуществующим id.
  4. Нет дубликатов id в index.html.

Запуск (из корня FireLand):
    python .scripts/audit.py

Код возврата: 0 — проблем нет, 1 — найдены проблемы.
"""

from __future__ import annotations

import re
import sys
from collections import Counter
from pathlib import Path

# На Windows консоль по умолчанию может быть в cp1251, и символы вроде ✅
# роняли скрипт с UnicodeEncodeError даже при успешном аудите.
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        _stream.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parent.parent
SKIP_JS = {"supabase.js"}  # сторонняя библиотека


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace")


def check_game_paths(problems: list[str]) -> None:
    """Пути из games.js должны существовать."""
    src = read(ROOT / "games.js")
    paths = sorted({m.group(1) for m in re.finditer(r"""['"]([^'"\r\n]*?\.html)['"]""", src)})
    missing = [p for p in paths if not (ROOT / p).exists()]
    print(f"[1] games.js: путей {len(paths)}, отсутствует {len(missing)}")
    for p in missing:
        print(f"    ❌ {p}")
        problems.append(f"games.js -> {p}")


def check_html_assets(problems: list[str]) -> None:
    """Локальные src/href из index.html должны существовать."""
    html = read(ROOT / "index.html")
    refs = re.findall(r"""(?:src|href)\s*=\s*["']([^"']+)["']""", html)
    missing = []
    for ref in refs:
        if ref.startswith(("http://", "https://", "//", "#", "data:", "mailto:", "javascript:", "about:")):
            continue
        clean = ref.split("?")[0].split("#")[0]
        if clean and not (ROOT / clean).exists():
            missing.append(clean)
    print(f"[2] index.html: локальных ссылок проверено, отсутствует {len(missing)}")
    for p in sorted(set(missing)):
        print(f"    ❌ {p}")
        problems.append(f"index.html -> {p}")


def check_dom_ids(problems: list[str]) -> None:
    """getElementById() не должен ссылаться на несуществующий id."""
    html = read(ROOT / "index.html")
    html_ids = set(re.findall(r"""\bid\s*=\s*["']([^"']+)["']""", html))

    # id, создаваемые динамически в JS-шаблонах
    dynamic: set[str] = set()
    js_files = sorted(p for p in ROOT.glob("*.js") if p.name not in SKIP_JS)
    for js in js_files:
        dynamic |= set(re.findall(r"""\bid\s*=\s*["'`]([^"'`$]+)["'`]""", read(js)))

    missing = []
    for js in js_files:
        src = read(js)
        for m in re.finditer(r"""getElementById\(\s*['"]([^'"]+)['"]\s*\)""", src):
            eid = m.group(1)
            if eid not in html_ids and eid not in dynamic:
                line = src[: m.start()].count("\n") + 1
                missing.append(f"{js.name}:{line} -> #{eid}")

    print(f"[3] getElementById: обращений к отсутствующим id — {len(missing)}")
    for m in missing:
        print(f"    ❌ {m}")
        problems.append(m)

    dups = {k: v for k, v in Counter(re.findall(r"""\bid\s*=\s*["']([^"']+)["']""", html)).items() if v > 1}
    print(f"[4] дубликатов id в index.html: {len(dups)}")
    for k, v in dups.items():
        print(f"    ❌ #{k} × {v}")
        problems.append(f"duplicate id #{k}")


def main() -> int:
    print(f"Аудит FireLand: {ROOT}\n")
    problems: list[str] = []
    check_game_paths(problems)
    check_html_assets(problems)
    check_dom_ids(problems)

    print()
    if problems:
        print(f"ИТОГО проблем: {len(problems)}")
        return 1
    print("ИТОГО: проблем не найдено ✅")
    return 0


if __name__ == "__main__":
    sys.exit(main())
