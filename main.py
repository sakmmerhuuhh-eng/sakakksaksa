
import asyncio
import logging
import os
import re
from datetime import datetime, timezone

import aiosqlite
from aiogram import Bot, Dispatcher, F
from aiogram.enums import ChatType, ParseMode
from aiogram.filters import Command
from aiogram.types import (
    Message,
    CallbackQuery,
    BusinessConnection,
    InlineKeyboardMarkup,
    InlineKeyboardButton,
)
from aiogram.client.default import DefaultBotProperties
from aiogram.exceptions import TelegramAPIError
from dotenv import load_dotenv

load_dotenv()

BOT_TOKEN = os.getenv("BOT_TOKEN")
ADMIN_ID = int(os.getenv("ADMIN_ID", "0"))
DB_PATH = "tradenft.db"

if not BOT_TOKEN:
    raise RuntimeError("Укажи BOT_TOKEN в .env")

logging.basicConfig(level=logging.INFO)

bot = Bot(
    token=BOT_TOKEN,
    default=DefaultBotProperties(parse_mode=ParseMode.HTML),
)
dp = Dispatcher()


# ---------------- DATABASE ----------------

async def init_db():
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("""
            CREATE TABLE IF NOT EXISTS connections (
                connection_id TEXT PRIMARY KEY,
                owner_id INTEGER NOT NULL,
                owner_username TEXT,
                owner_name TEXT,
                is_enabled INTEGER DEFAULT 1,
                can_reply INTEGER DEFAULT 0
            )
        """)

        await db.execute("""
            CREATE TABLE IF NOT EXISTS business_chats (
                connection_id TEXT NOT NULL,
                chat_id INTEGER NOT NULL,
                username TEXT,
                first_name TEXT,
                last_incoming INTEGER NOT NULL,
                PRIMARY KEY (connection_id, chat_id)
            )
        """)

        await db.execute("""
            CREATE TABLE IF NOT EXISTS offers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                connection_id TEXT NOT NULL,
                owner_id INTEGER NOT NULL,
                owner_username TEXT,
                owner_name TEXT,
                seller_id INTEGER NOT NULL,
                seller_username TEXT,
                seller_name TEXT,
                chat_id INTEGER NOT NULL,
                message_id INTEGER,
                nft_url TEXT NOT NULL,
                nft_name TEXT NOT NULL,
                amount TEXT NOT NULL,
                currency TEXT NOT NULL,
                status TEXT DEFAULT 'pending',
                created_at INTEGER NOT NULL
            )
        """)

        await db.commit()


# ---------------- HELPERS ----------------

def now_ts():
    return int(datetime.now(timezone.utc).timestamp())


def clean_username(username):
    if not username:
        return None
    return username.lstrip("@").lower()


def parse_nft_link(url):
    """
    Пример:
    https://t.me/nft/StellarRocket-110699
    """
    match = re.search(r"t\.me/nft/([^/?]+)", url)

    if not match:
        return None

    return match.group(1)


def format_currency(currency):
    return "⭐" if currency == "star" else "💎"


async def get_connection(owner_id):
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row

        cursor = await db.execute("""
            SELECT * FROM connections
            WHERE owner_id = ? AND is_enabled = 1 AND can_reply = 1
            ORDER BY rowid DESC
            LIMIT 1
        """, (owner_id,))

        return await cursor.fetchone()


async def get_seller(connection_id, username):
    username = clean_username(username)

    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row

        cursor = await db.execute("""
            SELECT * FROM business_chats
            WHERE connection_id = ?
            AND LOWER(username) = ?
            ORDER BY last_incoming DESC
            LIMIT 1
        """, (connection_id, username))

        return await cursor.fetchone()


async def get_offer(offer_id):
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row

        cursor = await db.execute(
            "SELECT * FROM offers WHERE id = ?",
            (offer_id,)
        )

        return await cursor.fetchone()


def offer_keyboard(offer_id):
    return InlineKeyboardMarkup(inline_keyboard=[
        [
            InlineKeyboardButton(
                text="✅ Принять",
                callback_data=f"accept:{offer_id}"
            ),
            InlineKeyboardButton(
                text="❌ Отклонить",
                callback_data=f"decline:{offer_id}"
            )
        ]
    ])


def accepted_keyboard(owner_username, owner_id):
    if owner_username:
        profile_url = f"https://t.me/{owner_username}"
    else:
        profile_url = f"tg://user?id={owner_id}"

    return InlineKeyboardMarkup(inline_keyboard=[
        [
            InlineKeyboardButton(
                text="👤 Передать покупателю",
                url=profile_url
            )
        ],
        [
            InlineKeyboardButton(
                text="❔ Как передать NFT?",
                callback_data="transfer_help"
            )
        ]
    ])


# ---------------- START / HELP ----------------

@dp.message(Command("start"))
async def start_handler(message: Message):
    if message.from_user.id != ADMIN_ID:
        return await message.answer("⛔ Нет доступа.")

    await message.answer(
        "👋 <b>TradeNftSellerBot</b>\n\n"
        "Бот для отправки NFT-офферов через твой Telegram Business.\n\n"
        "<b>Команда:</b>\n"
        "<code>/off @username NFT_LINK сумма star/ton</code>\n\n"
        "<b>Пример:</b>\n"
        "<code>/off @username "
        "https://t.me/nft/StellarRocket-110699 1500 ton</code>\n\n"
        "Используй /status для проверки подключения."
    )


@dp.message(Command("help"))
async def help_handler(message: Message):
    if message.from_user.id != ADMIN_ID:
        return

    await message.answer(
        "<b>Команды TradeNftSellerBot</b>\n\n"
        "/off — отправить NFT-оффер\n"
        "/status — проверить Business-подключение\n"
        "/help — помощь\n\n"
        "<b>Формат:</b>\n"
        "<code>/off @username NFT_LINK сумма star/ton</code>"
    )


# ---------------- BUSINESS CONNECTION ----------------

@dp.business_connection()
async def business_connection_handler(
    connection: BusinessConnection
):
    owner = connection.user
    rights = connection.rights

    can_reply = bool(rights and rights.can_reply)

    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("""
            INSERT OR REPLACE INTO connections
            (connection_id, owner_id, owner_username, owner_name,
             is_enabled, can_reply)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (
            connection.id,
            owner.id,
            owner.username,
            owner.full_name,
            int(connection.is_enabled),
            int(can_reply)
        ))

        await db.commit()

    logging.info(
        "Business connection updated: owner=%s enabled=%s can_reply=%s",
        owner.id,
        connection.is_enabled,
        can_reply
    )

    if owner.id == ADMIN_ID:
        text = (
            "✅ <b>Business-подключение получено!</b>\n\n"
            f"Статус: {'активно' if connection.is_enabled else 'отключено'}\n"
            f"Право отправки: {'есть' if can_reply else 'нет'}"
        )

        try:
            await bot.send_message(ADMIN_ID, text)
        except TelegramAPIError:
            pass


# ---------------- SAVE BUSINESS CHATS ----------------

@dp.business_message()
async def business_message_handler(message: Message):
    if not message.business_connection_id:
        return

    if message.chat.type != ChatType.PRIVATE:
        return

    connection = await bot.get_business_connection(
        message.business_connection_id
    )

    # Не сохраняем собственные исходящие сообщения.
    if message.from_user and message.from_user.id == connection.user.id:
        return

    # Не сохраняем сообщения, отправленные самим бизнес-ботом.
    if message.sender_business_bot:
        return

    if not message.from_user:
        return

    # Владелец NFT не должен запускать бота.
    # Его чат автоматически сохраняется из обычной переписки.
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("""
            INSERT INTO business_chats
            (connection_id, chat_id, username, first_name, last_incoming)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(connection_id, chat_id)
            DO UPDATE SET
                username = excluded.username,
                first_name = excluded.first_name,
                last_incoming = excluded.last_incoming
        """, (
            message.business_connection_id,
            message.chat.id,
            message.from_user.username,
            message.from_user.first_name,
            now_ts()
        ))

        await db.commit()


# ---------------- STATUS ----------------

@dp.message(Command("status"))
async def status_handler(message: Message):
    if message.from_user.id != ADMIN_ID:
        return

    connection = await get_connection(ADMIN_ID)

    if not connection:
        return await message.answer(
            "❌ Business не подключён или отсутствует право can_reply.\n\n"
            "Подключи бота в настройках Telegram Business."
        )

    await message.answer(
        "✅ <b>Business подключён</b>\n\n"
        f"Аккаунт: @{connection['owner_username'] or 'без username'}\n"
        f"ID: <code>{connection['owner_id']}</code>\n"
        f"Отправка сообщений: {'разрешена' if connection['can_reply'] else 'запрещена'}"
    )


# ---------------- CREATE OFFER ----------------

@dp.message(Command("off"))
async def offer_handler(message: Message):
    if message.from_user.id != ADMIN_ID:
        return await message.answer("⛔ Нет доступа.")

    args = (message.text or "").split()

    if len(args) != 5:
        return await message.answer(
            "❌ Неверный формат.\n\n"
            "Используй:\n"
            "<code>/off @username NFT_LINK сумма star/ton</code>\n\n"
            "Пример:\n"
            "<code>/off @username "
            "https://t.me/nft/StellarRocket-110699 1500 ton</code>"
        )

    _, seller_username, nft_url, amount, currency = args

    currency = currency.lower()

    if currency not in ("star", "ton"):
        return await message.answer(
            "❌ Валюта должна быть <code>star</code> или <code>ton</code>."
        )

    try:
        amount_value = float(amount.replace(",", "."))
        if amount_value <= 0:
            raise ValueError
    except ValueError:
        return await message.answer("❌ Укажи корректную сумму.")

    nft_name = parse_nft_link(nft_url)

    if not nft_name:
        return await message.answer(
            "❌ Не удалось распознать NFT-ссылку.\n"
            "Пример: https://t.me/nft/StellarRocket-110699"
        )

    connection = await get_connection(ADMIN_ID)

    if not connection:
        return await message.answer(
            "❌ Нет активного Business-подключения с правом отправки."
        )

    # Ищем владельца NFT среди чатов, в которых было входящее сообщение.
    seller = await get_seller(
        connection["connection_id"],
        seller_username
    )

    if not seller:
        return await message.answer(
            "❌ Не нашёл этот username среди доступных Business-чатов.\n\n"
            "Убедись, что владелец NFT написал тебе после подключения бота "
            "и что его username указан правильно.\n\n"
            "Владелец NFT не должен запускать бота."
        )

    # Проверяем 24-часовое окно Telegram Business.
    if now_ts() - seller["last_incoming"] > 24 * 60 * 60:
        return await message.answer(
            "Последнее входящее сообщение от этого пользователя "
            "было более 24 часов назад.\n\n"
            "Telegram Business не разрешает боту отвечать в этом чате. "
            "Попроси владельца подарка написать тебе ещё раз."
        )

    try:
        nft_link = f"https://t.me/nft/{nft_name}"
        symbol = format_currency(currency)
        buyer_label = (
            connection["owner_name"]
            or (f"@{connection['owner_username']}" if connection["owner_username"] else "Покупатель")
        )

        offer_text = (
            f"{buyer_label} предлагает Вам\n"
            f"<b>{amount} {symbol}</b> за подарок {nft_name}.\n\n"
            "Предложение действует ещё 12ч 00м.\n"
            f"Telegram — <a href=\"{nft_link}\">{nft_name}</a>"
        )

        sent_message = await bot.send_message(
            chat_id=seller["chat_id"],
            business_connection_id=connection["connection_id"],
            text=offer_text,
            reply_markup=build_offer_keyboard(0, nft_link),
            disable_web_page_preview=False
        )

        async with aiosqlite.connect(DB_PATH) as db:
            cursor = await db.execute("""
                INSERT INTO offers (
                    connection_id,
                    owner_id,
                    owner_username,
                    owner_name,
                    seller_id,
                    seller_username,
                    seller_name,
                    chat_id,
                    message_id,
                    nft_url,
                    nft_name,
                    amount,
                    currency,
                    status,
                    created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
            """, (
                connection["connection_id"],
                connection["owner_id"],
                connection["owner_username"],
                connection["owner_name"],
                seller["chat_id"],
                seller["username"],
                seller["first_name"],
                seller["chat_id"],
                sent_message.message_id,
                nft_link,
                nft_name,
                amount,
                currency,
                now_ts()
            ))

            offer_id = cursor.lastrowid
            await db.commit()

        await bot.edit_message_reply_markup(
            chat_id=seller["chat_id"],
            message_id=sent_message.message_id,
            business_connection_id=connection["connection_id"],
            reply_markup=build_offer_keyboard(offer_id, nft_link)
        )

        await message.answer(
            f"Предложение для @{seller_username.lstrip('@')} отправлено.\n"
            f"<b>{amount} {symbol}</b> за подарок {nft_name} (#{offer_id})."
        )

    except TelegramAPIError as error:
        logging.exception("Offer sending error")
        await message.answer(
            "Telegram не разрешил отправить предложение.\n\n"
            f"<code>{str(error)[:700]}</code>"
        )


# ---------------- ACCEPT / DECLINE ----------------

@dp.callback_query(F.data.startswith("accept:"))
async def accept_offer(callback: CallbackQuery):
    try:
        offer_id = int(callback.data.split(":")[1])
    except (ValueError, IndexError):
        return await callback.answer("Некорректное предложение.", show_alert=True)

    offer = await get_offer(offer_id)

    if not offer:
        return await callback.answer("Предложение не найдено.", show_alert=True)

    if callback.from_user.id != offer["seller_id"]:
        return await callback.answer(
            "Это предложение адресовано другому пользователю.",
            show_alert=True
        )

    if offer["status"] != "pending":
        return await callback.answer("Предложение уже обработано.")

    try:
        symbol = format_currency(offer["currency"])
        buyer_label = (
            offer["owner_name"]
            or (f"@{offer['owner_username']}" if offer["owner_username"] else "Покупатель")
        )

        await bot.edit_message_text(
            chat_id=offer["chat_id"],
            message_id=offer["message_id"],
            business_connection_id=offer["connection_id"],
            text=(
                f"Вы приняли предложение от {buyer_label}\n"
                f"<b>{offer['amount']} {symbol}</b> за подарок {offer['nft_name']}.\n\n"
                f"Нажмите «Передать», чтобы отправить подарок @{MY_USERNAME}.\n"
                f"Telegram — <a href=\"{offer['nft_url']}\">{offer['nft_name']}</a>"
            ),
            reply_markup=build_accepted_keyboard(offer["owner_username"], offer["nft_url"]),
            disable_web_page_preview=False
        )

        async with aiosqlite.connect(DB_PATH) as db:
            await db.execute(
                "UPDATE offers SET status = 'accepted' WHERE id = ?",
                (offer_id,)
            )
            await db.commit()

        await callback.answer("Предложение принято.")

        seller_label = (
            offer["seller_name"]
            or (f"@{offer['seller_username']}" if offer["seller_username"] else "Владелец")
        )

        await bot.send_message(
            offer["owner_id"],
            f"{seller_label} принял Ваше предложение\n"
            f"<b>{offer['amount']} {symbol}</b> за подарок {offer['nft_name']} (#{offer_id}).\n\n"
            f"Telegram — <a href=\"{offer['nft_url']}\">{offer['nft_name']}</a>",
            disable_web_page_preview=False
        )

    except TelegramAPIError as error:
        logging.exception("Accept offer error")
        await callback.answer(
            f"Не удалось обработать предложение: {str(error)[:150]}",
            show_alert=True
        )


@dp.callback_query(F.data.startswith("decline:"))
async def decline_offer(callback: CallbackQuery):
    try:
        offer_id = int(callback.data.split(":")[1])
    except (ValueError, IndexError):
        return await callback.answer("Некорректное предложение.", show_alert=True)

    offer = await get_offer(offer_id)

    if not offer:
        return await callback.answer("Предложение не найдено.", show_alert=True)

    if callback.from_user.id != offer["seller_id"]:
        return await callback.answer(
            "Это предложение адресовано другому пользователю.",
            show_alert=True
        )

    if offer["status"] != "pending":
        return await callback.answer("Предложение уже обработано.")

    try:
        symbol = format_currency(offer["currency"])
        buyer_label = (
            offer["owner_name"]
            or (f"@{offer['owner_username']}" if offer["owner_username"] else "Покупатель")
        )

        await bot.edit_message_text(
            chat_id=offer["chat_id"],
            message_id=offer["message_id"],
            business_connection_id=offer["connection_id"],
            text=(
                f"Вы отклонили предложение от {buyer_label}\n"
                f"<b>{offer['amount']} {symbol}</b> за подарок {offer['nft_name']}.\n\n"
                f"Telegram — <a href=\"{offer['nft_url']}\">{offer['nft_name']}</a>"
            ),
            reply_markup=build_declined_keyboard(offer["nft_url"]),
            disable_web_page_preview=False
        )

        async with aiosqlite.connect(DB_PATH) as db:
            await db.execute(
                "UPDATE offers SET status = 'declined' WHERE id = ?",
                (offer_id,)
            )
            await db.commit()

        await callback.answer("Предложение отклонено.")

        seller_label = (
            offer["seller_name"]
            or (f"@{offer['seller_username']}" if offer["seller_username"] else "Владелец")
        )

        await bot.send_message(
            offer["owner_id"],
            f"{seller_label} отклонил Ваше предложение\n"
            f"<b>{offer['amount']} {symbol}</b> за подарок {offer['nft_name']} (#{offer_id}).\n\n"
            f"Telegram — <a href=\"{offer['nft_url']}\">{offer['nft_name']}</a>",
            disable_web_page_preview=False
        )

    except TelegramAPIError as error:
        logging.exception("Decline offer error")
        await callback.answer(
            f"Не удалось обработать предложение: {str(error)[:150]}",
            show_alert=True
        )
@dp.callback_query(F.data.startswith("decline:"))
async def decline_offer(callback: CallbackQuery):
    try:
        offer_id = int(callback.data.split(":")[1])
    except (ValueError, IndexError):
        return await callback.answer("Некорректный оффер.", show_alert=True)

    offer = await get_offer(offer_id)

    if not offer:
        return await callback.answer("Оффер не найден.", show_alert=True)

    if callback.from_user.id != offer["seller_id"]:
        return await callback.answer(
            "Это предложение адресовано другому пользователю.",
            show_alert=True
        )

    if offer["status"] != "pending":
        return await callback.answer("Оффер уже обработан.")

    try:
        await bot.edit_message_text(
            chat_id=offer["chat_id"],
            message_id=offer["message_id"],
            business_connection_id=offer["connection_id"],
            text=(
                "❌ <b>Предложение отклонено</b>\n\n"
                f"NFT: {offer['nft_name']}\n"
                f"Предложенная цена: {offer['amount']} "
                f"{format_currency(offer['currency'])}"
            )
        )

        async with aiosqlite.connect(DB_PATH) as db:
            await db.execute(
                "UPDATE offers SET status = 'declined' WHERE id = ?",
                (offer_id,)
            )
            await db.commit()

        await callback.answer("Предложение отклонено.")

        await bot.send_message(
            offer["owner_id"],
            "❌ <b>Твоё предложение отклонено.</b>\n\n"
            f"NFT: {offer['nft_name']}\n"
            f"Оффер: #{offer_id}"
        )

    except TelegramAPIError as error:
        logging.exception("Decline offer error")
        await callback.answer(
            f"Не удалось обработать оффер: {str(error)[:150]}",
            show_alert=True
        )


# ---------------- TRANSFER HELP ----------------

@dp.callback_query(F.data == "transfer_help")
async def transfer_help(callback: CallbackQuery):
    await callback.answer(
        "После принятия предложения свяжитесь с покупателем "
        "и согласуйте передачу NFT. Сам бот NFT не передаёт.",
        show_alert=True
    )


# ---------------- RUN ----------------

async def main():
    await init_db()

    logging.info("TradeNftSellerBot started")

    await dp.start_polling(
        bot,
        allowed_updates=dp.resolve_used_update_types()
    )


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except (KeyboardInterrupt, SystemExit):
        logging.info("Bot stopped")
