import asyncio
from telethon import TelegramClient, events
from telethon.errors import FloodWaitError
from app.config import config
from app import db
from app.data import CATEGORIES, PAYMENT_RULES
from app.matcher import detect_category, detect_country, looks_like_request, extract_budget

client = None
bot = None

async def get_enabled_categories():
    return {k: (await db.get_setting(f"cat_{k}", "1")) == "1" for k in CATEGORIES}

def make_link(chat, msg):
    username = getattr(chat, "username", None)
    if username:
        return f"https://t.me/{username}/{msg.id}"
    # Private/supergroup links may not work for accounts outside the group.
    return ""

async def process_message(event):
    text = (event.raw_text or "").strip()
    if len(text) < 20 or not looks_like_request(text):
        return
    category = detect_category(text, await get_enabled_categories())
    if not category:
        return
    chat = await event.get_chat()
    source = str(getattr(chat, "username", None) or getattr(chat, "id", "unknown"))
    country = detect_country(text)
    if country in {"Германия", "Польша"}:
        return  # Current target markets: Ukraine, Belarus, Russia.
    link = make_link(chat, event.message)
    if not await db.save_order(source, event.message.id, text, category, country, link):
        return
    payment = PAYMENT_RULES.get(country, "Уточнить у заказчика")
    safe_text = text[:2800]
    msg = (
        "🎯 <b>Найден потенциальный заказ</b>\n\n"
        f"<b>Категория:</b> {category}\n"
        f"<b>Страна:</b> {country}\n"
        f"<b>Ориентир по оплате:</b> {payment}\n"
        f"<b>Бюджет:</b> {extract_budget(text)}\n"
        f"<b>Источник:</b> {source}\n\n"
        f"<blockquote>{safe_text.replace('&','&amp;').replace('<','&lt;').replace('>','&gt;')}</blockquote>\n"
        + (f'\n<a href="{link}">Открыть оригинал</a>' if link else "\n<i>Ссылка на сообщение недоступна для этого источника.</i>")
        + "\n\n<i>Автофильтр по ключевым словам — проверь заказ вручную.</i>"
    )
    await bot.send_message(config.owner_id, msg, parse_mode="HTML", disable_web_page_preview=True)

async def start_monitor(bot_instance):
    global client, bot
    bot = bot_instance
    if not config.api_id or not config.api_hash:
        raise RuntimeError("Заполни TELEGRAM_API_ID и TELEGRAM_API_HASH в .env")
    client = TelegramClient(config.session_name, config.api_id, config.api_hash)
    await client.start()
    @client.on(events.NewMessage)
    async def handler(event):
        try:
            # Only process explicitly configured sources.
            configured = {p.lstrip("@").lower() for p, enabled in await db.get_sources() if enabled}
            chat = await event.get_chat()
            username = (getattr(chat, "username", "") or "").lower()
            peer_id = str(getattr(chat, "id", ""))
            if username not in configured and peer_id not in configured:
                return
            await process_message(event)
        except FloodWaitError as e:
            await asyncio.sleep(e.seconds)
        except Exception as e:
            print(f"Monitor error: {e}")
    print("Telegram user monitor started")
    await client.run_until_disconnected()
