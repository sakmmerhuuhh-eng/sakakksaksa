
import asyncio
import html
import logging
import os
import re

from decimal import Decimal, InvalidOperation
from urllib.parse import urlparse

import aiosqlite

from aiogram import Bot, Dispatcher, F
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode, ChatType
from aiogram.filters import Command
from aiogram.types import (
    Message,
    CallbackQuery,
    BusinessConnection,
    InlineKeyboardMarkup,
    InlineKeyboardButton,
)

# =====================================================
# CONFIG
# =====================================================

BOT_TOKEN = os.getenv("BOT_TOKEN", "9145495371:AAGavzh4VGX2zEW0znes8P7BLQACKBFgrDs")
ADMIN_USERNAME = "zfthg"
ADMIN_ID = int(os.getenv("ADMIN_ID", "0") or "0")

DB_NAME = "offers.db"

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(message)s"
)

log = logging.getLogger("NFTOfferBot")

bot = Bot(
    token=BOT_TOKEN,
    default=DefaultBotProperties(
        parse_mode=ParseMode.HTML
    )
)

dp = Dispatcher()

# Состояния ввода администратора
admin_waiting = {}


# =====================================================
# DATABASE
# =====================================================

async def init_db():

    async with aiosqlite.connect(DB_NAME) as db:

        await db.executescript("""
        CREATE TABLE IF NOT EXISTS users (
            user_id INTEGER PRIMARY KEY,
            username TEXT,
            full_name TEXT
        );

        CREATE TABLE IF NOT EXISTS admins (
            user_id INTEGER PRIMARY KEY
        );

        CREATE TABLE IF NOT EXISTS allowed_users (
            user_id INTEGER PRIMARY KEY,
            username TEXT,
            added_by INTEGER
        );

        CREATE TABLE IF NOT EXISTS connections (
            connection_id TEXT PRIMARY KEY,
            owner_id INTEGER,
            username TEXT,
            enabled INTEGER DEFAULT 1,
            can_reply INTEGER DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS business_chats (
            connection_id TEXT,
            chat_id INTEGER,
            username TEXT,
            full_name TEXT,
            last_message TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (connection_id, chat_id)
        );

        CREATE TABLE IF NOT EXISTS offers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            connection_id TEXT,
            owner_id INTEGER,
            buyer_id INTEGER,
            buyer_username TEXT,
            buyer_name TEXT,
            chat_id INTEGER,
            message_id INTEGER,
            nft_url TEXT,
            nft_name TEXT,
            amount TEXT,
            currency TEXT,
            status TEXT DEFAULT 'pending',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        """)

        if ADMIN_ID:
            await db.execute(
                "INSERT OR IGNORE INTO admins (user_id) VALUES (?)",
                (ADMIN_ID,)
            )

        await db.commit()

    log.info("Database initialized")


# =====================================================
# USERS AND ACCESS
# =====================================================

async def save_user(user):

    if not user:
        return

    async with aiosqlite.connect(DB_NAME) as db:

        await db.execute("""
        INSERT OR REPLACE INTO users
        (user_id, username, full_name)
        VALUES (?, ?, ?)
        """, (
            user.id,
            user.username,
            user.full_name
        ))

        # Первичная регистрация главного администратора
        if (user.username or "").lower() == ADMIN_USERNAME.lower():

            await db.execute(
                "INSERT OR IGNORE INTO admins (user_id) VALUES (?)",
                (user.id,)
            )

            log.info("Main admin registered: %s", user.id)

        await db.commit()


async def is_admin(user_id):

    async with aiosqlite.connect(DB_NAME) as db:

        cur = await db.execute(
            "SELECT 1 FROM admins WHERE user_id = ?",
            (user_id,)
        )

        return await cur.fetchone() is not None


async def is_allowed(user_id):

    if await is_admin(user_id):
        return True

    async with aiosqlite.connect(DB_NAME) as db:

        cur = await db.execute(
            "SELECT 1 FROM allowed_users WHERE user_id = ?",
            (user_id,)
        )

        return await cur.fetchone() is not None


async def get_connection(connection_id):

    async with aiosqlite.connect(DB_NAME) as db:

        db.row_factory = aiosqlite.Row

        cur = await db.execute(
            "SELECT * FROM connections WHERE connection_id = ?",
            (connection_id,)
        )

        return await cur.fetchone()


async def get_user_connection(user_id):

    async with aiosqlite.connect(DB_NAME) as db:

        db.row_factory = aiosqlite.Row

        cur = await db.execute("""
        SELECT *
        FROM connections
        WHERE owner_id = ?
        AND enabled = 1
        AND can_reply = 1
        ORDER BY rowid DESC
        LIMIT 1
        """, (user_id,))

        return await cur.fetchone()


async def get_offer(offer_id):

    async with aiosqlite.connect(DB_NAME) as db:

        db.row_factory = aiosqlite.Row

        cur = await db.execute(
            "SELECT * FROM offers WHERE id = ?",
            (offer_id,)
        )

        return await cur.fetchone()


# =====================================================
# NFT PARSER
# =====================================================

def parse_nft(url):

    parsed = urlparse(url)

    if parsed.scheme != "https":
        raise ValueError("Используй HTTPS-ссылку.")

    if parsed.netloc.lower() not in ("t.me", "www.t.me"):
        raise ValueError("Поддерживаются только Telegram-ссылки.")

    parts = parsed.path.strip("/").split("/")

    if len(parts) != 2 or parts[0].lower() != "nft":
        raise ValueError(
            "Формат ссылки: https://t.me/nft/Название-123"
        )

    slug = parts[1]

    if not re.fullmatch(r"[a-zA-Z0-9_-]+", slug):
        raise ValueError("Некорректный NFT slug.")

    match = re.match(r"^(.+?)[_-](\d+)$", slug)

    if match:

        model = (
            match.group(1)
            .replace("_", " ")
            .replace("-", " ")
        )

        return f"{model} #{match.group(2)}"

    return slug.replace("_", " ").replace("-", " ")


def validate_amount(value, currency):

    try:
        amount = Decimal(value)
    except InvalidOperation:
        raise ValueError("Некорректная сумма.")

    if not amount.is_finite() or amount <= 0:
        raise ValueError("Сумма должна быть больше нуля.")

    if amount > Decimal("1000000000"):
        raise ValueError("Слишком большая сумма.")

    if currency == "star":
        if amount != amount.to_integral_value():
            raise ValueError("Количество Stars должно быть целым.")

    elif currency == "ton":
        if amount.as_tuple().exponent < -9:
            raise ValueError("TON поддерживает максимум 9 знаков после точки.")

    return amount


def currency_emoji(currency):

    return "⭐" if currency == "star" else "💎"


# =====================================================
# KEYBOARDS
# =====================================================

def offer_keyboard(offer_id):

    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text="✓ Принять",
                    callback_data=f"accept:{offer_id}"
                ),
                InlineKeyboardButton(
                    text="✕ Отклонить",
                    callback_data=f"decline:{offer_id}"
                )
            ]
        ]
    )


def accepted_keyboard(offer_id, owner_id, owner_username):

    if owner_username:

        url = f"https://t.me/{owner_username}"

    else:

        url = f"tg://user?id={owner_id}"

    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text="Передать покупателю",
                    url=url
                )
            ],
            [
                InlineKeyboardButton(
                    text="Как передать?",
                    callback_data=f"help:{offer_id}"
                )
            ]
        ]
    )


def admin_keyboard():

    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text="➕ Добавить пользователя",
                    callback_data="admin:add"
                )
            ],
            [
                InlineKeyboardButton(
                    text="➖ Удалить пользователя",
                    callback_data="admin:remove"
                )
            ],
            [
                InlineKeyboardButton(
                    text="👥 Список пользователей",
                    callback_data="admin:list"
                )
            ],
            [
                InlineKeyboardButton(
                    text="📊 Статистика",
                    callback_data="admin:stats"
                )
            ]
        ]
    )


# =====================================================
# START
# =====================================================

@dp.message(Command("start"))
async def cmd_start(message: Message):

    await save_user(message.from_user)

    if await is_admin(message.from_user.id):

        text = (
            "👑 <b>NFT Offer Bot</b>\n\n"
            "Привет, главный администратор!\n\n"
            "Используй /admin для управления ботом.\n\n"
            "Команда создания оффера:\n"
            "<code>/off @username ссылка сумма star/ton</code>"
        )

    elif await is_allowed(message.from_user.id):

        text = (
            "👋 <b>NFT Offer Bot</b>\n\n"
            "Твой доступ активен.\n\n"
            "Для начала работы подключи свой "
            "Telegram Business к боту.\n\n"
            "Используй /help для получения инструкций."
        )

    else:

        text = (
            "👋 <b>NFT Offer Bot</b>\n\n"
            "У тебя пока нет доступа.\n\n"
            "Обратись к администратору."
        )

    await message.answer(text)


@dp.message(Command("help"))
async def cmd_help(message: Message):

    await save_user(message.from_user)

    await message.answer(
        "📖 <b>Инструкция</b>\n\n"
        "<b>Создание оффера:</b>\n"
        "<code>/off @username NFT_LINK AMOUNT star/ton</code>\n\n"
        "<b>Пример:</b>\n"
        "<code>/off @username https://t.me/nft/StellarRocket-110699 1500 ton</code>\n\n"
        "<b>Валюты:</b>\n"
        "⭐ star — Telegram Stars\n"
        "💎 ton — TON\n\n"
        "Человек должен предварительно написать "
        "твоему Business-аккаунту."
    )


# =====================================================
# ADMIN PANEL
# =====================================================

@dp.message(Command("admin"))
async def cmd_admin(message: Message):

    await save_user(message.from_user)

    if not await is_admin(message.from_user.id):

        await message.answer("⛔ Доступ запрещён.")

        return

    await message.answer(
        "👑 <b>Панель администратора</b>\n\n"
        "Управление доступом пользователей.",
        reply_markup=admin_keyboard()
    )


@dp.callback_query(F.data.startswith("admin:"))
async def admin_callback(callback: CallbackQuery):

    if not await is_admin(callback.from_user.id):

        await callback.answer("Нет доступа.", show_alert=True)

        return

    action = callback.data.split(":")[1]

    if action == "add":

        admin_waiting[callback.from_user.id] = "add"

        await callback.message.answer(
            "➕ <b>Добавление пользователя</b>\n\n"
            "Отправь его Telegram ID или @username.\n\n"
            "Важно: пользователь должен предварительно "
            "запустить бота через /start."
        )

    elif action == "remove":

        async with aiosqlite.connect(DB_NAME) as db:

            cur = await db.execute("""
            SELECT user_id, username
            FROM allowed_users
            ORDER BY user_id
            """)

            users = await cur.fetchall()

        if not users:

            await callback.message.answer(
                "Список разрешённых пользователей пуст."
            )

        else:

            buttons = []

            for user_id, username in users:

                buttons.append([
                    InlineKeyboardButton(
                        text=f"❌ {username or user_id}",
                        callback_data=f"remove:{user_id}"
                    )
                ])

            await callback.message.answer(
                "Выбери пользователя для удаления:",
                reply_markup=InlineKeyboardMarkup(
                    inline_keyboard=buttons
                )
            )

    elif action == "list":

        async with aiosqlite.connect(DB_NAME) as db:

            cur = await db.execute("""
            SELECT user_id, username
            FROM allowed_users
            ORDER BY user_id
            """)

            users = await cur.fetchall()

        if not users:

            text = "Список пользователей пуст."

        else:

            lines = []

            for user_id, username in users:

                name = f"@{username}" if username else str(user_id)

                lines.append(
                    f"• {html.escape(name)} — "
                    f"<code>{user_id}</code>"
                )

            text = (
                "👥 <b>Пользователи с доступом:</b>\n\n"
                + "\n".join(lines)
            )

        await callback.message.answer(text)

    elif action == "stats":

        async with aiosqlite.connect(DB_NAME) as db:

            total_users = await (
                await db.execute(
                    "SELECT COUNT(*) FROM users"
                )
            ).fetchone()

            total_allowed = await (
                await db.execute(
                    "SELECT COUNT(*) FROM allowed_users"
                )
            ).fetchone()

            total_offers = await (
                await db.execute(
                    "SELECT COUNT(*) FROM offers"
                )
            ).fetchone()

            accepted = await (
                await db.execute(
                    "SELECT COUNT(*) FROM offers WHERE status='accepted'"
                )
            ).fetchone()

            declined = await (
                await db.execute(
                    "SELECT COUNT(*) FROM offers WHERE status='declined'"
                )
            ).fetchone()

        await callback.message.answer(
            "📊 <b>Статистика</b>\n\n"
            f"Пользователей: <b>{total_users[0]}</b>\n"
            f"С доступом: <b>{total_allowed[0]}</b>\n"
            f"Всего офферов: <b>{total_offers[0]}</b>\n"
            f"Принято: <b>{accepted[0]}</b>\n"
            f"Отклонено: <b>{declined[0]}</b>"
        )

    await callback.answer()


# =====================================================
# ADMIN INPUT
# =====================================================

@dp.message(F.text & ~F.text.startswith("/"))
async def admin_text_input(message: Message):

    user_id = message.from_user.id

    if user_id not in admin_waiting:
        return

    if not await is_admin(user_id):

        admin_waiting.pop(user_id, None)

        return

    action = admin_waiting.pop(user_id)

    if action != "add":
        return

    value = message.text.strip()

    value = value.removeprefix("https://t.me/")
    value = value.removeprefix("http://t.me/")
    value = value.lstrip("@")

    async with aiosqlite.connect(DB_NAME) as db:

        if value.isdigit():

            cur = await db.execute(
                "SELECT user_id, username FROM users WHERE user_id = ?",
                (int(value),)
            )

        else:

            cur = await db.execute("""
            SELECT user_id, username
            FROM users
            WHERE LOWER(username) = LOWER(?)
            """, (value,))

        target = await cur.fetchone()

        if not target:

            await message.answer(
                "❌ Пользователь не найден.\n\n"
                "Пусть сначала отправит боту /start."
            )

            return

        target_id, target_username = target

        if await is_admin(target_id):

            await message.answer(
                "Этот пользователь уже является администратором."
            )

            return

        await db.execute("""
        INSERT OR REPLACE INTO allowed_users
        (user_id, username, added_by)
        VALUES (?, ?, ?)
        """, (
            target_id,
            target_username,
            user_id
        ))

        await db.commit()

    await message.answer(
        "✅ <b>Пользователь добавлен!</b>\n\n"
        f"Username: @{html.escape(target_username or 'не указан')}\n"
        f"ID: <code>{target_id}</code>"
    )

    try:

        await bot.send_message(
            target_id,
            "✅ <b>Тебе выдан доступ к NFT Offer Bot!</b>\n\n"
            "Теперь можешь подключить Telegram Business."
        )

    except Exception as e:

        log.warning("Could not notify user %s: %s", target_id, e)


# =====================================================
# REMOVE USER
# =====================================================

@dp.callback_query(F.data.startswith("remove:"))
async def remove_user(callback: CallbackQuery):

    if not await is_admin(callback.from_user.id):

        await callback.answer("Нет доступа.", show_alert=True)

        return

    try:

        target_id = int(callback.data.split(":")[1])

    except ValueError:

        await callback.answer("Некорректный ID.")

        return

    async with aiosqlite.connect(DB_NAME) as db:

        await db.execute(
            "DELETE FROM allowed_users WHERE user_id = ?",
            (target_id,)
        )

        await db.commit()

    await callback.answer("Пользователь удалён.")

    await callback.message.answer(
        f"✅ Доступ пользователя "
        f"<code>{target_id}</code> удалён."
    )


# =====================================================
# BUSINESS CONNECTION
# =====================================================

@dp.business_connection()
async def business_connected(connection: BusinessConnection):

    await save_user(connection.user)

    rights = connection.rights

    can_reply = bool(
        rights and getattr(rights, "can_reply", False)
    )

    async with aiosqlite.connect(DB_NAME) as db:

        await db.execute("""
        INSERT OR REPLACE INTO connections
        (connection_id, owner_id, username, enabled, can_reply)
        VALUES (?, ?, ?, ?, ?)
        """, (
            connection.id,
            connection.user.id,
            connection.user.username,
            int(connection.is_enabled),
            int(can_reply)
        ))

        await db.commit()

    log.info(
        "Business connection: owner=%s enabled=%s can_reply=%s",
        connection.user.id,
        connection.is_enabled,
        can_reply
    )


# =====================================================
# BUSINESS INCOMING MESSAGES
# =====================================================

@dp.business_message()
async def business_message(message: Message):

    connection_id = message.business_connection_id

    if not connection_id:
        return

    connection = await get_connection(connection_id)

    if not connection:
        log.warning(
            "Unknown business connection: %s",
            connection_id
        )
        return

    if not connection["enabled"]:
        return

    if not connection["can_reply"]:
        return

    # Только приватные чаты
    if message.chat.type != ChatType.PRIVATE:
        return

    # Не сохраняем исходящие сообщения самого владельца
    if message.from_user and message.from_user.id == connection["owner_id"]:
        return

    # Запоминаем пользователя, который написал бизнес-аккаунту
    async with aiosqlite.connect(DB_NAME) as db:

        await db.execute("""
        INSERT INTO business_chats (
            connection_id,
            chat_id,
            username,
            full_name,
            last_message
        )
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)

        ON CONFLICT(connection_id, chat_id)
        DO UPDATE SET
            username = excluded.username,
            full_name = excluded.full_name,
            last_message = CURRENT_TIMESTAMP
        """, (
            connection_id,
            message.chat.id,
            message.chat.username,
            message.chat.full_name
        ))

        await db.commit()

    log.info(
        "Business chat saved: %s @%s",
        message.chat.id,
        message.chat.username
    )


# =====================================================
# CREATE OFFER FROM BOT PRIVATE CHAT
# =====================================================

@dp.message(Command("off"))
async def cmd_offer(message: Message):

    await save_user(message.from_user)

    if not await is_allowed(message.from_user.id):

        await message.answer(
            "⛔ <b>Нет доступа.</b>\n\n"
            "Обратись к администратору."
        )

        return

    args = message.text.split()

    if len(args) != 5:

        await message.answer(
            "❌ <b>Неверный формат.</b>\n\n"
            "Используй:\n"
            "<code>/off @username NFT_LINK AMOUNT star/ton</code>\n\n"
            "Пример:\n"
            "<code>/off @username "
            "https://t.me/nft/StellarRocket-110699 "
            "1500 ton</code>"
        )

        return

    _, target, nft_url, amount_raw, currency = args

    target = target.strip()
    currency = currency.lower()

    if target.startswith("@"):
        target = target[1:]

    if currency not in ("star", "ton"):

        await message.answer(
            "❌ Валюта должна быть star или ton."
        )

        return

    try:

        amount = validate_amount(amount_raw, currency)

    except ValueError as e:

        await message.answer(
            f"❌ {html.escape(str(e))}"
        )

        return

    try:

        nft_name = parse_nft(nft_url)

    except ValueError as e:

        await message.answer(
            f"❌ {html.escape(str(e))}"
        )

        return

    # Получаем Business Connection отправителя
    connection = await get_user_connection(message.from_user.id)

    if not connection:

        await message.answer(
            "❌ <b>Business не подключён или нет права отвечать.</b>\n\n"
            "Подключи бота к Telegram Business и разреши "
            "ему отвечать на сообщения."
        )

        return

    # Ищем сохранённый чат получателя
    async with aiosqlite.connect(DB_NAME) as db:

        db.row_factory = aiosqlite.Row

        if target.isdigit():

            cur = await db.execute("""
            SELECT *
            FROM business_chats
            WHERE connection_id = ?
            AND chat_id = ?
            """, (
                connection["connection_id"],
                int(target)
            ))

        else:

            cur = await db.execute("""
            SELECT *
            FROM business_chats
            WHERE connection_id = ?
            AND LOWER(username) = LOWER(?)
            """, (
                connection["connection_id"],
                target
            ))

        recipient = await cur.fetchone()

    if not recipient:

        await message.answer(
            "❌ <b>Чат не найден.</b>\n\n"
            f"Пользователь: <code>{html.escape(target)}</code>\n\n"
            "Возможные причины:\n"
            "• Пользователь ещё не писал бизнес-аккаунту.\n"
            "• Бот ещё не получил его сообщение.\n"
            "• Username указан неправильно.\n\n"
            "Попроси пользователя написать бизнес-аккаунту "
            "и повтори команду."
        )

        return

    owner_id = connection["owner_id"]
    owner_username = connection["username"]

    owner_name = (
        f"@{owner_username}"
        if owner_username
        else f"User {owner_id}"
    )

    emoji = currency_emoji(currency)

    # Сохраняем оффер
    async with aiosqlite.connect(DB_NAME) as db:

        cur = await db.execute("""
        INSERT INTO offers (
            connection_id,
            owner_id,
            buyer_id,
            buyer_username,
            buyer_name,
            chat_id,
            nft_url,
            nft_name,
            amount,
            currency,
            status
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
        """, (
            connection["connection_id"],
            owner_id,
            recipient["chat_id"],
            recipient["username"],
            recipient["full_name"],
            recipient["chat_id"],
            nft_url,
            nft_name,
            amount_raw,
            currency
        ))

        offer_id = cur.lastrowid

        await db.commit()

    offer_text = (
        f"👤 <b>{html.escape(owner_name)}</b> предлагает вам "
        f"<b>{amount_raw} {emoji}</b> за\n\n"
        f"🎁 <b>{html.escape(nft_name)}</b>\n\n"
        "📋 <i>Предложение о покупке NFT</i>"
    )

    await message.answer(
        "⏳ Отправляю предложение..."
    )

    try:

        sent = await bot.send_message(
            chat_id=recipient["chat_id"],
            business_connection_id=connection["connection_id"],
            text=offer_text,
            reply_markup=offer_keyboard(offer_id)
        )

        async with aiosqlite.connect(DB_NAME) as db:

            await db.execute("""
            UPDATE offers
            SET message_id = ?
            WHERE id = ?
            """, (
                sent.message_id,
                offer_id
            ))

            await db.commit()

        await message.answer(
            "✅ <b>Оффер успешно отправлен!</b>\n\n"
            f"ID: <code>#{offer_id}</code>\n"
            f"Получатель: "
            f"<b>{html.escape(recipient['full_name'] or target)}</b>\n"
            f"NFT: <b>{html.escape(nft_name)}</b>\n"
            f"Сумма: <b>{amount_raw} {emoji}</b>"
        )

        log.info(
            "Offer #%s sent to %s",
            offer_id,
            recipient["chat_id"]
        )

    except Exception as e:

        log.exception("Offer delivery failed")

        async with aiosqlite.connect(DB_NAME) as db:

            await db.execute("""
            UPDATE offers
            SET status = 'failed'
            WHERE id = ?
            """, (offer_id,))

            await db.commit()

        await message.answer(
            "❌ <b>Не удалось отправить оффер.</b>\n\n"
            f"<code>{html.escape(str(e))[:2500]}</code>"
        )


# =====================================================
# ACCEPT / DECLINE
# =====================================================

@dp.callback_query(
    F.data.regexp(r"^(accept|decline):\d+$")
)
async def offer_action(callback: CallbackQuery):

    action, raw_id = callback.data.split(":", 1)

    offer_id = int(raw_id)

    offer = await get_offer(offer_id)

    if not offer:

        await callback.answer(
            "Оффер не найден.",
            show_alert=True
        )

        return

    # Проверяем получателя
    if callback.from_user.id != offer["buyer_id"]:

        await callback.answer(
            "Это предложение адресовано другому пользователю.",
            show_alert=True
        )

        return

    if offer["status"] != "pending":

        await callback.answer(
            "Предложение уже обработано.",
            show_alert=True
        )

        return

    if action == "decline":

        new_status = "declined"

        text = (
            "❌ <b>Предложение отклонено</b>\n\n"
            f"🎁 <b>{html.escape(offer['nft_name'])}</b>\n"
            f"💰 {offer['amount']} "
            f"{currency_emoji(offer['currency'])}\n\n"
            "Статус: <b>Отклонено</b>"
        )

        keyboard = None

    else:

        new_status = "accepted"

        connection = await get_connection(
            offer["connection_id"]
        )

        owner_username = (
            connection["username"]
            if connection else None
        )

        buyer_name = (
            f"@{offer['buyer_username']}"
            if offer["buyer_username"]
            else offer["buyer_name"]
        )

        text = (
            "✅ <b>Предложение принято!</b>\n\n"
            f"🎁 <b>{html.escape(offer['nft_name'])}</b>\n\n"
            f"Покупатель: <b>{html.escape(buyer_name or 'Пользователь')}</b>\n"
            f"Сумма: <b>{offer['amount']} "
            f"{currency_emoji(offer['currency'])}</b>\n\n"
            "Предложение принято. Теперь можно перейти "
            "к передаче NFT. Проверьте получателя перед подтверждением."
        )

        keyboard = accepted_keyboard(
            offer_id,
            offer["owner_id"],
            owner_username
        )

    # Атомарное обновление статуса
    async with aiosqlite.connect(DB_NAME) as db:

        cur = await db.execute("""
        UPDATE offers
        SET status = ?
        WHERE id = ?
        AND status = 'pending'
        """, (
            new_status,
            offer_id
        ))

        await db.commit()

        if cur.rowcount != 1:

            await callback.answer(
                "Предложение уже обработано.",
                show_alert=True
            )

            return

    try:

        await bot.edit_message_text(
            chat_id=offer["chat_id"],
            message_id=offer["message_id"],
            business_connection_id=offer["connection_id"],
            text=text,
            reply_markup=keyboard
        )

    except Exception:

        log.exception(
            "Could not edit offer #%s",
            offer_id
        )

    await callback.answer(
        "Предложение отклонено."
        if action == "decline"
        else "Предложение принято!"
    )

    log.info(
        "Offer #%s status: %s",
        offer_id,
        new_status
    )


# =====================================================
# HOW TO TRANSFER
# =====================================================

@dp.callback_query(F.data.startswith("help:"))
async def transfer_help(callback: CallbackQuery):

    try:

        offer_id = int(callback.data.split(":")[1])

    except (ValueError, IndexError):

        await callback.answer("Некорректный запрос.")

        return

    offer = await get_offer(offer_id)

    if not offer:

        await callback.answer(
            "Оффер не найден.",
            show_alert=True
        )

        return

    if callback.from_user.id != offer["buyer_id"]:

        await callback.answer(
            "Нет доступа.",
            show_alert=True
        )

        return

    if offer["status"] != "accepted":

        await callback.answer(
            "Сначала необходимо принять предложение.",
            show_alert=True
        )

        return

    await callback.answer(
        "Откройте раздел подарков Telegram, выберите нужный "
        "NFT и используйте функцию передачи. Перед подтверждением "
        "обязательно проверьте получателя.",
        show_alert=True
    )


# =====================================================
# STARTUP
# =====================================================

async def main():

    if not BOT_TOKEN or BOT_TOKEN == "ВСТАВЬ_ТОКЕН":

        raise RuntimeError(
            "Укажи BOT_TOKEN в переменной окружения."
        )

    await init_db()

    me = await bot.get_me()

    log.info("=" * 45)
    log.info("NFT OFFER BOT")
    log.info("Bot: @%s", me.username)
    log.info(
        "Business support: %s",
        me.can_connect_to_business
    )
    log.info("=" * 45)

    if not me.can_connect_to_business:

        log.warning(
            "Business Mode is not enabled in BotFather!"
        )

    await dp.start_polling(
        bot,
        allowed_updates=dp.resolve_used_update_types()
    )


if __name__ == "__main__":

    try:

        asyncio.run(main())

    except KeyboardInterrupt:

        log.info("Bot stopped.")
