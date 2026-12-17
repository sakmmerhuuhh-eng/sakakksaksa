"""Monobank acquiring invoices with signature-verified callbacks."""
import base64, hashlib, time
import httpx
from ecdsa import VerifyingKey, util
from . import config
from .db import SessionLocal, TopUp, utcnow

async def enabled():
    return bool(config.MONOBANK_TOKEN and config.PUBLIC_BASE_URL)

async def create_topup(user_id: int, amount: float) -> dict:
    async with SessionLocal() as db:
        t = TopUp(user_id=user_id, amount=amount, provider="monobank", status="pending", created_at=utcnow())
        db.add(t); await db.commit(); tid = t.id
    payload = {
        "amount": int(round(amount * 100)), "ccy": 980,
        "merchantPaymInfo": {"reference": str(tid), "destination": "Поповнення балансу OWERPASS STORE",
                              "comment": f"Поповнення балансу #{tid}"},
        "redirectUrl": config.PUBLIC_BASE_URL.rstrip("/") + "/?topup=return",
        "webHookUrl": config.PUBLIC_BASE_URL.rstrip("/") + "/webhooks/monobank",
        "validity": 3600, "paymentType": "debit", "withAppUrl": True,
    }
    async with httpx.AsyncClient(timeout=30) as c:
        r = await c.post("https://api.monobank.ua/api/merchant/invoice/create", json=payload,
                         headers={"X-Token": config.MONOBANK_TOKEN})
    if r.status_code != 200:
        raise RuntimeError(f"Monobank API {r.status_code}: {r.text[:300]}")
    inv = r.json(); url = inv.get("pageUrl") or inv.get("appUrl")
    if not inv.get("invoiceId") or not url:
        raise RuntimeError(f"Unexpected Monobank response: {inv}")
    async with SessionLocal() as db:
        t = await db.get(TopUp, tid); t.invoice_id = str(inv["invoiceId"]); t.pay_url = url; await db.commit()
    return {"id": tid, "url": url}

async def verify_webhook(raw: bytes, signature: str) -> bool:
    if not signature:
        return False
    key_b64 = config.MONOBANK_PUBKEY_BASE64
    if not key_b64:
        async with httpx.AsyncClient(timeout=15) as c:
            r = await c.get("https://api.monobank.ua/api/merchant/pubkey", headers={"X-Token": config.MONOBANK_TOKEN})
            r.raise_for_status(); key_b64 = r.text.strip().strip("\"")
    try:
        pem = base64.b64decode(key_b64)
        key = VerifyingKey.from_pem(pem.decode())
        key.verify(base64.b64decode(signature), raw, hashfunc=hashlib.sha256,
                   sigdecode=util.sigdecode_der)
        return True
    except Exception:
        return False
