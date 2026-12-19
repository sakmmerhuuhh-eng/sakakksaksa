"""Клиент LOLZTEAM Market API (https://lzt-market.readme.io)."""
import asyncio
import json
import time
from typing import Any

import httpx

from . import config

ARRAY_KEYS = {
    "tag_id", "not_tag_id", "public_tag_id", "not_public_tag_id", "origin", "not_origin",
    "email_provider", "not_email_provider", "country", "not_country", "dc_id", "not_dc_id",
}

# Ключи, в которых LZT кладёт код входа. Всё остальное (id, ttl, wait, errors)
# покупателю не показываем.
CODE_KEYS = {
    "code", "login_code", "loginCode", "telegram_code", "telegramCode",
    "auth_code", "authCode", "confirm_code", "confirmCode",
}

CODE_TTL_FALLBACK = 240
CODE_MAX_ATTEMPTS = 3
CODE_MAX_WAIT = 20


class LztError(Exception):
    def __init__(self, message: str, status: int | None = None, ambiguous: bool = False,
                 sold: bool = False):
        super().__init__(message)
        self.status = status
        self.ambiguous = ambiguous  # неизвестно, прошла ли операция (таймаут / 5xx)
        self.sold = sold            # лот продан / удалён


def build_params(params: dict) -> list[tuple[str, str]]:
    """{'country': ['UA'], 'pmax': 5, 'nsb': True} -> [('country[]','UA'), ('pmax','5'), ('nsb','true')]"""
    out: list[tuple[str, str]] = []
    for k, v in (params or {}).items():
        if v is None or v == "" or v == []:
            continue
        key = k[:-2] if k.endswith("[]") else k
        is_array = key in ARRAY_KEYS or isinstance(v, list)
        for x in (v if isinstance(v, list) else [v]):
            if isinstance(x, bool):
                x = "true" if x else "false"
            out.append((f"{key}[]" if is_array else key, str(x)))
    return out


def _errors_text(data: Any, raw: str) -> str:
    if isinstance(data, dict):
        errs = data.get("errors") or data.get("error") or data.get("message")
        if isinstance(errs, list):
            return "; ".join(str(e) for e in errs)
        if isinstance(errs, dict):
            return "; ".join(f"{k}: {v}" for k, v in errs.items())
        if errs:
            return str(errs)
    return raw[:300]


def _int_or(data: Any, keys: tuple[str, ...], default: int) -> int:
    if not isinstance(data, dict):
        return default
    for k in keys:
        v = data.get(k)
        if v in (None, ""):
            continue
        try:
            n = int(float(v))
        except (TypeError, ValueError):
            continue
        if n >= 0:
            return n
    return default


# ---------- разбор кода входа ----------
def extract_codes(obj) -> list[str]:
    """Собирает значения только из полей-кодов, не задевая служебные."""
    out: list[str] = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k in CODE_KEYS and v not in (None, ""):
                out.append(str(v))
            else:
                out += extract_codes(v)
    elif isinstance(obj, list):
        for x in obj:
            out += extract_codes(x)
    return out


def pick_code(payload) -> str | None:
    """Первый правдоподобный код: 3–8 символов, буквы/цифры."""
    for c in extract_codes(payload):
        c = c.strip()
        if 3 <= len(c) <= 8 and c.isalnum():
            return c
    return None


class LztClient:
    def __init__(self):
        self._lock = asyncio.Lock()
        self._last = 0.0
        self._search_lock = asyncio.Lock()
        self._client: httpx.AsyncClient | None = None

    async def close(self):
        if self._client is not None:
            await self._client.aclose()
            self._client = None

    @property
    def configured(self) -> bool:
        return bool(config.LZT_TOKEN)

    async def _throttle(self, gap: float):
        async with self._lock:
            wait = self._last + gap - time.monotonic()
            if wait > 0:
                await asyncio.sleep(wait)
            self._last = time.monotonic()

    async def _request(self, method: str, path: str, *, params=None, body=None, gap: float = 0.4):
        if not self.configured:
            raise LztError("LZT_TOKEN не задан")
        await self._throttle(gap)
        headers = {
            "Authorization": f"Bearer {config.LZT_TOKEN}",
            "Accept": "application/json",
            # Do not let an intermediary reuse an old profile/balance response.
            "Cache-Control": "no-cache, no-store, max-age=0",
            "Pragma": "no-cache",
        }
        try:
            # Reuse keep-alive connections: creating a new TLS client for every LZT
            # request added noticeable latency to every purchase.
            if self._client is None or self._client.is_closed:
                self._client = httpx.AsyncClient(
                    timeout=httpx.Timeout(35.0, connect=8.0, write=15.0, pool=8.0),
                    limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
                )
            r = await self._client.request(method, f"{config.LZT_BASE_URL}{path}", params=params,
                                           json=body, headers=headers)
        except (httpx.TimeoutException, httpx.TransportError) as e:
            raise LztError(f"Нет связи с LZT: {e.__class__.__name__}", ambiguous=True)
        try:
            data = r.json()
        except Exception:
            data = None
        return r.status_code, data, r.text

    # ---------- чтение ----------
    async def me(self) -> dict:
        # /me is the authoritative profile endpoint. Do not send undocumented
        # cache-busting query parameters: some API gateways may ignore or cache them.
        st, data, raw = await self._request("GET", "/me")
        if st != 200 or not isinstance(data, dict):
            raise LztError(_errors_text(data, raw), st)
        user = data.get("user")
        if not isinstance(user, dict):
            raise LztError("LZT /me вернул ответ без объекта user", st)
        return user

    @staticmethod
    def profile_balance(user: dict) -> float | None:
        value = user.get("balance")
        if value is None:
            return None
        try:
            result = float(value)
            return result if result >= 0 else None
        except (TypeError, ValueError):
            return None

    async def balance(self) -> float | None:
        try:
            return self.profile_balance(await self.me())
        except LztError:
            return None

    async def search(self, category: str, params: dict) -> list[dict]:
        # лимит поиска LZT: 20 запросов/мин, пауза 3 сек между запросами
        for attempt in range(3):
            st, data, raw = await self._request(
                "GET", f"/{category}", params=build_params(params), gap=3.2)
            if st == 429:
                await asyncio.sleep(5)
                continue
            if st != 200 or not isinstance(data, dict):
                raise LztError(_errors_text(data, raw), st)
            items = data.get("items") or []
            return items if isinstance(items, list) else []
        raise LztError("LZT: превышен лимит запросов поиска", 429)

    async def search_page(self, category: str, params: dict) -> tuple[list, bool]:
        # отдельная очередь: поиск не задерживает покупки
        async with self._search_lock:
            await asyncio.sleep(3.1)
            st, data, raw = await self._request("GET", f"/{category}", params=build_params(params), gap=0)
        if st != 200 or not isinstance(data, dict):
            raise LztError(_errors_text(data, raw), st)
        items = data.get("items") or []
        return items, bool(data.get("hasNextPage", len(items) >= int(data.get("perPage") or 40)))

    async def get_item(self, item_id: int) -> dict:
        st, data, raw = await self._request("GET", f"/{int(item_id)}")
        if st == 404:
            raise LztError("Лот не найден", st, sold=True)
        if st != 200 or not isinstance(data, dict):
            raise LztError(_errors_text(data, raw), st)
        return data.get("item") or data

    # ---------- код входа в Telegram ----------
    async def telegram_login_code(self, item_id: int) -> dict:
        """Запрашивает у LZT код входа в Telegram. -> {'code': str, 'ttl': int}

        LZT отвечает 200 без кода и полем wait, пока сессия ещё готовится или
        код не остыл. Такие ответы ждём и повторяем здесь, наружу летят только
        финальные состояния.
        """
        last = "поставщик не вернул код входа"
        for attempt in range(CODE_MAX_ATTEMPTS):
            st, data, raw = await self._request("GET", f"/{int(item_id)}/telegram-login-code")

            if st == 200:
                code = pick_code(data)
                if code:
                    return {"code": code, "ttl": _int_or(data, ("ttl", "expires_in", "expires"),
                                                         CODE_TTL_FALLBACK)}
                last = _errors_text(data, raw) or last
                if attempt < CODE_MAX_ATTEMPTS - 1:
                    wait = _int_or(data, ("wait", "retry_after"), 3)
                    await asyncio.sleep(min(wait or 3, CODE_MAX_WAIT))
                continue

            if st == 429:
                last = "LZT: превышен лимит запросов кода"
                if attempt < CODE_MAX_ATTEMPTS - 1:
                    await asyncio.sleep(min(_int_or(data, ("wait", "retry_after"), 5), CODE_MAX_WAIT))
                    continue
                raise LztError(last, st)

            if st == 404:
                # лот без Telegram-сессии либо код недоступен у продавца
                raise LztError("Аккаунт не отдаёт код входа — нужна ручная выдача", st)

            if st >= 500:
                raise LztError(_errors_text(data, raw) or f"HTTP {st}", st, ambiguous=True)

            raise LztError(_errors_text(data, raw) or f"HTTP {st}", st)

        raise LztError(last, 200)

    async def telegram_code(self, item_id: int) -> Any:
        """Сырой ответ telegram-login-code. Оставлено для старых вызовов."""
        st, data, raw = await self._request("GET", f"/{int(item_id)}/telegram-login-code")
        if st not in (200, 404):
            raise LztError(_errors_text(data, raw), st)
        return data

    # ---------- покупка ----------
    async def fast_buy(self, item_id: int, price: float) -> dict:
        """Проверка + покупка. Возвращает item. Бросает LztError.

        ambiguous=True — результат неизвестен (таймаут/5xx): деньги автоматически НЕ возвращаем.
        """
        retries_429 = 0
        for _ in range(60):
            st, data, raw = await self._request(
                "POST", f"/{int(item_id)}/fast-buy", body={"price": price}, gap=0.4)
            if st == 200 and isinstance(data, dict) and (data.get("item") or data.get("status") == "ok"):
                return data.get("item") or data
            low = raw.lower()
            if "retry_request" in low:           # по докам: повторять до 100 раз
                await asyncio.sleep(1.0)
                continue
            if st == 429:                        # лимит — операция не выполнена, можно повторить
                retries_429 += 1
                if retries_429 > 8:
                    raise LztError("LZT: превышен лимит запросов", 429)
                await asyncio.sleep(4)
                continue
            if st >= 500 or st == 200:
                raise LztError(_errors_text(data, raw) or f"HTTP {st}", st, ambiguous=True)
            sold = st in (403, 404) and any(w in low for w in ("sold", "deleted", "не найден", "продан", "удал"))
            raise LztError(_errors_text(data, raw), st, sold=sold)
        raise LztError("LZT: покупка не подтвердилась (retry_request)", 403)


lzt = LztClient()
