import asyncio, os
from aiogram import Router, F, Bot
from aiogram.filters import Command
from aiogram.types import Message, KeyboardButton, ReplyKeyboardMarkup, WebAppInfo, InlineKeyboardMarkup, InlineKeyboardButton
from sqlalchemy import select
from .db import SessionLocal, User, Review, Setting, Product

def is_admin(message, admin_id): return message.from_user and message.from_user.id == admin_id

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
        kb=ReplyKeyboardMarkup(keyboard=[[KeyboardButton(text="🛍 Открыть магазин",web_app=WebAppInfo(url=os.getenv("WEBAPP_URL","https://example.up.railway.app")))],[KeyboardButton(text="⭐ Оставить отзыв")]],resize_keyboard=True)
        await m.answer("Добро пожаловать в <b>OWERPASS STORE</b>!",reply_markup=kb)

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

    @r.message(F.text=="⭐ Оставить отзыв")
    async def review_help(m: Message):
        await m.answer("Оставить отзыв можно в Mini App: откройте магазин и выберите раздел «Отзывы».")

    @r.message(Command("help"))
    async def help_cmd(m: Message):
        await m.answer("Команды:\n/reviewqueue — очередь отзывов (админ)\n/balance — остаток поставщика (админ)\n/setbalance ЧИСЛО — обновить остаток\n/setthreshold ЧИСЛО — порог напоминания\n/broadcast ТЕКСТ — рассылка пользователям\n/approve ID — одобрить отзыв\n/reject ID — отклонить отзыв")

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
        if not is_admin(m,admin_id): return
        async with SessionLocal() as db:
            b=await db.get(Setting,"supplier_balance"); t=await db.get(Setting,"supplier_threshold")
        await m.answer(f"Баланс поставщика: {b.value if b else 'не задан'}\nПорог: {t.value if t else '1000'}\nОбновляйте вручную после пополнения.")

    return r

async def start_scheduler(bot: Bot, admin_id: int):
    if not admin_id: return
    while True:
        await asyncio.sleep(12*60*60)
        async with SessionLocal() as db:
            b=await db.get(Setting,"supplier_balance")
            t=await db.get(Setting,"supplier_threshold")
            try: low=float(b.value) < float(t.value if t else 1000) if b else True
            except: low=True
        if low:
            try: await bot.send_message(admin_id,"⚠️ <b>OWERPASS STORE</b>\nНапоминание: проверьте и пополните баланс поставщика. Текущий баланс/порог задаются командами /setbalance и /setthreshold.")
            except Exception: pass
