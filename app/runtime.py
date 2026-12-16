"""Общее состояние процесса: экземпляр бота и функции уведомлений."""
import html
import logging

log = logging.getLogger("owerpass")
bot = None  # aiogram Bot, выставляется в main.py


async def notify_user(user_id: int, text: str):
    if not bot or not user_id:
        return
    try:
        await bot.send_message(user_id, text)
    except Exception as e:  # пользователь мог заблокировать бота
        log.warning("notify_user %s failed: %s", user_id, e)


async def notify_admin(text: str):
    from .config import ADMIN_ID
    if not bot or not ADMIN_ID:
        log.info("ADMIN NOTICE: %s", text)
        return
    try:
        await bot.send_message(ADMIN_ID, text)
    except Exception as e:
        log.warning("notify_admin failed: %s", e)


def esc(v) -> str:
    return html.escape(str(v if v is not None else ""))
