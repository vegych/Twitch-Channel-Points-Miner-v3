# Twitch Miner Panel

Самостоятельно размещаемый майнер очков Twitch с Telegram Mini App, ИИ-ставками, автодропсами, рейдами и стриками.

Это форк/переписывание классического Twitch Channel Points Miner: движок работает на вашем сервере, браузерная панель по умолчанию закрыта, а единственный интерфейс управления — Telegram-бот и Mini App.

## Возможности

- **Просмотр и очки** — эмуляция сессии плеера (spade + HLS-чанки), до двух каналов одновременно.
- **Стрики** — очередь, пропуск уже полученных сегодня, приоритет по прогрессу и балансу канала.
- **Дропсы** — только кампании `WATCH`; один закреплённый канал на кампанию; сессия плеера кешируется, чтобы Twitch реально засчитывал минуты.
- **Сундуки, рейды, моменты** — забираются по реальным событиям PubSub, без таймеров и фейковых данных.
- **ИИ-ставки** — два прохода анализа чата, Gemini или любой OpenAI-совместимый API (OpenAI, DeepSeek, Ollama).
- **Управление ставками** — стратегия, лимиты, stealth и момент ставки:
  - за N секунд до закрытия окна;
  - через N секунд после открытия;
  - когда осталось N% окна.
- **Порядок обычного просмотра** — по убыванию/возрастанию поинтов, по дате подписки или случайно.
- **Telegram-бот** — те же строки логов, что в панели, фильтры событий, `/start`, `/panel`, `/pause`, `/resume`.
- **Mini App** — авторизация по Telegram `initData`; вход через браузер по умолчанию отключён.
- **Без захардкоженных каналов** — список каналов синхронизируется из ваших подписок Twitch.

## Требования

- Linux x64 (glibc) или Windows x64.
- Токен Telegram-бота и ваш Telegram chat id.
- Опционально: аккаунт Cloudflare и домен для постоянного адреса Mini App.
- Node.js **не** требуется для готовых сборок — Linux-бинарник и Windows `.exe` самодостаточны.

## Быстрый старт на Linux

```bash
mkdir -p twitch-miner
tar -xzf twitch-miner-linux-x64.tar.gz -C twitch-miner
cd twitch-miner
sudo bash ./install.sh --tunnel quick --bot-token "123456:ABC..." --chat-id 123456789
```

Что делает установщик:

1. копирует бинарник, `dist/`, документацию и скрипты в `/opt/twitch-miner`;
2. создаёт `.env` из `.env.example` (существующий `.env` не перезаписывается);
3. ставит `cloudflared`, если его нет;
4. регистрирует и включает `twitch-miner.service` в systemd;
5. для `--tunnel quick` дополнительно регистрирует `twitch-miner-tunnel.service`;
6. запускает всё и печатает статус.

Полезные параметры:

```bash
sudo bash ./install.sh \
  --dir /opt/twitch-miner \
  --user twitch \
  --port 3000 \
  --bot-token "..." \
  --chat-id 123456789 \
  --allowed-ids "123456789,987654321" \
  --gemini-key "AIza..." \
  --tunnel quick
```

Через ~10 секунд адрес quick-туннеля появится в `.env`:

```bash
grep MINIAPP_URL /opt/twitch-miner/.env
```

Откройте бота в Telegram и нажмите **Start**. Кнопка Mini App использует `MINIAPP_URL`.

### Управление сервисом

```bash
systemctl status twitch-miner
journalctl -u twitch-miner -f
systemctl restart twitch-miner
systemctl stop twitch-miner
```

Заданы `Restart=always`, `RestartSec=5` и `StartLimitIntervalSec=0`, поэтому майнер переживает падения, отключение SSH и перезагрузку сервера.

## Cloudflare: quick-туннель или свой домен

### Quick-туннель (по умолчанию)

Бесплатный адрес `*.trycloudflare.com`, аккаунт не нужен. Адрес меняется при перезапуске туннеля, а `tunnel.sh` сам обновляет `MINIAPP_URL` и перезапускает панель.

```bash
sudo bash ./install.sh --tunnel quick ...
```

### Named-туннель со своим доменом

Создайте туннель в панели Cloudflare (или дайте скрипту создать его), направьте hostname на `http://localhost:3000`, затем установите с токеном туннеля:

```bash
sudo bash ./install.sh --tunnel named \
  --domain miner.example.com \
  --tunnel-token "eyJhIjoi..."
```

Либо создайте туннель, DNS-запись и конфигурацию через API:

```bash
sudo bash ./install.sh --tunnel named \
  --domain miner.example.com \
  --cf-api-token "CF_API_TOKEN" \
  --cf-account-id "ACCOUNT_ID"
```

API-токену нужны права `Account → Cloudflare Tunnel → Edit`, `Zone → DNS → Edit`, `Zone → Zone → Read`.

`MINIAPP_URL` будет установлен в `https://miner.example.com`.

### Без туннеля

```bash
sudo bash ./install.sh --tunnel none ...
```

Используйте nginx/Caddy или свой reverse proxy с HTTPS; `MINIAPP_URL` задайте вручную.

## Быстрый старт на Windows

1. Распакуйте `twitch-miner-windows-x64.zip`.
2. Скопируйте `.env.example` в `.env` и заполните минимум:
   ```ini
   TELEGRAM_BOT_TOKEN=123456:ABC...
   TELEGRAM_CHAT_ID=123456789
   MINIAPP_URL=https://your-public-url
   ```
3. Запустите `twitch-miner.exe`.

Данные (`config.json`, `logs.json`, `points.json`, `bets.json`, `certs/`, `.env`) хранятся в папке с исполняемым файлом. Панель по умолчанию слушает только `http://127.0.0.1:3000`.

Для публичного HTTPS Mini App на Windows используйте Cloudflare Tunnel:

```powershell
cloudflared tunnel --url http://127.0.0.1:3000
```

Полученный адрес укажите в `MINIAPP_URL` и перезапустите exe.

> Исполняемый файл не подписан. SmartScreen/Defender может попросить подтверждение — выберите «Подробнее → Выполнить всё равно», если доверяете сборке.

## Настройка Telegram

1. Создайте бота у [@BotFather](https://t.me/BotFather) и скопируйте токен.
2. Узнайте свой числовой id через [@getmyid_bot](https://t.me/getmyid_bot) (или аналогичный бот).
3. Укажите оба значения в `.env` (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`).
4. Перезапустите сервис. Бот установит кнопку Mini App из `MINIAPP_URL`.
5. Откройте бота, нажмите **Start**, затем **Открыть панель**.

`TELEGRAM_ALLOWED_IDS` ограничивает, кто может управлять ботом (id через запятую). Оставьте его заполненным, если бот публичный.

## Авторизация Twitch

Панель использует device flow Twitch:

1. Откройте бота → **Панель** (или локальную панель, если браузерный доступ включён).
2. Добавьте аккаунт и перейдите по ссылке с кодом активации.
3. Каналы синхронизируются из ваших подписок; имена каналов нигде не захардкожены.

## Безопасность

- `config.json` содержит OAuth-токены; `.env` — токены бота и ключи ИИ. Оба файла создаются с правами только для владельца и исключены из git.
- Держите `PANEL_BROWSER_DISABLED=true` и `HOST=127.0.0.1`, если не хотите сознательно открывать панель наружу.
- Не запускайте Python-TCPM и этот майнер на одном аккаунте одновременно.
- Перед обновлением делайте резервную копию `config.json`.

## Сборка из исходников

```bash
npm install
npm run build          # dist/ + server.mjs + server.cjs
npm run build:linux    # release/twitch-miner-linux-x64.tar.gz
npm run build:windows  # release/twitch-miner-windows-x64.zip
```

Для сборки нужны Node.js 20.19+ (или 22.12+), npm, `tar`.

Linux- и Windows-бинарники собираются через `@yao-pkg/pkg`; Node.js на целевой машине не нужен.

## Структура проекта

```
server.ts              HTTP/WS-сервер, REST API, авторизация Mini App
server/miner.ts        планировщик просмотра, стрики, ставки, рейды
server/watch.ts        сессия плеера, spade, HLS-чанки
server/drops.ts        кампании, прогресс, получение наград
server/twitch/         GQL, Helix, PubSub, device flow
server/telegram/       бот, события, команды
src/                   React-панель (Mini App)
scripts/               сборка релизов, установщик, помощники Cloudflare
```

## Языки

Панель, Telegram-бот и ключевые уведомления поддерживают шесть языков:

| Код | Язык |
|---|---|
| `ru` | Русский |
| `en` | English |
| `es` | Español |
| `de` | Deutsch |
| `zh` | 中文 |
| `fr` | Français |

Переключение — в **Настройки → селектор языка** (справа вверху). Выбор сохраняется в `config.json → minerSettings.language` и применяется к Mini App, командам бота и уведомлениям без перезапуска сервиса.

Строки интерфейса лежат в `src/i18n.ts`, серверные сообщения — в `server/i18n.ts`. Чтобы расширить перевод, добавьте фразу в словарь.

## Часовой пояс

Счётчик **«нафармлено сегодня»** сбрасывается в 00:00 по выбранному поясу IANA. По умолчанию — `Europe/Moscow`.

Меняется в **Настройки → Приоритет & IRC → Часовой пояс**. Значение хранится в `minerSettings.timezone`, применяется ко всем аккаунтам и влияет на границы дня в истории очков и флаг «стрик сегодня».

### Импорт истории из старого Python-майнера

Если остались файлы TCPM `analytics/<username>/*.json`, можно импортировать дневную историю начислений:

```bash
python3 import-analytics.py \
  --analytics /root/Twitch-Channel-Points-Miner-v2/analytics/<username> \
  --account-id <account_id> \
  --out /root/twitch-miner/channel-history.json \
  --timezone Europe/Moscow
systemctl restart twitch-miner
```

Панель покажет дневные начисления по каналам (последние 90 дней), новые события подмешиваются автоматически.

## Прокси

Поддерживается глобальный исходящий **HTTP/HTTPS-прокси** для Twitch, ИИ и Telegram:

**Настройки → Приоритет & IRC → 🌐 Прокси для Twitch / ИИ / Telegram**

```
http://user:pass@host:8080
https://host:443
```

Пустое значение — прямое подключение. `PROXY_URL` в `.env` имеет приоритет над настройкой панели. Прокси применяется при старте; после изменения перезапустите сервис.

- Через него идут все HTTP-запросы Twitch, HLS-сегменты, WebSocket PubSub и IRC.
- Запросы к ИИ и Telegram Bot API — через тот же прокси.
- Cloudflare Tunnel — отдельный процесс, его это не затрагивает.
- SOCKS5/VLESS напрямую не принимаются: поднимите sing-box/Xray и укажите его локальный HTTP-вход, например `http://127.0.0.1:1081`.

## Заимствованные идеи и благодарности

Это самостоятельная реализация на TypeScript: исходный код других проектов не копировался. Следующие проекты подсказали форматы, алгоритмы и идеи интерфейса:

| Проект | Что заимствовано |
|---|---|
| **Twitch Channel Points Miner v2** (`rdavydov/Twitch-Channel-Points-Miner-v2`) | Форматы логов (`🚀 +10 → …`, `📊 EventPrediction …`), каскад настроек стримера, device-flow авторизация, идеи стратегий ставок и приоритетов каналов |
| **TwitchDropsMiner** (`DevilXD/TwitchDropsMiner`) | Добыча дропсов через одну кешированную сессию плеера на стрим, HEAD-запросы по всем HLS-сегментам, выбор самого низкого качества из последней строки плейлиста, планирование по остатку минут |
| **Форки/производные TCPM** (Timonade, mpforce1, zarmstrong — упомянуты в интерфейсе) | Идеи ИИ-хуков для предикшнов и панелей аналитики; в UI показаны концепции, а не их код |

Всё остальное — сервер на Node.js, Telegram Mini App, ИИ-советник, планировщик и сборки — написано с нуля.

## Отказ от ответственности

Автоматизация просмотра Twitch может нарушать Terms of Service Twitch. Используйте на свой риск, желательно на аккаунте, который не жалко потерять. Авторы не дают никаких гарантий.
