import asyncio
import hmac
import json
import logging
import os
import secrets
import uuid
from datetime import datetime
from contextlib import asynccontextmanager

from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import desc, func, or_, select

from . import catalog as market, config, cryptobot, monobank, xrocket, runtime, shop, sync
from .bot import make_router, start_scheduler
from .casino import make_casino_router, settle_round, MIN_BET, MAX_BET, money
from .db import (CasinoBet, CasinoBalanceLog, LztRule, Order, Product, PromoCode, Review, SessionLocal, Setting, TopUp, User, get_float,
                 get_setting, init_db, set_setting, utcnow)
from .lzt import LztError, lzt
from .security import parse_init_user, verify_webapp_init_data

logging.basicConfig(level=logging.INFO)
TOKEN = config.TOKEN
bot = Bot(TOKEN, default=DefaultBotProperties(parse_mode=ParseMode.HTML)) if TOKEN else None
dp = Dispatcher()
_tasks: list = []


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    runtime.bot = bot
    if bot:
        dp.include_router(make_router(bot, config.ADMIN_ID, config.CHANNEL_ID, config.REVIEWS_CHAT_ID))
        dp.include_router(make_casino_router(config.ADMIN_ID))
        _tasks.append(asyncio.create_task(dp.start_polling(bot)))
        _tasks.append(asyncio.create_task(start_scheduler(bot, config.ADMIN_ID)))
    _tasks.append(asyncio.create_task(sync.sync_loop()))
    _tasks.append(asyncio.create_task(cryptobot.poll_loop()))
    yield
    for t in _tasks:
        t.cancel()
    await lzt.close()
    if bot:
        await bot.session.close()


app = FastAPI(title="Owerpass Store", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=os.path.join(os.path.dirname(__file__), "static")), name="static")
STATIC = os.path.join(os.path.dirname(__file__), "static")


# ======================= публичная часть (Mini App) =======================
@app.get("/")
async def index():
    return FileResponse(os.path.join(STATIC, "index.html"))


def product_dict(p: Product) -> dict:
    return {"id": p.id, "name": p.name, "category": p.category, "country": p.country, "price": p.price,
            "description": p.description, "buyable": p.source == "lzt"}


@app.get("/api/catalog")
async def catalog():
    async with SessionLocal() as db:
        rows = (await db.execute(select(Product).where(
            Product.active == True, Product.in_stock == True,  # noqa: E712
            Product.sold == False, Product.reserved == False  # noqa: E712
        ).order_by(Product.price))).scalars().all()
        _, fx = await sync.get_pricing(db)
    bal = await market.balance() or 0
    return [product_dict(p) for p in rows if p.source != "lzt" or p.cost <= bal * fx + 1e-6][:200]


@app.get("/api/categories")
async def categories():
    return list(market.CATEGORIES.values())


@app.get("/api/browse/{slug}")
async def browse(slug: str, page: int = 1, q: str = "", country: str = "", sort: str = "cheap",
                 min_price: float | None = None, max_price: float | None = None,
                 premium: str = "", password: str = ""):
    if slug not in market.CATEGORIES:
        raise HTTPException(404, "Нет такого раздела")
    try:
        if min_price is not None and min_price < 0: min_price = 0
        if max_price is not None and max_price < 0: max_price = 0
        if min_price is not None and max_price is not None and min_price > max_price:
            raise HTTPException(400, "Минимальная цена не может быть выше максимальной.")
        return await market.browse(slug, max(1, min(page, 500)), q.strip()[:60], country[:2].upper(), sort,
                                  min_price, max_price, premium, password)
    except LztError as e:
        runtime.log.warning("browse %s: %s", slug, e)
        raise HTTPException(502, "Раздел временно недоступен, попробуйте через минуту.")


@app.get("/api/config")
async def get_config():
    async with SessionLocal() as db:
        crypto_on = cryptobot.enabled() and (await get_setting(db, "pay_cryptobot", "true")) != "false"
        xrocket_on = xrocket.enabled() and (await get_setting(db, "pay_xrocket", "false")) == "true"
        mono_on = await monobank.enabled() and (await get_setting(db, "pay_monobank", "false")) == "true"
        stars_on = (await get_setting(db, "pay_stars", "false")) == "true" and bot is not None
        return {
            "store": "OWERPASS STORE", "currency": config.CURRENCY, "seasonal": config.SEASONAL,
            "reviews_url": "https://t.me/owerpass_repa",
            "crypto_enabled": crypto_on,
            "xrocket_enabled": xrocket_on,
            "monobank_enabled": mono_on,
            "stars_enabled": stars_on,
            "stars_rate": await get_float(db, "stars_rate", 1.0),
            "card_enabled": (await get_setting(db, "pay_uk_card", "false")) == "true",
            "support_contact": await get_setting(db, "support_contact", ""),
            "card_details": await get_setting(db, "card_details", ""),
            "card_label": await get_setting(db, "card_label", "Оплата картой"),
            "min_topup": await get_float(db, "min_topup", 10.0),
            "buy_enabled": lzt.configured,
        }


async def auth_user(request: Request) -> dict:
    """Проверенный пользователь Telegram из initData (обязательно для денег)."""
    init = request.headers.get("X-Telegram-Init-Data", "")
    if not verify_webapp_init_data(init, TOKEN):
        raise HTTPException(401, "Откройте магазин через Telegram-бота (или перезапустите Mini App).")
    u = parse_init_user(init)
    uid = int(u.get("id", 0) or 0)
    if not uid:
        raise HTTPException(401, "Не удалось определить пользователя.")
    async with SessionLocal() as db:
        row = await db.get(User, uid)
        if not row:
            row = User(user_id=uid, username=u.get("username") or "", first_name=u.get("first_name") or "",
                       balance=0, balance_cents=0, created_at=utcnow())
            db.add(row)
            await db.commit()
        return {"id": uid, "balance": round((row.balance_cents or 0) / 100, 2), "name": u.get("first_name") or ""}


async def _check_subscription(uid: int):
    if not bot or not config.CHANNEL_ID:
        return
    try:
        m = await bot.get_chat_member(config.CHANNEL_ID, uid)
    except Exception:
        return  # не смогли проверить — не блокируем покупку
    if m.status in ("left", "kicked"):
        raise HTTPException(403, "Подпишитесь на канал магазина, чтобы покупать.")


@app.get("/api/me")
async def me(request: Request):
    return await auth_user(request)


@app.post("/api/casino/play")
async def miniapp_casino_play(request: Request):
    """Play one server-resolved round from the Mini App using the shop balance."""
    user = await auth_user(request)
    data = await request.json()
    game = str(data.get("game") or "")
    if game not in {"dice", "coinflip", "mines", "crash"}:
        raise HTTPException(400, "Неизвестная игра.")
    try:
        from decimal import Decimal, ROUND_HALF_UP
        bet = int((Decimal(str(data.get("bet", "0"))) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    except Exception:
        raise HTTPException(400, "Укажите корректную ставку.")
    if not MIN_BET <= bet <= MAX_BET:
        raise HTTPException(400, "Ставка должна быть от 5 до 500 ₴.")
    cfg_value = ""
    try:
        if game == "dice":
            threshold = int(data.get("threshold", 47))
            if not 2 <= threshold <= 98:
                raise ValueError()
            cfg_value = str(threshold)
        elif game == "mines":
            mines = int(data.get("mines", 5)); picks = int(data.get("picks", 1))
            if not 1 <= mines <= 10 or not 1 <= picks <= 25 - mines:
                raise ValueError()
            cfg_value = f"{mines}:{picks}"
        elif game == "crash":
            from decimal import Decimal
            target = Decimal(str(data.get("target", "2.00")))
            if target < Decimal("1.10") or target > Decimal("20.00"):
                raise ValueError()
            cfg_value = str(target)
    except Exception:
        raise HTTPException(400, "Проверьте параметры игры.")
    request_id = str(data.get("request_id") or "")
    if not request_id or len(request_id) > 64:
        raise HTTPException(400, "Некорректный идентификатор раунда.")
    try:
        result = await settle_round(user["id"], game, bet, cfg_value, secrets.token_hex(32),
                                    str(user["id"]), request_id)
    except ValueError as e:
        raise HTTPException(400, str(e))
    if result.get("duplicate"):
        raise HTTPException(409, "Этот раунд уже был обработан. Обновите баланс.")
    return {"ok": True, "game": game, "bet_id": result["bet_id"], "win": result["win"],
            "bet": result["bet"] if "bet" in result else bet, "payout": result["payout"],
            "balance": result["balance"] / 100, "multiplier": result["multiplier"],
            "details": result["details"], "seed": result["seed"],
            "seed_hash": result["seed_hash"], "nonce": result["nonce"]}


@app.get("/api/casino/history")
async def miniapp_casino_history(request: Request):
    user = await auth_user(request)
    async with SessionLocal() as db:
        rows = (await db.execute(select(CasinoBet).where(CasinoBet.user_id == user["id"])
                                 .order_by(CasinoBet.id.desc()).limit(20))).scalars().all()
    return [{"id": x.id, "game": x.game, "bet": x.bet / 100, "payout": x.payout / 100,
             "created_at": x.created_at.isoformat() if x.created_at else "", "details": x.details}
            for x in rows]


@app.post("/api/topup")
async def topup(request: Request):
    user = await auth_user(request)
    data = await request.json()
    provider = str(data.get("provider") or "cryptobot").lower()
    try:
        amount = round(float(data.get("amount", 0)), 2)
    except (TypeError, ValueError):
        raise HTTPException(400, "Неверная сумма")
    async with SessionLocal() as db:
        minimum = await get_float(db, "min_topup", 10.0)
        allowed = {
            "cryptobot": cryptobot.enabled() and (await get_setting(db, "pay_cryptobot", "true")) != "false",
            "xrocket": xrocket.enabled() and (await get_setting(db, "pay_xrocket", "false")) == "true",
            "monobank": await monobank.enabled() and (await get_setting(db, "pay_monobank", "false")) == "true",
        }
    if provider not in allowed or not allowed[provider]:
        raise HTTPException(503, "Этот способ оплаты не подключён.")
    if amount < minimum or amount > 100000:
        raise HTTPException(400, f"Сумма пополнения: от {minimum:g} {config.CURRENCY}")
    try:
        creator = {"cryptobot": cryptobot.create_topup, "xrocket": xrocket.create_topup,
                   "monobank": monobank.create_topup}[provider]
        res = await creator(user["id"], amount)
    except Exception as e:
        runtime.log.warning("%s invoice creation failed: %s", provider, e)
        raise HTTPException(502, "Не удалось создать счёт. Проверьте настройки платёжного провайдера.")
    return {"ok": True, "url": res["url"]}


@app.post("/api/topup/stars")
async def topup_stars(request: Request):
    user = await auth_user(request)
    if not bot:
        raise HTTPException(503, "Telegram Stars недоступны: бот не настроен.")
    data = await request.json()
    try: stars = int(data.get("stars", 0))
    except (TypeError, ValueError): raise HTTPException(400, "Неверное количество Stars")
    async with SessionLocal() as db:
        if (await get_setting(db, "pay_stars", "false")) != "true":
            raise HTTPException(503, "Оплата Telegram Stars отключена.")
        rate = await get_float(db, "stars_rate", 1.0)
        minimum = await get_float(db, "min_topup", 10.0)
    amount = round(stars * rate, 2)
    if stars < 1 or stars > 100000 or amount < minimum:
        raise HTTPException(400, f"Минимум {minimum:g} {config.CURRENCY}.")
    from aiogram.types import LabeledPrice
    async with SessionLocal() as db:
        t = TopUp(user_id=user["id"], amount=amount, provider="stars", status="pending", created_at=utcnow())
        db.add(t); await db.flush(); t.invoice_id = str(stars); await db.commit(); tid = t.id
    try:
        await bot.send_invoice(chat_id=user["id"], title="Пополнение OWERPASS STORE",
            description=f"Зачисление {amount:g} {config.CURRENCY} на баланс магазина",
            payload=f"topup:{tid}", provider_token="", currency="XTR", prices=[LabeledPrice(label="Пополнение баланса", amount=stars)])
    except Exception as e:
        async with SessionLocal() as db:
            t = await db.get(TopUp, tid)
            if t: t.status = "expired"; await db.commit()
        runtime.log.warning("Stars invoice failed: %s", e)
        raise HTTPException(502, "Не удалось отправить счёт в Telegram.")
    return {"ok": True, "sent": True}


@app.post("/webhooks/xrocket")
async def xrocket_webhook(request: Request):
    import hashlib, hmac, time
    raw = await request.body()
    signature = request.headers.get("Signature", "")
    timestamp = request.headers.get("Signature-Timestamp", "")
    version = request.headers.get("Signature-Version", "")
    if not config.XROCKET_WEBHOOK_SECRET or version != "v1" or not signature or not timestamp:
        raise HTTPException(401, "Invalid signature")
    try: fresh = abs(time.time() * 1000 - int(timestamp)) <= 300000
    except ValueError: fresh = False
    expected = hmac.new(config.XROCKET_WEBHOOK_SECRET.encode(), timestamp.encode() + b"." + raw, hashlib.sha256).hexdigest()
    if not fresh or not hmac.compare_digest(expected, signature):
        raise HTTPException(401, "Invalid signature")
    event = json.loads(raw)
    data = event.get("data") or {}; inv = data.get("invoice") or {}; payment = data.get("payment") or {}
    if event.get("type") == "invoice" and data.get("event") == "payment_status_changed" and payment.get("status") == "paid":
        try: tid = int(inv.get("clientInvoiceId") or (inv.get("callback") or {}).get("payload", {}).get("topup_id"))
        except (TypeError, ValueError): return {"ok": True}
        async with SessionLocal() as db:
            t = await db.get(TopUp, tid)
            if t and t.provider == "xrocket" and t.status == "pending":
                await cryptobot.credit_topup(tid)
    return {"ok": True}


@app.post("/webhooks/monobank")
async def monobank_webhook(request: Request):
    raw = await request.body()
    if not await monobank.verify_webhook(raw, request.headers.get("X-Sign", "")):
        raise HTTPException(401, "Invalid signature")
    data = json.loads(raw)
    if data.get("status") == "success":
        try: tid = int(data.get("reference", ""))
        except (TypeError, ValueError): return {"ok": True}
        async with SessionLocal() as db:
            t = await db.get(TopUp, tid)
            if t and t.provider == "monobank" and t.status == "pending" and int(data.get("amount", 0)) >= int(round(t.amount * 100)):
                await cryptobot.credit_topup(tid)
    return {"ok": True}


@app.post("/api/promo/validate")
async def validate_promo(request: Request):
    user = await auth_user(request)
    d = await request.json()
    code = str(d.get("code") or "").strip().upper()[:40]
    if not code: raise HTTPException(400, "Введите промокод.")
    async with SessionLocal() as db:
        p = (await db.execute(select(PromoCode).where(PromoCode.code == code))).scalars().first()
        if not p or not p.active: raise HTTPException(400, "Промокод недействителен.")
        if p.expires_at and p.expires_at <= utcnow(): raise HTTPException(400, "Срок действия промокода истёк.")
        if p.max_uses and p.uses >= p.max_uses: raise HTTPException(400, "Лимит активаций исчерпан.")
        return {"ok": True, "code": p.code, "discount_percent": p.discount_percent}


@app.post("/api/buy")
async def buy(request: Request):
    user = await auth_user(request)
    await _check_subscription(user["id"])
    data = await request.json()
    try:
        pid = int(data.get("product_id"))
    except (TypeError, ValueError):
        raise HTTPException(400, "Неверный товар")
    promo_code = str(data.get("promo_code") or "").strip().upper()[:40]
    discount = 0.0
    promo_id = None
    if promo_code:
        async with SessionLocal() as db:
            promo = (await db.execute(select(PromoCode).where(PromoCode.code == promo_code))).scalars().first()
            if not promo or not promo.active:
                raise HTTPException(400, "Промокод не найден или отключён.")
            if promo.expires_at and promo.expires_at <= utcnow():
                raise HTTPException(400, "Срок действия промокода истёк.")
            if promo.max_uses and promo.uses >= promo.max_uses:
                raise HTTPException(400, "Лимит активаций промокода исчерпан.")
            discount, promo_id = float(promo.discount_percent), promo.id
    try:
        order = await shop.purchase(user["id"], pid, discount)
    except shop.ShopError as e:
        raise HTTPException(e.status, str(e))
    if promo_id and order.get("status") == "delivered":
        async with SessionLocal() as db:
            promo = await db.get(PromoCode, promo_id)
            if promo:
                promo.uses += 1
                await db.commit()
    return {"ok": True, "order": order}


@app.get("/api/orders")
async def my_orders(request: Request):
    user = await auth_user(request)
    async with SessionLocal() as db:
        rows = (await db.execute(select(Order).where(Order.user_id == user["id"])
                                 .order_by(desc(Order.id)).limit(50))).scalars().all()
    return [{"id": o.id, "name": o.product_name, "price": o.price, "status": o.status,
             "category": o.lzt_category or "telegram",
             "delivery": o.delivery if o.status == "delivered" else "",
             "created": o.created_at.isoformat() if o.created_at else ""} for o in rows]


@app.post("/api/orders/{order_id}/code")
async def order_code(order_id: int, request: Request):
    user = await auth_user(request)
    try:
        return {"ok": True, "message": await shop.get_login_code(user["id"], order_id)}
    except shop.ShopError as e:
        raise HTTPException(e.status, str(e))


@app.post("/api/orders/{order_id}/login-help")
async def order_login_help(order_id: int, request: Request):
    user = await auth_user(request)
    async with SessionLocal() as db:
        order = await db.get(Order, order_id)
        if not order or order.user_id != user["id"] or order.status != "delivered":
            raise HTTPException(404, "Заказ не найден.")
        order_name = order.product_name
    await runtime.notify_admin(
        f"🆘 <b>Проблема со входом</b> · заказ #{order_id}\n"
        f"Покупатель: <code>{user['id']}</code>\nТовар: {runtime.esc(order_name)}"
    )
    return {"ok": True, "message": f"Обращение по заказу #{order_id} отправлено поддержке. Мы проверим заказ и свяжемся с вами."}


@app.post("/api/reviews")
async def create_review(request: Request):
    # Отзывы всегда привязаны к реальному Telegram-пользователю.
    user = await auth_user(request)
    try:
        data = await request.json()
    except Exception:
        raise HTTPException(400, "Некорректные данные отзыва.")
    text_value = str(data.get("text", "")).strip()
    try:
        rating = int(data.get("rating", 5))
    except (TypeError, ValueError):
        rating = 0
    if not text_value or len(text_value) > 800 or rating not in range(1, 6):
        raise HTTPException(400, "Напишите отзыв до 800 символов и выберите оценку от 1 до 5.")
    async with SessionLocal() as db:
        review = Review(
            user_id=user["id"],
            name=(user.get("name") or "Покупатель")[:60],
            text=text_value,
            rating=rating,
            approved=False,
            posted=False,
        )
        db.add(review)
        await db.commit()
        review_id = review.id
    await runtime.notify_admin(f"⭐ Новый отзыв #{review_id}, оценка {rating}/5. Проверьте командой /reviewqueue.")
    return {"ok": True, "id": review_id, "message": "Отзыв отправлен на модерацию. Спасибо!"}


# ============================== админка ==============================
ADMIN_USERNAME = os.getenv("ADMIN_USERNAME", "MaskYoY").lstrip("@").casefold()


def require_admin(secret: str = "", init_data: str = ""):
    """Админка доступна только по подписанному Telegram initData админа.
    ADMIN_SECRET оставлен как аварийный способ входа, если он явно настроен.
    """
    if init_data and verify_webapp_init_data(init_data, TOKEN):
        user = parse_init_user(init_data)
        uid = int(user.get("id", 0) or 0)
        username = str(user.get("username") or "").casefold()
        if (config.ADMIN_ID and uid == config.ADMIN_ID) or (
            username and username == ADMIN_USERNAME
        ):
            return
    if config.ADMIN_SECRET and secret and hmac.compare_digest(secret, config.ADMIN_SECRET):
        return
    raise HTTPException(403, "Доступ запрещён. Откройте админ-панель кнопкой в Telegram-боте.")


@app.get("/admin")
async def admin_page():
    return FileResponse(os.path.join(STATIC, "admin.html"))


SETTING_KEYS = {
    "margin_percent", "fx_rate", "min_profit_percent", "sync_minutes", "auto_sync", "min_topup",
    "supplier_threshold", "support_contact", "card_details", "card_label", "pay_uk_card", "pay_cryptobot", "pay_xrocket", "pay_stars", "pay_monobank", "stars_rate", "xrocket_uah_per_usdt",
}


@app.get("/api/admin/promos")
async def admin_promos(x_admin_secret: str = Header(default=""), x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    async with SessionLocal() as db:
        rows = (await db.execute(select(PromoCode).order_by(PromoCode.id.desc()))).scalars().all()
    return [{"id": p.id, "code": p.code, "discount_percent": p.discount_percent, "max_uses": p.max_uses,
             "uses": p.uses, "active": p.active, "expires_at": p.expires_at.isoformat() if p.expires_at else ""} for p in rows]


@app.post("/api/admin/promos")
async def admin_promo_create(request: Request, x_admin_secret: str = Header(default=""), x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    d = await request.json()
    code = str(d.get("code") or "").strip().upper()[:40]
    try:
        discount = float(d.get("discount_percent", 0)); max_uses = int(d.get("max_uses", 0) or 0)
    except (TypeError, ValueError):
        raise HTTPException(400, "Проверьте скидку и лимит активаций.")
    if not code or not code.replace("_", "").replace("-", "").isalnum() or not 1 <= discount <= 90 or max_uses < 0:
        raise HTTPException(400, "Код: буквы/цифры, скидка 1–90%, лимит от 0.")
    expires = None
    if d.get("expires_at"):
        try: expires = datetime.fromisoformat(str(d["expires_at"]))
        except ValueError: raise HTTPException(400, "Неверная дата окончания.")
    async with SessionLocal() as db:
        if (await db.execute(select(PromoCode).where(PromoCode.code == code))).scalars().first():
            raise HTTPException(409, "Такой промокод уже существует.")
        p = PromoCode(code=code, discount_percent=discount, max_uses=max_uses, uses=0, active=True, expires_at=expires, created_at=utcnow())
        db.add(p); await db.commit()
    return {"ok": True}


@app.post("/api/admin/promos/{promo_id}/toggle")
async def admin_promo_toggle(promo_id: int, x_admin_secret: str = Header(default=""), x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    async with SessionLocal() as db:
        p = await db.get(PromoCode, promo_id)
        if not p: raise HTTPException(404, "Промокод не найден.")
        p.active = not p.active; await db.commit()
        return {"ok": True, "active": p.active}


@app.get("/api/admin/settings")
async def admin_settings(x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    async with SessionLocal() as db:
        rows = (await db.execute(select(Setting))).scalars().all()
        d = {x.key: x.value for x in rows}
    d.update(lzt_configured=lzt.configured, cryptobot_configured=cryptobot.enabled(),
             xrocket_configured=xrocket.enabled(), monobank_configured=bool(config.MONOBANK_TOKEN),
             currency=config.CURRENCY, sync=sync.status)
    return d


@app.post("/api/admin/settings")
async def save_settings(request: Request, x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    d = await request.json()
    async with SessionLocal() as db:
        for key, value in d.items():
            if key not in SETTING_KEYS:
                continue
            if isinstance(value, bool):
                value = "true" if value else "false"
            if key in {"margin_percent", "fx_rate", "min_profit_percent", "sync_minutes", "min_topup",
                       "supplier_threshold", "stars_rate", "xrocket_uah_per_usdt"}:
                try:
                    float(value)
                except (TypeError, ValueError):
                    raise HTTPException(400, f"Неверное число: {key}")
            await set_setting(db, key, value)
        await db.flush()
        await sync.reprice_all(db)   # новая наценка/курс сразу меняют цены в каталоге
        await db.commit()
    return {"ok": True}


@app.get("/api/admin/lzt/status")
async def lzt_status(x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    checked = datetime.utcnow().isoformat(timespec="seconds") + "Z"
    out = {"configured": lzt.configured, "sync": sync.status, "balance": None,
           "balance_currency": None, "account_id": None, "profile_keys": [],
           "balance_fields": {}, "error": None, "balance_source": "GET /me user.balance",
           "balance_checked_at": checked}
    if lzt.configured:
        try:
            # Read /me exactly once. Previously this route called it twice, which
            # could produce inconsistent diagnostics and needless API latency.
            user = await lzt.me()
            live_balance = lzt.profile_balance(user)
            if live_balance is None:
                raise LztError("LZT /me не вернул числовое поле user.balance; старое значение не используется")
            out["balance"] = live_balance
            out["balance_currency"] = (user.get("currency") or user.get("currency_code")
                                        or user.get("balance_currency"))
            out["account_id"] = user.get("user_id") or user.get("id")
            # Diagnostics help identify whether the token points to another LZT
            # account or whether the profile exposes separate available/held values.
            out["profile_keys"] = sorted(str(k) for k in user.keys())
            for key in ("balance", "available_balance", "balance_available",
                        "hold_balance", "balance_hold", "currency", "currency_code",
                        "balance_currency", "user_id", "id"):
                val = user.get(key)
                if isinstance(val, (str, int, float, bool)) or val is None:
                    if key in user:
                        out["balance_fields"][key] = val
            market._bal.update(value=live_balance, at=__import__("time").monotonic())
            async with SessionLocal() as db:
                await set_setting(db, "supplier_balance", round(live_balance, 2))
                await db.commit()
        except LztError as e:
            out["error"] = str(e)
    return out

@app.post("/api/admin/lzt/sync")
async def lzt_sync(x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    return await sync.run_sync()


def _rule_dict(r: LztRule) -> dict:
    try:
        params = json.loads(r.params or "{}")
    except ValueError:
        params = {}
    return {"id": r.id, "name": r.name, "enabled": r.enabled, "category": r.category, "params": params,
            "margin": r.margin, "max_items": r.max_items}


@app.get("/api/admin/rules")
async def rules_list(x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    async with SessionLocal() as db:
        rows = (await db.execute(select(LztRule).order_by(LztRule.id))).scalars().all()
        counts = dict((await db.execute(select(Product.rule_id, func.count(Product.id)).where(
            Product.source == "lzt", Product.in_stock == True, Product.sold == False  # noqa: E712
        ).group_by(Product.rule_id))).all())
    return [{**_rule_dict(r), "in_stock": counts.get(r.id, 0)} for r in rows]


@app.post("/api/admin/rules")
async def rules_save(request: Request, x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    d = await request.json()
    name = str(d.get("name", "")).strip()[:80]
    if not name:
        raise HTTPException(400, "Укажите название правила")
    params = d.get("params") or {}
    if not isinstance(params, dict):
        raise HTTPException(400, "params должен быть объектом")
    margin = d.get("margin")
    margin = None if margin in (None, "") else float(margin)
    async with SessionLocal() as db:
        rid = d.get("id")
        r = await db.get(LztRule, int(rid)) if rid else LztRule(created_at=utcnow())
        if r is None:
            raise HTTPException(404, "Правило не найдено")
        r.name, r.enabled = name, bool(d.get("enabled", True))
        r.category = str(d.get("category") or "telegram")[:40]
        r.params = json.dumps(params, ensure_ascii=False)
        r.margin = margin
        r.max_items = max(1, min(int(d.get("max_items") or 40), 500))
        db.add(r)
        await db.commit()
        rule_id = r.id
    asyncio.create_task(sync.run_sync())   # сразу подтянуть товары по новым фильтрам
    return {"ok": True, "id": rule_id}


@app.delete("/api/admin/rules/{rule_id}")
async def rules_delete(rule_id: int, x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    async with SessionLocal() as db:
        r = await db.get(LztRule, rule_id)
        if r:
            await db.delete(r)
            await db.commit()
    asyncio.create_task(sync.run_sync())
    return {"ok": True}


@app.post("/api/admin/rules/preview")
async def rules_preview(request: Request, x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    """Пробный поиск по фильтрам (без сохранения): сколько лотов и по каким ценам."""
    require_admin(x_admin_secret, x_telegram_init_data)
    d = await request.json()
    async with SessionLocal() as db:
        margin, fx = await sync.get_pricing(db)
    m = d.get("margin")
    m = margin if m in (None, "") else float(m)
    try:
        items = await lzt.search(str(d.get("category") or "telegram"), sync.merged_params(d.get("params") or {}, str(d.get("category") or "telegram")))
    except LztError as e:
        raise HTTPException(502, f"LZT: {e}")
    sample = []
    for it in items[:8]:
        try:
            cost = float(it["price"]) * fx
        except (KeyError, TypeError, ValueError):
            continue
        country, desc_, _ = sync.describe_item(it)
        sample.append({"country": country, "description": desc_, "cost": round(cost, 2),
                       "price": sync.sale_price(cost, m)})
    raw_keys = sorted(items[0].keys()) if items else []
    return {"count": len(items), "sample": sample, "raw_keys": raw_keys}


@app.get("/api/admin/products")
async def admin_products(x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    async with SessionLocal() as db:
        rows = (await db.execute(select(Product).order_by(Product.id.desc()).limit(300))).scalars().all()
        return [{"id": p.id, "name": p.name, "category": p.category, "country": p.country, "price": p.price,
                 "cost": p.cost, "description": p.description, "active": p.active, "source": p.source,
                 "in_stock": p.in_stock, "sold": p.sold} for p in rows]


@app.post("/api/admin/products")
async def save_product(request: Request, x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    d = await request.json()
    async with SessionLocal() as db:
        pid = d.get("id")
        obj = await db.get(Product, int(pid)) if pid else Product(name="", source="manual")
        if obj is None:
            raise HTTPException(404, "Товар не найден")
        if obj.source == "manual":
            obj.name = str(d.get("name", "")).strip()[:160]
            if not obj.name:
                raise HTTPException(400, "Укажите название")
            obj.category = str(d.get("category", "Цифровые товары"))[:80]
            obj.country = str(d.get("country", "—"))[:60]
            obj.price = max(0, float(d.get("price", 0)))
            obj.description = str(d.get("description", ""))[:2000]
        obj.active = bool(d.get("active", True))   # для автотоваров можно только скрыть/показать
        db.add(obj)
        await db.commit()
        return {"ok": True, "id": obj.id}


@app.delete("/api/admin/products/{product_id}")
async def delete_product(product_id: int, x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    async with SessionLocal() as db:
        obj = await db.get(Product, product_id)
        if obj:
            await db.delete(obj)
            await db.commit()
    return {"ok": True}


@app.get("/api/admin/orders")
async def admin_orders(x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    async with SessionLocal() as db:
        rows = (await db.execute(select(Order).order_by(desc(Order.id)).limit(100))).scalars().all()
    return [{"id": o.id, "user_id": o.user_id, "name": o.product_name, "price": o.price, "cost": o.cost,
             "profit": round(o.price - o.cost, 2) if o.status == "delivered" else 0, "status": o.status,
             "error": o.error, "created": o.created_at.isoformat(timespec="minutes") if o.created_at else ""}
            for o in rows]


@app.post("/api/admin/orders/{order_id}/refund")
async def admin_order_refund(order_id: int, x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    return {"message": await shop.admin_refund(order_id)}


@app.post("/api/admin/orders/{order_id}/recheck")
async def admin_order_recheck(order_id: int, x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    return {"message": await shop.admin_recheck(order_id)}


@app.get("/api/admin/stats")
async def admin_stats(x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    return await shop.stats()


@app.get("/api/admin/reviews")
async def admin_reviews(x_admin_secret: str = Header(default=""),
                        x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    async with SessionLocal() as db:
        rows = (await db.execute(select(Review).order_by(desc(Review.id)).limit(100))).scalars().all()
    return [{"id": r.id, "user_id": r.user_id, "name": r.name, "text": r.text,
             "rating": r.rating, "approved": r.approved, "posted": r.posted} for r in rows]


@app.post("/api/admin/reviews/{review_id}/approve")
async def admin_review_approve(review_id: int, x_admin_secret: str = Header(default=""),
                               x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    async with SessionLocal() as db:
        review = await db.get(Review, review_id)
        if not review:
            raise HTTPException(404, "Отзыв не найден")
        if review.posted:
            return {"ok": True, "message": "Отзыв уже опубликован."}
        if not bot or not config.REVIEWS_CHAT_ID:
            raise HTTPException(503, "Не настроен бот или REVIEWS_CHAT_ID.")
        try:
            await bot.send_message(
                config.REVIEWS_CHAT_ID,
                f"⭐ <b>Отзыв о OWERPASS STORE</b>\nОценка: {'⭐' * review.rating}\n\n"
                f"{runtime.esc(review.text)}\n\n— {runtime.esc(review.name)}"
            )
        except Exception as e:
            runtime.log.exception("review publish failed")
            raise HTTPException(502, "Не удалось опубликовать отзыв. Проверьте права бота в канале.")
        review.approved = True
        review.posted = True
        await db.commit()
    return {"ok": True, "message": "Отзыв опубликован."}


@app.post("/api/admin/reviews/{review_id}/reject")
async def admin_review_reject(review_id: int, x_admin_secret: str = Header(default=""),
                              x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    async with SessionLocal() as db:
        review = await db.get(Review, review_id)
        if not review:
            raise HTTPException(404, "Отзыв не найден")
        await db.delete(review)
        await db.commit()
    return {"ok": True, "message": "Отзыв отклонён."}


@app.get("/api/admin/users")
async def admin_users(q: str = "", x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    """Search by Telegram numeric ID or username; empty query shows top users."""
    require_admin(x_admin_secret, x_telegram_init_data)
    q = (q or "").strip().lstrip("@")[:80]
    async with SessionLocal() as db:
        stmt = select(User)
        if q:
            clauses = [User.username.ilike(f"%{q}%"), User.first_name.ilike(f"%{q}%")]
            if q.isdigit():
                clauses.append(User.user_id == int(q))
            stmt = stmt.where(or_(*clauses)).order_by(desc(User.user_id)).limit(100)
        else:
            stmt = stmt.order_by(desc(User.balance_cents)).limit(100)
        rows = (await db.execute(stmt)).scalars().all()
    return [{"user_id": u.user_id, "username": u.username, "first_name": u.first_name,
             "balance": round((u.balance_cents or 0) / 100, 2)} for u in rows]


@app.post("/api/admin/balance")
async def admin_balance(request: Request, x_admin_secret: str = Header(default=""),
                      x_telegram_init_data: str = Header(default="")):
    """Ручное начисление/списание баланса пользователя (оплата картой и т.п.)."""
    require_admin(x_admin_secret, x_telegram_init_data)
    d = await request.json()
    try:
        amount = float(d.get("amount"))
        raw_uid = str(d.get("user_id") or "").strip()
        username = str(d.get("username") or "").strip().lstrip("@")[:80]
        if raw_uid and raw_uid.lstrip("+").isdigit():
            uid = int(raw_uid)
        elif raw_uid:
            username = raw_uid.lstrip("@").strip()[:80]
            uid = None
        else:
            uid = None
    except (TypeError, ValueError):
        raise HTTPException(400, "Укажите корректные user_id/username и сумму")
    if not amount or abs(amount) > 100000:
        raise HTTPException(400, "Сумма должна быть ненулевой и не превышать 100000")
    if uid is None and not username:
        raise HTTPException(400, "Укажите Telegram ID или username")
    async with SessionLocal() as db:
        u = await db.get(User, uid) if uid is not None else None
        if u is None and username:
            matches = (await db.execute(select(User).where(User.username.ilike(username)).limit(2))).scalars().all()
            if len(matches) > 1:
                raise HTTPException(409, "Найдено несколько совпадений. Ищите по точному Telegram ID.")
            u = matches[0] if matches else None
        if not u:
            raise HTTPException(404, "Пользователь не найден. Он должен хотя бы раз открыть бота; попробуйте поиск по точному @username или ID.")
        uid = u.user_id
        delta_cents = int(round(amount * 100))
        current_cents = int(u.balance_cents or 0)
        if current_cents + delta_cents < 0:
            raise HTTPException(400, "Баланс не может быть отрицательным")
        u.balance_cents = current_cents + delta_cents
        u.balance = u.balance_cents / 100
        await db.commit()
        new = u.balance_cents / 100
    if amount > 0:
        await runtime.notify_user(uid, f"✅ Баланс пополнен на <b>{amount:g} {runtime.esc(config.CURRENCY)}</b>.")
    return {"ok": True, "balance": new}


@app.get("/api/admin/casino/stats")
async def admin_casino_stats(x_admin_secret: str = Header(default=""),
                             x_telegram_init_data: str = Header(default="")):
    require_admin(x_admin_secret, x_telegram_init_data)
    from datetime import timedelta
    now = utcnow()
    async with SessionLocal() as db:
        async def totals(since):
            row = (await db.execute(select(func.coalesce(func.sum(CasinoBet.bet), 0),
                                            func.coalesce(func.sum(CasinoBet.payout), 0),
                                            func.count(CasinoBet.id))
                                    .where(CasinoBet.created_at >= since))).one()
            return {"turnover": int(row[0]), "payouts": int(row[1]), "rounds": int(row[2]),
                    "rtp": round((int(row[1]) / int(row[0]) * 100), 2) if row[0] else 0}
        all_time = await totals(datetime.min)
        d24 = await totals(now - timedelta(hours=24))
        d7 = await totals(now - timedelta(days=7))
        top = (await db.execute(select(CasinoBet.user_id, func.sum(CasinoBet.bet).label("turnover"),
                                        func.sum(CasinoBet.payout).label("payouts"))
                                .group_by(CasinoBet.user_id).order_by(func.sum(CasinoBet.bet).desc()).limit(10))).all()
        recent_logs = (await db.execute(select(CasinoBalanceLog).order_by(desc(CasinoBalanceLog.id)).limit(20))).scalars().all()
    return {"all_time": all_time, "24h": d24, "7d": d7,
            "top": [{"user_id": int(x[0]), "turnover": int(x[1] or 0), "payouts": int(x[2] or 0)} for x in top],
            "adjustments": [{"id": x.id, "user_id": x.user_id, "admin_id": x.admin_id,
                             "delta": x.delta, "balance_after": x.balance_after, "reason": x.reason,
                             "created_at": x.created_at.isoformat() if x.created_at else None} for x in recent_logs]}


@app.post("/api/admin/casino/adjust")
async def admin_casino_adjust(request: Request, x_admin_secret: str = Header(default=""),
                              x_telegram_init_data: str = Header(default="")):
    admin = require_admin(x_admin_secret, x_telegram_init_data)
    data = await request.json()
    try:
        uid = int(data.get("user_id"))
        delta = int(data.get("delta_cents"))
        reason = str(data.get("reason") or "Ручная корректировка")[:250]
    except (TypeError, ValueError):
        raise HTTPException(400, "Укажите user_id и delta_cents (копейки)")
    if not delta or abs(delta) > 10_000_000:
        raise HTTPException(400, "Корректировка должна быть ненулевой и не более 100 000 ₴")
    admin_id = int(config.ADMIN_ID or 0)
    if not admin_id and x_telegram_init_data:
        try: admin_id = int(parse_init_user(x_telegram_init_data).get("id") or 0)
        except Exception: admin_id = 0
    async with SessionLocal() as db:
        async with db.begin():
            u = (await db.execute(select(User).where(User.user_id == uid).with_for_update())).scalar_one_or_none()
            if not u:
                raise HTTPException(404, "Пользователь не найден")
            before = int(u.balance_cents or 0)
            if before + delta < 0:
                raise HTTPException(400, "Баланс не может быть отрицательным")
            u.balance_cents = before + delta
            u.balance = (before + delta) / 100
            db.add(CasinoBalanceLog(user_id=uid, admin_id=admin_id, delta=delta,
                                   balance_after=before + delta, reason=reason, created_at=utcnow()))
            after = before + delta
    return {"ok": True, "balance_cents": after}


@app.get("/health")
async def health():
    return {"ok": True}
