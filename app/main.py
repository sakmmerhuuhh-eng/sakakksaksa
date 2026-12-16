import os, asyncio, logging
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, HTTPException, Header
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from aiogram import Bot, Dispatcher, F
from aiogram.types import Message, WebAppInfo, KeyboardButton, ReplyKeyboardMarkup
from aiogram.filters import Command
from aiogram.enums import ParseMode
from aiogram.client.default import DefaultBotProperties
from aiogram.exceptions import TelegramBadRequest
from sqlalchemy import select
from .db import init_db, SessionLocal, Product, Review, Setting, User
from .security import verify_webapp_init_data
from .bot import make_router, start_scheduler

logging.basicConfig(level=logging.INFO)
TOKEN = os.getenv("BOT_TOKEN", "")
ADMIN_ID = int(os.getenv("ADMIN_ID", "0"))
CHANNEL_ID = os.getenv("CHANNEL_ID", "@owerpass_store")
REVIEWS_CHAT_ID = os.getenv("REVIEWS_CHAT_ID", "@owerpass_repa")
WEBAPP_URL = os.getenv("WEBAPP_URL", "")
WEBAPP_AUTH_REQUIRED = os.getenv("WEBAPP_AUTH_REQUIRED", "true").lower() == "true"

bot = Bot(TOKEN, default=DefaultBotProperties(parse_mode=ParseMode.HTML)) if TOKEN else None
dp = Dispatcher()

@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    if bot:
        dp.include_router(make_router(bot, ADMIN_ID, CHANNEL_ID, REVIEWS_CHAT_ID))
        asyncio.create_task(dp.start_polling(bot))
        asyncio.create_task(start_scheduler(bot, ADMIN_ID))
    yield
    if bot:
        await bot.session.close()

app = FastAPI(title="Owerpass Store", lifespan=lifespan)
app.mount("/static", StaticFiles(directory="app/static"), name="static")

@app.get("/")
async def index():
    return FileResponse("app/static/index.html")

@app.get("/api/catalog")
async def catalog():
    async with SessionLocal() as db:
        rows = (await db.execute(select(Product).where(Product.active == True).order_by(Product.category, Product.country))).scalars().all()
        return [{"id":p.id,"name":p.name,"category":p.category,"country":p.country,"price":p.price,"description":p.description} for p in rows]

@app.get("/api/config")
async def config():
    return {"store":"OWERPASS STORE","currency":os.getenv("CURRENCY","₴"),"reviews_url":"https://t.me/owerpass_repa"}

@app.post("/api/reviews")
async def create_review(request: Request):
    data = await request.json()
    init_data = request.headers.get("X-Telegram-Init-Data", "")
    if WEBAPP_AUTH_REQUIRED and not verify_webapp_init_data(init_data, TOKEN):
        raise HTTPException(401, "Откройте магазин через Telegram-бота.")
    text = str(data.get("text","")).strip()
    rating = int(data.get("rating",5))
    if not text or len(text) > 800 or rating not in range(1,6):
        raise HTTPException(400, "Проверьте текст и оценку.")
    user_id = 0
    name = "Покупатель"
    if init_data:
        from urllib.parse import parse_qs
        import json
        try:
            q = parse_qs(init_data)
            u = json.loads(q.get("user", ["{}"])[0])
            user_id = int(u.get("id",0))
            name = (u.get("first_name") or "Покупатель")[:60]
        except Exception:
            pass
    async with SessionLocal() as db:
        r = Review(user_id=user_id, name=name, text=text, rating=rating, approved=False)
        db.add(r); await db.commit()
        return {"ok":True,"message":"Отзыв отправлен на модерацию."}


ADMIN_SECRET = os.getenv("ADMIN_SECRET", "")

def require_admin(secret: str):
    if not ADMIN_SECRET or secret != ADMIN_SECRET:
        raise HTTPException(403, "Доступ запрещён")

@app.get("/admin")
async def admin_page():
    return FileResponse("app/static/admin.html")

@app.get("/api/admin/products")
async def admin_products(x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    async with SessionLocal() as db:
        rows=(await db.execute(select(Product).order_by(Product.id.desc()))).scalars().all()
        return [{"id":p.id,"name":p.name,"category":p.category,"country":p.country,"price":p.price,"description":p.description,"active":p.active} for p in rows]

@app.post("/api/admin/products")
async def save_product(request: Request, x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    d=await request.json()
    async with SessionLocal() as db:
        pid=d.get("id")
        obj=await db.get(Product,int(pid)) if pid else Product(name="")
        obj.name=str(d.get("name","")).strip()[:120]
        if not obj.name: raise HTTPException(400,"Укажите название")
        obj.category=str(d.get("category","Цифровые товары"))[:40]
        obj.country=str(d.get("country","—"))[:60]
        obj.price=max(0,float(d.get("price",0)))
        obj.description=str(d.get("description",""))[:2000]
        obj.active=bool(d.get("active",True))
        db.add(obj); await db.commit()
        return {"ok":True,"id":obj.id}

@app.delete("/api/admin/products/{product_id}")
async def delete_product(product_id: int, x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    async with SessionLocal() as db:
        obj=await db.get(Product,product_id)
        if obj: await db.delete(obj); await db.commit()
    return {"ok":True}

@app.get("/api/admin/settings")
async def admin_settings(x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    async with SessionLocal() as db:
        rows=(await db.execute(select(Setting))).scalars().all()
        return {x.key:x.value for x in rows}

@app.post("/api/admin/settings")
async def save_settings(request: Request, x_admin_secret: str = Header(default="")):
    require_admin(x_admin_secret)
    d=await request.json()
    async with SessionLocal() as db:
        for key,value in d.items():
            if key not in {"margin_percent","supplier_balance","supplier_threshold","pay_uk_card","pay_cryptobot","pay_xrocket","pay_stars"}: continue
            obj=await db.get(Setting,key)
            if not obj: db.add(Setting(key=key,value=str(value)))
            else: obj.value=str(value)
        await db.commit()
    return {"ok":True}

@app.get("/health")
async def health():
    return {"ok": True}
