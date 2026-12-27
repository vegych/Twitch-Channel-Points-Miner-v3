# Twitch Channel Points Miner v3 (TCPM v3)

Twitch Channel Points miner that runs on your own computer or server. It farms points, watch streaks, drops, chests, raids and predictions, and uses AI to help with prediction bets. The interface is a local web panel (browser or app window); Telegram only forwards logs.

This is a TypeScript rewrite of the original Twitch Channel Points Miner idea. There is no 2FA: the local panel opens without a password, and the Mini App signs in through Telegram.

## Features

- Watches up to two channels at once and collects points by emulating a player session (spade + HLS chunks).
- Handles watch streaks, including the queue and per-day deduplication.
- Farms `WATCH` drops, with one pinned channel per campaign and a cached playback session so Twitch counts the minutes.
- Claims chests, raids and moments from real PubSub events. No timers or fake data.
- Asks AI to analyze the prediction chat in two passes. Works with Gemini or any OpenAI-compatible API (OpenAI, DeepSeek, Ollama).
- Bet controls: strategy, limits, stealth, and timing N seconds before the window closes, N seconds after it opens, or when N% of the window remains.
- Plain watch order: points high to low or low to high, follow date, random, or your own channel order.
- Telegram bot forwards log lines and installs the Mini App menu button when `MINIAPP_URL` is set. It does not take chat commands.
- Local panel: exe and APK open the UI without a password and listen on `127.0.0.1` by default.
- Channel list comes from your Twitch follows; nothing is hardcoded.

## Requirements

- Linux x64 (glibc) or Windows x64.
- A Telegram bot token and your Telegram chat id.
- Optional: an always-on PC, mini-PC or VPS for 24/7 farming.
- Node.js is not needed for release builds. The Linux binary and Windows `.exe` are self-contained.

## Linux quick start

```bash
mkdir -p twitch-miner
tar -xzf TCPM-v3-linux-x64.tar.gz -C twitch-miner
cd twitch-miner
sudo bash ./install.sh --bot-token "123456:ABC..." --chat-id 123456789
```

By default the installer puts the panel behind direct HTTPS on port 8443 with a Let's Encrypt certificate:

- if `--domain` is omitted, the installer detects the server's public IPv4 and uses `<ip-with-dashes>.sslip.io`;
- port 80 must be free for the initial HTTP-01 check;
- with `--domain your.domain`, the DNS record must already point to the server's IP;
- `--email you@example.com` is optional, `--https-port` changes 8443;
- `certbot.timer` renews the certificate and the deploy hook copies it into `certs/` and restarts `twitch-miner`;
- the local panel stays on `http://127.0.0.1:3000`; `.env` gets `USE_HTTPS=true`, `HTTPS_PORT=8443`, `HTTPS_HOST=0.0.0.0`, `PANEL_LOCAL_ONLY=false` and `MINIAPP_URL=https://<domain>:8443`.

What the installer does:

1. copies the binary, `dist/`, docs and scripts to `/opt/twitch-miner`;
2. creates `.env` from `.env.example` (existing `.env` is never overwritten);
3. installs `certbot` if missing, obtains the certificate and configures its renewal hook;
4. registers and enables `twitch-miner.service` in systemd;
5. starts everything and prints the status and Mini App URL.

Useful options:

```bash
sudo bash ./install.sh \
  --dir /opt/twitch-miner \
  --port 3000 \
  --https-port 8443 \
  --domain miner.example.com \
  --email you@example.com \
  --bot-token "..." \
  --chat-id 123456789 \
  --allowed-ids "123456789" \
  --gemini-key "AIza..."
```

Other modes: `--tunnel quick` (Cloudflare quick tunnel), `--tunnel named ...` (own Cloudflare tunnel), `--tunnel none` (local panel only, no Mini App). The local panel opens without a password; the Mini App authenticates through Telegram.

### Service management

```bash
systemctl status twitch-miner
journalctl -u twitch-miner -f
systemctl restart twitch-miner
systemctl stop twitch-miner
```

The service uses `Restart=always`, `RestartSec=5` and `StartLimitIntervalSec=0`, so it comes back after a crash, an SSH disconnect or a reboot.

## Windows quick start

1. Unpack `TCPM-v3-windows-x64.zip`.
2. Copy `.env.example` to `.env`. For the local interface:
   ```ini
   OPEN_BROWSER=true
   PANEL_LOCAL_ONLY=true
   ```
   For Telegram logs, fill in `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
3. Run `TCPM-v3.exe`. On Windows the panel opens as a standalone app window through Edge or Chrome in `--app` mode, using its own profile. If neither browser is installed, it opens in the default browser. Set `OPEN_BROWSER=false` to turn off auto-open.

Data (`config.json`, `logs.json`, `points.json`, `bets.json`, `certs/`, `.env`) is stored in the folder with the executable. By default the panel only listens on `http://127.0.0.1:3000`.

Keep the panel local: don't forward the port. Requests through Cloudflare or from anything other than localhost are blocked.

> The executable is not code-signed. Windows SmartScreen/Defender may ask for confirmation — choose “More info → Run anyway” if you trust the build.

## Android (POC)

The APK runs the same Node server inside the app and shows the UI in a WebView. It does not need a PC; Telegram is only used for logs.

- Build instructions: [`android/README.md`](android/README.md).
- Requires `arm64-v8a`, Android 8+.
- The app keeps a foreground service, wake lock and Wi-Fi lock running.
- Expect higher battery and traffic use. Keep the phone charging and on Wi-Fi.
- Don't run the PC version and the Android version at the same time with the same Twitch account and Telegram bot.
- This is a POC build. Regular releases need a permanent keystore.

## Telegram setup

1. Create a bot with [@BotFather](https://t.me/BotFather) and copy the token.
2. Get your numeric id via [@getmyid_bot](https://t.me/getmyid_bot) (or any similar bot).
3. Put both into `.env` (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`) or into the panel settings.
4. Restart the service. The bot forwards logs; if `MINIAPP_URL` is set it also installs the Mini App menu button. There are no chat commands.

## Mini App (Linux)

On Linux `install.sh` does this by default with direct HTTPS: it obtains a Let's Encrypt certificate, sets `USE_HTTPS=true`, `HTTPS_PORT=8443`, `PANEL_LOCAL_ONLY=false` and `MINIAPP_URL`, and the bot adds the menu button. Manual setup:

```ini
PANEL_LOCAL_ONLY=false
TELEGRAM_BOT_TOKEN=123456:ABC...
TELEGRAM_ALLOWED_IDS=your_telegram_id
MINIAPP_URL=https://your-tunnel
```

1. Run an HTTPS tunnel to `127.0.0.1:3000`.
2. Put its URL into `MINIAPP_URL` and restart the panel.
3. The bot installs the Mini App menu button.

The Mini App doesn't need a manual password. Telegram signs `initData`, and the server checks the signature and your id. For a regular remote browser, also set `PANEL_PASSWORD`.

The Windows exe and Android APK don't use the Mini App. They have a local UI and only send logs to Telegram.

## Twitch authorization

The panel uses Twitch device flow:

1. Open the local panel.
2. Add an account and follow the device-code link.
3. Channels are synchronized from your follows; no channel names are hardcoded.

## Security

- `config.json` holds OAuth tokens and `.env` holds bot and AI keys. Both are created with owner-only permissions and excluded from git.
- Local exe and APK don't ask for a password; localhost requests skip auth.
- The Mini App doesn't ask for a password either. The server verifies Telegram `initData` and, if set, `TELEGRAM_ALLOWED_IDS`.
- For a remote browser outside Telegram, set `PANEL_PASSWORD` and `PANEL_LOCAL_ONLY=false`.
- 2FA/TOTP has been removed.
- Don't expose the port without `PANEL_PASSWORD` or the Mini App.
- Don't run the Python TCPM and this miner on the same account at the same time.
- Back up `config.json` before upgrading.

## Building from source

```bash
npm install
npm run build          # dist/ + server.mjs + server.cjs
npm run build:linux    # release/TCPM-v3-linux-x64.tar.gz
npm run build:windows  # release/TCPM-v3-windows-x64.zip
```

Requirements for building: Node.js 20.19+ (or 22.12+), npm, `tar`.

The Linux and Windows binaries are produced with `@yao-pkg/pkg`; no Node.js runtime is needed on the target machine.

## Project layout

```
server.ts              HTTP/WS server, REST API, localhost guard
server/miner.ts        watch scheduler, streaks, predictions, raids
server/watch.ts        player session, spade, HLS chunks
server/drops.ts        campaigns, progress, claims
server/twitch/         GQL, Helix, PubSub, device flow
server/telegram/       bot, events, commands
src/                   React panel (browser/WebView UI)
scripts/               release builds, installer, Cloudflare helpers
```

## Languages

The panel, Telegram bot and main notifications are available in six languages:

| Code | Language |
|---|---|
| `ru` | Русский |
| `en` | English |
| `es` | Español |
| `de` | Deutsch |
| `zh` | 中文 |
| `fr` | Français |

Pick a language in Settings (top right). The choice is saved in `config.json → minerSettings.language` and applies to the panel and notifications without a restart.

UI strings live in `src/i18n.ts`; server messages live in `server/i18n.ts`. Add a phrase there to extend the translation.

## Time zone

The “farmed today” counter resets at 00:00 in the selected IANA time zone. The default is `Europe/Moscow`.

You can change it in Settings → Priority & IRC → Time zone. The value is stored as `minerSettings.timezone`, applies to all accounts, and also sets the day boundaries for points history and the “streak today” flag.

### Importing history from the old Python miner

If you still have the TCPM `analytics/<username>/*.json` files, you can import the daily earnings history:

```bash
python3 import-analytics.py \
  --analytics /root/Twitch-Channel-Points-Miner-v2/analytics/<username> \
  --account-id <account_id> \
  --out /root/twitch-miner/channel-history.json \
  --timezone Europe/Moscow
systemctl restart twitch-miner
```

The panel shows daily earnings per channel for the last 90 days and merges new events as they arrive.

## Proxy

There are two layers: a global default proxy and per-account proxy profiles.

In Settings → Accounts → 🌐 Proxy profiles you can add any number of HTTP/HTTPS proxies:

```
http://user:pass@host:8080
https://host:443
```

In Settings → Accounts → Proxy of this account, choose a primary profile and optional fallbacks. Each account can route only the traffic it needs through the proxy:

- Twitch: GQL, Helix, HLS segments, PubSub WebSocket, IRC.
- AI: Gemini or OpenAI-compatible requests.
- Telegram: Bot API.

Proxies are tried in order. If one is unreachable or rejects authorization, the next one is used. If all fail, the request goes direct so farming keeps running. A failed proxy is retried after one minute. Changing a binding reconnects PubSub and IRC so the whole account keeps one egress route.

Accounts without a personal binding use the global proxy from Settings → Priority & IRC. `PROXY_URL` in `.env` overrides the global setting. The global proxy is read at startup, so restart the service after changing it; per-account profiles apply right away.

- Cloudflare Tunnel is no longer used and external requests are blocked.
- SOCKS5 and VLESS aren't accepted directly. Run sing-box or Xray and point the field to its local HTTP inbound, for example `http://127.0.0.1:1081`.

## Updates

The panel checks the latest stable GitHub release at startup and every 6 hours.

- When a newer version is available, it sends one Telegram message and writes the same line to the panel log:
  `🔔 Update available v1.2.2 (installed v1.2.1): <release link>`
- Each version is announced once. The marker is stored in `updates.json` and survives restarts.
- A green `⬆ vX.Y.Z` badge appears next to the current version in the panel header and links to the release.
- The check goes through the global proxy or the first enabled account proxy profile. If the proxy is unavailable, it retries directly.

## Credits and borrowed ideas

This is a separate TypeScript implementation; no source code was copied. These projects inspired some formats, algorithms and UI ideas:

| Project | What inspired it |
|---|---|
| Twitch Channel Points Miner v2 (`rdavydov/Twitch-Channel-Points-Miner-v2`) | Log formats (`🚀 +10 → …`, `📊 EventPrediction …`), the streamer-settings cascade, device-flow authorization, bet strategies and streamer priority |
| TwitchDropsMiner (`DevilXD/TwitchDropsMiner`) | Drop mining with one cached playback session per stream, HEAD requests for each HLS segment, picking the lowest quality from the last playlist entry, scheduling by remaining minutes |
| TCPM forks and derivatives (Timonade, mpforce1, zarmstrong, referenced in the UI) | Ideas for AI prediction hooks and analytics panels; only the concepts are used, not their code |

The Node.js backend, Telegram log forwarding, AI advisor, scheduler and builds are original work.

## Disclaimer

Automating Twitch viewing may violate the Twitch Terms of Service. Use it at your own risk, preferably on an account you can afford to lose. The authors provide no warranty.
