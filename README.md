# OWERPASS STORE

Telegram-бот + Mini App с автозакупкой на LOLZTEAM Market. Подробная инструкция — `README-START-HERE.txt`.

Стек: FastAPI, aiogram 3, SQLAlchemy (PostgreSQL / SQLite), httpx.
Модули: `app/lzt.py` — клиент LZT Market API · `app/sync.py` — автоподгрузка и наценка ·
`app/shop.py` — покупка, возвраты, выдача · `app/cryptobot.py` — пополнение баланса · `app/bot.py` — бот.
