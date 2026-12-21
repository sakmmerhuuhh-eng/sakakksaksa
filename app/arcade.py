"""Аркада OWERPASS с использованием основного баланса магазина.

Ставки и выплаты используют users.balance_cents — тот же кошелёк, которым
оплачиваются покупки. Все денежные операции выполняются целыми копейками.

Каждый раунд provably fair: хэш server_seed показывается до игры, seed раскрывается после.
Результат = HMAC-SHA256(server_seed, "client_seed:nonce:label"). Выбор игрока меняет риск и момент
выхода (сколько мин, когда забрать выигрыш), но не вероятность отдельного броска.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import math
import secrets
import time
from datetime import timedelta
from decimal import Decimal, ROUND_HALF_UP

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
import httpx
from . import config
from sqlalchemy import or_, select, update, func

from .db import ArcadeRound, CasinoBet, GiftAction, SessionLocal, User, UserGift, utcnow
from .gift_catalog import get_gift_catalog

RTP = 0.97                      # теоретический возврат Dice / Mines / Coin / Crash
MIN_BET = 10_00                  # 10 ₴
MAX_BET = 10_000_00              # 10 000 ₴
MAX_PAYOUT = 500_000_00          # 500 000 ₴
GROWTH = 0.12                   # Crash: множитель = e^(GROWTH * секунды)
COIN_MAX = 10                   # серия монетки; на 10-й победе выплата автоматически
SLOTS = [("💎", 1, 120), ("7️⃣", 2, 50), ("🔔", 4, 20), ("🍋", 6, 10), ("🍒", 9, 8), ("❄️", 10, 5)]  # символ, вес, x за 3 в ряд
SLOT_TWO_CHERRY, SLOT_ONE_CHERRY = 20_000, 4_000


# Рыбалка: (вес из 1000, множитель). Σ вес·x = 970 → RTP 97 %
FISH = [(663, 0), (200, 1.5), (20, 2), (70, 3), (30, 5), (12, 10), (4, 25), (1, 50)]


# ---------------------------------------------------------------- честность
def commit(seed: str) -> str:
    return hashlib.sha256(seed.encode()).hexdigest()


def fi(seed: str, cs: str, nonce: int, label: str) -> int:
    d = hmac.new(seed.encode(), f"{cs}:{nonce}:{label}".encode(), hashlib.sha256).digest()
    return int.from_bytes(d[:8], "big")


def fu(seed: str, cs: str, nonce: int, label: str) -> float:
    return fi(seed, cs, nonce, label) / 2 ** 64


def mines_positions(r: ArcadeRound, count: int) -> list[int]:
    order = sorted(range(25), key=lambda x: fi(r.seed, r.client_seed, r.nonce, f"board:{x}"))
    return sorted(order[:count])


def mines_mult(m: int, k: int) -> int:
    if k <= 0:
        return 10_000
    p = 1.0
    for i in range(k):
        p *= (25 - m - i) / (25 - i)
    return max(10_000, int(RTP / p * 10_000))


def coin_mult(n: int) -> int:
    m = 10_000
    for _ in range(n):
        m = m * 194 // 100
    return m


def crash_point(r: ArcadeRound) -> int:
    u = fu(r.seed, r.client_seed, r.nonce, "crash")
    return min(10_000_000, max(10_000, int(RTP / max(1e-12, 1 - u) * 10_000)))


def mult_at(t: float) -> int:
    return int(10_000 * math.exp(GROWTH * max(0.0, t)))


# ---------------------------------------------------------------- Aviamasters
# Аркадный раунд с фиксированной траекторией: игрок только выбирает ставку, самолёт сам
# проходит AVI_STEPS «слотов» с бонусами/ракетами и либо садится на авианосец, либо падает в воду.
# Счётчик раунда стартует с 10 единиц (= ставка). Бонусы: +1/+2/+5/+10 единиц, ×2…×5, ракета ÷2.
# «Высота» h — скрытая энергия полёта: каждый слот её съедает AVI_DRIFT, бонусы поднимают, ракета
# роняет. h ≤ 0 до авианосца = падение в океан. Параметры подобраны Monte-Carlo: RTP ≈ 97 %,
# ~80 % раундов заканчиваются посадкой, максимум ×250.
AVI_STEPS = 10
AVI_UNIT0 = 10.0
AVI_H0, AVI_HMAX, AVI_DRIFT, AVI_ROCKET_H = 1.0, 1.08, 0.03, 0.24
AVI_MAX_X = 250.0
AVI_KIND_W = (0.43, 0.25, 0.055, 0.265)                       # пусто, +, ×, ракета
AVI_ADD = ((1, .60, .10), (2, .28, .14), (5, .10, .22), (10, .02, .30))     # значение, вес, прирост h
AVI_MULT = ((2, .60, .20), (3, .26, .25), (4, .10, .30), (5, .04, .35))


def _avi_pick(table, u: float):
    for value, weight, lift in table:
        if u < weight:
            return value, lift
        u -= weight
    return table[-1][0], table[-1][2]


def _avi_round_data(r: ArcadeRound) -> dict:
    """Полностью детерминированный сценарий полёта из committed server_seed."""
    n = AVI_STEPS
    p = lambda i: (i + 1) / (n + 1)                          # позиция слота вдоль трассы 0…1
    h, c = AVI_H0, AVI_UNIT0
    events, path = [], [{"p": 0.0, "h": round(h, 4)}]
    landed, crash_p, last_p = True, None, 0.0
    for i in range(n):
        h_arr = h - AVI_DRIFT
        if h_arr <= 0:                                       # энергия кончилась между слотами
            crash_p = last_p + (p(i) - last_p) * (h / AVI_DRIFT)
            landed = False
            break
        h = h_arr
        path.append({"p": round(p(i), 4), "h": round(h, 4)})
        last_p = p(i)
        u = fu(r.seed, r.client_seed, r.nonce, f"avi:kind:{i}")
        v = fu(r.seed, r.client_seed, r.nonce, f"avi:val:{i}")
        kind = None
        if u >= AVI_KIND_W[0]:
            if u < AVI_KIND_W[0] + AVI_KIND_W[1]:
                kind = "add"
            elif u < AVI_KIND_W[0] + AVI_KIND_W[1] + AVI_KIND_W[2]:
                kind = "mult"
            else:
                kind = "rocket"
        if kind is None:
            continue
        if kind == "add":
            value, lift = _avi_pick(AVI_ADD, v)
            c += value; h += lift
        elif kind == "mult":
            value, lift = _avi_pick(AVI_MULT, v)
            c *= value; h += lift
        else:
            value = 2; c /= 2; h -= AVI_ROCKET_H
        h = min(h, AVI_HMAX)
        events.append({"i": i, "p": round(p(i), 4), "kind": kind, "value": value,
                       "counter": round(c, 4), "h": round(h, 4)})
        if h <= 0:                                           # ракета сбила самолёт
            crash_p = p(i) + (p(i + 1) - p(i)) * 0.35
            landed = False
            break
    if landed and h - AVI_DRIFT <= 0:                        # не дотянул до авианосца
        crash_p = last_p + (1.0 - last_p) * (h / AVI_DRIFT)
        landed = False
    if landed:
        path.append({"p": 1.0, "h": round(h - AVI_DRIFT, 4)})
    mult = min(c / AVI_UNIT0, AVI_MAX_X) if landed else 0.0
    return {"v": 2, "steps": n, "landed": landed, "crashed": not landed,
            "crash_p": round(crash_p, 4) if crash_p is not None else None,
            "events": events, "path": path, "unit0": AVI_UNIT0,
            "counter": round(c, 4), "max_x": AVI_MAX_X, "capped": bool(landed and c / AVI_UNIT0 > AVI_MAX_X),
            "final_x": round(mult, 4)}


async def _avi_resolve(db, r: ArcadeRound, now: float):
    """Совместимость: раунды старого формата (краш по таймеру) закрываются по времени."""
    if r.state != "active":
        return
    data = json.loads(r.data)
    if "crash_time" not in data:
        await _finish(db, r, 0, 0, {**data, "crashed": True, "legacy": True})
        return
    elapsed = max(0.0, now - float(data.get("t0", now)))
    crash_time = float(data.get("crash_time", 0.1))
    if elapsed >= crash_time:
        await _finish(db, r, 0, 0, {**data, "crashed": True, "duration": crash_time})


# ---------------------------------------------------------------- основной баланс магазина
def _cents(v) -> int:
    try:
        c = int((Decimal(str(v)) * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))
    except Exception:
        raise HTTPException(400, "Укажите корректную ставку.")
    if not MIN_BET <= c <= MAX_BET:
        raise HTTPException(400, "Ставка: от 10 до 10 000 ₴.")
    return c


async def _prep(db, uid: int) -> int:
    """Проверяет профиль; бесплатные игровые средства не начисляются."""
    if not await db.scalar(select(User.user_id).where(User.user_id == uid).with_for_update()):
        raise HTTPException(404, "Профиль не найден. Нажмите /start в боте.")
    return await _bal(db, uid)


async def _bal(db, uid: int) -> int:
    return int(await db.scalar(select(User.balance_cents).where(User.user_id == uid)) or 0)


async def _debit(db, uid: int, amount: int):
    # Условное UPDATE атомарно защищает от отрицательного баланса при двух запросах.
    res = await db.execute(
        update(User).where(User.user_id == uid, User.balance_cents >= amount)
        .values(balance_cents=User.balance_cents - amount,
                balance=User.balance - amount / 100)
    )
    if res.rowcount != 1:
        raise HTTPException(400, "Недостаточно средств на балансе магазина. Пополните баланс.")


async def _credit(db, uid: int, amount: int):
    if amount > 0:
        await db.execute(
            update(User).where(User.user_id == uid)
            .values(balance_cents=User.balance_cents + amount,
                    balance=User.balance + amount / 100)
        )


async def _guard(db, uid: int):
    """Антифлуд + запрет двух одновременных раундов (крэш-раунды сначала доигрываются по времени)."""
    now = utcnow()
    last = await db.scalar(select(func.max(ArcadeRound.created_at)).where(ArcadeRound.user_id == uid))
    if last and (now - last).total_seconds() < 0.4:
        raise HTTPException(429, "Слишком быстро — секунду…")
    cnt = await db.scalar(select(func.count(ArcadeRound.id)).where(
        ArcadeRound.user_id == uid, ArcadeRound.created_at >= now - timedelta(hours=1)))
    if (cnt or 0) >= 1500:
        raise HTTPException(429, "Лимит раундов в час. Отдохните немного.")
    active = (await db.execute(select(ArcadeRound).where(
        ArcadeRound.user_id == uid, ArcadeRound.state == "active").with_for_update())).scalars().all()
    for a in active:
        if a.game == "crash":
            await _crash_resolve(db, a, time.time())
        elif a.game == "aviamasters":
            await _avi_resolve(db, a, time.time())
    if any(a.state == "active" for a in active):
        raise HTTPException(409, "Сначала завершите текущий раунд.")


async def _create(db, uid: int, game: str, bet: int, data: dict, rid: str):
    seed = secrets.token_hex(32)
    r = ArcadeRound(user_id=uid, game=game, state="active", bet=bet, data=json.dumps(data), seed=seed,
                    seed_hash=commit(seed), client_seed=str(uid), nonce=int(time.time() * 1_000_000),
                    request_id=rid, created_at=utcnow())
    db.add(r)
    await db.flush()
    return r


async def _finish(db, r: ArcadeRound, payout: int, mult: int, data: dict):
    payout = min(max(0, int(payout)), MAX_PAYOUT)
    r.state, r.payout, r.multiplier, r.data, r.finished_at = "done", payout, int(mult), json.dumps(data), utcnow()
    await _credit(db, r.user_id, payout)
    db.add(CasinoBet(user_id=r.user_id, game=f"play:{r.game}", bet=r.bet, multiplier=int(mult), payout=payout,
                     seed=r.seed, seed_hash=r.seed_hash, client_seed=r.client_seed, nonce=r.nonce,
                     callback_id=f"arcade:{r.id}", details="Баланс магазина", created_at=utcnow()))


async def _crash_resolve(db, r: ArcadeRound, now: float):
    if r.state != "active":
        return
    d = json.loads(r.data)
    cur, crash, auto = mult_at(now - d["t0"]), d["crash"], d.get("auto", 0)
    if auto and crash >= auto and cur >= auto:                      # автовывод сработал раньше краша
        await _finish(db, r, r.bet * auto // 10_000, auto, {**d, "cash": auto})
    elif cur >= crash:                                               # ракета улетела
        await _finish(db, r, 0, 0, {**d, "crashed": True})



# ---------------------------------------------------------------- представление
def _view(r: ArcadeRound, bal: int) -> dict:
    d = json.loads(r.data)
    done = r.state == "done"
    out = {"round_id": r.id, "game": r.game, "state": r.state, "bet": r.bet / 100, "balance": bal / 100,
           "hash": r.seed_hash}
    if r.game == "mines":
        m, rev = d["m"], d["rev"]
        out.update(mines=m, revealed=rev, mult=mines_mult(m, len(rev)) / 10_000,
                   next_mult=mines_mult(m, len(rev) + 1) / 10_000 if len(rev) < 25 - m else None)
        if done:
            out.update(board=mines_positions(r, m), hit=d.get("hit"))
    elif r.game == "coin":
        n = d["n"]
        out.update(streak=n, flips=d["flips"], mult=coin_mult(n) / 10_000, next_mult=coin_mult(n + 1) / 10_000,
                   max=COIN_MAX)
    elif r.game == "crash":
        out.update(auto=d.get("auto", 0) / 10_000, elapsed=round(time.time() - d["t0"], 3))
        if done:
            out.update(crash=d["crash"] / 10_000, cash=d.get("cash", 0) / 10_000)
    elif r.game == "aviamasters":
        out["result"] = d
    else:
        out["result"] = d
    if done:
        out.update(payout=r.payout / 100, multiplier=r.multiplier / 10_000, win=r.payout > r.bet, seed=r.seed,
                   nonce=r.nonce, client_seed=r.client_seed)
    return out


def _config() -> dict:
    return {"min": MIN_BET / 100, "max": MAX_BET / 100, "rtp": RTP, "growth": GROWTH, "coin_max": COIN_MAX,
            "slots": [{"s": s, "x": x} for s, _, x in SLOTS], "slots_two": SLOT_TWO_CHERRY / 10_000,
            "slots_one": SLOT_ONE_CHERRY / 10_000,
            "fish": [{"w": w, "x": x} for w, x in FISH]}


# ---------------------------------------------------------------- роутер
def make_arcade_router(auth_user) -> APIRouter:
    router = APIRouter(prefix="/api/arcade")

    async def _instant(uid: int, game: str, bet: int, rid: str, compute):
        async with SessionLocal() as db:
            async with db.begin():
                await _prep(db, uid)
                dup = (await db.execute(select(ArcadeRound).where(ArcadeRound.request_id == rid))).scalar_one_or_none()
                if dup:
                    if dup.user_id != uid:
                        raise HTTPException(400, "Некорректный идентификатор раунда.")
                    return _view(dup, await _bal(db, uid))
                await _guard(db, uid)
                await _debit(db, uid, bet)
                r = await _create(db, uid, game, bet, {}, rid)
                mult, data = compute(r)
                await _finish(db, r, bet * mult // 10_000, mult, data)
                return _view(r, await _bal(db, uid))

    def _rid(data) -> str:
        rid = str(data.get("request_id") or "")
        if not rid or len(rid) > 64:
            raise HTTPException(400, "Некорректный идентификатор раунда.")
        return rid

    @router.get("/state")
    async def state(request: Request):
        user = await auth_user(request)
        uid = user["id"]
        async with SessionLocal() as db:
            async with db.begin():
                bal = await _prep(db, uid)
                active = (await db.execute(select(ArcadeRound).where(
                    ArcadeRound.user_id == uid, ArcadeRound.state == "active").with_for_update())).scalars().all()
                for a in active:
                    if a.game == "crash":
                        await _crash_resolve(db, a, time.time())
                    elif a.game == "aviamasters":
                        await _avi_resolve(db, a, time.time())
                bal = await _bal(db, uid)
                cur = next((a for a in active if a.state == "active"), None)
                return {"balance": bal / 100, "active": _view(cur, bal) if cur else None,
                        "config": _config()}

    @router.post("/dice")
    async def dice(request: Request):
        uid = (await auth_user(request))["id"]
        data = await request.json()
        bet, rid = _cents(data.get("bet")), _rid(data)
        mode = "over" if data.get("mode") == "over" else "under"
        try:
            target = int(data.get("target"))
            if not 2 <= target <= 98:
                raise ValueError
        except (TypeError, ValueError):
            raise HTTPException(400, "Порог должен быть от 2 до 98.")
        wins = target * 100 if mode == "under" else (100 - target) * 100   # из 10 000 исходов

        def compute(r):
            roll = fi(r.seed, r.client_seed, r.nonce, "dice") % 10_000
            win = roll < target * 100 if mode == "under" else roll >= target * 100
            mult = int(RTP * 10_000 * 10_000 / wins)
            return (mult if win else 0), {"roll": roll / 100, "mode": mode, "target": target,
                                          "chance": wins / 100, "mult": mult / 10_000}
        return await _instant(uid, "dice", bet, rid, compute)

    @router.post("/slots")
    async def slots(request: Request):
        uid = (await auth_user(request))["id"]
        data = await request.json()
        bet, rid = _cents(data.get("bet")), _rid(data)
        total = sum(w for _, w, _ in SLOTS)

        def compute(r):
            reels = []
            for i in range(3):
                n = fi(r.seed, r.client_seed, r.nonce, f"reel:{i}") % total
                for idx, (_, w, _) in enumerate(SLOTS):
                    if n < w:
                        reels.append(idx)
                        break
                    n -= w
            cherries = sum(1 for x in reels if SLOTS[x][0] == "🍒")
            if reels[0] == reels[1] == reels[2]:
                mult, line = SLOTS[reels[0]][2] * 10_000, "three"
            elif cherries == 2:
                mult, line = SLOT_TWO_CHERRY, "two"
            elif cherries == 1:
                mult, line = SLOT_ONE_CHERRY, "one"
            else:
                mult, line = 0, "none"
            return mult, {"reels": reels, "line": line}
        return await _instant(uid, "slots", bet, rid, compute)

    @router.post("/start")
    async def start(request: Request):
        uid = (await auth_user(request))["id"]
        data = await request.json()
        game = str(data.get("game") or "")
        if game not in ("mines", "coin", "crash"):
            raise HTTPException(400, "Неизвестная игра.")
        bet, rid = _cents(data.get("bet")), _rid(data)
        if game == "mines":
            try:
                m = int(data.get("mines"))
                if not 1 <= m <= 10:
                    raise ValueError
            except (TypeError, ValueError):
                raise HTTPException(400, "Мин должно быть от 1 до 10.")
            init = {"m": m, "rev": []}
        elif game == "coin":
            init = {"n": 0, "flips": []}
        else:
            auto = 0
            if data.get("auto"):
                try:
                    auto = int(Decimal(str(data["auto"])) * 10_000)
                    if not 11_000 <= auto <= 10_000_000:
                        raise ValueError
                except Exception:
                    raise HTTPException(400, "Автовывод: от 1.10x до 1000x.")
            init = {"auto": auto}
        async with SessionLocal() as db:
            async with db.begin():
                await _prep(db, uid)
                dup = (await db.execute(select(ArcadeRound).where(ArcadeRound.request_id == rid))).scalar_one_or_none()
                if dup:
                    if dup.user_id != uid:
                        raise HTTPException(400, "Некорректный идентификатор раунда.")
                    return _view(dup, await _bal(db, uid))
                await _guard(db, uid)
                await _debit(db, uid, bet)
                r = await _create(db, uid, game, bet, init, rid)
                if game == "crash":
                    r.data = json.dumps({**init, "crash": crash_point(r), "t0": time.time()})
                return _view(r, await _bal(db, uid))

    @router.post("/action")
    async def action(request: Request):
        uid = (await auth_user(request))["id"]
        data = await request.json()
        act = str(data.get("action") or "")
        try:
            rid_ = int(data.get("round_id"))
        except (TypeError, ValueError):
            raise HTTPException(400, "Нет раунда.")
        async with SessionLocal() as db:
            async with db.begin():
                r = (await db.execute(select(ArcadeRound).where(
                    ArcadeRound.id == rid_, ArcadeRound.user_id == uid).with_for_update())).scalar_one_or_none()
                if not r:
                    raise HTTPException(404, "Раунд не найден.")
                if r.state == "active":
                    d = json.loads(r.data)
                    if r.game == "mines":
                        await _mines_act(db, r, d, act, data)
                    elif r.game == "coin":
                        await _coin_act(db, r, d, act, data)
                    elif r.game == "crash":
                        await _crash_act(db, r, d, act, data)
                return _view(r, await _bal(db, uid))

    async def _mines_act(db, r, d, act, data):
        m, rev = d["m"], d["rev"]
        if act == "reveal":
            try:
                idx = int(data.get("index"))
            except (TypeError, ValueError):
                raise HTTPException(400, "Клетка?")
            if not 0 <= idx < 25 or idx in rev:
                raise HTTPException(400, "Клетка недоступна.")
            if idx in mines_positions(r, m):
                await _finish(db, r, 0, 0, {**d, "hit": idx})
                return
            rev.append(idx)
            if len(rev) == 25 - m:                                   # поле зачищено — автовыплата
                mult = mines_mult(m, len(rev))
                await _finish(db, r, r.bet * mult // 10_000, mult, d)
            else:
                r.data = json.dumps(d)
        elif act == "cashout":
            if not rev:                                              # ничего не открыто — возврат ставки
                await _finish(db, r, r.bet, 10_000, d)
                return
            mult = mines_mult(m, len(rev))
            await _finish(db, r, r.bet * mult // 10_000, mult, d)

    async def _coin_act(db, r, d, act, data):
        if act == "flip":
            side = data.get("side")
            if side not in ("h", "t"):
                raise HTTPException(400, "Выберите орла или решку.")
            res = "h" if fi(r.seed, r.client_seed, r.nonce, f"flip:{d['n']}") % 2 == 0 else "t"
            d["flips"].append({"pick": side, "res": res})
            if res != side:
                await _finish(db, r, 0, 0, d)
                return
            d["n"] += 1
            if d["n"] >= COIN_MAX:
                mult = coin_mult(d["n"])
                await _finish(db, r, r.bet * mult // 10_000, mult, d)
            else:
                r.data = json.dumps(d)
        elif act == "cashout":
            if d["n"] == 0:
                await _finish(db, r, r.bet, 10_000, d)
                return
            mult = coin_mult(d["n"])
            await _finish(db, r, r.bet * mult // 10_000, mult, d)

    async def _crash_act(db, r, d, act, data):
        now = time.time()
        await _crash_resolve(db, r, now)                             # краш/автовывод по серверному времени
        if r.state != "active" or act != "cashout":
            return
        try:
            claimed = float(data.get("t"))
        except (TypeError, ValueError):
            claimed = now - d["t0"]
        t = min(max(0.0, claimed), now - d["t0"])                    # нельзя «заявить» время из будущего
        mult = max(10_000, mult_at(t))
        await _finish(db, r, r.bet * mult // 10_000, mult, {**d, "cash": mult})

    @router.post("/fish")
    async def fish(request: Request):
        uid = (await auth_user(request))["id"]
        data = await request.json()
        bet, rid = _cents(data.get("bet")), _rid(data)

        def compute(r):
            n = fi(r.seed, r.client_seed, r.nonce, "fish") % 1000
            for idx, (w, x) in enumerate(FISH):
                if n < w:
                    return int(x * 10_000), {"fish": idx, "x": x}
                n -= w
            return 0, {"fish": 0, "x": 0}
        return await _instant(uid, "fish", bet, rid, compute)

    @router.post("/avi")
    async def aviamasters(request: Request):
        """Aviamasters: раунд целиком считается на сервере. Кэшаута нет — клиент лишь проигрывает сценарий."""
        uid = (await auth_user(request))["id"]
        data = await request.json()
        bet, rid = _cents(data.get("bet")), _rid(data)

        def compute(r):
            d = _avi_round_data(r)
            return int(round(d["final_x"] * 10_000)), d
        return await _instant(uid, "aviamasters", bet, rid, compute)

    @router.post("/ice")
    async def ice_fishing(request: Request):
        """Результат Ice Fishing рассчитывается на сервере по таблице с RTP 97%."""
        uid = (await auth_user(request))["id"]
        data = await request.json()
        bet, rid = _cents(data.get("bet")), _rid(data)

        def compute(r):
            n = fi(r.seed, r.client_seed, r.nonce, "ice:fish") % 1000
            idx, x = 0, 0.0
            for idx, (weight, multiplier) in enumerate(FISH):
                if n < weight:
                    x = multiplier
                    break
                n -= weight
            sector_roll = fi(r.seed, r.client_seed, r.nonce, "ice:sector")
            if idx <= 1:
                sector = sector_roll % 40
            elif idx <= 4:
                sector = 40 + sector_roll % 7
            elif idx <= 6:
                sector = 47 + sector_roll % 4
            else:
                sector = 51 + sector_roll % 2
            events = []
            count = 3 + fi(r.seed, r.client_seed, r.nonce, "ice:flight-count") % 3
            for i in range(count):
                z = fi(r.seed, r.client_seed, r.nonce, f"ice:air:{i}")
                hit = z % 100 < 24
                events.append({"at": round(.45 + i * .82, 3), "kind": "hit" if hit else "bonus",
                               "value": [2, 3, 5, 10][(z // 101) % 4],
                               "add": [1, 2, 5, 10][(z // 307) % 4]})
            return int(x * 10_000), {"fish": idx, "x": x, "sector": int(sector), "events": events}
        return await _instant(uid, "ice_fishing", bet, rid, compute)

    async def _telegram_api(method: str, payload: dict | None = None):
        if not config.TOKEN:
            raise HTTPException(503, "Telegram Bot API не настроен: отсутствует BOT_TOKEN.")
        try:
            async with httpx.AsyncClient(timeout=12.0) as client:
                response = await client.post(f"https://api.telegram.org/bot{config.TOKEN}/{method}", json=payload or {})
                response.raise_for_status()
                body = response.json()
            if not body.get("ok"):
                raise HTTPException(502, f"Telegram Bot API: {body.get('description', 'ошибка запроса')} ")
            return body.get("result")
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(502, "Не удалось получить данные Telegram Gifts API.") from exc

    async def _gift_catalog():
        """Публичный каталог визуальных подарков для внутриигровой коллекции."""
        return get_gift_catalog()

    def _gift_item_view(item: UserGift, catalog_by_key: dict | None = None) -> dict:
        sticker = item.sticker_file_id or ""
        image_url = (f"https://cdn.jsdelivr.net/gh/ssamy2/TG_Photos@main/webp/by_name/{sticker[4:]}.webp"
                     if sticker.startswith("cdn:") else "")
        current = (catalog_by_key or {}).get(item.gift_key) or {}
        return {"id": item.id, "number": item.id, "key": item.gift_key, "name": item.gift_name,
                # Show current collection-floor valuation in the UI, but preserve
                # the original paid amount separately for the user's history.
                "price": float(current.get("price", item.price / 100)),
                "paid_price": item.price / 100,
                "rarity": current.get("rarity", item.rarity),
                "market_priced": bool(current.get("market_priced", False)),
                "market_floor_usd": current.get("market_floor_usd"),
                "price_capped": bool(current.get("price_capped", False)),
                "sticker_file_id": sticker, "image_url": image_url,
                "animated": bool(item.sticker_animated),
                "equipped_slot": item.equipped_slot,
                "created_at": item.created_at.isoformat() if item.created_at else ""}

    async def _gift_inventory(uid: int):
        catalog_by_key = {x["key"]: x for x in await _gift_catalog()}
        async with SessionLocal() as db:
            rows = (await db.execute(select(UserGift).where(
                UserGift.user_id == uid, UserGift.state == "owned").order_by(UserGift.created_at.desc(), UserGift.id.desc()))).scalars().all()
            balance = await _bal(db, uid)
        return {"items": [_gift_item_view(x, catalog_by_key) for x in rows], "balance": balance / 100}

    def _gift_request_id(data: dict) -> str:
        value = str(data.get("request_id") or "")
        if not value or len(value) > 64:
            raise HTTPException(400, "Некорректный идентификатор операции.")
        return value

    @router.get("/gift-catalog")
    async def gift_catalog(request: Request):
        uid = int((await auth_user(request))["id"])
        items = [dict(item) for item in await _gift_catalog()]
        inventory = await _gift_inventory(uid)
        owned = {}
        for item in inventory["items"]:
            owned[item["key"]] = owned.get(item["key"], 0) + 1
        for item in items:
            item["owned"] = owned.get(item["key"], 0)
        return {"items": items, "balance": inventory["balance"], "owned_count": len(inventory["items"])}

    @router.get("/gift-inventory")
    async def gift_inventory(request: Request):
        uid = int((await auth_user(request))["id"])
        return await _gift_inventory(uid)

    @router.post("/gift-buy")
    async def gift_buy(request: Request):
        uid = int((await auth_user(request))["id"])
        data = await request.json()
        key, request_id = str(data.get("gift_key") or ""), _gift_request_id(data)
        catalog = await _gift_catalog()
        gift = next((x for x in catalog if x["key"] == key), None)
        if not gift:
            raise HTTPException(404, "Подарок больше не доступен в магазине.")
        async with SessionLocal() as db:
            async with db.begin():
                previous = await db.scalar(select(GiftAction).where(GiftAction.request_id == request_id))
                if previous:
                    if previous.user_id != uid or previous.action != "buy":
                        raise HTTPException(409, "Идентификатор уже использован.")
                    return json.loads(previous.details)
                await _prep(db, uid)
                await _debit(db, uid, gift["price_cents"])
                item = UserGift(user_id=uid, gift_key=gift["key"], price=gift["price_cents"], state="owned",
                                gift_name=gift["name"], sticker_file_id=gift["sticker_file_id"],
                                sticker_animated=gift["animated"], rarity=gift["rarity"], equipped_slot=-1, created_at=utcnow())
                db.add(item)
                await db.flush()
                balance = await _bal(db, uid)
                result = {"ok": True, "item": _gift_item_view(item, {x["key"]: x for x in catalog}), "balance": balance / 100}
                db.add(GiftAction(user_id=uid, request_id=request_id, action="buy",
                                  details=json.dumps(result, ensure_ascii=False), created_at=utcnow()))
            return result

    @router.post("/gift-equip")
    async def gift_equip(request: Request):
        uid = int((await auth_user(request))["id"])
        data = await request.json()
        try:
            item_id, slot = int(data.get("item_id")), int(data.get("slot", 0))
        except (TypeError, ValueError):
            raise HTTPException(400, "Некорректный предмет профиля.")
        if slot not in (-1, 0, 1, 2):
            raise HTTPException(400, "Слот профиля должен быть от 0 до 2.")
        async with SessionLocal() as db:
            async with db.begin():
                item = await db.scalar(select(UserGift).where(UserGift.id == item_id, UserGift.user_id == uid,
                                                               UserGift.state == "owned").with_for_update())
                if not item:
                    raise HTTPException(404, "Предмет не найден в коллекции.")
                if slot >= 0:
                    await db.execute(update(UserGift).where(UserGift.user_id == uid, UserGift.state == "owned",
                                                            UserGift.equipped_slot == slot).values(equipped_slot=-1))
                item.equipped_slot = slot
            return await _gift_inventory(uid)

    @router.post("/gift-upgrade")
    async def gift_upgrade(request: Request):
        uid = int((await auth_user(request))["id"] )
        data = await request.json()
        try:
            source_id = int(data.get("source_id"))
            topup_cents = int((Decimal(str(data.get("topup", 0))) * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))
        except Exception:
            raise HTTPException(400, "Проверьте предмет и сумму доплаты.")
        if topup_cents < 0 or topup_cents > MAX_BET:
            raise HTTPException(400, "Доплата должна быть от 0 до 10 000 ₴.")
        invert = bool(data.get("invert", False))
        target_key, request_id = str(data.get("target_key") or ""), _gift_request_id(data)
        catalog = await _gift_catalog()
        target = next((x for x in catalog if x["key"] == target_key), None)
        if not target:
            raise HTTPException(404, "Целевой подарок недоступен в магазине.")
        async with SessionLocal() as db:
            async with db.begin():
                previous = await db.scalar(select(GiftAction).where(GiftAction.request_id == request_id))
                if previous:
                    if previous.user_id != uid or previous.action != "upgrade":
                        raise HTTPException(409, "Идентификатор уже использован.")
                    return json.loads(previous.details)
                await _prep(db, uid)
                source = await db.scalar(select(UserGift).where(UserGift.id == source_id, UserGift.user_id == uid,
                                                                 UserGift.state == "owned").with_for_update())
                if not source:
                    raise HTTPException(404, "Предмет уже использован или отсутствует.")
                source_market = next((x for x in catalog if x["key"] == source.gift_key), None)
                source_value_cents = int(source_market["price_cents"]) if source_market else int(source.price)
                effective_value = source_value_cents + topup_cents
                target_value = max(1, int(target["price_cents"]))
                # 5% house edge; clamp to the requested 1%-80% window.
                chance_bp = min(8000, max(100, int(round(effective_value / target_value * 9500))))
                roll = secrets.randbelow(10_000)
                success = roll < chance_bp
                chance_angle = chance_bp / 10_000 * 360
                sector_start = 180.0 if invert else 0.0
                if success:
                    if secrets.randbelow(100) < 20:
                        edge_max = max(1.5, min(4.0, chance_angle / 2 - .05))
                        edge = 1.5 + secrets.randbelow(max(1, int((edge_max - 1.5) * 100 + 1))) / 100
                        offset = edge if secrets.randbelow(2) == 0 else chance_angle - edge
                    else:
                        offset = 1.5 + secrets.randbelow(max(1, int(max(2.0, chance_angle - 3.0) * 100))) / 100
                        offset = min(chance_angle - 1.5, offset)
                else:
                    dark_width = max(1.0, 360.0 - chance_angle)
                    if secrets.randbelow(100) < 25:
                        offset = chance_angle + 1.5 + secrets.randbelow(151) / 100
                    else:
                        offset = chance_angle + 1.5 + secrets.randbelow(max(1, int(max(2.0, dark_width - 3.0) * 100))) / 100
                    offset = min(359.5, offset)
                target_angle = (sector_start + offset) % 360.0
                if topup_cents:
                    await _debit(db, uid, topup_cents)
                source.state = "burned"
                source.equipped_slot = -1
                upgraded = None
                if success:
                    upgraded = UserGift(user_id=uid, gift_key=target["key"], price=target["price_cents"], state="owned",
                                        gift_name=target["name"], sticker_file_id=target["sticker_file_id"],
                                        sticker_animated=target["animated"], rarity=target["rarity"], equipped_slot=-1, created_at=utcnow())
                    db.add(upgraded)
                    await db.flush()
                result = {"ok": True, "success": success, "chance": round(chance_bp / 100, 2),
                          "chance_angle": round(chance_angle, 3), "roll": round(roll / 100, 2),
                          "target_angle": round(target_angle, 3), "invert": invert,
                          "topup": topup_cents / 100, "effective_value": effective_value / 100,
                          "source_name": source.gift_name, "target_name": target["name"],
                          "item": _gift_item_view(upgraded, {x["key"]: x for x in catalog}) if upgraded else None,
                          "balance": (await _bal(db, uid)) / 100}
                db.add(GiftAction(user_id=uid, request_id=request_id, action="upgrade",
                                  details=json.dumps(result, ensure_ascii=False), created_at=utcnow()))
            return result

    @router.get("/gifts")
    async def telegram_gifts(request: Request):
        """Только реальные уникальные подарки, принадлежащие Telegram-профилю пользователя."""
        uid = int((await auth_user(request))["id"])
        owned = []
        offset = ""
        # Telegram returns up to 100 items per page; follow next_offset for a full collection.
        for _ in range(20):
            result = await _telegram_api("getUserGifts", {"user_id": uid, "limit": 100,
                                                            "offset": offset, "exclude_unique": False})
            if not isinstance(result, dict):
                break
            owned.extend(result.get("gifts", []))
            offset = str(result.get("next_offset") or "")
            if not offset:
                break
        items = []
        for item in owned:
            gift = item.get("gift", {})
            if item.get("type") != "unique" and not gift.get("name"):
                continue
            model = gift.get("model") or {}
            symbol = gift.get("symbol") or {}
            backdrop = gift.get("backdrop") or {}
            sticker = model.get("sticker") or gift.get("sticker") or {}
            items.append({
                "id": item.get("owned_gift_id") or f"{gift.get('name','gift')}:{gift.get('number',0)}",
                "name": gift.get("name") or gift.get("base_name") or "Telegram Gift",
                "base_name": gift.get("base_name") or "Telegram Gift",
                "number": gift.get("number"), "model": model.get("name"),
                "model_rarity": model.get("rarity"), "model_rarity_per_mille": model.get("rarity_per_mille"),
                "symbol": symbol.get("name"), "backdrop": backdrop.get("name"),
                "backdrop_colors": backdrop.get("colors") or {},
                "sticker_file_id": sticker.get("file_id"),
                "sticker_is_animated": bool(sticker.get("is_animated")),
                "sticker_is_video": bool(sticker.get("is_video")),
                "is_from_blockchain": bool(gift.get("is_from_blockchain")),
                "can_be_transferred": bool(item.get("can_be_transferred")),
                "next_transfer_date": item.get("next_transfer_date"),
                "send_date": item.get("send_date"),
            })
        return {"inv": items, "count": len(items), "balance": (await _get_balance_for_gifts(uid)), "source": "telegram_bot_api"}

    async def _get_balance_for_gifts(uid: int) -> float:
        async with SessionLocal() as db:
            return await _bal(db, uid) / 100

    @router.get("/telegram-gift-sticker")
    async def telegram_gift_sticker(request: Request, file_id: str):
        await auth_user(request)
        info = await _telegram_api("getFile", {"file_id": file_id})
        file_path = info.get("file_path") if isinstance(info, dict) else None
        if not file_path:
            raise HTTPException(404, "Стикер подарка не найден.")
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                response = await client.get(f"https://api.telegram.org/file/bot{config.TOKEN}/{file_path}")
                response.raise_for_status()
            suffix = file_path.rsplit(".", 1)[-1].lower() if "." in file_path else ""
            media = {"webp": "image/webp", "png": "image/png", "tgs": "application/x-tgsticker", "json": "application/json"}.get(suffix, "application/octet-stream")
            return Response(response.content, media_type=media, headers={"Cache-Control": "private, max-age=3600"})
        except Exception as exc:
            raise HTTPException(502, "Не удалось загрузить изображение Telegram-подарка.") from exc

    # Локальные псевдо-подарки и их покупка/продажа удалены.

    @router.get("/profile")
    async def profile(request: Request):
        user = await auth_user(request)
        uid = user["id"]
        async with SessionLocal() as db:
            u = await db.get(User, uid)
            st = (await db.execute(select(func.count(CasinoBet.id), func.coalesce(func.sum(CasinoBet.bet), 0),
                                          func.coalesce(func.sum(CasinoBet.payout), 0))
                                   .where(CasinoBet.user_id == uid))).one()
            inv_rows = (await db.execute(select(UserGift).where(
                UserGift.user_id == uid, UserGift.state == "owned").order_by(UserGift.created_at.desc()))).scalars().all()
            inv = [_gift_item_view(x) for x in inv_rows]
        return {"id": uid, "name": u.first_name or user["name"], "username": u.username or "",
                "balance": (u.balance_cents or 0) / 100, "rounds": int(st[0]), "wagered": int(st[1]) / 100,
                "won": int(st[2]) / 100, "since": u.created_at.isoformat() if u.created_at else "", "inv": inv}

    @router.get("/history")
    async def history(request: Request):
        uid = (await auth_user(request))["id"]
        async with SessionLocal() as db:
            rows = (await db.execute(select(ArcadeRound).where(
                ArcadeRound.user_id == uid, ArcadeRound.state == "done")
                .order_by(ArcadeRound.id.desc()).limit(20))).scalars().all()
        return [{"id": x.id, "game": x.game, "bet": x.bet / 100, "payout": x.payout / 100,
                 "mult": x.multiplier / 10_000, "at": x.created_at.isoformat() if x.created_at else ""}
                for x in rows]

    return router
