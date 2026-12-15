import asyncio
from pathlib import Path
from telethon import TelegramClient
from app.config import config

async def main():
    if not config.api_id or not config.api_hash:
        raise RuntimeError("Заполни TELEGRAM_API_ID и TELEGRAM_API_HASH в .env")
    client = TelegramClient(config.session_name, config.api_id, config.api_hash)
    await client.start()
    me = await client.get_me()
    print(f"Авторизация успешна: user_id={me.id}. Файл сессии создан.")
    await client.disconnect()

if __name__ == "__main__":
    asyncio.run(main())
