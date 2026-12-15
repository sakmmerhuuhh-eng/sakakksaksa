# Freelance Hunter Bot

MVP: Telegram-бот для личных уведомлений о потенциальных заказах из выбранных публичных Telegram-каналов и групп. AI не используется: поиск по ключевым словам и простым признакам запроса. Минимальный бюджет — любой.

## Возможности
- Мониторинг только явно добавленных источников.
- Категории: сайты, Telegram-боты, Python/парсеры, автоматизация/API, AI.
- Фильтрация по признакам заказа; страна определяется по упоминаниям в тексте.
- Антидубликаты и история в SQLite.
- Личные уведомления владельцу, ссылка на исходное сообщение, если Telegram даёт публичный username.
- Управление через команды Telegram.

## Важно про Telegram
Мониторинг выполняется через отдельную авторизованную пользовательскую сессию Telethon, а не через Bot API: бот не может читать произвольные чужие чаты. Аккаунт мониторинга должен иметь законный доступ к источнику и состоять в группе/подписан на канал. Не пытайтесь обходить приватность, ограничения или запреты администраторов. Соблюдайте правила Telegram и требования источников.

## Деплой на Railway

1. Загрузи проект в приватный GitHub-репозиторий и подключи его в Railway: New Project → Deploy from GitHub Repo.
2. Railway обнаружит `Dockerfile` в корне и соберёт контейнер.
3. В настройках сервиса создай Volume с Mount Path `/app/data`. Это сохраняет SQLite-базу и Telethon-сессию между перезапусками.
4. Добавь Variables:
   - `BOT_TOKEN` — токен бота от @BotFather
   - `TELEGRAM_API_ID` — API ID с my.telegram.org
   - `TELEGRAM_API_HASH` — API Hash с my.telegram.org
   - `OWNER_TELEGRAM_ID` — твой числовой Telegram ID
   - `DATABASE_PATH=/app/data/hunter.db`
   - `SESSION_NAME=/app/data/hunter_user`
5. Авторизуй Telethon-сессию один раз локально: скопируй `.env.example` в `.env`, заполни API ID/API Hash, выставь `SESSION_NAME=sessions/hunter_user`, затем выполни `python -m app.auth`. Подтверди вход кодом Telegram и паролем 2FA, если он включён.
6. Создай папку `sessions` и загрузи файл `sessions/hunter_user.session` в Railway Volume по пути `/hunter_user.session` (итоговый путь внутри контейнера должен быть `/app/data/hunter_user.session`). Используй Railway Volume file manager/CLI. Не коммить `.session` в GitHub и никому её не отправляй.
7. Нажми Deploy. В Railway Logs проверь, что появились `Telegram user monitor started` и бот начал polling.
8. Открой бота в Telegram, отправь `/start`, затем добавь источники через `/addsource @username`.

У сервиса не нужен публичный домен или входящий HTTP-порт: это постоянно работающий Telegram worker. Не запускай несколько реплик одного сервиса, чтобы избежать повторного мониторинга и конфликтов сессии.

## Быстрый запуск на VPS
1. Установи Docker и Docker Compose.
2. Создай бота через `@BotFather`, скопируй токен.
3. Получи `api_id` и `api_hash` на https://my.telegram.org.
4. Узнай свой числовой Telegram ID у бота вроде `@userinfobot`.
5. Скопируй `.env.example` в `.env` и заполни значения.
6. Запусти `docker compose build`.
7. Для первого входа пользовательской сессии запусти контейнер в интерактивном режиме: `docker compose run --rm freelance-hunter python -c "import asyncio; from telethon import TelegramClient; from app.config import config; asyncio.run(TelegramClient(config.session_name, config.api_id, config.api_hash).start())"` — введи номер телефона, код Telegram и, если включена, пароль 2FA. Сессия сохранится в `sessions/` только если SESSION_NAME задан как `sessions/hunter_user` в `.env`.
8. Запусти `docker compose up -d`.
9. Напиши своему боту `/start`, затем добавляй публичные источники: `/addsource @username`.

## Команды
- `/start`, `/help`
- `/sources`
- `/addsource @channel`
- `/delsource @channel`
- `/categories`
- `/on websites|telegram|python|automation|ai`
- `/off websites|telegram|python|automation|ai`
- `/recent`

## Категории и география
География распознаётся только по ключевым словам в сообщении. Если страна не упомянута или город не распознан — будет «Не определена». Платёжная подсказка — ориентир из настроек проекта, не подтверждение того, что заказчик согласен на этот способ оплаты. Для Германии/Польши система предполагает карту соответствующей страны или USDT; уточняй условия напрямую.

## Ограничения текущей версии
- Без ИИ, поэтому возможны ложные срабатывания и пропуски. Списки ключевых слов лежат в `app/data.py`.
- Бюджет не фильтруется и не конвертируется; любой бюджет принимается.
- Нет автоматического написания заказчикам — только уведомления, чтобы избежать спама.
- Добавление источников сейчас рассчитано на публичные `@username`.
- Храни пользовательскую `.session` как пароль: не передавай её никому, включи 2FA и ограничь доступ к VPS.
- Перед эксплуатацией проверь права доступа к источникам и законы своей юрисдикции.
