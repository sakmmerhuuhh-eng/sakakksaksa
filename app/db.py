import aiosqlite
from pathlib import Path
from app.config import config
from app.data import CATEGORIES

async def init_db():
    Path(config.database_path).parent.mkdir(parents=True, exist_ok=True)
    async with aiosqlite.connect(config.database_path) as db:
        await db.execute("""CREATE TABLE IF NOT EXISTS sources (
            id INTEGER PRIMARY KEY AUTOINCREMENT, peer TEXT UNIQUE NOT NULL, enabled INTEGER DEFAULT 1)""")
        await db.execute("""CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY, value TEXT NOT NULL)""")
        await db.execute("""CREATE TABLE IF NOT EXISTS orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT, message_id INTEGER,
            text TEXT, category TEXT, country TEXT, link TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(source, message_id))""")
        for key in CATEGORIES:
            await db.execute("INSERT OR IGNORE INTO settings(key,value) VALUES(?, '1')", (f"cat_{key}",))
        await db.execute("INSERT OR IGNORE INTO settings(key,value) VALUES('min_budget','any')")
        await db.commit()

async def get_sources():
    async with aiosqlite.connect(config.database_path) as db:
        cur = await db.execute("SELECT peer,enabled FROM sources ORDER BY peer")
        return await cur.fetchall()

async def add_source(peer):
    async with aiosqlite.connect(config.database_path) as db:
        await db.execute("INSERT OR IGNORE INTO sources(peer) VALUES(?)", (peer,))
        await db.commit()

async def remove_source(peer):
    async with aiosqlite.connect(config.database_path) as db:
        await db.execute("DELETE FROM sources WHERE peer=?", (peer,))
        await db.commit()

async def get_setting(key, default=""):
    async with aiosqlite.connect(config.database_path) as db:
        cur = await db.execute("SELECT value FROM settings WHERE key=?", (key,))
        row = await cur.fetchone()
        return row[0] if row else default

async def set_setting(key, value):
    async with aiosqlite.connect(config.database_path) as db:
        await db.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, str(value)))
        await db.commit()

async def save_order(source, message_id, text, category, country, link):
    async with aiosqlite.connect(config.database_path) as db:
        try:
            await db.execute("INSERT INTO orders(source,message_id,text,category,country,link) VALUES(?,?,?,?,?,?)",
                             (source, message_id, text, category, country, link))
            await db.commit()
            return True
        except aiosqlite.IntegrityError:
            return False

async def recent_orders(limit=20):
    async with aiosqlite.connect(config.database_path) as db:
        cur = await db.execute("SELECT created_at,category,country,source,text,link FROM orders ORDER BY id DESC LIMIT ?", (limit,))
        return await cur.fetchall()
