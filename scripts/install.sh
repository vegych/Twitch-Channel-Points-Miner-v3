#!/usr/bin/env bash
#
# Twitch Miner Panel — установка на Linux.
# Создаёт systemd-юниты, включает автозапуск, настраивает HTTPS для Mini App.
#
# По умолчанию (--tunnel https): поднимает прямой HTTPS на порту 8443
# с сертификатом Let's Encrypt. Если домен не указан, берётся sslip.io
# по публичному IP сервера (<ip-с-дефисами>.sslip.io). Для выпуска
# сертификата порт 80 должен быть свободен.
#
#   sudo ./install.sh
#   sudo ./install.sh --domain miner.example.com --email you@example.com
#   sudo ./install.sh --tunnel https --https-port 8443
#   sudo ./install.sh --tunnel quick
#   sudo ./install.sh --tunnel named --domain miner.example.com --tunnel-token <TOKEN>
#   sudo ./install.sh --tunnel none   # только локальная панель, без Mini App
#
set -euo pipefail

DIR="/opt/twitch-miner"
RUN_USER="${SUDO_USER:-root}"
PORT="3000"
HOST="127.0.0.1"
TUNNEL="https"
HTTPS_PORT="8443"
DOMAIN=""
EMAIL=""
TUNNEL_TOKEN=""
CF_API_TOKEN=""
CF_ACCOUNT_ID=""
BOT_TOKEN=""
CHAT_ID=""
ALLOWED_IDS=""
GEMINI_KEY=""
MINIAPP_URL=""

usage() {
  grep '^#' "$0" | sed 's/^# \{0,1\}//' | head -20
  exit 0
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir) DIR="$2"; shift 2 ;;
    --user) RUN_USER="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --host) HOST="$2"; shift 2 ;;
    --tunnel) TUNNEL="$2"; shift 2 ;;
    --https-port) HTTPS_PORT="$2"; shift 2 ;;
    --domain) DOMAIN="$2"; shift 2 ;;
    --email) EMAIL="$2"; shift 2 ;;
    --tunnel-token) TUNNEL_TOKEN="$2"; shift 2 ;;
    --cf-api-token) CF_API_TOKEN="$2"; shift 2 ;;
    --cf-account-id) CF_ACCOUNT_ID="$2"; shift 2 ;;
    --bot-token) BOT_TOKEN="$2"; shift 2 ;;
    --chat-id) CHAT_ID="$2"; shift 2 ;;
    --allowed-ids) ALLOWED_IDS="$2"; shift 2 ;;
    --gemini-key) GEMINI_KEY="$2"; shift 2 ;;
    --miniapp-url) MINIAPP_URL="$2"; shift 2 ;;
    -h|--help) usage ;;
    *) echo "Неизвестный аргумент: $1" >&2; exit 1 ;;
  esac
done

if [[ "${EUID}" -ne 0 ]]; then
  echo "Запустите через sudo: sudo ./install.sh ..." >&2
  exit 1
fi

SRC="$(cd "$(dirname "$0")" && pwd)"
if [[ ! -f "$SRC/twitch-miner" || ! -d "$SRC/dist" ]]; then
  echo "Рядом со скриптом нет twitch-miner и dist/ — распакуйте релизный архив целиком." >&2
  exit 1
fi

echo "==> Каталог: $DIR (пользователь: $RUN_USER)"
if ! id -u "$RUN_USER" >/dev/null 2>&1; then
  echo "==> Создаю системного пользователя $RUN_USER"
  useradd --system --home "$DIR" --shell /usr/sbin/nologin "$RUN_USER"
fi
mkdir -p "$DIR"
cp -f "$SRC/twitch-miner" "$DIR/twitch-miner"
chmod +x "$DIR/twitch-miner"
rm -rf "$DIR/dist"
cp -r "$SRC/dist" "$DIR/dist"
cp -f "$SRC/README.md" "$SRC/README.ru.md" "$SRC/.env.example" "$DIR/"
cp -f "$SRC/tunnel.sh" "$SRC/cloudflare_setup.py" "$DIR/"
chmod +x "$DIR/tunnel.sh" "$DIR/cloudflare_setup.py" 2>/dev/null || true

if [[ ! -f "$DIR/.env" ]]; then
  cp "$DIR/.env.example" "$DIR/.env"
fi
chmod 600 "$DIR/.env"

update_env() {
  local key="$1" value="$2" file="$3"
  if grep -q "^${key}=" "$file"; then
    awk -v k="$key" -v v="$value" 'index($0, k"=")==1 {print k "=" v; next} {print}' "$file" > "$file.tmp"
    mv "$file.tmp" "$file"
  else
    printf '%s=%s\n' "$key" "$value" >> "$file"
  fi
}

update_env HOST "$HOST" "$DIR/.env"
update_env PORT "$PORT" "$DIR/.env"
[[ -n "$BOT_TOKEN" ]] && update_env TELEGRAM_BOT_TOKEN "$BOT_TOKEN" "$DIR/.env"
[[ -n "$CHAT_ID" ]] && update_env TELEGRAM_CHAT_ID "$CHAT_ID" "$DIR/.env"
[[ -n "$ALLOWED_IDS" ]] && update_env TELEGRAM_ALLOWED_IDS "$ALLOWED_IDS" "$DIR/.env"
[[ -n "$GEMINI_KEY" ]] && update_env GEMINI_API_KEY "$GEMINI_KEY" "$DIR/.env"
[[ -n "$MINIAPP_URL" ]] && update_env MINIAPP_URL "$MINIAPP_URL" "$DIR/.env"

# Linux-сервер: Mini App включён, если есть HTTPS/туннель или явный MINIAPP_URL.
if [[ "$TUNNEL" != "none" || -n "$MINIAPP_URL" ]]; then
  update_env PANEL_LOCAL_ONLY false "$DIR/.env"
else
  update_env PANEL_LOCAL_ONLY true "$DIR/.env"
fi

# ---------------------------------------------------------------- certbot helpers
install_certbot() {
  command -v certbot >/dev/null 2>&1 && return 0
  echo "==> Устанавливаю certbot"
  if command -v apt-get >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get update -qq >/dev/null
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq certbot >/dev/null
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y -q certbot >/dev/null
  elif command -v yum >/dev/null 2>&1; then
    yum install -y -q certbot >/dev/null
  else
    echo "Не удалось установить certbot: нет apt-get/dnf/yum." >&2
    return 1
  fi
}

detect_public_ipv4() {
  local ip
  for url in "https://api.ipify.org" "https://ifconfig.me/ip" "https://icanhazip.com"; do
    ip="$(curl -fsS --max-time 10 "$url" 2>/dev/null | tr -d '[:space:]' || true)"
    if [[ "$ip" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
      printf '%s' "$ip"
      return 0
    fi
  done
  return 1
}

# ---------------------------------------------------------------- direct HTTPS (Let's Encrypt + sslip.io)
if [[ "$TUNNEL" == "https" ]]; then
  if [[ ! "$HTTPS_PORT" =~ ^[0-9]+$ ]] || [[ "$HTTPS_PORT" -lt 1 || "$HTTPS_PORT" -gt 65535 ]]; then
    echo "Некорректный --https-port: $HTTPS_PORT" >&2
    exit 1
  fi

  if [[ -z "$DOMAIN" ]]; then
    echo "==> Определяю публичный IP сервера..."
    PUBLIC_IP="$(detect_public_ipv4 || true)"
    if [[ -z "$PUBLIC_IP" ]]; then
      echo "Не удалось определить публичный IPv4. Укажите --domain <домен> или используйте --tunnel none." >&2
      exit 1
    fi
    DOMAIN="${PUBLIC_IP//./-}.sslip.io"
    echo "==> Домен для Mini App: $DOMAIN (sslip.io → $PUBLIC_IP)"
  fi

  install_certbot
  CERT_LIVE="/etc/letsencrypt/live/${DOMAIN}"
  if [[ ! -f "${CERT_LIVE}/fullchain.pem" || ! -f "${CERT_LIVE}/privkey.pem" ]]; then
    if command -v ss >/dev/null 2>&1 && ss -ltn 2>/dev/null | grep -qE '[:.]80[[:space:]]'; then
      echo "Порт 80 занят — certbot standalone не может выпустить сертификат для ${DOMAIN}." >&2
      echo "Освободите порт 80 или используйте --tunnel named с готовым HTTPS-доменом." >&2
      exit 1
    fi
    echo "==> Выпускаю сертификат Let's Encrypt для ${DOMAIN}"
    CERTBOT_ARGS=(certonly --standalone --non-interactive --agree-tos --keep-until-expiring -d "$DOMAIN" --http-01-port 80)
    if [[ -n "$EMAIL" ]]; then
      CERTBOT_ARGS+=(--email "$EMAIL")
    else
      CERTBOT_ARGS+=(--register-unsafely-without-email)
    fi
    certbot "${CERTBOT_ARGS[@]}"
  else
    echo "==> Сертификат для ${DOMAIN} уже есть — использую его"
  fi

  mkdir -p "$DIR/certs"
  cp -L "${CERT_LIVE}/fullchain.pem" "$DIR/certs/cert.pem"
  cp -L "${CERT_LIVE}/privkey.pem" "$DIR/certs/key.pem"
  chmod 644 "$DIR/certs/cert.pem"
  chmod 600 "$DIR/certs/key.pem"

  echo "==> Настраиваю автопродление сертификата"
  mkdir -p /etc/letsencrypt/renewal-hooks/deploy
  cat > /etc/letsencrypt/renewal-hooks/deploy/twitch-miner-panel.sh <<HOOK
#!/usr/bin/env bash
cp -L "${CERT_LIVE}/fullchain.pem" "${DIR}/certs/cert.pem"
cp -L "${CERT_LIVE}/privkey.pem" "${DIR}/certs/key.pem"
chmod 644 "${DIR}/certs/cert.pem"
chmod 600 "${DIR}/certs/key.pem"
systemctl restart twitch-miner
HOOK
  chmod +x /etc/letsencrypt/renewal-hooks/deploy/twitch-miner-panel.sh
  systemctl enable --now certbot.timer >/dev/null 2>&1 || true

  update_env USE_HTTPS true "$DIR/.env"
  update_env HTTPS_PORT "$HTTPS_PORT" "$DIR/.env"
  update_env HTTPS_HOST "0.0.0.0" "$DIR/.env"
  update_env PANEL_LOCAL_ONLY false "$DIR/.env"
  MINIAPP_URL="https://${DOMAIN}:${HTTPS_PORT}"
  update_env MINIAPP_URL "$MINIAPP_URL" "$DIR/.env"

  # Прямой HTTPS вместо старых туннелей.
  systemctl disable twitch-miner-tunnel >/dev/null 2>&1 || true
  systemctl stop twitch-miner-tunnel >/dev/null 2>&1 || true
  rm -f /etc/systemd/system/twitch-miner-tunnel.service
fi

# ---------------------------------------------------------------- cloudflared
install_cloudflared() {
  command -v cloudflared >/dev/null 2>&1 && return 0
  echo "==> Устанавливаю cloudflared"
  local arch
  arch="$(uname -m)"
  case "$arch" in
    x86_64|amd64) arch="amd64" ;;
    aarch64|arm64) arch="arm64" ;;
    *) echo "Неподдерживаемая архитектура: $arch" >&2; return 1 ;;
  esac

  if command -v apt-get >/dev/null 2>&1; then
    local deb="/tmp/cloudflared-${arch}.deb"
    curl -fsSL -o "$deb" "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${arch}.deb"
    dpkg -i "$deb" >/dev/null
  else
    curl -fsSL -o /usr/local/bin/cloudflared \
      "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${arch}"
    chmod +x /usr/local/bin/cloudflared
  fi
}

# ---------------------------------------------------------------- named tunnel
if [[ "$TUNNEL" == "named" ]]; then
  install_cloudflared
  if [[ -z "$TUNNEL_TOKEN" ]]; then
    if [[ -z "$CF_API_TOKEN" || -z "$CF_ACCOUNT_ID" || -z "$DOMAIN" ]]; then
      echo "Для named-туннеля нужен --tunnel-token или --cf-api-token + --cf-account-id + --domain" >&2
      exit 1
    fi
    echo "==> Создаю туннель в Cloudflare (API)"
    TUNNEL_TOKEN="$(python3 "$DIR/cloudflare_setup.py" \
      --api-token "$CF_API_TOKEN" --account-id "$CF_ACCOUNT_ID" \
      --domain "$DOMAIN" --local-port "$PORT")"
  fi
  if [[ -z "$DOMAIN" ]]; then
    echo "Внимание: --domain не задан, MINIAPP_URL не обновлён." >&2
  else
    update_env MINIAPP_URL "https://${DOMAIN}" "$DIR/.env"
  fi

  echo "==> Ставлю cloudflared как systemd-сервис"
  cloudflared service install "$TUNNEL_TOKEN" >/dev/null
  systemctl enable cloudflared >/dev/null 2>&1 || true
  systemctl restart cloudflared
  systemctl disable twitch-miner-tunnel >/dev/null 2>&1 || true
  rm -f /etc/systemd/system/twitch-miner-tunnel.service
fi

# ---------------------------------------------------------------- systemd: panel
cat > /etc/systemd/system/twitch-miner.service <<EOF
[Unit]
Description=Twitch Channel Points Miner (panel + Telegram bot)
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
Type=simple
User=${RUN_USER}
WorkingDirectory=${DIR}
Environment=NODE_ENV=production
ExecStart=${DIR}/twitch-miner
Restart=always
RestartSec=5
# Данные (config.json, logs.json, .env) лежат рядом с бинарником.
EOF

# ---------------------------------------------------------------- systemd: quick tunnel
if [[ "$TUNNEL" == "quick" ]]; then
  install_cloudflared
  cat > /etc/systemd/system/twitch-miner-tunnel.service <<EOF
[Unit]
Description=Cloudflare quick tunnel for Twitch Miner
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
Type=simple
ExecStart=${DIR}/tunnel.sh
Restart=always
RestartSec=5
EOF
  systemctl enable twitch-miner-tunnel >/dev/null
  systemctl restart twitch-miner-tunnel
fi

if [[ "$TUNNEL" == "none" ]]; then
  systemctl disable twitch-miner-tunnel >/dev/null 2>&1 || true
  systemctl stop twitch-miner-tunnel >/dev/null 2>&1 || true
fi

chown -R "$RUN_USER":"$RUN_USER" "$DIR" 2>/dev/null || true

systemctl daemon-reload
systemctl enable twitch-miner >/dev/null
systemctl restart twitch-miner

sleep 2
echo
echo "==> Готово"
systemctl --no-pager --lines=0 status twitch-miner | head -5 || true
echo
echo "Локальная панель: http://${HOST}:${PORT}"
if [[ "$TUNNEL" == "https" ]]; then
  echo "Mini App (HTTPS): ${MINIAPP_URL}"
  echo "Сертификат: Let's Encrypt, автопродление через certbot.timer."
elif [[ "$TUNNEL" == "quick" ]]; then
  echo "URL Mini App появится в ${DIR}/.env (MINIAPP_URL) через ~10 секунд."
  echo "Смотреть: grep MINIAPP_URL ${DIR}/.env"
elif [[ "$TUNNEL" == "named" ]]; then
  echo "Mini App: https://${DOMAIN:-<ваш домен>}"
fi
echo "Логи: journalctl -u twitch-miner -f"
