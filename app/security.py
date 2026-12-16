import hashlib, hmac, json, time
from urllib.parse import parse_qsl


def verify_webapp_init_data(init_data: str, bot_token: str, max_age: int = 86400) -> bool:
    if not init_data or not bot_token:
        return False
    try:
        vals = dict(parse_qsl(init_data, keep_blank_values=True))
        received = vals.pop("hash")
        auth_date = int(vals.get("auth_date", "0"))
        if time.time() - auth_date > max_age:
            return False
        data_check = "\n".join(f"{k}={v}" for k, v in sorted(vals.items()))
        secret = hmac.new(b"WebAppData", bot_token.encode(), hashlib.sha256).digest()
        expected = hmac.new(secret, data_check.encode(), hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, received)
    except Exception:
        return False


def parse_init_user(init_data: str) -> dict:
    """Достаёт объект user из initData (вызывать только после verify_webapp_init_data)."""
    try:
        vals = dict(parse_qsl(init_data, keep_blank_values=True))
        return json.loads(vals.get("user", "{}"))
    except Exception:
        return {}
