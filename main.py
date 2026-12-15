#!/usr/bin/env python3
# -*- coding: utf-8 -*-

from __future__ import annotations

import argparse
import html
import json
import os
import random
import re
import sqlite3
import sys
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Iterable, Iterator, Optional

import requests

UA = "keyhunt/2.0 (+github-code-search)"
GH = "https://api.github.com"
GREP = "https://grep.app/api/search"
OAI = "https://api.openai.com"
DB = "keyhunt.sqlite3"

QUERIES = [
    '"sk-proj-" in:file',
    '"OPENAI_API_KEY=sk-" in:file',
    '"sk-" "api.openai.com" in:file',
    'filename:.env "OPENAI_API_KEY"',
    'filename:config.json "sk-" "openai"',
    'filename:settings.py "OPENAI_API_KEY"',
    'filename:docker-compose.yml "OPENAI_API_KEY"',
    'filename:.env.example "OPENAI_API_KEY"',
    '"claude" in:file',
    '"claude" filename:.env',
    '"claude" filename:config',
    '"claude" filename:settings',
    '"ANTHROPIC_API_KEY" in:file',
    '"sk-ant-" in:file',
]

PATTERNS = [
    ("proj", 0, re.compile(r"\bsk-proj-[A-Za-z0-9_\-]{40,250}")),
    ("legacy", 1, re.compile(r"\bsk-[A-Za-z0-9]{40,64}\b")),
    ("svc", 2, re.compile(r"\bsk-svcacct-[A-Za-z0-9_\-]{40,250}")),
    ("admin", 3, re.compile(r"\bsk-admin-[A-Za-z0-9_\-]{40,250}")),
    ("anthropic", 4, re.compile(r"\bsk-ant-[A-Za-z0-9_\-]{40,250}")),
    ("claude", 5, re.compile(r"\bclaude[A-Za-z0-9_\-]{10,250}\b", re.I)),
]

PLACEHOLDER = re.compile(
    r"(xxxx|XXXX|000000|your|example|placeholder|changeme|abcdef123)", re.I
)

STATUS_OK = ("FULL", "VALID")


def log(msg: str) -> None:
    print(f"[{datetime.now(timezone.utc):%H:%M:%S}] {msg}", flush=True)


def iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def load_env(path: str = ".env") -> None:
    if not os.path.exists(path):
        return
    for line in open(path, encoding="utf-8", errors="ignore"):
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip("\"'"))


# --------------------------------------------------------------------------- rate limit


class Bucket:
    """Token bucket: capacity токенов, refill — 1 токен в `period` секунд."""

    def __init__(self, capacity: float, period: float):
        self.cap = capacity
        self.period = period
        self.tokens = capacity
        self.ts = time.monotonic()
        self.lock = threading.Lock()

    def take(self) -> None:
        while True:
            with self.lock:
                now = time.monotonic()
                self.tokens = min(self.cap, self.tokens + (now - self.ts) / self.period)
                self.ts = now
                if self.tokens >= 1:
                    self.tokens -= 1
                    return
                wait = (1 - self.tokens) * self.period
            time.sleep(wait)


# --------------------------------------------------------------------------- storage


class Store:
    def __init__(self, path: str = DB):
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS keys (
                key TEXT PRIMARY KEY, kind TEXT, prio INTEGER,
                repo TEXT, path TEXT, url TEXT,
                status TEXT, detail TEXT,
                found_at TEXT, checked_at TEXT
            );
            CREATE TABLE IF NOT EXISTS repos (
                repo TEXT, day TEXT, n INTEGER, PRIMARY KEY (repo, day)
            );
            """
        )
        self.conn.commit()
        self.lock = threading.Lock()

    def known(self, key: str) -> bool:
        with self.lock:
            return self.conn.execute(
                "SELECT 1 FROM keys WHERE key = ?", (key,)
            ).fetchone() is not None

    def repo_count(self, repo: str) -> int:
        with self.lock:
            row = self.conn.execute(
                "SELECT n FROM repos WHERE repo = ? AND day = ?",
                (repo, datetime.now(timezone.utc).date().isoformat()),
            ).fetchone()
            return row[0] if row else 0

    def bump_repo(self, repo: str) -> None:
        with self.lock:
            day = datetime.now(timezone.utc).date().isoformat()
            self.conn.execute(
                "INSERT INTO repos VALUES (?,?,1) ON CONFLICT(repo,day) DO UPDATE SET n=n+1",
                (repo, day),
            )
            self.conn.commit()

    def add(self, key: str, kind: str, prio: int, repo: str, path: str, url: str) -> None:
        with self.lock:
            self.conn.execute(
                "INSERT OR IGNORE INTO keys (key,kind,prio,repo,path,url,found_at) VALUES (?,?,?,?,?,?,?)",
                (key, kind, prio, repo, path, url, iso()),
            )
            self.conn.commit()

    def finish(self, key: str, status: str, detail: str) -> None:
        with self.lock:
            self.conn.execute(
                "UPDATE keys SET status=?, detail=?, checked_at=? WHERE key=?",
                (status, detail, iso(), key),
            )
            self.conn.commit()

    def wipe_dead(self) -> int:
        with self.lock:
            cur = self.conn.execute("DELETE FROM keys WHERE status IN ('DEAD','UNKNOWN')")
            self.conn.commit()
            return cur.rowcount

    def stats(self) -> dict:
        with self.lock:
            rows = self.conn.execute(
                "SELECT status, COUNT(*) FROM keys GROUP BY status"
            ).fetchall()
            return dict(rows)


# --------------------------------------------------------------------------- sources


@dataclass
class Hit:
    repo: str
    ref: str
    path: str
    url: str
    kind: str = ""
    prio: int = 9
    keys: list = field(default_factory=list)


class GitHubSource:
    def __init__(self, token: str):
        self.s = requests.Session()
        self.s.headers.update(
            {
                "Authorization": f"Bearer {token}",
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
                "User-Agent": UA,
            }
        )
        # code search: 10 запросов/мин
        self.bucket = Bucket(capacity=3, period=6.0)

    def search(self, query: str, pages: int) -> Iterator[Hit]:
        for page in range(1, pages + 1):
            self.bucket.take()
            log(f"gh p{page}: {query}")
            try:
                r = self.s.get(
                    f"{GH}/search/code",
                    params={"q": query, "per_page": 100, "page": page},
                    timeout=30,
                )
            except requests.RequestException as e:
                log(f"  gh error: {e}")
                return
            if r.status_code == 403:
                reset = int(r.headers.get("X-RateLimit-Reset", "0"))
                wait = max(reset - int(time.time()) + 3, 15)
                log(f"  gh 403, ждём {wait}s")
                time.sleep(wait)
                self.bucket.take()
                continue
            if r.status_code == 422:
                return
            if r.status_code != 200:
                log(f"  gh HTTP {r.status_code}")
                return
            items = r.json().get("items", [])
            if not items:
                return
            for it in items:
                m = re.match(
                    r"https://github\.com/([^/]+/[^/]+)/blob/[^/]+/(.+)",
                    it["html_url"],
                )
                if not m:
                    continue
                repo, path = m.group(1), m.group(2)
                yield Hit(
                    repo=repo,
                    ref=it.get("sha", ""),
                    path=path,
                    url=it["html_url"],
                )


class GrepAppSource:
    def __init__(self):
        self.s = requests.Session()
        self.s.headers["User-Agent"] = UA
        self.bucket = Bucket(capacity=5, period=2.0)

    def search(self, query: str, pages: int) -> Iterator[Hit]:
        q_clean = query.replace('"', "").replace("in:file", "")
        for page in range(1, pages + 1):
            self.bucket.take()
            log(f"grep p{page}: {q_clean}")
            try:
                r = self.s.get(
                    GREP,
                    params={"q": q_clean, "page": page, "case_sensitive": "false"},
                    timeout=30,
                )
            except requests.RequestException as e:
                log(f"  grep error: {e}")
                return
            if r.status_code != 200:
                log(f"  grep HTTP {r.status_code}")
                return
            data = r.json()
            results = data.get("results", {}).get("hits", [])
            if not results:
                return
            for hit in results:
                repo = hit.get("repo", "")
                path = hit.get("path", "")
                url = hit.get("url", "")
                if not repo or not path:
                    continue
                yield Hit(repo=repo, ref="", path=path, url=url)


# --------------------------------------------------------------------------- checker


def extract_keys(text: str) -> list[tuple[str, str, int]]:
    """Возвращает список (key, kind, prio)."""
    found = []
    for kind, prio, pat in PATTERNS:
        for m in pat.finditer(text):
            k = m.group(0)
            if PLACEHOLDER.search(k):
                continue
            found.append((k, kind, prio))
    return found


def check_openai_key(key: str) -> tuple[str, str]:
    """Проверяет ключ OpenAI. Возвращает (status, detail)."""
    if not key.startswith("sk-"):
        return "INVALID", "bad prefix"
    
    headers = {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    }
    
    try:
        r = requests.get(
            f"{OAI}/v1/models",
            headers=headers,
            timeout=10,
        )
    except requests.RequestException as e:
        return "UNKNOWN", str(e)
    
    if r.status_code == 200:
        return "VALID", "ok"
    elif r.status_code == 401:
        return "DEAD", "unauthorized"
    elif r.status_code == 429:
        return "VALID", "rate-limited"
    else:
        return "UNKNOWN", f"http {r.status_code}"


def check_anthropic_key(key: str) -> tuple[str, str]:
    """Проверяет ключ Anthropic/Claude. Возвращает (status, detail)."""
    if not key.startswith("sk-ant-"):
        return "INVALID", "bad prefix"
    
    headers = {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
    }
    
    try:
        r = requests.post(
            "https://api.anthropic.com/v1/messages",
            headers=headers,
            json={
                "model": "claude-3-haiku-20240307",
                "max_tokens": 1,
                "messages": [{"role": "user", "content": "test"}]
            },
            timeout=10,
        )
    except requests.RequestException as e:
        return "UNKNOWN", str(e)
    
    if r.status_code == 200:
        return "VALID", "ok"
    elif r.status_code == 401:
        return "DEAD", "unauthorized"
    elif r.status_code == 429:
        return "VALID", "rate-limited"
    else:
        return "UNKNOWN", f"http {r.status_code}"


# --------------------------------------------------------------------------- telegram notifier


class TelegramNotifier:
    def __init__(self, token: str, chat_id: str):
        self.token = token
        self.chat_id = chat_id
        self.base_url = f"https://api.telegram.org/bot{token}"
    
    def send_message(self, message: str) -> bool:
        """Отправляет сообщение в Telegram."""
        try:
            url = f"{self.base_url}/sendMessage"
            data = {
                "chat_id": self.chat_id,
                "text": message,
                "parse_mode": "HTML"
            }
            r = requests.post(url, json=data, timeout=10)
            if r.status_code == 200:
                return True
            else:
                log(f"Telegram error: {r.status_code} - {r.text}")
                return False
        except requests.RequestException as e:
            log(f"Telegram send error: {e}")
            return False
    
    def notify_key_found(self, key: str, kind: str, repo: str, path: str, url: str) -> None:
        """Уведомляет о найденном ключе."""
        message = (
            f"🔑 <b>Найден новый ключ!</b>\n\n"
            f"<b>Тип:</b> {kind}\n"
            f"<b>Ключ:</b> <code>{key[:20]}...</code>\n"
            f"<b>Репозиторий:</b> {repo}\n"
            f"<b>Файл:</b> {path}\n"
            f"<b>Ссылка:</b> <a href='{url}'>GitHub</a>"
        )
        self.send_message(message)
    
    def notify_validation_result(self, key: str, status: str, detail: str) -> None:
        """Уведомляет о результате проверки ключа."""
        emoji = "✅" if status == "VALID" else "❌" if status == "DEAD" else "⚠️"
        message = (
            f"{emoji} <b>Результат проверки</b>\n\n"
            f"<b>Ключ:</b> <code>{key[:20]}...</code>\n"
            f"<b>Статус:</b> {status}\n"
            f"<b>Детали:</b> {detail}"
        )
        self.send_message(message)


# --------------------------------------------------------------------------- main loop


def process_hit(hit: Hit, store: Store, tg: Optional[TelegramNotifier] = None) -> None:
    """Обрабатывает одну находку."""
    if store.repo_count(hit.repo) >= 5:
        return
    
    # Скачиваем файл
    raw_url = hit.url.replace("github.com", "raw.githubusercontent.com").replace("/blob/", "/")
    try:
        r = requests.get(raw_url, timeout=15, headers={"User-Agent": UA})
    except requests.RequestException:
        return
    
    if r.status_code != 200:
        return
    
    text = r.text
    keys = extract_keys(text)
    
    if not keys:
        return
    
    store.bump_repo(hit.repo)
    
    for key, kind, prio in keys:
        if store.known(key):
            continue
        
        store.add(key, kind, prio, hit.repo, hit.path, hit.url)
        log(f"  + {kind}: {key[:20]}... from {hit.repo}/{hit.path}")
        
        # Уведомляем в Telegram
        if tg:
            tg.notify_key_found(key, kind, hit.repo, hit.path, hit.url)


def validate_pending(store: Store, tg: Optional[TelegramNotifier] = None) -> None:
    """Проверяет непроверенные ключи."""
    with store.lock:
        rows = store.conn.execute(
            "SELECT key, kind FROM keys WHERE status IS NULL ORDER BY prio, found_at LIMIT 50"
        ).fetchall()
    
    for key, kind in rows:
        if kind == "anthropic":
            status, detail = check_anthropic_key(key)
        else:
            status, detail = check_openai_key(key)
        
        store.finish(key, status, detail)
        log(f"  ✓ {key[:20]}... → {status}")
        
        # Уведомляем о результате проверки
        if tg and status in STATUS_OK:
            tg.notify_validation_result(key, status, detail)
        
        # Небольшая пауза между проверками
        time.sleep(1)


def main() -> None:
    parser = argparse.ArgumentParser(description="KeyHunt — поиск API-ключей")
    parser.add_argument("--gh-token", help="GitHub Personal Access Token")
    parser.add_argument("--pages", type=int, default=3, help="Максимум страниц на запрос")
    parser.add_argument("--interval", type=int, default=300, help="Интервал цикла (сек)")
    parser.add_argument("--tg-token", help="Токен Telegram бота")
    parser.add_argument("--tg-chat-id", help="Chat ID для уведомлений")
    args = parser.parse_args()
    
    # Загружаем переменные из .env
    load_env()
    
    # Получаем токен GitHub
    # Эта строка читает переменную из среды хоста (Railway/VPS)
gh_token = args.gh_token or os.environ.get("GITHUB_TOKEN")
        # ... после gh_token = args.gh_token or os.environ.get("GITHUB_TOKEN") ...
    
    if not gh_token:
        log("❌ ОШИБКА: GITHUB_TOKEN пуст! Проверьте переменную на хостинге.")
        sys.exit(1)

    log(f"🔍 Проверка токена (длина: {len(gh_token)})...")
    
    # Проверяем, не попал ли туда мусор
    if not gh_token.startswith("ghp_"):
        log(f"❌ ОШИБКА: Токен не начинается с 'ghp_'. Начало: '{gh_token[:10]}'")
        log("💡 Возможно, скопировался лишний текст или пробел.")
        sys.exit(1)

    test_headers = {
        "Authorization": f"token {gh_token}",  # Попробуем формат 'token' вместо 'Bearer'
        "Accept": "application/vnd.github.v3+json"
    }
    
    try:
        r = requests.get("https://api.github.com/user", headers=test_headers, timeout=5)
        log(f"GitHub ответ: {r.status_code}")
        
        if r.status_code == 200:
            log(f"✅ УСПЕХ! Пользователь: {r.json()['login']}")
        elif r.status_code == 401:
            log("❌ ТОКЕН НЕВЕРНЫЙ (401)")
            log("1. Токен удален/отозван на GitHub?")
            log("2. Неправильно скопирован (лишние символы)?")
            log("3. Не выбран scope 'repo' при создании?")
            sys.exit(1)
        else:
            log(f"⚠️ Странный ответ: {r.text[:200]}")
    except Exception as e:
        log(f"❌ Ошибка сети при проверке: {e}")
        sys.exit(1)
    
    # Инициализируем Telegram notifier если указаны данные
    tg_notifier = None
    if args.tg_token and args.tg_chat_id:
        tg_notifier = TelegramNotifier(args.tg_token, args.tg_chat_id)
        log("Telegram уведомления включены")
    elif args.tg_token or args.tg_chat_id:
        log("WARNING: для Telegram уведомлений нужны оба параметра: --tg-token и --tg-chat-id")
    
    store = Store()
    gh = GitHubSource(gh_token)
    grep = GrepAppSource()
    
    log("KeyHunt запущен")
    log(f"Запросы: {len(QUERIES)}")
    log(f"Паттерны: {len(PATTERNS)}")
    
    cycle = 0
    while True:
        cycle += 1
        log(f"=== Цикл {cycle} ===")
        
        # Поиск через GitHub API
        for query in QUERIES:
            for hit in gh.search(query, args.pages):
                process_hit(hit, store, tg_notifier)
        
        # Поиск через grep.app
        for query in QUERIES:
            for hit in grep.search(query, args.pages):
                process_hit(hit, store, tg_notifier)
        
        # Проверка найденных ключей
        validate_pending(store, tg_notifier)
        
        # Статистика
        stats = store.stats()
        log(f"Статистика: {stats}")
        
        # Очистка мёртвых ключей
        deleted = store.wipe_dead()
        if deleted:
            log(f"Удалено мёртвых ключей: {deleted}")
        
        log(f"Следующий цикл через {args.interval}s")
        time.sleep(args.interval)


if __name__ == "__main__":
    main()
