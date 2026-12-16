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
