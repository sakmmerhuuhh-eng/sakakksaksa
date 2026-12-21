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


## Premium Arcade / Gift Collectibles (December 2026)

- Aviamasters and Ice Fishing use the store's real `users.balance_cents` balance. Both games settle outcomes on the server; client animation speed cannot change a result.
- Aviamasters uses a 280px layered crash-game field: rotating sunburst and moving grid, neon quadratic trajectory, and a transparent Three.js red biplane with a spinning propeller. The angle selector is 15°–75°. The base multiplier grows as `exp(0.065 * elapsedSeconds)`; `×` clouds multiply the bonus factor and `+` clouds add multiplier points. At round start the server commits the crash deadline and all bonus/rocket events. Cashout is accepted only against server time; animation never decides a payout. A missed cashout is settled as a crash, then the UI pauses and returns to a five-second wait.
- Ice Fishing retains the arctic 3D scene and 53-sector wheel. Three.js is used where available; Canvas remains the fallback.
- The NFT Upgrader uses a 220px SVG probability wheel with 60 ticks. The success-sector arc represents `clamp(sourceValue / targetValue * 95, 1, 80)%`; an optional balance top-up increases source value. The server generates the result and the exact target angle, and the pointer animation stops on that angle after six turns. Quick target multipliers are 1.5×, 2×, 3×, 5×, 10×, and 50×.
- The Gifts shop contains 152 base, additional, unupgraded, and regular gift artwork entries from a public Telegram gift artwork reference set. Preview images are loaded from the `ssamy2/TG_Photos` WebP collection. Players buy local cosmetic items with the same store balance, keep them in their in-app collection, equip up to three items on the profile, and use them in the in-app upgrader. These are collectible game items with Telegram gift artwork, not individually owned NFTs and not gifts transferred to a Telegram account.
- The catalogue is a set of 152 visual designs, not every unique NFT, model, backdrop, serial number, or secondary-market listing. For 119 designs matched to a public cross-market collection floor, the in-app price is based on the lowest tracked collection floor, converted from USD to UAH using the NBU rate for 2026-12-20 and capped at UAH 100,000 (Plush Pepe reaches the cap). 33 visual designs had no matched market floor and are priced as low-cost cosmetics at UAH 150; they are not presented as market-valued NFTs. The market snapshot is dated 2026-12-19 and can become stale; see [NFT price methodology](NFT_PRICE_SNAPSHOT_RU.md). The artwork repository documents its image URL format and free-use terms in its [README](https://github.com/ssamy2/TG_Photos).
- The cosmetic shop does not require `BOT_TOKEN` to display or buy local gift artwork. `BOT_TOKEN` may still be used by separate endpoints that read actual Telegram gifts when available.
- The in-app upgrader consumes only local game items. It does not call Telegram NFT upgrade, transfer, sell, or burn operations.

Run as before (`uvicorn app.main:app --host 0.0.0.0 --port 8000` after configuring the environment). Open the Mini App through the Telegram bot so signed `initData` and the main store balance are available. The current wallet remains the store balance in UAH; it is not a TON wallet. See [Aviamasters and Upgrader mechanics](AVI_UPGRADER_MECHANICS_RU.md) for formulas, endpoints, and settlement details.
