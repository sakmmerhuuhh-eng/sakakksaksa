"""Покупка: списание с баланса -> автозакупка на LZT -> выдача данных. Возврат при сбое."""
import asyncio
import json
from collections import defaultdict

from sqlalchemy import func, select, update

from . import config
from .db import Order, Product, SessionLocal, User, get_float, get_setting, set_setting, utcnow
from .lzt import LztError, lzt
from .runtime import esc, log, notify_admin, notify_user


class ShopError(Exception):
    def __init__(self, message: str, code: str = "error", status: int = 400):
        super().__init__(message)
        self.code, self.status = code, status


_user_locks: dict[int, asyncio.Lock] = defaultdict(asyncio.Lock)


def cur() -> str:
    return config.CURRENCY


# ---------- данные для выдачи ----------
def _is_opaque_supplier_value(value) -> bool:
    """Не показывать покупателю длинные технические токены поставщика."""
    if value is None:
        return False
    value = str(value).strip()
    if len(value) > 160:
        return True
    # Длинные hex/base64-подобные значения обычно являются внутренними
    # идентификаторами/секретами, а не логином или номером телефона.
    compact = value.replace(" ", "")
    if len(compact) >= 48 and all(c in "0123456789abcdefABCDEF" for c in compact):
        return True
    return False


def build_delivery(item: dict) -> str:
    """Собирает понятную выдачу, отбрасывая служебные поля ответа LZT."""
    lines = []
    ld = item.get("loginData") or item.get("login_data") or {}
    if isinstance(ld, dict):
        login = ld.get("login") or ld.get("username") or ld.get("email")
        password = ld.get("password")
        if login and not _is_opaque_supplier_value(login):
            lines.append(f"Логин: {login}")
        if password and not _is_opaque_supplier_value(password):
            lines.append(f"Пароль: {password}")
        # Поле raw часто содержит длинные внутренние токены/сериализованный
        # ответ. Не выводим его автоматически в заказ или уведомление.
        raw = ld.get("raw")
        if raw and not lines and not _is_opaque_supplier_value(raw):
            raw_text = str(raw).strip()
            if len(raw_text) <= 160 and "\n" not in raw_text:
                lines.append(f"Данные: {raw_text}")
    elif ld and not _is_opaque_supplier_value(ld):
        raw_text = str(ld).strip()
        if len(raw_text) <= 160:
            lines.append(f"Данные: {raw_text}")

    mail = item.get("emailLoginData")
    if isinstance(mail, dict):
        mail_login = mail.get("login") or mail.get("email")
        mail_password = mail.get("password")
        if mail_login and not _is_opaque_supplier_value(mail_login):
            lines.append(f"Почта: {mail_login}")
        if mail_password and not _is_opaque_supplier_value(mail_password):
            lines.append(f"Пароль почты: {mail_password}")

    for key, label in (("telegram_phone", "Телефон"), ("telegram_id", "Telegram ID"),
                       ("telegram_username", "Username")):
        value = item.get(key)
        if value and not _is_opaque_supplier_value(value) and not any(
            line.startswith(label + ":") for line in lines
        ):
            lines.append(f"{label}: {value}")

    if not lines:
        return "Данные аккаунта пока не удалось распознать. Обратитесь в поддержку с номером заказа."
    return "\n".join(lines)


def extract_codes(obj) -> list[str]:
    out: list[str] = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k == "code" and v not in (None, ""):
                out.append(str(v))
            else:
                out += extract_codes(v)
    elif isinstance(obj, list):
        for x in obj:
            out += extract_codes(x)
    return out


async def _deliver_messages(order: Order, delivery: str):
    text = (f"✅ <b>Заказ #{order.id} выполнен</b>\n{esc(order.product_name)}\n\n"
            f"<code>{esc(delivery)}</code>\n\n"
            "Данные сохранены в магазине: «Мои заказы».")
    await notify_user(order.user_id, text)


async def _refund(order_id: int, reason: str, *, product_gone: bool, status: str = "refunded") -> bool:
    """Возврат на баланс покупателя. Срабатывает один раз."""
    async with SessionLocal() as db:
        o = await db.get(Order, order_id)
        res = await db.execute(update(Order).where(
            Order.id == order_id, Order.status.in_(("processing", "review"))
        ).values(status=status, error=reason[:500], updated_at=utcnow()))
        if res.rowcount != 1:
            return False
        refund_cents = int(round(float(o.price or 0) * 100))
        await db.execute(update(User).where(User.user_id == o.user_id)
                         .values(balance_cents=User.balance_cents + refund_cents,
                                 balance=User.balance + refund_cents / 100))
        p = await db.get(Product, o.product_id)
        if p:
            p.reserved = False
            if product_gone:
                p.in_stock = False
        await db.commit()
        uid, price, name = o.user_id, o.price, o.product_name
    await notify_user(uid, f"↩️ Заказ #{order_id} не выполнен: {esc(reason)}\n"
                           f"<b>{price:g} {esc(cur())}</b> возвращены на баланс.")
    return True


# ---------- покупка ----------
async def purchase(user_id: int, product_id: int, discount_percent: float = 0) -> dict:
    if not lzt.configured:
        raise ShopError("Автозакупка не настроена", "config", 503)
    async with _user_locks[user_id]:
        return await _purchase(user_id, product_id, discount_percent)


async def _purchase(user_id: int, product_id: int, discount_percent: float = 0) -> dict:
    # ---- фаза 1: резерв лота и списание баланса (атомарно) ----
    async with SessionLocal() as db:
        p = await db.get(Product, product_id)
        if not p or p.source != "lzt" or not p.lzt_item_id:
            raise ShopError("Этот товар нельзя купить автоматически", "not_buyable")
        price = round(float(p.price) * (1 - max(0, min(90, discount_percent)) / 100), 2)
        r = await db.execute(update(Product).where(
            Product.id == product_id, Product.active == True, Product.in_stock == True,  # noqa: E712
            Product.sold == False, Product.reserved == False,  # noqa: E712
        ).values(reserved=True))
        if r.rowcount != 1:
            await db.rollback()
            raise ShopError("Аккаунт уже недоступен — выберите другой", "unavailable", 409)
        price_cents = int(round(price * 100))
        r = await db.execute(update(User).where(User.user_id == user_id, User.balance_cents >= price_cents)
                             .values(balance_cents=User.balance_cents - price_cents,
                                     balance=User.balance - price_cents / 100))
        if r.rowcount != 1:
            await db.rollback()
            raise ShopError("Недостаточно средств на балансе", "balance", 402)
        order = Order(user_id=user_id, product_id=p.id, product_name=p.name, lzt_item_id=p.lzt_item_id,
                      lzt_category=p.lzt_category or "telegram",
                      price=price, status="processing", created_at=utcnow(), updated_at=utcnow())
        db.add(order)
        await db.commit()
        oid, lzt_id, name = order.id, p.lzt_item_id, p.name
        fx = await get_float(db, "fx_rate", 1.0) or 1.0
        min_profit = await get_float(db, "min_profit_percent", 0.0)

    # ---- фаза 2: проверка лота и покупка на LZT ----
    try:
        item = await lzt.get_item(lzt_id)
        if item.get("item_state") not in (None, "active"):
            raise LztError("лот уже продан", sold=True)
        lzt_price = float(item["price"])
        if item.get("item_origin") in config.BANNED_ORIGINS:
            raise LztError("товар недоступен для продажи", sold=True)
        if (item.get("telegram_spam_block") is True
                or str(item.get("telegram_spam_block", item.get("telegram_spam", ""))).strip().lower()
                in {"1", "true", "yes", "да", "on"}):
            raise LztError("товар со спам-блоком запрещён в магазине", sold=True)
        cost_now = lzt_price * fx
        if price < cost_now * (1 + min_profit / 100.0):
            # цена на LZT выросла — продавать в минус не будем; обновим цену в каталоге
            async with SessionLocal() as db:
                pr = await db.get(Product, product_id)
                if pr:
                    pr.cost = round(cost_now, 4)
                await db.commit()
            raise LztError("цена на поставщике изменилась")
        # Avoid an extra /me request on every purchase. The supplier's atomic
        # fast-buy response is the authoritative balance/availability check.
        bought = await lzt.fast_buy(lzt_id, lzt_price)
    except LztError as e:
        if e.ambiguous:
            return await _to_review(oid, f"неоднозначный ответ LZT: {e}")
        gone = e.sold
        reason = "аккаунт уже продан" if gone else str(e)[:200] or "ошибка поставщика"
        await _refund(oid, reason, product_gone=gone)
        await notify_admin(f"⚠️ Заказ #{oid} ({esc(name)}) не выполнен: {esc(e)}. Деньги возвращены.")
        raise ShopError(f"Не удалось купить: {reason}. Деньги возвращены на баланс.", "failed", 409)
    except Exception as e:  # непредвиденное — безопаснее проверить вручную
        log.exception("purchase crashed")
        return await _to_review(oid, f"внутренняя ошибка: {e}")

    # ---- фаза 3: выдача ----
    delivery = build_delivery(bought) or "Данные не получены автоматически — администратор отправит их вручную."
    paid_cost = round(float(bought.get("price", lzt_price)) * fx, 2)
    async with SessionLocal() as db:
        o = await db.get(Order, oid)
        o.status, o.delivery, o.cost, o.updated_at = "delivered", delivery, paid_cost, utcnow()
        pr = await db.get(Product, product_id)
        if pr:
            pr.sold, pr.in_stock, pr.reserved = True, False, False
        await db.commit()
        order_out = {"id": o.id, "status": o.status, "delivery": o.delivery, "name": o.product_name,
                     "price": o.price, "category": o.lzt_category}
        profit = o.price - paid_cost
        o_copy = o
    await _deliver_messages(o_copy, delivery)
    await notify_admin(f"🛒 Продажа #{oid}: {esc(name)}\nЦена: {price:g} {esc(cur())} · "
                       f"закупка: {paid_cost:g} · прибыль: <b>{profit:g} {esc(cur())}</b>")
    if "Данные не получены" in delivery:
        await notify_admin(f"❗ Заказ #{oid}: LZT не вернул данные аккаунта в ответе. Проверьте покупку "
                           f"(лот {lzt_id}) в кабинете LZT и отправьте данные покупателю.")
    # Balance monitoring is non-critical for the buyer response; don't make the
    # completed purchase wait for another supplier API call.
    asyncio.create_task(_check_low_balance())
    return order_out


async def _to_review(oid: int, reason: str) -> dict:
    async with SessionLocal() as db:
        await db.execute(update(Order).where(Order.id == oid, Order.status == "processing")
                         .values(status="review", error=reason[:500], updated_at=utcnow()))
        await db.commit()
        o = await db.get(Order, oid)
    await notify_admin(f"❗ Заказ #{oid} требует проверки: {esc(reason)}\n"
                       f"Деньги покупателя заморожены, лот зарезервирован.\n"
                       f"/recheck {oid} — проверить, куплен ли лот · /refund {oid} — вернуть деньги")
    await notify_user(o.user_id, f"⏳ Заказ #{oid} обрабатывается. Мы сообщим, как только он будет готов.")
    return {"id": oid, "status": "review", "name": o.product_name, "price": o.price, "delivery": ""}


async def _check_low_balance():
    bal = await lzt.balance()
    if bal is None:
        return
    async with SessionLocal() as db:
        await set_setting(db, "supplier_balance", round(bal, 2))
        thr = await get_float(db, "supplier_threshold", 1000.0)
        await db.commit()
    if bal < thr:
        await notify_admin(f"⚠️ Баланс LZT: {bal:g} (порог {thr:g}). Пополните, чтобы автозакупка не останавливалась.")


# ---------- ручное управление проблемными заказами ----------
async def admin_refund(order_id: int) -> str:
    ok = await _refund(order_id, "возврат администратором", product_gone=False)
    return "Возврат выполнен." if ok else "Заказ не найден или уже обработан (возврат возможен только для статуса review)."


async def admin_recheck(order_id: int) -> str:
    async with SessionLocal() as db:
        o = await db.get(Order, order_id)
    if not o or o.status != "review":
        return "Заказ не найден или не в статусе review."
    try:
        item = await lzt.get_item(o.lzt_item_id)
    except LztError as e:
        return f"Не удалось проверить: {e}"
    delivery = build_delivery(item)
    if not delivery:
        return "Данные аккаунта недоступны — лот, похоже, НЕ куплен. Можно вернуть деньги: /refund %d" % order_id
    async with SessionLocal() as db:
        res = await db.execute(update(Order).where(Order.id == order_id, Order.status == "review").values(
            status="delivered", delivery=delivery, cost=round(float(item.get("price", 0)) * (await get_float(db, "fx_rate", 1.0)), 2),
            updated_at=utcnow()))
        if res.rowcount != 1:
            return "Заказ уже обработан."
        p = await db.get(Product, o.product_id)
        if p:
            p.sold, p.in_stock, p.reserved = True, False, False
        await db.commit()
        o = await db.get(Order, order_id)
    await _deliver_messages(o, delivery)
    return "Лот куплен — данные отправлены покупателю."


async def get_login_code(user_id: int, order_id: int) -> str:
    """Legacy route guard: do not fetch or expose Telegram login credentials.

    Login codes and active sessions are authentication secrets. Direct buyers to
    support for legitimate account-access issues instead of retrieving secrets.
    """
    async with SessionLocal() as db:
        o = await db.get(Order, order_id)
    if not o or o.user_id != user_id or o.status != "delivered":
        raise ShopError("Заказ не найден", "not_found", 404)
    raise ShopError(
        "Автоматическая выдача кодов входа отключена. Если возникла проблема с заказом, "
        "нажмите «Проблема со входом» — мы передадим обращение поддержке.",
        "login_help", 409,
    )


# ---------- статистика ----------
async def stats() -> dict:
    async with SessionLocal() as db:
        row = (await db.execute(select(func.count(Order.id), func.coalesce(func.sum(Order.price), 0),
                                       func.coalesce(func.sum(Order.cost), 0))
                                .where(Order.status == "delivered"))).one()
        users = (await db.execute(select(func.count(User.user_id)))).scalar() or 0
        held = (await db.execute(select(func.count(Order.id)).where(Order.status == "review"))).scalar() or 0
        in_stock = (await db.execute(select(func.count(Product.id)).where(
            Product.active == True, Product.in_stock == True, Product.sold == False))).scalar() or 0  # noqa: E712
        liab_cents = (await db.execute(select(func.coalesce(func.sum(User.balance_cents), 0)))).scalar() or 0
        liab = int(liab_cents) / 100
    return {"orders": row[0], "revenue": round(row[1], 2), "cost": round(row[2], 2),
            "profit": round(row[1] - row[2], 2), "users": users, "review": held,
            "products": in_stock, "user_balances": round(liab, 2)}
