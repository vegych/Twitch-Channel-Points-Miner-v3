#!/usr/bin/env bash
# Туннель для Mini App: Cloudflare quick tunnel, а если он не поднялся/не резолвится —
# резервный SSH-туннель serveo.net (тоже HTTPS, без аккаунта).
# Обновляет MINIAPP_URL в .env и кнопку Mini App в Telegram без перезапуска панели.
set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE="$DIR/.env"
LOG_CF="/tmp/twitch-miner-tunnel.log"
LOG_SERVEO="/tmp/twitch-miner-serveo.log"
SERVICE="twitch-panel"

publish_url() {
  local URL="$1"
  [ -n "$URL" ] || return 0

  local CURRENT
  CURRENT=$(grep -oP "(?<=^MINIAPP_URL=).*" "$ENV_FILE" 2>/dev/null || true)
  if [ "$CURRENT" = "$URL" ]; then
    return 0
  fi

  if grep -q '^MINIAPP_URL=' "$ENV_FILE"; then
    sed -i "s|^MINIAPP_URL=.*|MINIAPP_URL=$URL|" "$ENV_FILE"
  else
    printf 'MINIAPP_URL=%s\n' "$URL" >> "$ENV_FILE"
  fi

  # Обновляем кнопку бота без перезапуска панели: иначе при каждом
  # старте туннеля в Telegram приходят дубли «Telegram-бот запущен».
  local UPDATED=0
  for _ in $(seq 1 30); do
    if curl -fsS -X POST -H 'Content-Type: application/json' \
      -d "{\"url\":\"$URL\"}" \
      http://127.0.0.1:3000/api/internal/miniapp-url >/dev/null 2>&1; then
      UPDATED=1
      break
    fi
    sleep 1
  done

  if [ "$UPDATED" -eq 0 ]; then
    systemctl restart "$SERVICE" || true
  fi
  echo "$(date -Is) $URL" >> /tmp/twitch-miner-tunnel-urls.log
  echo "$(date -Is) Mini App URL: $URL"
}

url_ok() {
  local URL="$1"
  [ -n "$URL" ] || return 1
  curl -fsS -o /dev/null --max-time 8 "$URL/api/health" 2>/dev/null
}

# Пробный quick tunnel: не трогает активный serveo и не меняет URL панели.
cloudflare_probe() {
  local log="/tmp/twitch-miner-cf-probe.log"
  : > "$log"
  cloudflared tunnel --url http://127.0.0.1:3000 --no-autoupdate --metrics 127.0.0.1:20246 >> "$log" 2>&1 &
  local PID=$!
  local URL=""
  local DEADLINE=$((SECONDS + 20))
  local OK=1

  while kill -0 "$PID" 2>/dev/null && [ "$SECONDS" -lt "$DEADLINE" ]; do
    if [ -z "$URL" ]; then
      URL=$(grep -aoE "https://[a-z0-9-]+\.trycloudflare\.com" "$log" | head -1 || true)
    fi
    if [ -n "$URL" ] && url_ok "$URL"; then
      OK=0
      break
    fi
    sleep 2
  done

  kill "$PID" 2>/dev/null || true
  wait "$PID" 2>/dev/null || true
  return "$OK"
}

try_cloudflare() {
  echo "$(date -Is) запускаю Cloudflare quick tunnel..."
  : > "$LOG_CF"
  cloudflared tunnel --url http://127.0.0.1:3000 --no-autoupdate >> "$LOG_CF" 2>&1 &
  local CF=$!

  local URL=""
  local DEADLINE=$((SECONDS + 25))
  while kill -0 "$CF" 2>/dev/null && [ "$SECONDS" -lt "$DEADLINE" ]; do
    if [ -z "$URL" ]; then
      URL=$(grep -aoE "https://[a-z0-9-]+\.trycloudflare\.com" "$LOG_CF" | head -1 || true)
    fi
    if [ -n "$URL" ] && url_ok "$URL"; then
      publish_url "$URL"
      while kill -0 "$CF" 2>/dev/null; do
        sleep 10
      done
      kill "$CF" 2>/dev/null || true
      wait "$CF" 2>/dev/null || true
      return 0
    fi
    sleep 2
  done

  echo "$(date -Is) Cloudflare quick tunnel не ответил$([ -n "$URL" ] && echo " ($URL)") — переключаюсь на резервный туннель"
  kill "$CF" 2>/dev/null || true
  wait "$CF" 2>/dev/null || true
  return 1
}

try_serveo() {
  echo "$(date -Is) запускаю резервный туннель serveo.net..."
  : > "$LOG_SERVEO"
  ssh -o StrictHostKeyChecking=accept-new \
    -o UserKnownHostsFile=/root/.ssh/known_hosts \
    -o ConnectTimeout=10 \
    -o ServerAliveInterval=30 \
    -o ServerAliveCountMax=3 \
    -o ExitOnForwardFailure=yes \
    -n -R 80:localhost:3000 serveo.net >> "$LOG_SERVEO" 2>&1 &
  local PID=$!

  local LAST_URL=""
  local DEADLINE=$((SECONDS + 35))
  local LAST_CF_CHECK=$SECONDS
  local CF_RECHECK=${TUNNEL_CF_RECHECK_SEC:-1800}
  while kill -0 "$PID" 2>/dev/null; do
    local URL
    URL=$(grep -aoE "https://[a-z0-9-]+\.serveousercontent\.com" "$LOG_SERVEO" | tail -1 || true)

    if [ -n "$URL" ] && [ "$URL" != "$LAST_URL" ] && url_ok "$URL"; then
      publish_url "$URL"
      LAST_URL="$URL"
    fi

    # Периодически проверяем, не починился ли Cloudflare quick tunnel:
    # если да — возвращаемся на него, закрыв serveo-туннель.
    if [ -n "$LAST_URL" ] && [ $((SECONDS - LAST_CF_CHECK)) -ge "$CF_RECHECK" ]; then
      LAST_CF_CHECK=$SECONDS
      echo "$(date -Is) проверяю доступность Cloudflare quick tunnel..."
      if cloudflare_probe; then
        echo "$(date -Is) Cloudflare quick tunnel снова работает — возвращаюсь на него"
        kill "$PID" 2>/dev/null || true
        wait "$PID" 2>/dev/null || true
        return 0
      fi
    fi

    if [ -z "$LAST_URL" ] && [ "$SECONDS" -ge "$DEADLINE" ]; then
      break
    fi
    sleep 2
  done

  echo "$(date -Is) резервный туннель завершился"
  kill "$PID" 2>/dev/null || true
  wait "$PID" 2>/dev/null || true
  return 0
}

while true; do
  if ! try_cloudflare; then
    try_serveo
  fi
  sleep 3
done
