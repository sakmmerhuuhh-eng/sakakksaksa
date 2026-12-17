"""xRocket Pay API invoices. Payments are credited only from signed webhooks."""
import httpx
from . import config
from .db import SessionLocal, TopUp, utcnow, get_float

BASE = "https://pay.api.xrocket.exchange"

def enabled():
    return bool(config.XROCKET_TOKEN and config.PUBLIC_BASE_URL)

async def create_topup(user_id: int, amount: float) -> dict:
    async with SessionLocal() as db:
        t = TopUp(user_id=user_id, amount=amount, provider="xrocket", status="pending", created_at=utcnow())
        db.add(t); await db.commit(); tid = t.id
    async with SessionLocal() as db:
        rate = await get_float(db, "xrocket_uah_per_usdt", config.XROCKET_UAH_PER_USDT)
    if rate <= 0:
        raise RuntimeError("XROCKET_UAH_PER_USDT must be positive")
    usdt = amount / rate
    payload = {
        "priceAmount": f"{usdt:.2f}", "priceCurrency": "USDT",
        "description": "Пополнение баланса OWERPASS STORE",
        "clientInvoiceId": str(tid), "expiresIn": 3600000,
        "callback": {"callbackUrl": config.PUBLIC_BASE_URL.rstrip("/") + "/webhooks/xrocket",
                     "payload": {"topup_id": tid}},
    }
    async with httpx.AsyncClient(timeout=30) as c:
        r = await c.post(BASE + "/api/v1/invoices", json=payload,
                         headers={"Authorization": f"Bearer {config.XROCKET_TOKEN}", "Accept": "application/json"})
    if r.status_code not in (200, 201):
        raise RuntimeError(f"xRocket API {r.status_code}: {r.text[:300]}")
    inv = r.json()
    invoice_id = str(inv.get("id") or inv.get("invoiceId") or "")
    links = inv.get("links") or {}
    url_obj = inv.get("url") or {}
    url = links.get("telegramBotLink") or inv.get("webUrl") or inv.get("payUrl") or (url_obj if isinstance(url_obj, str) else "")
    # Some API responses return only an invoice identifier; retrieve the DTO by our client id.
    if not url:
        async with httpx.AsyncClient(timeout=20) as c:
            check = await c.get(BASE + "/api/v1/invoice", params={"clientInvoiceId": str(tid)},
                                headers={"Authorization": f"Bearer {config.XROCKET_TOKEN}", "Accept": "application/json"})
        if check.status_code == 200:
            full = check.json(); invoice_id = str(full.get("id") or invoice_id)
            url = ((full.get("links") or {}).get("telegramBotLink") or full.get("webUrl") or full.get("payUrl") or "")
    if not url or not invoice_id:
        raise RuntimeError(f"Unexpected xRocket invoice response: {inv}")
    async with SessionLocal() as db:
        t = await db.get(TopUp, tid); t.invoice_id = invoice_id; t.pay_url = url; await db.commit()
    return {"id": tid, "url": url}
