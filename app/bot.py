import asyncio, os
from aiogram import Router, F, Bot
from aiogram.filters import Command
from aiogram.types import Message, KeyboardButton, ReplyKeyboardMarkup, WebAppInfo, InlineKeyboardMarkup, InlineKeyboardButton
from sqlalchemy import select, func
from . import config, shop, sync
from .db import SessionLocal, User, Review, Setting, Product, get_float, set_setting, utcnow
from .lzt import lzt, LztError
from .runtime import esc

ADMIN_USERNAME = "maskyoy"
ADMIN_PANEL_URL = "https://sakakksaksa-production-45aa999e.up.railway.app/admin"


def is_admin(message, admin_id):
    """Основная проверка по Telegram ID + резервная проверка по username."""
    user = message.from_user
    if not user:
        return False
    return bool(
        (admin_id and user.id == admin_id)
        or (user.username and user.username.casefold() == ADMIN_USERNAME)
    )

def make_router(bot: Bot, admin_id: int, channel_id: str, reviews_chat_id: str):
    r=Router()

    @r.message(Command("start"))
    async def start(m: Message):
        try:
            member = await bot.get_chat_member(channel_id, m.from_user.id)
            if member.status in ("left", "kicked"):
                join_kb = InlineKeyboardMarkup(inline_keyboard=[
                    [InlineKeyboardButton(text="Подписаться на канал", url="https://t.me/owerpass_store")],
                    [InlineKeyboardButton(text="Проверить подписку", callback_data="check_sub")]
                ])
                return await m.answer("Для доступа к магазину подпишитесь на наш канал.", reply_markup=join_kb)
        except Exception:
            return await m.answer("Не удалось проверить подписку. Попробуйте позже или сообщите администратору.")
        async with SessionLocal() as db:
            u=await db.get(User,m.from_user.id)
            if not u:
                db.add(User(user_id=m.from_user.id,username=m.from_user.username or "",first_name=m.from_user.first_name or ""))
                await db.commit()
        webapp_url = os.getenv("WEBAPP_URL", "https://example.up.railway.app")
        kb = ReplyKeyboardMarkup(
            keyboard=[
                [KeyboardButton(text="🛍 Открыть магазин", web_app=WebAppInfo(url=webapp_url))],
                [KeyboardButton(text="⭐ Оставить отзыв"), KeyboardButton(text="💰 Мой баланс")],
                [KeyboardButton(text="🆘 Поддержка"), KeyboardButton(text="🆔 Мой ID")],
            ],
            resize_keyboard=True,
            input_field_placeholder="Выберите действие…",
        )
        await m.answer(
            "Добро пожаловать в <b>OWERPASS STORE</b>! 🛍\n"
            "Здесь можно открыть каталог, проверить баланс и связаться с поддержкой.",
            reply_markup=kb,
        )
        if is_admin(m, admin_id):
            admin_kb = InlineKeyboardMarkup(inline_keyboard=[
                [InlineKeyboardButton(text="⚙️ Открыть админ-панель", url=ADMIN_PANEL_URL)],
                [InlineKeyboardButton(text="📊 Статистика", callback_data="admin_stats")],
            ])
            await m.answer("👑 <b>Панель администратора</b>", reply_markup=admin_kb)

    @r.callback_query(F.data=="check_sub")
    async def check_sub(c):
        try:
            member = await bot.get_chat_member(channel_id, c.from_user.id)
            if member.status not in ("left", "kicked"):
                await c.message.answer("Подписка подтверждена. Нажмите /start.")
            else:
                await c.answer("Подписка пока не найдена.", show_alert=True)
        except Exception:
            await c.answer("Не удалось проверить подписку.", show_alert=True)

    @r.message(F.text == "⭐ Оставить отзыв")
    async def review_help(m: Message):
        webapp_url = os.getenv("WEBAPP_URL", "https://example.up.railway.app")
        kb = InlineKeyboardMarkup(inline_keyboard=[
            [InlineKeyboardButton(text="⭐ Перейти к отзывам", web_app=WebAppInfo(url=webapp_url))]
        ])
        await m.answer(
            "Оставить отзыв можно прямо в Mini App: откройте магазин и перейдите в раздел «Отзывы».",
            reply_markup=kb,
        )

    @r.message(F.text == "💰 Мой баланс")
    async def my_balance_button(m: Message):
        async with SessionLocal() as db:
            user = await db.get(User, m.from_user.id)
            if not user:
                return await m.answer("Нажмите /start, чтобы зарегистрироваться.")
            balance_value = float(user.balance or 0)
        await m.answer(f"💰 Ваш баланс: <b>{balance_value:g} {esc(config.CURRENCY)}</b>")

    @r.message(F.text == "🆘 Поддержка")
    async def support_button(m: Message):
        kb = InlineKeyboardMarkup(inline_keyboard=[
            [InlineKeyboardButton(text="Написать в поддержку", url="https://t.me/MaskYoY")]
        ])
        await m.answer("Если возник вопрос по заказу или оплате — напишите администратору.", reply_markup=kb)

    @r.message(F.text == "🆔 Мой ID")
    async def my_id_button(m: Message):
        await m.answer(f"Ваш Telegram ID: <code>{m.from_user.id}</code>")

    @r.callback_query(F.data == "admin_stats")
    async def admin_stats_callback(c):
        if not is_admin(c, admin_id):
            return await c.answer("Нет доступа.", show_alert=True)
        stats = await shop.stats()
        await c.message.answer(
            f"📊 <b>Статистика OWERPASS STORE</b>\n"
            f"Заказов: {stats['orders']}\n"
            f"Выручка: {stats['revenue']:g} {esc(config.CURRENCY)}\n"
            f"Прибыль: {stats['profit']:g} {esc(config.CURRENCY)}\n"
            f"Пользователей: {stats['users']}\n"
            f"Товаров: {stats['products']}\n"
            f"Заказов на проверке: {stats['review']}"
        )
        await c.answer()

    @r.message(Command("help"))
    async def help_cmd(m: Message):
        if not is_admin(m, admin_id):
            return await m.answer("Откройте магазин кнопкой «🛍 Открыть магазин». Баланс, покупки и пополнение — внутри Mini App.")
        await m.answer(
            "👑 <b>Команды администратора</b>\\n"
            "/stats — выручка и прибыль\\n"
            "/users — количество пользователей и общий баланс\\n"
            "/user USER_ID — информация о пользователе\\n"
            "/sync — обновить товары с LZT\\n"
            "/balance — баланс LZT\\n"
            "/setbalance ЧИСЛО — сохранить баланс LZT вручную\\n"
            "/setthreshold ЧИСЛО — порог напоминания LZT\\n"
            "/addbalance USER_ID СУММА — начислить баланс\\n"
            "/orders — последние заказы\\n"
            "/recheck ID — проверить зависший заказ\\n"
            "/refund ID — вернуть деньги по заказу\\n"
            "/broadcast ТЕКСТ — рассылка\\n"
            "/reviewqueue — очередь отзывов\\n"
            "/approve ID /reject ID — обработать отзыв\\n"
            f"Админ-панель: {ADMIN_PANEL_URL}"
        )

    @r.message(Command("users"))
    async def users_cmd(m: Message):
        if not is_admin(m, admin_id):
            return
        async with SessionLocal() as db:
            total = await db.scalar(select(func.count()).select_from(User))
            balance_total = await db.scalar(select(func.coalesce(func.sum(User.balance), 0)))
        await m.answer(
            f"👥 <b>Пользователи</b>\nВсего: {total or 0}\n"
            f"Суммарный баланс: {float(balance_total or 0):g} {esc(config.CURRENCY)}"
        )

    @r.message(Command("user"))
    async def user_cmd(m: Message):
        if not is_admin(m, admin_id):
            return
        try:
            uid = int(m.text.split(maxsplit=1)[1])
        except Exception:
            return await m.answer("Формат: /user USER_ID")
        async with SessionLocal() as db:
            user = await db.get(User, uid)
        if not user:
            return await m.answer("Пользователь не найден.")
        username = f"@{user.username}" if user.username else "не указан"
        await m.answer(
            f"👤 <b>Пользователь</b>\nID: <code>{user.user_id}</code>\n"
            f"Имя: {esc(user.first_name or '—')}\n"
            f"Username: {esc(username)}\n"
            f"Баланс: {float(user.balance or 0):g} {esc(config.CURRENCY)}"
        )

    @r.message(Command("reviewqueue"))
    async def reviewqueue(m: Message):
        if not is_admin(m,admin_id): return
        async with SessionLocal() as db:
            rows=(await db.execute(select(Review).where(Review.approved==False))).scalars().all()
        if not rows: return await m.answer("Новых отзывов нет.")
        for x in rows[:20]:
            await m.answer(f"<b>Отзыв #{x.id}</b> · {x.rating}/5 · {x.name}\n{x.text}\n/approve {x.id} · /reject {x.id}")

    @r.message(Command("approve"))
    async def approve(m: Message):
        if not is_admin(m,admin_id): return
        try: rid=int(m.text.split(maxsplit=1)[1])
        except: return await m.answer("Формат: /approve ID")
        async with SessionLocal() as db:
            rev=await db.get(Review,rid)
            if not rev: return await m.answer("Отзыв не найден.")
            rev.approved=True
            await db.commit()
            if not rev.posted:
                try:
                    await bot.send_message(reviews_chat_id, f"⭐ <b>Отзыв о OWERPASS STORE</b>\nОценка: {'⭐'*rev.rating}\n\n{rev.text}\n\n— {rev.name}")
                    rev.posted=True
                    await db.commit()
                except Exception as e:
                    await m.answer(f"Одобрен, но публикация не удалась: {e}")
                    return
        await m.answer("Отзыв одобрен и опубликован в канале.")

    @r.message(Command("reject"))
    async def reject(m: Message):
        if not is_admin(m,admin_id): return
        try: rid=int(m.text.split(maxsplit=1)[1])
        except: return await m.answer("Формат: /reject ID")
        async with SessionLocal() as db:
            rev=await db.get(Review,rid)
            if not rev: return await m.answer("Отзыв не найден.")
            await db.delete(rev); await db.commit()
        await m.answer("Отзыв отклонён.")

    @r.message(Command("broadcast"))
    async def broadcast(m: Message):
        if not is_admin(m,admin_id): return
        body=m.text.partition(" ")[2].strip()
        if not body: return await m.answer("Формат: /broadcast Текст сообщения")
        async with SessionLocal() as db:
            ids=(await db.execute(select(User.user_id))).scalars().all()
        ok=0
        for uid in ids:
            try: await bot.send_message(uid,body); ok+=1
            except Exception: pass
            await asyncio.sleep(.04)
        await m.answer(f"Рассылка завершена: доставлено {ok}/{len(ids)}.")

    @r.message(Command("setbalance"))
    async def setbalance(m: Message):
        if not is_admin(m,admin_id): return
        try: value=float(m.text.split(maxsplit=1)[1])
        except: return await m.answer("Формат: /setbalance 1500")
        async with SessionLocal() as db:
            s=await db.get(Setting,"supplier_balance")
            if not s: s=Setting(key="supplier_balance",value=str(value)); db.add(s)
            else: s.value=str(value)
            await db.commit()
            threshold=await db.get(Setting,"supplier_threshold")
            limit=float(threshold.value) if threshold else 1000
        await m.answer(f"Остаток сохранён: {value:g}. Порог напоминания: {limit:g}.")
        if value < limit: await m.answer("⚠️ Напоминание: нужно пополнить баланс поставщика.")

    @r.message(Command("setthreshold"))
    async def setthreshold(m: Message):
        if not is_admin(m,admin_id): return
        try: value=float(m.text.split(maxsplit=1)[1])
        except: return await m.answer("Формат: /setthreshold 1000")
        async with SessionLocal() as db:
            s=await db.get(Setting,"supplier_threshold")
            if not s: db.add(Setting(key="supplier_threshold",value=str(value)))
            else: s.value=str(value)
            await db.commit()
        await m.answer(f"Порог напоминания установлен: {value:g}.")

    @r.message(Command("balance"))
    async def balance(m: Message):
        if not is_admin(m, admin_id): return
        live = await lzt.balance() if lzt.configured else None
        async with SessionLocal() as db:
            if live is not None:
                await set_setting(db, "supplier_balance", round(live, 2)); await db.commit()
            b = await db.get(Setting, "supplier_balance"); t = await db.get(Setting, "supplier_threshold")
        src = "актуальный, с LZT" if live is not None else "сохранённый (LZT_TOKEN не задан или недоступен)"
        await m.answer(f"Баланс LZT: {b.value if b else 'не задан'} ({src})\nПорог: {t.value if t else '1000'}")

    @r.message(Command("stats"))
    async def stats_cmd(m: Message):
        if not is_admin(m, admin_id): return
        s = await shop.stats()
        c = esc(config.CURRENCY)
        await m.answer(f"📊 <b>Статистика</b>\nПродаж: {s['orders']}\nВыручка: {s['revenue']:g} {c}\n"
                       f"Закупка: {s['cost']:g} {c}\nПрибыль: <b>{s['profit']:g} {c}</b>\n"
                       f"Пользователей: {s['users']} · на их балансах: {s['user_balances']:g} {c}\n"
                       f"Товаров в наличии: {s['products']}\nЗаказов на проверке: {s['review']}")

    @r.message(Command("sync"))
    async def sync_cmd(m: Message):
        if not is_admin(m, admin_id): return
        await m.answer("Обновляю товары с LZT…")
        res = await sync.run_sync()
        await m.answer(("✅ " if res.get("ok") else "⚠️ ") + esc(res.get("message", "")))

    @r.message(Command("addbalance"))
    async def addbalance(m: Message):
        if not is_admin(m, admin_id): return
        try:
            _, uid, amount = m.text.split()
            uid, amount = int(uid), float(amount)
        except Exception:
            return await m.answer("Формат: /addbalance USER_ID СУММА")
        async with SessionLocal() as db:
            u = await db.get(User, uid)
            if not u: return await m.answer("Пользователь не найден — он должен хотя бы раз нажать /start.")
            u.balance = round((u.balance or 0) + amount, 2); await db.commit(); new = u.balance
        await m.answer(f"Готово. Баланс пользователя {uid}: {new:g} {esc(config.CURRENCY)}")
        if amount > 0:
            await bot.send_message(uid, f"✅ Баланс пополнен на <b>{amount:g} {esc(config.CURRENCY)}</b>.")

    @r.message(Command("orders"))
    async def orders_cmd(m: Message):
        if not is_admin(m, admin_id): return
        from .db import Order
        async with SessionLocal() as db:
            rows = (await db.execute(select(Order).order_by(Order.id.desc()).limit(15))).scalars().all()
        if not rows: return await m.answer("Заказов пока нет.")
        await m.answer("\n".join(f"#{o.id} · {o.status} · {o.price:g} · {esc(o.product_name)} · user {o.user_id}" for o in rows))

    @r.message(Command("refund"))
    async def refund_cmd(m: Message):
        if not is_admin(m, admin_id): return
        try: oid = int(m.text.split(maxsplit=1)[1])
        except Exception: return await m.answer("Формат: /refund ID")
        await m.answer(await shop.admin_refund(oid))

    @r.message(Command("recheck"))
    async def recheck_cmd(m: Message):
        if not is_admin(m, admin_id): return
        try: oid = int(m.text.split(maxsplit=1)[1])
        except Exception: return await m.answer("Формат: /recheck ID")
        await m.answer(await shop.admin_recheck(oid))

    return r

async def start_scheduler(bot: Bot, admin_id: int):
    """Каждые 30 минут проверяет баланс LZT; напоминает админу не чаще раза в 12 часов."""
    if not admin_id: return
    last_alert = 0.0
    while True:
        await asyncio.sleep(30*60)
        try:
            live = await lzt.balance() if lzt.configured else None
            async with SessionLocal() as db:
                if live is not None:
                    await set_setting(db, "supplier_balance", round(live, 2)); await db.commit()
                b = await db.get(Setting, "supplier_balance")
                limit = await get_float(db, "supplier_threshold", 1000.0)
            try: value = float(b.value) if b else None
            except ValueError: value = None
            low = value is None or value < limit
        except Exception:
            continue
        now = asyncio.get_event_loop().time()
        if low and now - last_alert > 12*60*60:
            last_alert = now
            try: await bot.send_message(admin_id, f"⚠️ <b>OWERPASS STORE</b>\nБаланс LZT: {value if value is not None else '?'} (порог {limit:g}). Пополните, чтобы автозакупка не останавливалась.")
            except Exception: pass
