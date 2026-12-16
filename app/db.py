import os
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from sqlalchemy import String, Integer, Float, Boolean, Text, BigInteger

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite+aiosqlite:///./owerpass.db")
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://","postgresql+asyncpg://",1)
elif DATABASE_URL.startswith("postgresql://"):
    DATABASE_URL = DATABASE_URL.replace("postgresql://","postgresql+asyncpg://",1)

engine = create_async_engine(DATABASE_URL, pool_pre_ping=True)
SessionLocal = async_sessionmaker(engine, expire_on_commit=False)

class Base(DeclarativeBase): pass

class Product(Base):
    __tablename__="products"
    id: Mapped[int]=mapped_column(Integer, primary_key=True)
    name: Mapped[str]=mapped_column(String(120))
    category: Mapped[str]=mapped_column(String(40), default="Цифровые товары")
    country: Mapped[str]=mapped_column(String(60), default="—")
    price: Mapped[float]=mapped_column(Float, default=0)
    description: Mapped[str]=mapped_column(Text, default="")
    active: Mapped[bool]=mapped_column(Boolean, default=True)

class Review(Base):
    __tablename__="reviews"
    id: Mapped[int]=mapped_column(Integer, primary_key=True)
    user_id: Mapped[int]=mapped_column(BigInteger, default=0)
    name: Mapped[str]=mapped_column(String(80))
    text: Mapped[str]=mapped_column(Text)
    rating: Mapped[int]=mapped_column(Integer, default=5)
    approved: Mapped[bool]=mapped_column(Boolean, default=False)
    posted: Mapped[bool]=mapped_column(Boolean, default=False)

class Setting(Base):
    __tablename__="settings"
    key: Mapped[str]=mapped_column(String(80), primary_key=True)
    value: Mapped[str]=mapped_column(Text, default="")

class User(Base):
    __tablename__="users"
    user_id: Mapped[int]=mapped_column(BigInteger, primary_key=True)
    username: Mapped[str]=mapped_column(String(80), default="")
    first_name: Mapped[str]=mapped_column(String(80), default="")

async def init_db():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with SessionLocal() as db:
        from sqlalchemy import select
        count=(await db.execute(select(Product))).scalars().first()
        if not count:
            db.add_all([
                Product(name="Демо-товар",category="Виртуальные",country="Украина",price=100,description="Пример карточки. Замените товар через админ-панель."),
                Product(name="Премиум-пакет",category="Физические",country="Международные",price=250,description="Демонстрационная позиция каталога.")
            ])
            await db.commit()
