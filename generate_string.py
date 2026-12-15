from telethon import TelegramClient
from telethon.sessions import StringSession
import os

API_ID = int(input("Введи API_ID: "))
API_HASH = input("Введи API_HASH: ")
PHONE = input("Введи номер телефона (+380...): ")

async def main():
    client = TelegramClient(StringSession(""), API_ID, API_HASH)
    await client.start(phone=PHONE)
    print("\n✅ Твоя STRING_SESSION (скопируй и сохрани!):")
    print(client.session.save())
    await client.disconnect()

import asyncio
asyncio.run(main())
