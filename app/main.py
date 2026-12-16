import asyncio
import hmac
import json
import logging
import os
from contextlib import asynccontextmanager

from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import desc, func, select

from . import config, cryptobot, runtime, shop, sync
from .bot import make_router, start_scheduler
from .db import (LztRule, Order, Product, Review, SessionLocal, Setting, TopUp, User, get_float,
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
        _tasks.append(asyncio.create_task(dp.start_polling(bot)))
        _tasks.append(asyncio.create_task(start_scheduler(bot, config.ADMIN_ID)))
    _tasks.append(asyncio.create_task(sync.sync_loop()))
    _tasks.append(asyncio.create_task(cryptobot.poll_loop()))
    yield
    for t in _tasks:
        t.cancel()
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
        ).order_by(Product.category, Product.country, Product.price))).scalars().all()
        return [product_dict(p) for p in rows]


@app.get("/api/config")
async def get_config():
    async with SessionLocal() as db:
        crypto_on = cryptobot.enabled() and (await get_setting(db, "pay_cryptobot", "true")) != "false"
        return {
            "store": "OWERPASS STORE", "currency": config.CURRENCY,
            "reviews_url": "https://t.me/owerpass_repa",
            "crypto_enabled": crypto_on,
            "card_enabled": (await get_setting(db, "pay_uk_card", "false")) == "true",
            "support_contact": await get_setting(db, "support_contact", ""),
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
                       balance=0, created_at=utcnow())
            db.add(row)
            await db.commit()
        return {"id": uid, "balance": round(row.balance or 0, 2), "name": u.get("first_name") or ""}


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


@app.post("/api/topup")
async def topup(request: Request):
    user = await auth_user(request)
    if not cryptobot.enabled():
        raise HTTPException(503, "Пополнение через CryptoBot не подключено.")
    data = await request.json()
    try:
        amount = round(float(data.get("amount", 0)), 2)
    except (TypeError, ValueError):
        raise HTTPException(400, "Неверная сумма")
    async with SessionLocal() as db:
        minimum = await get_float(db, "min_topup", 10.0)
    if amount < minimum or amount > 100000:
        raise HTTPException(400, f"Сумма пополнения: от {minimum:g} {config.CURRENCY}")
    try:
        res = await cryptobot.create_topup(user["id"], amount)
    except Exception as e:
        runtime.log.warning("create invoice failed: %s", e)
        raise HTTPException(502, "Не удалось создать счёт в CryptoBot. Попробуйте позже.")
    return {"ok": True, "url": res["url"]}


@app.post("/api/buy")
async def buy(request: Request):
    user = await auth_user(request)
    await _check_subscription(user["id"])
    data = await request.json()
    try:
        pid = int(data.get("product_id"))
    except (TypeError, ValueError):
        raise HTTPException(400, "Неверный товар")
    try:
        order = await shop.purchase(user["id"], pid)
    except shop.ShopError as e:
        raise HTTPException(e.status, str(e))
    return {"ok": True, "order": order}


@app.get("/api/orders")
async def my_orders(request: Request):
    user = await auth_user(request)
    async with SessionLocal() as db:
        rows = (await db.execute(select(Order).where(Order.user_id == user["id"])
                                 .order_by(desc(Order.id)).limit(50))).scalars().all()
    return [{"id": o.id, "name": o.product_name, "price": o.price, "status": o.status,
             "delivery": o.delivery if o.status == "delivered" else "",
             "created": o.created_at.isoformat() if o.created_at else ""} for o in rows]


@app.post("/api/orders/{order_id}/code")
async def order_code(order_id: int, request: Request):
    user = await auth_user(request)
    try:
        return {"ok": True, "message": await shop.get_login_code(user["id"], order_id)}
    except shop.ShopError as e:
        raise HTTPException(e.status, str(e))


@app.post("/api/reviews")
async def create_review(request: Request):
    data = await request.json()
    init_data = request.headers.get("X-Telegram-Init-Data", "")
    if config.WEBAPP_AUTH_REQUIRED and not verify_webapp_init_data(init_data, TOKEN):
        raise HTTPException(401, "Откройте магазин через Telegram-бота.")
    text = str(data.get("text", "")).strip()
    try:
        rating = int(data.get("rating", 5))
    except (TypeError, ValueError):
        rating = 0
    if not text or len(text) > 800 or rating not in range(1, 6):
        raise HTTPException(400, "Проверьте текст и оценку.")
    u = parse_init_user(init_data) if init_data else {}
    async with SessionLocal() as db:
        db.add(Review(user_id=int(u.get("id", 0) or 0), name=(u.get("first_name") or "Покупатель")[:60],
                      text=text, rating=rating, approved=False))
        await db.commit()
    return {"ok": True, "message": "Отзыв отправлен на модерацию."}


# ============================== админка ==============================
def require_admin(secret: str):
    if not config.ADMIN_SECRET or not hmac.compare_digest(secret or "", config.ADMIN_SECRET):
        raise HTTPException(403, "Доступ запрещён")


@app.get("/admin")
async def admin_page():
    return FileResponse(os.path.join(STATIC, "admin.html"))


SETTING_KEYS = {
    "margin_percent", "fx_rate", "min_profit_percent", "sync_minutes", "auto_sync", "min_topup",
    "supplier_threshold", "support_contact", "pay_uk_card", "pay_cryptobot", "pay_xrocket", "pay_stars",
}


@app.get("/api/admin/settings")
async def admin_settings(x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    async with SessionLocal() as db:
        rows = (await db.execute(select(Setting))).scalars().all()
        d = {x.key: x.value for x in rows}
    d.update(lzt_configured=lzt.configured, cryptobot_configured=cryptobot.enabled(),
             currency=config.CURRENCY, sync=sync.status)
    return d


@app.post("/api/admin/settings")
async def save_settings(request: Request, x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    d = await request.json()
    async with SessionLocal() as db:
        for key, value in d.items():
            if key not in SETTING_KEYS:
                continue
            if isinstance(value, bool):
                value = "true" if value else "false"
            if key in {"margin_percent", "fx_rate", "min_profit_percent", "sync_minutes", "min_topup",
                       "supplier_threshold"}:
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
async def lzt_status(x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    out = {"configured": lzt.configured, "sync": sync.status, "balance": None, "error": None}
    if lzt.configured:
        try:
            out["balance"] = (await lzt.me()).get("balance")
        except LztError as e:
            out["error"] = str(e)
    return out


@app.post("/api/admin/lzt/sync")
async def lzt_sync(x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    return await sync.run_sync()


def _rule_dict(r: LztRule) -> dict:
    try:
        params = json.loads(r.params or "{}")
    except ValueError:
        params = {}
    return {"id": r.id, "name": r.name, "enabled": r.enabled, "category": r.category, "params": params,
            "margin": r.margin, "max_items": r.max_items}


@app.get("/api/admin/rules")
async def rules_list(x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    async with SessionLocal() as db:
        rows = (await db.execute(select(LztRule).order_by(LztRule.id))).scalars().all()
        counts = dict((await db.execute(select(Product.rule_id, func.count(Product.id)).where(
            Product.source == "lzt", Product.in_stock == True, Product.sold == False  # noqa: E712
        ).group_by(Product.rule_id))).all())
    return [{**_rule_dict(r), "in_stock": counts.get(r.id, 0)} for r in rows]


@app.post("/api/admin/rules")
async def rules_save(request: Request, x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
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
async def rules_delete(rule_id: int, x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    async with SessionLocal() as db:
        r = await db.get(LztRule, rule_id)
        if r:
            await db.delete(r)
            await db.commit()
    asyncio.create_task(sync.run_sync())
    return {"ok": True}


@app.post("/api/admin/rules/preview")
async def rules_preview(request: Request, x_admin_secret: str = Header(default="")):
    """Пробный поиск по фильтрам (без сохранения): сколько лотов и по каким ценам."""
    require_admin(x_admin_secret)
    d = await request.json()
    async with SessionLocal() as db:
        margin, fx = await sync.get_pricing(db)
    m = d.get("margin")
    m = margin if m in (None, "") else float(m)
    try:
        items = await lzt.search(str(d.get("category") or "telegram"), sync.merged_params(d.get("params") or {}))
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
async def admin_products(x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    async with SessionLocal() as db:
        rows = (await db.execute(select(Product).order_by(Product.id.desc()).limit(300))).scalars().all()
        return [{"id": p.id, "name": p.name, "category": p.category, "country": p.country, "price": p.price,
                 "cost": p.cost, "description": p.description, "active": p.active, "source": p.source,
                 "in_stock": p.in_stock, "sold": p.sold} for p in rows]


@app.post("/api/admin/products")
async def save_product(request: Request, x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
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
async def delete_product(product_id: int, x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    async with SessionLocal() as db:
        obj = await db.get(Product, product_id)
        if obj:
            await db.delete(obj)
            await db.commit()
    return {"ok": True}


@app.get("/api/admin/orders")
async def admin_orders(x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    async with SessionLocal() as db:
        rows = (await db.execute(select(Order).order_by(desc(Order.id)).limit(100))).scalars().all()
    return [{"id": o.id, "user_id": o.user_id, "name": o.product_name, "price": o.price, "cost": o.cost,
             "profit": round(o.price - o.cost, 2) if o.status == "delivered" else 0, "status": o.status,
             "error": o.error, "created": o.created_at.isoformat(timespec="minutes") if o.created_at else ""}
            for o in rows]


@app.post("/api/admin/orders/{order_id}/refund")
async def admin_order_refund(order_id: int, x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    return {"message": await shop.admin_refund(order_id)}


@app.post("/api/admin/orders/{order_id}/recheck")
async def admin_order_recheck(order_id: int, x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    return {"message": await shop.admin_recheck(order_id)}


@app.get("/api/admin/stats")
async def admin_stats(x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    return await shop.stats()


@app.get("/api/admin/users")
async def admin_users(x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    async with SessionLocal() as db:
        rows = (await db.execute(select(User).order_by(desc(User.balance)).limit(100))).scalars().all()
    return [{"user_id": u.user_id, "username": u.username, "first_name": u.first_name,
             "balance": round(u.balance or 0, 2)} for u in rows]


@app.post("/api/admin/balance")
async def admin_balance(request: Request, x_admin_secret: str = Header(default="")):
    """Ручное начисление/списание баланса пользователя (оплата картой и т.п.)."""
    require_admin(x_admin_secret)
    d = await request.json()
    try:
        uid, amount = int(d.get("user_id")), float(d.get("amount"))
    except (TypeError, ValueError):
        raise HTTPException(400, "Нужны user_id и amount")
    async with SessionLocal() as db:
        u = await db.get(User, uid)
        if not u:
            raise HTTPException(404, "Пользователь не найден (он должен хотя бы раз открыть бота)")
        u.balance = round((u.balance or 0) + amount, 2)
        await db.commit()
        new = u.balance
    if amount > 0:
        await runtime.notify_user(uid, f"✅ Баланс пополнен на <b>{amount:g} {runtime.esc(config.CURRENCY)}</b>.")
    return {"ok": True, "balance": new}


@app.get("/health")
async def health():
    return {"ok": True}
