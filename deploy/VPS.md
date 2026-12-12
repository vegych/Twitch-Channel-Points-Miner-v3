# Перенос панели на VPS

## 1. Что копировать

Скопируй папку проекта **без** `node_modules` и `dist`, плюс файлы состояния:

```
config.json      # аккаунт + OAuth-токен (секрет!)
.env             # GEMINI_API_KEY
points.json      # накопленная статистика очков (если есть)
bets.json        # история ставок (если есть)
```

Если переносишь через git — эти файлы в `.gitignore`, копируй их отдельно (scp).

## 2. Установка

```bash
# Node >= 20.19 (лучше 22 LTS)
node -v

cd /opt/twitch-miner
npm install --legacy-peer-deps
npm run build          # dist/ + server.mjs
```

## 3. Запуск

```bash
NODE_ENV=production PORT=3000 node server.mjs
```

Проверка:

```bash
curl -s localhost:3000/api/health
# {"success":true,"accounts":1,"activeMonitors":["acc-..."],"ai":true}
```

`ai:true` — ключ подхватился. Если `activeMonitors` пуст, смотри лог: скорее всего
аккаунт в статусе `paused` или истёк токен.

## 4. systemd (автозапуск)

`/etc/systemd/system/twitch-miner.service`:

```ini
[Unit]
Description=Twitch Miner Panel
After=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/twitch-miner
Environment=NODE_ENV=production
Environment=PORT=3000
ExecStart=/usr/bin/node /opt/twitch-miner/server.mjs
Restart=always
RestartSec=5
User=twitch

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now twitch-miner
sudo journalctl -u twitch-miner -f
```

## 5. Проверка, что фарм пошёл

В логе должно появиться:

```
🥳 streamer_two (898.7k points) is Online!
🚀 +10 → streamer_two (898.78k points) - Reason: WATCH.
```

Если вместо этого:

```
[your_twitch_login] просмотр streamer_seven: spade недоступен (ECONNRESET)
```

— значит и на VPS spade закрыт (бывает у отдельных хостеров/локаций). Лечится
прокси: задай в панели `proxy` у аккаунта (поддержку включу) или смени VPS.

## 6. Безопасность

- Панель **без пароля**: не открывай порт 3000 в интернет. Используй SSH-туннель
  (`ssh -L 3000:127.0.0.1:3000 user@vps`) или nginx с basic-auth.
- `config.json` содержит OAuth-токен Twitch — права `chmod 600 config.json .env`.
- Портал с WebSocket (`/ws`): если ставишь nginx, не забудь `proxy_set_header Upgrade $http_upgrade` и `Connection "upgrade"`.

## 7. Ограничения на VPS

- Twitch считает не больше 2 одновременно «просматриваемых» каналов — так и
  реализовано.
- Часовой пояс сервера влияет только на отображение времени в логах; «сегодня»
  в статистике считается по UTC (как в TCPM).
