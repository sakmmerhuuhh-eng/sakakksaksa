"""Автоподгрузка лотов с LZT в каталог магазина + расчёт цены с наценкой."""
import asyncio
import json
from datetime import timedelta

from sqlalchemy import select, update

from . import config
from .db import LztRule, Order, Product, SessionLocal, get_float, get_setting, set_setting, utcnow
from .lzt import LztError, lzt
from .runtime import log

COUNTRIES = {
    "UA": "Украина", "RU": "Россия", "BY": "Беларусь", "KZ": "Казахстан", "UZ": "Узбекистан",
    "US": "США", "GB": "Великобритания", "DE": "Германия", "FR": "Франция", "PL": "Польша",
    "TR": "Турция", "IN": "Индия", "ID": "Индонезия", "BR": "Бразилия", "VN": "Вьетнам",
    "TH": "Таиланд", "PH": "Филиппины", "MX": "Мексика", "EG": "Египет", "NG": "Нигерия",
    "KE": "Кения", "ZA": "ЮАР", "ES": "Испания", "IT": "Италия", "NL": "Нидерланды",
    "GE": "Грузия", "AM": "Армения", "AZ": "Азербайджан", "MD": "Молдова", "LT": "Литва",
    "LV": "Латвия", "EE": "Эстония", "CN": "Китай", "JP": "Япония", "KR": "Южная Корея",
    "CA": "Канада", "AR": "Аргентина", "CO": "Колумбия", "PK": "Пакистан", "BD": "Бангладеш",
    "MY": "Малайзия", "AE": "ОАЭ", "IL": "Израиль", "CZ": "Чехия", "RO": "Румыния",
    "KG": "Кыргызстан", "TJ": "Таджикистан", "SA": "Саудовская Аравия", "MA": "Марокко",
}

_sync_lock = asyncio.Lock()
status = {"running": False, "last_run": None, "last_result": "ещё не запускалась", "ok": None}


def sale_price(cost: float, margin_percent: float) -> float:
    return round(cost * (1 + margin_percent / 100.0) + 1e-9, 2)


def _yes(v) -> bool:
    return v in (1, True, "1", "yes", "true", "True")


def _num(item: dict, *keys):
    for k in keys:
        v = item.get(k)
        if v not in (None, ""):
            try:
                return int(float(v))
            except (TypeError, ValueError):
                continue
    return None


def describe_item(item: dict) -> tuple[str, str, dict]:
    """Возвращает (страна, описание, подробности). Названия полей берём из ответа LZT;
    чего в ответе нет — просто не показываем."""
    raw_country = item.get("telegram_country") or item.get("country") or ""
    country = COUNTRIES.get(str(raw_country).upper(), str(raw_country)) if raw_country else "—"
    parts = []
    premium = item.get("telegram_premium")
    if premium is not None:
        parts.append("Premium: " + ("да" if _yes(premium) else "нет"))
    spam = item.get("telegram_spam_block", item.get("telegram_spam"))
    if spam is not None:
        parts.append("Спам-блок: " + ("да" if _yes(spam) or str(spam).lower() == "yes" else "нет"))
    pw = item.get("telegram_password")
    if pw is not None:
        parts.append("Облачный пароль: " + ("есть" if _yes(pw) else "нет"))
    for label, keys in (
        ("Каналы", ("telegram_channels_count", "telegram_channels")),
        ("Чаты", ("telegram_chats_count", "telegram_chats")),
        ("Контакты", ("telegram_contacts_count", "telegram_contacts")),
        ("Подарки", ("telegram_gifts_count", "telegram_gifts")),
        ("Stars", ("telegram_stars", "telegram_stars_count")),
    ):
        n = _num(item, *keys)
        if n:
            parts.append(f"{label}: {n}")
    origin = item.get("item_origin")
    if origin:
        parts.append({"self_registration": "Самореги", "autoreg": "Авторег", "personal": "Личный",
                      "resale": "Перепродажа"}.get(origin, str(origin)))
    details = {k: v for k, v in item.items() if str(k).startswith("telegram_") and not isinstance(v, (dict, list))}
    return country, " · ".join(parts), details


def _product_name(item: dict, country: str) -> str:
    name = "Telegram"
    if _yes(item.get("telegram_premium")):
        name += " Premium"
    return f"{name} · {country}" if country and country != "—" else name


def merged_params(rule_params: dict, category: str | None = None) -> dict:
    """Фильтры правила + жёсткие ограничения магазина."""
    p = dict(rule_params or {})
    if category == "telegram":
        # Never show Telegram lots marked with spam-block.
        p["spam"] = "no"
    not_origin = set(p.get("not_origin") or []) | config.BANNED_ORIGINS
    p["not_origin"] = sorted(not_origin)
    if p.get("origin"):
        p["origin"] = [o for o in p["origin"] if o not in config.BANNED_ORIGINS]
        if not p["origin"]:
            p.pop("origin")
    return p


async def get_pricing(db) -> tuple[float, float]:
    margin = await get_float(db, "margin_percent", 30.0)
    fx = await get_float(db, "fx_rate", 1.0)
    return margin, fx or 1.0


async def reprice_all(db):
    """Пересчитать цены всех автотоваров после смены наценки / курса."""
    margin, fx = await get_pricing(db)
    rules = {r.id: r for r in (await db.execute(select(LztRule))).scalars().all()}
    prods = (await db.execute(select(Product).where(Product.source == "lzt"))).scalars().all()
    for p in prods:
        rule = rules.get(p.rule_id)
        m = rule.margin if rule and rule.margin is not None else margin
        p.price = sale_price(p.cost, m)


async def sync_rule(db, rule: LztRule, margin: float, fx: float, seen_global: set) -> dict:
    try:
        params = json.loads(rule.params or "{}")
    except ValueError:
        params = {}
    items = await lzt.search(rule.category or "telegram", merged_params(params, rule.category or "telegram"))
    rule_margin = rule.margin if rule.margin is not None else margin
    now = utcnow()
    seen, added, updated = set(), 0, 0
    for it in items:
        if (rule.category or "telegram") == "telegram":
            spam = it.get("telegram_spam_block", it.get("telegram_spam", it.get("spam")))
            if spam is True or str(spam).strip().lower() in {"1", "true", "yes", "да", "on"}:
                continue
        if len(seen) >= max(1, rule.max_items):
            break
        try:
            item_id = int(it["item_id"])
            lzt_price = float(it["price"])
        except (KeyError, TypeError, ValueError):
            continue
        if item_id in seen_global:
            continue
        if it.get("item_state") not in (None, "active"):
            continue
        if str(it.get("item_origin") or "") in config.BANNED_ORIGINS:
            continue
        seen.add(item_id)
        seen_global.add(item_id)
        cost = round(lzt_price * fx, 4)
        country, desc, details = describe_item(it)
        p = (await db.execute(select(Product).where(Product.lzt_item_id == item_id))).scalars().first()
        if p is None:
            p = Product(source="lzt", lzt_item_id=item_id, active=True)
            db.add(p)
            added += 1
        else:
            if p.sold:
                continue
            updated += 1
        p.rule_id = rule.id
        p.lzt_category = rule.category or "telegram"
        p.name = _product_name(it, country)
        p.category = rule.name[:80]
        p.country = country[:60]
        p.description = desc
        p.details = json.dumps(details, ensure_ascii=False)[:4000]
        p.cost = cost
        p.price = sale_price(cost, rule_margin)
        p.in_stock = True
        p.last_seen = now
    # лоты этого правила, которых больше нет в выдаче LZT, скрываем
    old = (await db.execute(select(Product).where(
        Product.source == "lzt", Product.rule_id == rule.id, Product.sold == False,  # noqa: E712
        Product.reserved == False, Product.in_stock == True))).scalars().all()  # noqa: E712
    removed = 0
    for p in old:
        if p.lzt_item_id not in seen:
            p.in_stock = False
            removed += 1
    return {"found": len(items), "kept": len(seen), "added": added, "updated": updated, "removed": removed}


async def run_sync() -> dict:
    if _sync_lock.locked():
        return {"ok": False, "message": "Синхронизация уже идёт"}
    async with _sync_lock:
        status["running"] = True
        try:
            if not lzt.configured:
                raise LztError("LZT_TOKEN не задан в переменных окружения")
            async with SessionLocal() as db:
                margin, fx = await get_pricing(db)
                rules = (await db.execute(select(LztRule).where(LztRule.enabled == True))).scalars().all()  # noqa: E712
                enabled_ids = {r.id for r in rules}
                # товары выключенных/удалённых правил прячем
                for p in (await db.execute(select(Product).where(
                        Product.source == "lzt", Product.sold == False, Product.reserved == False,  # noqa: E712
                        Product.in_stock == True))).scalars().all():  # noqa: E712
                    old_one = p.last_seen and p.last_seen < utcnow() - timedelta(days=1)
                    if (p.rule_id is None and old_one) or (p.rule_id is not None and p.rule_id not in enabled_ids):
                        p.in_stock = False
                await db.commit()
                seen_global: set = set()
                lines, errors = [], 0
                for r in rules:
                    try:
                        res = await sync_rule(db, r, margin, fx, seen_global)
                        await db.commit()
                        lines.append(f"«{r.name}»: +{res['added']} новых, обновлено {res['updated']}, "
                                     f"скрыто {res['removed']}")
                    except LztError as e:
                        await db.rollback()
                        errors += 1
                        lines.append(f"«{r.name}»: ОШИБКА {e}")
                # чистка: старые нераспроданные лоты без заказов удаляем из БД
                limit = utcnow() - timedelta(days=3)
                stale = (await db.execute(select(Product).where(
                    Product.source == "lzt", Product.in_stock == False,  # noqa: E712
                    Product.sold == False, Product.reserved == False))).scalars().all()  # noqa: E712
                for p in stale:
                    if p.last_seen and p.last_seen < limit:
                        used = (await db.execute(select(Order.id).where(Order.product_id == p.id))).first()
                        if not used:
                            await db.delete(p)
                bal = await lzt.balance()
                if bal is not None:
                    await set_setting(db, "supplier_balance", round(bal, 2))
                await db.commit()
            msg = "\n".join(lines) or "Нет включённых правил"
            status.update(ok=errors == 0, last_result=msg)
            return {"ok": errors == 0, "message": msg}
        except LztError as e:
            status.update(ok=False, last_result=f"Ошибка: {e}")
            return {"ok": False, "message": str(e)}
        except Exception as e:  # не роняем фоновую задачу
            log.exception("sync failed")
            status.update(ok=False, last_result=f"Сбой: {e}")
            return {"ok": False, "message": f"Сбой: {e}"}
        finally:
            status["running"] = False
            status["last_run"] = utcnow().isoformat(timespec="seconds")


async def sync_loop():
    await asyncio.sleep(5)
    while True:
        async with SessionLocal() as db:
            enabled = (await get_setting(db, "auto_sync", "true")) != "false"
            minutes = max(1.0, await get_float(db, "sync_minutes", 5.0))
        if enabled and lzt.configured:
            await run_sync()
        await asyncio.sleep(minutes * 60)
