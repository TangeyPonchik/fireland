#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
FireCLI — единая панель управления FireLand.

Объединяет четыре старых инструмента из .scripts:
  * backup.js   → ZIP-бэкапы, метки, автоочистка (7д / 30д / 365д / вечно);
  * moderate.js → модерация чата через Supabase REST (service_role);
  * push.bat    → git status / add / commit / push;
  * version.js  → повышение версии в script.js, index.html, sw.js.

Плюс: менеджер архивов (просмотр, восстановление, удаление), аудит проекта,
проверка JS через node --check, история коммитов, ветки, откат файла,
локальный http-server, мастер «Релиз» и настройки.

Запуск:  FireCLI.bat   или   python FireCLI.py
Нужен только customtkinter (см. requirements.txt). Всё остальное — стандартная библиотека.
"""

from __future__ import annotations

import base64
import json
import os
import queue
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
import zipfile
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Iterable, Optional

try:
    import customtkinter as ctk
    from tkinter import filedialog, messagebox, ttk
except ImportError as _exc:  # pragma: no cover - понятное сообщение вместо простыни
    print("FireCLI: не хватает зависимости —", _exc)
    print("Установите:  python -m pip install -r requirements.txt")
    raise SystemExit(1)

APP_NAME = "FireCLI"
APP_VERSION = "1.0.0"

BASE_DIR = Path(__file__).resolve().parent          # fireland/.scripts/FireCLI
SCRIPTS_DIR = BASE_DIR.parent                       # fireland/.scripts
ROOT = SCRIPTS_DIR.parent                           # fireland
ENV_FILE = SCRIPTS_DIR / ".env.local"
CONFIG_FILE = BASE_DIR / "config.json"
LOG_FILE = BASE_DIR / "logs" / "firecli.log"
DEFAULT_BACKUP_DIR = Path(r"C:\Users\chagi\Мой диск\FireLand_Backups")
SUPABASE_URL = "https://brqlmsbvwmycyhiluuui.supabase.co"
GITHUB_PAGES = "https://tangeyponchik.github.io/fireland/"
GITHUB_REPO = "https://github.com/TangeyPonchik/fireland"

CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


# ============================================================
#  ОШИБКИ
# ============================================================

class FireCLIError(Exception):
    """Ожидаемая ошибка, текст которой можно показать пользователю как есть."""


# ============================================================
#  НАСТРОЙКИ
# ============================================================

def default_config() -> dict:
    return {
        "backup_dir": str(DEFAULT_BACKUP_DIR),
        "port": 8080,
        "geometry": "",
        "cleanup": {
            "enabled": True,
            "keep_all_days": 7,
            "keep_daily_days": 30,
            "keep_weekly_days": 365,
            "keep_monthly_forever": True,
        },
    }


def _merge_config(base: dict, incoming: Any) -> dict:
    if not isinstance(incoming, dict):
        return base
    result = dict(base)
    for key, value in incoming.items():
        if isinstance(value, dict) and isinstance(result.get(key), dict):
            result[key] = _merge_config(result[key], value)
        else:
            result[key] = value
    return result


def load_config(path: Path = CONFIG_FILE) -> dict:
    cfg = default_config()
    try:
        raw = Path(path).read_text(encoding="utf-8")
        data = json.loads(raw)
        if isinstance(data, dict):
            cfg = _merge_config(cfg, data)
    except FileNotFoundError:
        pass
    except (OSError, ValueError):
        # Битый config.json не должен ронять приложение — просто берём значения по умолчанию.
        pass
    # Нормализация типов: в JSON могли оказаться строки.
    try:
        cfg["port"] = int(cfg.get("port", 8080))
    except (TypeError, ValueError):
        cfg["port"] = 8080
    for key in ("keep_all_days", "keep_daily_days", "keep_weekly_days"):
        try:
            cfg["cleanup"][key] = max(0, int(cfg["cleanup"].get(key, 0)))
        except (TypeError, ValueError):
            cfg["cleanup"][key] = default_config()["cleanup"][key]
    cfg["cleanup"]["enabled"] = bool(cfg["cleanup"].get("enabled", True))
    cfg["cleanup"]["keep_monthly_forever"] = bool(cfg["cleanup"].get("keep_monthly_forever", True))
    if not isinstance(cfg.get("backup_dir"), str) or not cfg["backup_dir"].strip():
        cfg["backup_dir"] = str(DEFAULT_BACKUP_DIR)
    if not isinstance(cfg.get("geometry"), str):
        cfg["geometry"] = ""
    return cfg


def save_config(cfg: dict, path: Path = CONFIG_FILE) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    try:
        tmp.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


# ============================================================
#  ОБЩИЕ ХЕЛПЕРЫ
# ============================================================

def fmt_bytes(size: float) -> str:
    try:
        size = float(size)
    except (TypeError, ValueError):
        return "0 B"
    if size < 1024:
        return f"{int(size)} B"
    if size < 1024 * 1024:
        return f"{size / 1024:.1f} KB"
    if size < 1024 ** 3:
        return f"{size / 1024 / 1024:.2f} MB"
    return f"{size / 1024 ** 3:.2f} GB"


def read_text_exact(path: Path) -> str:
    """Чтение без преобразования переводов строк (чтобы не переписывать весь файл)."""
    with open(path, "r", encoding="utf-8", newline="") as fh:
        return fh.read()


def write_text_exact(path: Path, text: str) -> None:
    """Атомарная запись: сначала во временный файл рядом, потом os.replace."""
    path = Path(path)
    tmp = path.with_name(path.name + ".firecli.tmp")
    try:
        with open(tmp, "w", encoding="utf-8", newline="") as fh:
            fh.write(text)
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


def run_cmd(args: Iterable[Any], cwd: Optional[Path] = None, timeout: int = 120,
            env: Optional[dict] = None) -> tuple[int, str, str]:
    """Запуск внешней команды без shell. Возвращает (код, stdout, stderr)."""
    args = [str(a) for a in args]
    try:
        proc = subprocess.run(
            args,
            cwd=str(cwd) if cwd else None,
            capture_output=True,
            timeout=timeout,
            env=env,
            creationflags=CREATE_NO_WINDOW,
        )
    except FileNotFoundError:
        return 127, "", f"Команда не найдена: {args[0]}"
    except subprocess.TimeoutExpired:
        return 124, "", f"Превышено время ожидания ({timeout} с)"
    except OSError as exc:
        return 126, "", str(exc)
    out = proc.stdout.decode("utf-8", errors="replace").replace("\r\n", "\n") if proc.stdout else ""
    err = proc.stderr.decode("utf-8", errors="replace").replace("\r\n", "\n") if proc.stderr else ""
    return proc.returncode, out.strip("\n"), err.strip("\n")


_ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")


def strip_ansi(text: str) -> str:
    return _ANSI_RE.sub("", text)


def _git_env() -> dict:
    env = dict(os.environ)
    env["GIT_TERMINAL_PROMPT"] = "0"
    return env


# ============================================================
#  GIT
# ============================================================

def git_run(root: Path, *args: str, timeout: int = 120, env: Optional[dict] = None) -> tuple[int, str, str]:
    return run_cmd(["git", "-c", "core.quotepath=false", *args], cwd=Path(root), timeout=timeout, env=env)


def git_summary(root: Path = ROOT) -> dict:
    root = Path(root)
    info: dict[str, Any] = {
        "available": False, "branch": "—", "commit": "—", "remote": "—",
        "upstream": "", "ahead": 0, "behind": 0, "changes": [], "dirty": False,
        "status": "не git-репозиторий", "head_subject": "",
    }
    if not (root / ".git").exists():
        return info
    code, out, err = git_run(root, "rev-parse", "--is-inside-work-tree")
    if code != 0 or out.strip() != "true":
        info["status"] = "git недоступен"
        return info
    info["available"] = True
    code, out, _ = git_run(root, "rev-parse", "--abbrev-ref", "HEAD")
    if code == 0 and out.strip():
        info["branch"] = out.strip()
    code, out, _ = git_run(root, "rev-parse", "--short", "HEAD")
    if code == 0 and out.strip():
        info["commit"] = out.strip()
    code, out, _ = git_run(root, "remote", "get-url", "origin")
    if code == 0 and out.strip():
        info["remote"] = out.strip()
    code, out, _ = git_run(root, "status", "--porcelain")
    changes: list[tuple[str, str]] = []
    if code == 0:
        for line in out.splitlines():
            if len(line) < 4:
                continue
            changes.append((line[:2].strip() or "??", line[3:].strip()))
    info["changes"] = changes
    info["dirty"] = bool(changes)
    info["status"] = "есть изменения" if changes else "чисто"
    code, out, _ = git_run(root, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}")
    if code == 0 and out.strip():
        info["upstream"] = out.strip()
        code, out, _ = git_run(root, "rev-list", "--left-right", "--count", "@{u}...HEAD")
        if code == 0:
            parts = out.split()
            if len(parts) == 2:
                try:
                    info["behind"], info["ahead"] = int(parts[0]), int(parts[1])
                except ValueError:
                    pass
    code, out, _ = git_run(root, "log", "-1", "--pretty=%s")
    if code == 0:
        info["head_subject"] = out.strip()
    return info


def git_log(root: Path, limit: int = 60) -> list[dict]:
    code, out, err = git_run(root, "log", f"-{int(limit)}", "--date=format:%d.%m.%Y %H:%M",
                             "--pretty=format:%h%x1f%ad%x1f%an%x1f%s")
    if code != 0:
        raise FireCLIError(f"Не удалось прочитать историю коммитов: {err or out}")
    commits = []
    for line in out.splitlines():
        parts = line.split("\x1f")
        if len(parts) == 4:
            commits.append({"hash": parts[0], "date": parts[1], "author": parts[2], "subject": parts[3]})
    return commits


def git_branches(root: Path) -> tuple[list[str], str]:
    code, out, err = git_run(root, "for-each-ref", "--format=%(refname:short)", "refs/heads")
    if code != 0:
        raise FireCLIError(f"Не удалось получить список веток: {err or out}")
    branches = [b.strip() for b in out.splitlines() if b.strip()]
    _, cur, _ = git_run(root, "rev-parse", "--abbrev-ref", "HEAD")
    return branches, cur.strip()


def git_diff(root: Path) -> str:
    parts: list[str] = []
    summary = git_summary(root)
    untracked = [path for code, path in summary["changes"] if code == "??"]
    if untracked:
        parts.append("Новые файлы (не отслеживаются git):")
        parts.extend(f"  + {p}" for p in untracked)
        parts.append("")
    _, out1, _ = git_run(root, "diff", "--no-color")
    _, out2, _ = git_run(root, "diff", "--cached", "--no-color")
    if out2.strip():
        parts.append("=== Проиндексированные изменения (git diff --cached) ===")
        parts.append(out2)
    if out1.strip():
        parts.append("=== Изменения в рабочей копии (git diff) ===")
        parts.append(out1)
    if not parts:
        return ""
    return "\n".join(parts)


def git_restore_file(root: Path, path: str) -> str:
    summary = git_summary(root)
    known = {p for _, p in summary["changes"]}
    if path not in known:
        raise FireCLIError(f"Файл «{path}» не числится среди изменённых — откатывать нечего.")
    code, out, err = git_run(root, "restore", "--worktree", "--", path)
    if code != 0:
        # старые версии git
        code, out, err = git_run(root, "checkout", "--", path)
    if code != 0:
        raise FireCLIError(f"Не удалось откатить «{path}»: {(err or out).strip()}")
    return f"Файл «{path}» возвращён к состоянию HEAD."


def git_commit_all(root: Path, message: str, push: bool = False) -> dict:
    message = message.strip()
    if not message:
        raise FireCLIError("Пустое сообщение коммита.")
    code, out, err = git_run(root, "add", "-A")
    if code != 0:
        raise FireCLIError(f"git add не удался: {(err or out).strip()}")
    code, out, err = git_run(root, "commit", "-m", message)
    result: dict[str, Any] = {"committed": False, "pushed": False, "output": (out + "\n" + err).strip()}
    if code != 0:
        combined = (out + "\n" + err).lower()
        if "nothing to commit" in combined or "нечего коммитить" in combined or "nothing added to commit" in combined:
            raise FireCLIError("Нечего коммитить: нет изменений (или они уже в индексе и совпадают с HEAD).")
        raise FireCLIError(f"git commit не удался: {(err or out).strip()}")
    result["committed"] = True
    _, h, _ = git_run(root, "rev-parse", "--short", "HEAD")
    result["hash"] = h.strip()
    result["message"] = message
    if push:
        result["push"] = git_push(root)
        result["pushed"] = True
    return result


def git_push(root: Path) -> dict:
    env = _git_env()
    code, up, _ = git_run(root, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}")
    args = ["push"]
    used_upstream = False
    if code != 0 or not up.strip():
        args = ["push", "-u", "origin", "HEAD"]
        used_upstream = True
    code, out, err = git_run(root, *args, timeout=180, env=env)
    if code != 0:
        detail = (err or out).strip()
        if code == 124:
            detail = "Превышено время ожидания. Проверьте интернет и доступ к GitHub."
        elif not detail:
            detail = f"git вернул код {code}"
        raise FireCLIError(f"git push не удался: {detail}")
    return {"output": (out + "\n" + err).strip(), "set_upstream": used_upstream}


def git_switch_branch(root: Path, name: str, create: bool = False) -> str:
    name = name.strip()
    if not name:
        raise FireCLIError("Пустое имя ветки.")
    code, out, err = git_run(root, "check-ref-format", "--branch", name)
    if code != 0:
        raise FireCLIError(f"Недопустимое имя ветки «{name}»: {(err or out).strip()}")
    if create:
        code, out, err = git_run(root, "switch", "-c", name)
        if code != 0:
            code, out, err = git_run(root, "checkout", "-b", name)
    else:
        code, out, err = git_run(root, "switch", name)
        if code != 0 and "did not match any file" not in (err or "").lower():
            code, out, err = git_run(root, "checkout", name)
    if code != 0:
        raise FireCLIError(f"Не удалось переключить ветку: {(err or out).strip()}")
    return f"Текущая ветка: {name}"


# ============================================================
#  БЭКАПЫ (порт backup.js)
# ============================================================

SKIP_DIRS = {"node_modules", ".git", "__pycache__", "FireLand_Backups", ".pytest_cache", ".venv", "venv"}
SKIP_NAMES = {".env", ".env.local"}


def sanitize_label(label: Optional[str]) -> str:
    if not label:
        return ""
    text = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", str(label).strip())
    text = re.sub(r"\s+", "_", text)
    text = text.strip("._")
    return text[:40]


def should_skip(rel: str, extra_prefixes: Iterable[str] = ()) -> bool:
    rel = rel.replace("\\", "/").strip("/")
    if not rel:
        return False
    for prefix in extra_prefixes:
        prefix = prefix.strip("/")
        if prefix and (rel == prefix or rel.startswith(prefix + "/")):
            return True
    parts = rel.split("/")
    if any(part in SKIP_DIRS for part in parts):
        return True
    name = parts[-1]
    if name in SKIP_NAMES or name.startswith(".env."):
        return True
    if name.endswith((".pyc", ".part", ".firecli.tmp")):
        return True
    if rel == ".scripts/FireCLI/logs" or rel.startswith(".scripts/FireCLI/logs/"):
        return True
    return False


def collect_backup_files(root: Path = ROOT, backup_dir: Optional[Path] = None) -> tuple[list[tuple[Path, str, int]], list[str]]:
    root = Path(root).resolve()
    extra: set[str] = set()
    if backup_dir is not None:
        try:
            rel = Path(backup_dir).resolve().relative_to(root).as_posix()
            if rel not in ("", "."):
                extra.add(rel)
        except ValueError:
            pass
    files: list[tuple[Path, str, int]] = []
    warnings: list[str] = []

    def onerror(exc: OSError) -> None:
        warnings.append(str(exc))

    for dirpath, dirnames, filenames in os.walk(root, topdown=True, onerror=onerror):
        rel_dir = Path(dirpath).relative_to(root).as_posix()
        rel_dir = "" if rel_dir == "." else rel_dir
        kept = []
        for d in sorted(dirnames):
            rel = f"{rel_dir}/{d}" if rel_dir else d
            if not should_skip(rel, extra):
                kept.append(d)
        dirnames[:] = kept
        for name in sorted(filenames):
            rel = f"{rel_dir}/{name}" if rel_dir else name
            if should_skip(rel, extra):
                continue
            full = Path(dirpath) / name
            try:
                if not full.is_file():
                    continue
                size = full.stat().st_size
            except OSError as exc:
                warnings.append(f"{rel}: {exc}")
                continue
            files.append((full, rel, size))
    return files, warnings


def make_backup(root: Path = ROOT, backup_dir: Optional[Path] = None, label: Optional[str] = None,
                notify: Optional[Callable[[str], None]] = None,
                progress: Optional[Callable[[float, str], None]] = None,
                now: Optional[datetime] = None, version: Optional[str] = None) -> dict:
    """Создаёт ZIP-бэкап проекта. Бросает FireCLIError при неудаче."""
    notify = notify or (lambda _msg: None)
    root = Path(root).resolve()
    backup_dir = Path(backup_dir) if backup_dir else Path(str(DEFAULT_BACKUP_DIR))
    backup_dir = backup_dir.expanduser()
    try:
        backup_dir = backup_dir.resolve()
    except OSError:
        pass
    if backup_dir == root:
        raise FireCLIError("Папка бэкапов не может совпадать с корнем проекта.")
    if not root.exists():
        raise FireCLIError(f"Корень проекта не найден: {root}")
    version = version or read_app_version(root)
    now = now or datetime.now()
    clean_label = sanitize_label(label)
    date_str = now.strftime("%Y-%m-%d")
    time_str = now.strftime("%H-%M-%S")
    label_part = f"_{clean_label}" if clean_label else ""

    try:
        backup_dir.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise FireCLIError(f"Не удалось создать папку бэкапов {backup_dir}: {exc}") from None

    base_name = f"v{version}{label_part}_{date_str}_{time_str}"
    zip_name = f"{base_name}.zip"
    counter = 2
    while (backup_dir / zip_name).exists():
        zip_name = f"{base_name}_{counter}_{date_str}_{time_str}.zip"
        counter += 1
    zip_path = backup_dir / zip_name
    tmp_path = backup_dir / (zip_name + ".part")

    git = git_summary(root)
    commit = git["commit"] if git["available"] else "(нет git)"
    git_status = git["status"] if git["available"] else "(нет git)"

    notify(f"💾 Бэкап v{version}{(' · метка «' + clean_label + '»') if clean_label else ''}")
    notify(f"   Git: {commit} ({git_status})")
    notify(f"   Куда: {zip_path}")

    files, warnings = collect_backup_files(root, backup_dir)
    total_bytes = sum(size for _, _, size in files) or 1
    done_bytes = 0
    count = 0
    started = time.monotonic()

    try:
        with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
            for full, rel, size in files:
                zf.write(full, arcname=rel)
                done_bytes += size
                count += 1
                if progress and (count % 10 == 0 or count == len(files)):
                    try:
                        progress(min(1.0, done_bytes / total_bytes), rel)
                    except Exception:
                        pass
        if not tmp_path.exists() or tmp_path.stat().st_size == 0:
            raise FireCLIError("ZIP-файл получился пустым.")
        os.replace(tmp_path, zip_path)
    except FireCLIError:
        _silent_unlink(tmp_path)
        raise
    except Exception as exc:
        _silent_unlink(tmp_path)
        raise FireCLIError(f"Ошибка создания ZIP: {exc}") from None

    size = zip_path.stat().st_size
    info_lines = [
        "FireLand Backup (ZIP)",
        "=====================",
        f"Версия: {version}",
        f"Метка: {clean_label or '(нет)'}",
        f"Дата: {now.strftime('%d.%m.%Y %H:%M:%S')}",
        f"Git commit: {commit}",
        f"Git status: {git_status}",
        f"Источник: {root}",
        f"ZIP-файл: {zip_name}",
        f"Размер архива: {fmt_bytes(size)}",
        f"Файлов в архиве: {count}",
        "",
        "Исключено из бэкапа:",
        "  - node_modules/ (в любом месте проекта)",
        "  - .git/",
        "  - .env.local, .env* (секреты)",
        "  - FireLand_Backups, папка назначения бэкапов",
        "  - .scripts/FireCLI/logs, __pycache__, *.pyc",
    ]
    if warnings:
        info_lines += ["", "Предупреждения при сборе файлов:"] + [f"  - {w}" for w in warnings]
    try:
        txt_path = zip_path.with_suffix(".txt")
        txt_path.write_text("\n".join(info_lines) + "\n", encoding="utf-8")
    except OSError as exc:
        warnings.append(f"Не удалось записать .txt с описанием: {exc}")

    elapsed = time.monotonic() - started
    notify(f"✅ Готово: {zip_name} · {fmt_bytes(size)} · файлов: {count} · {elapsed:.1f} с")
    if warnings:
        notify(f"   ⚠️ Предупреждений: {len(warnings)} (подробности в .txt)")
    return {
        "ok": True, "name": zip_name, "path": zip_path, "size": size, "bytes": size,
        "files": count, "version": version, "label": clean_label, "commit": commit,
        "git_status": git_status, "warnings": warnings, "elapsed": elapsed, "created_at": now,
    }


def _silent_unlink(path: Path) -> None:
    try:
        Path(path).unlink()
    except OSError:
        pass


def parse_backup_date(filename: str) -> Optional[datetime]:
    """Имя: v27.2.1_67_2026-10-07_23-55-03.zip → datetime."""
    match = re.search(r"(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})", filename)
    if not match:
        return None
    try:
        year, month, day, hour, minute, second = (int(g) for g in match.groups())
        return datetime(year, month, day, hour, minute, second)
    except ValueError:
        return None


@dataclass
class BackupEntry:
    name: str
    path: Path
    size: int
    date: Optional[datetime]
    version: str = "?"
    label: str = ""

    @property
    def date_text(self) -> str:
        return self.date.strftime("%d.%m.%Y %H:%M:%S") if self.date else "— (дата не распознана)"


def _parse_backup_name(name: str) -> tuple[str, str]:
    match = re.match(r"^v([^_]+)(?:_(.+?))?_(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})\.zip$", name)
    if not match:
        return "?", ""
    return match.group(1), match.group(2) or ""


def list_backups(backup_dir: Path) -> list[BackupEntry]:
    backup_dir = Path(backup_dir)
    entries: list[BackupEntry] = []
    try:
        children = list(backup_dir.iterdir())
    except OSError:
        return entries
    for child in children:
        if child.name.lower().endswith(".zip") and child.is_file():
            try:
                size = child.stat().st_size
            except OSError:
                size = 0
            version, label = _parse_backup_name(child.name)
            entries.append(BackupEntry(child.name, child, size, parse_backup_date(child.name), version, label))
    def _sort_key(e: BackupEntry) -> datetime:
        if e.date is not None:
            return e.date
        try:
            return datetime.fromtimestamp(e.path.stat().st_mtime)
        except OSError:
            return datetime.min

    entries.sort(key=_sort_key, reverse=True)
    return entries


def plan_cleanup(entries: list[BackupEntry], cleanup: dict, now: Optional[datetime] = None) -> tuple[list[BackupEntry], list[BackupEntry]]:
    """
    Политика как в backup.js:
      * последние keep_all_days — все;
      * далее keep_daily_days — по 1 в день;
      * далее keep_weekly_days — по 1 в неделю (ISO);
      * старше — по 1 в месяц, если keep_monthly_forever.
    Записи без распознанной даты никогда не удаляются автоматически.
    """
    now = now or datetime.now()
    dated = [e for e in entries if e.date is not None]
    undated = [e for e in entries if e.date is None]
    dated.sort(key=lambda e: e.date, reverse=True)  # type: ignore[arg-type]

    keep_all = int(cleanup.get("keep_all_days", 7))
    keep_daily = int(cleanup.get("keep_daily_days", 30))
    keep_weekly = int(cleanup.get("keep_weekly_days", 365))
    keep_monthly = bool(cleanup.get("keep_monthly_forever", True))

    seen_days: set[str] = set()
    seen_weeks: set[str] = set()
    seen_months: set[str] = set()
    keep: list[BackupEntry] = []
    delete: list[BackupEntry] = []

    for entry in dated:
        d = entry.date  # type: ignore[assignment]
        age_days = (now - d).total_seconds() / 86400.0
        day_key = d.strftime("%Y-%m-%d")
        month_key = d.strftime("%Y-%m")
        iso = d.isocalendar()
        week_key = f"{iso[0]}-W{int(iso[1]):02d}"

        if age_days <= keep_all:
            keep.append(entry)
            seen_days.add(day_key)
            seen_weeks.add(week_key)
            seen_months.add(month_key)
            continue
        if age_days <= keep_daily:
            if day_key not in seen_days:
                seen_days.add(day_key)
                keep.append(entry)
                seen_weeks.add(week_key)
                seen_months.add(month_key)
            else:
                delete.append(entry)
            continue
        if age_days <= keep_weekly:
            if week_key not in seen_weeks:
                seen_weeks.add(week_key)
                keep.append(entry)
                seen_months.add(month_key)
            else:
                delete.append(entry)
            continue
        if keep_monthly:
            if month_key not in seen_months:
                seen_months.add(month_key)
                keep.append(entry)
            else:
                delete.append(entry)
        else:
            delete.append(entry)

    keep.extend(undated)
    return keep, delete


def cleanup_backups(backup_dir: Path, cleanup: dict, dry_run: bool = False,
                    now: Optional[datetime] = None,
                    notify: Optional[Callable[[str], None]] = None) -> dict:
    notify = notify or (lambda _msg: None)
    backup_dir = Path(backup_dir)
    entries = list_backups(backup_dir)
    keep, delete = plan_cleanup(entries, cleanup, now=now)
    report: dict[str, Any] = {
        "dry_run": dry_run, "deleted": [], "failed": [], "planned": [e.name for e in delete],
        "kept": len(keep), "total": len(entries), "freed_bytes": 0,
        "planned_bytes": sum(e.size for e in delete),
    }
    if dry_run:
        return report
    resolved_dir = backup_dir.resolve()
    for entry in delete:
        try:
            target = entry.path.resolve()
            if target.parent != resolved_dir or target.suffix.lower() != ".zip":
                raise FireCLIError("отказ: файл вне папки бэкапов")
            freed = target.stat().st_size
            target.unlink()
            _silent_unlink(target.with_suffix(".txt"))
            report["deleted"].append(entry.name)
            report["freed_bytes"] += freed
        except Exception as exc:
            report["failed"].append((entry.name, str(exc)))
    report["kept"] = len(entries) - len(report["deleted"])
    report["total"] = len(entries)
    if report["deleted"]:
        notify(f"🧹 Автоочистка: удалено {len(report['deleted'])} архив(ов), освобождено {fmt_bytes(report['freed_bytes'])}")
    else:
        notify("🧹 Автоочистка: удалять нечего.")
    if report["failed"]:
        for name, err in report["failed"]:
            notify(f"   ⚠️ Не удалось удалить {name}: {err}")
    return report


def delete_backup_file(path: Path) -> int:
    path = Path(path)
    if path.suffix.lower() != ".zip":
        raise FireCLIError("Удалять можно только .zip-архивы бэкапов.")
    try:
        size = path.stat().st_size
        path.unlink()
    except FileNotFoundError:
        raise FireCLIError(f"Файл уже отсутствует: {path.name}") from None
    except OSError as exc:
        raise FireCLIError(f"Не удалось удалить {path.name}: {exc}") from None
    _silent_unlink(path.with_suffix(".txt"))
    return size


def extract_backup(zip_path: Path, target_dir: Path, notify: Optional[Callable[[str], None]] = None) -> dict:
    """Безопасная распаковка (защита от zip-slip). Возвращает статистику."""
    notify = notify or (lambda _msg: None)
    zip_path = Path(zip_path)
    target = Path(target_dir).expanduser().resolve()
    try:
        archive = zipfile.ZipFile(zip_path, "r")
    except (OSError, zipfile.BadZipFile) as exc:
        raise FireCLIError(f"Не удалось открыть архив {zip_path.name}: {exc}") from None

    with archive:
        members = archive.infolist()
        # Сначала проверяем все пути, только потом пишем на диск.
        for info in members:
            name = info.filename.replace("\\", "/")
            if name.startswith("/") or re.match(r"^[A-Za-z]:", name):
                raise FireCLIError(f"Архив содержит абсолютный путь — распаковка отменена: {info.filename}")
            dest = (target / name).resolve()
            if dest != target and target not in dest.parents:
                raise FireCLIError(f"Архив содержит небезопасный путь — распаковка отменена: {info.filename}")
        try:
            target.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            raise FireCLIError(f"Не удалось создать папку {target}: {exc}") from None
        total = 0
        count = 0
        for info in members:
            dest = (target / info.filename).resolve()
            if info.is_dir():
                dest.mkdir(parents=True, exist_ok=True)
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(info, "r") as src, open(dest, "wb") as dst:
                shutil.copyfileobj(src, dst)
            total += info.file_size
            count += 1
            if count % 50 == 0:
                notify(f"   … распаковано файлов: {count}")
    notify(f"✅ Архив распакован: {count} файлов, {fmt_bytes(total)} → {target}")
    return {"target": str(target), "files": count, "bytes": total}


# ============================================================
#  ВЕРСИИ (порт version.js)
# ============================================================

KIND_ALIASES = {"f": "f", "patch": "f", "фикс": "f", "n": "n", "minor": "n", "минор": "n",
                "m": "m", "major": "m", "мажор": "m"}


@dataclass
class BumpPreview:
    kind: str
    current: str
    major: int
    minor: int
    patch: int
    new_version: str
    new_label: str
    old_v: int
    new_v: int

    @property
    def kind_title(self) -> str:
        return {"f": "фикс", "n": "минор", "m": "мажор"}.get(self.kind, self.kind)


def normalize_kind(kind: str) -> str:
    key = str(kind).strip().lower()
    if key not in KIND_ALIASES:
        raise FireCLIError("Тип обновления должен быть f (фикс) / n (минор) / m (мажор).")
    return KIND_ALIASES[key]


def read_app_version(root: Path = ROOT) -> str:
    path = Path(root) / "script.js"
    try:
        content = read_text_exact(path)
    except OSError as exc:
        raise FireCLIError(f"Не удалось прочитать script.js: {exc}") from None
    match = re.search(r"const APP_VERSION = '([^']+)'", content)
    if not match:
        raise FireCLIError("APP_VERSION не найден в script.js (ожидается const APP_VERSION = 'x.y.z').")
    return match.group(1)


def read_current_v(root: Path = ROOT) -> int:
    try:
        content = read_text_exact(Path(root) / "index.html")
    except OSError as exc:
        raise FireCLIError(f"Не удалось прочитать index.html: {exc}") from None
    match = re.search(r"style\.css\?v=(\d+)", content)
    if not match:
        raise FireCLIError("В index.html не найден стиль style.css?v=N — не знаю, какое ?v= ставить.")
    return int(match.group(1))


def preview_bump(root: Path = ROOT, kind: str = "f") -> BumpPreview:
    kind = normalize_kind(kind)
    current = read_app_version(root)
    parts = current.split(".")
    if len(parts) != 3:
        raise FireCLIError(f"Версия «{current}» не в формате major.minor.patch.")
    try:
        major, minor, patch = (int(p) for p in parts)
    except ValueError:
        raise FireCLIError(f"Версия «{current}» содержит не числа.") from None
    if kind == "m":
        major, minor, patch = major + 1, 0, 0
    elif kind == "n":
        major, minor, patch = major, minor + 1, 0
    else:
        major, minor, patch = major, minor, patch + 1
    old_v = read_current_v(root)
    return BumpPreview(kind=kind, current=current, major=major, minor=minor, patch=patch,
                       new_version=f"{major}.{minor}.{patch}", new_label=f"{major}.{minor}:{patch}",
                       old_v=old_v, new_v=old_v + 1)


def _node_check_text(filename: str, text: str, node: Optional[str]) -> Optional[str]:
    """Проверяет синтаксис JS-текста. Возвращает текст ошибки или None."""
    if not node:
        return None
    with tempfile.TemporaryDirectory(prefix="firecli_js_") as tmp:
        path = Path(tmp) / filename
        path.write_text(text, encoding="utf-8")
        code, out, err = run_cmd([node, "--check", str(path)], cwd=Path(tmp), timeout=30)
        if code == 0:
            return None
        lines = (err or out).strip().splitlines()
        return lines[0] if lines else f"node --check вернул код {code}"


def bump_version(root: Path = ROOT, kind: str = "f", notify: Optional[Callable[[str], None]] = None,
                 check_js: bool = True) -> dict:
    """
    Повышает версию в script.js, index.html, sw.js.
    Все проверки и синтаксис — ДО записи. Если запись не удалась — откат из снимков.
    """
    notify = notify or (lambda _msg: None)
    root = Path(root)
    plan = preview_bump(root, kind)
    files = {name: root / name for name in ("script.js", "index.html", "sw.js")}
    originals: dict[str, str] = {}
    for name, path in files.items():
        try:
            originals[name] = read_text_exact(path)
        except OSError as exc:
            raise FireCLIError(f"Не удалось прочитать {name}: {exc}") from None

    problems: list[str] = []

    # --- script.js ---
    new_script, n_ver = re.subn(r"const APP_VERSION = '[^']+'", f"const APP_VERSION = '{plan.new_version}'", originals["script.js"], count=1)
    new_script, n_lab = re.subn(r"const APP_VERSION_LABEL = '[^']+'", f"const APP_VERSION_LABEL = '{plan.new_label}'", new_script, count=1)
    if n_ver != 1 or n_lab != 1:
        problems.append("script.js: не найдены APP_VERSION и/или APP_VERSION_LABEL в ожидаемом формате.")
    elif f"const APP_VERSION = '{plan.new_version}'" not in new_script or f"const APP_VERSION_LABEL = '{plan.new_label}'" not in new_script:
        problems.append("script.js: замена не применилась.")

    # --- index.html ---
    new_index, n_span = re.subn(
        r'(<span class="version" id="appVersion">)[^<]*(</span>)',
        lambda m: m.group(1) + f"v{plan.new_label}" + m.group(2),
        originals["index.html"], count=1,
    )
    if n_span != 1:
        problems.append("index.html: не найден <span class=\"version\" id=\"appVersion\">…</span>.")
    new_index, n_q = re.subn(r"\?v=\d+", f"?v={plan.new_v}", new_index)
    if n_q == 0:
        problems.append("index.html: не найдено ни одного ?v= для обновления кэша.")
    if not new_index.rstrip().endswith("</html>"):
        problems.append("index.html: повреждена структура (нет </html> в конце).")

    # --- sw.js ---
    new_sw, n_cache = re.subn(r"const CACHE_NAME = '[^']+'", f"const CACHE_NAME = 'fireland-v{plan.new_version}'", originals["sw.js"], count=1)
    new_sw, n_cver = re.subn(r"const CACHE_VERSION = '[^']+'", f"const CACHE_VERSION = '{plan.new_version}'", new_sw, count=1)
    new_sw, n_swq = re.subn(r"\?v=\d+", f"?v={plan.new_v}", new_sw)
    if n_cache != 1 or n_cver != 1:
        problems.append("sw.js: не найдены CACHE_NAME и/или CACHE_VERSION в ожидаемом формате.")
    if n_swq == 0:
        problems.append("sw.js: не найдено ни одного ?v= для обновления кэша.")

    if problems:
        for p in problems:
            notify(f"   ❌ {p}")
        raise FireCLIError("Отмена: структура файлов не совпадает с ожидаемой. Ничего не изменено.")

    candidates = {"script.js": new_script, "sw.js": new_sw}
    node = shutil.which("node")
    warnings: list[str] = []
    if check_js and node:
        for name, text in candidates.items():
            error = _node_check_text(name, text, node)
            if error:
                notify(f"   ❌ {name}: синтаксическая ошибка после замены — {error}")
                raise FireCLIError(f"Отмена: {name} не прошёл проверку синтаксиса. Ничего не изменено.")
    elif check_js and not node:
        warnings.append("node не найден — синтаксическая проверка JS пропущена.")
        notify("   ⚠️ node не найден — синтаксическая проверка JS пропущена.")

    notify(f"📦 Версия: {plan.current} → {plan.new_version} (UI: v{plan.new_label}, ?v: {plan.old_v} → {plan.new_v})")
    notify("[1/3] script.js…")
    notify(f"   ✅ APP_VERSION = {plan.new_version}, APP_VERSION_LABEL = {plan.new_label}")
    notify("[2/3] index.html…")
    notify(f"   ✅ appVersion = v{plan.new_label}, ?v= → ?v={plan.new_v} (ссылок: {n_q})")
    notify("[3/3] sw.js…")
    notify(f"   ✅ CACHE_NAME = fireland-v{plan.new_version}, CACHE_VERSION = {plan.new_version}, ?v= → ?v={plan.new_v}")

    pending = {"script.js": new_script, "index.html": new_index, "sw.js": new_sw}
    written: list[str] = []
    try:
        for name in ("script.js", "index.html", "sw.js"):
            write_text_exact(files[name], pending[name])
            written.append(name)
    except Exception as exc:
        # Откат всего, что успели записать.
        for name in written:
            try:
                write_text_exact(files[name], originals[name])
            except OSError:
                pass
        notify("   ↩️ Ошибка записи — изменённые файлы возвращены к исходным.")
        raise FireCLIError(f"Не удалось записать файлы: {exc}") from None

    notify(f"✅ Готово! Версия v{plan.new_label}. Дальше: бэкап → коммит → push.")
    return {"ok": True, "preview": plan, "updated": written, "warnings": warnings}


# ============================================================
#  АУДИТ ПРОЕКТА (порт audit.py)
# ============================================================

def _safe_read(path: Path) -> tuple[Optional[str], Optional[str]]:
    try:
        return path.read_text(encoding="utf-8", errors="replace"), None
    except OSError as exc:
        return None, str(exc)


def run_audit(root: Path = ROOT, notify: Optional[Callable[[str], None]] = None) -> dict:
    """Проверки: пути игр из games.js, ресурсы index.html, getElementById, дубли id."""
    notify = notify or (lambda _msg: None)
    root = Path(root)
    problems: list[str] = []
    lines: list[str] = [f"🩺 Аудит FireLand: {root}", ""]
    skip_js = {"supabase.js"}

    # 1. games.js
    games_src, err = _safe_read(root / "games.js")
    if games_src is None:
        lines.append(f"[1] games.js: не прочитан ({err})")
        problems.append(f"games.js: {err}")
    else:
        paths = sorted({m.group(1) for m in re.finditer(r"""['"]([^'"\r\n]*?\.html)['"]""", games_src)})
        missing = [p for p in paths if not (root / p).exists()]
        lines.append(f"[1] games.js: путей {len(paths)}, отсутствует {len(missing)}")
        for p in missing:
            lines.append(f"    ❌ {p}")
            problems.append(f"games.js -> {p}")

    # 2. index.html
    html, err = _safe_read(root / "index.html")
    if html is None:
        lines.append(f"[2] index.html: не прочитан ({err})")
        problems.append(f"index.html: {err}")
        html = ""
    else:
        refs = re.findall(r"""(?:src|href)\s*=\s*["']([^"']+)["']""", html)
        missing_refs: list[str] = []
        local_count = 0
        for ref in refs:
            if ref.startswith(("http://", "https://", "//", "#", "data:", "mailto:", "javascript:", "about:")):
                continue
            clean = ref.split("?")[0].split("#")[0]
            if not clean:
                continue
            local_count += 1
            if not (root / clean).exists():
                missing_refs.append(clean)
        unique_missing = sorted(set(missing_refs))
        lines.append(f"[2] index.html: локальных ссылок {local_count}, отсутствует {len(unique_missing)}")
        for p in unique_missing:
            lines.append(f"    ❌ {p}")
            problems.append(f"index.html -> {p}")

    # 3-4. DOM id
    html_ids = set(re.findall(r"""\bid\s*=\s*["']([^"']+)["']""", html))
    dynamic: set[str] = set()
    js_files = sorted(p for p in root.glob("*.js") if p.name not in skip_js)
    for js in js_files:
        src, e = _safe_read(js)
        if src is None:
            continue
        dynamic |= set(re.findall(r"""\bid\s*=\s*["'`]([^"'`$]+)["'`]""", src))
    missing_ids: list[str] = []
    for js in js_files:
        src, _ = _safe_read(js)
        if src is None:
            continue
        for m in re.finditer(r"""getElementById\(\s*['"]([^'"]+)['"]\s*\)""", src):
            eid = m.group(1)
            if eid not in html_ids and eid not in dynamic:
                line_no = src[: m.start()].count("\n") + 1
                missing_ids.append(f"{js.name}:{line_no} -> #{eid}")
    lines.append(f"[3] getElementById: обращений к отсутствующим id — {len(missing_ids)}")
    for m in missing_ids:
        lines.append(f"    ❌ {m}")
        problems.append(m)
    from collections import Counter
    dups = {k: v for k, v in Counter(re.findall(r"""\bid\s*=\s*["']([^"']+)["']""", html)).items() if v > 1}
    lines.append(f"[4] дубликатов id в index.html: {len(dups)}")
    for k, v in dups.items():
        lines.append(f"    ❌ #{k} × {v}")
        problems.append(f"duplicate id #{k}")

    lines.append("")
    if problems:
        lines.append(f"ИТОГО проблем: {len(problems)}")
    else:
        lines.append("ИТОГО: проблем не найдено ✅")
    for line in lines:
        notify(line)
    return {"ok": not problems, "problems": problems, "lines": lines}


# ============================================================
#  ПРОВЕРКА JS (node --check)
# ============================================================

def find_js_files(root: Path = ROOT) -> list[Path]:
    root = Path(root)
    result: list[Path] = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in {".git", "node_modules", "__pycache__", ".venv", "venv"})
        for name in sorted(filenames):
            if name.lower().endswith((".js", ".mjs", ".cjs")):
                result.append(Path(dirpath) / name)
    return result


def run_js_check(root: Path = ROOT, notify: Optional[Callable[[str], None]] = None,
                 timeout: int = 30) -> dict:
    """Синтаксическая проверка всех JS-файлов проекта (кроме node_modules/.git)."""
    notify = notify or (lambda _msg: None)
    root = Path(root)
    node = shutil.which("node")
    if not node:
        raise FireCLIError("node не найден в PATH — проверка JS невозможна. Установите Node.js.")
    files = find_js_files(root)
    failures: list[tuple[str, str]] = []
    notify(f"🧪 Проверка синтаксиса JS: файлов {len(files)}")
    for path in files:
        rel = path.relative_to(root).as_posix()
        code, out, err = run_cmd([node, "--check", str(path)], cwd=path.parent, timeout=timeout)
        if code != 0:
            first = next((ln for ln in (err or out).splitlines() if ln.strip()), f"код {code}")
            failures.append((rel, first.strip()))
            notify(f"   ❌ {rel}: {first.strip()[:200]}")
    if failures:
        notify(f"❌ JS: ошибок {len(failures)} из {len(files)}")
    else:
        notify(f"✅ JS: проверено {len(files)} файлов, ошибок нет.")
    return {"ok": not failures, "checked": len(files), "failures": failures, "node": node}


# ============================================================
#  SUPABASE-МОДЕРАЦИЯ (порт moderate.js + предпросмотр и поиск)
# ============================================================

MOD_TABLES = [
    ("chat_messages", "nickname", "Сообщения"),
    ("chat_reactions", "nickname", "Реакции"),
    ("rooms", "author_nick", "Комнаты"),
    ("leaderboard", "nickname", "Лидерборд"),
]


def load_service_key(scripts_dir: Path = SCRIPTS_DIR) -> tuple[str, str]:
    """Возвращает (ключ, источник). Ключ никогда не пишется в лог."""
    env_path = Path(scripts_dir) / ".env.local"
    if env_path.exists():
        try:
            content = env_path.read_text(encoding="utf-8-sig", errors="replace")
        except OSError as exc:
            raise FireCLIError(f"Не удалось прочитать .env.local: {exc}") from None
        for raw_line in content.splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            name, value = line.split("=", 1)
            if name.strip() == "SUPABASE_SERVICE_KEY":
                value = value.strip()
                if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                    value = value[1:-1]
                if value:
                    return value, f".env.local ({env_path})"
    env_value = os.environ.get("SUPABASE_SERVICE_KEY", "").strip()
    if env_value:
        return env_value, "переменная окружения SUPABASE_SERVICE_KEY"
    raise FireCLIError(
        "Не найден service_role ключ. Создайте .scripts/.env.local со строкой "
        "SUPABASE_SERVICE_KEY=eyJ... или задайте переменную окружения SUPABASE_SERVICE_KEY. "
        "Взять ключ: Supabase Dashboard → Settings → API → service_role secret. "
        "⚠️ Никогда не коммитьте ключ!"
    )


def validate_service_key(key: str) -> dict:
    """Проверяет, что ключ — service_role (JWT) или новый sb_secret_… ключ."""
    key = (key or "").strip()
    if not key:
        raise FireCLIError("Пустой SUPABASE_SERVICE_KEY.")
    if key.startswith("sb_secret_"):
        return {"role": "service_role", "ref": "—", "format": "sb_secret"}
    parts = key.split(".")
    if len(parts) != 3:
        raise FireCLIError("Ключ не похож на JWT Supabase (ожидается три части через точку).")
    try:
        payload_b64 = parts[1] + "=" * (-len(parts[1]) % 4)
        payload = json.loads(base64.urlsafe_b64decode(payload_b64.encode("ascii")).decode("utf-8"))
    except Exception as exc:
        raise FireCLIError(f"Не удалось разобрать JWT ключа: {exc}") from None
    role = payload.get("role")
    if role != "service_role":
        raise FireCLIError(
            f"Это НЕ service_role ключ! Роль в ключе: {role}. "
            "Нужен ключ из Supabase Dashboard → Settings → API → service_role secret."
        )
    return {"role": role, "ref": str(payload.get("ref", "—")), "format": "jwt"}


def _pg_quote_literal(value: str) -> str:
    return '"' + str(value).replace("\\", "\\\\").replace('"', '\\"') + '"'


class SupabaseModerator:
    """Минимальный клиент PostgREST для служебных операций модерации."""

    PAGE = 1000

    def __init__(self, key: str, url: str = SUPABASE_URL, timeout: int = 30):
        info = validate_service_key(key)
        self._key = key.strip()
        self.base_url = url.rstrip("/")
        self.timeout = timeout
        self.role = info["role"]
        self.ref = info["ref"]
        self.key_format = info["format"]

    @classmethod
    def from_env(cls, scripts_dir: Path = SCRIPTS_DIR) -> "SupabaseModerator":
        key, _source = load_service_key(scripts_dir)
        return cls(key)

    def __repr__(self) -> str:  # ключ не должен утечь даже в repr
        return f"SupabaseModerator(ref={self.ref!r}, role={self.role!r})"

    # ---------- низкоуровневый HTTP ----------

    def _request(self, method: str, path: str, params: str = "", prefer: Optional[str] = None,
                 headers: Optional[dict] = None, timeout: Optional[int] = None) -> tuple[Any, dict]:
        url = f"{self.base_url}/rest/v1/{path}"
        if params:
            url += "?" + params
        request_headers = {
            "apikey": self._key,
            "Authorization": f"Bearer {self._key}",
            "Accept": "application/json",
        }
        if prefer:
            request_headers["Prefer"] = prefer
        if headers:
            request_headers.update(headers)
        req = urllib.request.Request(url, headers=request_headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout or self.timeout) as resp:
                raw = resp.read()
                status_headers = {k.lower(): v for k, v in resp.headers.items()}
                status = resp.status
        except urllib.error.HTTPError as exc:
            try:
                body = exc.read().decode("utf-8", errors="replace").strip()
            except Exception:
                body = ""
            raise FireCLIError(f"Supabase HTTP {exc.code}: {body[:600] or exc.reason}") from None
        except urllib.error.URLError as exc:
            reason = getattr(exc, "reason", exc)
            raise FireCLIError(f"Нет связи с Supabase: {reason}") from None
        except (TimeoutError, socket.timeout):
            raise FireCLIError("Supabase не ответил вовремя (таймаут).") from None
        if method == "HEAD" or not raw:
            data: Any = None
        else:
            try:
                data = json.loads(raw.decode("utf-8"))
            except ValueError:
                raise FireCLIError("Supabase вернул не JSON — проверьте URL проекта и ключ.") from None
        return data, status_headers

    @staticmethod
    def _total_from_headers(headers: dict) -> Optional[int]:
        content_range = headers.get("content-range", "")
        if "/" in content_range:
            total = content_range.rsplit("/", 1)[1].strip()
            if total.isdigit():
                return int(total)
        return None

    # ---------- фильтры ----------

    @staticmethod
    def _enc(value: Any) -> str:
        return urllib.parse.quote(str(value), safe="")

    @classmethod
    def _eq_filter(cls, column: str, value: str) -> str:
        return f"{column}=eq.{cls._enc(value)}"

    @classmethod
    def _ilike_filter(cls, column: str, word: str) -> str:
        return f"{column}=ilike.*{cls._enc(word)}*"

    @classmethod
    def _not_in_filter(cls, column: str, values: list[str]) -> str:
        joined = ",".join(_pg_quote_literal(v) for v in values)
        return f"{column}=not.in.{cls._enc('(' + joined + ')')}"

    # ---------- подсчёты / выборки ----------

    def count_rows(self, table: str, filter_expr: str = "") -> Optional[int]:
        params = filter_expr
        try:
            _, headers = self._request("HEAD", table, params=params, prefer="count=exact")
            total = self._total_from_headers(headers)
            if total is not None:
                return total
        except FireCLIError:
            pass
        # Fallback: одна строка с count=exact
        params2 = (filter_expr + "&" if filter_expr else "") + "select=*&limit=1"
        data, headers = self._request("GET", table, params=params2, prefer="count=exact")
        total = self._total_from_headers(headers)
        if total is not None:
            return total
        return len(data) if isinstance(data, list) else None

    def get_all(self, table: str, select: str, order: str = "", filter_expr: str = "",
                max_rows: int = 100000) -> list[dict]:
        params = f"select={select}"
        if filter_expr:
            params = filter_expr + "&" + params
        if order:
            params += f"&order={order}"
        rows: list[dict] = []
        offset = 0
        total: Optional[int] = None
        while offset < max_rows:
            headers = {"Range-Unit": "items", "Range": f"{offset}-{offset + self.PAGE - 1}"}
            try:
                data, resp_headers = self._request("GET", table, params=params, prefer="count=exact", headers=headers)
            except FireCLIError as exc:
                if "416" in str(exc) or "PGRST103" in str(exc):
                    break
                raise
            if not isinstance(data, list):
                break
            rows.extend(data)
            if total is None:
                total = self._total_from_headers(resp_headers)
            if len(data) == 0 or len(data) < self.PAGE:
                break
            offset += self.PAGE
            if total is not None and offset >= total:
                break
        return rows[:max_rows]

    def _delete_rows(self, table: str, filter_expr: str, select_col: str, label: str) -> int:
        try:
            # select оставляет в ответе только лёгкий столбец (ник), чтобы не тянуть тексты всех удаляемых строк.
            data, headers = self._request(
                "DELETE", table,
                params=f"{filter_expr}&select={select_col}",
                prefer="return=representation,count=exact",
            )
        except FireCLIError as first_error:
            # На случай другой версии/настройки PostgREST без select у DELETE — повторяем без него.
            try:
                data, headers = self._request(
                    "DELETE", table,
                    params=filter_expr,
                    prefer="return=representation,count=exact",
                )
            except FireCLIError:
                raise first_error from None
        total = self._total_from_headers(headers)
        count = total if total is not None else (len(data) if isinstance(data, list) else 0)
        return int(count)

    # ---------- предпросмотры (сколько строк будет затронуто) ----------

    def preview_delete_by_nick(self, nick: str) -> dict:
        self._require(nick, "ник")
        return {"Сообщения": self.count_rows("chat_messages", self._eq_filter("nickname", nick))}

    def preview_delete_by_word(self, word: str) -> dict:
        self._require(word, "слово")
        return {"Сообщения": self.count_rows("chat_messages", self._ilike_filter("text", word))}

    def preview_ban(self, nick: str) -> dict:
        self._require(nick, "ник")
        return {label: self.count_rows(table, self._eq_filter(col, nick)) for table, col, label in MOD_TABLES}

    def preview_delete_all_except(self, keep: list[str]) -> dict:
        self._require_keep(keep)
        return {label: self.count_rows(table, self._not_in_filter(col, keep)) for table, col, label in MOD_TABLES}

    # ---------- операции ----------

    def delete_by_nick(self, nick: str) -> dict:
        self._require(nick, "ник")
        return {"Сообщения": self._delete_rows("chat_messages", self._eq_filter("nickname", nick), "nickname", "Сообщения")}

    def delete_by_word(self, word: str) -> dict:
        self._require(word, "слово")
        return {"Сообщения": self._delete_rows("chat_messages", self._ilike_filter("text", word), "nickname", "Сообщения")}

    def ban(self, nick: str) -> dict:
        self._require(nick, "ник")
        result: dict[str, int] = {}
        for table, col, label in MOD_TABLES:
            result[label] = self._delete_rows(table, self._eq_filter(col, nick), col, label)
        return result

    def delete_all_except(self, keep: list[str]) -> dict:
        self._require_keep(keep)
        result: dict[str, int] = {}
        for table, col, label in MOD_TABLES:
            result[label] = self._delete_rows(table, self._not_in_filter(col, keep), col, label)
        return result

    def search_messages(self, word: str, limit: int = 25) -> list[dict]:
        self._require(word, "слово")
        params = (f"select=nickname,text,created_at&{self._ilike_filter('text', word)}"
                  f"&order=created_at.desc&limit={int(limit)}")
        data, _ = self._request("GET", "chat_messages", params=params)
        return data if isinstance(data, list) else []

    def recent_messages(self, limit: int = 25) -> list[dict]:
        params = f"select=nickname,text,created_at,room&order=created_at.desc&limit={int(limit)}"
        data, _ = self._request("GET", "chat_messages", params=params)
        return data if isinstance(data, list) else []

    def stats(self) -> dict:
        counts: dict[str, Optional[int]] = {}
        for table, _col, label in MOD_TABLES:
            try:
                counts[label] = self.count_rows(table)
            except FireCLIError as exc:
                counts[label] = None
                counts[label + " (ошибка)"] = str(exc)  # type: ignore[assignment]
        chat_rows = self.get_all("chat_messages", "nickname")
        nicks = sorted({str(r.get("nickname")) for r in chat_rows if r.get("nickname") is not None})
        leaderboard = self.get_all("leaderboard", "nickname,level,total_xp", order="total_xp.desc")
        return {"counts": counts, "nicks": nicks, "leaderboard": leaderboard}

    @staticmethod
    def _require(value: str, what: str) -> None:
        if not value or not value.strip():
            raise FireCLIError(f"Не указан {what}.")

    @staticmethod
    def _require_keep(keep: list[str]) -> None:
        if not keep:
            raise FireCLIError("Список «кого оставить» пуст — массовое удаление отменено ради безопасности.")


# ============================================================
#  ЛОКАЛЬНЫЙ СЕРВЕР (http-server из .scripts/node_modules)
# ============================================================

def http_server_bin(scripts_dir: Path = SCRIPTS_DIR) -> Path:
    return Path(scripts_dir) / "node_modules" / "http-server" / "bin" / "http-server"


def port_is_free(port: int, host: str = "127.0.0.1") -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind((host, port))
            return True
        except OSError:
            return False


# ============================================================
#  GUI — цвета, тема, общие элементы
# ============================================================

BG = "#14110f"
SIDEBAR = "#1a1411"
PANEL = "#1f1a17"
PANEL2 = "#2a221d"
PANEL3 = "#352b24"
BORDER = "#3a2d25"
TEXT = "#f5eee8"
MUTED = "#a79a90"
ACCENT = "#ff6a1a"
ACCENT_HOVER = "#ff8338"
ACCENT_DIM = "#4a2a17"
ACCENT_TEXT = "#ffd9c2"
OK = "#4ec97b"
WARN = "#f2b84b"
ERR = "#ff6b61"
ERR_BG = "#3a1c18"
ERR_HOVER = "#55241d"
ERR_BORDER = "#6e3128"

NAV_ITEMS = [
    ("dashboard", "🏠  Обзор"),
    ("backups", "💾  Бэкапы"),
    ("moderation", "🛡  Модерация"),
    ("git", "⬆  Git / Push"),
    ("versions", "📦  Версии"),
    ("release", "🚀  Релиз"),
    ("server", "🖥  Локальный сайт"),
    ("settings", "⚙  Настройки"),
]


class FireCLIApp(ctk.CTk):
    def __init__(self) -> None:
        super().__init__()
        ctk.set_appearance_mode("dark")

        self.cfg = load_config()
        self.ui_queue: "queue.Queue[tuple]" = queue.Queue()
        self._task: Optional[str] = None
        self._task_failed = False
        self._closing = False
        self._current_page = ""
        self._pages: dict[str, Any] = {}
        self._page_hooks: dict[str, Callable[[], None]] = {}
        self._nav_buttons: dict[str, Any] = {}
        self._backup_entries: dict[str, BackupEntry] = {}
        self._git_rows: list[tuple[str, str]] = []
        self._last_git: Optional[dict] = None
        self._last_git_time = 0.0
        self.server_proc: Optional[subprocess.Popen] = None
        self.server_port: Optional[int] = None
        self.mod: Optional[SupabaseModerator] = None
        self.mod_error = ""

        self.title(f"FireCLI {APP_VERSION} — панель управления FireLand")
        self.configure(fg_color=BG)
        geometry = self.cfg.get("geometry") or ""
        if not re.match(r"^\d+x\d+([+-]-?\d+[+-]-?\d+)?$", geometry):
            geometry = "1260x860"
        self.geometry(geometry)
        self.minsize(1100, 720)

        self._init_fonts()
        self._setup_ttk_style()
        self._load_moderator()
        self._build_shell()
        self._build_pages()

        self.protocol("WM_DELETE_WINDOW", self.on_close)
        self.after(70, self._drain)
        self.after(150, self._startup)

    # ---------- внешний вид ----------

    def _init_fonts(self) -> None:
        self.f_title = ctk.CTkFont(family="Segoe UI", size=28, weight="bold")
        self.f_brand = ctk.CTkFont(family="Segoe UI", size=25, weight="bold")
        self.f_h2 = ctk.CTkFont(family="Segoe UI", size=17, weight="bold")
        self.f_body = ctk.CTkFont(family="Segoe UI", size=13)
        self.f_body_bold = ctk.CTkFont(family="Segoe UI", size=13, weight="bold")
        self.f_small = ctk.CTkFont(family="Segoe UI", size=12)
        self.f_tiny = ctk.CTkFont(family="Segoe UI", size=11)
        self.f_nav = ctk.CTkFont(family="Segoe UI", size=14)
        self.f_big = ctk.CTkFont(family="Segoe UI", size=25, weight="bold")
        self.f_mono = ctk.CTkFont(family="Consolas", size=11)
        self.f_mono_small = ctk.CTkFont(family="Consolas", size=10)

    def _setup_ttk_style(self) -> None:
        self._ttk = ttk.Style(self)
        try:
            self._ttk.theme_use("clam")
        except Exception:
            pass
        self._ttk.configure(
            "Fire.Treeview", background=PANEL2, fieldbackground=PANEL2, foreground=TEXT,
            rowheight=28, borderwidth=0, relief="flat", font=("Segoe UI", 10),
        )
        self._ttk.configure(
            "Fire.Treeview.Heading", background=PANEL3, foreground=MUTED, relief="flat",
            borderwidth=0, font=("Segoe UI", 10, "bold"), padding=(6, 5),
        )
        self._ttk.map(
            "Fire.Treeview",
            background=[("selected", ACCENT_DIM)],
            foreground=[("selected", ACCENT_TEXT)],
        )
        self._ttk.map("Fire.Treeview.Heading", background=[("active", BORDER)])
        # Убираем светлую рамку темы clam вокруг таблицы.
        try:
            self._ttk.layout("Fire.Treeview", [("Fire.Treeview.treearea", {"sticky": "nswe"})])
        except Exception:
            pass
        self._ttk.configure(
            "Fire.Vertical.TScrollbar", background=PANEL3, troughcolor=PANEL,
            bordercolor=PANEL, arrowcolor=MUTED, darkcolor=PANEL3, lightcolor=PANEL3,
            relief="flat", gripcount=0,
        )
        self._ttk.map("Fire.Vertical.TScrollbar", background=[("active", BORDER)])
        self._ttk.configure("Fire.Horizontal.TScrollbar", background=PANEL3, troughcolor=PANEL,
                            bordercolor=PANEL, arrowcolor=MUTED, darkcolor=PANEL3, lightcolor=PANEL3)

    # ---------- виджеты-хелперы ----------

    def _btn(self, parent: Any, text: str, command: Callable[[], None], kind: str = "secondary",
             width: Optional[int] = None, height: int = 34, **kwargs: Any) -> Any:
        styles = {
            "primary": dict(fg_color=ACCENT, hover_color=ACCENT_HOVER, text_color="#1b0d05", border_width=0),
            "secondary": dict(fg_color=PANEL2, hover_color=PANEL3, text_color=TEXT, border_width=1, border_color=BORDER),
            "danger": dict(fg_color=ERR_BG, hover_color=ERR_HOVER, text_color="#ff9c94", border_width=1, border_color=ERR_BORDER),
            "ghost": dict(fg_color="transparent", hover_color=PANEL2, text_color=MUTED, border_width=0),
        }
        opts = dict(styles.get(kind, styles["secondary"]))
        opts.update(kwargs)
        if width is not None:
            opts["width"] = width
        return ctk.CTkButton(parent, text=text, command=command, height=height, corner_radius=9,
                             font=self.f_body, **opts)

    def _card(self, parent: Any, title: Optional[str] = None, desc: Optional[str] = None,
              **kwargs: Any) -> Any:
        card = ctk.CTkFrame(parent, fg_color=PANEL, corner_radius=14, border_width=1,
                            border_color=BORDER, **kwargs)
        if title:
            ctk.CTkLabel(card, text=title, font=self.f_h2, text_color=TEXT, anchor="w",
                         justify="left").pack(fill="x", padx=18, pady=(14, 0))
        if desc:
            ctk.CTkLabel(card, text=desc, font=self.f_small, text_color=MUTED, anchor="w",
                         justify="left", wraplength=880).pack(fill="x", padx=18, pady=(2, 0))
        return card

    def _entry(self, parent: Any, placeholder: str = "", width: Optional[int] = None,
               textvariable: Any = None, **kwargs: Any) -> Any:
        opts = dict(
            placeholder_text=placeholder, fg_color=PANEL2, border_color=BORDER, border_width=1,
            text_color=TEXT, placeholder_text_color=MUTED, font=self.f_body, height=36, corner_radius=9,
        )
        if width is not None:
            opts["width"] = width
        if textvariable is not None:
            opts["textvariable"] = textvariable
        opts.update(kwargs)
        return ctk.CTkEntry(parent, **opts)

    def _checkbox(self, parent: Any, text: str, variable: Any, **kwargs: Any) -> Any:
        opts = dict(text=text, variable=variable, font=self.f_small, text_color=TEXT,
                    fg_color=ACCENT, hover_color=ACCENT_HOVER, border_color=BORDER,
                    checkmark_color="#1b0d05", corner_radius=5, checkbox_width=20, checkbox_height=20)
        opts.update(kwargs)
        return ctk.CTkCheckBox(parent, **opts)

    def _segmented(self, parent: Any, values: list[str], variable: Any, command: Any = None,
                   width: int = 330, **kwargs: Any) -> Any:
        opts = dict(
            values=values, variable=variable, command=command, width=width, height=36,
            font=self.f_body, fg_color=PANEL2, selected_color=ACCENT, selected_hover_color=ACCENT_HOVER,
            unselected_color=PANEL2, unselected_hover_color=PANEL3, text_color=TEXT,
            corner_radius=9,
        )
        opts.update(kwargs)
        return ctk.CTkSegmentedButton(parent, **opts)

    def _page_header(self, parent: Any, title: str, subtitle: str) -> None:
        ctk.CTkLabel(parent, text=title, font=self.f_title, text_color=TEXT, anchor="w",
                     justify="left").pack(fill="x", padx=26, pady=(22, 0))
        ctk.CTkLabel(parent, text=subtitle, font=self.f_body, text_color=MUTED, anchor="w",
                     justify="left", wraplength=900).pack(fill="x", padx=26, pady=(2, 10))

    def _make_tree(self, parent: Any, columns: tuple[str, ...], headings: dict[str, str],
                   widths: dict[str, int], height: int = 6, stretch_col: Optional[str] = None) -> Any:
        frame = ctk.CTkFrame(parent, fg_color="transparent")
        tree = ttk.Treeview(frame, columns=columns, show="headings", height=height,
                            style="Fire.Treeview", selectmode="browse")
        for col in columns:
            tree.heading(col, text=headings.get(col, col), anchor="w")
            tree.column(col, width=widths.get(col, 100), minwidth=50, anchor="w",
                        stretch=(col == stretch_col))
        scroll = ctk.CTkScrollbar(frame, orientation="vertical", command=tree.yview, width=12,
                                  fg_color="transparent", button_color=PANEL3, button_hover_color=BORDER)
        tree.configure(yscrollcommand=scroll.set)
        tree.pack(side="left", fill="both", expand=True)
        scroll.pack(side="right", fill="y", padx=(4, 0))
        frame.tree = tree  # type: ignore[attr-defined]
        return frame

    # ---------- каркас окна ----------

    def _build_shell(self) -> None:
        self.sidebar = ctk.CTkFrame(self, width=224, corner_radius=0, fg_color=SIDEBAR)
        self.sidebar.pack(side="left", fill="y")
        self.sidebar.pack_propagate(False)

        brand = ctk.CTkFrame(self.sidebar, fg_color="transparent")
        brand.pack(fill="x", padx=18, pady=(22, 14))
        ctk.CTkLabel(brand, text="🔥", font=ctk.CTkFont(size=30)).pack(side="left", padx=(0, 8))
        brand_text = ctk.CTkFrame(brand, fg_color="transparent")
        brand_text.pack(side="left", fill="x")
        ctk.CTkLabel(brand_text, text="FireCLI", font=self.f_brand, text_color=TEXT, anchor="w").pack(anchor="w")
        ctk.CTkLabel(brand_text, text=f"FireLand toolbox · v{APP_VERSION}", font=self.f_tiny,
                     text_color=MUTED, anchor="w").pack(anchor="w")

        nav = ctk.CTkFrame(self.sidebar, fg_color="transparent")
        nav.pack(fill="x", padx=12, pady=(4, 0))
        for key, label in NAV_ITEMS:
            btn = ctk.CTkButton(
                nav, text=label, command=lambda k=key: self.switch_page(k), anchor="w", height=40,
                corner_radius=10, font=self.f_nav, fg_color="transparent", hover_color=PANEL2,
                text_color=MUTED, border_width=0, border_spacing=10,
            )
            btn.pack(fill="x", pady=2)
            self._nav_buttons[key] = btn

        footer = ctk.CTkFrame(self.sidebar, fg_color="transparent")
        footer.pack(side="bottom", fill="x", padx=18, pady=16)
        ctk.CTkLabel(footer, text="проект", font=self.f_tiny, text_color=MUTED, anchor="w").pack(anchor="w")
        ctk.CTkLabel(footer, text=str(ROOT.name), font=self.f_body_bold, text_color=TEXT, anchor="w").pack(anchor="w")
        ctk.CTkLabel(footer, text=str(ROOT), font=self.f_tiny, text_color=MUTED, anchor="w",
                     justify="left", wraplength=190).pack(anchor="w", pady=(1, 0))

        self.main = ctk.CTkFrame(self, fg_color=BG, corner_radius=0)
        self.main.pack(side="left", fill="both", expand=True)

        # Нижняя строка статуса
        self.status_bar = ctk.CTkFrame(self.main, fg_color=PANEL, corner_radius=0, height=30)
        self.status_bar.pack(side="bottom", fill="x")
        self.status_label = ctk.CTkLabel(self.status_bar, text="Готов", font=self.f_small,
                                         text_color=MUTED, anchor="w")
        self.status_label.pack(side="left", padx=14, pady=3)
        ctk.CTkLabel(self.status_bar, text="F5 — обновить  ·  осторожно с удалением данных",
                     font=self.f_tiny, text_color=MUTED).pack(side="right", padx=14)

        # Журнал
        self.log_panel = ctk.CTkFrame(self.main, fg_color=PANEL, corner_radius=0, height=186)
        self.log_panel.pack(side="bottom", fill="x")
        self.log_panel.pack_propagate(False)
        log_head = ctk.CTkFrame(self.log_panel, fg_color="transparent", height=30)
        log_head.pack(fill="x", padx=14, pady=(7, 0))
        ctk.CTkLabel(log_head, text="Журнал", font=self.f_body_bold, text_color=TEXT).pack(side="left")
        self._btn(log_head, "Открыть файл", self._open_log_file, "ghost", height=26, width=100).pack(side="right", padx=(4, 0))
        self._btn(log_head, "Очистить", self._clear_log, "ghost", height=26, width=82).pack(side="right", padx=(4, 0))
        self._btn(log_head, "Экспорт…", self._export_log, "ghost", height=26, width=88).pack(side="right", padx=(4, 0))
        self.log_box = ctk.CTkTextbox(
            self.log_panel, fg_color=PANEL2, text_color="#d8cec5", font=self.f_mono, wrap="word",
            corner_radius=8, border_width=0, height=120, state="disabled",
        )
        self.log_box.pack(fill="both", expand=True, padx=12, pady=(4, 8))

        # Область страниц
        self.page_area = ctk.CTkFrame(self.main, fg_color=BG, corner_radius=0)
        self.page_area.pack(side="top", fill="both", expand=True)

        self.bind("<F5>", lambda _e: self._refresh_current())
        self.bind("<Control-b>", lambda _e: self.switch_page("backups"))

    def _build_pages(self) -> None:
        builders = {
            "dashboard": self._build_dashboard,
            "backups": self._build_backups,
            "moderation": self._build_moderation,
            "git": self._build_git,
            "versions": self._build_versions,
            "release": self._build_release,
            "server": self._build_server,
            "settings": self._build_settings,
        }
        for key, builder in builders.items():
            page = ctk.CTkScrollableFrame(self.page_area, fg_color=BG, corner_radius=0,
                                          scrollbar_fg_color=PANEL, scrollbar_button_color=PANEL3,
                                          scrollbar_button_hover_color=BORDER)
            builder(page)
            self._pages[key] = page

    def switch_page(self, key: str) -> None:
        if key not in self._pages:
            return
        if self._current_page == key:
            hook = self._page_hooks.get(key)
            if hook:
                hook()
            return
        if self._current_page and self._current_page in self._pages:
            self._pages[self._current_page].pack_forget()
        page = self._pages[key]
        page.pack(fill="both", expand=True)
        self._current_page = key
        for k, btn in self._nav_buttons.items():
            if k == key:
                btn.configure(fg_color=ACCENT_DIM, text_color=ACCENT_TEXT, hover_color=ACCENT_DIM)
            else:
                btn.configure(fg_color="transparent", text_color=MUTED, hover_color=PANEL2)
        hook = self._page_hooks.get(key)
        if hook:
            try:
                hook()
            except Exception as exc:
                self.log(f"❌ Не удалось обновить вкладку «{key}»: {exc}")

    def _refresh_current(self) -> None:
        hook = self._page_hooks.get(self._current_page)
        if hook:
            try:
                hook()
                self.log("🔄 Данные вкладки обновлены.")
            except Exception as exc:
                self.log(f"❌ Обновление не удалось: {exc}")

    def _startup(self) -> None:
        self.log(f"🔥 FireCLI {APP_VERSION} запущен · {datetime.now().strftime('%d.%m.%Y %H:%M:%S')}")
        self.log(f"   Проект: {ROOT}")
        try:
            self.log(f"   Версия FireLand: {read_app_version()}")
        except FireCLIError as exc:
            self.log(f"   ⚠️ {exc}")
        if self.mod is not None:
            self.log(f"   🔑 Ключ Supabase: service_role (проект {self.mod.ref})")
        else:
            self.log("   🔑 Ключ Supabase не загружен — модерация недоступна (см. вкладку «Модерация»).")
        self.switch_page("dashboard")

    # ---------- журнал / очередь / статус ----------

    def log(self, message: Any = "") -> None:
        text = str(message) if message is not None else ""
        for line in (text.splitlines() or [""]):
            self.ui_queue.put(("log", line))

    def _append_log(self, line: str) -> None:
        stamp = datetime.now().strftime("%H:%M:%S")
        try:
            current = self.log_box.get("1.0", "end-1c")
            if current.count("\n") > 1200:
                self.log_box.configure(state="normal")
                self.log_box.delete("1.0", "201.0")
                self.log_box.configure(state="disabled")
            self.log_box.configure(state="normal")
            self.log_box.insert("end", f"[{stamp}] {line}\n")
            self.log_box.see("end")
            self.log_box.configure(state="disabled")
        except Exception:
            pass
        try:
            LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
            with open(LOG_FILE, "a", encoding="utf-8", errors="replace") as fh:
                fh.write(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] {line}\n")
        except OSError:
            pass

    def _clear_log(self) -> None:
        self.log_box.configure(state="normal")
        self.log_box.delete("1.0", "end")
        self.log_box.configure(state="disabled")

    def _export_log(self) -> None:
        path = filedialog.asksaveasfilename(
            parent=self, title="Сохранить журнал", defaultextension=".txt",
            initialfile=f"firecli-log-{datetime.now().strftime('%Y%m%d-%H%M')}.txt",
            filetypes=[("Текстовый файл", "*.txt")],
        )
        if not path:
            return
        try:
            Path(path).write_text(self.log_box.get("1.0", "end-1c"), encoding="utf-8")
            self.log(f"💾 Журнал сохранён: {path}")
        except OSError as exc:
            self.log(f"❌ Не удалось сохранить журнал: {exc}")

    def _open_log_file(self) -> None:
        try:
            LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
            LOG_FILE.touch(exist_ok=True)
            os.startfile(str(LOG_FILE))  # type: ignore[attr-defined]
        except Exception as exc:
            self.log(f"❌ Не удалось открыть файл журнала: {exc}")

    def _set_status(self, text: str, kind: str = "idle") -> None:
        color = {"idle": MUTED, "busy": WARN, "ok": OK, "err": ERR}.get(kind, MUTED)
        self.status_label.configure(text=text, text_color=color)

    def _drain(self) -> None:
        try:
            while True:
                item = self.ui_queue.get_nowait()
                kind = item[0]
                if kind == "log":
                    self._append_log(item[1])
                elif kind == "call":
                    try:
                        item[1]()
                    except Exception:
                        self._append_log("❌ Ошибка обработчика интерфейса: " + traceback.format_exc().strip().replace("\n", " | "))
                elif kind == "progress":
                    self._set_backup_progress(item[1], item[2] if len(item) > 2 else "")
                elif kind == "rel_progress":
                    if hasattr(self, "rel_progress"):
                        self.rel_progress.set(max(0.0, min(1.0, float(item[1]))))
                elif kind == "task_done":
                    self._task_done(item[1], item[2])
        except queue.Empty:
            pass
        except Exception:
            pass
        if not self._closing:
            self.after(70, self._drain)

    def run_async(self, title: str, fn: Callable[[], Any], on_done: Optional[Callable[[Any], None]] = None,
                  on_error: Optional[Callable[[Exception], None]] = None) -> bool:
        """Выполняет fn в фоновом потоке. on_done/on_error вызываются в главном потоке Tk."""
        if self._task is not None:
            self.log(f"⏳ Уже выполняется «{self._task}». Дождитесь завершения операции.")
            return False
        self._task = title
        self._task_failed = False
        self._set_status(f"⏳ {title}…", "busy")

        def worker() -> None:
            try:
                result = fn()
            except Exception as exc:  # noqa: BLE001 — граница потока
                self.ui_queue.put(("log", f"❌ {title}: {exc}"))
                if not isinstance(exc, FireCLIError):
                    self.ui_queue.put(("log", traceback.format_exc().strip()))

                def handle_error() -> None:
                    self._clear_task(title, failed=True)
                    if on_error is not None:
                        on_error(exc)
                self.ui_queue.put(("call", handle_error))
            else:
                def handle_ok() -> None:
                    self._clear_task(title, failed=False)
                    if on_done is not None:
                        on_done(result)
                self.ui_queue.put(("call", handle_ok))

        threading.Thread(target=worker, daemon=True, name="FireCLI-worker").start()
        return True

    def _clear_task(self, title: str, failed: bool) -> None:
        if self._task == title:
            self._task = None
        self._task_failed = failed
        if failed:
            self._set_status(f"❌ Ошибка: {title}", "err")
        else:
            self._set_status(f"✅ Готово: {title}", "ok")

    def _task_done(self, title: str, failed: bool) -> None:  # совместимость с очередью
        self._clear_task(title, failed)

    def _set_backup_progress(self, fraction: float, text: str = "") -> None:
        try:
            value = max(0.0, min(1.0, float(fraction)))
        except (TypeError, ValueError):
            value = 0.0
        if hasattr(self, "bk_progress"):
            self.bk_progress.set(value)
        if hasattr(self, "bk_progress_label") and text:
            self.bk_progress_label.configure(text=f"{int(value * 100)}% · {text[-70:]}")

    # ---------- диалоги ----------

    def _place_dialog(self, dlg: Any, width: int, height: int) -> None:
        self.update_idletasks()
        try:
            x = self.winfo_rootx() + max(20, (self.winfo_width() - width) // 2)
            y = self.winfo_rooty() + max(20, (self.winfo_height() - height) // 2)
        except Exception:
            x, y = 200, 150
        x = max(0, min(x, self.winfo_screenwidth() - width - 10))
        y = max(0, min(y, self.winfo_screenheight() - height - 40))
        dlg.geometry(f"{width}x{height}+{x}+{y}")

    def confirm(self, title: str, message: str, danger: bool = False, confirm_text: str = "Подтвердить",
                phrase: Optional[str] = None, cancel_text: str = "Отмена") -> bool:
        """Модальное подтверждение. phrase — текст, который нужно ввести вручную для опасных операций."""
        dlg = ctk.CTkToplevel(self, fg_color=BG)
        dlg.title(title)
        dlg.transient(self)
        dlg.resizable(False, False)
        result = {"ok": False}
        card = ctk.CTkFrame(dlg, fg_color=PANEL, corner_radius=16, border_width=1,
                            border_color=ERR_BORDER if danger else BORDER)
        card.pack(fill="both", expand=True, padx=14, pady=14)
        ctk.CTkLabel(card, text=("⚠️  " if danger else "❔  ") + title, font=self.f_h2,
                     text_color=ERR if danger else TEXT, anchor="w", justify="left",
                     wraplength=520).pack(fill="x", padx=22, pady=(18, 6))
        ctk.CTkLabel(card, text=message, font=self.f_body, text_color=TEXT, anchor="w",
                     justify="left", wraplength=520).pack(fill="x", padx=22, pady=(0, 8))

        phrase_var = None
        confirm_btn: Optional[Any] = None

        def allow_confirm() -> bool:
            if phrase is None:
                return True
            return bool(phrase_var is not None and phrase_var.get().strip() == phrase)

        def do_ok(_event: Any = None) -> None:
            if not allow_confirm():
                return
            result["ok"] = True
            dlg.destroy()

        def do_cancel(_event: Any = None) -> None:
            dlg.destroy()

        if phrase:
            ctk.CTkLabel(card, text=f"Для подтверждения введите:  {phrase}", font=self.f_body_bold,
                         text_color=WARN, anchor="w").pack(fill="x", padx=22, pady=(4, 2))
            phrase_var = ctk.StringVar()
            self._entry(card, "введите фразу", textvariable=phrase_var).pack(fill="x", padx=22, pady=(0, 8))

        buttons = ctk.CTkFrame(card, fg_color="transparent")
        buttons.pack(fill="x", padx=22, pady=(8, 18))
        confirm_btn = self._btn(buttons, confirm_text, do_ok, "danger" if danger else "primary", width=190, height=38)
        confirm_btn.pack(side="right")
        self._btn(buttons, cancel_text, do_cancel, "secondary", width=110, height=38).pack(side="right", padx=(0, 8))

        if phrase and phrase_var is not None:
            def on_change(*_args: Any) -> None:
                if confirm_btn is not None:
                    confirm_btn.configure(state="normal" if allow_confirm() else "disabled")
            phrase_var.trace_add("write", on_change)
            confirm_btn.configure(state="disabled")

        dlg.protocol("WM_DELETE_WINDOW", do_cancel)
        dlg.bind("<Escape>", do_cancel)
        dlg.bind("<Return>", do_ok)
        dlg.update_idletasks()
        height = max(210, dlg.winfo_reqheight() + 6)
        self._place_dialog(dlg, 580, height)
        dlg.grab_set()
        dlg.focus_force()
        dlg.wait_window()
        return result["ok"]

    def ask_text(self, title: str, prompt: str, initial: str = "", ok_text: str = "OK") -> Optional[str]:
        dlg = ctk.CTkToplevel(self, fg_color=BG)
        dlg.title(title)
        dlg.transient(self)
        dlg.resizable(False, False)
        holder = {"value": None}
        card = ctk.CTkFrame(dlg, fg_color=PANEL, corner_radius=16, border_width=1, border_color=BORDER)
        card.pack(fill="both", expand=True, padx=14, pady=14)
        ctk.CTkLabel(card, text=title, font=self.f_h2, text_color=TEXT, anchor="w", justify="left",
                     wraplength=460).pack(fill="x", padx=22, pady=(18, 4))
        ctk.CTkLabel(card, text=prompt, font=self.f_small, text_color=MUTED, anchor="w", justify="left",
                     wraplength=460).pack(fill="x", padx=22, pady=(0, 8))
        var = ctk.StringVar(value=initial)
        entry = self._entry(card, "", textvariable=var)
        entry.pack(fill="x", padx=22, pady=(0, 8))

        def do_ok(_event: Any = None) -> None:
            holder["value"] = var.get().strip()
            dlg.destroy()

        def do_cancel(_event: Any = None) -> None:
            dlg.destroy()

        buttons = ctk.CTkFrame(card, fg_color="transparent")
        buttons.pack(fill="x", padx=22, pady=(8, 18))
        self._btn(buttons, ok_text, do_ok, "primary", width=140, height=38).pack(side="right")
        self._btn(buttons, "Отмена", do_cancel, "secondary", width=100, height=38).pack(side="right", padx=(0, 8))
        dlg.protocol("WM_DELETE_WINDOW", do_cancel)
        dlg.bind("<Escape>", do_cancel)
        dlg.bind("<Return>", do_ok)
        dlg.update_idletasks()
        self._place_dialog(dlg, 520, max(200, dlg.winfo_reqheight() + 6))
        dlg.grab_set()
        dlg.focus_force()
        entry.focus_set()
        dlg.wait_window()
        return holder["value"]

    def show_text_dialog(self, title: str, text: str, width: int = 940, height: int = 640) -> None:
        dlg = ctk.CTkToplevel(self, fg_color=BG)
        dlg.title(title)
        dlg.transient(self)
        ctk.CTkLabel(dlg, text=title, font=self.f_h2, text_color=TEXT, anchor="w").pack(fill="x", padx=18, pady=(14, 6))
        box = ctk.CTkTextbox(dlg, fg_color=PANEL, text_color="#d8cec5", font=self.f_mono_small, wrap="none",
                             corner_radius=10, border_width=1, border_color=BORDER)
        box.pack(fill="both", expand=True, padx=14, pady=(0, 8))
        box.insert("1.0", text if text.strip() else "(пусто)")
        box.configure(state="disabled")
        self._btn(dlg, "Закрыть", dlg.destroy, "secondary", width=120).pack(anchor="e", padx=14, pady=(0, 12))
        dlg.bind("<Escape>", lambda _e: dlg.destroy())
        self._place_dialog(dlg, width, height)
        dlg.after(30, dlg.focus_force)

    def _open_path(self, path: Path) -> None:
        try:
            p = Path(path)
            if not p.exists():
                raise FileNotFoundError(str(p))
            os.startfile(str(p))  # type: ignore[attr-defined]
        except Exception as exc:
            self.log(f"❌ Не удалось открыть {path}: {exc}")

    def _open_url(self, url: str) -> None:
        try:
            webbrowser.open(url)
        except Exception as exc:
            self.log(f"❌ Не удалось открыть ссылку: {exc}")


    # ========================================================
    #  ОБЗОР
    # ========================================================

    def _build_dashboard(self, page: Any) -> None:
        self._page_header(page, "Обзор", "Главное о проекте FireLand и быстрые действия. F5 обновляет текущую вкладку.")
        cards = ctk.CTkFrame(page, fg_color="transparent")
        cards.pack(fill="x", padx=20, pady=(0, 4))
        for col in range(3):
            cards.grid_columnconfigure(col, weight=1, uniform="dash")
        self.dash: dict[str, tuple[Any, Any]] = {}

        def dash_card(col: int, row: int, title: str) -> tuple[Any, Any]:
            card = ctk.CTkFrame(cards, fg_color=PANEL, corner_radius=14, border_width=1, border_color=BORDER)
            card.grid(row=row, column=col, sticky="nsew", padx=6, pady=6)
            ctk.CTkLabel(card, text=title, font=self.f_small, text_color=MUTED, anchor="w").pack(
                fill="x", padx=16, pady=(12, 0))
            value = ctk.CTkLabel(card, text="…", font=self.f_big, text_color=TEXT, anchor="w")
            value.pack(fill="x", padx=16, pady=(0, 0))
            sub = ctk.CTkLabel(card, text="", font=self.f_small, text_color=MUTED, anchor="w",
                               justify="left", wraplength=300)
            sub.pack(fill="x", padx=16, pady=(0, 12))
            return value, sub

        self.dash["ver"] = dash_card(0, 0, "📦 Версия")
        self.dash["git"] = dash_card(1, 0, "🌿 Git")
        self.dash["work"] = dash_card(2, 0, "📝 Рабочая копия")
        self.dash["backups"] = dash_card(0, 1, "💾 Бэкапы")
        self.dash["supabase"] = dash_card(1, 1, "🔐 Supabase")
        self.dash["server"] = dash_card(2, 1, "🖥 Локальный сервер")

        quick = self._card(page, "Быстрые действия")
        quick.pack(fill="x", padx=26, pady=8)
        grid = ctk.CTkFrame(quick, fg_color="transparent")
        grid.pack(fill="x", padx=18, pady=(10, 14))
        for c in range(3):
            grid.grid_columnconfigure(c, weight=1, uniform="quick")
        items = [
            ("🔄  Обновить всё", self.refresh_all_views, "secondary"),
            ("🩺  Проверить проект", self._run_project_check, "secondary"),
            ("💾  К бэкапу", lambda: self.switch_page("backups"), "secondary"),
            ("🚀  К релизу", lambda: self.switch_page("release"), "primary"),
            ("📂  Папка проекта", lambda: self._open_path(ROOT), "secondary"),
            ("🌐  GitHub Pages", lambda: self._open_url(GITHUB_PAGES), "secondary"),
        ]
        for idx, (text, cmd, kind) in enumerate(items):
            btn = self._btn(grid, text, cmd, kind, height=38)
            btn.grid(row=idx // 3, column=idx % 3, sticky="ew", padx=5, pady=4)

        info = self._card(page, "Что внутри")
        info.pack(fill="x", padx=26, pady=(4, 24))
        features = (
            "• Бэкапы — ZIP с меткой, описанием .txt и автоочисткой 7 / 30 / 365 дней / вечно.\n"
            "• Менеджер архивов — список, восстановление в выбранную папку, удаление, предпросмотр очистки.\n"
            "• Модерация — удаление сообщений по нику или слову, бан, «удалить всё, кроме…», поиск и статистика.\n"
            "• Git — статус, diff, коммит, push, ветки, история коммитов, откат файла, проверка JS.\n"
            "• Версии — фикс / минор / мажор в script.js, index.html и sw.js с проверкой синтаксиса и откатом.\n"
            "• Релиз — проверки → версия → бэкап → коммит → push одной командой (шаги можно отключать).\n"
            "• Локальный сайт — http-server из .scripts/node_modules без кэша, только 127.0.0.1."
        )
        ctk.CTkLabel(info, text=features, font=self.f_small, text_color=MUTED, anchor="w",
                     justify="left", wraplength=900).pack(fill="x", padx=18, pady=(6, 16))
        self._page_hooks["dashboard"] = self.refresh_dashboard

    def refresh_dashboard(self) -> None:
        # Версия
        try:
            version = read_app_version()
            label_match = re.search(r"const APP_VERSION_LABEL = '([^']+)'", read_text_exact(ROOT / "script.js"))
            label_text = label_match.group(1) if label_match else "?"
            try:
                cache_v = read_current_v()
            except FireCLIError:
                cache_v = "?"
            self.dash["ver"][0].configure(text=f"v{version}", text_color=TEXT)
            self.dash["ver"][1].configure(text=f"UI: v{label_text} · ?v={cache_v}")
        except FireCLIError as exc:
            self.dash["ver"][0].configure(text="—", text_color=ERR)
            self.dash["ver"][1].configure(text=str(exc)[:120])

        # Git (короткий кэш, чтобы переключение вкладок не ждало git при каждом клике)
        summary = self._get_git_summary(max_age=1.5)
        if summary["available"]:
            self.dash["git"][0].configure(text=summary["branch"], text_color=ACCENT_TEXT)
            remote = summary["remote"].replace("https://github.com/", "github:")
            self.dash["git"][1].configure(text=f"{summary['commit']} · {summary['status']}\n{remote}"[:120])
            count = len(summary["changes"])
            if count:
                self.dash["work"][0].configure(text=f"{count} изм.", text_color=WARN)
                first = ", ".join(f"{code} {path}" for code, path in summary["changes"][:3])
                self.dash["work"][1].configure(text=first + ("…" if count > 3 else ""))
            else:
                self.dash["work"][0].configure(text="чисто", text_color=OK)
                self.dash["work"][1].configure(text="Незакоммиченных изменений нет")
            if summary["upstream"]:
                self.dash["work"][1].configure(text=self.dash["work"][1].cget("text") + f" · ↑{summary['ahead']} ↓{summary['behind']}")
        else:
            self.dash["git"][0].configure(text="—", text_color=MUTED)
            self.dash["git"][1].configure(text=summary["status"])
            self.dash["work"][0].configure(text="—", text_color=MUTED)
            self.dash["work"][1].configure(text="")

        # Бэкапы
        folder = Path(self.cfg["backup_dir"])
        entries = list_backups(folder)
        if entries:
            total = sum(e.size for e in entries)
            dated = [e for e in entries if e.date is not None]
            last_text = dated[0].date_text if dated else "дата не распознана"
            self.dash["backups"][0].configure(text=f"{len(entries)} архив(ов)", text_color=TEXT)
            self.dash["backups"][1].configure(text=f"{fmt_bytes(total)} · последний: {last_text}")
        else:
            self.dash["backups"][0].configure(text="0", text_color=MUTED)
            self.dash["backups"][1].configure(text=f"Папка пуста или ещё не создана:\n{folder}")

        # Supabase
        if self.mod is not None:
            self.dash["supabase"][0].configure(text="service_role", text_color=OK)
            self.dash["supabase"][1].configure(text=f"Ключ загружен · проект {self.mod.ref} · {self.mod.key_format}")
        else:
            self.dash["supabase"][0].configure(text="нет ключа", text_color=ERR)
            self.dash["supabase"][1].configure(text="Проверьте .scripts/.env.local (вкладка «Модерация»)")

        # Сервер
        if self.server_proc is not None and self.server_proc.poll() is None:
            self.dash["server"][0].configure(text="работает", text_color=OK)
            self.dash["server"][1].configure(text=f"http://127.0.0.1:{self.server_port}")
        else:
            self.dash["server"][0].configure(text="выключен", text_color=MUTED)
            self.dash["server"][1].configure(text=f"Порт по умолчанию: {self.cfg['port']}")

    def refresh_all_views(self) -> None:
        self.refresh_git()
        self.refresh_dashboard()
        self.refresh_version()
        self.refresh_backups()
        self.rel_refresh_preview()
        self.log("🔄 Все данные обновлены.")

    def _run_project_check(self) -> None:
        self._ensure_workdirs()

        def work() -> dict:
            audit_result = run_audit(ROOT, notify=None)
            try:
                js_result = run_js_check(ROOT, notify=None)
            except FireCLIError as exc:
                js_result = {"ok": False, "checked": 0, "failures": [], "error": str(exc)}
            return {"audit": audit_result, "js": js_result}

        def done(result: dict) -> None:
            for line in result["audit"]["lines"]:
                self.log(line)
            js = result["js"]
            if js.get("error"):
                self.log(f"❌ JS: {js['error']}")
            elif js["ok"]:
                self.log(f"✅ JS: проверено {js['checked']} файлов, ошибок нет.")
            if result["audit"]["ok"] and js["ok"]:
                self.log("✅ Проверка проекта пройдена: аудит и JS без ошибок.")
            else:
                self.log("⚠️ Проверка проекта нашла проблемы — подробности выше.")

        self.run_async("Проверка проекта (аудит + JS)", work, on_done=done)

    def _ensure_workdirs(self) -> None:
        try:
            LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        except OSError:
            pass

    # ========================================================
    #  БЭКАПЫ
    # ========================================================

    def _build_backups(self, page: Any) -> None:
        self._page_header(page, "Бэкапы",
                          "ZIP-архивы проекта с метками и автоочисткой. Ниже — менеджер архивов: список, восстановление, удаление.")

        make = self._card(page, "Новый бэкап",
                          "Не попадают в архив: .git, node_modules, .env*, FireLand_Backups, папка назначения, журналы FireCLI, __pycache__.")
        make.pack(fill="x", padx=26, pady=(0, 8))
        ctk.CTkLabel(make, text="Папка назначения", font=self.f_small, text_color=MUTED,
                     anchor="w").pack(fill="x", padx=18, pady=(10, 2))
        dir_row = ctk.CTkFrame(make, fg_color="transparent")
        dir_row.pack(fill="x", padx=18, pady=(0, 8))
        self.bk_dir_var = ctk.StringVar(value=self.cfg["backup_dir"])
        self.bk_dir_entry = self._entry(dir_row, "", textvariable=self.bk_dir_var)
        self.bk_dir_entry.pack(side="left", fill="x", expand=True)
        self._btn(dir_row, "Обзор…", self._backup_browse, "secondary", width=100).pack(side="left", padx=(8, 0))
        self._btn(dir_row, "💾  Создать ZIP-бэкап", self._backup_create, "primary", width=220, height=36).pack(
            side="left", padx=(8, 0))

        opt_row = ctk.CTkFrame(make, fg_color="transparent")
        opt_row.pack(fill="x", padx=18, pady=(0, 6))
        ctk.CTkLabel(opt_row, text="Метка:", font=self.f_small, text_color=MUTED).pack(side="left")
        self.bk_label_var = ctk.StringVar()
        self._entry(opt_row, "например, before-refactor", textvariable=self.bk_label_var, width=320).pack(
            side="left", padx=(8, 18))
        self.bk_autoclean_var = ctk.BooleanVar(value=bool(self.cfg["cleanup"].get("enabled", True)))
        self._checkbox(opt_row, "Автоочистка после бэкапа", self.bk_autoclean_var).pack(side="left")

        self.bk_progress = ctk.CTkProgressBar(make, height=8, corner_radius=4, fg_color=PANEL2, progress_color=ACCENT)
        self.bk_progress.set(0)
        self.bk_progress.pack(fill="x", padx=18, pady=(8, 2))
        self.bk_progress_label = ctk.CTkLabel(make, text="Готов к запуску", font=self.f_tiny, text_color=MUTED, anchor="w")
        self.bk_progress_label.pack(fill="x", padx=18, pady=(0, 12))

        table_card = self._card(page, "Архивы в папке назначения")
        table_card.pack(fill="x", padx=26, pady=(0, 8))
        self.bk_summary_lbl = ctk.CTkLabel(table_card, text="", font=self.f_small, text_color=MUTED,
                                           anchor="w", justify="left", wraplength=880)
        self.bk_summary_lbl.pack(fill="x", padx=18, pady=(2, 2))
        tree_frame = self._make_tree(
            table_card,
            columns=("date", "size", "version", "label", "name"),
            headings={"date": "Дата и время", "size": "Размер", "version": "Версия", "label": "Метка", "name": "Файл"},
            widths={"date": 150, "size": 90, "version": 110, "label": 140, "name": 330},
            height=7, stretch_col="name",
        )
        tree_frame.pack(fill="x", padx=18, pady=(6, 2))
        self.bk_tree = tree_frame.tree  # type: ignore[attr-defined]
        self.bk_tree.bind("<Double-1>", lambda _e: self._backup_restore())

        btns = ctk.CTkFrame(table_card, fg_color="transparent")
        btns.pack(fill="x", padx=14, pady=(8, 14))
        for c in range(3):
            btns.grid_columnconfigure(c, weight=1, uniform="bkbtn")
        actions = [
            ("🔄  Обновить список", self.refresh_backups, "secondary"),
            ("📂  Открыть папку", self._backup_open_folder, "secondary"),
            ("📦  Восстановить выбранный…", self._backup_restore, "secondary"),
            ("🧹  Предпросмотр очистки", self._backup_cleanup_preview, "secondary"),
            ("🧹  Выполнить автоочистку", self._backup_cleanup_run, "secondary"),
            ("🗑  Удалить выбранный", self._backup_delete_selected, "danger"),
        ]
        for idx, (text, cmd, kind) in enumerate(actions):
            self._btn(btns, text, cmd, kind, height=36).grid(row=idx // 3, column=idx % 3, sticky="ew", padx=4, pady=4)
        ctk.CTkLabel(table_card, text="Двойной клик по строке — восстановить архив в выбранную папку. "
                                      "Автоочистка удаляет только архивы с распознанной датой в имени и трогает только .zip + его .txt.",
                     font=self.f_tiny, text_color=MUTED, anchor="w", justify="left", wraplength=880).pack(
            fill="x", padx=18, pady=(0, 12))
        self._page_hooks["backups"] = self.refresh_backups

    def _backup_folder(self) -> Path:
        text = self.bk_dir_var.get().strip() if hasattr(self, "bk_dir_var") else self.cfg["backup_dir"]
        if not text:
            text = self.cfg["backup_dir"]
        return Path(text).expanduser()

    def _backup_browse(self) -> None:
        current = self._backup_folder()
        initial = str(current) if current.exists() else str(ROOT)
        chosen = filedialog.askdirectory(parent=self, title="Папка для ZIP-бэкапов", initialdir=initial)
        if chosen:
            self.bk_dir_var.set(chosen)
            self._backup_remember_dir()

    def _backup_remember_dir(self) -> Optional[Path]:
        folder = self._backup_folder()
        try:
            resolved = folder.resolve()
        except OSError:
            resolved = folder
        if resolved == ROOT.resolve():
            self.log("❌ Папка бэкапов не может совпадать с корнем проекта.")
            return None
        if self.cfg.get("backup_dir") != str(folder):
            self.cfg["backup_dir"] = str(folder)
            try:
                save_config(self.cfg)
            except OSError as exc:
                self.log(f"⚠️ Не удалось сохранить настройки: {exc}")
        return folder

    def refresh_backups(self) -> None:
        if not hasattr(self, "bk_tree"):
            return
        folder = self._backup_folder()
        entries = list_backups(folder)
        self._backup_entries = {e.name: e for e in entries}
        self._backup_list = entries
        tree = self.bk_tree
        tree.delete(*tree.get_children())
        for e in entries:
            tree.insert("", "end", iid=e.name, values=(e.date_text, fmt_bytes(e.size),
                                                        f"v{e.version}" if e.version != "?" else "—",
                                                        e.label or "—", e.name))
        total = sum(e.size for e in entries)
        suffix = "" if folder.exists() else " · папка ещё не создана"
        self.bk_summary_lbl.configure(text=f"📁 {folder}  ·  архивов: {len(entries)}  ·  всего: {fmt_bytes(total)}{suffix}")
        self.bk_autoclean_var.set(bool(self.cfg["cleanup"].get("enabled", True)))

    def _backup_create(self) -> None:
        folder = self._backup_remember_dir()
        if folder is None:
            return
        label = self.bk_label_var.get().strip() or None
        autoclean = bool(self.bk_autoclean_var.get())
        cleanup_cfg = dict(self.cfg["cleanup"])
        self.bk_progress.set(0)
        self.bk_progress_label.configure(text="0% · собираю список файлов…")

        def work() -> dict:
            res = make_backup(root=ROOT, backup_dir=folder, label=label, notify=self.log,
                              progress=lambda fraction, name: self.ui_queue.put(("progress", fraction, name)))
            if autoclean and cleanup_cfg.get("enabled", True):
                res["cleanup"] = cleanup_backups(folder, cleanup_cfg, notify=self.log)
            return res

        def done(res: dict) -> None:
            self.ui_queue.put(("progress", 1.0, "готово"))
            self.bk_label_var.set("")
            self.refresh_backups()
            self.refresh_dashboard()

        def failed(_exc: Exception) -> None:
            self.bk_progress_label.configure(text="Ошибка — подробности в журнале")

        self.run_async("ZIP-бэкап", work, on_done=done, on_error=failed)

    def _selected_backup(self) -> Optional[BackupEntry]:
        selection = self.bk_tree.selection()
        if not selection:
            self.log("ℹ️ Сначала выберите архив в таблице.")
            return None
        entry = self._backup_entries.get(selection[0])
        if entry is None:
            self.log("ℹ️ Архив не найден в списке — обновите список.")
            return None
        return entry

    def _backup_open_folder(self) -> None:
        folder = self._backup_folder()
        if not folder.exists():
            self.log(f"ℹ️ Папка бэкапов ещё не создана: {folder}")
            return
        self._open_path(folder)

    def _backup_delete_selected(self) -> None:
        entry = self._selected_backup()
        if entry is None:
            return
        if not self.confirm(
            "Удалить архив?",
            f"Файл: {entry.name}\nРазмер: {fmt_bytes(entry.size)}\n\nАрхив и его .txt-описание будут удалены безвозвратно.",
            danger=True, confirm_text="Удалить архив",
        ):
            self.log("Отменено.")
            return

        def done(freed: int) -> None:
            self.log(f"🗑 Архив удалён: {entry.name} ({fmt_bytes(freed)})")
            self.refresh_backups()
            self.refresh_dashboard()

        self.run_async("Удаление архива", lambda: delete_backup_file(entry.path), on_done=done)

    def _backup_restore(self) -> None:
        entry = self._selected_backup()
        if entry is None:
            return
        chosen = filedialog.askdirectory(
            parent=self, title="Куда распаковать архив?", initialdir=str(ROOT.parent), mustexist=False,
        )
        if not chosen:
            return
        target = Path(chosen).expanduser().resolve()
        if target == ROOT.resolve():
            if not self.confirm(
                "Распаковать прямо в проект?",
                "Вы выбрали корень проекта FireLand. Файлы из архива перезапишут текущие файлы с теми же именами, "
                "а лишние файлы останутся. Это может сломать рабочую копию — лучше распаковать в отдельную папку.\n\n"
                "Точно продолжить?",
                danger=True, confirm_text="Распаковать в проект", phrase="ВОССТАНОВИТЬ",
            ):
                self.log("Отменено.")
                return
        elif target.exists() and any(target.iterdir()):
            if not self.confirm(
                "Папка не пуста",
                f"В папке {target} уже есть файлы. Совпадающие имена будут перезаписаны.\n\nПродолжить?",
                danger=True, confirm_text="Перезаписать и распаковать",
            ):
                self.log("Отменено.")
                return
        zip_path = entry.path

        def done(res: dict) -> None:
            self.log(f"📦 Восстановлено в: {res['target']} (файлов: {res['files']}, {fmt_bytes(res['bytes'])})")
            self.log("💡 Архив распакован в отдельную папку; рабочая копия проекта не изменялась (если вы не выбрали корень проекта).")

        self.run_async("Восстановление из архива", lambda: extract_backup(zip_path, target, notify=self.log), on_done=done)

    def _log_cleanup_plan(self, report: dict) -> None:
        planned = report.get("planned", [])
        if not planned:
            self.log(f"🧹 Автоочистка: удалять нечего (всего архивов: {report.get('total', 0)}, останется: {report.get('kept', 0)}).")
            return
        self.log(f"🧹 Будет удалено: {len(planned)} из {report.get('total', 0)} · освободится {fmt_bytes(report.get('planned_bytes', 0))}")
        for name in planned[:40]:
            self.log(f"   - {name}")
        if len(planned) > 40:
            self.log(f"   … и ещё {len(planned) - 40}")

    def _backup_cleanup_preview(self) -> None:
        folder = self._backup_folder()
        report = cleanup_backups(folder, self.cfg["cleanup"], dry_run=True, now=datetime.now())
        self._log_cleanup_plan(report)
        self.log("   Политика: все за последние {keep_all} дн. → по 1 в день до {daily} дн. → по 1 в неделю до {weekly} дн. → {monthly}.".format(
            keep_all=self.cfg["cleanup"]["keep_all_days"], daily=self.cfg["cleanup"]["keep_daily_days"],
            weekly=self.cfg["cleanup"]["keep_weekly_days"],
            monthly="по 1 в месяц вечно" if self.cfg["cleanup"]["keep_monthly_forever"] else "старше — удалять",
        ))

    def _backup_cleanup_run(self) -> None:
        folder = self._backup_folder()
        report = cleanup_backups(folder, self.cfg["cleanup"], dry_run=True, now=datetime.now())
        if not report["planned"]:
            self.log("🧹 Автоочистка: удалять нечего.")
            return
        if not self.confirm(
            "Выполнить автоочистку?",
            f"Будет удалено архивов: {len(report['planned'])} из {report['total']}\n"
            f"Освободится: {fmt_bytes(report['planned_bytes'])}\n\n"
            + "\n".join(f"• {name}" for name in report["planned"][:12])
            + ("\n…" if len(report["planned"]) > 12 else "")
            + "\n\nУдаление необратимо (вместе с .txt описаниями).",
            danger=True, confirm_text="Удалить по политике",
        ):
            self.log("Отменено.")
            return
        cleanup_cfg = dict(self.cfg["cleanup"])

        def done(result: dict) -> None:
            self.refresh_backups()
            self.refresh_dashboard()

        self.run_async("Автоочистка архивов", lambda: cleanup_backups(folder, cleanup_cfg, notify=self.log), on_done=done)

    # ========================================================
    #  МОДЕРАЦИЯ
    # ========================================================

    def _load_moderator(self) -> None:
        try:
            self.mod = SupabaseModerator.from_env(SCRIPTS_DIR)
            self.mod_error = ""
        except FireCLIError as exc:
            self.mod = None
            self.mod_error = str(exc)
        if hasattr(self, "mod_status_label"):
            if self.mod is not None:
                self.mod_status_label.configure(
                    text=f"🟢 Ключ загружен: service_role · проект {self.mod.ref} · формат {self.mod.key_format}",
                    text_color=OK)
            else:
                self.mod_status_label.configure(text="🔴 Ключ не загружен: " + self.mod_error, text_color=ERR)
        self._refresh_mod_buttons()

    def _refresh_mod_buttons(self) -> None:
        state = "normal" if self.mod is not None else "disabled"
        for btn in getattr(self, "_mod_buttons", []):
            try:
                btn.configure(state=state)
            except Exception:
                pass

    def _mod_reload_clicked(self) -> None:
        self._load_moderator()
        if self.mod is not None:
            self.log(f"🔑 Ключ перечитан: service_role · проект {self.mod.ref} · формат {self.mod.key_format} (ключ в журнал не пишется)")
        else:
            self.log("❌ " + self.mod_error)
        self.refresh_dashboard()

    def _ensure_mod(self) -> bool:
        if self.mod is not None:
            return True
        self.log("❌ Модерация недоступна: " + (self.mod_error or "ключ не загружен"))
        return False

    def _build_moderation(self, page: Any) -> None:
        self._mod_buttons: list[Any] = []
        self._page_header(page, "Модерация",
                          "Supabase REST API · ключ service_role обходит RLS. Удаление записей из базы необратимо.")
        key_card = self._card(page)
        key_card.pack(fill="x", padx=26, pady=(0, 8))
        self.mod_status_label = ctk.CTkLabel(key_card, text="…", font=self.f_body_bold, text_color=MUTED,
                                             anchor="w", justify="left", wraplength=820)
        self.mod_status_label.pack(fill="x", padx=18, pady=(14, 6))
        key_row = ctk.CTkFrame(key_card, fg_color="transparent")
        key_row.pack(fill="x", padx=18, pady=(2, 14))
        self._btn(key_row, "🔄  Перечитать .env.local", self._mod_reload_clicked, "secondary", height=34).pack(side="left")
        self._btn(key_row, "🔌  Проверить связь", self._mod_check_connection, "secondary", height=34).pack(side="left", padx=8)
        ctk.CTkLabel(key_row, text="Ключ берётся из .scripts/.env.local или переменной окружения SUPABASE_SERVICE_KEY. В журнал он не попадает.",
                     font=self.f_tiny, text_color=MUTED, anchor="w").pack(side="left", padx=10)

        def add_row(card: Any, var: Any, placeholder: str,
                    buttons: list[tuple[str, Callable[[], None], str, int]]) -> Any:
            row = ctk.CTkFrame(card, fg_color="transparent")
            row.pack(fill="x", padx=18, pady=(10, 14))
            entry = self._entry(row, placeholder, textvariable=var)
            entry.pack(side="left", fill="x", expand=True)
            for text, cmd, kind, width in buttons:
                btn = self._btn(row, text, cmd, kind, width=width, height=36)
                btn.pack(side="left", padx=(8, 0))
                self._mod_buttons.append(btn)
            return entry

        def section(num: str, title: str, desc: str) -> Any:
            card = self._card(page, f"{num} · {title}", desc)
            card.pack(fill="x", padx=26, pady=(0, 8))
            return card

        # 1. Удалить сообщения ника
        card = section("1", "Удалить сообщения ника",
                       "Удаляются все сообщения из chat_messages, где nickname совпадает точно. Реакции, комнаты и лидерборд не трогаются.")
        self.mod_nick_var = ctk.StringVar()
        add_row(card, self.mod_nick_var, "Ник (точно)", [("Удалить сообщения", self._mod_delete_by_nick, "danger", 220)])

        # 2. Удалить сообщения со словом
        card = section("2", "Удалить сообщения со словом",
                       "Поиск подстроки без учёта регистра (PostgREST ilike, шаблон *слово*). Сначала можно найти и посмотреть, что будет удалено.")
        self.mod_word_var = ctk.StringVar()
        add_row(card, self.mod_word_var, "Слово или фраза", [
            ("🔍 Найти", self._mod_find_by_word, "secondary", 105),
            ("Удалить найденное", self._mod_delete_by_word, "danger", 210),
        ])

        # 3. Бан
        card = section("3", "Забанить пользователя",
                       "Удаляет ВСЁ от ника: chat_messages, chat_reactions, rooms (author_nick), leaderboard. Нужно ввести ник для подтверждения.")
        self.mod_ban_var = ctk.StringVar()
        add_row(card, self.mod_ban_var, "Ник для бана", [("⛔  Забанить", self._mod_ban, "danger", 180)])

        # 4. Массовая чистка
        card = section("4", "Удалить всё, кроме списка ников",
                       "Оставляем только перечисленных через запятую — остальные удаляются из всех четырёх таблиц. Самая опасная операция.")
        self.mod_keep_var = ctk.StringVar()
        add_row(card, self.mod_keep_var, "ник1, ник2, ник3", [("Удалить всё, кроме…", self._mod_delete_all_except, "danger", 220)])

        # 5. Статистика и просмотр
        card = section("5", "Статистика и просмотр",
                       "Счётчики таблиц, уникальные ники чата, топ лидерборда и последние сообщения — только чтение, ничего не меняет.")
        row = ctk.CTkFrame(card, fg_color="transparent")
        row.pack(fill="x", padx=18, pady=(10, 14))
        for text, cmd, width in [
            ("📊  Статистика и топ", self._mod_stats, 200),
            ("🕒  Последние сообщения", self._mod_recent, 210),
        ]:
            btn = self._btn(row, text, cmd, "secondary", width=width, height=36)
            btn.pack(side="left", padx=(0, 8))
            self._mod_buttons.append(btn)

        warning = ctk.CTkLabel(page, text="⚠️ service_role обходит RLS и может удалить что угодно. "
                                          "Перед удалением FireCLI показывает количество строк, а для бана и массовой чистки требует ввести ник или слово УДАЛИТЬ. "
                                          "Резервную копию базы Supabase этот инструмент не делает.",
                               font=self.f_small, text_color=WARN, anchor="w", justify="left", wraplength=900)
        warning.pack(fill="x", padx=28, pady=(2, 24))
        self._page_hooks["moderation"] = self._mod_on_show
        self._load_moderator()

    def _mod_on_show(self) -> None:
        self._load_moderator()
        self.refresh_dashboard()

    # ---------- обработчики модерации ----------

    @staticmethod
    def _counts_text(counts: dict) -> str:
        if not counts:
            return "• (нет данных)"
        return "\n".join(f"• {label}: {'?' if value is None else value}" for label, value in counts.items())

    def _log_mod_result(self, result: dict) -> None:
        total = 0
        for label, count in result.items():
            self.log(f"   ✅ {label}: удалено {count}")
            total += int(count or 0)
        if total == 0:
            self.log("   ℹ️ Ничего не удалено — подходящих записей не нашлось.")
        else:
            self.log(f"   Итого удалено записей: {total}")

    def _mod_run_action(self, title: str, mod: SupabaseModerator, preview_fn: Callable[[SupabaseModerator], dict],
                        make_message: Callable[[dict], str], confirm_text: str,
                        action_fn: Callable[[SupabaseModerator], dict], phrase: Optional[str] = None) -> None:
        def after_counts(counts: dict) -> None:
            if not self.confirm(title, make_message(counts), danger=True, confirm_text=confirm_text, phrase=phrase):
                self.log("Отменено.")
                return

            def done(result: dict) -> None:
                self._log_mod_result(result)
                self.refresh_dashboard()

            self.run_async(title, lambda: action_fn(mod), on_done=done)

        self.run_async(f"{title}: подсчёт записей", lambda: preview_fn(mod), on_done=after_counts)

    def _mod_delete_by_nick(self) -> None:
        if not self._ensure_mod() or self.mod is None:
            return
        nick = self.mod_nick_var.get().strip()
        if not nick:
            self.log("ℹ️ Укажите ник в поле «1 · Удалить сообщения ника».")
            return
        mod = self.mod
        self._mod_run_action(
            "Удалить сообщения ника", mod,
            lambda m: m.preview_delete_by_nick(nick),
            lambda c: f"Ник: {nick}\n\nБудет удалено из chat_messages:\n{self._counts_text(c)}\n\nДействие необратимо.",
            "Удалить сообщения", lambda m: m.delete_by_nick(nick),
        )

    def _mod_find_by_word(self) -> None:
        if not self._ensure_mod() or self.mod is None:
            return
        word = self.mod_word_var.get().strip()
        if not word:
            self.log("ℹ️ Укажите слово в поле «2 · Удалить сообщения со словом».")
            return
        mod = self.mod

        def done(rows: list[dict]) -> None:
            if not rows:
                self.log(f"🔍 По слову «{word}» сообщений не найдено.")
                return
            self.log(f"🔍 Найдено сообщений (показаны первые {len(rows)}):")
            for row in rows:
                text = str(row.get("text", "")).replace("\r", " ").replace("\n", " ⏎ ")
                if len(text) > 160:
                    text = text[:157] + "…"
                created = str(row.get("created_at", ""))[:16].replace("T", " ")
                self.log(f"   [{created}] {row.get('nickname', '?')}: {text}")

        self.run_async(f"Поиск сообщений по слову «{word}»", lambda: mod.search_messages(word, 25), on_done=done)

    def _mod_delete_by_word(self) -> None:
        if not self._ensure_mod() or self.mod is None:
            return
        word = self.mod_word_var.get().strip()
        if not word:
            self.log("ℹ️ Укажите слово в поле «2 · Удалить сообщения со словом».")
            return
        mod = self.mod
        self._mod_run_action(
            "Удалить сообщения со словом", mod,
            lambda m: m.preview_delete_by_word(word),
            lambda c: f"Слово/фраза: «{word}»\n\nБудут удалены все сообщения, содержащие эту подстроку:\n{self._counts_text(c)}\n\nДействие необратимо.",
            "Удалить сообщения", lambda m: m.delete_by_word(word),
        )

    def _mod_ban(self) -> None:
        if not self._ensure_mod() or self.mod is None:
            return
        nick = self.mod_ban_var.get().strip()
        if not nick:
            self.log("ℹ️ Укажите ник в поле «3 · Забанить пользователя».")
            return
        mod = self.mod
        self._mod_run_action(
            "Забанить пользователя", mod,
            lambda m: m.preview_ban(nick),
            lambda c: f"Пользователь: {nick}\n\nБудет удалено из всех таблиц:\n{self._counts_text(c)}\n\n"
                      f"Это необратимо. Для подтверждения введите ник: {nick}",
            "Забанить", lambda m: m.ban(nick), phrase=nick,
        )

    def _mod_delete_all_except(self) -> None:
        if not self._ensure_mod() or self.mod is None:
            return
        keep = [part.strip() for part in self.mod_keep_var.get().split(",") if part.strip()]
        if not keep:
            self.log("❌ Список «кого оставить» пуст — массовое удаление отменено.")
            return
        mod = self.mod
        self._mod_run_action(
            "Удалить всё, кроме списка", mod,
            lambda m: m.preview_delete_all_except(keep),
            lambda c: "Будут удалены все записи, кроме ников:\n" + ", ".join(keep)
                      + f"\n\nБудет затронуто:\n{self._counts_text(c)}\n\n"
                      + "ЭТО МАССОВОЕ НЕОБРАТИМОЕ УДАЛЕНИЕ. Для подтверждения введите слово УДАЛИТЬ.",
            "Удалить всё, кроме", lambda m: m.delete_all_except(keep), phrase="УДАЛИТЬ",
        )

    def _mod_stats(self) -> None:
        if not self._ensure_mod() or self.mod is None:
            return
        mod = self.mod

        def done(stats: dict) -> None:
            self.log("📊 Статистика базы:")
            counts = stats.get("counts", {})
            for label in ("Сообщения", "Реакции", "Комнаты", "Лидерборд"):
                self.log(f"   {label}: {'?' if counts.get(label) is None else counts[label]}")
            for key, value in counts.items():
                if key.endswith("(ошибка)"):
                    self.log(f"   ⚠️ {key}: {value}")
            nicks = stats.get("nicks", [])
            self.log(f"👥 Уникальные ники в чате ({len(nicks)}):")
            if nicks:
                shown = ", ".join(nicks[:80])
                self.log("   " + shown + (f" … и ещё {len(nicks) - 80}" if len(nicks) > 80 else ""))
            else:
                self.log("   (пусто)")
            board = stats.get("leaderboard", [])
            self.log(f"🏆 Лидерборд ({len(board)} игроков, топ-15):")
            for row in board[:15]:
                self.log(f"   • {row.get('nickname', '?')} — Lvl {row.get('level', '?')}, {row.get('total_xp', '?')} XP")
            if not board:
                self.log("   (пусто)")

        self.run_async("Статистика Supabase", lambda: mod.stats(), on_done=done)

    def _mod_recent(self) -> None:
        if not self._ensure_mod() or self.mod is None:
            return
        mod = self.mod

        def done(rows: list[dict]) -> None:
            if not rows:
                self.log("🕒 Сообщений в чате нет.")
                return
            self.log(f"🕒 Последние сообщения ({len(rows)}):")
            for row in reversed(rows):
                text = str(row.get("text", "")).replace("\r", " ").replace("\n", " ⏎ ")
                if len(text) > 160:
                    text = text[:157] + "…"
                created = str(row.get("created_at", ""))[:16].replace("T", " ")
                room = row.get("room", "")
                room_part = f" [{room}]" if room else ""
                self.log(f"   [{created}]{room_part} {row.get('nickname', '?')}: {text}")

        self.run_async("Последние сообщения", lambda: mod.recent_messages(25), on_done=done)

    def _mod_check_connection(self) -> None:
        if not self._ensure_mod() or self.mod is None:
            return
        mod = self.mod

        def done(count: Optional[int]) -> None:
            self.log(f"✅ Связь с Supabase есть. Сообщений в chat_messages: {'?' if count is None else count}")
            self.refresh_dashboard()

        self.run_async("Проверка связи с Supabase", lambda: mod.count_rows("chat_messages"), on_done=done)

    # ========================================================
    #  GIT / PUSH
    # ========================================================

    def _build_git(self, page: Any) -> None:
        self._page_header(page, "Git / Push",
                          "Статус, diff, коммит и отправка в origin. Ниже — ветки, история коммитов, откат файла и проверка JS.")

        status_card = self._card(page)
        status_card.pack(fill="x", padx=26, pady=(0, 8))
        top = ctk.CTkFrame(status_card, fg_color="transparent")
        top.pack(fill="x", padx=18, pady=(12, 2))
        self.git_branch_lbl = ctk.CTkLabel(top, text="🌿 —", font=self.f_h2, text_color=ACCENT_TEXT, anchor="w")
        self.git_branch_lbl.pack(side="left")
        self._btn(top, "🔄  Обновить", self.refresh_git, "secondary", width=124, height=34).pack(side="right")
        self.git_info_lbl = ctk.CTkLabel(status_card, text="", font=self.f_small, text_color=MUTED,
                                         anchor="w", justify="left", wraplength=860)
        self.git_info_lbl.pack(fill="x", padx=18, pady=(2, 0))
        self.git_remote_lbl = ctk.CTkLabel(status_card, text="", font=self.f_small, text_color=MUTED,
                                           anchor="w", justify="left", wraplength=860)
        self.git_remote_lbl.pack(fill="x", padx=18, pady=(0, 8))

        branch_row = ctk.CTkFrame(status_card, fg_color="transparent")
        branch_row.pack(fill="x", padx=18, pady=(4, 14))
        ctk.CTkLabel(branch_row, text="Ветка:", font=self.f_small, text_color=MUTED).pack(side="left", padx=(0, 6))
        self.branch_var = ctk.StringVar(value="")
        self.branch_box = ctk.CTkComboBox(
            branch_row, variable=self.branch_var, values=[], width=220, height=34, font=self.f_body,
            fg_color=PANEL2, border_color=BORDER, button_color=PANEL3, button_hover_color=BORDER,
            dropdown_fg_color=PANEL, dropdown_hover_color=PANEL2, dropdown_text_color=TEXT,
            text_color=TEXT, corner_radius=9, border_width=1, state="readonly",
        )
        self.branch_box.pack(side="left")
        self._btn(branch_row, "Переключиться", self._git_switch_selected, "secondary", width=140, height=34).pack(
            side="left", padx=(8, 0))
        self._btn(branch_row, "➕  Новая ветка", self._git_new_branch, "secondary", width=150, height=34).pack(
            side="left", padx=(8, 0))
        self._btn(branch_row, "📜  История коммитов", self._git_history, "secondary", width=185, height=34).pack(
            side="left", padx=(8, 0))

        changes_card = self._card(page, "Изменённые файлы",
                                  "Список из git status. Коды: M — изменён, A — добавлен, D — удалён, ?? — новый файл, R — переименован.")
        changes_card.pack(fill="x", padx=26, pady=(0, 8))
        tree_frame = self._make_tree(
            changes_card, columns=("st", "file"), headings={"st": "Код", "file": "Файл"},
            widths={"st": 70, "file": 760}, height=6, stretch_col="file",
        )
        tree_frame.pack(fill="x", padx=18, pady=(8, 2))
        self.git_tree = tree_frame.tree  # type: ignore[attr-defined]
        self.git_tree.bind("<Double-1>", lambda _e: self._git_show_diff())
        row = ctk.CTkFrame(changes_card, fg_color="transparent")
        row.pack(fill="x", padx=18, pady=(8, 14))
        self._btn(row, "👁  Показать diff", self._git_show_diff, "secondary", width=170, height=36).pack(side="left")
        self._btn(row, "↩  Откатить выбранный файл", self._git_rollback_selected, "danger", width=250, height=36).pack(
            side="left", padx=(8, 0))
        ctk.CTkLabel(row, text="Откат возвращает файл к HEAD и безвозвратно удаляет правки в нём.",
                     font=self.f_tiny, text_color=MUTED).pack(side="left", padx=12)

        commit_card = self._card(page, "Коммит и отправка",
                                 "«Закоммитить и отправить» = git add -A → git commit → git push. Если ветка новая, push сам настроит upstream (git push -u origin HEAD).")
        commit_card.pack(fill="x", padx=26, pady=(0, 8))
        ctk.CTkLabel(commit_card, text="Сообщение коммита", font=self.f_small, text_color=MUTED,
                     anchor="w").pack(fill="x", padx=18, pady=(8, 2))
        self.git_msg_var = ctk.StringVar()
        self._entry(commit_card, "v27.15.1: что изменилось (без префикса — он добавится сам)", textvariable=self.git_msg_var).pack(
            fill="x", padx=18, pady=(0, 8))
        opt = ctk.CTkFrame(commit_card, fg_color="transparent")
        opt.pack(fill="x", padx=18, pady=(0, 6))
        self.git_prefix_var = ctk.BooleanVar(value=True)
        self._checkbox(opt, "Добавлять префикс версии (vX.Y.Z: …)", self.git_prefix_var).pack(side="left", padx=(0, 18))
        self.git_jscheck_var = ctk.BooleanVar(value=True)
        self._checkbox(opt, "Проверять JS (node --check) перед коммитом", self.git_jscheck_var).pack(side="left")

        btns = ctk.CTkFrame(commit_card, fg_color="transparent")
        btns.pack(fill="x", padx=14, pady=(6, 14))
        for c in range(3):
            btns.grid_columnconfigure(c, weight=1, uniform="gitbtn")
        self._btn(btns, "📝  Закоммитить", lambda: self._git_commit(push_after=False), "secondary", height=38).grid(
            row=0, column=0, sticky="ew", padx=4, pady=4)
        self._btn(btns, "☁  Только push", self._git_push_only, "secondary", height=38).grid(
            row=0, column=1, sticky="ew", padx=4, pady=4)
        self._btn(btns, "🚀  Закоммитить и отправить", lambda: self._git_commit(push_after=True), "primary", height=38).grid(
            row=0, column=2, sticky="ew", padx=4, pady=4)

        ctk.CTkLabel(page, text="Первый push новой ветки может занять несколько секунд. GitHub Pages обновится через 1–2 минуты "
                                f"после отправки: {GITHUB_PAGES}",
                     font=self.f_tiny, text_color=MUTED, anchor="w", justify="left", wraplength=900).pack(
            fill="x", padx=28, pady=(0, 24))
        self._page_hooks["git"] = self.refresh_git

    def _get_git_summary(self, max_age: float = 0.0) -> dict:
        now = time.monotonic()
        if max_age > 0 and self._last_git is not None and (now - self._last_git_time) <= max_age:
            return self._last_git
        summary = git_summary(ROOT)
        self._last_git = summary
        self._last_git_time = now
        return summary

    def refresh_git(self) -> None:
        summary = self._get_git_summary(max_age=0.0)
        if not hasattr(self, "git_tree"):
            return
        if not summary["available"]:
            self.git_branch_lbl.configure(text="🌿 —")
            self.git_info_lbl.configure(text=f"Git недоступен: {summary['status']}")
            self.git_remote_lbl.configure(text="")
            self.git_tree.delete(*self.git_tree.get_children())
            self._git_rows = []
            return
        self.git_branch_lbl.configure(text=f"🌿 {summary['branch']}")
        info = [f"Коммит: {summary['commit']} · {summary['head_subject'][:110]}",
                f"Статус: {summary['status']} · изменённых файлов: {len(summary['changes'])}"]
        if summary["upstream"]:
            info.append(f"Upstream: {summary['upstream']} · впереди: {summary['ahead']} · отстаём: {summary['behind']}")
        else:
            info.append("Upstream не настроен — первый push создаст его автоматически.")
        self.git_info_lbl.configure(text="\n".join(info))
        self.git_remote_lbl.configure(text=f"Remote origin: {summary['remote']}")
        try:
            branches, current = git_branches(ROOT)
        except FireCLIError:
            branches, current = [summary["branch"]], summary["branch"]
        if current and current not in branches:
            branches.append(current)
        self.branch_box.configure(values=branches)
        self.branch_var.set(current or summary["branch"])
        self._git_rows = list(summary["changes"])
        self.git_tree.delete(*self.git_tree.get_children())
        for idx, (code, path) in enumerate(self._git_rows):
            self.git_tree.insert("", "end", iid=str(idx), values=(code, path))

    def _git_show_diff(self) -> None:
        try:
            text = git_diff(ROOT)
        except Exception as exc:
            self.log(f"❌ Не удалось получить diff: {exc}")
            return
        if not text.strip():
            self.log("ℹ️ Diff пуст — незакоммиченных изменений нет.")
            return
        self.show_text_dialog("Diff рабочей копии (git diff)", text)

    def _git_rollback_selected(self) -> None:
        selection = self.git_tree.selection()
        if not selection:
            self.log("ℹ️ Сначала выберите файл в таблице изменённых файлов.")
            return
        try:
            code, path = self._git_rows[int(selection[0])]
        except (ValueError, IndexError):
            self.log("ℹ️ Список файлов устарел — нажмите «Обновить».")
            return
        if code == "??":
            self.log(f"ℹ️ Файл «{path}» ещё не отслеживается git — git restore его не удалит. Удалите его вручную, если он не нужен.")
            return
        if not self.confirm(
            "Откатить файл к HEAD?",
            f"Файл: {path}\nКод изменения: {code}\n\nВсе правки в этом файле будут безвозвратно потеряны. "
            "Файл вернётся к состоянию последнего коммита.",
            danger=True, confirm_text="Откатить файл",
        ):
            self.log("Отменено.")
            return

        def done(message: str) -> None:
            self.log(f"↩️ {message}")
            self.refresh_git()
            self.refresh_dashboard()

        def failed(_exc: Exception) -> None:
            self.refresh_git()

        self.run_async("Откат файла", lambda: git_restore_file(ROOT, path), on_done=done, on_error=failed)

    def _git_switch_selected(self) -> None:
        name = self.branch_var.get().strip()
        if not name:
            self.log("ℹ️ Выберите ветку.")
            return
        if self._last_git and name == self._last_git.get("branch"):
            self.log(f"ℹ️ Ветка «{name}» уже текущая.")
            return
        if not self.confirm("Переключить ветку?",
                            f"git switch {name}\n\nНезакоммиченные изменения могут перенестись в новую ветку "
                            "или помешать переключению — git сам сообщит об этом.", confirm_text="Переключиться"):
            return

        def done(message: str) -> None:
            self.log(f"🌿 {message}")
            self.refresh_git()
            self.refresh_dashboard()

        def failed(_exc: Exception) -> None:
            self.refresh_git()

        self.run_async(f"Переключение на ветку {name}", lambda: git_switch_branch(ROOT, name, create=False),
                       on_done=done, on_error=failed)

    def _git_new_branch(self) -> None:
        name = self.ask_text("Новая ветка", "Имя новой ветки (латиница, без пробелов). Она будет создана от текущего HEAD и станет текущей.",
                             initial="", ok_text="Создать ветку")
        if not name:
            return

        def done(message: str) -> None:
            self.log(f"🌿 {message}")
            self.refresh_git()
            self.refresh_dashboard()

        def failed(_exc: Exception) -> None:
            self.refresh_git()

        self.run_async(f"Создание ветки {name}", lambda: git_switch_branch(ROOT, name, create=True),
                       on_done=done, on_error=failed)

    def _git_history(self) -> None:
        try:
            commits = git_log(ROOT, 60)
        except FireCLIError as exc:
            self.log(f"❌ {exc}")
            return
        dlg = ctk.CTkToplevel(self, fg_color=BG)
        dlg.title("История коммитов — FireCLI")
        dlg.transient(self)
        ctk.CTkLabel(dlg, text="📜 Последние коммиты", font=self.f_h2, text_color=TEXT, anchor="w").pack(
            fill="x", padx=16, pady=(14, 6))
        frame = self._make_tree(
            dlg, columns=("hash", "date", "author", "subject"),
            headings={"hash": "Хэш", "date": "Дата", "author": "Автор", "subject": "Сообщение"},
            widths={"hash": 80, "date": 135, "author": 130, "subject": 560}, height=17, stretch_col="subject",
        )
        frame.pack(fill="both", expand=True, padx=14, pady=(0, 8))
        tree = frame.tree  # type: ignore[attr-defined]
        for idx, c in enumerate(commits):
            tree.insert("", "end", iid=str(idx), values=(c["hash"], c["date"], c["author"], c["subject"]))
        if not commits:
            tree.insert("", "end", values=("—", "—", "—", "Коммитов пока нет"))
        self._btn(dlg, "Закрыть", dlg.destroy, "secondary", width=120).pack(anchor="e", padx=14, pady=(0, 12))
        dlg.bind("<Escape>", lambda _e: dlg.destroy())
        self._place_dialog(dlg, 1020, 650)
        dlg.after(30, dlg.focus_force)

    def _git_push_only(self) -> None:
        if not self.confirm("Отправить коммиты в origin?",
                            "git push — отправит текущую ветку в удалённый репозиторий. "
                            "Если upstream не настроен, будет выполнен git push -u origin HEAD.",
                            confirm_text="Выполнить push"):
            self.log("Отменено.")
            return

        def done(res: dict) -> None:
            self.log("☁ Push выполнен.")
            if res.get("output"):
                self.log("   " + res["output"].replace("\n", "\n   "))
            self.log(f"🌐 GitHub Pages обновится через 1–2 минуты: {GITHUB_PAGES}")
            self.refresh_git()
            self.refresh_dashboard()

        def failed(_exc: Exception) -> None:
            self.refresh_git()

        self.run_async("git push", lambda: git_push(ROOT), on_done=done, on_error=failed)

    def _git_commit(self, push_after: bool) -> None:
        raw_message = self.git_msg_var.get().strip()
        if not raw_message:
            self.log("ℹ️ Введите сообщение коммита в поле «Сообщение коммита».")
            return
        try:
            version = read_app_version()
        except FireCLIError:
            version = "?"
        message = raw_message
        if self.git_prefix_var.get() and not re.match(r"^v\d+\.\d+", message):
            message = f"v{version}: {raw_message}"
        check_js = bool(self.git_jscheck_var.get())
        count = len(self._git_rows)
        summary_text = (f"Сообщение коммита:\n{message}\n\nИзменённых файлов: {count}\n"
                        f"Проверка JS перед коммитом: {'да' if check_js else 'нет'}\n"
                        f"После коммита: {'git push в origin' if push_after else 'ничего (только локальный коммит)'}")
        if not self.confirm("Закоммитить и отправить?" if push_after else "Закоммитить изменения?",
                            summary_text, confirm_text="Закоммитить и отправить" if push_after else "Закоммитить"):
            self.log("Отменено.")
            return

        def work() -> dict:
            if check_js:
                js = run_js_check(ROOT, notify=None)
                if not js["ok"]:
                    for rel, err in js["failures"]:
                        self.log(f"   ❌ {rel}: {err}")
                    raise FireCLIError(f"Проверка JS не пройдена: ошибок {len(js['failures'])} из {js['checked']}. Коммит отменён.")
                self.log(f"✅ JS: проверено {js['checked']} файлов, ошибок нет.")
            result = git_commit_all(ROOT, message, push=False)
            self.log(f"📝 Коммит {result['hash']} создан: {message}")
            if result.get("output"):
                self.log("   " + result["output"].replace("\n", "\n   "))
            if push_after:
                try:
                    push_res = git_push(ROOT)
                except FireCLIError as exc:
                    raise FireCLIError(f"Коммит {result['hash']} уже создан, но {exc}") from None
                result["push"] = push_res
                result["pushed"] = True
            return result

        def done(result: dict) -> None:
            if result.get("pushed"):
                self.log("☁ Push выполнен.")
                output = result.get("push", {}).get("output", "")
                if output:
                    self.log("   " + output.replace("\n", "\n   "))
                self.log(f"🌐 GitHub Pages обновится через 1–2 минуты: {GITHUB_PAGES}")
            self.git_msg_var.set("")
            self.refresh_git()
            self.refresh_dashboard()
            self.refresh_version()

        def failed(_exc: Exception) -> None:
            # Коммит мог успеть создаться до ошибки push — обновляем состояние.
            self.refresh_git()
            self.refresh_dashboard()

        self.run_async("Коммит и push" if push_after else "Коммит", work, on_done=done, on_error=failed)

    # ========================================================
    #  ВЕРСИИ
    # ========================================================

    VER_KINDS = {"Фикс": "f", "Минор": "n", "Мажор": "m"}

    def _build_versions(self, page: Any) -> None:
        self._page_header(page, "Версии",
                          "Фикс / минор / мажор для FireLand: APP_VERSION, UI-метка, ?v= для сброса кэша и CACHE_NAME в service worker.")

        cur = self._card(page)
        cur.pack(fill="x", padx=26, pady=(0, 8))
        ctk.CTkLabel(cur, text="Текущая версия", font=self.f_small, text_color=MUTED, anchor="w").pack(
            fill="x", padx=18, pady=(12, 0))
        self.ver_current_lbl = ctk.CTkLabel(cur, text="…", font=self.f_big, text_color=TEXT, anchor="w")
        self.ver_current_lbl.pack(fill="x", padx=18, pady=(0, 0))
        self.ver_current_sub = ctk.CTkLabel(cur, text="", font=self.f_small, text_color=MUTED,
                                            anchor="w", justify="left", wraplength=860)
        self.ver_current_sub.pack(fill="x", padx=18, pady=(0, 14))

        card = self._card(page, "Повысить версию",
                          "Обновляются три файла: script.js (APP_VERSION, APP_VERSION_LABEL), index.html (appVersion и все ?v=) "
                          "и sw.js (CACHE_NAME, CACHE_VERSION, все ?v=).")
        card.pack(fill="x", padx=26, pady=(0, 8))
        row = ctk.CTkFrame(card, fg_color="transparent")
        row.pack(fill="x", padx=18, pady=(10, 2))
        ctk.CTkLabel(row, text="Тип обновления:", font=self.f_small, text_color=MUTED).pack(side="left", padx=(0, 10))
        self.ver_kind_var = ctk.StringVar(value="Фикс")
        self._segmented(row, ["Фикс", "Минор", "Мажор"], self.ver_kind_var,
                        command=lambda _value: self._update_version_preview(), width=300).pack(side="left")
        self.ver_preview_lbl = ctk.CTkLabel(card, text="", font=self.f_h2, text_color=ACCENT_TEXT,
                                            anchor="w", justify="left", wraplength=860)
        self.ver_preview_lbl.pack(fill="x", padx=18, pady=(10, 4))
        ctk.CTkLabel(card,
                     text="Безопасность: структура всех трёх файлов проверяется до записи; script.js и sw.js прогоняются через node --check. "
                          "Если что-то не совпало или синтаксис сломан — не меняется ничего. Если ошибка случится при записи — файлы откатятся к исходным.",
                     font=self.f_small, text_color=MUTED, anchor="w", justify="left", wraplength=860).pack(
            fill="x", padx=18, pady=(0, 10))
        btn_row = ctk.CTkFrame(card, fg_color="transparent")
        btn_row.pack(fill="x", padx=18, pady=(0, 14))
        self._btn(btn_row, "🔄  Обновить", self.refresh_version, "secondary", width=130, height=38).pack(side="left")
        self._btn(btn_row, "📦  Применить версию", self._apply_version, "primary", width=220, height=38).pack(
            side="left", padx=(8, 0))
        ctk.CTkLabel(btn_row, text="После повышения: бэкап → коммит → push (вкладка «Релиз» или «Git / Push»).",
                     font=self.f_tiny, text_color=MUTED, anchor="w").pack(side="left", padx=12)

        info = self._card(page, "Куда что пишется")
        info.pack(fill="x", padx=26, pady=(0, 24))
        ctk.CTkLabel(info, text="script.js → APP_VERSION = '27.15.1' и APP_VERSION_LABEL = '27.15:1'\n"
                                "index.html → <span id=\"appVersion\">v27.15:1</span>, style.css?v=100 → ?v=101, все скрипты ?v=100 → ?v=101\n"
                                "sw.js → CACHE_NAME = 'fireland-v27.15.1', CACHE_VERSION = '27.15.1', все ?v= → 101",
                     font=self.f_mono_small, text_color="#d8cec5", anchor="w", justify="left").pack(
            fill="x", padx=18, pady=(6, 14))
        self._page_hooks["versions"] = self.refresh_version

    def _version_kind(self) -> str:
        return self.VER_KINDS.get(self.ver_kind_var.get(), "f")

    def _update_version_preview(self) -> None:
        if not hasattr(self, "ver_preview_lbl"):
            return
        try:
            plan = preview_bump(ROOT, self._current_version_kind())
            self.ver_preview_lbl.configure(
                text=f"Станет: {plan.current} → {plan.new_version}   ·   UI: v{plan.new_label}   ·   ?v: {plan.old_v} → {plan.new_v}",
                text_color=ACCENT_TEXT)
        except FireCLIError as exc:
            self.ver_preview_lbl.configure(text=f"—  {exc}", text_color=ERR)

    def _current_version_kind(self) -> str:
        var = getattr(self, "ver_kind_var", None)
        if var is None:
            return "f"
        return self.VER_KINDS.get(var.get(), "f")

    def refresh_version(self) -> None:
        if not hasattr(self, "ver_current_lbl"):
            return
        try:
            version = read_app_version()
            label_match = re.search(r"const APP_VERSION_LABEL = '([^']+)'", read_text_exact(ROOT / "script.js"))
            label = label_match.group(1) if label_match else "?"
            try:
                cache_v = read_current_v()
                cache_text = f"?v={cache_v}"
            except FireCLIError:
                cache_text = "?v=?"
            sw_match = re.search(r"const CACHE_NAME = '([^']+)'", read_text_exact(ROOT / "sw.js"))
            sw_text = sw_match.group(1) if sw_match else "?"
            self.ver_current_lbl.configure(text=f"v{version}", text_color=TEXT)
            self.ver_current_sub.configure(text=f"UI: v{label}  ·  {cache_text}  ·  SW: {sw_text}")
        except (FireCLIError, OSError) as exc:
            self.ver_current_lbl.configure(text="—", text_color=ERR)
            self.ver_current_sub.configure(text=str(exc)[:200])
        self._update_version_preview()

    def _apply_version(self) -> None:
        kind = self._current_version_kind()
        try:
            plan = preview_bump(ROOT, kind)
        except FireCLIError as exc:
            self.log(f"❌ {exc}")
            return
        if not self.confirm(
            f"Применить версию v{plan.new_label}?",
            f"Тип: {plan.kind_title}\n{plan.current} → {plan.new_version}\n"
            f"UI-метка: v{plan.new_label}\n?v=: {plan.old_v} → {plan.new_v}\n\n"
            "Будут изменены script.js, index.html и sw.js. Файлы затем остаются незакоммиченными — "
            "их нужно закоммитить и отправить (или запустить «Релиз»).",
            confirm_text="Применить версию",
        ):
            self.log("Отменено.")
            return

        def done(result: dict) -> None:
            self.log(f"✅ Версия обновлена: v{result['preview'].new_label}. Файлы script.js, index.html, sw.js изменены.")
            self.refresh_version()
            self.refresh_git()
            self.refresh_dashboard()

        def failed(_exc: Exception) -> None:
            self.refresh_version()
            self.refresh_git()
            self.refresh_dashboard()

        self.run_async("Повышение версии", lambda: bump_version(ROOT, kind, notify=self.log), on_done=done, on_error=failed)

    # ========================================================
    #  РЕЛИЗ
    # ========================================================

    def _build_release(self, page: Any) -> None:
        self._page_header(page, "Релиз",
                          "Одна кнопка: проверки → повышение версии → ZIP-бэкап → коммит → push. Шаги можно отключать, но порядок фиксирован.")
        card = self._card(page, "Параметры релиза")
        card.pack(fill="x", padx=26, pady=(0, 8))
        row = ctk.CTkFrame(card, fg_color="transparent")
        row.pack(fill="x", padx=18, pady=(10, 2))
        ctk.CTkLabel(row, text="Тип версии:", font=self.f_small, text_color=MUTED).pack(side="left", padx=(0, 10))
        self.rel_kind_var = ctk.StringVar(value="Фикс")
        self._segmented(row, ["Фикс", "Минор", "Мажор"], self.rel_kind_var,
                        command=lambda _value: self.rel_refresh_preview(), width=300).pack(side="left")
        self.rel_preview_lbl = ctk.CTkLabel(card, text="", font=self.f_h2, text_color=ACCENT_TEXT,
                                            anchor="w", justify="left", wraplength=860)
        self.rel_preview_lbl.pack(fill="x", padx=18, pady=(10, 4))

        ctk.CTkLabel(card, text="Что нового? (попадёт в сообщение коммита «vX.Y.Z: …»)", font=self.f_small,
                     text_color=MUTED, anchor="w").pack(fill="x", padx=18, pady=(4, 2))
        self.rel_changelog_var = ctk.StringVar()
        self._entry(card, "Например: добавлена новая игра, исправлены баги лаунчера", textvariable=self.rel_changelog_var).pack(
            fill="x", padx=18, pady=(0, 8))
        row2 = ctk.CTkFrame(card, fg_color="transparent")
        row2.pack(fill="x", padx=18, pady=(0, 8))
        ctk.CTkLabel(row2, text="Метка бэкапа:", font=self.f_small, text_color=MUTED).pack(side="left", padx=(0, 8))
        self.rel_label_var = ctk.StringVar(value="release")
        self._entry(row2, "release", textvariable=self.rel_label_var, width=240).pack(side="left")

        checks = ctk.CTkFrame(card, fg_color="transparent")
        checks.pack(fill="x", padx=18, pady=(2, 6))
        self.rel_checks_var = ctk.BooleanVar(value=True)
        self.rel_backup_var = ctk.BooleanVar(value=True)
        self.rel_push_var = ctk.BooleanVar(value=True)
        self._checkbox(checks, "🩺  Проверки JS и аудита до изменений", self.rel_checks_var).pack(anchor="w", pady=3)
        self._checkbox(checks, "💾  Сделать ZIP-бэкап (с автоочисткой)", self.rel_backup_var).pack(anchor="w", pady=3)
        self._checkbox(checks, "⬆  Закоммитить изменения и сделать push в origin", self.rel_push_var).pack(anchor="w", pady=3)

        self.rel_progress = ctk.CTkProgressBar(card, height=8, corner_radius=4, fg_color=PANEL2, progress_color=ACCENT)
        self.rel_progress.set(0)
        self.rel_progress.pack(fill="x", padx=18, pady=(10, 2))
        self.rel_status_lbl = ctk.CTkLabel(card, text="Готов к запуску", font=self.f_tiny, text_color=MUTED, anchor="w")
        self.rel_status_lbl.pack(fill="x", padx=18, pady=(0, 8))

        btn_row = ctk.CTkFrame(card, fg_color="transparent")
        btn_row.pack(fill="x", padx=18, pady=(0, 14))
        self._btn(btn_row, "🚀  Выполнить релиз", self._run_release, "primary", width=260, height=42).pack(side="left")
        self._btn(btn_row, "🩺  Только проверки", self._run_project_check, "secondary", width=180, height=40).pack(
            side="left", padx=(8, 0))
        ctk.CTkLabel(btn_row, text="Перед запуском всё показывается в окне подтверждения.",
                     font=self.f_tiny, text_color=MUTED).pack(side="left", padx=12)

        steps = self._card(page, "Как идут шаги")
        steps.pack(fill="x", padx=26, pady=(0, 24))
        text = (
            "1. Проверки (если включены): аудит games.js / ресурсов index.html / id и node --check всех JS. Ошибка — релиз не начат, файлы не тронуты.\n"
            "2. Версия: выбранный тип, проверка структуры script.js, index.html, sw.js и синтаксиса до записи. Ошибка — релиз остановлен, ничего не изменено.\n"
            "3. Бэкап (если включён): ZIP в папку из настроек с меткой и автоочисткой. Ошибка — коммит и push не выполняются (версия уже изменена).\n"
            "4. Коммит и push (если включены): git add -A → git commit -m «vX.Y.Z: что нового» → git push. "
            "Если push не удался, коммит остаётся локально — исправьте причину и нажмите «Только push» на вкладке Git.\n\n"
            "Успешный релиз: GitHub Pages обновится через 1–2 минуты. Страница: " + GITHUB_PAGES
        )
        ctk.CTkLabel(steps, text=text, font=self.f_small, text_color=MUTED, anchor="w", justify="left",
                     wraplength=880).pack(fill="x", padx=18, pady=(6, 14))
        self._page_hooks["release"] = self.rel_refresh_preview

    def _release_kind(self) -> str:
        var = getattr(self, "rel_kind_var", None)
        if var is None:
            return "f"
        return self.VER_KINDS.get(var.get(), "f")

    def rel_refresh_preview(self) -> None:
        if not hasattr(self, "rel_preview_lbl"):
            return
        try:
            plan = preview_bump(ROOT, self._release_kind())
            self.rel_preview_lbl.configure(
                text=f"{plan.current} → {plan.new_version}   ·   UI: v{plan.new_label}   ·   ?v: {plan.old_v} → {plan.new_v}",
                text_color=ACCENT_TEXT)
        except FireCLIError as exc:
            self.rel_preview_lbl.configure(text=f"—  {exc}", text_color=ERR)

    def _run_release(self) -> None:
        if self._task is not None:
            self.log(f"⏳ Уже выполняется «{self._task}». Дождитесь завершения.")
            return
        kind = self._release_kind()
        try:
            plan = preview_bump(ROOT, kind)
        except FireCLIError as exc:
            self.log(f"❌ {exc}")
            return
        do_checks = bool(self.rel_checks_var.get())
        do_backup = bool(self.rel_backup_var.get())
        do_push = bool(self.rel_push_var.get())
        if not (do_checks or do_backup or do_push):
            self.log("ℹ️ Все шаги отключены — нечего выполнять (версия в любом случае будет повышена).")
        changelog = self.rel_changelog_var.get().strip()
        backup_label = sanitize_label(self.rel_label_var.get()) or "release"
        commit_msg = f"v{plan.new_version}: {changelog}" if changelog else f"v{plan.new_version}: обновление версии"
        backup_dir = Path(self.cfg["backup_dir"])
        cleanup_cfg = dict(self.cfg["cleanup"])
        summary_lines = [
            f"Версия: {plan.current} → {plan.new_version} (UI v{plan.new_label}, ?v {plan.old_v} → {plan.new_v})",
            f"Проверки JS + аудит: {'да' if do_checks else 'нет'}",
            f"ZIP-бэкап: {'да · метка «' + backup_label + '» · ' + str(backup_dir) if do_backup else 'нет'}",
            f"Коммит: «{commit_msg}»",
            f"Push в origin: {'да' if do_push else 'нет'}",
        ]
        if not self.confirm("Запустить релиз?", "\n".join(summary_lines) +
                            "\n\nШаги выполняются по порядку; при ошибке релиз останавливается на текущем шаге. Продолжить?",
                            confirm_text="🚀 Запустить релиз"):
            self.log("Отменено.")
            return
        self.rel_progress.set(0)
        self.rel_status_lbl.configure(text="Запуск…", text_color=WARN)

        def say(text: str) -> None:
            self.ui_queue.put(("call", lambda t=text: self.rel_status_lbl.configure(text=t, text_color=WARN)))

        def work() -> dict:
            notify = self.log
            steps_done: list[str] = []
            notify(f"🚀 Релиз v{plan.new_version}: {plan.current} → {plan.new_version}")
            if do_checks:
                say("Проверки: аудит и JS…")
                self.ui_queue.put(("rel_progress", 0.08))
                notify("── Шаг 1/4 · Проверки: аудит и node --check")
                audit_result = run_audit(ROOT, notify=None)
                for line in audit_result["lines"]:
                    notify(line)
                if not audit_result["ok"]:
                    raise FireCLIError("Релиз остановлен на проверках: аудит нашёл проблемы. Файлы не изменены.")
                js_result = run_js_check(ROOT, notify=None)
                if not js_result["ok"]:
                    for rel, err in js_result["failures"]:
                        notify(f"   ❌ {rel}: {err}")
                    raise FireCLIError(f"Релиз остановлен на проверках: JS-ошибок {len(js_result['failures'])} из {js_result['checked']}. Файлы не изменены.")
                notify(f"✅ Аудит: проблем нет. JS: {js_result['checked']} файлов без ошибок.")
                steps_done.append("проверки")
            say("Повышение версии…")
            self.ui_queue.put(("rel_progress", 0.28))
            notify("── Шаг 2/4 · Повышение версии")
            try:
                bump_version(ROOT, kind, notify=notify)
            except FireCLIError as exc:
                raise FireCLIError(f"Релиз остановлен на шаге версии: {exc}") from None
            steps_done.append("версия")
            backup_res: Optional[dict] = None
            if do_backup:
                say("ZIP-бэкап…")
                self.ui_queue.put(("rel_progress", 0.4))
                notify("── Шаг 3/4 · ZIP-бэкап")
                try:
                    backup_res = make_backup(ROOT, backup_dir, backup_label, notify=notify,
                                             progress=lambda fraction, name: self.ui_queue.put(("rel_progress", 0.4 + 0.35 * float(fraction))))
                    cleanup_backups(backup_dir, cleanup_cfg, notify=notify)
                except Exception as exc:  # noqa: BLE001
                    raise FireCLIError(f"Релиз остановлен на бэкапе: {exc}. Версия уже обновлена до {plan.new_version}, "
                                       "но коммит и push не выполнялись.") from None
                steps_done.append("бэкап")
            commit_res: Optional[dict] = None
            if do_push:
                say("Коммит и push…")
                self.ui_queue.put(("rel_progress", 0.8))
                notify("── Шаг 4/4 · Коммит и push")
                try:
                    commit_res = git_commit_all(ROOT, commit_msg, push=False)
                except Exception as exc:  # noqa: BLE001
                    raise FireCLIError(f"Релиз остановлен на коммите: {exc}. Версия обновлена"
                                       + (" и бэкап создан" if backup_res else "") + ".") from None
                notify(f"📝 Коммит {commit_res['hash']}: {commit_msg}")
                try:
                    git_push(ROOT)
                except FireCLIError as exc:
                    raise FireCLIError(f"Коммит {commit_res['hash']} создан, но push не удался: {exc}. "
                                       "Исправьте причину и нажмите «Только push» на вкладке Git.") from None
                notify("✅ Push выполнен. GitHub Pages обновится через 1–2 минуты: " + GITHUB_PAGES)
                steps_done.append("коммит+push")
            return {"plan": plan, "steps": steps_done, "backup": backup_res, "commit": commit_res, "commit_msg": commit_msg}

        def done(result: dict) -> None:
            self.ui_queue.put(("rel_progress", 1.0))
            self.rel_status_lbl.configure(text=f"✅ Релиз v{result['plan'].new_version} завершён", text_color=OK)
            self.rel_changelog_var.set("")
            self.refresh_version()
            self.refresh_git()
            self.refresh_backups()
            self.refresh_dashboard()
            steps_text = ", ".join(result["steps"]) if result["steps"] else "только версия"
            self.log(f"✅ Релиз v{result['plan'].new_version} завершён: {steps_text}.")

        def failed(_exc: Exception) -> None:
            self.rel_status_lbl.configure(text="❌ Релиз остановлен — подробности в журнале", text_color=ERR)
            self.refresh_version()
            self.refresh_git()
            self.refresh_backups()
            self.refresh_dashboard()

        self.run_async(f"Релиз v{plan.new_version}", work, on_done=done, on_error=failed)

    # ========================================================
    #  ЛОКАЛЬНЫЙ САЙТ (http-server)
    # ========================================================

    def _build_server(self, page: Any) -> None:
        self._page_header(page, "Локальный сайт",
                          "http-server из .scripts/node_modules раздаёт папку FireLand на 127.0.0.1. Кэш отключён (-c-1) — правки видны сразу.")
        card = self._card(page)
        card.pack(fill="x", padx=26, pady=(0, 8))
        row = ctk.CTkFrame(card, fg_color="transparent")
        row.pack(fill="x", padx=18, pady=(14, 8))
        ctk.CTkLabel(row, text="Порт:", font=self.f_small, text_color=MUTED).pack(side="left", padx=(0, 6))
        self.srv_port_var = ctk.StringVar(value=str(self.cfg["port"]))
        self._entry(row, "8080", textvariable=self.srv_port_var, width=86).pack(side="left")
        self._btn(row, "▶  Запустить", self._server_start, "primary", width=135, height=36).pack(side="left", padx=(10, 0))
        self._btn(row, "■  Остановить", self._server_stop, "secondary", width=135, height=36).pack(side="left", padx=(6, 0))
        self._btn(row, "🌐  Открыть сайт", self._server_open, "secondary", width=155, height=36).pack(side="left", padx=(6, 0))
        self._btn(row, "📋  Скопировать URL", self._server_copy, "secondary", width=175, height=36).pack(side="left", padx=(6, 0))

        self.srv_status_lbl = ctk.CTkLabel(card, text="🔴 Сервер не запущен", font=self.f_body_bold,
                                           text_color=MUTED, anchor="w")
        self.srv_status_lbl.pack(fill="x", padx=18, pady=(4, 0))
        self.srv_url_lbl = ctk.CTkLabel(card, text=self._server_url(), font=self.f_mono, text_color=ACCENT_TEXT, anchor="w")
        self.srv_url_lbl.pack(fill="x", padx=18, pady=(2, 12))

        info = self._card(page, "Полезно знать")
        info.pack(fill="x", padx=26, pady=(0, 8))
        ctk.CTkLabel(info, text=(
            "• Используется тот же http-server, что и в .scripts/node_modules (npm install в .scripts, если папки нет).\n"
            "• Сервер слушает только 127.0.0.1 и не доступен другим устройствам в сети.\n"
            "• Порт можно поменять в настройках или прямо в поле выше — он сохранится при запуске.\n"
            "• Если порт занят, FireCLI сообщит об этом и предложит выбрать другой.\n"
            "• Сервер останавливается автоматически при закрытии FireCLI."
        ), font=self.f_small, text_color=MUTED, anchor="w", justify="left", wraplength=860).pack(
            fill="x", padx=18, pady=(6, 14))

        ext = self._card(page, "Внешние ссылки")
        ext.pack(fill="x", padx=26, pady=(0, 24))
        ext_row = ctk.CTkFrame(ext, fg_color="transparent")
        ext_row.pack(fill="x", padx=18, pady=(10, 14))
        self._btn(ext_row, "🌐  GitHub Pages", lambda: self._open_url(GITHUB_PAGES), "secondary", width=180, height=36).pack(side="left")
        self._btn(ext_row, "📂  Репозиторий на GitHub", lambda: self._open_url(GITHUB_REPO), "secondary", width=230, height=36).pack(
            side="left", padx=(8, 0))

    def _server_url(self) -> str:
        port = self.server_port or self.cfg.get("port", 8080)
        return f"http://127.0.0.1:{port}/"

    def _server_start(self) -> None:
        if self.server_proc is not None and self.server_proc.poll() is None:
            self.log(f"ℹ️ Сервер уже запущен: {self._server_url()}")
            return
        port_text = self.srv_port_var.get().strip()
        try:
            port = int(port_text)
            if not (1 <= port <= 65535):
                raise ValueError
        except ValueError:
            self.log("❌ Порт должен быть целым числом от 1 до 65535.")
            return
        node = shutil.which("node")
        if not node:
            self.log("❌ node не найден в PATH. Установите Node.js.")
            return
        server_bin = http_server_bin(SCRIPTS_DIR)
        if not server_bin.exists():
            self.log(f"❌ http-server не найден: {server_bin}")
            self.log("   Установите: cd .scripts && npm install")
            return
        if not port_is_free(port):
            self.log(f"❌ Порт {port} уже занят другим процессом. Выберите другой порт.")
            return
        if self.cfg.get("port") != port:
            self.cfg["port"] = port
            try:
                save_config(self.cfg)
            except OSError as exc:
                self.log(f"⚠️ Не удалось сохранить порт в настройках: {exc}")
        try:
            proc = subprocess.Popen(
                [node, str(server_bin), str(ROOT), "-p", str(port), "-a", "127.0.0.1", "-c-1"],
                cwd=str(ROOT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                encoding="utf-8", errors="replace", bufsize=1, creationflags=CREATE_NO_WINDOW,
            )
        except OSError as exc:
            self.log(f"❌ Не удалось запустить http-server: {exc}")
            return
        self.server_proc = proc
        self.server_port = port
        self.srv_status_lbl.configure(text=f"⏳ Запускаю на порту {port}…", text_color=WARN)
        self.srv_url_lbl.configure(text=f"http://127.0.0.1:{port}/")
        self.log(f"🖥 Старт http-server: http://127.0.0.1:{port}/  (PID {proc.pid})")

        def reader() -> None:
            try:
                if proc.stdout is not None:
                    for line in proc.stdout:
                        clean = strip_ansi(line).rstrip()
                        if clean:
                            self.ui_queue.put(("log", "   [server] " + clean))
            except Exception:
                pass
            self.ui_queue.put(("call", lambda p=proc: self._server_exited(p)))

        threading.Thread(target=reader, daemon=True, name="FireCLI-server-reader").start()

        def watch(p: subprocess.Popen, expected_port: int) -> None:
            time.sleep(1.3)

            def check() -> None:
                if self.server_proc is p and p.poll() is None:
                    self.srv_status_lbl.configure(text=f"🟢 Работает: http://127.0.0.1:{expected_port}/", text_color=OK)
                    self.refresh_dashboard()
                elif self.server_proc is p:
                    self.srv_status_lbl.configure(text="🔴 Не удалось запустить — подробности в журнале", text_color=ERR)
                # если процесс уже завершился, _server_exited сам обновит интерфейс

            self.ui_queue.put(("call", check))

        threading.Thread(target=watch, args=(proc, port), daemon=True, name="FireCLI-server-watch").start()

    def _server_exited(self, proc: subprocess.Popen) -> None:
        if self.server_proc is not proc:
            return
        code = proc.poll()
        self.server_proc = None
        self.server_port = None
        if not self._closing:
            self.srv_status_lbl.configure(text="🔴 Сервер остановлен", text_color=MUTED)
            self.srv_url_lbl.configure(text=self._server_url())
            self.log(f"🖥 http-server остановлен (код {code}).")
            self.refresh_dashboard()

    def _server_stop(self) -> None:
        proc = self.server_proc
        if proc is None or proc.poll() is not None:
            self.server_proc = None
            self.server_port = None
            if hasattr(self, "srv_status_lbl"):
                self.srv_status_lbl.configure(text="🔴 Сервер не запущен", text_color=MUTED)
                self.srv_url_lbl.configure(text=self._server_url())
            self.log("ℹ️ Сервер не запущен.")
            return
        self.log("🖥 Останавливаю http-server…")
        try:
            proc.terminate()
        except OSError:
            pass
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            try:
                subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True,
                               creationflags=CREATE_NO_WINDOW, timeout=10)
            except Exception:
                pass
            try:
                proc.wait(timeout=3)
            except Exception:
                pass
        if proc.poll() is not None:
            self._server_exited(proc)
        else:
            self.log(f"⚠️ Не удалось остановить процесс (PID {proc.pid}) — закройте его вручную.")

    def _server_open(self) -> None:
        if self.server_proc is None or self.server_proc.poll() is not None:
            self.log("ℹ️ Сервер не запущен — сначала нажмите «Запустить».")
            return
        self._open_url(self._server_url())

    def _server_copy(self) -> None:
        url = self._server_url()
        try:
            self.clipboard_clear()
            self.clipboard_append(url)
            self.log(f"📋 URL скопирован: {url}")
        except Exception as exc:
            self.log(f"❌ Не удалось скопировать: {exc}")

    def _stop_server_for_close(self) -> None:
        proc = self.server_proc
        if proc is None:
            return
        try:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True,
                                   creationflags=CREATE_NO_WINDOW, timeout=8)
        except Exception:
            pass
        self.server_proc = None

    # ========================================================
    #  НАСТРОЙКИ
    # ========================================================

    def _build_settings(self, page: Any) -> None:
        self._page_header(page, "Настройки",
                          "Путь для бэкапов, политика автоочистки и порт локального сервера. Хранятся в config.json рядом с FireCLI.")
        self.set_dir_var = ctk.StringVar(value=self.cfg["backup_dir"])
        self.set_autoclean_var = ctk.BooleanVar(value=bool(self.cfg["cleanup"]["enabled"]))
        self.set_all_var = ctk.StringVar(value=str(self.cfg["cleanup"]["keep_all_days"]))
        self.set_daily_var = ctk.StringVar(value=str(self.cfg["cleanup"]["keep_daily_days"]))
        self.set_weekly_var = ctk.StringVar(value=str(self.cfg["cleanup"]["keep_weekly_days"]))
        self.set_monthly_var = ctk.BooleanVar(value=bool(self.cfg["cleanup"]["keep_monthly_forever"]))
        self.set_port_var = ctk.StringVar(value=str(self.cfg["port"]))

        paths = self._card(page, "Папка бэкапов")
        paths.pack(fill="x", padx=26, pady=(0, 8))
        row = ctk.CTkFrame(paths, fg_color="transparent")
        row.pack(fill="x", padx=18, pady=(10, 14))
        self._entry(row, "C:\\…\\FireLand_Backups", textvariable=self.set_dir_var).pack(side="left", fill="x", expand=True)
        self._btn(row, "Обзор…", self._settings_browse, "secondary", width=100, height=36).pack(side="left", padx=(8, 0))

        cleanup = self._card(page, "Автоочистка старых бэкапов",
                             "Как в backup.js: сначала оставляем все архивы за N дней, потом по одному в день, по одному в неделю (ISO), по одному в месяц навсегда.")
        cleanup.pack(fill="x", padx=26, pady=(0, 8))
        self._checkbox(cleanup, "Включена", self.set_autoclean_var).pack(anchor="w", padx=18, pady=(12, 8))
        grid = ctk.CTkFrame(cleanup, fg_color="transparent")
        grid.pack(fill="x", padx=18, pady=(0, 8))
        for i, (label, var, hint) in enumerate([
            ("Все бэкапы за последние, дней", self.set_all_var, "например, 7"),
            ("По 1 в день в пределах, дней", self.set_daily_var, "например, 30"),
            ("По 1 в неделю в пределах, дней", self.set_weekly_var, "например, 365"),
        ]):
            grid.grid_columnconfigure(i, weight=1, uniform="cleanup")
            cell = ctk.CTkFrame(grid, fg_color="transparent")
            cell.grid(row=0, column=i, sticky="ew", padx=(0 if i == 0 else 8, 0))
            ctk.CTkLabel(cell, text=label, font=self.f_small, text_color=MUTED, anchor="w",
                         justify="left", wraplength=250).pack(fill="x", anchor="w")
            self._entry(cell, hint, textvariable=var, width=120).pack(anchor="w", pady=(4, 0))
        self._checkbox(cleanup, "Старше последнего предела — по 1 в месяц навсегда (если выключено — удалять)", self.set_monthly_var).pack(
            anchor="w", padx=18, pady=(4, 14))

        server = self._card(page, "Локальный сервер")
        server.pack(fill="x", padx=26, pady=(0, 8))
        srow = ctk.CTkFrame(server, fg_color="transparent")
        srow.pack(fill="x", padx=18, pady=(10, 14))
        ctk.CTkLabel(srow, text="Порт по умолчанию:", font=self.f_small, text_color=MUTED).pack(side="left", padx=(0, 8))
        self._entry(srow, "8080", textvariable=self.set_port_var, width=100).pack(side="left")

        save_row = ctk.CTkFrame(page, fg_color="transparent")
        save_row.pack(fill="x", padx=26, pady=(4, 8))
        self._btn(save_row, "💾  Сохранить настройки", self._settings_save, "primary", width=220, height=40).pack(side="left")
        self._btn(save_row, "↩  Сбросить к значениям по умолчанию", self._settings_reset, "danger", width=300, height=40).pack(
            side="left", padx=(8, 0))

        about = self._card(page, "О программе")
        about.pack(fill="x", padx=26, pady=(0, 24))
        try:
            ctk_version = getattr(ctk, "__version__", "?")
        except Exception:
            ctk_version = "?"
        about_text = (f"FireCLI {APP_VERSION} · Python {sys.version.split()[0]} · CustomTkinter {ctk_version}\n"
                      f"Корень проекта: {ROOT}\n"
                      f"Папка FireCLI: {BASE_DIR}\n"
                      f"Конфиг: {CONFIG_FILE}\n"
                      f"Журнал: {LOG_FILE}\n\n"
                      "Старые backup.js, moderate.js, push.bat, version.js остались на месте и продолжают работать. "
                      "FireCLI — их общая замена с графическим интерфейсом.")
        ctk.CTkLabel(about, text=about_text, font=self.f_small, text_color=MUTED, anchor="w", justify="left",
                     wraplength=860).pack(fill="x", padx=18, pady=(6, 10))
        arow = ctk.CTkFrame(about, fg_color="transparent")
        arow.pack(fill="x", padx=18, pady=(0, 14))
        self._btn(arow, "📂  Папка FireCLI", lambda: self._open_path(BASE_DIR), "secondary", width=160, height=34).pack(side="left")
        self._btn(arow, "📄  Открыть config.json", self._settings_open_config, "secondary", width=210, height=34).pack(
            side="left", padx=(8, 0))
        self._btn(arow, "📜  Открыть журнал", self._open_log_file, "secondary", width=190, height=34).pack(side="left", padx=(8, 0))
        self._page_hooks["settings"] = self._load_settings_into_vars

    def _load_settings_into_vars(self) -> None:
        self.set_dir_var.set(self.cfg["backup_dir"])
        self.set_autoclean_var.set(bool(self.cfg["cleanup"]["enabled"]))
        self.set_all_var.set(str(self.cfg["cleanup"]["keep_all_days"]))
        self.set_daily_var.set(str(self.cfg["cleanup"]["keep_daily_days"]))
        self.set_weekly_var.set(str(self.cfg["cleanup"]["keep_weekly_days"]))
        self.set_monthly_var.set(bool(self.cfg["cleanup"]["keep_monthly_forever"]))
        self.set_port_var.set(str(self.cfg["port"]))

    def _settings_browse(self) -> None:
        current = self.set_dir_var.get().strip() or self.cfg["backup_dir"]
        initial = current if Path(current).exists() else str(ROOT)
        chosen = filedialog.askdirectory(parent=self, title="Папка для ZIP-бэкапов", initialdir=initial)
        if chosen:
            self.set_dir_var.set(chosen)

    def _settings_save(self) -> None:
        folder_text = self.set_dir_var.get().strip()
        if not folder_text:
            self.log("❌ Папка бэкапов не может быть пустой.")
            return
        folder = Path(folder_text).expanduser()
        try:
            if folder.resolve() == ROOT.resolve():
                self.log("❌ Папка бэкапов не может совпадать с корнем проекта.")
                return
        except OSError:
            pass
        try:
            port = int(self.set_port_var.get().strip())
            if not (1 <= port <= 65535):
                raise ValueError
        except ValueError:
            self.log("❌ Порт должен быть целым числом от 1 до 65535.")
            return
        try:
            keep_all = int(self.set_all_var.get().strip())
            keep_daily = int(self.set_daily_var.get().strip())
            keep_weekly = int(self.set_weekly_var.get().strip())
            if min(keep_all, keep_daily, keep_weekly) < 0:
                raise ValueError
        except ValueError:
            self.log("❌ Пределы автоочистки должны быть целыми неотрицательными числами.")
            return
        if not (keep_all <= keep_daily <= keep_weekly):
            self.log("❌ Пределы должны идти по возрастанию: «все» ≤ «в день» ≤ «в неделю».")
            return
        self.cfg["backup_dir"] = str(folder)
        self.cfg["port"] = port
        self.cfg["cleanup"] = {
            "enabled": bool(self.set_autoclean_var.get()),
            "keep_all_days": keep_all,
            "keep_daily_days": keep_daily,
            "keep_weekly_days": keep_weekly,
            "keep_monthly_forever": bool(self.set_monthly_var.get()),
        }
        try:
            save_config(self.cfg)
        except OSError as exc:
            self.log(f"❌ Не удалось сохранить config.json: {exc}")
            return
        self.bk_dir_var.set(str(folder))
        self.bk_autoclean_var.set(self.cfg["cleanup"]["enabled"])
        if self.server_proc is None or self.server_proc.poll() is not None:
            self.srv_port_var.set(str(port))
        self.refresh_backups()
        self.refresh_dashboard()
        self.log(f"💾 Настройки сохранены: {CONFIG_FILE}")

    def _settings_reset(self) -> None:
        if not self.confirm("Сбросить настройки?",
                            "Путь бэкапов, автоочистка и порт вернутся к значениям по умолчанию: "
                            f"{DEFAULT_BACKUP_DIR}, 7 / 30 / 365 дней, по 1 в месяц навсегда, порт 8080. "
                            "Сами архивы и файлы проекта не удаляются.",
                            danger=True, confirm_text="Сбросить настройки"):
            return
        geometry = self.cfg.get("geometry", "")
        self.cfg = default_config()
        self.cfg["geometry"] = geometry
        try:
            save_config(self.cfg)
        except OSError as exc:
            self.log(f"❌ Не удалось сохранить config.json: {exc}")
            return
        self._load_settings_into_vars()
        self.bk_dir_var.set(self.cfg["backup_dir"])
        self.bk_autoclean_var.set(self.cfg["cleanup"]["enabled"])
        if self.server_proc is None or self.server_proc.poll() is not None:
            self.srv_port_var.set(str(self.cfg["port"]))
        self.refresh_backups()
        self.refresh_dashboard()
        self.log("↩ Настройки сброшены к значениям по умолчанию.")

    def _settings_open_config(self) -> None:
        try:
            if not CONFIG_FILE.exists():
                save_config(self.cfg)
            os.startfile(str(CONFIG_FILE))  # type: ignore[attr-defined]
        except Exception as exc:
            self.log(f"❌ Не удалось открыть config.json: {exc}")

    # ========================================================
    #  ЗАВЕРШЕНИЕ РАБОТЫ
    # ========================================================

    def on_close(self) -> None:
        if self._task is not None:
            if not self.confirm(
                "Задача ещё выполняется",
                f"Сейчас выполняется «{self._task}». Прервать её аккуратно нельзя — поток завершится вместе с процессом, "
                "и операция может остаться недоделанной (например, недописанный архив или незавершённый push).\n\n"
                "Всё равно выйти?",
                danger=True, confirm_text="Выйти сейчас",
            ):
                return
        self._closing = True
        try:
            if self.state() == "normal":
                geometry = self.geometry()
                if re.match(r"^\d+x\d+([+-]-?\d+[+-]-?\d+)?$", geometry):
                    self.cfg["geometry"] = geometry
            save_config(self.cfg)
        except Exception:
            pass
        self._stop_server_for_close()
        try:
            self.destroy()
        except Exception:
            pass


def main() -> int:
    try:
        app = FireCLIApp()
    except Exception as exc:  # noqa: BLE001
        traceback.print_exc()
        try:
            messagebox.showerror("FireCLI — ошибка запуска", f"{exc}\n\nПодробности в консоли.")
        except Exception:
            pass
        return 1
    app.mainloop()
    return 0


if __name__ == "__main__":
    sys.exit(main())


