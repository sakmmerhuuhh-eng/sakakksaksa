import os
from dataclasses import dataclass
from dotenv import load_dotenv

load_dotenv()

@dataclass
class Config:
    bot_token: str = os.getenv("BOT_TOKEN", "")
    api_id: int = int(os.getenv("TELEGRAM_API_ID", "0"))
    api_hash: str = os.getenv("TELEGRAM_API_HASH", "")
    owner_id: int = int(os.getenv("OWNER_TELEGRAM_ID", "0"))
    session_name: str = os.getenv("SESSION_NAME", "data/hunter_user")
    database_path: str = os.getenv("DATABASE_PATH", "data/hunter.db")
    scan_interval: int = int(os.getenv("SCAN_INTERVAL_SECONDS", "45"))

config = Config()
