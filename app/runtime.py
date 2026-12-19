"""Общее состояние процесса: экземпляр бота и функции уведомлений."""
import html
import logging
import re

try:
    from aiogram.exceptions import TelegramBadRequest
except Exception:  # aiogram ещё не установлен / версия без модуля
    TelegramBadRequest = ()  # type: ignore[assignment]

log = logging.getLogger("owerpass")
bot = None  # aiogram Bot, выставляется в main.py

LIMIT = 3900
_TAG_RE = re.compile(r"<[^>]+>")


def esc(v) -> str:
    return html.escape(str(v if v is not None else ""))


def _chunks(text: str) -> list[str]:
    """Режет текст по строкам под лимит Telegram, не разрывая посреди строки без нужды."""
    text = text or ""
    if len(text) <= LIMIT:
        return [text]
    out: list[str] = []
    buf = ""
    for line in text.split("\n"):
        while len(line) > LIMIT:
            out.append(line[:LIMIT])
            line = line[LIMIT:]
        if len(buf) + len(line) + 1 > LIMIT:
            if buf:
                out.append(buf)
            buf = line
        else:
            buf = f"{buf}\n{line}" if buf else line
    if buf:
        out.append(buf)
    return out


async def _send(chat_id: int, text: str) -> None:
    """Отправка с HTML и откатом в plain-text, если разметка не разобралась."""
    for part in _chunks(text):
        try:
            await bot.send_message(chat_id, part, parse_mode="HTML",
                                   disable_web_page_preview=True)
        except TelegramBadRequest as e:
            if "parse" not in str(e).lower():
                raise
            plain = html.unescape(_TAG_RE.sub("", part))
            await bot.send_message(chat_id, plain, disable_web_page_preview=True)


async def notify_user(user_id: int, text: str):
    if not bot or not user_id:
        return
    try:
        await _send(user_id, text)
    except Exception as e:  # пользователь мог заблокировать бота
        log.warning("notify_user %s failed: %s", user_id, e)


async def notify_admin(text: str):
    from .config import ADMIN_ID
    if not bot or not ADMIN_ID:
        log.info("ADMIN NOTICE: %s", text)
        return
    try:
        await _send(ADMIN_ID, text)
    except Exception as e:
        log.warning("notify_admin failed: %s", e)
