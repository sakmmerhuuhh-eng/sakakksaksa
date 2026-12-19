# OWERPASS STORE

Telegram-бот + Mini App с автозакупкой на LOLZTEAM Market. Подробная инструкция — `README-START-HERE.txt`.

Стек: FastAPI, aiogram 3, SQLAlchemy (PostgreSQL / SQLite), httpx.
Модули: `app/lzt.py` — клиент LZT Market API · `app/sync.py` — автоподгрузка и наценка ·
`app/shop.py` — покупка, возвраты, выдача · `app/cryptobot.py` — пополнение баланса · `app/bot.py` — бот.

## Визуальное обновление и промокоды

- В Mini App добавлена заставка с анимацией появления и сгенерированная иллюстрация маркетплейса.
- Иконки разделов каталога отображаются как изображения/брендовые знаки; для разделов без брендовой иконки используется арт.
- В админ-панели появилась вкладка «Промокоды»: создание скидки 1–90%, необязательный лимит активаций, необязательная дата окончания и включение/отключение кода.
- Покупатель может применить промокод на экране подтверждения покупки. Скидка применяется на сервере; проверяются активность, срок и лимит. Скидка не позволяет обойти проверку минимальной прибыльности при закупке на LZT.


## Premium Arcade update (December 2026)

- Aviamasters and Ice Fishing now debit and credit the same `users.balance_cents` wallet as the store. The browser never holds a virtual TON balance and cannot decide the payout.
- New server-settled rounds: `POST /api/arcade/avi` and `POST /api/arcade/ice`. Aviamasters uses a server-generated landing result with a 2.00x win (48.5% probability, 97% theoretical return). Ice Fishing uses the existing server-side fish distribution (97% theoretical return). Both are stored in round history and use the configured store currency (currently UAH).
- The client provides fixed-wing-style flight motion, detailed aircraft/carrier models, an arctic fishing scene, a 53-sector wheel, fish and aircraft bonus animation. Three.js procedural 3D models are loaded from CDN when available; the detailed Canvas renderer remains as a fallback if WebGL or the CDN is unavailable. Animation speed affects presentation only, never the server result.
- Telegram NFT inventory now reads unique gifts through the official Bot API `getUserGifts` method. Stickers are proxied through the backend so the bot token is never exposed to the browser; animated `.tgs` stickers use pako + lottie-web with an SVG fallback. No invented starter items, local gift prices, mock sale proceeds, or fake collectible IDs are generated.
- Set `BOT_TOKEN` in the server environment for Telegram Gifts API access. If it is missing or Telegram denies access, the inventory reports the API error rather than showing fabricated NFTs.
- Selling, upgrading, or transferring a user's Telegram NFT is intentionally not simulated. The Bot API's `upgradeGift` and `transferGift` methods require a Business Connection and specific business rights; enable that integration before exposing any irreversible NFT operation.
- GSAP, CustomEase, lottie-web, pako and Three.js are loaded from CDN. The app remains usable without Three.js: both games fall back to Canvas rendering.

Run as before (`uvicorn app.main:app --host 0.0.0.0 --port 8000` after configuring the environment). Open the Mini App through the Telegram bot so the signed `initData` and server balance are available.
