# Twitch Miner Panel

Self-hosted Twitch Channel Points miner with a Telegram Mini App, AI-powered predictions, automatic drops, raids and watch streaks.

This is a fork/rewrite of the classic Twitch Channel Points Miner idea: the mining engine runs locally or on your own server, the interface is a browser/WebView panel, and Telegram can be used only for logs or as a Mini App.

## Features

- **Watch time and points** — player session emulation (spade + HLS chunks), up to two channels at once.
- **Watch streaks** — queue, per-day deduplication, priority by progress and channel balance.
- **Drops** — only `WATCH` campaigns; one pinned channel per campaign; playback session is cached so Twitch actually counts minutes.
- **Chests, raids, moments** — claimed from real PubSub events, no timers or fake data.
- **AI predictions** — two chat-analysis passes, Gemini or any OpenAI-compatible API (OpenAI, DeepSeek, Ollama).
- **Bet controls** — strategy, limits, stealth, and bet timing:
  - N seconds before the window closes;
  - N seconds after it opens;
  - when N% of the window remains.
- **Plain watch order** — points descending/ascending, follow date, or random.
- **Telegram bot** — the same log lines as the panel, event filters, `/start`, `/panel`, `/pause`, `/resume`.
- **Mini App** — authorization by Telegram `initData`; browser login is disabled by default.
- **Local interface** — `OPEN_BROWSER=true` opens the panel in a browser at startup; Telegram then only forwards logs.
- **No hardcoded channels** — the channel list is synchronized from your Twitch follows.

## Requirements

- Linux x64 (glibc) or Windows x64.
- A Telegram bot token and your Telegram chat id.
- Optional: a Cloudflare account and a domain for a permanent Mini App URL.
- Node.js is **not** required for release builds — the Linux binary and Windows `.exe` are self-contained.

## Linux quick start

```bash
mkdir -p twitch-miner
tar -xzf twitch-miner-linux-x64.tar.gz -C twitch-miner
cd twitch-miner
sudo bash ./install.sh --tunnel quick --bot-token "123456:ABC..." --chat-id 123456789
```

What the installer does:

1. copies the binary, `dist/`, docs and scripts to `/opt/twitch-miner`;
2. creates `.env` from `.env.example` (existing `.env` is never overwritten);
3. installs `cloudflared` if missing;
4. registers and enables `twitch-miner.service` in systemd;
5. for `--tunnel quick` also registers `twitch-miner-tunnel.service`;
6. starts everything and prints the status.

Useful options:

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

After ~10 seconds the quick tunnel URL appears in `.env`:

```bash
grep MINIAPP_URL /opt/twitch-miner/.env
```

Open your bot in Telegram and press **Start**. The Mini App button uses `MINIAPP_URL`.

### Service management

```bash
systemctl status twitch-miner
journalctl -u twitch-miner -f
systemctl restart twitch-miner
systemctl stop twitch-miner
```

`Restart=always`, `RestartSec=5` and `StartLimitIntervalSec=0` are set, so the miner survives crashes, SSH disconnects and reboots.

## Cloudflare: quick tunnel or your own domain

### Quick tunnel (default)

Free `*.trycloudflare.com` URL, no account required. The address changes when the tunnel restarts, and `tunnel.sh` automatically updates `MINIAPP_URL` and restarts the panel.

```bash
sudo bash ./install.sh --tunnel quick ...
```

### Named tunnel with your domain

Create a tunnel in the Cloudflare dashboard (or let the script create it), point a hostname to `http://localhost:3000`, then install with a tunnel token:

```bash
sudo bash ./install.sh --tunnel named \
  --domain miner.example.com \
  --tunnel-token "eyJhIjoi..."
```

Or create the tunnel, DNS record and configuration through the API:

```bash
sudo bash ./install.sh --tunnel named \
  --domain miner.example.com \
  --cf-api-token "CF_API_TOKEN" \
  --cf-account-id "ACCOUNT_ID"
```

The API token needs `Account → Cloudflare Tunnel → Edit`, `Zone → DNS → Edit`, `Zone → Zone → Read`.

`MINIAPP_URL` will be set to `https://miner.example.com`.

### No tunnel

```bash
sudo bash ./install.sh --tunnel none ...
```

Use nginx/Caddy or your own reverse proxy with HTTPS; set `MINIAPP_URL` manually.

## Windows quick start

1. Unpack `twitch-miner-windows-x64.zip`.
2. Copy `.env.example` to `.env`. For a local interface without the Telegram Mini App:
   ```ini
   PANEL_BROWSER_DISABLED=false
   OPEN_BROWSER=true
   # recommended if other users share the PC:
   PANEL_PASSWORD=your-password
   ```
   For Telegram logs, fill in `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
3. Run `twitch-miner.exe`. With `OPEN_BROWSER=true` the browser opens automatically.

Data (`config.json`, `logs.json`, `points.json`, `bets.json`, `certs/`, `.env`) is stored in the folder with the executable. The panel listens on `http://127.0.0.1:3000` only by default.

For a public HTTPS Mini App on Windows, use Cloudflare Tunnel:

```powershell
cloudflared tunnel --url http://127.0.0.1:3000
```

Put the resulting URL into `MINIAPP_URL` and restart the exe.

> The executable is not code-signed. Windows SmartScreen/Defender may ask for confirmation — choose “More info → Run anyway” if you trust the build.

## Android (POC)

A standalone APK: the same Node server runs inside the app and the UI opens in a WebView. No PC is needed; Telegram is used only for logs.

- Build instructions: [`android/README.md`](android/README.md).
- Requires `arm64-v8a`, Android 8+.
- The app holds a foreground service, wake lock and Wi-Fi lock.
- Battery and traffic usage will be higher than usual: keep the phone charging and on Wi-Fi.
- Do not run the PC version and the Android version at the same time with the same Twitch account and Telegram bot.
- This is a POC build; regular releases need a permanent keystore.

## Telegram setup

1. Create a bot with [@BotFather](https://t.me/BotFather) and copy the token.
2. Get your numeric id via [@getmyid_bot](https://t.me/getmyid_bot) (or any similar bot).
3. Put both into `.env` (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`).
4. Restart the service. The bot sets the Mini App menu button from `MINIAPP_URL`.
5. Open the bot, press **Start**, then **Open panel**.

`TELEGRAM_ALLOWED_IDS` limits who can control the bot (comma-separated). Keep it set if the bot is public.

## Twitch authorization

The panel uses Twitch device flow:

1. Open the bot → **Panel** (or the local panel if browser access is enabled).
2. Add an account and follow the device-code link.
3. Channels are synchronized from your follows; no channel names are hardcoded.

## Security

- `config.json` contains OAuth tokens; `.env` contains bot and AI keys. Both are created with owner-only permissions and are excluded from git.
- Keep `PANEL_BROWSER_DISABLED=true` and `HOST=127.0.0.1` unless you deliberately expose the panel.
- Do not run the Python TCPM and this miner on the same account at the same time.
- Back up `config.json` before upgrades.

## Building from source

```bash
npm install
npm run build          # dist/ + server.mjs + server.cjs
npm run build:linux    # release/twitch-miner-linux-x64.tar.gz
npm run build:windows  # release/twitch-miner-windows-x64.zip
```

Requirements for building: Node.js 20.19+ (or 22.12+), npm, `tar`.

The Linux and Windows binaries are produced with `@yao-pkg/pkg`; no Node.js runtime is needed on the target machine.

## Project layout

```
server.ts              HTTP/WS server, REST API, Mini App auth
server/miner.ts        watch scheduler, streaks, predictions, raids
server/watch.ts        player session, spade, HLS chunks
server/drops.ts        campaigns, progress, claims
server/twitch/         GQL, Helix, PubSub, device flow
server/telegram/       bot, events, commands
src/                   React panel (Mini App)
scripts/               release builds, installer, Cloudflare helpers
```

## Languages

The panel, Telegram bot and key notifications support six languages:

| Code | Language |
|---|---|
| `ru` | Русский |
| `en` | English |
| `es` | Español |
| `de` | Deutsch |
| `zh` | 中文 |
| `fr` | Français |

Switch the language in **Settings → language selector** (top right). The choice is stored in `config.json → minerSettings.language` and is applied to the Mini App, bot commands and event notifications without restarting the service.

UI strings live in `src/i18n.ts`, server messages in `server/i18n.ts` — add a new phrase there to extend the translation.

## Time zone

The **“farmed today”** counter resets at 00:00 in the selected IANA time zone. Default: `Europe/Moscow`.

Change it in **Settings → Priority & IRC → Time zone**. The setting is stored as `minerSettings.timezone` and applies to all accounts; it also affects day boundaries in the points history and the “streak today” flag.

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

The panel will show daily earnings per channel (last 90 days) and merge new events automatically.

## Proxy

Two layers are supported: a **global default proxy** and **per-account proxy profiles**.

**Settings → Accounts → 🌐 Proxy profiles** — add any number of HTTP/HTTPS proxies:

```
http://user:pass@host:8080
https://host:443
```

**Settings → Accounts → Proxy of this account** — choose a primary profile and optional fallbacks. Each account can send only the parts it needs through the proxy:

- **Twitch** — GQL, Helix, HLS segments, PubSub WebSocket, IRC;
- **AI** — Gemini / OpenAI-compatible requests;
- **Telegram** — Bot API.

Selected proxies are tried in order. If a proxy is unreachable or rejects authorization, the next one is used; if all fail, that request goes directly so farming does not stop. A failed proxy is retried after one minute. Changing a binding reconnects PubSub/IRC so the whole account keeps one egress route.

The global proxy in **Settings → Priority & IRC** is used by accounts without a personal binding. `PROXY_URL` in `.env` overrides the global setting. The global proxy is applied at startup; restart the service after changing it, while per-account profiles apply immediately.

- Cloudflare Tunnel is a separate process and is not affected.
- SOCKS5/VLESS are not accepted directly: run sing-box/Xray and point the field to its local HTTP inbound, e.g. `http://127.0.0.1:1081`.

## Updates

The panel checks the latest stable GitHub release on startup and every 6 hours.

- When a newer version appears, a single message is sent to Telegram and written to the panel log:
  `🔔 Update available v1.2.2 (installed v1.2.1): <release link>`
- The notification is sent once per version; the mark is stored in `updates.json` and survives restarts.
- A green `⬆ vX.Y.Z` badge appears next to the current version in the panel header and links to the release.
- The check uses the global proxy or the first enabled account proxy profile, and retries directly if the proxy is unavailable.

## Credits and borrowed ideas

This project is an independent TypeScript implementation: no source code was copied. The following projects inspired formats, algorithms and UI concepts:

| Project | What was borrowed |
|---|---|
| **Twitch Channel Points Miner v2** (`rdavydov/Twitch-Channel-Points-Miner-v2`) | Log formats (`🚀 +10 → …`, `📊 EventPrediction …`), the streamer-settings cascade, device-flow authorization, bet strategies and streamer priority ideas |
| **TwitchDropsMiner** (`DevilXD/TwitchDropsMiner`) | Drop mining through one cached playback session per stream, HEAD requests for every HLS segment, choosing the lowest quality from the last playlist entry, scheduling by remaining minutes |
| **TCPM forks/derivatives** (Timonade, mpforce1, zarmstrong — referenced in the UI) | Ideas for AI prediction hooks and analytics panels; only concepts are shown, not their code |

Everything else — the Node.js backend, Telegram Mini App, AI advisor, scheduler and builds — is original.

## Disclaimer

Automating Twitch viewing may violate the Twitch Terms of Service. Use at your own risk, preferably on an account you can afford to lose. The authors provide no warranty.
