/**
 * Хранилище config.json: атомарная запись (tmp + rename), кеш в памяти,
 * мягкое слияние вложенных секций.
 *
 * В дефолтах нет ни одного «демо» значения: пустой список аккаунтов,
 * пустой blacklist, пустые токены Телеграма.
 */

import { promises as fs, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { ProxyBinding, ProxyProfile } from './proxy';

export interface AccountRecord {
  id: string;
  username: string;
  status: 'running' | 'paused' | 'stopped';
  oauthToken?: string;
  refreshToken?: string | null;
  tokenExpiresAt?: number;
  userId?: string;
  proxy?: string;
  /** Прокси-профили и scope для этого аккаунта. */
  proxyBinding?: ProxyBinding;
  betSettings?: Record<string, any>;
  streamers?: Array<Record<string, any>>;
  [key: string]: unknown;
}

export interface PanelConfig {
  accounts?: AccountRecord[];
  antiDetect?: Record<string, any>;
  /** Глобальный HTTP/HTTPS-прокси для Twitch, ИИ и Telegram. */
  proxy?: { url?: string; enabled?: boolean; [key: string]: unknown };
  /** Профили прокси, из которых аккаунты выбирают привязку. */
  proxies?: ProxyProfile[];
  telegram?: { token?: string; chatId?: string; enableInlineButtons?: boolean; [key: string]: unknown };
  ssl?: Record<string, any>;
  blacklist?: string[];
  minerSettings?: {
    autoClaimChests?: boolean;
    autoPredictions?: boolean;
    statusPollSeconds?: number;
    balanceRefreshSeconds?: number;
    streamerDefaults?: Record<string, boolean>;
    notifications?: Record<string, any>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export function defaultConfig(): PanelConfig {
  return {
    accounts: [],
    proxy: { url: '' },
    proxies: [],
    antiDetect: {
      humanizerEnabled: false,
      minClaimDelaySec: 0,
      maxClaimDelaySec: 0,
      lastSecondBetOffsetSec: 0,
      rotateUserAgents: false,
      gqlPerMinute: 60,
      gqlBurst: 10,
    },
    telegram: { token: '', chatId: '', enableInlineButtons: false },
    ssl: { enabled: true, domain: 'localhost', port: 2053, autoRenewEnabled: true },
    blacklist: [],
    minerSettings: {
      autoClaimChests: true,
      autoPredictions: true,
      statusPollSeconds: 60,
      balanceRefreshSeconds: 600,
      dropsRefreshSeconds: 300,
      /** Учёт глобальных квестов и бейджей Twitch (RewardCampaigns/RewardProgress). */
      trackRewards: true,
      /** Отдавать свободный слот (когда стрики и дропы не активны) под watch-minute квест. */
      steerRewards: true,
      /** Как часто опрашивать прогресс квестов, секунд. */
      rewardsRefreshSeconds: 300,
      watchEnabled: true,
      watchTickSeconds: 20,
      /** Сколько секунд держим одну пару каналов, прежде чем менять. */
      watchHoldSeconds: 360,
      /** Если дропу осталось ≤ N минут — отдаём ему слот вне очереди. */
      dropsPreemptMinutes: 15,
      /** Порядок обычного просмотра: POINTS_DESC | POINTS_ASC | FOLLOWED_NEW | FOLLOWED_OLD | RANDOM | CUSTOM. */
      watchOrder: 'POINTS_DESC',
      /** Ручной порядок каналов для watchOrder=CUSTOM (логины в нужной последовательности). */
      watchOrderCustom: [],
      /** Язык интерфейса, бота и уведомлений: ru | en | es | de | zh | fr. */
      language: 'ru',
      /** Часовой пояс для счётчика «за сегодня» и границ дня. */
      timezone: 'Europe/Moscow',
      streamerDefaults: {
        makePredictions: true,
        claimDrops: true,
        claimMoments: true,
        watchStreak: true,
      },
      notifications: {},
    },
  };
}

const NESTED_KEYS = ['antiDetect', 'proxy', 'telegram', 'ssl', 'minerSettings', 'ai'];

export class ConfigStore {
  private cache: PanelConfig | null = null;
  private pendingWrite: Promise<void> = Promise.resolve();

  constructor(private readonly file: string) {}

  async read(): Promise<PanelConfig> {
    if (this.cache) return this.cache;

    try {
      const raw = await fs.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw) as PanelConfig;
      const defaults = defaultConfig();
      const merged: PanelConfig = { ...defaults, ...parsed };

      // Новые поля настроек должны появляться и у старых config.json,
      // поэтому вложенные секции сливаем, а не заменяем целиком.
      for (const key of NESTED_KEYS) {
        if (parsed[key] && typeof parsed[key] === 'object' && defaults[key] && typeof defaults[key] === 'object') {
          merged[key] = { ...(defaults[key] as object), ...(parsed[key] as object) };
        }
      }
      if (parsed.minerSettings?.streamerDefaults) {
        merged.minerSettings = {
          ...merged.minerSettings,
          streamerDefaults: {
            ...defaults.minerSettings?.streamerDefaults,
            ...parsed.minerSettings.streamerDefaults,
          },
        };
      }
      delete (merged as Record<string, unknown>).security;

      this.cache = merged;
      if ((parsed as Record<string, unknown>).security) {
        // Старые пароли/2FA больше не используются — убираем из config.json.
        await this.persist(merged);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn(`[config] не удалось прочитать ${this.file}:`, (err as Error).message);
      }
      this.cache = defaultConfig();
      await this.persist(this.cache);
    }
    return this.cache;
  }

  /**
   * Синхронный вариант чтения — нужен на старте в CJS-сборке (pkg/SEA).
   * Логика слияния та же, что в read().
   */
  readSync(): PanelConfig {
    if (this.cache) return this.cache;

    try {
      const raw = readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw) as PanelConfig;
      const defaults = defaultConfig();
      const merged: PanelConfig = { ...defaults, ...parsed };

      for (const key of NESTED_KEYS) {
        if (parsed[key] && typeof parsed[key] === 'object' && defaults[key] && typeof defaults[key] === 'object') {
          merged[key] = { ...(defaults[key] as object), ...(parsed[key] as object) };
        }
      }
      if (parsed.minerSettings?.streamerDefaults) {
        merged.minerSettings = {
          ...merged.minerSettings,
          streamerDefaults: {
            ...defaults.minerSettings?.streamerDefaults,
            ...parsed.minerSettings.streamerDefaults,
          },
        };
      }
      delete (merged as Record<string, unknown>).security;

      this.cache = merged;
      if ((parsed as Record<string, unknown>).security) {
        try {
          writeFileSync(this.file, JSON.stringify(this.cache, null, 2), 'utf8');
        } catch {
          // не критично: уберём при следующей записи
        }
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn(`[config] не удалось прочитать ${this.file}:`, (err as Error).message);
      }
      this.cache = defaultConfig();
      try {
        mkdirSync(path.dirname(this.file), { recursive: true });
        writeFileSync(this.file, JSON.stringify(this.cache, null, 2), 'utf8');
      } catch {
        // записать не удалось — работаем на дефолтах в памяти
      }
    }
    return this.cache;
  }

  async patch(patch: Partial<PanelConfig>): Promise<PanelConfig> {
    const current = await this.read();
    const next: PanelConfig = { ...current, ...patch };

    for (const key of NESTED_KEYS) {
      if (patch[key] && typeof patch[key] === 'object' && current[key] && typeof current[key] === 'object') {
        next[key] = { ...(current[key] as object), ...(patch[key] as object) };
      }
    }
    delete (next as Record<string, unknown>).security;

    // Прогресс дропсов — отображение, а не настройка. Не храним его в config.json:
    // иначе после получения награды в таблице остаётся старая строка.
    if (Array.isArray(next.accounts)) {
      next.accounts = next.accounts.map((account) => ({
        ...account,
        streamers: (account.streamers ?? []).map((streamer) => {
          const rest = { ...(streamer as Record<string, any>) };
          delete rest.dropsProgress;
          delete rest.dropDetails;
          return rest;
        }),
      }));
    }

    this.cache = next;
    await this.persist(next);
    return next;
  }

  /** Прямая запись без слияния — для случаев, когда фронт присылает весь объект. */
  async replace(next: PanelConfig): Promise<PanelConfig> {
    this.cache = next;
    await this.persist(next);
    return next;
  }

  async updateAccount(accountId: string, updater: (account: AccountRecord) => AccountRecord): Promise<AccountRecord | null> {
    const config = await this.read();
    const accounts = config.accounts ?? [];
    const index = accounts.findIndex((a) => a.id === accountId);
    if (index === -1) return null;

    const updated = updater(accounts[index]);
    const nextAccounts = [...accounts];
    nextAccounts[index] = updated;
    await this.patch({ accounts: nextAccounts });
    return updated;
  }

  private async persist(value: PanelConfig): Promise<void> {
    const write = async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      const json = JSON.stringify(value, null, 2);
      await fs.writeFile(tmp, json, { encoding: 'utf8', mode: 0o600 });

      // Одна резервная копия перед перезаписью: случайный пустой список
      // аккаунтов больше не уносит токены безвозвратно.
      try {
        await fs.copyFile(this.file, `${this.file}.bak`);
      } catch {
        // файла ещё нет — бэкапить нечего
      }

      // На Windows rename может не пройти, если файл держит антивирус/редактор.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await fs.rename(tmp, this.file);
          return;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code;
          if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') throw err;
          await new Promise((resolve) => setTimeout(resolve, 120 * (attempt + 1)));
        }
      }
      await fs.writeFile(this.file, json, 'utf8');
    };
    // Сериализуем записи, чтобы не перетереть файл параллельными запросами.
    this.pendingWrite = this.pendingWrite.then(write, write);
    await this.pendingWrite;
  }
}

/** "oauth:abc" → "abc"; мусор → null. */
export function normalizeToken(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const token = raw.replace(/^oauth:/i, '').trim();
  return token.length > 20 && !/^demo/i.test(token) ? token : null;
}

export function accountToken(account: AccountRecord | undefined): string | null {
  if (!account) return null;
  return normalizeToken(account.oauthToken);
}
