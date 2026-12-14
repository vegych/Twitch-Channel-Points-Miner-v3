# Бэкенд панели: что изменено и как это работает

Документ фиксирует разбор старой версии `server.ts`, новую структуру `server/`
и формат логов, совпадающий с TCPM.

---

## 1. Что было сломано

| # | Место | Проблема | Последствие |
|---|-------|----------|-------------|
| 1 | `device-flow/start` | скоупы `user_read … channel:read:redemptions` | TV-клиент их не выдаёт → `invalid_scope` |
| 2 | `device-flow/poll` | в запросе токена не передавались `scopes` | часть попыток падала |
| 3 | `verify-2fa` | генерировал случайный `oauth:<random>` и отвечал «успех» | аккаунт с недействительным токеном |
| 4 | `check-live-status`, `sync-followed-channels` | смешение Client-ID TV (`ue6666…`) и web (`kimne…`) | токен привязан к клиенту → 401 |
| 5 | там же | заголовок `Cookie: auth-token` вместе с `Authorization` | Twitch отклоняет запрос |
| 6 | балансы | `users(logins:[…])` и пачка `ChannelPointsContext` без чанков | >100 каналов = ошибка/429 |
| 7 | `points-earned` | баланс читался как `data.balance` | там `data.balance.balance` (`{balance, user_id}`) → NaN |
| 8 | `/api/predict` | `userPoints = 50000`, fallback `p = 1/odds + 0.08` | банк выдуман, EV выдуман |
| 9 | модели | `gemini-3.1-flash-lite`, `gemini-3.8-flash` | таких моделей нет |
| 10 | весь сервер | нет PubSub | сундуки, дропсы и предикшны не обрабатывались |
| 11 | фронт | `loadDemoAccounts`, `Math.random()`, `getDropDetails()` из хеша ника, ручная правка баланса | цифры, которых нет на Twitch |

## 2. Структура

```
server.ts                 — Express + WebSocket + запуск
server/
  bus.ts                  — события и история логов
  store.ts                — config.json (атомарная запись, слияние новых полей)
  monitor.ts              — кеш статусов/балансов, реестр GQL, refresh OAuth
  miner.ts                — сундуки, предикшны, ИИ-ставки, онлайн-статусы
  drops.ts                — прогресс и получение дропсов
  bets.ts                 — история ставок, ROI
  format.ts               — millify как в TCPM (2.05M / 898.7k)
  ai/
    advisor.ts            — Gemini или OpenAI-совместимый API
    chat.ts               — чтение чата (IRC over WebSocket)
    strategy.ts           — дробный Келли с лимитами
  twitch/
    constants.ts          — Client-ID, скоупы, persisted-query хеши TCPM
    http.ts               — таймауты, ретраи, rate limiter
    gql.ts                — статусы, балансы, дропсы, claim, MakePrediction
    device-flow.ts        — twitch.tv/activate + refresh
    helix.ts              — /users, /channels/followed (Bearer)
    pubsub.ts             — points/claims/predictions/stream-up/down
```

## 3. Формат логов (как в TCPM)

Терминал панели получает тот же текст, что печатает оригинальный майнер:

```
🚀 +10 → streamer_a (2.05M points) - Reason: WATCH.
🚀 +50 → streamer_two (898.71k points) - Reason: CLAIM.
🚀 +250 → streamer_four (131.66k points) - Reason: RAID.
📦 Claim Mailbox (Mailbox) 120/120 (100%)
📦 Claim Oxygen Respirator (Oxygen Respirator) 60/60 (100%)
🥳 streamer_two (898.7k points) is Online!
😴 streamer_three (3.12M points) is Offline!
```

Откуда каждая строка:

| Строка | Источник |
|--------|----------|
| `🚀 +N → канал (баланс points) - Reason: X.` | PubSub `community-points-user-v1` → `points-earned` (`point_gain.total_points`, `point_gain.reason_code`, `balance.balance`) |
| `📦 Claim … X/Y (Z%)` | `Inventory` → `timeBasedDrops[].self` + `DropsPage_ClaimDropRewards` |
| `📦 … X/Y (Z%)` (прогресс) | то же, по четвертям прогресса (как `Drop.is_printable` в TCPM) |
| `🥳/😴 … is Online!/is Offline!` | PubSub `video-playback-by-id` → `stream-up` / `stream-down`, плюс сверка со статусами |

Панель ничего не досочиняет: сервер присылает готовую строку и категорию
(`CLAIM` / `DROP` / `BET` / `SYSTEM`), фронт только печатает.

## 4. Автоматика

1. **Сундуки** — `claim-available` → `ClaimCommunityPoints` (хеш из TCPM).
   Начисление `+50 Reason: CLAIM` приходит отдельным `points-earned`.
2. **Дропсы** — раз в 5 минут (`dropsRefreshSeconds`):
   `AvailableDrops` по живым каналам → `Inventory` (прогресс) →
   `ClaimDropRewards` для готовых. Прогресс уходит в таблицу панели
   (`dropsProgress`, `dropDetails`).
3. **Онлайн/оффлайн** — мгновенно из `video-playback-by-id`, плюс
   обязательная сверка со статусами раз в 60 секунд.
4. **Предикшны** — PubSub `predictions-channel-v1` только для каналов в эфире.
   Ставка: окно `prediction_window_seconds`, реальный баланс канала,
   `min_bet_amount` / `max_points`, порог уверенности, дробный Келли.
5. **ИИ вместо стратегии** — `ai/advisor.ts` получает вопрос, пулы исходов,
   коэффициенты и последние 40 сообщений чата; возвращает
   `BET/SKIP + исход + вероятность + уверенность`. Решение о размере
   принимает `strategy.ts`, а не модель.

## 5. Проверка

```bash
curl -X POST http://localhost:3000/api/twitch/device-flow/start
curl -X POST http://localhost:3000/api/twitch/check-live-status \
  -H "Content-Type: application/json" -d "{\"channels\":[\"twitch\"]}"
curl http://localhost:3000/api/health
```

Проверено на живом Twitch: device flow выдаёт реальный код, статусы
возвращают настоящие `channelId`/аватары, PubSub-парсер корректно разбирает
`points-earned` (баланс 2050000), `claim-available`, `stream-up/down`.

## 6. Ограничения

- **Моменты, community goals, watch streak** как отдельные механики не
  реализованы. Стрик виден только косвенно (событие `WATCH_STREAK`).
- **Один сокет PubSub на аккаунт**: при 200+ каналах это ~200 топиков
  `video-playback-by-id`. TCPM держит пул из нескольких соединений — если
  упрётесь в лимит, надо повторить пул.
- **Кампании дропсов кешируются на канал** на время работы процесса
  (перечитываются только для новых каналов).
- **Токены** лежат в `config.json` в открытом виде. Панель локальная: паролей и 2FA нет, запросы не с localhost блокируются. Не выставляйте порт наружу.
- **Telegram-бот** в UI пока симулятор.

## 7. Установка

```bash
npm install --legacy-peer-deps
npm run dev
```

Node ≥ 20.19 (Vite 8). На 20.18 нужен
`npm i --no-save @rolldown/binding-win32-x64-msvc@1.2.15`.

`.env`: `GEMINI_API_KEY=...` или `AI_BASE_URL` + `AI_MODEL` + `AI_API_KEY`.
Без ключа фарм и логи работают, но авт ставки не делаются — в лог пишется
предупреждение, а не «фейковая» ставка.

## 8. Настройки на стримера (как в TCPM)

Каскад (`server/streamer-settings.ts`), от сильного к слабому:

1. `config.streamerOverrides[login]` — глобальный override канала;
2. `account.streamerOverrides[login]` — override внутри аккаунта;
3. `account.betSettings` — то, что редактируется в панели (strategy, percentage,
   percentage_gap, max_points, minimum_points, stealth_mode, delay_mode, delay,
   filterBy/filterWhere/filterValue);
4. `minerSettings.streamerDefaults` + `chatPresence`;
5. встроенные дефолты.

Поля: `makePredictions`, `followRaid`, `claimDrops`, `claimMoments`,
`watchStreak`, `communityGoals`, `chat` (ONLINE/ALWAYS/NEVER/OFFLINE) и `bet`.

Пример override:

```json
"streamerOverrides": {
  "streamer_three": { "makePredictions": false, "chat": "NEVER" },
  "streamer_two": { "bet": { "strategy": "HIGH_ODDS", "percentage": 10, "maxPoints": 20000 } }
}
```

Стратегии (`server/ai/strategy.ts`) повторяют `Bet.py`:
`SMART` (gap → андердог/фаворит), `PERCENTAGE`/`LOW_ODDS`, `HIGH_ODDS`,
`MOST_VOTED`, `SMART_MONEY` (топ-предиктор).

Порядок обхода — `orderByPriority`: `STREAK → DROPS → ORDER`.
Ограничение: флаги `hasStreak`/`hasPendingDrops` пока не заполняются (мы не
эмулируем просмотр), поэтому приоритет фактически сводится к `ORDER`.

## 9. Модели Gemini

- `gemini-2.5-flash` больше не выдаётся новым ключам (`404 NOT_FOUND`).
- `3.8`/`3.7` периодически отвечают `503 UNAVAILABLE`.
- Поэтому вызов идёт **гонкой**: до 3 моделей параллельно, побеждает первый
  валидный ответ; рабочая модель запоминается и в следующий раз идёт первой.
- Парсер ответа терпим к `outcome_id`, `confidence: "HIGH"`, `prediction`,
  `real_probabilities` — модели любят переименовывать поля.

