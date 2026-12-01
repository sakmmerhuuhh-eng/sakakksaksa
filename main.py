
import asyncio
import html
import re
import os
from urllib.parse import urlparse

import aiosqlite

from aiogram import Bot, Dispatcher, F
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode, ChatType
from aiogram.types import (
    Message,
    CallbackQuery,
    BusinessConnection,
    InlineKeyboardMarkup,
    InlineKeyboardButton,
)
from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError


# ==========================================
# CONFIG
# ==========================================

BOT_TOKEN = os.getenv("BOT_TOKEN", "9145495371:AAGavzh4VGX2zEW0znes8P7BLQACKBFgrDs")
DB_NAME = "offers.db"

bot = Bot(
    token=BOT_TOKEN,
    default=DefaultBotProperties(parse_mode=ParseMode.HTML)
)

dp = Dispatcher()


# ==========================================
# DATABASE
# ==========================================

async def init_db():
    async with aiosqlite.connect(DB_NAME) as db:

        await db.execute("""
        CREATE TABLE IF NOT EXISTS connections (
            connection_id TEXT PRIMARY KEY,
            owner_id INTEGER,
            username TEXT,
            enabled INTEGER DEFAULT 1,
            can_reply INTEGER DEFAULT 0
        )
        """)

        await db.execute("""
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
        )
        """)

        await db.commit()


# ==========================================
# NFT PARSER
# ==========================================

def parse_nft(url: str):

    parsed = urlparse(url)

    if parsed.scheme != "https":
        raise ValueError("Используйте HTTPS-ссылку.")

    if parsed.netloc.lower() not in ("t.me", "www.t.me"):
        raise ValueError("Поддерживаются только ссылки Telegram.")

    parts = parsed.path.strip("/").split("/")

    if len(parts) != 2 or parts[0].lower() != "nft":
        raise ValueError(
            "Неверная ссылка. Ожидается https://t.me/nft/..."
        )

    slug = parts[1]

    if not re.fullmatch(r"[a-zA-Z0-9_-]+", slug):
        raise ValueError("Некорректный NFT slug.")

    match = re.match(r"^(.+?)[_-](\d+)$", slug)

    if match:
        model = match.group(1).replace("_", " ").replace("-", " ")
        number = match.group(2)

        name = f"{model} #{number}"
    else:
        name = slug.replace("_", " ").replace("-", " ")

    return name


# ==========================================
# HELPERS
# ==========================================

async def get_connection(connection_id):

    async with aiosqlite.connect(DB_NAME) as db:
        db.row_factory = aiosqlite.Row

        cursor = await db.execute(
            "SELECT * FROM connections WHERE connection_id = ?",
            (connection_id,)
        )

        return await cursor.fetchone()


async def get_offer(offer_id):

    async with aiosqlite.connect(DB_NAME) as db:
        db.row_factory = aiosqlite.Row

        cursor = await db.execute(
            "SELECT * FROM offers WHERE id = ?",
            (offer_id,)
        )

        return await cursor.fetchone()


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


def accepted_keyboard(offer_id, buyer_id, buyer_username):

    if buyer_username:
        transfer_url = f"https://t.me/{buyer_username}"
    else:
        transfer_url = f"tg://user?id={buyer_id}"

    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text="Передать покупателю",
                    url=transfer_url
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


def get_currency(currency):

    currency = currency.lower()

    if currency == "star":
        return "⭐"

    if currency == "ton":
        return "💎"

    return None


# ==========================================
# BUSINESS CONNECTION
# ==========================================

@dp.business_connection()
async def business_connected(
    connection: BusinessConnection
):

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
            int(connection.can_reply)
        ))

        await db.commit()

    print(
        f"[BUSINESS] Connection: {connection.id} "
        f"Owner: {connection.user.id} "
        f"Enabled: {connection.is_enabled}"
    )


# ==========================================
# /off COMMAND
# ==========================================

@dp.business_message()
async def business_message(message: Message):

    if not message.text:
        return

    if not message.text.startswith("/off"):
        return

    if message.chat.type != ChatType.PRIVATE:
        return

    if not message.business_connection_id:
        return

    connection_id = message.business_connection_id

    connection = await get_connection(connection_id)

    if not connection:
        return

    if not connection["enabled"] or not connection["can_reply"]:
        return

    # Команду должен отправить владелец бизнес-аккаунта.
    if not message.from_user:
        return

    if message.from_user.id != connection["owner_id"]:
        return

    args = message.text.split()

    if len(args) != 4:
        await bot.send_message(
            chat_id=message.chat.id,
            business_connection_id=connection_id,
            text=(
                "❌ <b>Неверный формат команды.</b>\n\n"
                "<code>/off ссылка сумма star/ton</code>\n\n"
                "Пример:\n"
                "<code>/off https://t.me/nft/PlushPepe-1234 1500 star</code>"
            )
        )
        return

    _, nft_url, amount_raw, currency = args

    currency = currency.lower()

    if currency not in ("star", "ton"):
        await bot.send_message(
            chat_id=message.chat.id,
            business_connection_id=connection_id,
            text="❌ Валюта должна быть star или ton."
        )
        return

    try:
        amount = float(amount_raw)

        if amount <= 0 or amount > 1_000_000_000:
            raise ValueError()

        if currency == "star" and not amount.is_integer():
            raise ValueError()

        if currency == "ton" and len(amount_raw.split(".")) == 2:
            if len(amount_raw.split(".")[1]) > 9:
                raise ValueError()

    except ValueError:
        await bot.send_message(
            chat_id=message.chat.id,
            business_connection_id=connection_id,
            text="❌ Некорректная сумма."
        )
        return

    try:
        nft_name = parse_nft(nft_url)

    except ValueError as error:
        await bot.send_message(
            chat_id=message.chat.id,
            business_connection_id=connection_id,
            text=f"❌ {html.escape(str(error))}"
        )
        return

    chat = message.chat

    buyer_id = chat.id
    buyer_username = chat.username
    buyer_name = chat.full_name

    owner_username = message.from_user.username

    owner_name = (
        f"@{owner_username}"
        if owner_username
        else message.from_user.full_name
    )

    emoji = get_currency(currency)

    amount_text = amount_raw

    # Сначала сохраняем оффер.
    async with aiosqlite.connect(DB_NAME) as db:

        cursor = await db.execute("""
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
            currency
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            connection_id,
            message.from_user.id,
            buyer_id,
            buyer_username,
            buyer_name,
            chat.id,
            nft_url,
            nft_name,
            amount_text,
            currency
        ))

        offer_id = cursor.lastrowid

        await db.commit()

    text = (
        f"👤 <b>{html.escape(owner_name)}</b> предлагает вам "
        f"<b>{amount_text} {emoji}</b> за\n\n"
        f"🎁 <b>{html.escape(nft_name)}</b>\n\n"
        f"📋 <i>Предложение о покупке NFT</i>"
    )

    try:

        sent = await bot.send_message(
            chat_id=chat.id,
            business_connection_id=connection_id,
            text=text,
            reply_markup=offer_keyboard(offer_id)
        )

        async with aiosqlite.connect(DB_NAME) as db:

            await db.execute(
                "UPDATE offers SET message_id = ? WHERE id = ?",
                (sent.message_id, offer_id)
            )

            await db.commit()

        print(f"[OFFER] Created #{offer_id}")

    except (TelegramBadRequest, TelegramForbiddenError) as error:

        async with aiosqlite.connect(DB_NAME) as db:

            await db.execute(
                "UPDATE offers SET status = 'failed' WHERE id = ?",
                (offer_id,)
            )

            await db.commit()

        print(f"[ERROR] Offer delivery failed: {error}")


# ==========================================
# ACCEPT / DECLINE
# ==========================================

@dp.callback_query(F.data.startswith(("accept:", "decline:")))
async def offer_action(callback: CallbackQuery):

    action, offer_id_raw = callback.data.split(":", 1)

    try:
        offer_id = int(offer_id_raw)
    except ValueError:
        await callback.answer("Некорректный оффер.", show_alert=True)
        return

    offer = await get_offer(offer_id)

    if not offer:
        await callback.answer("Оффер не найден.", show_alert=True)
        return

    # Только получатель оффера может принять или отклонить его.
    if callback.from_user.id != offer["buyer_id"]:
        await callback.answer(
            "Это предложение адресовано другому пользователю.",
            show_alert=True
        )
        return

    if offer["status"] != "pending":
        await callback.answer(
            "Это предложение уже обработано.",
            show_alert=True
        )
        return

    if action == "decline":

        new_status = "declined"

        text = (
            "❌ <b>Предложение отклонено</b>\n\n"
            f"🎁 {html.escape(offer['nft_name'])}\n"
            f"💰 {offer['amount']} "
            f"{get_currency(offer['currency'])}\n\n"
            "Статус: <b>Отклонено</b>"
        )

        keyboard = None

    else:

        new_status = "accepted"

        text = (
            "✅ <b>Предложение принято!</b>\n\n"
            f"🎁 <b>{html.escape(offer['nft_name'])}</b>\n\n"
            f"Покупатель: "
            f"<b>{'@' + html.escape(offer['buyer_username']) if offer['buyer_username'] else html.escape(offer['buyer_name'])}</b>\n\n"
            f"Сумма предложения: <b>{offer['amount']} "
            f"{get_currency(offer['currency'])}</b>\n\n"
            "Теперь передайте NFT указанному покупателю. "
            "Условия и сроки расчёта должны быть согласованы сторонами."
        )

        keyboard = accepted_keyboard(
            offer_id,
            offer["buyer_id"],
            offer["buyer_username"]
        )

    # Атомарная смена статуса: повторно обработать нельзя.
    async with aiosqlite.connect(DB_NAME) as db:

        cursor = await db.execute("""
        UPDATE offers
        SET status = ?
        WHERE id = ? AND status = 'pending'
        """, (new_status, offer_id))

        await db.commit()

        if cursor.rowcount != 1:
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

    except TelegramBadRequest as error:
        print(f"[EDIT ERROR] {error}")

    await callback.answer(
        "Предложение отклонено."
        if action == "decline"
        else "Предложение принято!"
    )

    print(f"[OFFER] #{offer_id}: {new_status}")


# ==========================================
# TRANSFER HELP
# ==========================================

@dp.callback_query(F.data.startswith("help:"))
async def transfer_help(callback: CallbackQuery):

    try:
        offer_id = int(callback.data.split(":")[1])
    except (ValueError, IndexError):
        await callback.answer("Некорректный запрос.")
        return

    offer = await get_offer(offer_id)

    if not offer:
        await callback.answer("Оффер не найден.", show_alert=True)
        return

    if callback.from_user.id != offer["buyer_id"]:
        await callback.answer("Нет доступа.", show_alert=True)
        return

    if offer["status"] != "accepted":
        await callback.answer(
            "Сначала необходимо принять предложение.",
            show_alert=True
        )
        return

    await callback.answer(
        "Откройте профиль покупателя, перейдите в раздел подарков "
        "и выберите нужный NFT. Используйте функцию передачи подарка "
        "в Telegram и проверьте получателя перед подтверждением.",
        show_alert=True
    )


# ==========================================
# STARTUP
# ==========================================

async def main():

    await init_db()

    print("=" * 40)
    print("NFT OFFER BOT")
    print("Telegram Business Edition")
    print("=" * 40)

    await dp.start_polling(
        bot,
        allowed_updates=dp.resolve_used_update_types()
    )


if __name__ == "__main__":

    try:
        asyncio.run(main())

    except KeyboardInterrupt:
        print("Bot stopped.")
