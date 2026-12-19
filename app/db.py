import os
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import (BigInteger, Boolean, DateTime, Float, Integer, String, Text,
                        inspect, select, text, update)
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite+aiosqlite:///./owerpass.db")
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql+asyncpg://", 1)
elif DATABASE_URL.startswith("postgresql://"):
    DATABASE_URL = DATABASE_URL.replace("postgresql://", "postgresql+asyncpg://", 1)

engine = create_async_engine(DATABASE_URL, pool_pre_ping=True)
SessionLocal = async_sessionmaker(engine, expire_on_commit=False)


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Base(DeclarativeBase):
    pass


class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    category: Mapped[str] = mapped_column(String(80), default="Цифровые товары")
    country: Mapped[str] = mapped_column(String(60), default="—")
    price: Mapped[float] = mapped_column(Float, default=0)
    description: Mapped[str] = mapped_column(Text, default="")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    # --- автозакупка LZT ---
    source: Mapped[str] = mapped_column(String(16), default="manual")  # manual | lzt
    lzt_item_id: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True, index=True)
    rule_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    cost: Mapped[float] = mapped_column(Float, default=0)          # закупка, в валюте магазина
    in_stock: Mapped[bool] = mapped_column(Boolean, default=True)  # лот ещё есть на LZT
    reserved: Mapped[bool] = mapped_column(Boolean, default=False)  # идёт покупка
    sold: Mapped[bool] = mapped_column(Boolean, default=False)
    lzt_category: Mapped[str] = mapped_column(String(40), default="")
    details: Mapped[str] = mapped_column(Text, default="")
    last_seen: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)


class Review(Base):
    __tablename__ = "reviews"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, default=0)
    name: Mapped[str] = mapped_column(String(80))
    text: Mapped[str] = mapped_column(Text)
    rating: Mapped[int] = mapped_column(Integer, default=5)
    approved: Mapped[bool] = mapped_column(Boolean, default=False)
    posted: Mapped[bool] = mapped_column(Boolean, default=False)


class Setting(Base):
    __tablename__ = "settings"
    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    value: Mapped[str] = mapped_column(Text, default="")


class User(Base):
    __tablename__ = "users"
    user_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    username: Mapped[str] = mapped_column(String(80), default="")
    first_name: Mapped[str] = mapped_column(String(80), default="")
    balance: Mapped[float] = mapped_column(Float, default=0)  # legacy display mirror; canonical value is balance_cents
    balance_cents: Mapped[int] = mapped_column(BigInteger, default=0)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    # Устаревшие поля старого кошелька аркады; текущая аркада использует balance_cents.
    play_cents: Mapped[int] = mapped_column(BigInteger, default=0)
    play_init: Mapped[bool] = mapped_column(Boolean, default=False)
    play_bonus_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)


class LztRule(Base):
    """Правило автоподгрузки: какие аккаунты брать с LZT и как их показывать."""
    __tablename__ = "lzt_rules"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80))            # показывается как категория
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    category: Mapped[str] = mapped_column(String(40), default="telegram")  # раздел на LZT
    params: Mapped[str] = mapped_column(Text, default="{}")  # JSON с фильтрами поиска LZT
    margin: Mapped[Optional[float]] = mapped_column(Float, nullable=True)  # None = общая наценка
    max_items: Mapped[int] = mapped_column(Integer, default=40)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)


class Order(Base):
    __tablename__ = "orders"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    product_id: Mapped[int] = mapped_column(Integer, default=0)
    product_name: Mapped[str] = mapped_column(String(160), default="")
    lzt_item_id: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    lzt_category: Mapped[str] = mapped_column(String(40), default="")
    price: Mapped[float] = mapped_column(Float, default=0)   # списано с покупателя
    cost: Mapped[float] = mapped_column(Float, default=0)    # реально заплачено на LZT
    status: Mapped[str] = mapped_column(String(16), default="processing")
    # processing | delivered | refunded | review
    delivery: Mapped[str] = mapped_column(Text, default="")
    error: Mapped[str] = mapped_column(Text, default="")
    # последний выданный код входа: для админки и восстановления после рестарта
    last_code: Mapped[str] = mapped_column(String(16), default="")
    code_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    updated_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)


class TopUp(Base):
    __tablename__ = "topups"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    amount: Mapped[float] = mapped_column(Float, default=0)
    provider: Mapped[str] = mapped_column(String(20), default="cryptobot")
    invoice_id: Mapped[str] = mapped_column(String(40), default="")
    pay_url: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(16), default="pending")  # pending | paid | expired
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)


class ArcadeRound(Base):
    """Раунд аркады; суммы хранятся в копейках основного баланса магазина."""
    __tablename__ = "arcade_rounds"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    game: Mapped[str] = mapped_column(String(16))
    state: Mapped[str] = mapped_column(String(10), default="active", index=True)  # active | done
    bet: Mapped[int] = mapped_column(BigInteger)
    payout: Mapped[int] = mapped_column(BigInteger, default=0)
    multiplier: Mapped[int] = mapped_column(Integer, default=0)   # bps, 10000 = 1.00x
    data: Mapped[str] = mapped_column(Text, default="{}")
    seed: Mapped[str] = mapped_column(String(128))
    seed_hash: Mapped[str] = mapped_column(String(64))
    client_seed: Mapped[str] = mapped_column(String(64), default="")
    nonce: Mapped[int] = mapped_column(BigInteger, default=0)
    request_id: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True, index=True)
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)


class UserGift(Base):
    """Игровой коллекционный предмет с изображением подарка Telegram. Не является NFT."""
    __tablename__ = "user_gifts"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    gift_key: Mapped[str] = mapped_column(String(24), index=True)
    price: Mapped[int] = mapped_column(BigInteger)
    state: Mapped[str] = mapped_column(String(8), default="owned", index=True)  # owned | burned
    num: Mapped[int] = mapped_column(Integer, default=0)
    gift_name: Mapped[str] = mapped_column(String(160), default="")
    sticker_file_id: Mapped[str] = mapped_column(Text, default="")
    sticker_animated: Mapped[bool] = mapped_column(Boolean, default=False)
    rarity: Mapped[str] = mapped_column(String(16), default="common")
    equipped_slot: Mapped[int] = mapped_column(Integer, default=-1)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)


class GiftAction(Base):
    """Идемпотентный журнал покупки/апгрейда игровых подарков."""
    __tablename__ = "gift_actions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    request_id: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    action: Mapped[str] = mapped_column(String(16))
    details: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)


class CasinoBet(Base):
    __tablename__ = "casino_bets"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    game: Mapped[str] = mapped_column(String(24))
    bet: Mapped[int] = mapped_column(BigInteger)             # копейки
    multiplier: Mapped[int] = mapped_column(Integer)          # basis points: 10000 = 1.00x
    payout: Mapped[int] = mapped_column(BigInteger)           # копейки
    seed: Mapped[str] = mapped_column(String(128))
    seed_hash: Mapped[str] = mapped_column(String(64), index=True)
    client_seed: Mapped[str] = mapped_column(String(64), default="")
    nonce: Mapped[int] = mapped_column(BigInteger, default=0)
    callback_id: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    details: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True, index=True)


class CasinoBalanceLog(Base):
    __tablename__ = "casino_balance_logs"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    admin_id: Mapped[int] = mapped_column(BigInteger)
    delta: Mapped[int] = mapped_column(BigInteger)             # копейки
    balance_after: Mapped[int] = mapped_column(BigInteger)     # копейки
    reason: Mapped[str] = mapped_column(String(250), default="")
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)


class PromoCode(Base):
    __tablename__ = "promo_codes"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    code: Mapped[str] = mapped_column(String(40), unique=True, index=True)
    discount_percent: Mapped[float] = mapped_column(Float, default=0)
    max_uses: Mapped[int] = mapped_column(Integer, default=0)  # 0 = unlimited
    uses: Mapped[int] = mapped_column(Integer, default=0)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)


# ---------- настройки ----------
async def get_setting(db, key: str, default: str = "") -> str:
    s = await db.get(Setting, key)
    return s.value if s and s.value != "" else default


async def get_float(db, key: str, default: float) -> float:
    try:
        return float(await get_setting(db, key, str(default)))
    except ValueError:
        return default


async def set_setting(db, key: str, value) -> None:
    s = await db.get(Setting, key)
    if s:
        s.value = str(value)
    else:
        db.add(Setting(key=key, value=str(value)))


# ---------- коды входа ----------
async def save_order_code(order_id: int, code: str) -> None:
    """Фиксируем выданный код: переживает рестарт и виден в админке."""
    async with SessionLocal() as db:
        await db.execute(update(Order).where(Order.id == order_id)
                         .values(last_code=code, code_at=utcnow()))
        await db.commit()


async def clear_order_code(order_id: int) -> None:
    async with SessionLocal() as db:
        await db.execute(update(Order).where(Order.id == order_id)
                         .values(last_code="", code_at=None))
        await db.commit()


# ---------- миграция: добавляем новые колонки в уже существующие таблицы ----------
def _add_missing_columns(sync_conn):
    insp = inspect(sync_conn)
    for table in Base.metadata.sorted_tables:
        if not insp.has_table(table.name):
            continue
        existing = {c["name"] for c in insp.get_columns(table.name)}
        for col in table.columns:
            if col.name in existing:
                continue
            ctype = col.type.compile(dialect=sync_conn.dialect)
            sync_conn.execute(text(f'ALTER TABLE "{table.name}" ADD COLUMN "{col.name}" {ctype}'))
            default = col.default.arg if col.default is not None and col.default.is_scalar else None
            if default is not None:
                sync_conn.execute(
                    text(f'UPDATE "{table.name}" SET "{col.name}" = :v WHERE "{col.name}" IS NULL'),
                    {"v": default},
                )


async def init_db():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.run_sync(_add_missing_columns)
        # One-time compatibility backfill for existing accounts; future balance mutations use integer cents.
        await conn.execute(text("UPDATE users SET balance_cents = 0 WHERE balance_cents IS NULL"))
        await conn.execute(text("UPDATE users SET balance_cents = CAST(ROUND(balance * 100) AS BIGINT) WHERE balance_cents = 0 AND balance > 0"))
        # Устаревшие локальные сувениры без Telegram sticker media больше не показываем.
        await conn.execute(text("UPDATE user_gifts SET state = 'burned' WHERE sticker_file_id IS NULL OR sticker_file_id = ''"))
    async with SessionLocal() as db:
        # Заказы, которые были «в процессе» при перезапуске, переводим на ручную проверку:
        # неизвестно, успела ли пройти покупка на LZT.
        await db.execute(update(Order).where(Order.status == "processing").values(status="review"))
        await db.execute(update(Product).where(Product.reserved == True, Product.source == "lzt")  # noqa: E712
                         .values(reserved=False))
        # демо-товаров больше нет: каталог наполняется из LZT
        await db.commit()
