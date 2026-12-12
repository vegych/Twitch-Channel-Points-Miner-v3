/**
 * Настройки на стримера с каскадом, как в TCPM:
 *   1. override конкретного стримера (config.streamerOverrides / account.streamerOverrides)
 *   2. настройки аккаунта (account.betSettings — то, что редактируется в панели)
 *   3. minerSettings.streamerDefaults
 *   4. встроенный дефолт
 * Источник: streamer_settings в TCPM + BetSettings.
 */

import type { AccountRecord, PanelConfig } from './store';

export type BetStrategy = 'SMART' | 'PERCENTAGE' | 'HIGH_ODDS' | 'LOW_ODDS' | 'MOST_VOTED' | 'SMART_MONEY';
export type OutcomeKey =
  | 'TOTAL_USERS'
  | 'TOTAL_POINTS'
  | 'PERCENTAGE_USERS'
  | 'ODDS'
  | 'ODDS_PERCENTAGE'
  | 'TOP_POINTS';
export type FilterOp = 'GT' | 'LT' | 'GTE' | 'LTE';
export type ChatPresence = 'ONLINE' | 'ALWAYS' | 'NEVER' | 'OFFLINE';
export type Priority = 'STREAK' | 'DROPS' | 'ORDER';

export interface BetConfig {
  strategy: BetStrategy;
  /** % от баланса канала */
  percentage: number;
  /** разница между исходами (SMART), в % зрителей */
  percentageGap: number;
  maxPoints: number;
  minimumPoints: number;
  stealthMode: boolean;
  delayMode: 'FROM_END' | 'FROM_START' | 'PERCENT_REMAINING';
  delay: number;
  /** Для PERCENT_REMAINING: сколько % окна должно остаться до ставки. */
  delayPercent: number;
  filter: { by: OutcomeKey; where: FilterOp; value: number } | null;
}

export interface StreamerSettings {
  makePredictions: boolean;
  followRaid: boolean;
  claimDrops: boolean;
  claimMoments: boolean;
  watchStreak: boolean;
  communityGoals: boolean;
  chat: ChatPresence;
  bet: BetConfig;
}

export const DEFAULT_STREAMER_SETTINGS: StreamerSettings = {
  makePredictions: true,
  followRaid: true,
  claimDrops: true,
  claimMoments: true,
  watchStreak: true,
  communityGoals: false,
  chat: 'ONLINE',
  bet: {
    strategy: 'SMART',
    percentage: 5,
    percentageGap: 20,
    maxPoints: 50000,
    minimumPoints: 0,
    stealthMode: true,
    delayMode: 'FROM_END',
    delay: 10,
    delayPercent: 40,
    filter: null,
  },
};

export type StreamerSettingsOverride = Partial<Omit<StreamerSettings, 'bet'>> & { bet?: Partial<BetConfig> };

/** Панель хранит ставки в snake_case (как в TCPM-конфиге) — приводим к нашему виду. */
function fromAccountBetSettings(raw: Record<string, any> | undefined): StreamerSettingsOverride {
  if (!raw) return {};

  const bet: Partial<BetConfig> = {};
  if (typeof raw.strategy === 'string') bet.strategy = normalizeStrategy(raw.strategy);
  if (raw.percentage !== undefined) bet.percentage = Number(raw.percentage);
  if (raw.percentage_gap !== undefined) bet.percentageGap = Number(raw.percentage_gap);
  if (raw.max_points !== undefined) bet.maxPoints = Number(raw.max_points);
  if (raw.minimum_points !== undefined) bet.minimumPoints = Number(raw.minimum_points);
  if (raw.stealth_mode !== undefined) bet.stealthMode = Boolean(raw.stealth_mode);
  if (raw.delay_mode !== undefined) {
    const mode = String(raw.delay_mode).toUpperCase();
    bet.delayMode =
      mode === 'FROM_START' ? 'FROM_START' : mode === 'PERCENT_REMAINING' ? 'PERCENT_REMAINING' : 'FROM_END';
  }
  if (raw.delay !== undefined) bet.delay = Number(raw.delay);
  if (raw.delay_percent !== undefined) bet.delayPercent = Number(raw.delay_percent);
  if (raw.delayPercent !== undefined) bet.delayPercent = Number(raw.delayPercent);

  if (raw.filterBy && raw.filterWhere && raw.filterValue !== undefined) {
    bet.filter = {
      by: String(raw.filterBy).toUpperCase() as OutcomeKey,
      where: String(raw.filterWhere).toUpperCase() as FilterOp,
      value: Number(raw.filterValue),
    };
  }

  return { bet };
}

function normalizeStrategy(value: string): BetStrategy {
  const upper = String(value).toUpperCase().replace(/-/g, '_');
  const allowed: BetStrategy[] = ['SMART', 'PERCENTAGE', 'HIGH_ODDS', 'LOW_ODDS', 'MOST_VOTED', 'SMART_MONEY'];
  return (allowed.find((item) => item === upper) ?? 'SMART') as BetStrategy;
}

function applyOverride(base: StreamerSettings, override?: StreamerSettingsOverride): StreamerSettings {
  if (!override) return base;
  const { bet, ...rest } = override;

  return {
    ...base,
    ...(rest as Partial<StreamerSettings>),
    bet: { ...base.bet, ...(bet ?? {}) },
  };
}

/** Полный набор настроек для канала с учётом каскада. */
export function resolveStreamerSettings(
  login: string,
  config: PanelConfig,
  account?: AccountRecord,
): StreamerSettings {
  const key = login.toLowerCase();
  const miner = (config.minerSettings ?? {}) as Record<string, any>;

  let settings: StreamerSettings = { ...DEFAULT_STREAMER_SETTINGS, bet: { ...DEFAULT_STREAMER_SETTINGS.bet } };

  // 3. Дефолты из панели (streamerDefaults + chatPresence).
  const defaults = miner.streamerDefaults as StreamerSettingsOverride | undefined;
  settings = applyOverride(settings, defaults);
  if (miner.chatPresence) settings.chat = String(miner.chatPresence).toUpperCase() as ChatPresence;

  // 1b. Глобальный каскад ставки для всех каналов.
  const globalBet = miner.betDefaults as StreamerSettingsOverride['bet'] | undefined;
  if (globalBet) settings.bet = { ...settings.bet, ...globalBet };

  // 2. Настройки аккаунта.
  settings = applyOverride(settings, fromAccountBetSettings(account?.betSettings as Record<string, any>));

  // 1. Персональные overrides.
  const globalOverrides = (config.streamerOverrides ?? {}) as Record<string, StreamerSettingsOverride>;
  if (globalOverrides[key]) settings = applyOverride(settings, globalOverrides[key]);

  const accountOverrides = (account?.streamerOverrides ?? {}) as Record<string, StreamerSettingsOverride>;
  if (accountOverrides[key]) settings = applyOverride(settings, accountOverrides[key]);

  return settings;
}

export interface StreamerPriorityInfo {
  login: string;
  isLive: boolean;
  points: number;
  hasPendingDrops: boolean;
  hasStreak: boolean;
}

/**
 * Порядок, в котором майнер обслуживает каналы.
 * STREAK → DROPS → ORDER, как в TCPM.
 *
 * Важно: hasStreak/hasPendingDrops заполняются реальными данными; если данных
 * нет, канал просто попадает в группу ORDER.
 */
export function orderByPriority(streamers: StreamerPriorityInfo[], priority: Priority[]): StreamerPriorityInfo[] {
  const rank = (streamer: StreamerPriorityInfo): number => {
    for (let index = 0; index < priority.length; index += 1) {
      const rule = priority[index];
      if (rule === 'STREAK' && streamer.hasStreak) return index;
      if (rule === 'DROPS' && streamer.hasPendingDrops) return index;
    }
    return priority.length;
  };

  return [...streamers].sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    // ORDER: больше баллов — выше (иначе просто по логину, чтобы порядок был стабильным).
    if (b.points !== a.points) return b.points - a.points;
    return a.login.localeCompare(b.login);
  });
}
