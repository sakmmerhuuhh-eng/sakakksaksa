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

- `app/static/premium-games.js` adds the Aviamasters flight scene and the two-phase Ice Fishing wheel / fish / aircraft bonus scene. Both are visual **demo modes** with a separate local virtual TON balance; they do not debit or credit the store wallet and do not represent real-money payouts. The demo balance is stored in the browser.
- The existing server-backed store wallet and legacy casino rounds remain separate and continue to use the configured store currency (currently UAH). The existing NFT upgrader now supports Roll Under / Roll Over and an 80% maximum win chance with a 5% edge factor.
- First visit to Gifts issues three starter collectibles once per account. Existing inventory history prevents re-issuing them after a user sells them.
- GSAP, lottie-web and pako are loaded from CDN. `renderTgsGift(url, container)` attempts to inflate and render a Telegram `.tgs` animation and falls back to the existing inline SVG art if the asset is unavailable. No external gift asset URL is hard-coded because the current backend gift catalogue does not provide verified Telegram collectible asset URLs.

Run as before (`uvicorn app.main:app --host 0.0.0.0 --port 8000` after configuring the environment). For a browser-only visual check, serve the project through the existing FastAPI app so `/static/...` and the API routes resolve correctly.
