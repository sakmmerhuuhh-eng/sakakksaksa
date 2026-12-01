
import asyncio
import html
import os
import re
from urllib.parse import urlparse

import aiosqlite

from aiogram import Bot, Dispatcher, F
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode, ChatType
from aiogram.filters import Command
from aiogram.types import (
    Message, CallbackQuery, BusinessConnection,
    InlineKeyboardMarkup, InlineKeyboardButton
)

# ==========================================
# CONFIG
# ==========================================

TOKEN = os.getenv("BOT_TOKEN", "9145495371:AAGavzh4VGX2zEW0znes8P7BLQACKBFgrDs")
ADMIN_USERNAME = "zfthg"
DB = "offers.db"

bot = Bot(
    TOKEN,
    default=DefaultBotProperties(parse_mode=ParseMode.HTML)
)
dp = Dispatcher()

# Действия, ожидаемые от администратора
admin_waiting = {}


# ==========================================
# DATABASE
# ==========================================

async def init_db():
    async with aiosqlite.connect(DB) as db:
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
        await db.commit()


async def save_user(user):
    async with aiosqlite.connect(DB) as db:
        await db.execute("""
        INSERT OR REPLACE INTO users
        (user_id, username, full_name)
        VALUES (?, ?, ?)
        """, (
            user.id,
            user.username,
            user.full_name
        ))

        # Первый запуск главного администратора
        if (user.username or "").lower() == ADMIN_USERNAME:
            await db.execute(
                "INSERT OR IGNORE INTO admins VALUES (?)",
                (user.id,)
            )

        await db.commit()


async def is_admin(user_id):
    async with aiosqlite.connect(DB) as db:
        cur = await db.execute(
            "SELECT 1 FROM admins WHERE user_id = ?",
            (user_id,)
        )
        return await cur.fetchone() is not None


async def is_allowed(user_id):
    if await is_admin(user_id):
        return True

    async with aiosqlite.connect(DB) as db:
        cur = await db.execute(
            "SELECT 1 FROM allowed_users WHERE user_id = ?",
            (user_id,)
        )
        return await cur.fetchone() is not None


async def get_connection(connection_id):
    async with aiosqlite.connect(DB) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            "SELECT * FROM connections WHERE connection_id = ?",
            (connection_id,)
        )
        return await cur.fetchone()


async def get_offer(offer_id):
    async with aiosqlite.connect(DB) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            "SELECT * FROM offers WHERE id = ?",
            (offer_id,)
        )
        return await cur.fetchone()


# ==========================================
# START / HELP
# ==========================================

@dp.message(Command("start"))
async def start(message: Message):
    await save_user(message.from_user)

    if await is_admin(message.from_user.id):
        text = (
            "👑 <b>NFT Offer Bot</b>\n\n"
            "Добро пожаловать, главный администратор!\n\n"
            "Используй /admin для управления ботом."
        )
    elif await is_allowed(message.from_user.id):
        text = (
            "👋 <b>NFT Offer Bot</b>\n\n"
            "Доступ разрешён.\n"
            "Подключи бота через Telegram Business."
        )
    else:
        text = (
            "👋 <b>NFT Offer Bot</b>\n\n"
            "У тебя пока нет доступа к использованию бота.\n"
            "Обратись к администратору."
        )

    await message.answer(text)


@dp.message(Command("help"))
async def help_command(message: Message):
    await save_user(message.from_user)

    await message.answer(
        "<b>Команды NFT Offer Bot</b>\n\n"
        "/start — запуск\n"
        "/help — помощь\n"
        "/admin — панель администратора (для админа)\n\n"
        "Формат оффера:\n"
        "<code>/off ссылка сумма star/ton</code>"
    )


# ==========================================
# ADMIN PANEL
# ==========================================

def admin_keyboard():
    return InlineKeyboardMarkup(inline_keyboard=[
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
    ])


@dp.message(Command("admin"))
async def admin_panel(message: Message):
    await save_user(message.from_user)

    if not await is_admin(message.from_user.id):
        await message.answer("⛔ Доступ запрещён.")
        return

    await message.answer(
        "👑 <b>Панель администратора</b>\n\n"
        "Управление пользователями и доступом к боту.",
        reply_markup=admin_keyboard()
    )


@dp.callback_query(F.data.startswith("admin:"))
async def admin_actions(callback: CallbackQuery):

    if not await is_admin(callback.from_user.id):
        await callback.answer("Нет доступа.", show_alert=True)
        return

    action = callback.data.split(":")[1]

    if action == "add":
        admin_waiting[callback.from_user.id] = "add"

        await callback.message.answer(
            "➕ <b>Добавление пользователя</b>\n\n"
            "Отправь Telegram ID или @username.\n\n"
            "Пользователь должен хотя бы один раз запустить бота через /start."
        )

    elif action == "remove":
        async with aiosqlite.connect(DB) as db:
            cur = await db.execute(
                "SELECT user_id, username FROM allowed_users"
            )
            users = await cur.fetchall()

        if not users:
            await callback.message.answer(
                "Список разрешённых пользователей пуст."
            )
        else:
            buttons = []

            for user_id, username in users:
                label = f"❌ {username or user_id}"

                buttons.append([
                    InlineKeyboardButton(
                        text=label,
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
        async with aiosqlite.connect(DB) as db:
            cur = await db.execute("""
                SELECT user_id, username
                FROM allowed_users
                ORDER BY user_id
            """)
            users = await cur.fetchall()

        if not users:
            text = "Список разрешённых пользователей пуст."
        else:
            lines = [
                f"• {('@' + username) if username else user_id} "
                f"(<code>{user_id}</code>)"
                for user_id, username in users
            ]
            text = "👥 <b>Разрешённые пользователи:</b>\n\n"
            text += "\n".join(lines)

        await callback.message.answer(text)

    elif action == "stats":
        async with aiosqlite.connect(DB) as db:
            users = await (await db.execute(
                "SELECT COUNT(*) FROM users"
            )).fetchone()

            allowed = await (await db.execute(
                "SELECT COUNT(*) FROM allowed_users"
            )).fetchone()

            offers = await (await db.execute(
                "SELECT COUNT(*) FROM offers"
            )).fetchone()

            accepted = await (await db.execute(
                "SELECT COUNT(*) FROM offers WHERE status='accepted'"
            )).fetchone()

        await callback.message.answer(
            "📊 <b>Статистика</b>\n\n"
            f"Пользователей бота: <b>{users[0]}</b>\n"
            f"С доступом: <b>{allowed[0]}</b>\n"
            f"Всего офферов: <b>{offers[0]}</b>\n"
            f"Принято: <b>{accepted[0]}</b>"
        )

    await callback.answer()


@dp.message()
async def admin_input(message: Message):

    user_id = message.from_user.id

    if user_id not in admin_waiting:
        return

    if not await is_admin(user_id):
        admin_waiting.pop(user_id, None)
        return

    action = admin_waiting.pop(user_id)

    if not message.text:
        await message.answer("Отправь текстовый Telegram ID или username.")
        return

    value = message.text.strip().replace("https://t.me/", "")
    value = value.lstrip("@")

    async with aiosqlite.connect(DB) as db:

        if action == "add":

            target = None

            if value.isdigit():
                target = int(value)
            else:
                cur = await db.execute(
                    "SELECT user_id FROM users WHERE LOWER(username)=LOWER(?)",
                    (value,)
                )
                row = await cur.fetchone()

                if row:
                    target = row[0]

            if not target:
                await message.answer(
                    "❌ Пользователь не найден.\n\n"
                    "Пусть сначала отправит боту /start. "
                    "Затем попробуй снова."
                )
                return

            cur = await db.execute(
                "SELECT 1 FROM users WHERE user_id = ?",
                (target,)
            )

            if not await cur.fetchone():
                await message.answer(
                    "❌ Пользователь ещё не запускал бота."
                )
                return

            cur = await db.execute(
                "SELECT username FROM users WHERE user_id = ?",
                (target,)
            )
            row = await cur.fetchone()
            username = row[0] if row else None

            await db.execute("""
                INSERT OR REPLACE INTO allowed_users
                (user_id, username, added_by)
                VALUES (?, ?, ?)
            """, (target, username, user_id))

            await db.commit()

            await message.answer(
                f"✅ Пользователь добавлен!\n\n"
                f"ID: <code>{target}</code>\n"
                f"Username: @{html.escape(username or 'не указан')}"
            )

            try:
                await bot.send_message(
                    target,
                    "✅ <b>Тебе выдан доступ к NFT Offer Bot!</b>\n\n"
                    "Теперь ты можешь пользоваться ботом."
                )
            except Exception:
                pass

        else:
            await message.answer("Неизвестная операция.")


@dp.callback_query(F.data.startswith("remove:"))
async def remove_user(callback: CallbackQuery):

    if not await is_admin(callback.from_user.id):
        await callback.answer("Нет доступа.", show_alert=True)
        return

    try:
        target = int(callback.data.split(":")[1])
    except ValueError:
        await callback.answer("Некорректный ID.")
        return

    async with aiosqlite.connect(DB) as db:
        await db.execute(
            "DELETE FROM allowed_users WHERE user_id = ?",
            (target,)
        )
        await db.commit()

    await callback.answer("Пользователь удалён.")

    await callback.message.answer(
        f"✅ Доступ пользователя <code>{target}</code> удалён."
    )


# ==========================================
# BUSINESS CONNECTION
# ==========================================

@dp.business_connection()
async def business_connected(connection: BusinessConnection):

    rights = connection.rights
    can_reply = bool(rights and rights.can_reply)

    async with aiosqlite.connect(DB) as db:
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

    print(
        f"[BUSINESS] {connection.user.id} "
        f"enabled={connection.is_enabled} "
        f"can_reply={can_reply}"
    )


# ==========================================
# NFT PARSER
# ==========================================

def parse_nft(url):

    parsed = urlparse(url)

    if parsed.scheme != "https":
        raise ValueError("Нужна HTTPS-ссылка.")

    if parsed.netloc.lower() not in ("t.me", "www.t.me"):
        raise ValueError("Поддерживаются только ссылки Telegram.")

    parts = parsed.path.strip("/").split("/")

    if len(parts) != 2 or parts[0].lower() != "nft":
        raise ValueError("Формат: https://t.me/nft/Название-123")

    slug = parts[1]

    if not re.fullmatch(r"[a-zA-Z0-9_-]+", slug):
        raise ValueError("Некорректная ссылка.")

    match = re.match(r"^(.+?)[_-](\d+)$", slug)

    if match:
        model = match.group(1).replace("_", " ").replace("-", " ")
        return f"{model} #{match.group(2)}"

    return slug.replace("_", " ").replace("-", " ")


def currency_emoji(currency):
    return "⭐" if currency == "star" else "💎"


def offer_keyboard(offer_id):
    return InlineKeyboardMarkup(inline_keyboard=[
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
    ])


def accepted_keyboard(offer_id, owner_id, owner_username):

    url = (
        f"https://t.me/{owner_username}"
        if owner_username
        else f"tg://user?id={owner_id}"
    )

    return InlineKeyboardMarkup(inline_keyboard=[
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
    ])


# ==========================================
# BUSINESS /OFF
# ==========================================

@dp.business_message()
async def business_message(message: Message):

    if not message.text:
        return

    if not message.text.startswith("/off"):
        return

    if message.chat.type != ChatType.PRIVATE:
        return

    connection_id = message.business_connection_id

    if not connection_id:
        return

    connection = await get_connection(connection_id)

    if not connection or not connection["enabled"]:
        return

    if not connection["can_reply"]:
        return

    # Команда должна исходить от владельца подключённого аккаунта.
    if not message.from_user:
        return

    if message.from_user.id != connection["owner_id"]:
        return

    if not await is_allowed(connection["owner_id"]):
        return

    args = message.text.split()

    if len(args) != 4:
        await bot.send_message(
            message.chat.id,
            "❌ Формат:\n"
            "<code>/off ссылка сумма star/ton</code>",
            business_connection_id=connection_id
        )
        return

    _, nft_url, amount_raw, currency = args
    currency = currency.lower()

    if currency not in ("star", "ton"):
        await bot.send_message(
            message.chat.id,
            "❌ Валюта должна быть star или ton.",
            business_connection_id=connection_id
        )
        return

    try:
        amount = float(amount_raw)

        if not 0 < amount <= 1_000_000_000:
            raise ValueError

        if currency == "star" and not amount.is_integer():
            raise ValueError

        if currency == "ton" and len(amount_raw.partition(".")[2]) > 9:
            raise ValueError

    except ValueError:
        await bot.send_message(
            message.chat.id,
            "❌ Некорректная сумма.",
            business_connection_id=connection_id
        )
        return

    try:
        nft_name = parse_nft(nft_url)
    except ValueError as e:
        await bot.send_message(
            message.chat.id,
            f"❌ {html.escape(str(e))}",
            business_connection_id=connection_id
        )
        return

    buyer_id = message.chat.id
    buyer_username = message.chat.username
    buyer_name = message.chat.full_name

    owner_id = connection["owner_id"]
    owner_username = connection["username"]

    async with aiosqlite.connect(DB) as db:
        cur = await db.execute("""
            INSERT INTO offers (
                connection_id, owner_id, buyer_id,
                buyer_username, buyer_name, chat_id,
                nft_url, nft_name, amount, currency
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            connection_id, owner_id, buyer_id,
            buyer_username, buyer_name, message.chat.id,
            nft_url, nft_name, amount_raw, currency
        ))

        offer_id = cur.lastrowid
        await db.commit()

    owner_name = (
        f"@{owner_username}"
        if owner_username
        else f"Пользователь {owner_id}"
    )

    text = (
        f"👤 <b>{html.escape(owner_name)}</b> предлагает вам "
        f"<b>{amount_raw} {currency_emoji(currency)}</b> за\n\n"
        f"🎁 <b>{html.escape(nft_name)}</b>\n\n"
        "📋 <i>Предложение о покупке NFT</i>"
    )

    try:
        sent = await bot.send_message(
            chat_id=message.chat.id,
            business_connection_id=connection_id,
            text=text,
            reply_markup=offer_keyboard(offer_id)
        )

        async with aiosqlite.connect(DB) as db:
            await db.execute(
                "UPDATE offers SET message_id=? WHERE id=?",
                (sent.message_id, offer_id)
            )
            await db.commit()

    except Exception as e:
        print(f"[OFFER ERROR] {e}")


# ==========================================
# ACCEPT / DECLINE
# ==========================================

@dp.callback_query(F.data.regexp(r"^(accept|decline):"))
async def offer_action(callback: CallbackQuery):

    action, raw_id = callback.data.split(":", 1)

    try:
        offer_id = int(raw_id)
    except ValueError:
        await callback.answer("Некорректный оффер.")
        return

    offer = await get_offer(offer_id)

    if not offer:
        await callback.answer("Оффер не найден.", show_alert=True)
        return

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
        status = "declined"

        text = (
            "❌ <b>Предложение отклонено</b>\n\n"
            f"🎁 {html.escape(offer['nft_name'])}\n"
            f"💰 {offer['amount']} "
            f"{currency_emoji(offer['currency'])}\n\n"
            "Статус: <b>Отклонено</b>"
        )

        keyboard = None

    else:
        status = "accepted"

        connection = await get_connection(offer["connection_id"])
        owner_username = connection["username"] if connection else None

        text = (
            "✅ <b>Предложение принято!</b>\n\n"
            f"🎁 <b>{html.escape(offer['nft_name'])}</b>\n\n"
            f"Покупатель: <b>{html.escape(offer['buyer_name'])}</b>\n"
            f"Сумма: <b>{offer['amount']} "
            f"{currency_emoji(offer['currency'])}</b>\n\n"
            "Теперь можно перейти к передаче NFT. "
            "Проверьте получателя перед подтверждением."
        )

        keyboard = accepted_keyboard(
            offer_id,
            offer["owner_id"],
            owner_username
        )

    # Защита от двойного нажатия
    async with aiosqlite.connect(DB) as db:
        cur = await db.execute("""
            UPDATE offers
            SET status = ?
            WHERE id = ? AND status = 'pending'
        """, (status, offer_id))

        await db.commit()

        if cur.rowcount != 1:
            await callback.answer("Оффер уже обработан.")
            return

    try:
        await bot.edit_message_text(
            chat_id=offer["chat_id"],
            message_id=offer["message_id"],
            business_connection_id=offer["connection_id"],
            text=text,
            reply_markup=keyboard
        )
    except Exception as e:
        print(f"[EDIT ERROR] {e}")

    await callback.answer(
        "Предложение отклонено."
        if action == "decline"
        else "Предложение принято!"
    )


# ==========================================
# TRANSFER HELP
# ==========================================

@dp.callback_query(F.data.startswith("help:"))
async def transfer_help(callback: CallbackQuery):

    try:
        offer_id = int(callback.data.split(":")[1])
    except ValueError:
        await callback.answer("Ошибка.")
        return

    offer = await get_offer(offer_id)

    if not offer or callback.from_user.id != offer["buyer_id"]:
        await callback.answer("Нет доступа.", show_alert=True)
        return

    if offer["status"] != "accepted":
        await callback.answer(
            "Сначала прими предложение.",
            show_alert=True
        )
        return

    await callback.answer(
        "Откройте раздел подарков Telegram, выберите нужный "
        "подарок и воспользуйтесь функцией передачи. "
        "Внимательно проверьте получателя.",
        show_alert=True
    )


# ==========================================
# STARTUP
# ==========================================

async def main():

    await init_db()

    me = await bot.get_me()

    print("=" * 45)
    print("NFT OFFER BOT")
    print(f"Bot: @{me.username}")
    print(f"Business support: {me.can_connect_to_business}")
    print("=" * 45)

    await dp.start_polling(
        bot,
        allowed_updates=dp.resolve_used_update_types()
    )


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("Bot stopped.")
