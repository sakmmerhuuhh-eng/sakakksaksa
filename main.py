#!/usr/bin/env python3
# -*- coding: utf-8 -*-

import os
import re
import asyncio
import sqlite3
from datetime import datetime, timezone
from telethon import TelegramClient, events
from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup
from telegram.ext import ApplicationBuilder, ContextTypes, CommandHandler, CallbackQueryHandler

# ============================================
# НАСТРОЙКИ (из переменных окружения Railway)
# ============================================
API_ID = os.environ.get("TG_API_ID", "35175774")
API_HASH = os.environ.get("TG_API_HASH", "919166219f6c1336e4136ed120d01306")
BOT_TOKEN = os.environ.get("TG_BOT_TOKEN", "8735404134:AAFnlEsYXt9wV2vdNRe5z6HyPH4PtQuZ4K0")
PHONE = os.environ.get("TG_PHONE", "+380995332968")  # Номер телефона в формате +380...
DB_PATH = "orders.db"

# Если переменные не заданы — выходим
if not all([API_ID, API_HASH, BOT_TOKEN, PHONE]):
    print("❌ Не заданы переменные: TG_API_ID, TG_API_HASH, TG_BOT_TOKEN, TG_PHONE")
    exit(1)

# ============================================
# КАНАЛЫ ДЛЯ МОНИТОРИНГА
# ============================================
# Добавь сюда username каналов (без @)
# Украинские
UA_CHANNELS = [
    "freelance_ua",
    "work_ua", 
    "it_jobs_ua",
    "freelanceukraine",
    "upwork_ua",
    "jobs_it_ua",
    "dev_ua",
    "python_ua",
    "webdev_ua",
]

# Российские
RU_CHANNELS = [
    "freelance_ru",
    "work_ru",
    "it_jobs_ru",
    "freelanceru",
    "python_ru",
    "webdev_ru",
    "dev_ru",
    "habr_freelance",
]

# Белорусские
BY_CHANNELS = [
    "freelance_by",
    "it_jobs_by",
    "dev_by",
    "minsk_it",
]

# Все каналы вместе
ALL_CHANNELS = UA_CHANNELS + RU_CHANNELS + BY_CHANNELS

# ============================================
# КЛЮЧЕВЫЕ СЛОВА ПО КАТЕГОРИЯМ
# ============================================
CATEGORIES = {
    "🌐 Сайты": [
        "сайт", "website", "landing", "лендинг", "интернет магазин", 
        "интернет-магазин", "web сайт", "веб сайт", "корпоративный сайт",
        "сделать сайт", "нужен сайт", "разработка сайта", "верстка",
        "wordpress", "tilda", "wix", "react сайт", "nextjs", "vue сайт"
    ],
    "🤖 Telegram боты": [
        "telegram бот", "тг бот", "бот для телеграм", "бот телеграм",
        "сделать бота", "нужен бот", "разработка бота", "бот под ключ",
        "telegram bot", "pyrogram", "aiogram", "бот на python",
        "чат бот", "автоответчик", "бот для канала", "бот для магазина"
    ],
    "💻 Программирование": [
        "python", "javascript", "разработчик", "программист", "developer",
        "нужен код", "написать скрипт", "парсер", "скрейпинг", "api",
        "интеграция", "автоматизация", "скрипт", "бот"
    ],
    "🎨 Дизайн": [
        "дизайн", "макет", "figma", "ui/ux", "логотип", "баннер",
        "оформление", "верстка макета"
    ],
}

# Слова-исключения (спам, не заказы)
EXCLUDE_WORDS = [
    "вакансия", "резюме", "ищу работу", "требуется сотрудник",
    "штат", "оформление", "трудовой договор", "полная занятость"
]

# ============================================
# БАЗА ДАННЫХ
# ============================================
def init_db():
    conn = sqlite3.connect(DB_PATH)
    conn.execute("""CREATE TABLE IF NOT EXISTS orders (
        msg_id INTEGER PRIMARY KEY,
        channel TEXT,
        date TEXT,
        text TEXT,
        category TEXT,
        sent INTEGER DEFAULT 0
    )""")
    conn.execute("""CREATE TABLE IF NOT EXISTS user_settings (
        chat_id INTEGER PRIMARY KEY,
        categories TEXT,
        regions TEXT,
        active INTEGER DEFAULT 1
    )""")
    conn.commit()
    return conn

db = init_db()

# ============================================
# ФИЛЬТРАЦИЯ ЗАКАЗОВ
# ============================================
def find_categories(text: str) -> list:
    """Находит подходящие категории для текста."""
    text_lower = text.lower()
    
    # Проверяем исключения
    for word in EXCLUDE_WORDS:
        if word in text_lower:
            return []
    
    found = []
    for category, keywords in CATEGORIES.items():
        for keyword in keywords:
            if keyword in text_lower:
                found.append(category)
                break
    return found

def is_order(text: str) -> bool:
    """Проверяет, похоже ли сообщение на заказ."""
    text_lower = text.lower()
    
    # Маркеры заказа
    order_signals = [
        "нужен", "ищу", "требуется", "заказ", "сделать", "разработать",
        "разработка", "написать", "создать", "тз", "техническое задание",
        "бюджет", "оплата", "цена", "стоимость", "сколько стоит",
        "возьму", "предложения", "отклик", "пишите в лс", "пиши в личку",
        "личку", "лс", "dm", "предложения в лс"
    ]
    
    score = sum(1 for signal in order_signals if signal in text_lower)
    return score >= 2  # Нужно минимум 2 маркера

# ============================================
# TELETHON КЛИЕНТ (чтение каналов)
# ============================================
client = TelegramClient('user_session', API_ID, API_HASH)

async def process_message(event):
    """Обрабатывает новое сообщение из канала."""
    chat = event.chat
    if not chat or not chat.username:
        return
    
    channel = chat.username.lower()
    if channel not in ALL_CHANNELS:
        return
    
    text = event.raw_text or ""
    if len(text) < 30:  # Слишком короткие — не заказы
        return
    
    if not is_order(text):
        return
    
    categories = find_categories(text)
    if not categories:
        return
    
    msg_id = event.id
    date = event.date.isoformat() if event.date else datetime.now(timezone.utc).isoformat()
    
    # Проверяем дубликаты
    if db.execute("SELECT 1 FROM orders WHERE msg_id=?", (msg_id,)).fetchone():
        return
    
    # Сохраняем
    db.execute(
        "INSERT INTO orders (msg_id, channel, date, text, category) VALUES (?,?,?,?,?)",
        (msg_id, channel, date, text[:4000], ",".join(categories))
    )
    db.commit()
    
    # Отправляем всем активным пользователям
    await notify_users(msg_id, channel, date, text, categories)

# ============================================
# УВЕДОМЛЕНИЯ ЧЕРЕЗ BOT API
# ============================================
async def notify_users(msg_id, channel, date, text, categories):
    """Отправляет заказ всем пользователям с нужными категориями."""
    users = db.execute("SELECT chat_id, categories, regions FROM user_settings WHERE active=1").fetchall()
    
    for chat_id, user_cats, user_regions in users:
        user_cats_list = user_cats.split(",") if user_cats else list(CATEGORIES.keys())
        
        # Проверяем совпадение категорий
        if not any(cat in user_cats_list for cat in categories):
            continue
        
        # Определяем регион канала
        if channel in UA_CHANNELS:
            region = "🇺🇦 Украина"
            payment = "💳 Оплата: грн / USDT"
        elif channel in RU_CHANNELS:
            region = "🇷🇺 Россия"
            payment = "💳 Оплата: USDT"
        elif channel in BY_CHANNELS:
            region = "🇧🇾 Беларусь"
            payment = "💳 Оплата: USDT"
        else:
            region = "🌍 Другое"
            payment = "💳 Оплата: USDT"
        
        # Формируем сообщение
        cats_str = " | ".join(categories)
        msg = (
            f"🔔 <b>Новый заказ!</b>\n\n"
            f"<b>Категория:</b> {cats_str}\n"
            f"<b>Канал:</b> @{channel}\n"
            f"<b>Регион:</b> {region}\n"
            f"<b>Дата:</b> {date[:16]}\n\n"
            f"<b>Описание:</b>\n{text[:800]}\n\n"
            f"{payment}\n\n"
            f"👉 <a href='https://t.me/{channel}/{msg_id}'>Открыть в Telegram</a>"
        )
        
        try:
            await bot_app.bot.send_message(chat_id, msg, parse_mode="HTML", disable_web_page_preview=True)
        except Exception as e:
            print(f"Ошибка отправки {chat_id}: {e}")

# ============================================
# BOT API ОБРАБОТЧИКИ
# ============================================
bot_app = None

async def cmd_start(update: Update, context: ContextTypes.DEFAULT_TYPE):
    chat_id = update.message.chat_id
    
    # Регистрируем пользователя
    if not db.execute("SELECT 1 FROM user_settings WHERE chat_id=?", (chat_id,)).fetchone():
        all_cats = ",".join(CATEGORIES.keys())
        all_regions = "UA,RU,BY"
        db.execute(
            "INSERT INTO user_settings (chat_id, categories, regions, active) VALUES (?,?,?,1)",
            (chat_id, all_cats, all_regions)
        )
        db.commit()
    
    keyboard = [
        [InlineKeyboardButton("⚙️ Настройки фильтров", callback_data="settings")],
        [InlineKeyboardButton("📊 Статистика", callback_data="stats")],
        [InlineKeyboardButton("💰 Мои условия оплаты", callback_data="payment")],
        [InlineKeyboardButton("❓ Помощь", callback_data="help")],
    ]
    
    await update.message.reply_text(
        "🤖 <b>Бот для поиска заказов</b>\n\n"
        "Я мониторю каналы с заказами по программированию и скидываю тебе подходящие.\n\n"
        "📡 Мониторинг каналов: Украина 🇺🇦, Россия 🇷🇺, Беларусь 🇧🇾\n"
        "🔍 Категории: Сайты, Telegram боты, Программирование, Дизайн\n\n"
        "Нажми кнопку для настройки:",
        reply_markup=InlineKeyboardMarkup(keyboard),
        parse_mode="HTML"
    )

async def cmd_settings(update: Update, context: ContextTypes.DEFAULT_TYPE):
    chat_id = update.message.chat_id
    user = db.execute("SELECT categories FROM user_settings WHERE chat_id=?", (chat_id,)).fetchone()
    active_cats = user[0].split(",") if user else list(CATEGORIES.keys())
    
    keyboard = []
    for cat in CATEGORIES.keys():
        status = "✅" if cat in active_cats else "⬜"
        keyboard.append([InlineKeyboardButton(f"{status} {cat}", callback_data=f"toggle_{cat}")])
    
    keyboard.append([InlineKeyboardButton("🔙 Назад", callback_data="back_menu")])
    
    await update.message.reply_text(
        "⚙️ <b>Настройка категорий</b>\n\n"
        "Нажми на категорию чтобы включить/выключить:",
        reply_markup=InlineKeyboardMarkup(keyboard),
        parse_mode="HTML"
    )

async def button_handler(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()
    chat_id = query.message.chat_id
    
    if query.data == "back_menu":
        await cmd_start(update, context)
        return
    
    if query.data.startswith("toggle_"):
        cat = query.data.replace("toggle_", "")
        user = db.execute("SELECT categories FROM user_settings WHERE chat_id=?", (chat_id,)).fetchone()
        active = user[0].split(",") if user else []
        
        if cat in active:
            active.remove(cat)
        else:
            active.append(cat)
        
        db.execute("UPDATE user_settings SET categories=? WHERE chat_id=?", 
                  (",".join(active), chat_id))
        db.commit()
        
        await query.edit_message_text(
            f"✅ Категория <b>{cat}</b> {'включена' if cat in active else 'выключена'}",
            parse_mode="HTML"
        )
        return
    
    if query.data == "stats":
        total = db.execute("SELECT COUNT(*) FROM orders").fetchone()[0]
        today = db.execute(
            "SELECT COUNT(*) FROM orders WHERE date LIKE ?", 
            (f"{datetime.now(timezone.utc).date().isoformat()}%",)
        ).fetchone()[0]
        
        await query.edit_message_text(
            f"📊 <b>Статистика</b>\n\n"
            f"📦 Всего заказов в базе: {total}\n"
            f"📅 Сегодня найдено: {today}\n"
            f"📡 Каналов мониторится: {len(ALL_CHANNELS)}",
            parse_mode="HTML"
        )
        return
    
    if query.data == "payment":
        await query.edit_message_text(
            "💰 <b>Твои условия оплаты</b>\n\n"
            "🇺🇦 <b>Украина:</b> грн / USDT (TRC20)\n"
            "🇷🇺🇧🇾 <b>Россия/Беларусь:</b> USDT (TRC20)\n"
            "🇩🇪🇵🇱 <b>Германия/Польша:</b> карта SEPA / USDT\n\n"
            "💡 <b>Совет:</b> при отклике на заказ сразу указывай:\n"
            "• Портфолио (2-3 лучших работы)\n"
            "• Сроки выполнения\n"
            "• Формат оплаты (предоплата 30-50%)\n"
            "• Что входит в цену",
            parse_mode="HTML"
        )
        return
    
    if query.data == "help":
        await query.edit_message_text(
            "❓ <b>Как это работает</b>\n\n"
            "1️⃣ Бот читает сообщения из каналов с заказами\n"
            "2️⃣ Фильтрует по твоим категориям\n"
            "3️⃣ Скидывает подходящие заказы тебе в ЛС\n"
            "4️⃣ Ты откликаешься на заказ напрямую\n\n"
            "⚡ <b>Советы по отклику:</b>\n"
            "• Отвечай быстро (первые 10 минут)\n"
            "• Покажи похожие работы из портфолио\n"
            "• Назови конкретную цену и сроки\n"
            "• Предложи созвон для обсуждения ТЗ\n\n"
            "🎯 <b>Топ каналы для заказов:</b>\n"
            "• @freelance_ua (Украина)\n"
            "• @habr_freelance (РФ)\n"
            "• @python_ru (Python заказы)\n"
            "• @dev_ua (IT Украина)",
            parse_mode="HTML"
        )
        return

# ============================================
# ЗАПУСК
# ============================================
async def main():
    global bot_app
    
    # Запускаем Bot API
    bot_app = ApplicationBuilder().token(BOT_TOKEN).build()
    bot_app.add_handler(CommandHandler("start", cmd_start))
    bot_app.add_handler(CommandHandler("settings", cmd_settings))
    bot_app.add_handler(CallbackQueryHandler(button_handler))
    
    # Запускаем Telethon клиент
    await client.start(phone=PHONE)
    print("✅ Telethon клиент авторизован")
    
    # Подписываемся на сообщения из каналов
    @client.on(events.NewMessage(chats=ALL_CHANNELS))
    async def handler(event):
        await process_message(event)
    
    print(f"📡 Мониторинг {len(ALL_CHANNELS)} каналов запущен")
    print("🤖 Bot API запущен")
    
    # Запускаем оба клиента параллельно
    await asyncio.gather(
        client.run_until_disconnected(),
        bot_app.initialize(),
        bot_app.start(),
        bot_app.updater.start_polling(drop_pending_updates=True),
    )

if __name__ == "__main__":
    asyncio.run(main())
