/**
 * Кеш статусов/балансов + реестр GQL-клиентов аккаунтов.
 *
 * Смысл кеша: панель может опрашивать /api/twitch/check-live-status
 * хоть каждые 10 секунд — реальные запросы к Twitch уйдут только для
 * «протухших» каналов. Иначе 200 каналов × опрос = 429 и бан по IP.
 */

import { createHash } from 'node:crypto';
import { ConfigStore, AccountRecord, accountToken } from './store';
import { TwitchGql } from './twitch/gql';
import type { GqlClientOptions } from './twitch/gql';
import { refreshAccessToken } from './twitch/device-flow';
import type { ChannelPointsSnapshot, StreamStatus } from './twitch/gql';
import { log } from './bus';

const STREAM_TTL_MS = 30_000;
const BALANCE_TTL_MS = 10 * 60_000;

/** Стабильный X-Device-Id из произвольного seed (Twitch любит постоянный). */
export function stableDeviceId(seed: string): string {
  const hex = createHash('sha1').update(`twitch-miner:${seed}`).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `a${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/** Стабильный X-Device-Id для аккаунта. */
export function deviceIdFor(account: AccountRecord): string {
  if (typeof account.deviceId === 'string' && account.deviceId.length === 36) return account.deviceId;
  return stableDeviceId(`${account.id}:${account.username}`);
}

const TOKEN_RETRY_BASE_MS = 30_000;
const TOKEN_RETRY_MAX_MS = 10 * 60_000;

interface TokenRefreshState {
  failures: number;
  nextAt: number;
  alertLevel: number;
}

export class AccountRegistry {
  private clients = new Map<string, TwitchGql>();
  /** Backoff и эскалация при неудачном обновлении OAuth-токена. */
  private tokenRefresh = new Map<string, TokenRefreshState>();

  constructor(private readonly store: ConfigStore) {}

  async find(accountId: string): Promise<AccountRecord | null> {
    const config = await this.store.read();
    return (config.accounts ?? []).find((a) => a.id === accountId) ?? null;
  }

  async client(accountId: string): Promise<TwitchGql> {
    const account = await this.find(accountId);
    if (!account) throw new Error(`Аккаунт ${accountId} не найден`);

    const token = await this.ensureFreshToken(account);
    let client = this.clients.get(accountId);
    if (!client) {
      client = new TwitchGql(deviceIdFor(account), token, await this.gqlOptions(account.username));
      this.clients.set(accountId, client);
    } else {
      client.setToken(token);
    }
    return client;
  }

  /** Бюджет запросов берём из config.json — можно снизить, если Twitch ругается. */
  private async gqlOptions(label?: string): Promise<GqlClientOptions> {
    const config = await this.store.read();
    const antiDetect = (config.antiDetect ?? {}) as Record<string, any>;

    return {
      gqlPerMinute: Number(antiDetect.gqlPerMinute ?? 60),
      burst: Number(antiDetect.gqlBurst ?? 10),
      onRateLimit: (waitMs) => {
        log('warn', `Twitch rate limit: пауза ${Math.ceil(waitMs / 1000)} с${label ? ` · ${label}` : ''}`, {
          category: 'SYSTEM',
        });
      },
    };
  }

  /**
   * Клиент «без аккаунта»: для проверки статусов по токену из запроса
   * или анонимно (только публичные запросы, без балансов).
   */
  async clientFor(key: string, token: string | null): Promise<TwitchGql> {
    const cacheKey = `adhoc:${key}`;
    let client = this.clients.get(cacheKey);
    if (!client) {
      client = new TwitchGql(stableDeviceId(cacheKey), token, await this.gqlOptions());
      this.clients.set(cacheKey, client);
    } else {
      client.setToken(token);
    }
    return client;
  }

  /**
   * Обновляет токен заранее, а не после первого 401.
   * При сбоях Twitch OAuth — экспоненциальный backoff (30 с → 10 мин) и
   * эскалация алертов: 3 неудачи — предупреждение, 5 — ошибка о переавторизации.
   */
  async ensureFreshToken(account: AccountRecord): Promise<string | null> {
    const token = accountToken(account);
    const expiresAt = Number(account.tokenExpiresAt ?? 0);
    const needsRefresh = !token || (expiresAt > 0 && expiresAt - Date.now() < 5 * 60_000);
    if (!needsRefresh || !account.refreshToken) return token;

    const state = this.tokenRefresh.get(account.id);
    if (state && Date.now() < state.nextAt) return token;

    try {
      const set = await refreshAccessToken(account.refreshToken);
      await this.store.updateAccount(account.id, (current) => ({
        ...current,
        oauthToken: `oauth:${set.accessToken}`,
        refreshToken: set.refreshToken ?? current.refreshToken,
        tokenExpiresAt: set.expiresAt,
      }));
      const recovered = state?.failures ?? 0;
      this.tokenRefresh.delete(account.id);
      log(
        'success',
        recovered > 0
          ? `[${account.username}] OAuth-токен обновлён после ${recovered} неудачных попыток`
          : `[${account.username}] OAuth-токен обновлён`,
        { accountId: account.id },
      );
      return set.accessToken;
    } catch (err) {
      const failures = (state?.failures ?? 0) + 1;
      const delay = Math.min(TOKEN_RETRY_MAX_MS, TOKEN_RETRY_BASE_MS * 2 ** (failures - 1));
      const nextAt = Date.now() + delay + Math.round(Math.random() * 2000);
      const level = failures >= 5 ? 2 : failures >= 3 ? 1 : 0;
      const prevLevel = state?.alertLevel ?? 0;
      this.tokenRefresh.set(account.id, { failures, nextAt, alertLevel: Math.max(level, prevLevel) });
      const reason = (err as Error).message;
      const waitSec = Math.round(delay / 1000);

      if (level > prevLevel) {
        // Эскалация: 3-я неудача — предупреждение, 5-я — ошибка с подсказкой.
        if (level === 1) {
          log(
            'warn',
            `⚠️ [${account.username}] не удалось обновить OAuth-токен ${failures} раз подряд: ${reason} · повтор через ${waitSec} с (backoff до 10 мин)`,
            { accountId: account.id, connectionProblem: true, service: 'OAuth' },
          );
        } else {
          log(
            'error',
            `⚠️ [${account.username}] OAuth-токен не обновляется (${failures} неудач подряд): ${reason} · возможно, сессия отозвана — переавторизуйте аккаунт. Повторы с backoff до 10 мин`,
            { accountId: account.id, connectionProblem: true, service: 'OAuth' },
          );
        }
      } else if (failures === 1 || failures === 2) {
        log(
          'warn',
          `[${account.username}] не удалось обновить OAuth-токен (попытка ${failures}): ${reason} · повтор через ${waitSec} с`,
          { accountId: account.id },
        );
      }
      return token;
    }
  }

  forget(accountId: string): void {
    this.clients.delete(accountId);
    this.tokenRefresh.delete(accountId);
  }
}

export class StatusMonitor {
  private streams = new Map<string, { at: number; value: StreamStatus }>();
  private balances = new Map<string, { at: number; value: ChannelPointsSnapshot | null }>();

  async getStreams(
    gql: TwitchGql,
    logins: string[],
    opts: { maxAgeMs?: number; force?: boolean } = {},
  ): Promise<Map<string, StreamStatus>> {
    const maxAge = opts.maxAgeMs ?? STREAM_TTL_MS;
    const now = Date.now();
    const unique = [...new Set(logins.map((l) => l.trim().toLowerCase()).filter(Boolean))];

    const stale = unique.filter((login) => {
      if (opts.force) return true;
      const cached = this.streams.get(login);
      return !cached || now - cached.at > maxAge;
    });

    if (stale.length) {
      const fresh = await gql.fetchStreams(stale);
      for (const [login, value] of fresh) this.streams.set(login, { at: now, value });
      // Каналы, которых Twitch не вернул (удалён/переименован), не кешируем как «оффлайн навсегда».
      for (const login of stale) {
        if (!fresh.has(login) && !this.streams.has(login)) {
          this.streams.set(login, {
            at: now,
            value: {
              channelId: '',
              login,
              displayName: login,
              profileImageUrl: '',
              isLive: false,
              streamId: null,
              game: null,
              gameId: null,
              viewers: 0,
              startedAt: null,
            },
          });
        }
      }
    }

    const out = new Map<string, StreamStatus>();
    for (const login of unique) {
      const cached = this.streams.get(login);
      if (cached) out.set(login, cached.value);
    }
    return out;
  }

  async getBalances(
    accountId: string,
    gql: TwitchGql,
    logins: string[],
    opts: { maxAgeMs?: number; force?: boolean; onlyLive?: Set<string> } = {},
  ): Promise<Map<string, ChannelPointsSnapshot>> {
    const maxAge = opts.maxAgeMs ?? BALANCE_TTL_MS;
    const now = Date.now();
    const unique = [...new Set(logins.map((l) => l.trim().toLowerCase()).filter(Boolean))];

    const stale = unique.filter((login) => {
      if (opts.onlyLive && !opts.onlyLive.has(login)) return false;
      if (opts.force) return true;
      const cached = this.balances.get(`${accountId}:${login}`);
      return !cached || now - cached.at > maxAge;
    });

    for (let i = 0; i < stale.length; i += 20) {
      const part = stale.slice(i, i + 20);
      try {
        const fresh = await gql.fetchChannelPointsBatch(part);
        for (const login of part) {
          const key = `${accountId}:${login}`;
          const existing = this.balances.get(key);
          // Если событие points-earned уже записало более свежий баланс,
          // не затираем его результатом запроса, начатого раньше.
          if (existing && existing.at > now) continue;
          this.balances.set(key, { at: now, value: fresh.get(login) ?? null });
        }
      } catch (err) {
        log('warn', `Балансы: пачка из ${part.length} каналов не получена — ${(err as Error).message}`);
        break;
      }
    }

    const out = new Map<string, ChannelPointsSnapshot>();
    for (const login of unique) {
      const cached = this.balances.get(`${accountId}:${login}`);
      if (cached?.value) out.set(login, cached.value);
    }
    return out;
  }

  primeBalance(accountId: string, login: string, value: ChannelPointsSnapshot): void {
    this.balances.set(`${accountId}:${login.toLowerCase()}`, { at: Date.now(), value });
  }

  invalidateAccount(accountId: string): void {
    for (const key of [...this.balances.keys()]) {
      if (key.startsWith(`${accountId}:`)) this.balances.delete(key);
    }
  }
}

export const monitor = new StatusMonitor();
