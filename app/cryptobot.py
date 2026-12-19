"""Пополнение баланса через CryptoBot (Crypto Pay API). Оплата проверяется только
запросом к API CryptoBot, а не ответом браузера."""
import asyncio

import httpx
from sqlalchemy import select, update

from . import config
from .db import SessionLocal, TopUp, User, utcnow
from .runtime import esc, log, notify_admin, notify_user


def enabled() -> bool:
    return bool(config.CRYPTOBOT_TOKEN)


async def _call(method: str, params: dict | None = None):
    async with httpx.AsyncClient(timeout=30) as c:
        r = await c.post(f"{config.CRYPTOBOT_BASE_URL}/{method}", json=params or {},
                         headers={"Crypto-Pay-API-Token": config.CRYPTOBOT_TOKEN})
    data = r.json()
    if not data.get("ok"):
        raise RuntimeError(str(data.get("error") or data))
    return data["result"]


async def create_topup(user_id: int, amount: float) -> dict:
    async with SessionLocal() as db:
        t = TopUp(user_id=user_id, amount=amount, provider="cryptobot", status="pending",
                  created_at=utcnow())
        db.add(t)
        await db.commit()
        tid = t.id
    inv = await _call("createInvoice", {
        "currency_type": "fiat", "fiat": config.CRYPTOBOT_FIAT, "amount": f"{amount:.2f}",
        "description": "Пополнение баланса OWERPASS STORE", "payload": str(tid),
        "expires_in": 3600, "allow_comments": False,
    })
    url = inv.get("mini_app_invoice_url") or inv.get("bot_invoice_url") or inv.get("pay_url") or ""
    async with SessionLocal() as db:
        t = await db.get(TopUp, tid)
        t.invoice_id = str(inv.get("invoice_id"))
        t.pay_url = url
        await db.commit()
    return {"id": tid, "url": url}


async def credit_topup(topup_id: int) -> bool:
    """Начисляет деньги ровно один раз (атомарная смена статуса pending -> paid)."""
    async with SessionLocal() as db:
        t = await db.get(TopUp, topup_id)
        if not t:
            return False
        res = await db.execute(update(TopUp).where(TopUp.id == topup_id, TopUp.status == "pending")
                               .values(status="paid"))
        if res.rowcount != 1:
            return False
        amount_cents = int(round(float(t.amount or 0) * 100))
        await db.execute(update(User).where(User.user_id == t.user_id)
                         .values(balance_cents=User.balance_cents + amount_cents,
                                 balance=User.balance + amount_cents / 100))
        await db.commit()
        uid, amount = t.user_id, t.amount
    await notify_user(uid, f"✅ Баланс пополнен на <b>{amount:g} {esc(config.CURRENCY)}</b>.")
    # Use the actual payment provider stored on the top-up. This function also
    # credits Telegram Stars, xRocket and Monobank payments.
    async with SessionLocal() as db:
        paid_topup = await db.get(TopUp, topup_id)
        provider = (paid_topup.provider if paid_topup else "unknown")
    provider_labels = {
        "cryptobot": "CryptoBot",
        "stars": "Telegram Stars ⭐",
        "xrocket": "xRocket",
        "monobank": "Monobank",
    }
    provider_label = provider_labels.get(provider, provider)
    await notify_admin(f"💰 Пополнение: пользователь {uid}, {amount:g} {esc(config.CURRENCY)} ({esc(provider_label)})")
    return True


async def poll_loop():
    """Раз в 15 секунд проверяет неоплаченные счета."""
    while True:
        await asyncio.sleep(15)
        if not enabled():
            continue
        try:
            async with SessionLocal() as db:
                pending = (await db.execute(select(TopUp).where(
                    TopUp.status == "pending", TopUp.provider == "cryptobot",
                    TopUp.invoice_id != ""))).scalars().all()
            if not pending:
                continue
            ids = ",".join(t.invoice_id for t in pending[:100])
            res = await _call("getInvoices", {"invoice_ids": ids})
            items = res.get("items", []) if isinstance(res, dict) else res
            by_id = {str(i.get("invoice_id")): i for i in items}
            for t in pending:
                inv = by_id.get(t.invoice_id)
                if not inv:
                    continue
                if inv.get("status") == "paid":
                    await credit_topup(t.id)
                elif inv.get("status") == "expired":
                    async with SessionLocal() as db:
                        await db.execute(update(TopUp).where(TopUp.id == t.id, TopUp.status == "pending")
                                         .values(status="expired"))
                        await db.commit()
        except Exception as e:
            log.warning("cryptobot poll error: %s", e)
