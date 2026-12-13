#!/usr/bin/env bash
# Cloudflare quick tunnel: поднимает trycloudflare.com и обновляет MINIAPP_URL.
# Для своего домена используйте named tunnel (install.sh --tunnel named).
set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE="$DIR/.env"
LOG="/tmp/twitch-miner-tunnel.log"
SERVICE="twitch-miner"

while true; do
  : > "$LOG"
  cloudflared tunnel --url http://127.0.0.1:3000 --no-autoupdate >> "$LOG" 2>&1 &
  CF=$!

  URL=""
  for _ in $(seq 1 40); do
    URL=$(grep -oE "https://[a-z0-9-]+\.trycloudflare\.com" "$LOG" | head -1 || true)
    [ -n "$URL" ] && break
    sleep 1
  done

  if [ -n "$URL" ]; then
    CURRENT=$(grep -oP "(?<=^MINIAPP_URL=).*" "$ENV_FILE" 2>/dev/null || true)
    if [ "$CURRENT" != "$URL" ]; then
      if grep -q '^MINIAPP_URL=' "$ENV_FILE"; then
        sed -i "s|^MINIAPP_URL=.*|MINIAPP_URL=$URL|" "$ENV_FILE"
      else
        printf 'MINIAPP_URL=%s\n' "$URL" >> "$ENV_FILE"
      fi

      # Обновляем кнопку бота без перезапуска панели: иначе при каждом
      # старте туннеля в Telegram приходят дубли «Telegram-бот запущен».
      UPDATED=0
      for _ in $(seq 1 30); do
        if curl -fsS -X POST -H 'Content-Type: application/json' \
          -d "{\"url\":\"$URL\"}" \
          http://127.0.0.1:3000/api/internal/miniapp-url >/dev/null 2>&1; then
          UPDATED=1
          break
        fi
        sleep 1
      done

      # Панель ещё не поднялась — тогда обычный перезапуск.
      if [ "$UPDATED" -eq 0 ]; then
        systemctl restart "$SERVICE" || true
      fi
      echo "$(date -Is) $URL" >> /tmp/twitch-miner-tunnel-urls.log
    fi
  fi

  wait $CF || true
  sleep 3
done
