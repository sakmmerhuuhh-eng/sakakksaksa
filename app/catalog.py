"""Живой каталог всех разделов LZT: товары не дороже баланса LZT."""
import asyncio, time
from sqlalchemy import select
from . import config, sync
from .db import Product, SessionLocal, set_setting, utcnow
from .lzt import LztError, lzt

_ROWS = """telegram|Telegram|💬|2aa9e0
steam|Steam|🎮|33557a
fortnite|Fortnite|🪂|7b4dd8
mihoyo|miHoYo|✨|4a7fd1
riot|Riot Games|⚔️|c2414b
supercell|Supercell|🏆|d18b23
chatgpt|AI / ChatGPT|🤖|14906f
discord|Discord|🎧|5661d6
tiktok|TikTok|🎵|b0285c
instagram|Instagram|📸|b83d8f
roblox|Roblox|🧱|8a5a44
minecraft|Minecraft|⛏️|4f8f3a
epicgames|Epic Games|🕹️|555b66
ea|EA / Origin|⚽|d2552f
uplay|Uplay|🗺️|2f6fb0
socialclub|Social Club|🚗|b58a1f
battlenet|Battle.net|🛡️|1f78b4
world-of-tanks|World of Tanks|🪖|6b7440
wot-blitz|WoT Blitz|💥|8c6a2f
warface|Warface|🎯|a8482c
escape-from-tarkov|Tarkov|🎒|5d5a4a
vpn|VPN|🔐|2c7d8c
gifts|Подарки|🎁|a14fb5
hytale|Hytale|🐉|3d8a72"""
CATEGORIES = {r[0]: {"slug": r[0], "title": r[1], "icon": r[2], "color": "#" + r[3]}
              for r in (line.split("|") for line in _ROWS.splitlines())}

_bal = {"value": None, "at": 0.0}
_cache: dict = {}
_lock = asyncio.Lock()


async def balance(force: bool = False) -> float | None:
    """Баланс LZT в валюте поставщика. При ошибке не используем устаревшее значение.

    Это лимит закупки, а не баланс покупателей и не цена с наценкой.
    """
    if force or time.monotonic() - _bal["at"] > 60:
        _bal["at"] = time.monotonic()
        value = await lzt.balance() if lzt.configured else None
        _bal["value"] = value
        if value is not None:
            async with SessionLocal() as db:
                await set_setting(db, "supplier_balance", round(value, 2))
                await db.commit()
    return _bal["value"]


def _flag_yes(value) -> bool:
    return value is True or str(value).strip().lower() in {"1", "true", "yes", "да", "on"}


def _spam_blocked(item: dict) -> bool:
    for key in ("telegram_spam_block", "telegram_spam", "spam"):
        if key in item and item.get(key) not in (None, ""):
            value = item.get(key)
            if _flag_yes(value):
                return True
            if str(value).strip().lower() in {"no", "false", "0", "нет", "off"}:
                return False
    return False


async def browse(slug: str, page: int, q: str, country: str, sort: str,
                 min_price: float | None = None, max_price: float | None = None,
                 premium: str = "", password: str = "") -> dict:
    cat = CATEGORIES[slug]
    bal = await balance()
    if not bal or bal <= 0:
        return {"items": [], "has_next": False}
    # Ограничиваем поиск точным остатком на LZT (до копеек), без магазинной наценки.
    params = {"pmax": round(float(bal), 2), "page": page,
              "order_by": "price_to_down" if sort == "expensive" else "price_to_up"}
    if q:
        params["title"] = q
    if country and slug == "telegram":
        params["country"] = [country]
    if slug == "telegram":
        params["spam"] = "no"  # hard exclusion; user cannot turn this off
        if premium in ("yes", "no"):
            params["premium"] = premium
        if password in ("yes", "no"):
            params["password"] = password
    key = (slug, tuple(sorted((k, str(v)) for k, v in params.items())))
    async with _lock:   # один запрос к LZT на одинаковые страницы
        hit = _cache.get(key)
        if not hit or time.monotonic() - hit[0] > 90:
            try:
                hit = (time.monotonic(), *await lzt.search_page(slug, sync.merged_params(params, slug)))
                if len(_cache) > 500:
                    _cache.clear()
                _cache[key] = hit
            except LztError:
                if not hit:
                    raise
    out = []
    async with SessionLocal() as db:
        margin, fx = await sync.get_pricing(db)
        for it in hit[1]:
            try:
                item_id, price = int(it["item_id"]), float(it["price"])
            except (KeyError, TypeError, ValueError):
                continue
            # Финальная локальная проверка обязательна даже если LZT проигнорирует pmax.
            if price > float(bal) + 1e-6 or it.get("item_state") not in (None, "active") \
                    or it.get("item_origin") in config.BANNED_ORIGINS:
                continue
            if slug == "telegram":
                if _spam_blocked(it):
                    continue
                if premium in ("yes", "no") and _flag_yes(it.get("telegram_premium")) != (premium == "yes"):
                    continue
                if password in ("yes", "no") and _flag_yes(it.get("telegram_password")) != (password == "yes"):
                    continue
            p = (await db.execute(select(Product).where(Product.lzt_item_id == item_id))).scalars().first()
            if p is None:
                p = Product(source="lzt", lzt_item_id=item_id, active=True, sold=False, reserved=False)
                db.add(p)
            if p.sold or p.reserved or p.active is False:
                continue
            code, desc = "", ""
            if slug == "telegram":
                code = str(it.get("telegram_country") or "")
                country_name, desc, _ = sync.describe_item(it)
                p.country = country_name[:60]
            else:
                p.country = "—"
            p.name = str(it.get("title") or it.get("title_en") or cat["title"])[:160]
            p.category, p.lzt_category, p.description = cat["title"], slug, desc
            p.cost = round(price * fx, 4)
            if p.rule_id is None:
                p.price = sync.sale_price(p.cost, margin)
            p.in_stock, p.last_seen = True, utcnow()
            await db.flush()
            if min_price is not None and float(p.price or 0) < min_price:
                continue
            if max_price is not None and float(p.price or 0) > max_price:
                continue
            out.append({"id": p.id, "name": p.name, "price": p.price, "description": desc,
                        "country": p.country, "code": code.lower(), "slug": slug, "buyable": True})
        await db.commit()
    return {"items": out, "has_next": hit[2]}
