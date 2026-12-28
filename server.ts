/**
 * Twitch Channel Points Miner — сервер панели.
 *
 * Что изменено по сравнению с прежней версией:
 *  - единый Client-ID (TV-клиент) и правильные заголовки для GQL/Helix;
 *  - device flow с refresh-токеном и автообновлением;
 *  - пакетные запросы + кеш (Twitch не отдаёт 200 каналов за один раз);
 *  - PubSub: сундуки и предикшны приходят событиями, а не таймерами;
 *  - ИИ-ставки через реальный баланс канала, с лимитами и записью истории;
 *  - удалён фейковый /api/twitch/verify-2fa (он выдавал случайный «токен»).
 */

import express, { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import http from 'http';
import https from 'https';
import { spawn } from 'node:child_process';
import selfsigned from 'selfsigned';
import dotenv from 'dotenv';
import { WebSocketServer, WebSocket } from 'ws';

import { ConfigStore, accountToken, normalizeToken } from './server/store';
import type { AccountRecord } from './server/store';
import { AccountRegistry, monitor, stableDeviceId } from './server/monitor';
import { startDeviceFlow, pollDeviceFlow } from './server/twitch/device-flow';
import type { DeviceFlowSession } from './server/twitch/device-flow';
import { getAllFollowed, getCurrentUser } from './server/twitch/helix';
import { TwitchGql } from './server/twitch/gql';
import type { PredictionEvent } from './server/twitch/pubsub';
import { BetStore } from './server/bets';
import { PointsStats } from './server/points-stats';
import { StreakStore } from './server/streaks';
import { AiAdvisor } from './server/ai/advisor';
import { computeStake, oddsFor, stakeFor } from './server/ai/strategy';
import { MinerManager } from './server/miner';
import { resolveStreamerSettings } from './server/streamer-settings';
import { bus, emitEvent, history, initHistory, log } from './server/bus';
import { applyProxy, anyProxyChain, telegramProxyChain } from './server/proxy';
import { TelegramBot } from './server/telegram/bot';
import { classifyTelegramEvent } from './server/telegram/events';
import { normalizeLanguage } from './server/i18n';
import { checkPassword, clearCookie, isPasswordEnabled, sessionCookie, sessionInfo } from './server/auth';
import { validateInitData, diagnoseInitData } from './server/telegram/auth';
import { getUpdateInfo, markPendingRestart, startUpdateChecks } from './server/updates';
import { installReleaseUpdate } from './server/autoupdate';

// Портативная сборка (pkg/SEA) запускается как .exe: данные и .env лежат
// рядом с исполняемым файлом, а не в текущем каталоге проводника.
const PACKAGED =
  Boolean((process as any).pkg) ||
  !process.argv[1] ||
  !/\.(mjs|cjs|js|ts)$/i.test(process.argv[1]);
const ROOT = path.resolve(
  process.env.MINER_DATA_DIR ||
    (PACKAGED ? path.dirname(process.execPath) : process.cwd()),
);
dotenv.config({ path: path.join(ROOT, '.env') });
if (PACKAGED && !process.env.NODE_ENV) process.env.NODE_ENV = 'production';

const app = express();
const PORT = Number(process.env.PORT ?? 3000);
/** По умолчанию localhost: наружу панель отдаёт только туннель/nginx. */
const HOST = process.env.HOST ?? '127.0.0.1';

app.use(express.json({ limit: '16mb' }));

// ---------------------------------------------------------------- инфраструктура

const store = new ConfigStore(path.join(ROOT, 'config.json'));
const registry = new AccountRegistry(store);
const bets = new BetStore(path.join(ROOT, 'bets.json'));
const pointsStats = new PointsStats(
  path.join(ROOT, 'points.json'),
  path.join(ROOT, 'channel-history.json'),
);
const streaks = new StreakStore(path.join(ROOT, 'streaks.json'));

// Ключ ИИ: приоритет у .env, но панель тоже умеет его хранить (aiSettings).
const startupConfig = store.readSync();
pointsStats.setTimezone(startupConfig.minerSettings?.timezone);
// Прокси должен быть применён до первого запроса к Twitch/ИИ/Telegram.
const proxyState = applyProxy(process.env.PROXY_URL || startupConfig.proxy?.url);
if (proxyState.enabled) {
  log('success', '🌐 Исходящий HTTP-прокси включён', { category: 'SYSTEM' });
}
const panelAi = readPanelAiSettings(startupConfig);

// История логов восстанавливается до старта HTTP, чтобы панель сразу её увидела.
initHistory(path.join(ROOT, 'logs.json'));

const advisor = new AiAdvisor({
  geminiApiKey: process.env.GEMINI_API_KEY || panelAi.apiKey,
  geminiModel: process.env.GEMINI_MODEL || panelAi.model,
  baseUrl: process.env.AI_BASE_URL || panelAi.baseUrl,
  apiKey: process.env.AI_API_KEY || panelAi.apiKey,
  model: process.env.AI_MODEL || panelAi.model,
  minConfidence: Number(process.env.AI_MIN_CONFIDENCE ?? panelAi.minConfidence ?? 0),
});

function readPanelAiSettings(config: any) {
  const globalAi = (config?.ai ?? {}) as Record<string, any>;
  const accountAi =
    (config?.accounts ?? [])
      .map((account: any) => account?.betSettings?.aiSettings)
      .find((value: any) => value && (value.apiKey || value.modelName)) ?? {};

  const endpoint = String(globalAi.baseUrl ?? accountAi.endpointUrl ?? '');
  // endpointUrl по умолчанию в панели — Gemini. Для OpenAI-совместимых API
  // (OpenAI/OpenRouter/Ollama) этот адрес в baseUrl попадать не должен.
  const baseUrl = endpoint && !/googleapis\.com/i.test(endpoint) ? endpoint : undefined;

  return {
    apiKey: String(globalAi.apiKey ?? accountAi.apiKey ?? '').trim() || undefined,
    model: String(globalAi.model ?? accountAi.modelName ?? '').trim() || undefined,
    baseUrl,
    minConfidence: Number(accountAi.confidenceThreshold ?? 0),
  };
}

const miner = new MinerManager({ store, registry, monitor, advisor, bets, points: pointsStats, streaks, stateDir: ROOT });

/** Активные предикшны, собранные из PubSub (для панели и ручных ставок). */
const activePredictions = new Map<string, PredictionEvent>();
bus.on('event', (event: any) => {
  if (event?.type !== 'prediction' || !event.event) return;
  if (event.kind === 'event-resolved' || event.kind === 'event-canceled') {
    activePredictions.delete(event.event.id);
  } else {
    activePredictions.set(event.event.id, event.event);
  }
});

// ------------------------------------------------------------------ Telegram
// Бот пересылает логи. Если задан MINIAPP_URL — ставит кнопку Mini App.
// Команд в чате нет: управление только через панель.

// true — панель только локально (exe/apk). Mini App требует false.
// Windows exe и Android всегда локальные, даже если в .env остались старые значения.
const windowsExe = PACKAGED && process.platform === 'win32';
const android = process.platform === 'android';
const localOnly = windowsExe || android || process.env.PANEL_LOCAL_ONLY !== 'false';
// Кнопка «Обновить» в Telegram: только Linux-сервер, запущенный через node server.mjs.
const canSelfUpdate = process.platform === 'linux' && !PACKAGED && !android;
const systemdManaged = Boolean(process.env.INVOCATION_ID || process.env.JOURNAL_STREAM);

const startupTelegram = startupConfig.telegram ?? {};
const telegramToken =
  process.env.TELEGRAM_BOT_TOKEN || String(startupTelegram.token ?? '').trim();
const telegramChatId =
  process.env.TELEGRAM_CHAT_ID || String(startupTelegram.chatId ?? '').trim();
const telegramAllowedIds = (process.env.TELEGRAM_ALLOWED_IDS ?? '')
  .split(',')
  .map((value) => Number(value.trim()))
  .filter((value) => Number.isFinite(value) && value > 0);

const telegramBot = new TelegramBot({
  token: telegramToken,
  chatId: telegramChatId,
  miniAppUrl: localOnly ? undefined : process.env.MINIAPP_URL,
  getLanguage: () => normalizeLanguage(store.readSync().minerSettings?.language),
  getProxyChain: () => telegramProxyChain(store.readSync()),
  // Панель хранит выбранные события в minerSettings.notifications.telegram.events.
  isEventEnabled: async (event: any) => {
    const config = await store.read();
    const events = config.minerSettings?.notifications?.telegram?.events;
    const type = classifyTelegramEvent(event);

    // Системные/служебные строки в Telegram не дублируем (в панели они остаются).
    // Исключения — новая версия и подтверждение установленного обновления.
    if (!type) return Boolean(event?.updateAvailable || event?.updateInstalled);

    if (!Array.isArray(events) || events.length === 0) return true;
    // Совместимость с ранним id события рассуждений ИИ.
    if (type === 'AI_REASONING' && events.includes('AI_UNSURE') && !events.includes('AI_REASONING')) {
      return true;
    }
    return events.includes(type);
  },
  // Самообновление по кнопке под уведомлением о релизе (только Linux + node server.mjs).
  onUpdate: canSelfUpdate
    ? async (tag: string) => {
        const result = await installReleaseUpdate(ROOT, tag, () => anyProxyChain(store.readSync()));
        if (result.ok && result.restart) {
          const cleanTag = tag.replace(/^v/i, '');
          markPendingRestart(ROOT, cleanTag);
          if (!systemdManaged) {
            return {
              ...result,
              restart: false,
              message: `${result.message}. Перезапустите панель вручную, чтобы применить изменения.`,
            };
          }
        }
        return result;
      }
    : undefined,
  restartAfterUpdate:
    canSelfUpdate && systemdManaged
      ? () => {
          // Сбрасываем буфер поинтов на диск, затем выходим — systemd
          // (Restart=always) поднимет процесс с новым server.mjs.
          void pointsStats
            .flush()
            .catch(() => undefined)
            .finally(() => setTimeout(() => process.exit(0), 800));
        }
      : undefined,
});

if (telegramBot.enabled) {
  telegramBot.start();
  bus.on('event', (event: any) => telegramBot.notify(event));
  // В Telegram/панель эту служебную строку не отправляем — только в journal.
  console.log(`[telegram] бот запущен${telegramChatId ? '' : ' (без chat_id)'}`);
}

// Проверка обновлений: первая через 10 секунд, дальше раз в 6 часов.
// Если GitHub недоступен напрямую, берём первый профиль прокси аккаунтов.
startUpdateChecks(ROOT, () => anyProxyChain(store.readSync()));

// ---------------------------------------------------------------- доступ
// Локальные exe/APK открывают панель без пароля.
// Удалённый доступ (Mini App / браузер) требует авторизации:
//  - Mini App — подпись Telegram initData (без ручного пароля);
//  - обычный браузер — PANEL_PASSWORD, если задан.
function isLocalRequest(socket: { remoteAddress?: string }, headers: Record<string, unknown>): boolean {
  const remote = socket.remoteAddress ?? '';
  const loopback =
    remote === '127.0.0.1' ||
    remote === '::1' ||
    remote === '::ffff:127.0.0.1';
  const viaCloudflare = Boolean(headers['cf-ray'] || headers['cf-connecting-ip']);
  return loopback && !viaCloudflare;
}

function telegramUserFrom(req: Request) {
  if (!telegramToken) return null;
  return validateInitData(req.header('x-telegram-init-data') ?? undefined, telegramToken, {
    allowedIds: telegramAllowedIds.length > 0 ? telegramAllowedIds : undefined,
  });
}

const remoteAuthAvailable = Boolean(telegramToken || isPasswordEnabled());

app.post('/api/auth/login', (req: Request, res: Response) => {
  if (!isPasswordEnabled()) {
    res.status(400).json({ success: false, error: 'Пароль не задан: используйте Mini App или локальную панель' });
    return;
  }
  if (!checkPassword(String(req.body?.password ?? ''))) {
    res.status(401).json({ success: false, error: 'Неверный пароль' });
    return;
  }
  res.setHeader('Set-Cookie', sessionCookie());
  res.json({ success: true });
});

app.get('/api/auth/status', (req: Request, res: Response) => {
  const initData = req.header('x-telegram-init-data') ?? undefined;
  const telegramUser = telegramUserFrom(req);
  const session = sessionInfo(req.headers.cookie);
  const local = isLocalRequest(req.socket, req.headers as Record<string, unknown>);

  if (telegramUser && session?.telegramId !== telegramUser.id) {
    // Cookie нужен и для /ws — WebSocket не умеет передавать заголовки.
    res.setHeader('Set-Cookie', sessionCookie(telegramUser.id));
  }

  const diagnosis = initData && !telegramUser
    ? diagnoseInitData(initData, telegramToken, {
        allowedIds: telegramAllowedIds.length > 0 ? telegramAllowedIds : undefined,
      })
    : null;

  res.json({
    success: true,
    local,
    authenticated: local || Boolean(telegramUser) || Boolean(session),
    passwordRequired: !local && isPasswordEnabled(),
    telegramEnabled: Boolean(telegramToken),
    miniAppEnabled: !localOnly && Boolean(process.env.MINIAPP_URL),
    initDataReceived: Boolean(initData),
    telegramError: diagnosis?.ok ? null : diagnosis?.reason ?? null,
    remoteAuthAvailable,
  });
});

app.post('/api/auth/logout', (_req: Request, res: Response) => {
  res.setHeader('Set-Cookie', clearCookie());
  res.json({ success: true });
});

app.use((req: Request, res: Response, next) => {
  if (isLocalRequest(req.socket, req.headers as Record<string, unknown>)) return next();

  if (localOnly) {
    res
      .status(403)
      .type('text/plain')
      .send('Панель доступна только локально. Откройте её на этом компьютере или телефоне.');
    return;
  }

  // Статику отдаём, чтобы LoginGate мог показать экран входа.
  if (!req.path.startsWith('/api/')) return next();
  if (req.path.startsWith('/api/auth/') || req.path === '/api/health') return next();

  if (telegramUserFrom(req)) return next();
  if (sessionInfo(req.headers.cookie)) return next();

  if (!remoteAuthAvailable) {
    res.status(403).json({ success: false, error: 'Удалённый доступ без авторизации запрещён' });
    return;
  }

  res.status(401).json({ success: false, error: 'Требуется авторизация' });
});

const sessions = new Map<string, DeviceFlowSession & { createdAt: number }>();
setInterval(() => {
  for (const [key, session] of sessions) {
    if (Date.now() > session.expiresAt) sessions.delete(key);
  }
}, 60_000).unref();

function fail(res: Response, status: number, error: string): void {
  res.status(status).json({ success: false, error });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Endpoint оставлен для совместимости со старым tunnel.sh.
// Mini App и кнопки в боте больше нет: Telegram только пересылает логи.
app.post('/api/internal/miniapp-url', (req: Request, res: Response) => {
  const url = String((req.body as any)?.url ?? '').trim();
  if (!/^https:\/\//i.test(url)) {
    fail(res, 400, 'Нужен https-адрес');
    return;
  }
  process.env.MINIAPP_URL = url;
  if (!localOnly) telegramBot.setMiniAppUrl(url);
  res.json({ success: true, url, miniapp: !localOnly });
});

// ---------------------------------------------------------------- config

app.get('/api/config', async (_req: Request, res: Response) => {
  const config = await store.read();
  res.json({
    success: true,
    config,
    isConfigured: (config.accounts ?? []).some((account) => Boolean(accountToken(account))),
    ai: { enabled: advisor.enabled, model: advisor.enabled ? advisor.modelName : null },
  });
});

app.post('/api/config', async (req: Request, res: Response) => {
  try {
    const patch = req.body ?? {};
    const current = await store.read();

    // Защита от случайной перезаписи: пустой массив аккаунтов
    // не должен стирать уже авторизованные аккаунты.
    if (
      Array.isArray(patch.accounts) &&
      patch.accounts.length === 0 &&
      (current.accounts ?? []).length > 0
    ) {
      fail(res, 409, 'Отклонено: пустой список аккаунтов стёр бы существующие. Удаляйте аккаунты по одному.');
      return;
    }

    const updated = await store.patch(patch);
    pointsStats.setTimezone(updated.minerSettings?.timezone);
    res.json({ success: true, message: '✅ Настройки сохранены в config.json', config: updated });
    void miner.sync().then(() => miner.refreshLiveChannels());
  } catch (err) {
    fail(res, 500, `Не удалось записать config.json: ${errorMessage(err)}`);
  }
});

// ---------------------------------------------------------------- диагностика
// Логи движка (Android пишет их в data/, Linux/Windows — logs.json).
app.get('/api/diagnostics', async (_req: Request, res: Response) => {
  const parts: string[] = [];
  for (const name of ['miner-error.txt', 'crash.txt', 'node.log', 'logs.json']) {
    try {
      const text = await fs.promises.readFile(path.join(ROOT, name), 'utf8');
      if (text.trim()) parts.push(`=== ${name} ===\n${text.slice(-12000)}`);
    } catch {
      // файла нет — пропускаем
    }
  }
  res.json({
    success: true,
    platform: process.platform,
    text: parts.join('\n\n') || 'Логов диагностики пока нет.',
  });
});

// ---------------------------------------------------------------- импорт данных
app.post('/api/import', async (req: Request, res: Response) => {
  try {
    const incoming = Array.isArray(req.body?.files) ? req.body.files : [];
    if (incoming.length === 0) {
      fail(res, 400, 'Не выбраны файлы');
      return;
    }

    const allowed = new Set([
      '.env',
      'config.json',
      'points.json',
      'bets.json',
      'channel-history.json',
      'logs.json',
      'updates.json',
      'streaks.json',
    ]);
    const skipped: string[] = [];
    let written = 0;

    for (const item of incoming) {
      let name = String(item?.name ?? '').trim();
      if (['env.txt', 'miner.env', 'twitch-miner.env'].includes(name)) name = '.env';
      if (!allowed.has(name)) {
        skipped.push(name || 'unknown');
        continue;
      }

      const data = String(item?.data ?? '');
      if (!data || data.length > 8_000_000) {
        skipped.push(name);
        continue;
      }
      if (name.endsWith('.json')) {
        try {
          JSON.parse(data);
        } catch {
          skipped.push(name);
          continue;
        }
      }

      await fs.promises.writeFile(path.join(ROOT, name), data, { encoding: 'utf8', mode: 0o600 });
      written += 1;
    }

    res.json({ success: written > 0, written, skipped, restartRequired: true });
  } catch (err) {
    fail(res, 500, `Ошибка импорта: ${errorMessage(err)}`);
  }
});

// ---------------------------------------------------------------- device flow

app.post('/api/twitch/device-flow/start', async (_req: Request, res: Response) => {
  try {
    const session = await startDeviceFlow();
    const sessionId = `dfs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    sessions.set(sessionId, { ...session, createdAt: Date.now() });

    log('info', `Запрошен код активации Twitch: ${session.userCode}`);
    res.json({
      success: true,
      sessionId,
      // deviceCode оставлен для совместимости с текущим фронтом
      deviceCode: session.deviceCode,
      userCode: session.userCode,
      verificationUri: session.verificationUri,
      expiresIn: Math.round((session.expiresAt - Date.now()) / 1000),
      interval: Math.round(session.intervalMs / 1000),
      scopes: session.scopes,
    });
  } catch (err) {
    fail(res, 500, `Ошибка device flow: ${errorMessage(err)}`);
  }
});

app.post('/api/twitch/device-flow/poll', async (req: Request, res: Response) => {
  const { sessionId, deviceCode } = req.body ?? {};
  const session = sessionId
    ? sessions.get(String(sessionId))
    : [...sessions.values()].find((item) => item.deviceCode === deviceCode);

  if (!session) {
    fail(res, 404, 'Сессия авторизации не найдена или истекла — начните заново');
    return;
  }

  try {
    const outcome = await pollDeviceFlow(session);

    if (outcome.kind === 'pending') {
      res.json({ success: false, status: 'pending', message: 'Ожидание подтверждения на twitch.tv/activate…' });
      return;
    }
    if (outcome.kind === 'slow-down') {
      session.intervalMs = outcome.intervalMs;
      res.json({ success: false, status: 'slow_down', message: 'Twitch просит опрашивать реже' });
      return;
    }
    if (outcome.kind === 'expired') {
      res.json({ success: false, status: 'expired', error: 'Код активации истёк — получите новый' });
      return;
    }
    if (outcome.kind === 'denied') {
      res.json({ success: false, status: 'denied', error: 'Вы отклонили авторизацию' });
      return;
    }

    const token = outcome.token;
    const profile = await getCurrentUser(token.accessToken);
    if (!profile) {
      fail(res, 502, 'Токен получен, но Twitch не вернул профиль');
      return;
    }

    const followed = await getAllFollowed(token.accessToken, profile.id).catch((err) => {
      log('warn', `Подписки не получены: ${errorMessage(err)}`);
      return [];
    });

    const gql = new TwitchGql(stableDeviceId(profile.id), token.accessToken);
    const logins = followed.map((item) => item.broadcasterLogin);
    const streams = logins.length ? await gql.fetchStreams(logins).catch(() => new Map()) : new Map();

    const liveLogins = [...streams.values()].filter((stream) => stream.isLive).map((stream) => stream.login);
    const balances = liveLogins.length
      ? await gql.fetchChannelPointsBatch(liveLogins.slice(0, 40)).catch(() => new Map())
      : new Map();

    const channels = followed.map((item) => {
      const stream = streams.get(item.broadcasterLogin);
      const snapshot = balances.get(item.broadcasterLogin);
      return {
        name: item.broadcasterLogin,
        displayName: item.broadcasterName,
        userId: item.broadcasterId,
        followedAt: item.followedAt,
        game: stream?.isLive ? (stream.game ?? 'Без категории') : 'Оффлайн',
        isOnline: Boolean(stream?.isLive),
        avatarUrl: stream?.profileImageUrl ?? '',
        points: snapshot?.balance ?? null,
        streakDays: null,
      };
    });

    // Сохраняем аккаунт, чтобы при рестарте сервера не терять токен.
    const config = await store.read();
    const accounts = [...(config.accounts ?? [])];
    const existingIndex = accounts.findIndex(
      (account) => account.username.toLowerCase() === profile.login.toLowerCase(),
    );

    const merged: AccountRecord = {
      ...(existingIndex >= 0 ? accounts[existingIndex] : {}),
      id: existingIndex >= 0 ? accounts[existingIndex].id : `acc_${profile.id}`,
      username: profile.login,
      status: existingIndex >= 0 ? accounts[existingIndex].status : 'running',
      oauthToken: `oauth:${token.accessToken}`,
      refreshToken: token.refreshToken,
      tokenExpiresAt: token.expiresAt,
      userId: profile.id,
      displayName: profile.displayName,
      avatarUrl: profile.profileImageUrl,
      streamers: existingIndex >= 0 ? accounts[existingIndex].streamers : [],
    };

    if (existingIndex >= 0) accounts[existingIndex] = merged;
    else accounts.push(merged);
    await store.patch({ accounts });

    sessions.delete(String(sessionId ?? ''));

    log('success', `Аккаунт «${profile.login}» авторизован, подписок: ${followed.length}`, {
      accountId: merged.id,
    });
    void miner.sync().then(() => miner.refreshLiveChannels());

    res.json({
      success: true,
      status: 'authorized',
      accountId: merged.id,
      accessToken: token.accessToken,
      oauthToken: `oauth:${token.accessToken}`,
      refreshToken: token.refreshToken,
      username: profile.login,
      userId: profile.id,
      profileImageUrl: profile.profileImageUrl,
      channels,
      message: `🎉 Аккаунт «${profile.login}» авторизован. Подписок: ${followed.length}, в эфире: ${liveLogins.length}.`,
    });
  } catch (err) {
    fail(res, 500, `Ошибка опроса токена: ${errorMessage(err)}`);
  }
});

// ---------------------------------------------------------------- каналы

app.post('/api/twitch/sync-followed-channels', async (req: Request, res: Response) => {
  try {
    const { authToken, blacklist = [], customFollows = [], accountId } = req.body ?? {};
    const blocked = new Set((Array.isArray(blacklist) ? blacklist : []).map((name: string) => String(name).toLowerCase()));

    let token = normalizeToken(authToken);
    if (!token && accountId) {
      const account = await registry.find(String(accountId));
      token = accountToken(account ?? undefined);
    }

    if (!token) {
      // Без токена подписки не получить — это не ошибка, а честный ответ.
      const requested = (Array.isArray(customFollows) ? customFollows : [])
        .map((name: string) => String(name).trim().toLowerCase())
        .filter(Boolean);
      const manual = requested.filter((name: string) => !blocked.has(name));
      const excluded = requested.filter((name: string) => blocked.has(name));

      res.json({
        success: true,
        source: 'custom_follows',
        totalFound: requested.length,
        blacklistedExcluded: excluded.length,
        excludedChannels: excluded,
        channels: manual.map((name: string) => ({ name, game: 'Оффлайн', isOnline: false, points: null })),
        message: 'Нет OAuth-токена: использован ручной список каналов',
      });
      return;
    }

    const profile = await getCurrentUser(token);
    if (!profile) {
      fail(res, 401, 'Twitch не принял токен — авторизуйтесь заново');
      return;
    }

    const followed = await getAllFollowed(token, profile.id);
    const gql = await registry.clientFor(profile.id, token);
    const streams = await gql.fetchStreams(followed.map((item) => item.broadcasterLogin));

    const channels = followed
      .filter((item) => !blocked.has(item.broadcasterLogin))
      .map((item) => {
        const stream = streams.get(item.broadcasterLogin);
        return {
          name: item.broadcasterLogin,
          displayName: item.broadcasterName,
          userId: item.broadcasterId,
          followedAt: item.followedAt,
          game: stream?.isLive ? (stream.game ?? 'Без категории') : 'Оффлайн',
          isOnline: Boolean(stream?.isLive),
          avatarUrl: stream?.profileImageUrl ?? '',
          points: null,
        };
      });

    const excludedChannels = followed
      .filter((item) => blocked.has(item.broadcasterLogin))
      .map((item) => item.broadcasterLogin);

    res.json({
      success: true,
      source: 'twitch_helix',
      totalFound: followed.length,
      blacklistedExcluded: excludedChannels.length,
      excludedChannels,
      channels,
      message: `Синхронизировано ${channels.length} каналов (из ${followed.length})`,
    });
  } catch (err) {
    fail(res, 500, `Ошибка синхронизации: ${errorMessage(err)}`);
  }
});

app.post('/api/twitch/check-live-status', async (req: Request, res: Response) => {
  try {
    const { channels = [], authToken = '', accountId } = req.body ?? {};
    const logins = (Array.isArray(channels) ? channels : [])
      .map((name: string) => String(name).trim().toLowerCase())
      .filter(Boolean);

    if (logins.length === 0) {
      res.json({ success: true, statuses: {}, onlineCount: 0, totalChecked: 0, message: 'Список каналов пуст' });
      return;
    }

    let gql: TwitchGql;
    let resolvedAccountId = 'public';
    if (accountId) {
      gql = await registry.client(String(accountId));
      resolvedAccountId = String(accountId);
    } else {
      gql = await registry.clientFor('public', normalizeToken(authToken));
    }

    const streams = await monitor.getStreams(gql, logins);
    const balances = normalizeToken(authToken) || accountId
      ? await monitor.getBalances(resolvedAccountId, gql, logins)
      : new Map();

    const statuses: Record<string, any> = {};
    for (const login of logins) {
      const stream = streams.get(login);
      const snapshot = balances.get(login);
      statuses[login] = {
        isOnline: Boolean(stream?.isLive),
        game: stream?.isLive ? (stream.game ?? 'Без категории') : 'Оффлайн',
        avatarUrl: stream?.profileImageUrl ?? '',
        viewers: stream?.viewers ?? 0,
        startedAt: stream?.startedAt ?? null,
        points: snapshot?.balance ?? null,
        channelId: stream?.channelId ?? null,
      };
    }

    const onlineCount = Object.values(statuses).filter((status: any) => status.isOnline).length;
    res.json({
      success: true,
      statuses,
      onlineCount,
      totalChecked: logins.length,
      message: `Проверено ${logins.length}: ${onlineCount} в эфире, ${logins.length - onlineCount} оффлайн`,
    });
  } catch (err) {
    fail(res, 500, `Ошибка проверки статусов: ${errorMessage(err)}`);
  }
});

app.post('/api/twitch/claim', async (req: Request, res: Response) => {
  try {
    const { accountId, channelLogin } = req.body ?? {};
    const login = String(channelLogin ?? '').toLowerCase();
    if (!accountId || !login) {
      fail(res, 400, 'Нужны accountId и channelLogin');
      return;
    }

    const gql = await registry.client(String(accountId));
    const snapshot = await gql.fetchChannelPoints(login);
    if (!snapshot) {
      fail(res, 404, `Twitch не вернул баланс для «${login}»`);
      return;
    }
    if (!snapshot.availableClaimId) {
      res.json({ success: true, claimed: false, message: 'Сундук пока недоступен', balance: snapshot.balance });
      return;
    }

    const claimed = await gql.claimCommunityPoints(snapshot.channelId, snapshot.availableClaimId);
    log('success', `Сундук забран вручную · ${login}`, { accountId });
    res.json({ success: true, claimed, balance: snapshot.balance });
  } catch (err) {
    fail(res, 500, `Не удалось забрать сундук: ${errorMessage(err)}`);
  }
});

app.get('/api/twitch/drops', async (req: Request, res: Response) => {
  try {
    const accountId = req.query.accountId ? String(req.query.accountId) : '';
    const channelLogin = req.query.channelLogin ? String(req.query.channelLogin).toLowerCase() : '';
    if (!accountId || !channelLogin) {
      fail(res, 400, 'Нужны accountId и channelLogin');
      return;
    }

    const gql = await registry.client(accountId);
    const snapshot = await gql.fetchChannelPoints(channelLogin);
    if (!snapshot) {
      res.json({ success: true, campaigns: null, message: 'Twitch не вернул данные канала' });
      return;
    }

    const campaigns = await gql.fetchDrops(snapshot.channelId);
    res.json({ success: true, campaigns });
  } catch (err) {
    fail(res, 500, `Не удалось получить drops: ${errorMessage(err)}`);
  }
});

app.get('/api/twitch/predictions', (_req: Request, res: Response) => {
  res.json({ success: true, predictions: [...activePredictions.values()] });
});

app.post('/api/twitch/bet', async (req: Request, res: Response) => {
  try {
    const { accountId, eventId, outcomeId, points } = req.body ?? {};
    if (!accountId || !eventId || !outcomeId) {
      fail(res, 400, 'Нужны accountId, eventId и outcomeId');
      return;
    }

    const event = activePredictions.get(String(eventId));
    if (!event || event.status !== 'ACTIVE') {
      fail(res, 409, 'Предикшн не активен — ставка невозможна');
      return;
    }

    const stake = Math.floor(Number(points));
    if (!Number.isFinite(stake) || stake < 10) {
      fail(res, 400, 'Минимальная ставка Twitch — 10 баллов');
      return;
    }

    const gql = await registry.client(String(accountId));
    const predictionId = await gql.makePrediction(event.id, String(outcomeId), stake);

    // Ручная ставка тоже попадает в bets.json — иначе результат не к чему привязать
    // и в лог уйдёт обезличенный «Reason: PREDICTION» вместо EventPrediction.
    const outcomeIndex = event.outcomes.findIndex((o) => o.id === String(outcomeId));
    if (outcomeIndex >= 0) {
      const config = await store.read();
      const account = (config.accounts ?? []).find((a) => a.id === String(accountId));
      const login =
        (account?.streamers ?? []).find((s: any) => String(s.userId) === event.channelId)?.name ??
        event.channelId;
      const outcome = event.outcomes[outcomeIndex];

      await bets.add({
        accountId: String(accountId),
        channelLogin: String(login),
        eventId: event.id,
        eventTitle: event.title,
        outcomeId: outcome.id,
        outcomeTitle: outcome.title,
        outcomeIndex: outcomeIndex + 1,
        outcomeColor: outcome.color ?? null,
        points: stake,
        odds: oddsFor(event.outcomes, outcomeIndex) ?? 0,
        probability: 0,
        confidence: 0,
        reason: 'manual',
        model: 'manual',
      });
    }

    res.json({ success: true, predictionId, message: `Ставка ${stake} принята` });
  } catch (err) {
    fail(res, 500, `Ставка не прошла: ${errorMessage(err)}`);
  }
});

// ---------------------------------------------------------------- ИИ-анализ

app.post('/api/predict', async (req: Request, res: Response) => {
  try {
    const { accountId, channelLogin, eventId } = req.body ?? {};

    // Режим 1: анализ живого предикшна по данным PubSub и реального баланса.
    if (eventId) {
      const event = activePredictions.get(String(eventId));
      if (!event) {
        fail(res, 404, 'Предикшн не найден среди активных');
        return;
      }

      let balance = 0;
      if (accountId && channelLogin) {
        const gql = await registry.client(String(accountId));
        const snapshots = await monitor.getBalances(String(accountId), gql, [String(channelLogin)], {
          maxAgeMs: 30_000,
        });
        balance = snapshots.get(String(channelLogin).toLowerCase())?.balance ?? 0;
      }

      const advice = await advisor.advise({
        channelLogin: String(channelLogin ?? event.channelId),
        game: null,
        title: event.title,
        balance,
        outcomes: event.outcomes.map((outcome, index) => ({
          id: outcome.id,
          title: outcome.title,
          points: outcome.points,
          users: outcome.users,
          odds: oddsFor(event.outcomes, index),
        })),
        chat: [],
        secondsLeft: secondsUntilClose(event),
      });

      if (!advice) {
        fail(res, 503, advisor.enabled ? 'ИИ не ответил' : 'ИИ не настроен: задайте GEMINI_API_KEY или AI_BASE_URL');
        return;
      }

      const settings = resolveStreamerSettings(
        String(channelLogin ?? event.channelId),
        await store.read(),
        accountId ? ((await registry.find(String(accountId))) ?? undefined) : undefined,
      );

      res.json({
        success: true,
        analysis: toLegacyAnalysis(advice, event, balance, settings.bet),
        meta: { model: advice.model },
      });
      return;
    }

    // Режим 2: ручной анализ присланных исходов (без выдуманного баланса).
    const { streamer, game, title, outcomes = [], streamerContext } = req.body ?? {};
    if (!title || !Array.isArray(outcomes) || outcomes.length < 2) {
      fail(res, 400, 'Нужны title и минимум два исхода');
      return;
    }

    let balance = Number(req.body?.userPoints);
    if ((!Number.isFinite(balance) || balance <= 0) && accountId && channelLogin) {
      const gql = await registry.client(String(accountId));
      const snapshots = await monitor.getBalances(String(accountId), gql, [String(channelLogin)], { maxAgeMs: 0 });
      balance = snapshots.get(String(channelLogin).toLowerCase())?.balance ?? 0;
    }
    if (!Number.isFinite(balance) || balance <= 0) {
      fail(res, 400, 'Неизвестен баланс канала: укажите accountId + channelLogin или userPoints');
      return;
    }

    const mapped = outcomes.map((outcome: any) => ({
      id: String(outcome.id),
      title: String(outcome.title),
      points: Number(outcome.totalPoints ?? 0),
      users: Number(outcome.usersCount ?? 0),
      odds: Number(outcome.odds) || null,
    }));

    const advice = await advisor.advise({
      channelLogin: String(streamer ?? 'unknown'),
      game: game ?? null,
      title: String(title),
      balance,
      outcomes: mapped,
      chat: Array.isArray(req.body?.chat) ? req.body.chat.slice(-40).map(String) : [],
      secondsLeft: Number(req.body?.secondsLeft ?? 60),
    });

    if (!advice) {
      fail(res, 503, advisor.enabled ? 'ИИ не ответил' : 'ИИ не настроен: задайте GEMINI_API_KEY или AI_BASE_URL');
      return;
    }

    const pseudoEvent: PredictionEvent = {
      id: 'manual',
      channelId: '',
      title: String(title ?? streamerContext ?? ''),
      status: 'ACTIVE',
      outcomes: mapped.map((outcome) => ({
        id: outcome.id,
        title: outcome.title,
        color: null,
        points: outcome.points,
        users: outcome.users,
        topPoints: 0,
      })),
      windowSeconds: Number(req.body?.secondsLeft ?? 60),
      createdAt: new Date().toISOString(),
      lockedAt: null,
      endedAt: null,
      winningOutcomeId: null,
    };

    res.json({
      success: true,
      analysis: toLegacyAnalysis(
        advice,
        pseudoEvent,
        balance,
        resolveStreamerSettings(String(streamer ?? 'unknown'), await store.read()).bet,
      ),
      meta: { model: advice.model },
    });
  } catch (err) {
    fail(res, 500, `Ошибка ИИ-анализа: ${errorMessage(err)}`);
  }
});

function secondsUntilClose(event: PredictionEvent): number {
  const created = event.createdAt ? Date.parse(event.createdAt) : NaN;
  if (!Number.isFinite(created) || event.windowSeconds <= 0) return 60;
  return (created + event.windowSeconds * 1000 - Date.now()) / 1000;
}

function toLegacyAnalysis(advice: any, event: PredictionEvent, balance: number, bet?: { percentage: number; maxPoints: number; stealthMode: boolean }) {
  const index = event.outcomes.findIndex((outcome) => outcome.id === advice.outcomeId);
  const outcome = index >= 0 ? event.outcomes[index] : null;
  const odds = index >= 0 ? oddsFor(event.outcomes, index) : null;
  const risk = 'BALANCED' as const;

  // Сумма должна совпадать с той, что реально поставит miner.ts,
  // иначе панель показывает одно, а бот ставит другое.
  const recommended =
    advice.decision === 'BET'
      ? bet
        ? stakeFor(
            {
              strategy: 'SMART',
              percentage: bet.percentage,
              percentageGap: 20,
              maxPoints: bet.maxPoints,
              minimumPoints: 0,
              stealthMode: bet.stealthMode,
              delayMode: 'FROM_END',
              delay: 0,
              delayPercent: 40,
              filter: null,
            },
            balance,
            outcome?.topPoints ?? 0,
          )
        : computeStake({ balance, odds: odds ?? 1, probability: advice.probability, risk })
      : 0;

  return {
    decision: advice.decision,
    selectedOutcomeId: advice.outcomeId ?? '',
    selectedOutcomeTitle: outcome?.title ?? '',
    estimatedWinProbability: advice.probability,
    confidenceScore: advice.confidence,
    expectedValue: Number((advice.probability * (odds ?? 1) - 1).toFixed(3)),
    recommendedPoints: recommended,
    reasoningSummary: advice.reason,
    keyFactors: advice.factors,
    riskWarning: 'Twitch Predictions — игра с отрицательным матожиданием у большинства участников.',
  };
}

// ---------------------------------------------------------------- статистика

/** Сводка очков + актуальные счётчики стриков (ручной базис + WATCH_STREAK). */
async function pointsSummaryWithStreaks(accountId: string) {
  await pointsStats.load();
  await streaks.load();
  await bets.load();
  const summary = pointsStats.summary(accountId);
  const legacy = (summary.streaks ?? {}) as Record<string, { today?: boolean; days?: number }>;
  const current = streaks.snapshot(accountId);
  const merged: Record<string, { today: boolean; count: number }> = {};

  for (const [login, state] of Object.entries(current)) {
    // Галочка у стрика = WATCH_STREAK получен за текущий стрим (а не за дату).
    merged[login] = { today: Boolean(state.awarded), count: state.count };
  }
  for (const [login, state] of Object.entries(legacy)) {
    if (!merged[login]) merged[login] = { today: Boolean(state.today), count: 0 };
  }

  return { ...summary, streaks: merged, betWinRates: bets.channelWinRates(accountId) };
}

app.get('/api/stats', async (req: Request, res: Response) => {
  const accountId = req.query.accountId ? String(req.query.accountId) : undefined;
  await bets.load();
  const points = accountId ? await pointsSummaryWithStreaks(accountId) : null;
  res.json({
    success: true,
    stats: bets.stats(accountId),
    bets: bets.list(accountId, 100),
    points,
  });
});

/** Диагностика: что реально происходит с просмотром и дропсами. */
app.get('/api/watch/status', (req: Request, res: Response) => {
  const accountId = String(req.query.accountId ?? '');
  const status = accountId ? miner.watchStatus(accountId) : null;

  if (!status) {
    fail(res, 404, 'Аккаунт не запущен');
    return;
  }

  res.json({ success: true, ...status });
});

/** Актуальный срез дропов аккаунта (строка фарма под стримером и меню управления). */
app.get('/api/drops/current', (req: Request, res: Response) => {
  const accountId = req.query.accountId ? String(req.query.accountId) : '';
  if (!accountId) {
    fail(res, 400, 'Нужен accountId');
    return;
  }
  res.json({ success: true, drops: miner.getDropsSnapshot(accountId) });
});

/** Список дропов, фарм которых отключён вручную. */
app.get('/api/drops/disabled', (req: Request, res: Response) => {
  const accountId = req.query.accountId ? String(req.query.accountId) : '';
  if (!accountId) {
    fail(res, 400, 'Нужен accountId');
    return;
  }
  res.json({ success: true, drops: miner.getDisabledDrops(accountId) });
});

/** Включить/выключить фарм конкретного дропа (индивидуально, не всей кампании/игры). */
app.post('/api/drops/disable', async (req: Request, res: Response) => {
  const { accountId, campaignId, dropId, disabled } = req.body ?? {};
  if (!accountId || !campaignId || !dropId) {
    fail(res, 400, 'Нужны accountId, campaignId и dropId');
    return;
  }
  try {
    const result = await miner.setDropDisabled(
      String(accountId),
      String(campaignId),
      String(dropId),
      Boolean(disabled),
    );
    res.json({ success: true, ...result });
  } catch (err) {
    fail(res, 500, errorMessage(err));
  }
});

/** Лёгкий эндпоинт для сброса «за сегодня» в полночь без перезагрузки панели. */
app.get('/api/stats/today', async (req: Request, res: Response) => {
  const accountId = req.query.accountId ? String(req.query.accountId) : '';
  if (!accountId) {
    fail(res, 400, 'Нужен accountId');
    return;
  }
  await pointsStats.load();
  res.json({ success: true, today: pointsStats.today(accountId).total });
});

/** Ежедневная статистика: получено за дни + проиграно на ставках. */
app.get('/api/stats/daily', async (req: Request, res: Response) => {
  const accountId = req.query.accountId ? String(req.query.accountId) : '';
  if (!accountId) {
    fail(res, 400, 'Нужен accountId');
    return;
  }
  await pointsStats.load();
  await bets.load();
  const daysParam = Number(req.query.days ?? 30);
  const days = Number.isFinite(daysParam) ? Math.min(90, Math.max(7, Math.floor(daysParam))) : 30;
  res.json({
    success: true,
    ...pointsStats.dailyReport(accountId, bets.lostBets(accountId), days),
  });
});

/** Доход по интервалам 1 ч / 24 ч / 7 дн. / 30 дн. для графика в панели. */
app.get('/api/stats/earnings', async (req: Request, res: Response) => {
  const accountId = req.query.accountId ? String(req.query.accountId) : '';
  if (!accountId) {
    fail(res, 400, 'Нужен accountId');
    return;
  }
  const rangeRaw = String(req.query.range ?? '30d');
  const range = (['1h', '24h', '7d', '30d'] as const).includes(rangeRaw as any)
    ? (rangeRaw as '1h' | '24h' | '7d' | '30d')
    : '30d';
  await pointsStats.load();
  await bets.load();
  res.json({
    success: true,
    ...pointsStats.earningsReport(accountId, bets.lostBets(accountId), range),
  });
});

/** Ручное закрепление слотов просмотра: GET — состояние, POST — закрепить/обменять/сбросить. */
app.get('/api/watch/slots', (req: Request, res: Response) => {
  const accountId = String(req.query.accountId ?? '');
  const status = accountId ? miner.watchSlotsStatus(accountId) : null;
  if (!status) {
    fail(res, 404, 'Аккаунт не запущен');
    return;
  }
  res.json({ success: true, ...status });
});

app.post('/api/watch/slots', async (req: Request, res: Response) => {
  const { accountId, slots, action } = req.body ?? {};
  if (!accountId) {
    fail(res, 400, 'Нужен accountId');
    return;
  }
  try {
    let status;
    if (action === 'swap') status = await miner.swapWatchSlots(String(accountId));
    else if (action === 'clear') status = await miner.clearWatchSlots(String(accountId));
    else status = await miner.setWatchSlots(String(accountId), slots);
    res.json({ success: true, ...status });
  } catch (err) {
    fail(res, 500, errorMessage(err));
  }
});

/** Сводка по квестам и бейджам Twitch для аккаунта. */
app.get('/api/rewards/current', (req: Request, res: Response) => {
  const accountId = String(req.query.accountId ?? '');
  const rewards = accountId ? miner.rewardsStatus(accountId) : null;
  if (!rewards) {
    fail(res, 404, 'Аккаунт не запущен');
    return;
  }
  res.json({ success: true, ...rewards });
});

/** Отдельный эндпоинт для «Общей статистики очков» в панели. */
app.get('/api/stats/points', async (req: Request, res: Response) => {
  const accountId = req.query.accountId ? String(req.query.accountId) : '';
  if (!accountId) {
    fail(res, 400, 'Нужен accountId');
    return;
  }

  await pointsStats.load();
  res.json({ success: true, ...(await pointsSummaryWithStreaks(accountId)) });
});

/** Ручная установка актуального числа стриков для канала. */
app.post('/api/streaks/set', async (req: Request, res: Response) => {
  const { accountId, login, count } = req.body ?? {};
  if (!accountId || !login) {
    fail(res, 400, 'Нужны accountId и login');
    return;
  }
  await streaks.load();
  const awardedStream = miner.isStreakAwarded(String(accountId), String(login));
  const entry = streaks.setCount(String(accountId), String(login), Number(count) || 0, awardedStream);
  // Сохраняем на диск сразу, чтобы значение не потерялось при быстром перезапуске.
  await streaks.flush();
  emitEvent({
    type: 'streak',
    accountId: String(accountId),
    channelLogin: String(login),
    count: entry.count,
    awarded: Boolean(entry.awarded),
  });
  res.json({ success: true, count: entry.count, awardedStream });
});

// ---------------------------------------------------------------- SSL

// Пути известны сразу; сам сертификат создаётся в bootstrap (асинхронно).
const ssl = {
  certPath: path.join(ROOT, 'certs', 'cert.pem'),
  keyPath: path.join(ROOT, 'certs', 'key.pem'),
};

async function ensureSelfSignedCert() {
  const certsDir = path.join(ROOT, 'certs');
  const certPath = path.join(certsDir, 'cert.pem');
  const keyPath = path.join(certsDir, 'key.pem');

  await fs.promises.mkdir(certsDir, { recursive: true });
  if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) {
    const attrs = [
      { name: 'commonName', value: 'Twitch-Points-Miner-AI' },
      { name: 'organizationName', value: 'Self-Signed' },
      { name: 'countryName', value: 'US' },
    ];
    const notAfterDate = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
    const pkey = await selfsigned.generate(attrs, { keySize: 2048, notAfterDate, algorithm: 'sha256' });
    await fs.promises.writeFile(certPath, pkey.cert, 'utf8');
    await fs.promises.writeFile(keyPath, pkey.private, 'utf8');
    console.log('[SSL] самоподписанный сертификат создан');
  }
  return { certPath, keyPath };
}

// ---------------------------------------------------------------- health

app.get('/api/updates', (_req: Request, res: Response) => {
  res.json({ success: true, ...getUpdateInfo(), canSelfUpdate });
});

/** Самообновление сервера (то же действие, что и кнопка «Обновить» в Telegram). */
app.post('/api/updates/install', async (req: Request, res: Response) => {
  if (!canSelfUpdate) {
    fail(res, 400, 'Автообновление доступно только на Linux-сервере (node server.mjs)');
    return;
  }
  const tag = String(req.body?.tag ?? getUpdateInfo().latest ?? '')
    .replace(/^v/i, '')
    .trim();
  if (!tag) {
    fail(res, 400, 'Не указана версия для обновления');
    return;
  }
  try {
    const result = await installReleaseUpdate(ROOT, tag, () => anyProxyChain(store.readSync()));
    if (result.ok && result.restart) {
      markPendingRestart(ROOT, tag);
      if (systemdManaged) {
        res.json({ success: true, ...result, restarting: true });
        setTimeout(() => process.exit(0), 1500);
        return;
      }
      res.json({
        success: true,
        ...result,
        restart: false,
        restarting: false,
        message: `${result.message}. Перезапустите панель вручную, чтобы применить изменения.`,
      });
      return;
    }
    res.json({ success: result.ok, ...result });
  } catch (err) {
    fail(res, 500, errorMessage(err));
  }
});

app.get('/api/health', async (_req: Request, res: Response) => {
  const config = await store.read();
  res.json({
    success: true,
    uptimeSec: Math.round(process.uptime()),
    accounts: (config.accounts ?? []).length,
    activeMonitors: miner.activeAccountIds,
    activePredictions: activePredictions.size,
    ai: advisor.enabled,
  });
});

// ---------------------------------------------------------------- фронтенд

if (process.env.NODE_ENV !== 'production') {
  // Vite нужен только в dev-режиме; в собранной версии зависимость не грузится.
  void (async () => {
    const viteModule = 'vite';
    const { createServer: createViteServer } = (await import(viteModule)) as typeof import('vite');
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  })().catch((err) => console.warn('[dev] Vite не запустился:', err));
} else {
  const distPath = process.env.DIST_DIR || path.join(ROOT, 'dist');
  app.use(express.static(distPath));
  app.get('*', (_req: Request, res: Response) => res.sendFile(path.join(distPath, 'index.html')));
}

// ---------------------------------------------------------------- запуск

const server = http.createServer(app);

const wss = new WebSocketServer({ noServer: true });

/**
 * Подключает WebSocket /ws к HTTP- и HTTPS-серверу.
 * Раньше wss был привязан только к локальному HTTP (127.0.0.1:3000), поэтому
 * при открытии панели по прямому HTTPS (порт 8443) клиент получал 200 вместо
 * upgrade и живой лог показывал DISCONNECTED.
 */
function attachWebSocket(target: http.Server | https.Server): void {
  target.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(req.url ?? '', 'http://localhost').pathname;
    } catch {
      pathname = '';
    }
    if (pathname !== '/ws') {
      socket.destroy();
      return;
    }
    // Локально — без пароля. Удалённо — только с сессией Mini App/пароля.
    if (!isLocalRequest(req.socket, req.headers as Record<string, unknown>)) {
      if (localOnly) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      if (!sessionInfo(req.headers.cookie)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });
}
attachWebSocket(server);

bus.on('event', (event) => {
  const payload = JSON.stringify(event);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(payload);
  }
});
wss.on('connection', (socket) => {
  socket.send(JSON.stringify({ type: 'history', at: new Date().toISOString(), events: history }));
  // Сразу отдаём актуальный прогресс дропов, чтобы карточки не ждали 5 минут до опроса.
  for (const snapshot of miner.dropsSnapshots()) {
    socket.send(JSON.stringify({ type: 'drops', at: new Date().toISOString(), ...snapshot }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`🚀 Панель: http://${HOST}:${PORT}`);
  console.log(`   ИИ: ${advisor.enabled ? advisor.modelName : 'не настроен (GEMINI_API_KEY / AI_BASE_URL)'}`);
  const openBrowserSetting = process.env.OPEN_BROWSER;
  // На Windows локальный exe по умолчанию открывает панель в отдельном
  // окне-приложении (Edge/Chrome --app), если OPEN_BROWSER явно не false.
  const shouldOpenLocalUi =
    openBrowserSetting === 'true' ||
    (process.platform === 'win32' && openBrowserSetting !== 'false');
  if (shouldOpenLocalUi) {
    setTimeout(() => openLocalBrowser(`http://127.0.0.1:${PORT}`), 1500).unref?.();
  }
  void bootstrap();
});

/** Открыть локальный интерфейс как окно-приложение (Windows: Edge/Chrome --app). */
function openLocalBrowser(url: string): void {
  try {
    if (process.platform === 'win32') {
      const env = process.env;
      const candidates = [
        env['PROGRAMFILES(X86)'] && path.join(env['PROGRAMFILES(X86)']!, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        env.PROGRAMFILES && path.join(env.PROGRAMFILES, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        env['PROGRAMFILES(X86)'] && path.join(env['PROGRAMFILES(X86)']!, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        env.PROGRAMFILES && path.join(env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ].filter((candidate): candidate is string => Boolean(candidate));
      const appBrowser = candidates.find((candidate) => fs.existsSync(candidate));
      if (appBrowser) {
        // Отдельный профиль приложения: своя сессия, настройки и окно без вкладок/адресной строки.
        const profileDir = path.join(
          env.LOCALAPPDATA || path.join(process.cwd(), '.tcpm-v3'),
          'TCPM-v3',
          'window-profile',
        );
        try {
          fs.mkdirSync(profileDir, { recursive: true });
        } catch {}
        try {
          spawn(
            appBrowser,
            [
              `--app=${url}`,
              `--user-data-dir=${profileDir}`,
              '--window-size=1280,860',
              '--no-first-run',
              '--no-default-browser-check',
            ],
            { detached: true, stdio: 'ignore', windowsHide: false },
          ).unref();
          return;
        } catch {
          // если не удалось запустить окно-приложение — откроем браузер по умолчанию
        }
      }
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // нет графической среды / браузера — не критично
  }
}

async function bootstrap(): Promise<void> {
  await ensureSelfSignedCert();
  await bets.load();
  // Брошенные pending-ставки прошлых дней не должны висеть и путаться с новыми предикшенами.
  await bets.expirePending(24 * 60 * 60_000);
  await pointsStats.load();
  await streaks.load();
  await miner.sync();
  await miner.refreshLiveChannels();

  // Опциональный HTTPS-порт (панель часто открывают по https)
  const HTTPS_PORT = Number(process.env.HTTPS_PORT ?? 3443);
  const HTTPS_HOST = process.env.HTTPS_HOST || HOST;
  if (process.env.USE_HTTPS === 'true') {
    try {
      const httpsServer = https.createServer(
        { key: fs.readFileSync(ssl.keyPath), cert: fs.readFileSync(ssl.certPath) },
        app,
      );
      attachWebSocket(httpsServer);
      httpsServer.listen(HTTPS_PORT, HTTPS_HOST, () =>
        console.log(`🔒 HTTPS: https://${HTTPS_HOST}:${HTTPS_PORT}`),
      );
    } catch (err) {
      log('warn', `HTTPS не поднялся: ${errorMessage(err)}`);
    }
  }

  const tick = async () => {
    const config = await store.read();
    const seconds = Math.max(30, Number(config.minerSettings?.statusPollSeconds ?? 60));
    try {
      await miner.refreshLiveChannels();
    } catch (err) {
      log('warn', `Цикл статусов: ${errorMessage(err)}`);
    }
    setTimeout(tick, seconds * 1000);
  };
  void tick();

  // Пересборка рантаймов при ручном изменении config.json.
  setInterval(() => {
    void miner.sync().catch(() => undefined);
  }, 30_000).unref();
}

export { app, server };
