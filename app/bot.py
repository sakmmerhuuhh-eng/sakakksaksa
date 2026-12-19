import asyncio, os
from aiogram import Router, F, Bot
from aiogram.filters import Command
from aiogram.types import Message, KeyboardButton, ReplyKeyboardMarkup, WebAppInfo, InlineKeyboardMarkup, InlineKeyboardButton, ReplyKeyboardRemove, MenuButtonWebApp
from sqlalchemy import select, func
from . import config, shop, sync
from .db import SessionLocal, User, Review, Setting, Product, get_float, set_setting, utcnow
from .lzt import lzt, LztError
from .runtime import esc

ADMIN_USERNAME = os.getenv("ADMIN_USERNAME", "MaskYoY").lstrip("@").casefold()
ADMIN_PANEL_URL = os.getenv(
    "ADMIN_PANEL_URL",
    (os.getenv("WEBAPP_URL") or "https://sakakksaksa-production-45aa999e.up.railway.app").rstrip("/") + "/admin",
)


def is_admin(message, admin_id):
    user = getattr(message, "from_user", None)
    if not user:
        return False
    return bool((admin_id and user.id == admin_id) or
                (user.username and user.username.casefold() == ADMIN_USERNAME))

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
        webapp_url = (os.getenv("WEBAPP_URL") or "https://sakakksaksa-production-45aa999e.up.railway.app").rstrip("/")
        # Кнопки клавиатуры не передают initData, поэтому Mini App открываем только inline-кнопками
        await m.answer("✨ Добро пожаловать в <b>OWERPASS STORE</b>!", reply_markup=ReplyKeyboardRemove())
        rows = [[InlineKeyboardButton(text="🛍 Открыть магазин", web_app=WebAppInfo(url=webapp_url))],
                [InlineKeyboardButton(text="🎰 Казино", web_app=WebAppInfo(url=webapp_url + "?tab=casino"))],
                [InlineKeyboardButton(text="📦 Мои заказы", web_app=WebAppInfo(url=webapp_url + "?tab=orders")),
                 InlineKeyboardButton(text="⭐ Отзыв", web_app=WebAppInfo(url=webapp_url + "?tab=reviews"))]]
        if is_admin(m, admin_id):
            rows.append([InlineKeyboardButton(text="⚙️ Админ-панель", web_app=WebAppInfo(url=ADMIN_PANEL_URL))])
        try:
            await bot.set_chat_menu_button(chat_id=m.chat.id, menu_button=MenuButtonWebApp(
                text="Магазин", web_app=WebAppInfo(url=webapp_url)))
        except Exception:
            pass
        await m.answer("Выберите раздел:", reply_markup=InlineKeyboardMarkup(inline_keyboard=rows))

    @r.pre_checkout_query()
    async def stars_pre_checkout(query):
        try:
            payload = str(query.invoice_payload or "")
            tid = int(payload.split(":", 1)[1]) if payload.startswith("topup:") else 0
            from .db import TopUp
            async with SessionLocal() as db:
                t = await db.get(TopUp, tid) if tid else None
                valid = bool(t and t.provider == "stars" and t.status == "pending" and t.user_id == query.from_user.id and query.currency == "XTR" and int(t.invoice_id or 0) == int(query.total_amount))
            await query.answer(ok=valid, error_message=None if valid else "Счёт недействителен или уже оплачен.")
        except Exception:
            await query.answer(ok=False, error_message="Не удалось проверить счёт. Создайте новый.")

    @r.message(F.successful_payment)
    async def stars_successful_payment(message: Message):
        payment = message.successful_payment
        payload = str(payment.invoice_payload or "")
        if not payload.startswith("topup:"):
            return
        try: tid = int(payload.split(":", 1)[1])
        except ValueError: return
        from . import cryptobot
        from .db import TopUp
        async with SessionLocal() as db:
            t = await db.get(TopUp, tid)
            valid = bool(t and t.provider == "stars" and t.user_id == message.from_user.id and t.status == "pending" and payment.currency == "XTR" and int(t.invoice_id or 0) == int(payment.total_amount))
        if valid:
            await cryptobot.credit_topup(tid)
        else:
            await message.answer("Платёж получен, но счёт не найден. Напишите в поддержку и приложите квитанцию.")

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
        webapp_url = (os.getenv("WEBAPP_URL") or "https://sakakksaksa-production-45aa999e.up.railway.app").rstrip("/")
        kb = InlineKeyboardMarkup(inline_keyboard=[[
            InlineKeyboardButton(text="⭐ Написать отзыв", web_app=WebAppInfo(url=webapp_url + "?tab=reviews"))
        ]])
        await m.answer("Нажмите кнопку ниже — откроется форма отзыва.", reply_markup=kb)

    @r.message(F.text == "💰 Мой баланс")
    async def balance_user(m: Message):
        async with SessionLocal() as db:
            u = await db.get(User, m.from_user.id)
        if not u:
            return await m.answer("Нажмите /start, чтобы создать профиль.")
        await m.answer(f"💰 Ваш баланс: <b>{(int(u.balance_cents or 0) / 100):g} {esc(config.CURRENCY)}</b>")

    @r.message(F.text == "📦 Мои заказы")
    async def orders_user(m: Message):
        from .db import Order
        async with SessionLocal() as db:
            rows = (await db.execute(
                select(Order).where(Order.user_id == m.from_user.id).order_by(Order.id.desc()).limit(10)
            )).scalars().all()
        if not rows:
            return await m.answer("Покупок пока нет. Загляните в каталог 🛍")
        labels = {"delivered": "Выдан", "review": "Проверка", "processing": "В процессе", "refunded": "Возврат"}
        lines = [f"#{o.id} · {esc(o.product_name)} · {o.price:g} {esc(config.CURRENCY)} · {labels.get(o.status, o.status)}" for o in rows]
        kb_rows = []
        for o in rows:
            if o.status != "delivered":
                continue
            if (o.lzt_category or "telegram") == "telegram" and o.lzt_item_id:
                kb_rows.append([
                    InlineKeyboardButton(text=f"🔐 Код входа · #{o.id}", callback_data=f"order_code:{o.id}"),
                    InlineKeyboardButton(text=f"🆘 Проблема · #{o.id}", callback_data=f"order_login_help:{o.id}"),
                ])
            else:
                kb_rows.append([InlineKeyboardButton(text=f"🆘 Проблема со входом · заказ #{o.id}",
                                                     callback_data=f"order_login_help:{o.id}")])
        await m.answer("📦 <b>Ваши последние заказы</b>\n" + "\n".join(lines),
                       reply_markup=InlineKeyboardMarkup(inline_keyboard=kb_rows) if kb_rows else None)

    @r.callback_query(F.data.startswith("order_code:"))
    async def order_code_callback(c):
        try:
            order_id = int(c.data.split(":", 1)[1])
        except (ValueError, IndexError):
            return await c.answer("Некорректный номер заказа.", show_alert=True)
        # Предохранитель от двойного тапа: повторный запрос сожжёт сессию
        await c.answer("Запрашиваю код…")
        try:
            res = await shop.get_login_code(c.from_user.id, order_id)
        except shop.ShopError as e:
            return await c.answer(str(e), show_alert=True)
        except Exception:
            from .runtime import log
            log.exception("order_code callback")
            return await c.answer("Не удалось получить код. Попробуйте позже.", show_alert=True)
        note = " (тот же код)" if res.get("cached") else ""
        await c.answer(f"Код: {res['code']}{note}", show_alert=True)

    @r.callback_query(F.data.startswith("order_login_help:"))
    async def order_login_help_callback(c):
        try:
            order_id = int(c.data.split(":", 1)[1])
        except (ValueError, IndexError):
            return await c.answer("Некорректный номер заказа.", show_alert=True)
        from .db import Order
        async with SessionLocal() as db:
            order = await db.get(Order, order_id)
            if not order or order.user_id != c.from_user.id or order.status != "delivered":
                return await c.answer("Заказ не найден.", show_alert=True)
            order_name = order.product_name
        from .runtime import notify_admin
        await notify_admin(f"🆘 <b>Проблема со входом</b> · заказ #{order_id}\n"
                           f"Покупатель: <code>{c.from_user.id}</code>\nТовар: {esc(order_name)}")
        await c.answer("Обращение отправлено поддержке.", show_alert=True)
        await c.message.answer(f"🆘 Обращение по заказу #{order_id} отправлено поддержке. Мы проверим заказ и свяжемся с вами.")

    @r.message(F.text == "🆘 Поддержка")
    async def support_user(m: Message):
        kb = InlineKeyboardMarkup(inline_keyboard=[[
            InlineKeyboardButton(text="Написать @MaskYoY", url="https://t.me/MaskYoY")
        ]])
        await m.answer("Если возник вопрос по покупке или оплате — напишите в поддержку.", reply_markup=kb)

    @r.message(F.text == "🆔 Мой ID")
    async def user_id(m: Message):
        await m.answer(f"Ваш Telegram ID: <code>{m.from_user.id}</code>")

    @r.message(Command("help"))
    async def help_cmd(m: Message):
        if not is_admin(m, admin_id):
            return await m.answer("Откройте магазин кнопкой «🛍 Открыть магазин». Баланс, покупки и пополнение — внутри Mini App.")
        await m.answer("Команды админа:\n/stats — выручка и прибыль\n/sync — обновить товары с LZT сейчас\n/balance — баланс LZT\n"
                       "/setthreshold ЧИСЛО — порог напоминания о балансе LZT\n/addbalance USER_ID СУММА — начислить баланс покупателю\n"
                       "/orders — последние заказы\n/recheck ID — проверить зависший заказ\n/refund ID — вернуть деньги по зависшему заказу\n"
                       "/broadcast ТЕКСТ — рассылка\n/reviewqueue /approve ID /reject ID — отзывы\n"
                       "/casino_stats — статистика казино\n/casino_adjust USER_ID СУММА причина — корректировка баланса с журналом")

    @r.message(Command("reviewqueue"))
    async def reviewqueue(m: Message):
        if not is_admin(m,admin_id): return
        async with SessionLocal() as db:
            rows=(await db.execute(select(Review).where(Review.posted == False))).scalars().all()
        if not rows: return await m.answer("Новых отзывов нет.")
        for x in rows[:20]:
            await m.answer(f"<b>Отзыв #{x.id}</b> · {x.rating}/5 · {esc(x.name)}\n{esc(x.text)}\n/approve {x.id} · /reject {x.id}")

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
                    await bot.send_message(reviews_chat_id, f"⭐ <b>Отзыв о OWERPASS STORE</b>\nОценка: {'⭐'*rev.rating}\n\n{esc(rev.text)}\n\n— {esc(rev.name)}")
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
            delta_cents = int(round(amount * 100))
            current_cents = int(u.balance_cents or 0)
            if current_cents + delta_cents < 0:
                return await m.answer("Баланс не может быть отрицательным.")
            u.balance_cents = current_cents + delta_cents
            u.balance = u.balance_cents / 100
            await db.commit(); new = u.balance_cents / 100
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
