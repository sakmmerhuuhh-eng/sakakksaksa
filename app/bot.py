import asyncio
from aiogram import Bot, Dispatcher, F
from aiogram.filters import Command
from aiogram.types import Message
from app.config import config
from app import db
from app.data import CATEGORIES
from app.monitor import start_monitor

dp = Dispatcher()

def owner_only(message):
    return message.from_user and message.from_user.id == config.owner_id

@dp.message(Command("start"))
async def start(message: Message):
    if not owner_only(message): return
    await message.answer(
        "🕵️ <b>Freelance Hunter</b>\n"
        "Ищу потенциальные заказы в подключённых Telegram-источниках.\n\n"
        "<b>Команды:</b>\n"
        "/sources — список источников\n"
        "/addsource @channel — добавить публичный канал/группу\n"
        "/delsource @channel — удалить источник\n"
        "/categories — категории и переключатели\n"
        "/on category — включить категорию\n"
        "/off category — выключить категорию\n"
        "/recent — последние найденные заявки\n"
        "/help — помощь\n\n"
        "Сначала добавь источники командой /addsource.",
        parse_mode="HTML"
    )

@dp.message(Command("help"))
async def help_cmd(message: Message):
    if owner_only(message):
        await message.answer("Примеры:\n/addsource @freelance_chat\n/on telegram\n/off websites\n\n"
                             "Добавляй только каналы и группы, где мониторинг разрешён. Аккаунт мониторинга должен состоять в группе/иметь доступ к каналу.")

@dp.message(Command("sources"))
async def sources(message: Message):
    if not owner_only(message): return
    rows = await db.get_sources()
    await message.answer("Источники:\n" + ("\n".join(f"• {p} — {'вкл' if e else 'выкл'}" for p,e in rows) if rows else "Пока нет. Добавь через /addsource @name"))

@dp.message(Command("addsource"))
async def addsource(message: Message):
    if not owner_only(message): return
    parts = (message.text or "").split(maxsplit=1)
    if len(parts) < 2:
        return await message.answer("Формат: /addsource @channel")
    peer = parts[1].strip()
    if not peer.startswith("@"):
        return await message.answer("Для MVP укажи публичный @username источника.")
    await db.add_source(peer)
    await message.answer(f"Добавлен источник {peer}. Убедись, что аккаунт мониторинга имеет к нему доступ.")

@dp.message(Command("delsource"))
async def delsource(message: Message):
    if not owner_only(message): return
    parts = (message.text or "").split(maxsplit=1)
    if len(parts) < 2: return await message.answer("Формат: /delsource @channel")
    await db.remove_source(parts[1].strip())
    await message.answer("Источник удалён.")

@dp.message(Command("categories"))
async def categories(message: Message):
    if not owner_only(message): return
    lines = []
    for key,(label,_) in CATEGORIES.items():
        enabled = await db.get_setting(f"cat_{key}", "1")
        lines.append(f"• <code>{key}</code> — {label}: {'🟢' if enabled == '1' else '⚪'}")
    await message.answer("Категории:\n" + "\n".join(lines), parse_mode="HTML")

async def toggle(message, enabled):
    if not owner_only(message): return
    parts = (message.text or "").split(maxsplit=1)
    if len(parts) < 2 or parts[1] not in CATEGORIES:
        return await message.answer("Укажи ключ: " + ", ".join(CATEGORIES))
    await db.set_setting(f"cat_{parts[1]}", "1" if enabled else "0")
    await message.answer(f"{parts[1]}: {'включена' if enabled else 'выключена'}")

@dp.message(Command("on"))
async def on_cmd(message: Message): await toggle(message, True)
@dp.message(Command("off"))
async def off_cmd(message: Message): await toggle(message, False)

@dp.message(Command("recent"))
async def recent(message: Message):
    if not owner_only(message): return
    rows = await db.recent_orders()
    if not rows: return await message.answer("Пока заказов нет.")
    for created,cat,country,source,text,link in rows[:10]:
        snippet = text[:700].replace("&","&amp;").replace("<","&lt;").replace(">","&gt;")
        await message.answer(f"🧾 <b>{cat}</b> · {country}\n{created}\nИсточник: {source}\n\n{snippet}" + (f"\n{link}" if link else ""), parse_mode="HTML", disable_web_page_preview=True)

async def main():
    if not config.bot_token or not config.owner_id:
        raise RuntimeError("Заполни BOT_TOKEN и OWNER_TELEGRAM_ID в .env")
    await db.init_db()
    bot = Bot(config.bot_token)
    asyncio.create_task(start_monitor(bot))
    await dp.start_polling(bot)

if __name__ == "__main__":
    asyncio.run(main())
