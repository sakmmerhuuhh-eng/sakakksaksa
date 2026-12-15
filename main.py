#!/usr/bin/env python3
# -*- coding: utf-8 -*-

import os
import re
import sys
import fcntl
import sqlite3
import time
import requests
from datetime import datetime, timezone
from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup
from telegram.ext import ApplicationBuilder, ContextTypes, CommandHandler, CallbackQueryHandler

# --- ЗАЩИТА ОТ ДУБЛИКАТОВ (ОБЯЗАТЕЛЬНО ДЛЯ RAILWAY) ---
LOCK_FILE = "/tmp/keyhunt_bot.lock"
try:
    _lock_fd = open(LOCK_FILE, "w")
    fcntl.flock(_lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    _lock_fd.write(str(os.getpid()))
    _lock_fd.flush()
except BlockingIOError:
    print("❌ Бот уже запущен в другом процессе! Выход...")
    sys.exit(0) # Выходим тихо, чтобы не спамить логами
except Exception as e:
    print(f"⚠️ Ошибка создания лока: {e}")

# --- КОНФИГУРАЦИЯ ---
GH_TOKEN = os.environ.get("GITHUB_TOKEN")
TG_TOKEN = os.environ.get("TG_TOKEN")
DB_PATH = "keyhunt.sqlite3"

PATTERNS = [
    ("proj", re.compile(r"\bsk-proj-[A-Za-z0-9_\-]{40,250}")),
    ("legacy", re.compile(r"\bsk-[A-Za-z0-9]{40,64}\b")),
    ("svc", re.compile(r"\bsk-svcacct-[A-Za-z0-9_\-]{40,250}")),
    ("admin", re.compile(r"\bsk-admin-[A-Za-z0-9_\-]{40,250}")),
]

QUERIES = [
    '"sk-proj-" in:file',
    '"OPENAI_API_KEY=sk-" in:file',
    'filename:.env "OPENAI_API_KEY"',
    'filename:config.json "sk-" "openai"',
    'filename:settings.py "OPENAI_API_KEY"',
]

PLACEHOLDER = re.compile(r"(xxxx|your|example|placeholder|changeme|abcdef123)", re.I)

# --- БАЗА ДАННЫХ ---
def init_db():
    conn = sqlite3.connect(DB_PATH)
    conn.execute("""CREATE TABLE IF NOT EXISTS keys (
        key TEXT PRIMARY KEY, kind TEXT, repo TEXT, path TEXT, url TEXT,
        status TEXT, detail TEXT, found_at TEXT
    )""")
    conn.commit()
    return conn

db = init_db()

# --- ПРОВЕРКА КЛЮЧА OPENAI ---
def check_openai_key(key: str):
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    try:
        r = requests.get("https://api.openai.com/v1/models", headers=headers, timeout=10)
        if r.status_code == 200: return "VALID", "Рабочий ключ"
        elif r.status_code == 401: return "DEAD", "Неверный или отозван"
        elif r.status_code == 429: return "VALID", "Рабочий (лимит)"
        else: return "UNKNOWN", f"HTTP {r.status_code}"
    except Exception as e:
        return "ERROR", str(e)

# --- ЛОГИКА ПОИСКА ---
# --- ЛОГИКА ПОИСКА ---
async def run_scan(context: ContextTypes.DEFAULT_TYPE, chat_id: int):
    test_headers = {"Authorization": f"token {GH_TOKEN}", "Accept": "application/vnd.github.v3+json"}
    r = requests.get("https://api.github.com/user", headers=test_headers, timeout=5)
    
    if r.status_code != 200:
        await context.bot.send_message(chat_id, f"❌ Ошибка GitHub токена ({r.status_code})")
        return
        
    user = r.json().get('login')
    await context.bot.send_message(chat_id, f"✅ Токен принят ({user}). Ищу OpenAI ключи...")

    for query in QUERIES:
        page = 1
        while page <= 3: 
            try:
                r = requests.get(
                    "https://api.github.com/search/code",
                    params={"q": query, "per_page": 30, "page": page},
                    headers=test_headers,
                    timeout=15
                )
                
                if r.status_code == 403:
                    reset = int(r.headers.get("X-RateLimit-Reset", 0))
                    wait = max(reset - int(time.time()) + 5, 15)
                    await context.bot.send_message(chat_id, f"⏳ Лимит GitHub. Жду {wait}с...")
                    time.sleep(wait)
                    continue
                    
                if r.status_code != 200: break
                    
                items = r.json().get("items", [])
                if not items: break
                    
                for item in items:
                    raw_url = item["html_url"].replace("github.com", "raw.githubusercontent.com").replace("/blob/", "/")
                    try:
                        code = requests.get(raw_url, timeout=10).text
                    except: continue
                        
                    for kind, pattern in PATTERNS:
                        for match in pattern.finditer(code):
                            key = match.group(0)
                            if PLACEHOLDER.search(key): continue
                                
                            status, detail = check_openai_key(key)
                            
                            if status == "VALID":
                                msg = (
                                    f"✅ <b>РАБОЧИЙ КЛЮЧ [{kind.upper()}]</b>\n\n"
                                    f"<code>{key}</code>\n\n"
                                    f"📂 {item['repository']['full_name']}\n"
                                    f"📄 {item['path']}\n"
                                    f"<a href='{item['html_url']}'>GitHub</a>"
                                )
                                await context.bot.send_message(chat_id, msg, parse_mode="HTML")
                                
                                db.execute("INSERT OR IGNORE INTO keys VALUES (?,?,?,?,?,?,?,?)",
                                    (key, kind, item['repository']['full_name'], 
                                     item['path'], item['html_url'], status, detail, 
                                     datetime.now(timezone.utc).isoformat()))
                                db.commit()
                                
                page += 1
                time.sleep(6)
                
            except Exception as e:
                await context.bot.send_message(chat_id, f"❌ Ошибка: {e}")
                break
                
    await context.bot.send_message(chat_id, "🏁 Поиск завершен.")

# --- ОБРАБОТЧИКИ ---
async def start(update: Update, context: ContextTypes.DEFAULT_TYPE):
    keyboard = [[InlineKeyboardButton("🔍 Запустить поиск", callback_data="scan")]]
    await update.message.reply_text("🤖 <b>KeyHunt Bot</b>\nНажми кнопку:", 
                                   reply_markup=InlineKeyboardMarkup(keyboard), parse_mode="HTML")

async def button_handler(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()
    
    if query.data == "scan":
        # Получаем chat_id из callback_query и передаем в функцию
        chat_id = query.message.chat_id
        context.application.create_task(run_scan(context, chat_id))

# --- ОБРАБОТЧИКИ ---
async def start(update: Update, context: ContextTypes.DEFAULT_TYPE):
    keyboard = [[InlineKeyboardButton("🔍 Запустить поиск", callback_data="scan")]]
    await update.message.reply_text("🤖 <b>KeyHunt Bot</b>\nНажми кнопку:", 
                                   reply_markup=InlineKeyboardMarkup(keyboard), parse_mode="HTML")

async def button_handler(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()
    if query.data == "scan":
        context.application.create_task(run_scan(context))

# --- ЗАПУСК ---
# --- ПРОСТОЙ ЗАПУСК (POLLING) ---
# --- АВТОМАТИЧЕСКИЙ WEBHOOK ДЛЯ RAILWAY ---
# --- АВТОМАТИЧЕСКИЙ WEBHOOK ДЛЯ RAILWAY ---
if __name__ == "__main__":
    if not GH_TOKEN or not TG_TOKEN:
        print("❌ Укажите GITHUB_TOKEN и TG_TOKEN!")
        exit(1)
        
    app = ApplicationBuilder().token(TG_TOKEN).build()
    app.add_handler(CommandHandler("start", start))
    app.add_handler(CallbackQueryHandler(button_handler))
    
    port = int(os.environ.get("PORT", 8000))
    
    # АВТОМАТИЧЕСКИ ПОЛУЧАЕМ ДОМЕН RAILWAY ЧЕРЕЗ ВНУТРЕННИЙ API
    try:
        import urllib.request, json
        req = urllib.request.Request("http://169.254.169.254/metadata/v1/services/self")
        req.add_header("Metadata-Flavor", "Google")
        with urllib.request.urlopen(req, timeout=3) as resp:
            meta = json.loads(resp.read())
            domain = meta.get("domains", [])[0].get("domain")
    except Exception:
        # Fallback если метаданные недоступны (локальный запуск)
        domain = os.environ.get("RAILWAY_PUBLIC_DOMAIN")
    
    if not domain:
        print("❌ Не удалось определить домен. Запускаю Polling как fallback...")
        app.run_polling(drop_pending_updates=True)
    else:
        url_path = f"/wh_{TG_TOKEN.split(':')[0]}"
        webhook_url = f"https://{domain}{url_path}"
        
        print(f"🌐 Webhook активирован: {webhook_url}")
        print(f"   Порт: {port} | Путь: {url_path}")
        
        # Webhook НЕ ИМЕЕТ ПРОБЛЕМ С CONFLICT НА RAILWAY
        app.run_webhook(
            listen="0.0.0.0",
            port=port,
            url_path=url_path,
            webhook_url=webhook_url,
            drop_pending_updates=True,
            allowed_updates=["message", "callback_query"]
        )
