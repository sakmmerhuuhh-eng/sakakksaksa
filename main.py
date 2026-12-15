#!/usr/bin/env python3
# -*- coding: utf-8 -*-

import os
import re
import sqlite3
import time
import requests
from datetime import datetime, timezone
from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup
from telegram.ext import ApplicationBuilder, ContextTypes, CommandHandler, CallbackQueryHandler

# --- КОНФИГУРАЦИЯ ---
GH_TOKEN = os.environ.get("GITHUB_TOKEN")
TG_TOKEN = os.environ.get("TG_TOKEN")
DB_PATH = "keyhunt.sqlite3"

# Только реальные форматы ключей OpenAI (Claude полностью удален)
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
        if r.status_code == 200:
            return "VALID", "Рабочий ключ"
        elif r.status_code == 401:
            return "DEAD", "Неверный или отозван"
        elif r.status_code == 429:
            return "VALID", "Рабочий (лимит запросов)"
        else:
            return "UNKNOWN", f"HTTP {r.status_code}"
    except Exception as e:
        return "ERROR", str(e)

# --- ЛОГИКА ПОИСКА И ОТПРАВКИ ---
async def run_scan(context: ContextTypes.DEFAULT_TYPE):
    chat_id = context.job.chat_id
    
    # Проверка токена GitHub перед стартом
    test_headers = {"Authorization": f"token {GH_TOKEN}", "Accept": "application/vnd.github.v3+json"}
    r = requests.get("https://api.github.com/user", headers=test_headers, timeout=5)
    
    if r.status_code != 200:
        await context.bot.send_message(chat_id, f"❌ Ошибка GitHub токена (статус {r.status_code}). Проверь права 'repo'.")
        return
        
    user = r.json().get('login')
    await context.bot.send_message(chat_id, f"✅ Токен принят ({user}). Начинаю поиск OpenAI ключей...")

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
                
                # Обработка Rate Limit
                if r.status_code == 403:
                    reset = int(r.headers.get("X-RateLimit-Reset", 0))
                    wait = max(reset - int(time.time()) + 5, 15)
                    await context.bot.send_message(chat_id, f"⏳ Лимит GitHub. Жду {wait} сек...")
                    time.sleep(wait)
                    continue
                    
                if r.status_code != 200:
                    break
                    
                items = r.json().get("items", [])
                if not items:
                    break
                    
                for item in items:
                    raw_url = item["html_url"].replace("github.com", "raw.githubusercontent.com").replace("/blob/", "/")
                    try:
                        code = requests.get(raw_url, timeout=10).text
                    except:
                        continue
                        
                    for kind, pattern in PATTERNS:
                        for match in pattern.finditer(code):
                            key = match.group(0)
                            
                            # Пропускаем фейки/примеры
                            if PLACEHOLDER.search(key):
                                continue
                                
                            # Проверяем валидность ПЕРЕД отправкой
                            status, detail = check_openai_key(key)
                            
                            # Отправляем ТОЛЬКО РАБОЧИЕ ключи ПОЛНОСТЬЮ
                            if status == "VALID":
                                msg = (
                                    f"✅ <b>НАЙДЕН РАБОЧИЙ КЛЮЧ [{kind.upper()}]</b>\n\n"
                                    f"<b>КЛЮЧ:</b>\n<code>{key}</code>\n\n"
                                    f"<b>РЕПО:</b> {item['repository']['full_name']}\n"
                                    f"<b>ФАЙЛ:</b> {item['path']}\n"
                                    f"<a href='{item['html_url']}'>Открыть на GitHub</a>"
                                )
                                await context.bot.send_message(chat_id, msg, parse_mode="HTML")
                                
                                # Сохраняем в БД
                                db.execute(
                                    "INSERT OR IGNORE INTO keys VALUES (?,?,?,?,?,?,?,?)",
                                    (key, kind, item['repository']['full_name'], 
                                     item['path'], item['html_url'], status, detail, 
                                     datetime.now(timezone.utc).isoformat())
                                )
                                db.commit()
                                
                page += 1
                time.sleep(6) # Пауза между страницами
                
            except Exception as e:
                await context.bot.send_message(chat_id, f"❌ Ошибка поиска: {e}")
                break
                
    await context.bot.send_message(chat_id, "🏁 Цикл поиска завершен. Жду следующую команду...")

# --- ОБРАБОТЧИКИ КОМАНД ---
async def start(update: Update, context: ContextTypes.DEFAULT_TYPE):
    keyboard = [[InlineKeyboardButton("🔍 Запустить поиск OpenAI", callback_data="scan")]]
    reply_markup = InlineKeyboardMarkup(keyboard)
    await update.message.reply_text("🤖 <b>KeyHunt Bot (OpenAI Only)</b>\nНажми кнопку ниже для запуска:", 
                                   reply_markup=reply_markup, parse_mode="HTML")

async def button_handler(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()
    
    if query.data == "scan":
        # Запускаем сканирование асинхронно, чтобы бот не завис
        context.application.create_task(run_scan(context))

# --- ЗАПУСК ---
if __name__ == "__main__":
    if not GH_TOKEN or not TG_TOKEN:
        print("❌ Укажите GITHUB_TOKEN и TG_TOKEN в переменных окружения!")
        exit(1)
        
    app = ApplicationBuilder().token(TG_TOKEN).build()
    
    app.add_handler(CommandHandler("start", start))
    app.add_handler(CallbackQueryHandler(button_handler))
    
    print("✅ Бот запущен! Напишите /start в Telegram")
    app.run_polling()
