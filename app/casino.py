"""Casino mini-module. All monetary values in this module are integer kopecks."""
from __future__ import annotations

import hashlib
import hmac
import secrets
import time
import uuid
import os
from datetime import timedelta
from decimal import Decimal, ROUND_HALF_UP

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import Message, CallbackQuery, InlineKeyboardMarkup, InlineKeyboardButton, WebAppInfo
from sqlalchemy import select, func, desc, update

from .db import (SessionLocal, User, CasinoBet, CasinoBalanceLog, utcnow)
from . import config

MIN_BET = 500                 # 5.00 UAH
MAX_BET = 50_000              # 500.00 UAH
MAX_PAYOUT = 1_000_000        # 10,000.00 UAH
RATE_SECONDS = 1.5
HOURLY_LIMIT = 300


def to_cents(value) -> int:
    return int((Decimal(str(value or 0)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def money(cents: int) -> str:
    return f"{cents // 100}.{cents % 100:02d}"


def commitment(seed: str) -> str:
    return hashlib.sha256(seed.encode()).hexdigest()


def fair_int(seed: str, client_seed: str, nonce: int, label: str = "roll") -> int:
    digest = hmac.new(seed.encode(), f"{client_seed}:{nonce}:{label}".encode(), hashlib.sha256).digest()
    return int.from_bytes(digest[:8], "big")


def fair_unit(seed: str, client_seed: str, nonce: int, label: str = "roll") -> float:
    return fair_int(seed, client_seed, nonce, label) / 2**64


def calculate(game: str, bet: int, config_value: str, seed: str, client_seed: str, nonce: int):
    """Return (win, multiplier_bps, payout_cents, details)."""
    n = fair_int(seed, client_seed, nonce)
    if game == "dice":
        threshold = max(2, min(98, int(config_value or 47)))
        roll = n % 100 + 1
        win = roll <= threshold
        # Публичный RTP 95%; сервер пересчитывает множитель независимо от клиента.
        mult = 950_000 // threshold
        payout = (bet * mult) // 10_000 if win else 0
        return win, mult, min(payout, MAX_PAYOUT), f"Выпало {roll}/100; порог — {threshold}; множитель — {mult/10000:.2f}x."
    if game == "coinflip":
        side = n % 2
        win = side == 0
        mult = 19_400
        payout = (bet * 19_400) // 10_000 if win else 0
        return win, mult, min(payout, MAX_PAYOUT), f"Монета: {'орёл' if side == 0 else 'решка'}."
    if game == "mines":
        mines_raw, picks_raw = config_value.split(":", 1)
        mines = max(1, min(24, int(mines_raw)))
        safe = 25 - mines
        picks = max(1, min(safe, int(picks_raw)))
        numerator = denominator = 1
        for i in range(picks):
            numerator *= safe - i
            denominator *= 25 - i
        probability = numerator / denominator
        mult_bps = max(10_000, int((0.95 / probability) * 10_000))
        board = sorted(range(25), key=lambda x: fair_int(seed, client_seed, nonce, f"board:{x}"))
        safe_set = set(board[:safe])
        picks_order = sorted(range(25), key=lambda x: fair_int(seed, client_seed, nonce, f"pick:{x}"))[:picks]
        win = all(x in safe_set for x in picks_order)
        payout = (bet * mult_bps) // 10_000 if win else 0
        jackpot = win and mult_bps >= 500_000 and probability <= 0.01
        marker = " 💎 ДЖЕКПОТ" if jackpot else ""
        return win, mult_bps, min(payout, MAX_PAYOUT), f"Мин: {mines}; безопасных клеток: {picks}. Множитель: {mult_bps/10000:.2f}x.{marker}"
    if game == "crash":
        target = max(11_000, min(200_000, int(Decimal(config_value) * 10_000)))
        u = fair_unit(seed, client_seed, nonce)
        crash_bps = max(10_000, int((0.95 / max(1e-12, 1-u)) * 10_000))
        win = crash_bps >= target
        payout = (bet * target) // 10_000 if win else 0
        return win, target, min(payout, MAX_PAYOUT), f"Краш: {crash_bps/10000:.2f}x; автостоп: {target/10000:.2f}x."
    raise ValueError("Неизвестная игра")


async def settle_round(user_id: int, game: str, bet: int, config_value: str,
                       seed: str, client_seed: str, callback_id: str):
    # Ставки на платный баланс магазина отключены: игры идут на игровых фишках (app/arcade.py).
    raise ValueError("Казино работает на игровых фишках в Mini App — откройте раздел «Казино».")
    if bet < MIN_BET or bet > MAX_BET:
        raise ValueError("Ставка должна быть от 5 до 500 ₴.")
    if not seed or len(seed) > 128 or len(client_seed) > 64:
        raise ValueError("Некорректный seed.")
    now = utcnow()
    async with SessionLocal() as db:
        async with db.begin():
            # Required row lock on databases that support SELECT FOR UPDATE (PostgreSQL).
            user = (await db.execute(select(User).where(User.user_id == user_id).with_for_update())).scalar_one_or_none()
            if not user:
                raise ValueError("Профиль не найден. Сначала нажмите /start.")
            # Idempotency key prevents replayed callbacks from creating a second bet.
            prior = (await db.execute(select(CasinoBet).where(CasinoBet.callback_id == callback_id))).scalar_one_or_none()
            if prior:
                return {"duplicate": True, "balance": int(user.balance_cents or 0), "bet_id": prior.id}
            latest = (await db.execute(select(CasinoBet.created_at).where(CasinoBet.user_id == user_id)
                       .order_by(CasinoBet.id.desc()).limit(1))).scalar_one_or_none()
            if latest and (now - latest).total_seconds() < RATE_SECONDS:
                raise ValueError("Подождите 1,5 секунды перед следующим раундом.")
            since = now - timedelta(hours=1)
            count = await db.scalar(select(func.count(CasinoBet.id)).where(
                CasinoBet.user_id == user_id, CasinoBet.created_at >= since))
            if (count or 0) >= HOURLY_LIMIT:
                raise ValueError("Достигнут лимит: 300 раундов в час.")
            balance_cents = int(user.balance_cents or 0)
            if balance_cents < bet:
                raise ValueError(f"Недостаточно средств. Баланс: {money(balance_cents)} ₴.")
            nonce = int(now.timestamp() * 1_000_000)
            win, multiplier, payout, details = calculate(game, bet, config_value, seed, client_seed, nonce)
            payout = min(max(0, int(payout)), MAX_PAYOUT)
            new_balance = balance_cents - bet + payout
            if new_balance < 0:
                raise ValueError("Недостаточно средств.")
            # Persist the legacy shop balance in 0.01-unit precision. Casino arithmetic stays integer cents.
            changed = await db.execute(update(User).where(
                User.user_id == user_id, User.balance_cents >= bet
            ).values(balance_cents=User.balance_cents + (payout - bet),
                     balance=User.balance + float(Decimal(payout - bet) / Decimal(100))))
            if changed.rowcount != 1:
                raise ValueError("Недостаточно средств или баланс изменился. Попробуйте ещё раз.")
            row = CasinoBet(user_id=user_id, game=game, bet=bet, multiplier=multiplier,
                            payout=payout, seed=seed, seed_hash=commitment(seed),
                            client_seed=client_seed, nonce=nonce, callback_id=callback_id,
                            created_at=now, details=details)
            db.add(row)
            await db.flush()
            actual_balance = await db.scalar(select(User.balance_cents).where(User.user_id == user_id))
            return {"duplicate": False, "balance": int(actual_balance or 0), "bet_id": row.id,
                    "win": win, "multiplier": multiplier, "payout": payout,
                    "details": details, "seed": seed, "seed_hash": row.seed_hash, "nonce": nonce,
                    "net": payout - bet}


class CasinoStates(StatesGroup):
    bet = State()
    config = State()
    confirm = State()


def menu_kb():
    webapp_url = (config.WEBAPP_URL or os.getenv("WEBAPP_URL", "https://sakakksaksa-production-45aa999e.up.railway.app")).rstrip("/")
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(
        text="🎰 Открыть казино", web_app=WebAppInfo(url=webapp_url + "?tab=casino"))]])

def make_casino_router(admin_id: int = 0):
    r = Router(name="casino")
    admin_username = os.getenv("ADMIN_USERNAME", "MaskYoY").lstrip("@").casefold()
    def admin_ok(user):
        return bool((admin_id and user.id == admin_id) or
                    (getattr(user, "username", None) and user.username.casefold() == admin_username))

    @r.message(F.text == "🎰 Казино")
    @r.message(F.text == "/casino")
    @r.callback_query(F.data == "casino:open")
    async def open_casino(event, state: FSMContext):
        await state.clear()
        webapp_url = (config.WEBAPP_URL or os.getenv("WEBAPP_URL", "https://sakakksaksa-production-45aa999e.up.railway.app")).rstrip("/")
        if not webapp_url:
            if isinstance(event, CallbackQuery):
                await event.answer("Ссылка Mini App не настроена", show_alert=True)
            else:
                await event.answer("Ссылка Mini App не настроена.")
            return
        kb = InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(
            text="🎰 Открыть казино", web_app=WebAppInfo(url=webapp_url + "?tab=casino"))]])
        body = "🎰 Казино открывается в Mini App. Нажмите кнопку ниже."
        if isinstance(event, CallbackQuery):
            await event.message.edit_text(body, reply_markup=kb)
            await event.answer()
        else:
            await event.answer(body, reply_markup=kb)

    @r.callback_query(F.data.startswith("casino:game:"))
    async def choose_game(c: CallbackQuery, state: FSMContext):
        game = c.data.split(":", 2)[2]
        if game not in {"dice", "coinflip", "mines", "crash"}:
            return await c.answer("Игра не найдена", show_alert=True)
        await state.clear()
        await state.update_data(game=game, chat_id=c.message.chat.id, message_id=c.message.message_id)
        await state.set_state(CasinoStates.bet)
        labels = {"dice": "🎲 Dice: шанс 47%, выплата 2.00x", "coinflip": "🪙 Монетка: шанс 50%, выплата 1.94x", "mines": "💣 Мины 5×5: укажите число мин (1–24) и безопасных клеток (1–24)", "crash": "🚀 Краш: укажите автостоп от 1.10x до 20.00x"}
        await c.message.edit_text(f"{labels[game]}\n\nВведите ставку в ₴ (от 5 до 500):")
        await c.answer()

    @r.message(CasinoStates.bet)
    async def take_bet(m: Message, state: FSMContext):
        try:
            cents = int((Decimal(m.text.replace(",", ".").strip()) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        except Exception:
            return await m.answer("Введите сумму числом, например 25 или 12.50.")
        if not MIN_BET <= cents <= MAX_BET:
            return await m.answer("Ставка должна быть от 5 до 500 ₴.")
        data = await state.get_data()
        game = data["game"]
        await state.update_data(bet=cents)
        if game in ("mines", "crash"):
            await state.set_state(CasinoStates.config)
            prompt = "Введите через пробел: количество мин (1–24) и число безопасных клеток (1–24). Например: 5 3." if game == "mines" else "Введите множитель автостопа от 1.10 до 20.00, например 2.50."
            return await m.bot.edit_message_text(prompt, chat_id=data["chat_id"], message_id=data["message_id"])
        await prepare_commit(m, state)

    @r.message(CasinoStates.config)
    async def take_config(m: Message, state: FSMContext):
        data = await state.get_data()
        game = data["game"]
        try:
            if game == "mines":
                parts = m.text.split()
                mines, picks = int(parts[0]), int(parts[1])
                if not 1 <= mines <= 24 or not 1 <= picks <= 25-mines:
                    raise ValueError()
                cfg = f"{mines}:{picks}"
            else:
                target = Decimal(m.text.replace(",", ".").strip())
                if target < Decimal("1.10") or target > Decimal("20.00"):
                    raise ValueError()
                cfg = str(target)
        except Exception:
            return await m.answer("Неверные параметры. Проверьте диапазон и попробуйте ещё раз.")
        await state.update_data(config_value=cfg)
        await prepare_commit(m, state)

    async def prepare_commit(m: Message, state: FSMContext):
        data = await state.get_data()
        seed = secrets.token_hex(32)
        client_seed = str(m.from_user.id)
        await state.update_data(seed=seed, client_seed=client_seed, callback_id=uuid.uuid4().hex)
        await state.set_state(CasinoStates.confirm)
        kb = InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text="🎲 Подтвердить и сыграть", callback_data="casino:play")],
                                                   [InlineKeyboardButton(text="Отмена", callback_data="casino:cancel")]])
        await m.bot.edit_message_text(f"🔐 <b>Provably Fair</b>\nHash server_seed до раунда:\n<code>{commitment(seed)}</code>\n\nСтавка: {money(data['bet'])} ₴. После раунда покажу seed для проверки.",
                                      chat_id=data["chat_id"], message_id=data["message_id"], reply_markup=kb)

    @r.callback_query(F.data == "casino:play", CasinoStates.confirm)
    async def play(c: CallbackQuery, state: FSMContext):
        data = await state.get_data()
        try:
            result = await settle_round(c.from_user.id, data["game"], data["bet"], data.get("config_value", ""),
                                        data["seed"], data["client_seed"], data["callback_id"])
        except ValueError as e:
            await state.clear()
            await c.message.edit_text(f"Раунд не запущен: {e}", reply_markup=menu_kb())
            await c.answer("Раунд не запущен", show_alert=True)
            return
        await state.clear()
        if result.get("duplicate"):
            return await c.answer("Этот раунд уже обработан.", show_alert=True)
        status = "🎉 ВЫИГРЫШ" if result["win"] else "💥 ПРОИГРЫШ"
        text = (f"<b>{status}</b> · раунд #{result['bet_id']}\n{result['details']}\n"
                f"Ставка: {money(data['bet'])} ₴\nВыплата: {money(result['payout'])} ₴\n"
                f"Изменение: {money(result['net'])} ₴\nБаланс магазина: <b>{money(result['balance'])} ₴</b>\n\n"
                f"🔐 Seed: <code>{result['seed']}</code>\nHash: <code>{result['seed_hash']}</code>\n"
                f"Client seed: <code>{data['client_seed']}</code>\nNonce: <code>{result['nonce']}</code>.")
        await c.message.edit_text(text, reply_markup=menu_kb())
        await c.answer("Раунд завершён")

    @r.callback_query(F.data == "casino:cancel")
    async def cancel(c: CallbackQuery, state: FSMContext):
        await state.clear()
        await c.message.edit_text("Раунд отменён. Баланс не изменился.", reply_markup=menu_kb())
        await c.answer()

    @r.callback_query(F.data == "casino:history")
    async def history(c: CallbackQuery):
        async with SessionLocal() as db:
            rows = (await db.execute(select(CasinoBet).where(CasinoBet.user_id == c.from_user.id)
                                     .order_by(CasinoBet.id.desc()).limit(10))).scalars().all()
        if not rows:
            return await c.answer("История пока пуста", show_alert=True)
        lines = [f"#{x.id} · {x.game} · ставка {money(x.bet)} ₴ · выплата {money(x.payout)} ₴" for x in rows]
        await c.message.edit_text("📜 <b>Последние раунды</b>\n" + "\n".join(lines), reply_markup=menu_kb())
        await c.answer()

    @r.message(F.text.startswith("/casino_stats"))
    async def admin_stats(m: Message):
        if not admin_ok(m.from_user):
            return
        from datetime import timedelta
        now = utcnow()
        async with SessionLocal() as db:
            async def totals(since):
                row = (await db.execute(select(func.coalesce(func.sum(CasinoBet.bet), 0),
                                                func.coalesce(func.sum(CasinoBet.payout), 0))
                                        .where(CasinoBet.created_at >= since))).one()
                return int(row[0]), int(row[1])
            d1 = await totals(now-timedelta(hours=24)); d7 = await totals(now-timedelta(days=7))
            top = (await db.execute(select(CasinoBet.user_id, func.sum(CasinoBet.bet), func.sum(CasinoBet.payout))
                                    .group_by(CasinoBet.user_id).order_by(desc(func.sum(CasinoBet.bet))).limit(10))).all()
        def rtp(t): return (t[1] / t[0] * 100) if t[0] else 0
        await m.answer(f"📊 <b>Казино · 24 часа</b>\nОборот: {money(d1[0])} ₴\nВыплаты: {money(d1[1])} ₴\nRTP: {rtp(d1):.2f}%\n\n"
                       f"📊 <b>7 дней</b>\nОборот: {money(d7[0])} ₴\nВыплаты: {money(d7[1])} ₴\nRTP: {rtp(d7):.2f}%\n\n"
                       + "\n".join(f"{uid}: оборот {money(int(b or 0))} · выплачено {money(int(p or 0))}" for uid,b,p in top))

    @r.message(F.text.startswith("/casino_adjust"))
    async def admin_adjust(m: Message):
        if not admin_ok(m.from_user):
            return
        try:
            _, uid, amount, *reason = m.text.split()
            uid = int(uid)
            delta = int((Decimal(amount.replace(",", ".")) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
            why = " ".join(reason)[:250] or "Ручная корректировка"
        except Exception:
            return await m.answer("Формат: /casino_adjust USER_ID СУММА_₴ причина")
        async with SessionLocal() as db:
            async with db.begin():
                u = (await db.execute(select(User).where(User.user_id == uid).with_for_update())).scalar_one_or_none()
                if not u: return await m.answer("Пользователь не найден.")
                current = int(u.balance_cents or 0)
                if current + delta < 0: return await m.answer("Баланс не может быть отрицательным.")
                u.balance_cents = current + delta
                u.balance = float(Decimal(current + delta) / 100)
                db.add(CasinoBalanceLog(user_id=uid, admin_id=m.from_user.id, delta=delta,
                                       balance_after=current+delta, reason=why, created_at=utcnow()))
                new = current + delta
        await m.answer(f"Баланс обновлён: {money(new)} ₴. Запись добавлена в журнал.")

    return r
