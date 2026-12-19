import os


def _bool(v: str) -> bool:
    return str(v).strip().lower() in ("1", "true", "yes", "on")


TOKEN = os.getenv("BOT_TOKEN", "")
ADMIN_ID = int(os.getenv("ADMIN_ID", "0") or 0)
CHANNEL_ID = os.getenv("CHANNEL_ID", "@owerpass_store")
REVIEWS_CHAT_ID = os.getenv("REVIEWS_CHAT_ID", "@owerpass_repa")
WEBAPP_URL = os.getenv("WEBAPP_URL", "")
WEBAPP_AUTH_REQUIRED = _bool(os.getenv("WEBAPP_AUTH_REQUIRED", "true"))
ADMIN_SECRET = os.getenv("ADMIN_SECRET", "")
SEASONAL = os.getenv("SEASONAL", "winter").strip().lower()

CURRENCY = os.getenv("CURRENCY", "₴")
_ISO = {"₴": "UAH", "$": "USD", "€": "EUR", "₽": "RUB", "₸": "KZT"}
CURRENCY_CODE = (os.getenv("CURRENCY_CODE") or _ISO.get(CURRENCY, "USD")).upper()

# LOLZTEAM Market
LZT_TOKEN = os.getenv("LZT_TOKEN", "")
LZT_BASE_URL = os.getenv("LZT_BASE_URL", "https://api.lzt.market").rstrip("/")

# CryptoBot (Crypto Pay API)
CRYPTOBOT_TOKEN = os.getenv("CRYPTOBOT_TOKEN", "")
CRYPTOBOT_BASE_URL = os.getenv("CRYPTOBOT_BASE_URL", "https://pay.crypt.bot/api").rstrip("/")
CRYPTOBOT_FIAT = (os.getenv("CRYPTOBOT_FIAT") or CURRENCY_CODE).upper()

# Дополнительные способы оплаты
PUBLIC_BASE_URL = (os.getenv("PUBLIC_BASE_URL") or WEBAPP_URL).rstrip("/")
XROCKET_TOKEN = os.getenv("XROCKET_TOKEN", "")
XROCKET_WEBHOOK_SECRET = os.getenv("XROCKET_WEBHOOK_SECRET", "")
XROCKET_UAH_PER_USDT = float(os.getenv("XROCKET_UAH_PER_USDT", "40"))
MONOBANK_TOKEN = os.getenv("MONOBANK_TOKEN", "")
MONOBANK_PUBKEY_BASE64 = os.getenv("MONOBANK_PUBKEY_BASE64", "")


# Происхождение аккаунтов, которые магазин не продаёт ни при каких настройках
# (украденные / подобранные / фишинговые аккаунты).
BANNED_ORIGINS = {"brute", "phishing", "stealer"}
