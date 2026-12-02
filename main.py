import asyncio
import os
import datetime
import aiosqlite
from dotenv import load_dotenv
from aiogram import Bot, Dispatcher, F, Router
from aiogram.types import (
    Message, CallbackQuery, InlineKeyboardMarkup, InlineKeyboardButton,
    ReplyKeyboardMarkup, KeyboardButton
)
from aiogram.filters import CommandStart, Command, StateFilter
from aiogram.fsm.state import State, StatesGroup
from aiogram.fsm.context import FSMContext
from aiogram.fsm.storage.memory import MemoryStorage
from aiogram.client.default import DefaultBotProperties

load_dotenv()

# ==================== КОНФИГ ====================
BOT_TOKEN = os.getenv("BOT_TOKEN", "9183403465:AAElLeIe-XluF3XEex0dFVpHy5gxrCYqhjM")
OWNER_ID = int(os.getenv("OWNER_ID", "8694433490"))
DB_PATH = "alfa_shop.db"
SHOP_NAME = "Альфа Шоп | Alfa Shop"

# ==================== БД ====================
async def db_init():
    async with aiosqlite.connect(DB_PATH) as db:
        await db.executescript("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY,
            referrer_id INTEGER,
            balance REAL DEFAULT 0,
            created_at TEXT
        );
        CREATE TABLE IF NOT EXISTS products (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT, description TEXT, price REAL, discount REAL DEFAULT 0,
            photo_id TEXT, category TEXT DEFAULT 'Общее', active INTEGER DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER, product_id INTEGER, amount REAL,
            method TEXT, status TEXT DEFAULT 'pending_payment',
            screenshot_id TEXT,
            delivery_coords TEXT,
            delivery_photo_id TEXT,
            created_at TEXT
        );
        CREATE TABLE IF NOT EXISTS admins (tg_id INTEGER PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
        """)
        for k, v in [
            ("card_enabled", "0"),
            ("crypto_wallet", "ВСТАВЬ_КОШЕЛЁК"),
            ("card_number", "0000 0000 0000 0000"),
            ("ref_percent", "5"),
            ("usd_rate", "41.5"),
            ("show_usd", "1"),
            ("policy_text", "Магазин не запрашивает личные данные. Оплата только крипто/карта. Скриншот используется только для подтверждения оплаты. Координаты выдаются один раз после подтверждения."),
        ]:
            await db.execute("INSERT OR IGNORE INTO settings VALUES (?,?)", (k, v))
        if OWNER_ID > 0:
            await db.execute("INSERT OR IGNORE INTO admins VALUES (?)", (OWNER_ID,))
        await db.commit()

async def get_setting(key: str) -> str:
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT value FROM settings WHERE key=?", (key,)) as cur:
            row = await cur.fetchone()
            return row[0] if row else ""

async def set_setting(key: str, value: str):
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("INSERT OR REPLACE INTO settings VALUES (?,?)", (key, value))
        await db.commit()

async def is_admin(tg_id: int) -> bool:
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT 1 FROM admins WHERE tg_id=?", (tg_id,)) as cur:
            return await cur.fetchone() is not None

async def ensure_user(tg_id: int, referrer_id: int | None = None):
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT id FROM users WHERE id=?", (tg_id,)) as cur:
            row = await cur.fetchone()
        if row is None:
            await db.execute(
                "INSERT INTO users VALUES (?,?,0,?)",
                (tg_id, referrer_id if referrer_id != tg_id else None,
                 datetime.datetime.utcnow().isoformat())
            )
            await db.commit()

async def format_price(uah: float) -> str:
    """Форматирует цену в ₴ и опционально в $."""
    text = f"<b>{uah:.0f} ₴</b>"
    if await get_setting("show_usd") == "1":
        try:
            rate = float(await get_setting("usd_rate"))
            if rate > 0:
                text += f" / ~${uah/rate:.2f}"
        except ValueError:
            pass
    return text

# ==================== КЛАВИАТУРЫ ====================
def main_kb():
    return ReplyKeyboardMarkup(keyboard=[
        [KeyboardButton(text="🛍 Каталог")],
        [KeyboardButton(text="👤 Профиль"), KeyboardButton(text="🎁 Рефералы")],
        [KeyboardButton(text="ℹ️ О магазине")],
    ], resize_keyboard=True)

def admin_kb():
    return ReplyKeyboardMarkup(keyboard=[
        [KeyboardButton(text="📦 Товары"), KeyboardButton(text="💳 Оплаты")],
        [KeyboardButton(text="📊 Статистика"), KeyboardButton(text="⚙️ Настройки")],
        [KeyboardButton(text="👥 Админы"), KeyboardButton(text="⬅️ В меню")],
    ], resize_keyboard=True)

def product_kb(pid: int):
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="💳 Купить", callback_data=f"buy:{pid}")]
    ])

def pay_kb(oid: int):
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="✅ Я оплатил, отправить скрин", callback_data=f"shot:{oid}")],
        [InlineKeyboardButton(text="❌ Отмена", callback_data=f"cancel:{oid}")]
    ])

def admin_order_kb(oid: int):
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="✅ Подтвердить", callback_data=f"aprove:{oid}"),
         InlineKeyboardButton(text="❌ Отклонить", callback_data=f"reject:{oid}")]
    ])

# ==================== FSM ====================
class AddProduct(StatesGroup):
    name = State()
    desc = State()
    category = State()
    price = State()
    discount = State()
    photo = State()

class EditPrice(StatesGroup):
    value = State()

class EditDiscount(StatesGroup):
    value = State()

class Screenshot(StatesGroup):
    waiting = State()

class Delivery(StatesGroup):
    coords = State()
    photo = State()

class SettingsFSM(StatesGroup):
    wallet = State()
    card = State()
    ref = State()
    policy = State()
    usd_rate = State()

class AddAdmin(StatesGroup):
    tg_id = State()

# ==================== РОУТЕР ====================
router = Router()

# ---------- СТАРТ ----------
@router.message(CommandStart())
async def start(m: Message):
    ref = None
    parts = m.text.split()
    if len(parts) > 1 and parts[1].startswith("ref_"):
        try:
            ref = int(parts[1][4:])
        except ValueError:
            ref = None
    await ensure_user(m.from_user.id, ref)

    text = (
        f"👋 Добро пожаловать в <b>{SHOP_NAME}</b>!\n\n"
        "🛍 Удобный каталог\n💳 Оплата крипто/картой\n📦 Выдача координат и фото после подтверждения\n🎁 Реферальная программа\n\n"
        "Выбери раздел ниже."
    )
    await m.answer(text, reply_markup=main_kb(), parse_mode="HTML")

# ---------- КАТАЛОГ ----------
@router.message(F.text == "🛍 Каталог")
async def catalog(m: Message):
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT id, name, price, discount FROM products WHERE active=1") as cur:
            rows = await cur.fetchall()
    if not rows:
        await m.answer("Каталог пуст. Загляни позже.")
        return
    kb = []
    for pid, name, price, disc in rows:
        final = price * (1 - disc / 100) if disc else price
        label = f"{name} — {final:.0f} ₴" + (f" (-{disc:.0f}%)" if disc else "")
        kb.append([InlineKeyboardButton(text=label, callback_data=f"prod:{pid}")])
    await m.answer("🛍 <b>Каталог товаров</b>", reply_markup=InlineKeyboardMarkup(inline_keyboard=kb), parse_mode="HTML")

@router.callback_query(F.data.startswith("prod:"))
async def product_card(c: CallbackQuery):
    pid = int(c.data.split(":")[1])
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT name, description, price, discount, photo_id FROM products WHERE id=?", (pid,)) as cur:
            row = await cur.fetchone()
    if not row:
        await c.answer("Товар не найден", show_alert=True); return
    name, desc, price, disc, photo = row
    final = price * (1 - disc / 100) if disc else price
    txt = f"<b>{name}</b>\n\n{desc}\n\n"
    if disc:
        txt += f"Цена: <s>{price:.0f} ₴</s> {await format_price(final)}"
    else:
        txt += f"Цена: {await format_price(final)}"
    if photo:
        await c.message.answer_photo(photo, caption=txt, reply_markup=product_kb(pid), parse_mode="HTML")
    else:
        await c.message.answer(txt, reply_markup=product_kb(pid), parse_mode="HTML")
    await c.answer()

# ---------- ПОКУПКА ----------
@router.callback_query(F.data.startswith("buy:"))
async def buy(c: CallbackQuery):
    pid = int(c.data.split(":")[1])
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT name, price, discount FROM products WHERE id=? AND active=1", (pid,)) as cur:
            row = await cur.fetchone()
    if not row:
        await c.answer("Товар недоступен", show_alert=True); return
    name, price, disc = row
    amount = price * (1 - disc / 100) if disc else price

    card_on = await get_setting("card_enabled") == "1"
    text = f"🛒 <b>{name}</b>\nСумма к оплате: {await format_price(amount)}\n\n"
    text += f"<b>Крипто-кошелёк:</b>\n<code>{await get_setting('crypto_wallet')}</code>\n"
    if card_on:
        text += f"\n<b>Карта:</b>\n<code>{await get_setting('card_number')}</code>\n"
    text += "\nПосле оплаты нажми кнопку и отправь скриншот."

    async with aiosqlite.connect(DB_PATH) as db:
        cur = await db.execute(
            "INSERT INTO orders (user_id, product_id, amount, method, status, created_at) VALUES (?,?,?,?,?,?)",
            (c.from_user.id, pid, amount, "crypto" if not card_on else "crypto/card",
             "pending_payment", datetime.datetime.utcnow().isoformat())
        )
        oid = cur.lastrowid
        await db.commit()
    await c.message.answer(text, reply_markup=pay_kb(oid), parse_mode="HTML")
    await c.answer()

@router.callback_query(F.data.startswith("cancel:"))
async def cancel_order(c: CallbackQuery):
    oid = int(c.data.split(":")[1])
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("UPDATE orders SET status='cancelled' WHERE id=? AND status='pending_payment'", (oid,))
        await db.commit()
    await c.message.edit_text("❌ Заказ отменён.")
    await c.answer()

@router.callback_query(F.data.startswith("shot:"))
async def ask_shot(c: CallbackQuery, state: FSMContext):
    oid = int(c.data.split(":")[1])
    await state.update_data(order_id=oid)
    await state.set_state(Screenshot.waiting)
    await c.message.answer("📎 Отправь скриншот оплаты одним сообщением (фото).")
    await c.answer()

@router.message(StateFilter(Screenshot.waiting), F.photo)
async def got_shot(m: Message, state: FSMContext):
    data = await state.get_data()
    oid = data.get("order_id")
    file_id = m.photo[-1].file_id
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT user_id, product_id, amount, status FROM orders WHERE id=?", (oid,)) as cur:
            row = await cur.fetchone()
        if not row:
            await m.answer("Заказ не найден"); await state.clear(); return
        user_id, pid, amount, status = row
        if status != "pending_payment":
            await m.answer("Заказ уже обработан."); await state.clear(); return
        await db.execute("UPDATE orders SET status='checking', screenshot_id=? WHERE id=?", (file_id, oid))
        await db.commit()
        async with db.execute("SELECT name FROM products WHERE id=?", (pid,)) as cur:
            pname = (await cur.fetchone())[0]
    await state.clear()
    await m.answer("✅ Скриншот получен. Ожидай подтверждения.")
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT tg_id FROM admins") as cur:
            admins = [r[0] for r in await cur.fetchall()]
    for a in admins:
        try:
            await m.bot.send_photo(a, file_id,
                caption=f"💳 <b>Новая оплата</b>\nЗаказ #{oid}\nТовар: {pname}\nСумма: {amount:.0f} ₴\nКлиент: <code>{user_id}</code>",
                reply_markup=admin_order_kb(oid), parse_mode="HTML")
        except Exception:
            pass

@router.message(StateFilter(Screenshot.waiting))
async def shot_wrong(m: Message):
    await m.answer("Нужно отправить именно фото (скриншот).")

# ---------- ПОДТВЕРЖДЕНИЕ → FSM КООРДИНАТ ----------
@router.callback_query(F.data.startswith("aprove:"))
async def approve_start(c: CallbackQuery, state: FSMContext):
    if not await is_admin(c.from_user.id):
        await c.answer("Нет доступа", show_alert=True); return
    oid = int(c.data.split(":")[1])
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT status FROM orders WHERE id=?", (oid,)) as cur:
            row = await cur.fetchone()
    if not row or row[0] != "checking":
        await c.answer("Заказ уже обработан", show_alert=True); return

    await state.update_data(order_id=oid)
    await state.set_state(Delivery.coords)
    await c.message.answer(f"📍 Заказ #{oid}. Введи <b>координаты выдачи</b> для клиента:", parse_mode="HTML")
    await c.answer()

@router.message(StateFilter(Delivery.coords))
async def delivery_coords(m: Message, state: FSMContext):
    await state.update_data(coords=m.text)
    await state.set_state(Delivery.photo)
    await m.answer("📸 Отправь <b>фото места</b> или напиши <code>нет</code>:", parse_mode="HTML")

@router.message(StateFilter(Delivery.photo))
async def delivery_photo(m: Message, state: FSMContext):
    d = await state.get_data()
    oid = d["order_id"]
    coords = d["coords"]
    photo_id = m.photo[-1].file_id if m.photo else None

    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute(
            "SELECT user_id, product_id, amount, status FROM orders WHERE id=?", (oid,)
        ) as cur:
            row = await cur.fetchone()
        if not row or row[3] != "checking":
            await m.answer("Заказ уже обработан."); await state.clear(); return
        user_id, pid, amount, _ = row

        await db.execute(
            "UPDATE orders SET status='delivered', delivery_coords=?, delivery_photo_id=? WHERE id=?",
            (coords, photo_id, oid)
        )
        await db.commit()
        async with db.execute("SELECT name FROM products WHERE id=?", (pid,)) as cur:
            pname = (await cur.fetchone())[0]
        async with db.execute("SELECT referrer_id FROM users WHERE id=?", (user_id,)) as cur:
            rr = await cur.fetchone()

    ref_percent = float(await get_setting("ref_percent"))
    if rr and rr[0] and ref_percent > 0:
        bonus = amount * ref_percent / 100
        async with aiosqlite.connect(DB_PATH) as db:
            await db.execute("UPDATE users SET balance = balance + ? WHERE id=?", (bonus, rr[0]))
            await db.commit()
        try:
            await m.bot.send_message(rr[0], f"🎁 Тебе начислено {bonus:.0f} ₴ за реферала!")
        except Exception:
            pass

    txt = f"✅ <b>Оплата подтверждена!</b>\n\nТовар: <b>{pname}</b>\n📍 Координаты: <code>{coords}</code>"
    await m.bot.send_message(user_id, txt, parse_mode="HTML")
    if photo_id:
        await m.bot.send_photo(user_id, photo_id, caption="📸 Фото места товара")

    await state.clear()
    await m.answer(f"✅ Заказ #{oid} выдан клиенту.", reply_markup=admin_kb())

@router.callback_query(F.data.startswith("reject:"))
async def reject(c: CallbackQuery):
    if not await is_admin(c.from_user.id):
        await c.answer("Нет доступа", show_alert=True); return
    oid = int(c.data.split(":")[1])
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT user_id FROM orders WHERE id=?", (oid,)) as cur:
            row = await cur.fetchone()
        await db.execute("UPDATE orders SET status='rejected' WHERE id=?", (oid,))
        await db.commit()
    if row:
        try:
            await c.bot.send_message(row[0], "❌ Оплата отклонена. Свяжись с админом если это ошибка.")
        except Exception:
            pass
    await c.message.edit_caption(caption=(c.message.caption or "") + "\n\n❌ ОТКЛОНЕНО")
    await c.answer("Отклонено")

# ---------- ПРОФИЛЬ / РЕФЕРАЛЫ / ПОЛИТИКА ----------
@router.message(F.text == "👤 Профиль")
async def profile(m: Message):
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT balance FROM users WHERE id=?", (m.from_user.id,)) as cur:
            row = await cur.fetchone()
        async with db.execute("SELECT COUNT(*) FROM orders WHERE user_id=? AND status='delivered'", (m.from_user.id,)) as cur:
            orders = (await cur.fetchone())[0]
    bal = row[0] if row else 0
    await m.answer(f"👤 <b>Профиль</b>\n\nID: <code>{m.from_user.id}</code>\nБаланс: <b>{bal:.0f} ₴</b>\nПокупок: {orders}",
                   parse_mode="HTML")

@router.message(F.text == "🎁 Рефералы")
async def refs(m: Message):
    me = await m.bot.me()
    link = f"https://t.me/{me.username}?start=ref_{m.from_user.id}"
    percent = await get_setting("ref_percent")
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT COUNT(*) FROM users WHERE referrer_id=?", (m.from_user.id,)) as cur:
            cnt = (await cur.fetchone())[0]
    await m.answer(
        f"🎁 <b>Реферальная программа</b>\n\nТвоя ссылка:\n<code>{link}</code>\n\n"
        f"Приглашено: <b>{cnt}</b>\nБонус с каждой покупки: <b>{percent}%</b>",
        parse_mode="HTML")

@router.message(F.text == "ℹ️ О магазине")
async def about(m: Message):
    policy = await get_setting("policy_text")
    await m.answer(
        f"ℹ️ <b>{SHOP_NAME}</b>\n\n{policy}\n\n"
        "📌 Гарантии: координаты выдаются после подтверждения оплаты.\n"
        "📌 Поддержка — только через админа.",
        parse_mode="HTML")

# ==================== АДМИН ПАНЕЛЬ ====================
@router.message(Command("admin"))
async def admin_cmd(m: Message):
    if not await is_admin(m.from_user.id):
        await m.answer("⛔ Нет доступа.")
        return
    await m.answer("🛠 <b>Админ-панель</b>", reply_markup=admin_kb(), parse_mode="HTML")

@router.message(F.text == "⬅️ В меню")
async def back_menu(m: Message):
    await m.answer("Главное меню", reply_markup=main_kb())

# ---- ТОВАРЫ ----
@router.message(F.text == "📦 Товары")
async def admin_products(m: Message):
    if not await is_admin(m.from_user.id): return
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT id, name, price, discount, active FROM products") as cur:
            rows = await cur.fetchall()
    kb = [[InlineKeyboardButton(text="➕ Добавить товар", callback_data="addprod")]]
    for pid, name, price, disc, active in rows:
        mark = "✅" if active else "🚫"
        kb.append([InlineKeyboardButton(text=f"{mark} {name} | {price:.0f}₴", callback_data=f"editp:{pid}")])
    await m.answer("📦 <b>Товары</b>", reply_markup=InlineKeyboardMarkup(inline_keyboard=kb), parse_mode="HTML")

@router.callback_query(F.data == "addprod")
async def addprod_start(c: CallbackQuery, state: FSMContext):
    if not await is_admin(c.from_user.id): return
    await state.set_state(AddProduct.name)
    await c.message.answer("1/6. Введи <b>название</b> товара:", parse_mode="HTML")
    await c.answer()

@router.message(StateFilter(AddProduct.name))
async def ap_name(m: Message, state: FSMContext):
    await state.update_data(name=m.text)
    await state.set_state(AddProduct.desc)
    await m.answer("2/6. Введи <b>описание</b>:", parse_mode="HTML")

@router.message(StateFilter(AddProduct.desc))
async def ap_desc(m: Message, state: FSMContext):
    await state.update_data(desc=m.text)
    await state.set_state(AddProduct.category)
    await m.answer("3/6. Введи <b>категорию</b> (например: Электроника):", parse_mode="HTML")

@router.message(StateFilter(AddProduct.category))
async def ap_cat(m: Message, state: FSMContext):
    await state.update_data(category=m.text)
    await state.set_state(AddProduct.price)
    await m.answer("4/6. Введи <b>цену в грн</b> (число):", parse_mode="HTML")

@router.message(StateFilter(AddProduct.price))
async def ap_price(m: Message, state: FSMContext):
    try:
        price = float(m.text.replace(",", "."))
    except ValueError:
        await m.answer("Введи число."); return
    await state.update_data(price=price)
    await state.set_state(AddProduct.discount)
    await m.answer("5/6. Введи <b>скидку в %</b> (0 если нет):", parse_mode="HTML")

@router.message(StateFilter(AddProduct.discount))
async def ap_disc(m: Message, state: FSMContext):
    try:
        disc = float(m.text.replace(",", "."))
    except ValueError:
        await m.answer("Введи число."); return
    await state.update_data(discount=disc)
    await state.set_state(AddProduct.photo)
    await m.answer("6/6. Отправь <b>фото товара</b> для каталога или напиши <code>нет</code>:", parse_mode="HTML")

@router.message(StateFilter(AddProduct.photo))
async def ap_photo(m: Message, state: FSMContext):
    if m.photo:
        await state.update_data(photo=m.photo[-1].file_id)
    else:
        await state.update_data(photo=None)
    d = await state.get_data()
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute(
            "INSERT INTO products (name, description, price, discount, photo_id, category, active) VALUES (?,?,?,?,?,?,1)",
            (d["name"], d["desc"], d["price"], d["discount"], d.get("photo"), d["category"])
        )
        await db.commit()
    await state.clear()
    await m.answer("✅ Товар добавлен.", reply_markup=admin_kb())

@router.callback_query(F.data.startswith("editp:"))
async def editp(c: CallbackQuery):
    if not await is_admin(c.from_user.id): return
    pid = int(c.data.split(":")[1])
    kb = InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="✏️ Изменить цену", callback_data=f"pp:{pid}")],
        [InlineKeyboardButton(text="🏷 Изменить скидку", callback_data=f"pd:{pid}")],
        [InlineKeyboardButton(text="🔄 Скрыть/Показать", callback_data=f"pt:{pid}")],
        [InlineKeyboardButton(text="🗑 Удалить", callback_data=f"pdel:{pid}")],
    ])
    await c.message.answer(f"Товар #{pid}. Действия:", reply_markup=kb)
    await c.answer()

@router.callback_query(F.data.startswith("pp:"))
async def price_edit(c: CallbackQuery, state: FSMContext):
    await state.update_data(pid=int(c.data.split(":")[1]))
    await state.set_state(EditPrice.value)
    await c.message.answer("Введи новую цену в грн:")
    await c.answer()

@router.message(StateFilter(EditPrice.value))
async def price_save(m: Message, state: FSMContext):
    d = await state.get_data()
    try:
        v = float(m.text.replace(",", "."))
    except ValueError:
        await m.answer("Число."); return
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("UPDATE products SET price=? WHERE id=?", (v, d["pid"]))
        await db.commit()
    await state.clear()
    await m.answer(f"✅ Цена обновлена: {v:.0f} ₴")

@router.callback_query(F.data.startswith("pd:"))
async def disc_edit(c: CallbackQuery, state: FSMContext):
    await state.update_data(pid=int(c.data.split(":")[1]))
    await state.set_state(EditDiscount.value)
    await c.message.answer("Введи скидку в % (0 = отключить):")
    await c.answer()

@router.message(StateFilter(EditDiscount.value))
async def disc_save(m: Message, state: FSMContext):
    d = await state.get_data()
    try:
        v = float(m.text.replace(",", "."))
    except ValueError:
        await m.answer("Число."); return
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("UPDATE products SET discount=? WHERE id=?", (v, d["pid"]))
        await db.commit()
    await state.clear()
    await m.answer(f"✅ Скидка: {v:.0f}%")

@router.callback_query(F.data.startswith("pt:"))
async def toggle(c: CallbackQuery):
    pid = int(c.data.split(":")[1])
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("UPDATE products SET active = 1 - active WHERE id=?", (pid,))
        await db.commit()
    await c.answer("Статус изменён")

@router.callback_query(F.data.startswith("pdel:"))
async def pdel(c: CallbackQuery):
    pid = int(c.data.split(":")[1])
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("DELETE FROM products WHERE id=?", (pid,))
        await db.commit()
    await c.answer("Удалено")

# ---- ОПЛАТЫ ----
@router.message(F.text == "💳 Оплаты")
async def admin_orders(m: Message):
    if not await is_admin(m.from_user.id): return
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT id, user_id, amount, product_id, screenshot_id FROM orders WHERE status='checking'") as cur:
            rows = await cur.fetchall()
    if not rows:
        await m.answer("Нет заказов на проверке."); return
    for oid, uid, amount, pid, shot in rows:
        async with aiosqlite.connect(DB_PATH) as db:
            async with db.execute("SELECT name FROM products WHERE id=?", (pid,)) as cur:
                pname = (await cur.fetchone())[0]
        caption = f"Заказ #{oid}\nТовар: {pname}\nСумма: {amount:.0f} ₴\nКлиент: <code>{uid}</code>"
        if shot:
            await m.answer_photo(shot, caption=caption, reply_markup=admin_order_kb(oid), parse_mode="HTML")
        else:
            await m.answer(caption, reply_markup=admin_order_kb(oid), parse_mode="HTML")

# ---- СТАТИСТИКА ----
@router.message(F.text == "📊 Статистика")
async def stats(m: Message):
    if not await is_admin(m.from_user.id): return
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT COUNT(*) FROM users") as cur: users = (await cur.fetchone())[0]
        async with db.execute("SELECT COUNT(*) FROM orders WHERE status='delivered'") as cur: orders = (await cur.fetchone())[0]
        async with db.execute("SELECT COALESCE(SUM(amount),0) FROM orders WHERE status='delivered'") as cur: rev = (await cur.fetchone())[0]
        async with db.execute("SELECT COUNT(*) FROM orders WHERE status='checking'") as cur: pend = (await cur.fetchone())[0]
    await m.answer(
        f"📊 <b>Статистика</b>\n\n"
        f"👥 Пользователей: <b>{users}</b>\n"
        f"📦 Выполнено заказов: <b>{orders}</b>\n"
        f"💰 Выручка: <b>{rev:.0f} ₴</b>\n"
        f"⏳ На проверке: <b>{pend}</b>",
        parse_mode="HTML")

# ---- НАСТРОЙКИ ----
@router.message(F.text == "⚙️ Настройки")
async def settings_menu(m: Message):
    if not await is_admin(m.from_user.id): return
    card = await get_setting("card_enabled")
    usd = await get_setting("show_usd")
    kb = InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text=f"💳 Карта: {'ВКЛ' if card=='1' else 'ВЫКЛ'}", callback_data="toggle_card")],
        [InlineKeyboardButton(text=f"💵 Показ USD: {'ВКЛ' if usd=='1' else 'ВЫКЛ'}", callback_data="toggle_usd")],
        [InlineKeyboardButton(text="🔑 Крипто-кошелёк", callback_data="set_wallet")],
        [InlineKeyboardButton(text="💳 Номер карты", callback_data="set_card")],
        [InlineKeyboardButton(text="🎁 % рефералам", callback_data="set_ref")],
        [InlineKeyboardButton(text="💱 Курс USD", callback_data="set_usd_rate")],
        [InlineKeyboardButton(text="📜 Политика", callback_data="set_policy")],
    ])
    await m.answer("⚙️ <b>Настройки</b>", reply_markup=kb, parse_mode="HTML")

@router.callback_query(F.data == "toggle_card")
async def toggle_card(c: CallbackQuery):
    if not await is_admin(c.from_user.id): return
    cur = await get_setting("card_enabled")
    await set_setting("card_enabled", "0" if cur == "1" else "1")
    await settings_menu(c.message)
    await c.answer("Изменено")

@router.callback_query(F.data == "toggle_usd")
async def toggle_usd(c: CallbackQuery):
    if not await is_admin(c.from_user.id): return
    cur = await get_setting("show_usd")
    await set_setting("show_usd", "0" if cur == "1" else "1")
    await settings_menu(c.message)
    await c.answer("Изменено")

@router.callback_query(F.data == "set_wallet")
async def set_wallet_start(c: CallbackQuery, state: FSMContext):
    await state.set_state(SettingsFSM.wallet)
    await c.message.answer("Введи адрес крипто-кошелька:")
    await c.answer()

@router.message(StateFilter(SettingsFSM.wallet))
async def set_wallet_save(m: Message, state: FSMContext):
    await set_setting("crypto_wallet", m.text)
    await state.clear()
    await m.answer("✅ Кошелёк обновлён", reply_markup=admin_kb())

@router.callback_query(F.data == "set_card")
async def set_card_start(c: CallbackQuery, state: FSMContext):
    await state.set_state(SettingsFSM.card)
    await c.message.answer("Введи номер карты:")
    await c.answer()

@router.message(StateFilter(SettingsFSM.card))
async def set_card_save(m: Message, state: FSMContext):
    await set_setting("card_number", m.text)
    await state.clear()
    await m.answer("✅ Карта обновлена", reply_markup=admin_kb())

@router.callback_query(F.data == "set_ref")
async def set_ref_start(c: CallbackQuery, state: FSMContext):
    await state.set_state(SettingsFSM.ref)
    await c.message.answer("Введи % рефералам (например 5):")
    await c.answer()

@router.message(StateFilter(SettingsFSM.ref))
async def set_ref_save(m: Message, state: FSMContext):
    try:
        float(m.text.replace(",", "."))
    except ValueError:
        await m.answer("Число."); return
    await set_setting("ref_percent", m.text.replace(",", "."))
    await state.clear()
    await m.answer("✅ % обновлён", reply_markup=admin_kb())

@router.callback_query(F.data == "set_usd_rate")
async def set_usd_start(c: CallbackQuery, state: FSMContext):
    await state.set_state(SettingsFSM.usd_rate)
    await c.message.answer("Введи курс грн за 1 USD (например 41.5):")
    await c.answer()

@router.message(StateFilter(SettingsFSM.usd_rate))
async def set_usd_save(m: Message, state: FSMContext):
    try:
        float(m.text.replace(",", "."))
    except ValueError:
        await m.answer("Число."); return
    await set_setting("usd_rate", m.text.replace(",", "."))
    await state.clear()
    await m.answer("✅ Курс обновлён", reply_markup=admin_kb())

@router.callback_query(F.data == "set_policy")
async def set_policy_start(c: CallbackQuery, state: FSMContext):
    await state.set_state(SettingsFSM.policy)
    await c.message.answer("Введи текст политики:")
    await c.answer()

@router.message(StateFilter(SettingsFSM.policy))
async def set_policy_save(m: Message, state: FSMContext):
    await set_setting("policy_text", m.text)
    await state.clear()
    await m.answer("✅ Политика обновлена", reply_markup=admin_kb())

# ---- АДМИНЫ ----
@router.message(F.text == "👥 Админы")
async def admins_menu(m: Message):
    if not await is_admin(m.from_user.id): return
    kb = InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="➕ Добавить админа", callback_data="add_admin")],
        [InlineKeyboardButton(text="📋 Список", callback_data="list_admins")],
    ])
    await m.answer("👥 <b>Админы</b>", reply_markup=kb, parse_mode="HTML")

@router.callback_query(F.data == "add_admin")
async def add_admin_start(c: CallbackQuery, state: FSMContext):
    await state.set_state(AddAdmin.tg_id)
    await c.message.answer("Введи Telegram ID нового админа:")
    await c.answer()

@router.message(StateFilter(AddAdmin.tg_id))
async def add_admin_save(m: Message, state: FSMContext):
    try:
        uid = int(m.text)
    except ValueError:
        await m.answer("ID — это число."); return
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("INSERT OR IGNORE INTO admins VALUES (?)", (uid,))
        await db.commit()
    await state.clear()
    await m.answer(f"✅ {uid} теперь админ", reply_markup=admin_kb())

@router.callback_query(F.data == "list_admins")
async def list_admins(c: CallbackQuery):
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT tg_id FROM admins") as cur:
            ids = [r[0] for r in await cur.fetchall()]
    await c.message.answer("Админы:\n" + "\n".join(f"<code>{i}</code>" for i in ids), parse_mode="HTML")
    await c.answer()

# ==================== ЗАПУСК ====================
async def main():
    await db_init()
    bot = Bot(BOT_TOKEN, default=DefaultBotProperties(parse_mode="HTML"))
    dp = Dispatcher(storage=MemoryStorage())
    dp.include_router(router)
    print("Бот запущен")
    await dp.start_polling(bot)

if __name__ == "__main__":
    asyncio.run(main())
