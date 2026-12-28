/**
 * Автоматика: сундуки, дропсы, онлайн-статусы, предикшны и ИИ-ставки.
 *
 * Формат логов повторяет TCPM:
 *   🚀 +10 → streamer_a (2.05M points) - Reason: WATCH.
 *   📦 Claim Mailbox (Mailbox) 120/120 (100%)
 *   🥳 streamer_two (898.7k points) is Online!
 *
 * Все строки — следствие реальных событий Twitch (PubSub) или реального
 * опроса статусов. Таймеры ничего не «рисуют».
 */

import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import { ConfigStore, PanelConfig, AccountRecord, accountToken } from './store';
import { AccountRegistry, StatusMonitor, deviceIdFor } from './monitor';
import { TwitchGql, isTokenRejected } from './twitch/gql';
import type { StreamStatus } from './twitch/gql';
import { TwitchPubSub, playbackTopic, pointsTopic, predictionTopic, raidTopic } from './twitch/pubsub';
import type { ClaimAvailable, PointsEarned, PredictionEvent } from './twitch/pubsub';
import { TwitchChat } from './ai/chat';
import { AiAdvisor, NullAdvisor, PredictionAdvice } from './ai/advisor';
import { computeStrategyBet, oddsFor, stakeFor, MIN_TWITCH_BET } from './ai/strategy';
import { resolveStreamerSettings, orderByPriority } from './streamer-settings';
import type { Priority, StreamerSettings } from './streamer-settings';
import { BetStore } from './bets';
import type { BetRecord } from './bets';
import { buildProxyChain, type ProxyPurpose } from './proxy';
import { PointsStats } from './points-stats';
import { StreakStore } from './streaks';
import { DropsTracker } from './drops';
import { RewardsTracker } from './rewards';
import type { RewardPick } from './rewards';
import { WatchService } from './watch';
import type { WatchTarget } from './watch';
import { emitEvent, log } from './bus';
import { streamerWithPoints, millify, withGame } from './format';
import { t, normalizeLanguage, type Language } from './i18n';

interface MinerDeps {
  store: ConfigStore;
  registry: AccountRegistry;
  monitor: StatusMonitor;
  advisor: AiAdvisor | NullAdvisor;
  bets: BetStore;
  points: PointsStats;
  streaks: StreakStore;
  /** Каталог для drops-state-*.json (антидубль логов дропсов после рестарта). */
  stateDir?: string;
}

interface TrackedChannel {
  login: string;
  channelId: string;
  streamId: string | null;
  /** Время начала текущего стрима (stream.createdAt) — для привязки стрика к стриму. */
  startedAt: string | null;
  game: string | null;
  gameId: string | null;
}

export class AccountRuntime {
  readonly gql: TwitchGql;
  readonly pubsub: TwitchPubSub;
  readonly chat: TwitchChat;
  readonly drops: DropsTracker;
  readonly rewards: RewardsTracker;

  /** Ручное закрепление каналов за слотами просмотра (null — авто). */
  private slotPins: [string | null, string | null] = [null, null];
  private slotSaveTimer: NodeJS.Timeout | null = null;
  private lastRewardsAt = 0;
  private lastRewardPickKey = '';

  private userId: string | null = null;
  private tracked = new Map<string, TrackedChannel>();
  private online = new Map<string, boolean>();
  private claimedChests = new Set<string>();
  private handledEvents = new Set<string>();
  /** Предикшны, которые Twitch уже закрыл: отменяем отложенную ставку. */
  private closedEvents = new Set<string>();
  /** Живые данные предикшнов: обновляются из event-updated (пулы, кефы). */
  private predictions = new Map<string, PredictionEvent>();
  /** Какие предикшны уже видели: защита от повторного event-created после реконнекта. */
  private seenEvents = new Set<string>();
  /** Пауза ИИ после 429/квоты: не долбим API каждый предикшн. */
  private aiQuotaUntil = 0;
  private aiQuotaLogged = false;
  private lastDropsAt = 0;
  private stopped = false;
  private startPromise: Promise<void> | null = null;
  private watchService: WatchService | null = null;
  private watchTimer: NodeJS.Timeout | null = null;
  /** Ключ последнего набора слотов просмотра (для обновления признака фарма дропов). */
  private lastTargetsKey = '';
  private watching = false;
  private pointsByLogin = new Map<string, number>();
  private watchErrors = new Map<string, { at: number; reason: string }>();
  /** Диагностика проблем с watch-запросами (алерт после 15 минут без успеха). */
  private watchProblemSince = 0;
  private watchProblemAlertedAt = 0;
  /**
   * Watch streak: бонус дают за первые минуты после выхода в эфир.
   * TCPM ставит watch_streak_missing=True при старте стрима и снимает по WATCH_STREAK.
   */
  private streakPending = new Map<string, { since: number; watchedMs: number }>();
  /** Когда последний раз сверяли счётчик стрика с Twitch (login → timestamp). */
  private streakCountSyncedAt = new Map<string, number>();
  private streakCountSyncing = false;
  private joinedRaids = new Set<string>();
  /** Время последнего рейда канала: после рейда Twitch может прислать кратковременный stream-up. */
  private recentRaidAt = new Map<string, number>();
  /** Отложенное сообщение «Вступил в рейд»: печатаем после начисления +250 RAID. */
  private pendingRaidLogs = new Map<
    string,
    { from: string; to: string; raidId: string; timer: NodeJS.Timeout }
  >();
  /** Когда последний раз писали «is Online!» — чтобы не спамить при рестартах стрима. */
  private onlineLoggedAt = new Map<string, number>();
  /** Пауза между попытками claim по одному каналу. */
  private lastClaimAt = new Map<string, number>();
  /** Антидубль упоминаний: канал+автор → время последнего уведомления. */
  private mentionCooldown = new Map<string, number>();
  /** Закрепление: кампания дропса → канал, через который качаем прогресс. */
  private campaignChannel = new Map<string, string>();
  /** Детектор застоя дропов: кампания → наблюдение за прогрессом на закреплённом канале. */
  private dropStall = new Map<
    string,
    { pinned: string; progress: number; since: number; logged: boolean; blocked: Set<string>; attempts: number }
  >();
  /**
   * Эскалация по застрявшим кампаниям: сколько застоев подряд и какие каналы
   * уже не помогли. Живёт дольше паузы, сбрасывается при росте прогресса.
   */
  private dropEscalation = new Map<string, { attempts: number; blocked: Set<string>; lastStallAt: number }>();
  /** Результаты ставок, которые уже залогированы (points-earned и event-resolved не дублируются). */
  private resultLogged = new Set<string>();
  /** Держим выбранные каналы дольше одного тика — иначе просмотр не накапливается. */
  private currentTargets: WatchTarget[] = [];
  private targetsUntil = 0;
  /** Отпечаток Twitch-маршрута: меняется — переподключаем WebSocket. */
  private proxyBindingKey = '';

  constructor(
    private account: AccountRecord,
    private config: PanelConfig,
    private readonly deps: MinerDeps,
  ) {
    this.proxyBindingKey = JSON.stringify({
      profileId: account.proxyBinding?.profileId,
      fallbackIds: account.proxyBinding?.fallbackIds ?? [],
      twitch: account.proxyBinding?.scopes?.twitch !== false,
    });
    this.gql = new TwitchGql(deviceIdFor(account), accountToken(account), {
      proxyChain: () => this.proxyChain('twitch'),
    });
    this.chat = new TwitchChat({
      selfLogin: account.username,
      mentionWithoutAt: Boolean((config.minerSettings as Record<string, any> | undefined)?.disableAtInNickname),
      onMention: ({ channel, user, text }) => this.handleMention(channel, user, text),
      getProxyChain: () => this.proxyChain('twitch'),
      onLog: (level, message) =>
        log(level, `[${this.account.username}] ${message}`, { accountId: this.account.id }),
    });
    this.pubsub = new TwitchPubSub({
      authToken: async () => {
        const current = await this.deps.registry.find(this.account.id);
        return current ? accountToken(current) : null;
      },
      onLog: (level, message, meta) =>
        log(level, `[${this.account.username}] ${message}`, { accountId: this.account.id, ...(meta ?? {}) }),
      debugUnknown: process.env.PUBSUB_DEBUG === 'true',
      getProxyChain: () => this.proxyChain('twitch'),
    });
    this.drops = new DropsTracker({
      accountId: account.id,
      username: account.username,
      autoClaim: this.claimDropsEnabled(),
      getLanguage: () => this.lang,
      getPinnedChannel: (campaignId) => this.campaignChannel.get(campaignId),
      stateDir: this.deps.stateDir,
      getFarmingState: (progress) => this.farmingStateFor(progress),
    });
    this.rewards = new RewardsTracker({
      accountId: account.id,
      getLanguage: () => this.lang,
      stateDir: this.deps.stateDir,
      shouldTrack: () => this.config.minerSettings?.trackRewards !== false,
    });
    this.loadWatchSlots();
  }

  // ------------------------------------------------------------ слоты просмотра

  private get slotFile(): string | null {
    if (!this.deps.stateDir) return null;
    const safe = this.account.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.deps.stateDir, `watch-slots-${safe}.json`);
  }

  private loadWatchSlots(): void {
    const file = this.slotFile;
    if (!file) return;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as { slots?: unknown };
      const list = Array.isArray(raw?.slots) ? raw.slots : [];
      this.slotPins = [0, 1].map((index) => {
        const value = list[index];
        return typeof value === 'string' && value.trim() ? value.trim().toLowerCase() : null;
      }) as [string | null, string | null];
      if (this.slotPins[0] && this.slotPins[0] === this.slotPins[1]) this.slotPins[1] = null;
    } catch {
      // файла ещё нет — работаем в авто-режиме
    }
  }

  private scheduleSlotSave(): void {
    if (!this.slotFile || this.slotSaveTimer) return;
    this.slotSaveTimer = setTimeout(() => {
      this.slotSaveTimer = null;
      void this.saveWatchSlots();
    }, 400);
    this.slotSaveTimer.unref?.();
  }

  private async saveWatchSlots(): Promise<void> {
    const file = this.slotFile;
    if (!file) return;
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, `${JSON.stringify({ slots: this.slotPins }, null, 2)}\n`, 'utf8');
      await fs.rename(tmp, file);
    } catch {
      // некритично: после рестарта слоты вернутся в авто-режим
    }
  }

  /** Состояние слотов просмотра: закрепления, фактические цели и доступные каналы. */
  watchSlotsStatus() {
    const targets = this.currentTargets.map((target) => target.login);
    const available = [...this.tracked.values()]
      .map((channel) => ({
        login: channel.login,
        isLive: Boolean(this.online.get(channel.channelId) && channel.streamId),
        game: channel.game,
      }))
      .sort((a, b) => Number(b.isLive) - Number(a.isLive) || a.login.localeCompare(b.login));
    return {
      accountId: this.account.id,
      pins: [...this.slotPins] as Array<string | null>,
      slots: [targets[0] ?? null, targets[1] ?? null] as Array<string | null>,
      auto: !this.slotPins.some(Boolean),
      available,
      rewards: this.rewards.summary(),
    };
  }

  /** Закрепить каналы за слотами 1/2 (null — авто-подбор для этого слота). */
  async setWatchSlots(next: unknown): Promise<ReturnType<AccountRuntime['watchSlotsStatus']>> {
    const list = Array.isArray(next) ? next : [];
    const known = new Set<string>();
    for (const channel of this.tracked.values()) known.add(channel.login.toLowerCase());
    for (const streamer of (this.account.streamers ?? []) as Array<Record<string, any>>) {
      const login = String(streamer?.name ?? '').trim().toLowerCase();
      if (login) known.add(login);
    }

    const normalize = (value: unknown): string | null => {
      if (value === null || value === undefined) return null;
      const login = String(value).trim().toLowerCase();
      if (!login || !known.has(login)) return null;
      return login;
    };
    const pins: [string | null, string | null] = [normalize(list[0]), normalize(list[1])];
    if (pins[0] && pins[0] === pins[1]) pins[1] = null;

    const changed = pins[0] !== this.slotPins[0] || pins[1] !== this.slotPins[1];
    this.slotPins = pins;
    if (changed) {
      this.targetsUntil = 0;
      this.scheduleSlotSave();
      const label = (value: string | null) => value ?? 'авто';
      log('info', `📌 Слоты просмотра: слот 1 → ${label(pins[0])}, слот 2 → ${label(pins[1])}`, {
        category: 'SYSTEM',
        accountId: this.account.id,
      });
    }
    return this.watchSlotsStatus();
  }

  /** Поменять слоты 1 и 2 местами (если закреплений нет — закрепить текущие цели наоборот). */
  async swapWatchSlots(): Promise<ReturnType<AccountRuntime['watchSlotsStatus']>> {
    let current: [string | null, string | null] = [this.slotPins[0], this.slotPins[1]];
    if (!current[0] && !current[1]) {
      current = [
        this.currentTargets[0]?.login?.toLowerCase() ?? null,
        this.currentTargets[1]?.login?.toLowerCase() ?? null,
      ];
    }
    return this.setWatchSlots([current[1], current[0]]);
  }

  /** Вернуть авто-подбор слотов. */
  async clearWatchSlots(): Promise<ReturnType<AccountRuntime['watchSlotsStatus']>> {
    return this.setWatchSlots([null, null]);
  }

  get accountId(): string {
    return this.account.id;
  }

  /** Цепочка прокси для аккаунта и назначения. */
  private proxyChain(purpose: ProxyPurpose): Array<string | null> {
    return buildProxyChain(this.config.proxies, this.account.proxyBinding, purpose);
  }

  /** Текущий язык уведомлений (меняется на лету из config.json). */
  private get lang(): Language {
    return normalizeLanguage(this.config.minerSettings?.language);
  }

  /** Реально ли дроп фармится сейчас: его закреплённый канал в слотах просмотра и в эфире. */
  private farmingStateFor(progress: {
    campaignId: string;
    dropId: string;
    channelLogins: string[];
  }): { farming: boolean; channel: string | null } {
    const pinned = (
      this.campaignChannel.get(progress.campaignId) ??
      progress.channelLogins[0] ??
      ''
    ).trim();
    if (!pinned) return { farming: false, channel: null };
    const login = pinned.toLowerCase();
    const target = this.currentTargets.find((item) => item.login.toLowerCase() === login);
    if (!target) return { farming: false, channel: null };
    const channel = this.tracked.get(target.channelId);
    if (!channel || !this.online.get(target.channelId) || !channel.streamId) {
      return { farming: false, channel: null };
    }
    return { farming: true, channel: channel.login };
  }

  /** Разослать панели свежий срез дропов (например, когда сменились слоты просмотра). */
  private emitDropsCurrent(): void {
    const drops = this.dropsSnapshot().drops;
    if (!drops.length) return;
    emitEvent({
      type: 'drops',
      accountId: this.account.id,
      username: this.account.username,
      drops,
    });
  }

  /** Диагностика планировщика просмотра: приоритет, очередь, дропсы, цели. */
  watchStatus() {
    // Показываем реальный план (один закреплённый канал на кампанию),
    // а не все каналы, где эта кампания доступна.
    const plan = this.preferredDropPlan();

    return {
      priority: (this.config.minerSettings?.priority as Priority[] | undefined) ?? ['STREAK', 'DROPS', 'ORDER'],
      watchOrder: String(this.config.minerSettings?.watchOrder ?? 'POINTS_DESC'),
      targets: this.currentTargets.map((target) => target.login),
      streakQueue: [...this.streakPending.keys()]
        .map((channelId) => this.tracked.get(channelId)?.login)
        .filter(Boolean),
      streakPending: [...this.streakPending.entries()].map(([channelId, pending]) => ({
        login: this.tracked.get(channelId)?.login ?? channelId,
        watchedSec: Math.round(pending.watchedMs / 1000),
        since: new Date(pending.since).toISOString(),
      })),
      dropsPlan: [...plan.entries()].map(([login, value]) => ({
        login,
        campaignId: value.campaignId,
        campaignName: value.campaignName,
        gameName: value.gameName,
        remainingMinutes: value.remainingMinutes,
      })),
      /** Закреплённые каналы: кампания → канал (один на кампанию). */
      campaignChannels: [...this.campaignChannel.entries()],
      dropsProgress: this.drops.snapshot().map((drop) => ({
        campaign: drop.campaignName,
        name: drop.name,
        watched: drop.watchedMinutes,
        required: drop.requiredMinutes,
        percent: drop.percent,
        channels: drop.channelLogins,
      })),
      /** Ручное закрепление слотов: [слот 1, слот 2] (null — авто). */
      slotPins: [...this.slotPins],
      rewards: this.rewards.summary(),
      dropStalls: [...this.dropStall.entries()].map(([campaignId, state]) => ({
        campaignId,
        pinned: state.pinned,
        attempts: state.attempts,
        stalledMinutes: Math.max(0, Math.round((Date.now() - state.since) / 60_000)),
        blocked: [...state.blocked],
      })),
    };
  }

  start(): Promise<void> {
    this.startPromise ??= this.startInternal();
    return this.startPromise;
  }

  private async startInternal(): Promise<void> {
    const me = await this.gql.fetchCurrentUser();
    if (!me) throw new Error('Twitch не вернул профиль — токен недействителен');
    this.userId = me.id;

    this.wireEvents();
    this.pubsub.connect();
    await this.pubsub.setTopics([pointsTopic(me.id)]);
    this.chat.connect();

    this.watchService = new WatchService(this.gql, me.id, () => this.proxyChain('twitch'));
    this.startWatchLoop();

    log('success', `${this.account.username} (user_id ${me.id}) запущен`, {
      accountId: this.account.id,
    });
    emitEvent({ type: 'state', accountId: this.account.id, state: 'running' });
  }

  private startWatchLoop(): void {
    this.stopWatchLoop();
    const tickMs = Math.max(10, Number(this.config.minerSettings?.watchTickSeconds ?? 20)) * 1000;

    this.watchTimer = setInterval(() => {
      void this.watchTick();
    }, tickMs);
    this.watchTimer.unref?.();
  }

  private stopWatchLoop(): void {
    if (this.watchTimer) clearInterval(this.watchTimer);
    this.watchTimer = null;
  }

  /**
   * Watch-time: Twitch начисляет баллы только за реальный просмотр.
   * TCPM держит максимум 2 канала — повторяем это ограничение.
   */
  private async watchTick(): Promise<void> {
    if (this.stopped || this.watching) return;
    if (this.config.minerSettings?.watchEnabled === false) return;
    if (!this.watchService) return;

    // Если на закреплённом за дроп-кампанией канале прогресс стоит 10 минут —
    // переключаем кампанию на другой живой канал (и сразу пересобираем слоты).
    if (this.checkDropStalls()) {
      this.targetsUntil = 0;
    }

    // Держим пару каналов фиксированной, пока не истечёт окно просмотра:
    // Twitch засчитывает только непрерывные минуты, а не «перескоки» раз в 20 с.
    const now = Date.now();
    let targets = this.currentTargets.filter((target) => {
      if (!this.online.get(target.channelId) || !target.streamId) return false;
      // Стрим мог перезапуститься: старый streamId/токен даёт 404 на сегментах.
      return this.tracked.get(target.channelId)?.streamId === target.streamId;
    });

    if (now >= this.targetsUntil || targets.length < this.currentTargets.length) {
      targets = this.pickWatchTargets();
      const nextKey = targets
        .map((target) => target.login.toLowerCase())
        .sort()
        .join(',');
      this.currentTargets = targets;
      if (nextKey !== this.lastTargetsKey) {
        this.lastTargetsKey = nextKey;
        this.emitDropsCurrent();
      }
      const holdSeconds = Math.max(120, Number(this.config.minerSettings?.watchHoldSeconds ?? 360));
      this.targetsUntil = now + holdSeconds * 1000;
    }

    if (targets.length === 0) return;

    const debug = process.env.WATCH_DEBUG === 'true';
    if (debug) log('info', `[watch] цели: ${targets.map((target) => target.login).join(', ')}`);

    this.watching = true;
    let okAny = false;
    let lastFailure = '';
    try {
      for (const target of targets) {
        const result = await this.watchService.watch(target).catch((err: any) => ({
          ok: false as const,
          reason: String(err?.cause?.code ?? err?.code ?? err?.message ?? 'unknown'),
          warning: undefined,
        }));

        if (!result.ok) {
          lastFailure = `${target.login}: ${result.reason ?? 'неизвестно'}`;
          this.reportWatchError(target.login, result.reason ?? 'неизвестно');
          if (debug) log('info', `[watch] ${target.login}: отказ — ${result.reason ?? '?'}`);
        } else {
          okAny = true;
          if (result.warning) this.reportWatchError(target.login, result.warning);
          else this.watchErrors.delete(target.login);
          this.trackStreakWatch(target.channelId);
          if (debug) log('info', `[watch] ${target.login}: ok${result.warning ? ` (${result.warning})` : ''}`);
        }
      }
    } finally {
      this.watching = false;
      this.trackWatchOutcome(okAny, lastFailure);
    }
  }

  /** Если 15 минут подряд ни один watch-запрос не проходит — одно предупреждение в лог/Telegram. */
  private trackWatchOutcome(ok: boolean, failure: string): void {
    const now = Date.now();
    if (ok) {
      this.watchProblemSince = 0;
      this.watchProblemAlertedAt = 0;
      return;
    }
    if (!this.watchProblemSince) this.watchProblemSince = now;
    if (now - this.watchProblemSince < 15 * 60_000) return;
    if (now - this.watchProblemAlertedAt < 30 * 60_000) return;
    this.watchProblemAlertedAt = now;
    log(
      'warn',
      `⚠️ Проблема с просмотром: 15 мин нет успешных watch-запросов (${failure || 'неизвестная ошибка'})`,
      {
        category: 'SYSTEM',
        accountId: this.account.id,
        watchProblem: true,
      },
    );
  }

  private pickWatchTargets(): WatchTarget[] {
    const priority = (this.config.minerSettings?.priority as Priority[] | undefined) ?? ['STREAK', 'DROPS', 'ORDER'];
    const plan = this.preferredDropPlan();

    const live = [...this.tracked.values()].filter((channel) => this.online.get(channel.channelId) && channel.streamId);

    const info = live.map((channel) => ({
      login: channel.login,
      isLive: true,
      points: this.pointsByLogin.get(channel.login.toLowerCase()) ?? 0,
      // Только кампании с requirementType=WATCH: SUB-кампании смотреть бесполезно.
      hasPendingDrops: plan.has(channel.login.toLowerCase()),
      hasStreak:
        this.streakPending.has(channel.channelId) &&
        this.settingsFor(channel.login).watchStreak !== false,
    }));

    // Оба слота — на стрики, причём по кругу: первым идёт канал, который
    // мы меньше всего смотрели с момента выхода в эфир.
    const streakWatched = new Map<string, number>();
    const streakSince = new Map<string, number>();
    for (const channel of live) {
      const pending = this.streakPending.get(channel.channelId);
      if (pending && this.settingsFor(channel.login).watchStreak !== false) {
        streakWatched.set(channel.login.toLowerCase(), pending.watchedMs);
        streakSince.set(channel.login.toLowerCase(), pending.since);
      }
    }

    const ordered = orderByPriority(info, priority);

    // Делим на две группы, чтобы не перемешивать стрики с дропсами.
    const streakItems = ordered.filter((item) => streakWatched.has(item.login.toLowerCase()));
    const restItems = ordered.filter((item) => !streakWatched.has(item.login.toLowerCase()));

    streakItems.sort((a, b) => {
      const left = streakWatched.get(a.login.toLowerCase()) ?? 0;
      const right = streakWatched.get(b.login.toLowerCase()) ?? 0;
      if (left !== right) return left - right;
      // Новый онлайн-канал (меньше просмотрено / позже начал) идёт первым,
      // после его стрика возвращаемся к остальным.
      const leftSince = streakSince.get(a.login.toLowerCase()) ?? 0;
      const rightSince = streakSince.get(b.login.toLowerCase()) ?? 0;
      if (leftSince !== rightSince) return rightSince - leftSince;
      return b.points - a.points;
    });

    // Внутри группы DROPS — сначала канал, которому меньше осталось до награды.
    const orderItems = restItems.filter((item) => !plan.has(item.login.toLowerCase()));

    this.applyWatchOrder(orderItems);

    // Порядок слотов:
    //   0. ручное закрепление слота (если закреплённый канал в эфире);
    //   1. стрики (каналы, которые ещё и двигают кампанию, — впереди);
    //   2. дропы, по одному закреплённому каналу на кампанию;
    //   3. watch-minute квесты Twitch (игровой канал под незавершённый квест),
    //      только если после стриков и дропов остался свободный слот;
    //   4. обычный просмотр в выбранном порядке.
    const streakDrop = streakItems.filter((item) => plan.has(item.login.toLowerCase()));
    const streakPlain = streakItems.filter((item) => !plan.has(item.login.toLowerCase()));
    const orderedStreaks = [...streakDrop, ...streakPlain];
    const dropTargets = [...plan.entries()].sort((a, b) => a[1].remainingMinutes - b[1].remainingMinutes);

    const pinnedLive: Array<string | null> = [0, 1].map((index) => {
      const pin = this.slotPins[index];
      if (!pin) return null;
      const channel = live.find((candidate) => candidate.login.toLowerCase() === pin);
      return channel ? channel.login : null;
    });
    const pinnedKeys = new Set(
      pinnedLive.filter((login): login is string => Boolean(login)).map((login) => login.toLowerCase()),
    );

    let rewardPick: RewardPick | null = null;
    if (this.config.minerSettings?.steerRewards !== false) {
      rewardPick = this.rewards.pickChannel(
        live.map((channel) => ({
          login: channel.login,
          gameId: channel.gameId,
          gameName: channel.game,
        })),
      );
      const pickKey = rewardPick ? `${rewardPick.target.campaignId}:${rewardPick.login}` : '';
      if (pickKey && pickKey !== this.lastRewardPickKey) {
        this.lastRewardPickKey = pickKey;
        log(
          'info',
          `🎯 Квест Twitch «${rewardPick!.target.campaignName}» (${rewardPick!.target.gameName ?? 'любая игра'}): свободный слот → ${rewardPick!.login} (${rewardPick!.target.watchedMinutes}/${rewardPick!.target.goalMinutes} мин)`,
          { category: 'SYSTEM', accountId: this.account.id },
        );
      } else if (!pickKey) {
        this.lastRewardPickKey = '';
      }
    }

    const autoPicked: string[] = [];
    const add = (login: string | null | undefined) => {
      if (!login || autoPicked.length >= 2) return;
      const key = login.toLowerCase();
      if (pinnedKeys.has(key) || autoPicked.some((item) => item.toLowerCase() === key)) return;
      autoPicked.push(login);
    };

    for (const item of orderedStreaks) {
      add(item.login);
      if (autoPicked.length >= 2) break;
    }

    // Стрики имеют приоритет: канал из очереди стриков не вытесняем дропсами.
    // Дропы занимают только оставшиеся слоты.
    for (const [login] of dropTargets) {
      add(login);
      if (autoPicked.length >= 2) break;
    }

    // Квесты Twitch — только когда стрики собраны и дропы не занимают слот.
    if (rewardPick) {
      add(rewardPick.login);
    }

    for (const item of orderItems) {
      add(item.login);
      if (autoPicked.length >= 2) break;
    }

    // Собираем итог по позициям: закреплённые каналы остаются в своих слотах,
    // остальные места заполняются авто-подбором по порядку приоритетов.
    const picked: Array<string | null> = [pinnedLive[0], pinnedLive[1]];
    let autoIndex = 0;
    for (let slot = 0; slot < 2; slot += 1) {
      if (!picked[slot] && autoIndex < autoPicked.length) {
        picked[slot] = autoPicked[autoIndex];
        autoIndex += 1;
      }
    }

    return picked
      .filter((login): login is string => Boolean(login))
      .map((login) => {
        const channel = live.find((candidate) => candidate.login === login) as (typeof live)[number];
        return {
          login: channel.login,
          channelId: channel.channelId,
          streamId: channel.streamId as string,
          game: channel.game,
          gameId: channel.gameId,
        };
      });
  }

  /**
   * Застой дропа: если закреплённый канал реально смотрится, а суммарные
   * просмотренные минуты незавершённых дропов кампании не меняются 10 минут —
   * пробуем другой живой канал для этой же кампании.
   */
  private checkDropStalls(): boolean {
    const snapshot = this.drops.snapshot();
    if (snapshot.length === 0) return false;

    const plan = this.preferredDropPlan();
    const activeCampaigns = new Set<string>();
    for (const value of plan.values()) activeCampaigns.add(value.campaignId);

    for (const campaignId of [...this.dropStall.keys()]) {
      if (!activeCampaigns.has(campaignId)) this.dropStall.delete(campaignId);
    }

    const progressByCampaign = new Map<string, number>();
    const names = new Map<string, string>();
    for (const progress of snapshot) {
      if (!activeCampaigns.has(progress.campaignId)) continue;
      if (progress.isClaimed || progress.percent >= 100) continue;
      progressByCampaign.set(
        progress.campaignId,
        (progressByCampaign.get(progress.campaignId) ?? 0) + Math.max(0, progress.watchedMinutes),
      );
      if (!names.has(progress.campaignId)) names.set(progress.campaignId, progress.campaignName);
    }

    const now = Date.now();
    const stallMs = 30 * 60_000;
    let switched = false;

    for (const campaignId of activeCampaigns) {
      const progress = progressByCampaign.get(campaignId);
      if (progress === undefined) {
        this.dropStall.delete(campaignId);
        this.dropEscalation.delete(campaignId);
        continue;
      }

      const pinnedRaw = this.campaignChannel.get(campaignId) ?? '';
      const pinned = pinnedRaw.toLowerCase();
      if (!pinned) continue;

      const channel = [...this.tracked.values()].find(
        (item) => item.login.toLowerCase() === pinned,
      );
      const isLive = Boolean(channel && this.online.get(channel.channelId));
      const watchedNow = this.currentTargets.some(
        (target) => target.login.toLowerCase() === pinned,
      );

      // Считаем застой только пока канал реально в слотах просмотра.
      if (!isLive || !watchedNow) {
        const state = this.dropStall.get(campaignId);
        if (state) {
          state.since = now;
          state.pinned = pinned;
        }
        continue;
      }

      const state = this.dropStall.get(campaignId);
      if (!state) {
        this.dropStall.set(campaignId, {
          pinned,
          progress,
          since: now,
          logged: false,
          blocked: new Set(),
          attempts: this.dropEscalation.get(campaignId)?.attempts ?? 0,
        });
        continue;
      }

      if (state.pinned !== pinned) {
        state.pinned = pinned;
        state.progress = progress;
        state.since = now;
        state.logged = false;
        continue;
      }

      if (progress !== state.progress) {
        const advanced = progress > state.progress;
        state.progress = progress;
        state.since = now;
        state.logged = false;
        if (advanced) {
          state.blocked.clear();
          state.attempts = 0;
          // Прогресс пошёл — снимаем эскалацию по кампании.
          this.dropEscalation.delete(campaignId);
        }
        continue;
      }

      if (now - state.since < stallMs) continue;

      // Застой: эскалируем — считаем попытки и копим каналы, которые не помогли.
      const esc = this.dropEscalation.get(campaignId) ?? {
        attempts: 0,
        blocked: new Set<string>(),
        lastStallAt: 0,
      };
      esc.attempts += 1;
      esc.lastStallAt = now;
      esc.blocked.add(pinned);
      this.dropEscalation.set(campaignId, esc);
      const attempt = esc.attempts;

      const alt = this.drops.alternativeChannelForCampaign(
        campaignId,
        pinned,
        (login) => {
          const candidate = [...this.tracked.values()].find(
            (item) => item.login.toLowerCase() === login.toLowerCase(),
          );
          return Boolean(candidate && this.online.get(candidate.channelId));
        },
        esc.blocked,
      );
      const name = names.get(campaignId) ?? campaignId;

      if (alt) {
        const stalledMinutes = Math.max(1, Math.round((now - state.since) / 60_000));
        this.campaignChannel.set(campaignId, alt);
        this.dropStall.set(campaignId, {
          pinned: alt,
          progress,
          since: now,
          logged: false,
          blocked: new Set(esc.blocked),
          attempts: attempt,
        });
        log(
          attempt > 1 ? 'error' : 'warn',
          attempt > 1
            ? `🔁 Дроп-прогресс «${name}» снова не меняется (застой №${attempt}, ${stalledMinutes} мин) — переключаю канал: ${pinned} → ${alt}`
            : `🔄 Дроп-прогресс «${name}» не меняется ${stalledMinutes} мин — переключаю канал: ${pinned} → ${alt}`,
          {
            category: 'DROP',
            accountId: this.account.id,
            streamer: name,
          },
        );
        switched = true;
      } else {
        // Нет живого альтернативного канала — пауза с экспоненциальным backoff:
        // 30 → 60 → 120 → 240 мин. Повторный застой логируем как ошибку.
        const pauseMinutes = Math.min(240, 30 * 2 ** Math.min(attempt - 1, 3));
        const shouldLog = !state.logged || attempt > 1;
        if (shouldLog) {
          state.logged = true;
          log(
            attempt > 1 ? 'error' : 'warn',
            `⚠️ Дроп-прогресс «${name}» не меняется ${Math.round(stallMs / 60_000)} мин — ${attempt > 1 ? `повторный застой (№${attempt}), ` : ''}альтернативного канала в эфире нет, ставлю кампанию на паузу ${pauseMinutes} мин`,
            {
              category: 'DROP',
              accountId: this.account.id,
              streamer: name,
            },
          );
        }
        state.since = now;
        state.attempts = attempt;
        this.drops.pauseCampaign(campaignId, pauseMinutes);
        this.targetsUntil = 0;
      }
    }

    // Старые записи эскалации (больше 2 ч без застоя и без цели) не держим.
    for (const [campaignId, esc] of [...this.dropEscalation.entries()]) {
      if (now - esc.lastStallAt > 2 * 60 * 60_000) this.dropEscalation.delete(campaignId);
    }

    return switched;
  }

  /** Упоминания в чате: не чаще одного раза в минуту на пару канал+автор. */
  private handleMention(channel: string, user: string, text: string): void {
    const key = `${channel}:${user}`.toLowerCase();
    const now = Date.now();
    if (now - (this.mentionCooldown.get(key) ?? 0) < 60_000) return;
    this.mentionCooldown.set(key, now);

    log('info', t(this.lang, 'log.mention', { channel, user, text }).slice(0, 300), {
      category: 'SYSTEM',
      accountId: this.account.id,
      channelLogin: channel,
      mention: true,
    });
  }

  /**
   * План дропсов с закреплением канала за кампанией.
   *
   * Прогресс кампании всё равно идёт только с одного канала, поэтому
   * переключаться между каналами одной кампании бессмысленно: выбираем
   * один и держим его, пока он в эфире и награда не получена.
   */
  private preferredDropPlan(): Map<string, { campaignId: string; campaignName: string; gameName: string | null; remainingMinutes: number }> {
    const plan = this.drops.watchPlan();

    const liveLogins = new Set(
      [...this.tracked.values()]
        .filter((channel) => this.online.get(channel.channelId) && channel.streamId)
        .map((channel) => channel.login.toLowerCase()),
    );

    const byCampaign = new Map<string, string[]>();
    for (const [login, value] of plan) {
      if (!liveLogins.has(login)) continue;
      const list = byCampaign.get(value.campaignId) ?? [];
      list.push(login);
      byCampaign.set(value.campaignId, list);
    }

    // Кампания закончилась/пропала — снимаем закрепление.
    for (const campaignId of [...this.campaignChannel.keys()]) {
      if (!byCampaign.has(campaignId)) this.campaignChannel.delete(campaignId);
    }

    const result = new Map<string, { campaignId: string; campaignName: string; gameName: string | null; remainingMinutes: number }>();
    for (const [campaignId, logins] of byCampaign) {
      const pinned = this.campaignChannel.get(campaignId);
      const chosen = pinned && logins.includes(pinned) ? pinned : logins[0];
      if (!chosen) continue;

      this.campaignChannel.set(campaignId, chosen);
      const value = plan.get(chosen);
      if (value) result.set(chosen, value);
    }

    return result;
  }

  /** Дата подписки на канал (мс), 0 если неизвестна. */
  private followedAt(login: string): number {
    const streamers = (this.account.streamers ?? []) as Array<Record<string, any>>;
    const item = streamers.find((streamer) => String(streamer.name ?? '').toLowerCase() === login.toLowerCase());
    const raw = item?.followedAt;
    const ts = raw ? Date.parse(String(raw)) : NaN;
    return Number.isFinite(ts) ? ts : 0;
  }

  /** Порядок обычного просмотра (когда стрики и дропсы уже отработаны). */
  private applyWatchOrder(items: Array<{ login: string; points: number }>): void {
    const mode = String(this.config.minerSettings?.watchOrder ?? 'POINTS_DESC').toUpperCase();

    switch (mode) {
      case 'POINTS_ASC':
        items.sort((a, b) => a.points - b.points);
        break;
      case 'FOLLOWED_NEW':
        items.sort((a, b) => this.followedAt(b.login) - this.followedAt(a.login));
        break;
      case 'FOLLOWED_OLD':
        items.sort((a, b) => this.followedAt(a.login) - this.followedAt(b.login));
        break;
      case 'RANDOM':
        for (let i = items.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          [items[i], items[j]] = [items[j], items[i]];
        }
        break;
      case 'CUSTOM': {
        const raw = this.config.minerSettings?.watchOrderCustom;
        const order = new Map<string, number>();
        if (Array.isArray(raw)) {
          for (const item of raw) {
            const key = String(item ?? '').trim().toLowerCase();
            if (key && !order.has(key)) order.set(key, order.size);
          }
        }
        // Каналы из списка идут строго в заданном порядке, остальные — после них
        // по убыванию поинтов.
        items.sort((a, b) => {
          const ai = order.get(a.login.toLowerCase());
          const bi = order.get(b.login.toLowerCase());
          if (ai !== undefined && bi !== undefined) return ai - bi;
          if (ai !== undefined) return -1;
          if (bi !== undefined) return 1;
          return b.points - a.points;
        });
        break;
      }
      case 'POINTS_DESC':
      default:
        items.sort((a, b) => b.points - a.points);
        break;
    }
  }

  /**
   * WATCH_STREAK уже получен за текущий стрим канала (не за календарный день).
   * Учитывает и сохранённый флаг, и последнее событие WATCH_STREAK после старта стрима.
   */
  isStreakAwarded(login: string): boolean {
    const key = login.toLowerCase();
    const channel = [...this.tracked.values()].find((item) => item.login.toLowerCase() === key);
    const entry = this.deps.streaks.snapshot(this.account.id)[key];

    if (channel?.startedAt) {
      const startMs = Date.parse(channel.startedAt);
      if (Number.isFinite(startMs)) {
        const lastAt = this.deps.points.streaks(this.account.id)[key]?.lastAt;
        if (!lastAt) return false;
        const lastMs = Date.parse(lastAt);
        if (Number.isFinite(lastMs)) return lastMs >= startMs;
      }
    }

    return Boolean(channel?.streamId && entry?.streamId === channel.streamId && entry.awarded);
  }

  /** WATCH_STREAK уже получен в этот же календарный день (защита от повторной охоты). */
  private isStreakProtectedSameDay(
    login: string,
    startedAt: string | null,
    snapshot?: Record<string, { lastAwardedAt?: number }>,
  ): boolean {
    const key = login.toLowerCase();
    const ref = startedAt ?? new Date();
    const lastAt = this.deps.points.streaks(this.account.id)[key]?.lastAt;
    if (lastAt && this.deps.points.sameDay(lastAt, ref)) return true;
    const stored = (snapshot ?? this.deps.streaks.snapshot(this.account.id))[key];
    if (stored?.lastAwardedAt && stored.lastAwardedAt > 0) {
      return this.deps.points.sameDay(new Date(stored.lastAwardedAt).toISOString(), ref);
    }
    return false;
  }

  /**
   * Считаем «досмотр» вышедшего в эфир канала. Канал остаётся в очереди
   * стриков до получения WATCH_STREAK или конца стрима: по времени очередь
   * не снимаем, только накапливаем прогресс для порядка обхода.
   */
  private trackStreakWatch(channelId: string): void {
    const pending = this.streakPending.get(channelId);
    if (!pending) return;

    const tickMs = Math.max(10, Number(this.config.minerSettings?.watchTickSeconds ?? 20)) * 1000;
    pending.watchedMs += tickMs;
  }

  /** Ошибки просмотра не должны спамить каждые 20 секунд. */
  private reportWatchError(login: string, reason: string): void {
    const previous = this.watchErrors.get(login);
    const now = Date.now();
    if (previous && previous.reason === reason && now - previous.at < 10 * 60_000) return;

    this.watchErrors.set(login, { at: now, reason });
    log('warn', `[${this.account.username}] просмотр ${login}: ${reason}`, {
      category: 'SYSTEM',
      accountId: this.account.id,
    });
  }

  /** Включить/выключить фарм конкретного дропа; сразу пересобираем слоты просмотра. */
  async setDropDisabled(
    campaignId: string,
    dropId: string,
    disabled: boolean,
  ): Promise<{ changed: boolean; name: string }> {
    const result = await this.drops.setDropDisabled(campaignId, dropId, disabled);
    if (result.changed) {
      this.targetsUntil = 0;
      log(
        'info',
        `🎁 Дроп «${result.name}» — фарм ${disabled ? 'отключён' : 'возобновлён'}`,
        { category: 'DROP', accountId: this.account.id, streamer: result.name },
      );
    }
    return result;
  }

  /** Текущий срез дропов аккаунта (отправляется новым WS-клиентам при подключении). */
  dropsSnapshot(): {
    accountId: string;
    username: string;
    drops: ReturnType<DropsTracker['snapshot']>;
  } {
    return {
      accountId: this.account.id,
      username: this.account.username,
      drops: this.drops.decoratedSnapshot(),
    };
  }

  /** Список отключённых вручную дропов аккаунта. */
  getDisabledDrops(): Array<{
    campaignId: string;
    dropId: string;
    name: string;
    campaignName: string;
    gameName: string;
    campaignScope: 'global' | 'channel';
    channelLogins: string[];
    requiredMinutes: number;
    watchedMinutes: number;
  }> {
    return this.drops.disabledList();
  }

  update(account: AccountRecord, config: PanelConfig): void {
    this.account = account;
    this.config = config;

    const bindingKey = JSON.stringify({
      profileId: account.proxyBinding?.profileId,
      fallbackIds: account.proxyBinding?.fallbackIds ?? [],
      twitch: account.proxyBinding?.scopes?.twitch !== false,
    });
    const bindingChanged = bindingKey !== this.proxyBindingKey;
    this.proxyBindingKey = bindingKey;

    this.gql.setToken(accountToken(account));
    this.drops.setAutoClaim(this.claimDropsEnabled());

    // HTTP-запросы уже используют новый маршрут через замыкание, но PubSub
    // и IRC держат старый сокет. Переподключаем, чтобы IP не расходился.
    if (bindingChanged && !this.stopped) {
      log('info', `[${account.username}] маршрут прокси изменён — WebSocket переподключается`, {
        accountId: account.id,
      });
      this.pubsub.reconnect();
      this.chat.reconnect();
    }
  }

  /** Полное обновление трекинга: статусы из GQL (включая оффлайн-каналы). */
  async applyStreams(streams: Map<string, StreamStatus>): Promise<void> {
    if (this.stopped) return;

    const channels = [...streams.values()].filter((stream) => stream.channelId);
    const previous = this.tracked;
    const nextTracked = new Map(
      channels.map((stream) => [
        stream.channelId,
        {
          login: stream.login,
          channelId: stream.channelId,
          streamId: stream.streamId,
          startedAt: stream.startedAt ?? null,
          game: stream.game,
          gameId: stream.gameId,
        },
      ]),
    );
    const nextLive = new Map(
      channels
        .filter((stream) => stream.isLive && stream.streamId)
        .map((stream) => [stream.channelId, stream]),
    );

    // Стрик привязан к стриму (streamId + времени начала), а не к календарному дню:
    // WATCH_STREAK, полученный за текущий стрим, переживает и полночь, и рестарт.
    const streakEvents = this.deps.points.streaks(this.account.id);
    const streakSnapshot = this.deps.streaks.snapshot(this.account.id);
    // null — нет данных о старте стрима, доверяем сохранённому флагу.
    const awardedDuringStream = (
      login: string,
      startedAt: string | null,
      streamId?: string | null,
    ): boolean | null => {
      const stored = streakSnapshot[login.toLowerCase()];
      // Сохранённый awarded переживает потерю события в points.json при ребуте.
      if (streamId && stored?.streamId === streamId && stored.awarded) return true;
      if (!startedAt) return stored?.awarded ?? null;
      const startMs = Date.parse(startedAt);
      if (!Number.isFinite(startMs)) return stored?.awarded ?? null;
      const lastAt = streakEvents[login.toLowerCase()]?.lastAt;
      if (!lastAt) return false;
      const lastMs = Date.parse(lastAt);
      if (!Number.isFinite(lastMs)) return null;
      return lastMs >= startMs;
    };
    // Если WATCH_STREAK уже был получен в этот же календарный день —
    // перезапуск стрима в течение дня не сбрасывает стрик и не отправляет
    // канал на повторную охоту за бонусом.
    const protectedSameDay = (login: string, startedAt: string | null): boolean =>
      this.isStreakProtectedSameDay(login, startedAt, streakSnapshot);

    // Снимаем устаревшую очередь стриков, если канал ушёл в оффлайн
    // или начал новый стрим (чтобы не тащить в новый эфир старый прогресс).
    for (const channelId of [...this.streakPending.keys()]) {
      const next = nextLive.get(channelId);
      const prevStreamId = previous.get(channelId)?.streamId;
      if (!next || !next.streamId || (prevStreamId && next.streamId !== prevStreamId)) {
        this.streakPending.delete(channelId);
      }
    }

    // Закрываем стримы, которые закончились или сменили streamId.
    for (const [channelId, prev] of previous) {
      if (!prev.streamId) continue;
      const next = nextLive.get(channelId);
      if (!next || next.streamId !== prev.streamId) {
        const res = this.deps.streaks.onStreamEnd(
          this.account.id,
          prev.login,
          prev.streamId,
          awardedDuringStream(prev.login, prev.startedAt, prev.streamId),
          protectedSameDay(prev.login, prev.startedAt),
        );
        this.deps.points.endStream(this.account.id, prev.login, prev.streamId, prev.startedAt);
        if (res.reset) {
          emitEvent({
            type: 'streak',
            accountId: this.account.id,
            channelLogin: prev.login,
            count: res.count,
            awarded: false,
          });
          log('warn', `[${this.account.username}] 🔥 стрик ${prev.login} сброшен: WATCH_STREAK не получен`, {
            category: 'SYSTEM',
            accountId: this.account.id,
            streamer: prev.login,
          });
        }
      }
    }

    // Новые стримы: если WATCH_STREAK за стрим так и не получили — счётчик обнуляется.
    for (const channel of nextLive.values()) {
      if (!channel.streamId) continue;
      const prev = previous.get(channel.channelId);
      const awardedThisStream = awardedDuringStream(
        channel.login,
        channel.startedAt ?? null,
        channel.streamId,
      );
      const sameDayProtected = protectedSameDay(channel.login, channel.startedAt ?? null);
      const storedState = streakSnapshot[channel.login.toLowerCase()];
      const restartSameDay = Boolean(
        storedState &&
          storedState.updatedAt > 0 &&
          !storedState.awarded &&
          this.deps.points.sameDay(
            new Date(storedState.updatedAt).toISOString(),
            channel.startedAt ?? new Date(),
          ),
      );
      const res = this.deps.streaks.onStreamStart(
        this.account.id,
        channel.login,
        channel.streamId,
        awardedThisStream,
        sameDayProtected,
        restartSameDay,
      );
      this.deps.points.setStream(
        this.account.id,
        channel.login,
        channel.streamId,
        channel.startedAt ?? null,
      );
      if (res.reset) {
        emitEvent({
          type: 'streak',
          accountId: this.account.id,
          channelLogin: channel.login,
          count: res.count,
          awarded: false,
        });
        log('warn', `[${this.account.username}] 🔥 стрик ${channel.login} сброшен: пропущен стрим без WATCH_STREAK`, {
          category: 'SYSTEM',
          accountId: this.account.id,
          streamer: channel.login,
        });
      }
      // Новый стрим (или первый после старта панели) без бонуса — в очередь на стрик.
      if (
        prev?.streamId !== channel.streamId &&
        awardedThisStream !== true &&
        !sameDayProtected &&
        this.settingsFor(channel.login).watchStreak !== false &&
        !this.streakPending.has(channel.channelId)
      ) {
        this.streakPending.set(channel.channelId, { since: Date.now(), watchedMs: 0 });
        // Новый онлайн-канал сразу берём в слоты, а старые вернём после его стрика.
        this.targetsUntil = 0;
      }
    }

    this.tracked = nextTracked;

    for (const stream of channels) await this.markOnline(stream.login, stream.channelId, stream.isLive, false);

    await this.syncTopics();

    const liveLogins = channels.filter((stream) => stream.isLive).map((stream) => stream.login);

    // ChatPresence как в TCPM: ONLINE/ALWAYS — заходим в чат, NEVER/OFFLINE — нет.
    const chatLogins = liveLogins.filter((login) => this.chatAllowed(login));
    this.chat.syncChannels(this.prioritize(chatLogins, channels));

    await this.refreshDrops();
    await this.refreshRewards();
    void this.refreshStreakCounts().catch(() => undefined);
  }

  /** Учёт квестов и бейджей Twitch: каталог (кеш 6 ч) + прогресс, не чаще rewardsRefreshSeconds. */
  async refreshRewards(): Promise<void> {
    if (this.stopped) return;
    const track = this.config.minerSettings?.trackRewards !== false;
    const steer = this.config.minerSettings?.steerRewards !== false;
    if (!track && !steer) return;

    const intervalMs =
      Math.max(120, Number(this.config.minerSettings?.rewardsRefreshSeconds ?? 300)) * 1000;
    if (Date.now() - this.lastRewardsAt < intervalMs) return;
    this.lastRewardsAt = Date.now();

    try {
      await this.rewards.refresh(this.gql, this.account.username);
    } catch (err) {
      log('warn', `[${this.account.username}] rewards: ${(err as Error).message}`, {
        accountId: this.account.id,
      });
    }
  }

  /** Сверка счётчиков стриков с Twitch (RewardList), не чаще раза в 30 минут на канал. */
  private async refreshStreakCounts(): Promise<void> {
    if (this.stopped || this.streakCountSyncing) return;
    this.streakCountSyncing = true;
    try {
      const now = Date.now();
      for (const channel of this.tracked.values()) {
        if (this.stopped) break;
        if (!channel.channelId) continue;
        const key = channel.login.toLowerCase();
        if (now - (this.streakCountSyncedAt.get(key) ?? 0) < 30 * 60_000) continue;
        try {
          const ws = await this.gql.fetchWatchStreak(channel.channelId);
          if (ws?.known) {
            this.streakCountSyncedAt.set(key, Date.now());
            const res = this.deps.streaks.syncCount(this.account.id, channel.login, ws.count);
            if (res.changed) {
              emitEvent({
                type: 'streak',
                accountId: this.account.id,
                channelLogin: channel.login,
                count: res.count,
                awarded: res.awarded,
              });
            }
          } else {
            // Twitch не дал milestone — попробуем позже, но не долбим каждую минуту.
            this.streakCountSyncedAt.set(key, Date.now() - 25 * 60_000);
          }
        } catch {
          this.streakCountSyncedAt.set(key, Date.now() - 25 * 60_000);
        }
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
    } finally {
      this.streakCountSyncing = false;
    }
  }

  async refreshDrops(): Promise<void> {
    if (this.stopped || !this.claimDropsEnabled()) return;

    const intervalMs = Math.max(60, Number(this.config.minerSettings?.dropsRefreshSeconds ?? 300)) * 1000;
    const effectiveInterval = this.drops.needsClaimRecheck() ? 55_000 : intervalMs;
    if (Date.now() - this.lastDropsAt < effectiveInterval) return;
    this.lastDropsAt = Date.now();

    const live = [...this.tracked.entries()]
      .filter(([channelId]) => this.online.get(channelId))
      .map(([, channel]) => channel)
      .filter((channel) => this.settingsFor(channel.login).claimDrops);

    if (live.length === 0) return;

    try {
      await this.drops.refresh(this.gql, live);
    } catch (err) {
      log('warn', `[${this.account.username}] drops: ${(err as Error).message}`, { accountId: this.account.id });
    }
  }

  stop(): void {
    this.stopped = true;
    this.stopWatchLoop();
    this.pubsub.close();
    this.chat.close();
    emitEvent({ type: 'state', accountId: this.account.id, state: 'stopped' });
  }

  // ------------------------------------------------------------- внутреннее

  private async syncTopics(): Promise<void> {
    const topics = new Set<string>();
    if (this.userId) topics.add(pointsTopic(this.userId));

    for (const [channelId, channel] of this.tracked) {
      // video-playback подписываем для всех отслеживаемых каналов: именно оттуда
      // приходит мгновенный stream-up/stream-down (как в TCPM).
      topics.add(playbackTopic(channel.channelId));
      // Предикшны и рейды — только для тех, кто в эфире, иначе топиков слишком много.
      if (this.online.get(channelId)) {
        topics.add(predictionTopic(channel.channelId));
        topics.add(raidTopic(channel.channelId));
      }
    }

    await this.pubsub.setTopics([...topics]);
  }

  private async markOnline(login: string, channelId: string, isLive: boolean, resync = true): Promise<void> {
    const previous = this.online.get(channelId);
    if (previous === isLive) return;
    this.online.set(channelId, isLive);

    const now = Date.now();
    const lastLogged = this.onlineLoggedAt.get(channelId) ?? 0;

    if (isLive) {
      // Канал только что вышел в эфир → ставим в очередь на стрик,
      // но только если за этот стрим бонус ещё не получен.
      const startedAt = this.tracked.get(channelId)?.startedAt ?? null;
      if (
        previous !== true &&
        !this.isStreakAwarded(login) &&
        !this.isStreakProtectedSameDay(login, startedAt) &&
        !this.streakPending.has(channelId)
      ) {
        this.streakPending.set(channelId, { since: now, watchedMs: 0 });
        this.targetsUntil = 0;
      }

      const points = await this.pointsFor(login);

      // Стрим может мигать (рестарт/реклама) — не пишем «online» чаще раза в 15 минут.
      // Сразу после рейда Twitch иногда шлёт кратковременный stream-up — его
      // не показываем как полноценный выход в эфир.
      const afterRaid = now - (this.recentRaidAt.get(channelId) ?? 0) < 90_000;
      if (now - lastLogged > 15 * 60_000 && !afterRaid) {
        this.onlineLoggedAt.set(channelId, now);
        log('success', `🥳 ${streamerWithPoints(login, points)} is Online!`, {
          category: 'SYSTEM',
          accountId: this.account.id,
          streamer: login,
        });
      }

      emitEvent({
        type: 'status',
        accountId: this.account.id,
        channelLogin: login,
        isOnline: true,
        points,
        streamPoints: this.deps.points.streamPointsForChannel(this.account.id, login),
      });
      // Новый онлайн → появляются топики предикшнов/playback.
      if (resync) await this.syncTopics();
      return;
    }

    // Не логируем оффлайн при первом заполнении, иначе простыня при старте.
    if (previous === true) {
      const points = await this.pointsFor(login);

      // Короткий обрыв (рестарт стрима) не считаем оффлайном в логе.
      if (now - lastLogged > 2 * 60_000) {
        log('info', `😴 ${streamerWithPoints(login, points)} is Offline!`, {
          category: 'SYSTEM',
          accountId: this.account.id,
          streamer: login,
        });
      }

      emitEvent({
        type: 'status',
        accountId: this.account.id,
        channelLogin: login,
        isOnline: false,
        points,
        streamPoints: this.deps.points.streamPointsForChannel(this.account.id, login),
      });
      if (resync) await this.syncTopics();
    }
  }

  private async pointsFor(login: string): Promise<number | null> {
    try {
      const snapshots = await this.deps.monitor.getBalances(this.account.id, this.gql, [login], {
        maxAgeMs: 120_000,
      });
      const balance = snapshots.get(login.toLowerCase())?.balance ?? null;
      if (balance !== null) this.pointsByLogin.set(login.toLowerCase(), balance);
      return balance;
    } catch {
      return null;
    }
  }

  private claimDropsEnabled(): boolean {
    return this.config.minerSettings?.streamerDefaults?.claimDrops !== false;
  }

  /** Настройки канала по каскаду из config.json. */
  private settingsFor(login: string): StreamerSettings {
    return resolveStreamerSettings(login, this.config, this.account);
  }

  /** ChatPresence: ONLINE/ALWAYS — заходим в IRC, NEVER/OFFLINE — нет. */
  private chatAllowed(login: string): boolean {
    const presence = this.settingsFor(login).chat;
    return presence === 'ALWAYS' || presence === 'ONLINE';
  }

  /** Порядок обхода: STREAK → DROPS → ORDER, как priority в TCPM. */
  private prioritize(logins: string[], channels: StreamStatus[]): string[] {
    const priority = (this.config.minerSettings?.priority as Priority[] | undefined) ?? ['STREAK', 'DROPS', 'ORDER'];

    const info = logins.map((login) => {
      const status = channels.find((channel) => channel.login === login);
      return {
        login,
        isLive: Boolean(status?.isLive),
        points: 0,
        hasPendingDrops: false,
        hasStreak: false,
      };
    });

    return orderByPriority(info, priority).map((item) => item.login);
  }

  private wireEvents(): void {
    this.pubsub.on('claim-available', (claim: ClaimAvailable) => {
      void this.handleClaim(claim).catch((err) => {
        log('error', `[${this.account.username}] сундук: ${(err as Error).message}`, { accountId: this.account.id });
      });
    });

    this.pubsub.on('points-earned', (earned: PointsEarned) => this.handlePoints(earned));

    this.pubsub.on('prediction', (kind: string, event: PredictionEvent) => {
      void this.handlePrediction(kind, event).catch((err) => {
        log('error', `[${this.account.username}] предикшн: ${(err as Error).message}`, {
          accountId: this.account.id,
        });
      });
    });

    this.pubsub.on('stream-up', ({ channelId }: { channelId: string }) => {
      const channel = this.tracked.get(channelId);
      if (!channel) return;
      void this.markOnline(channel.login, channelId, true).catch(() => undefined);
    });

    this.pubsub.on('stream-down', ({ channelId }: { channelId: string }) => {
      const channel = this.tracked.get(channelId);
      if (!channel) return;
      void this.markOnline(channel.login, channelId, false).catch(() => undefined);
    });

    this.pubsub.on(
      'raid',
      (raid: { channelId: string; raidId: string; targetLogin: string; targetDisplayName: string }) => {
        void this.handleRaid(raid).catch((err) => {
          log('warn', `[${this.account.username}] рейд: ${(err as Error).message}`, { accountId: this.account.id });
        });
      },
    );
  }

  /**
   * Рейд: за вход дают баллы. Условие — стример, которого мы смотрим,
   * уходит в рейд; флаг followRaid берётся из настроек канала.
   */
  private async handleRaid(raid: {
    channelId: string;
    raidId: string;
    targetLogin: string;
    targetDisplayName: string;
  }): Promise<void> {
    if (!raid.raidId || this.joinedRaids.has(raid.raidId)) return;
    this.joinedRaids.add(raid.raidId);
    this.recentRaidAt.set(raid.channelId, Date.now());

    const source = this.tracked.get(raid.channelId);
    const sourceLogin = source?.login ?? raid.channelId;
    if (this.settingsFor(sourceLogin).followRaid === false) return;

    try {
      await this.gql.joinRaid(raid.raidId);
      // Не пишем «Вступил в рейд» сразу: Twitch сначала присылает начисление
      // +250 (Reason: RAID). Покажем сообщение о рейде сразу после него,
      // чтобы в логе/Telegram шли парой: поинты → вступил в рейд.
      const previous = this.pendingRaidLogs.get(raid.channelId);
      if (previous) clearTimeout(previous.timer);
      const timer = setTimeout(() => {
        const still = this.pendingRaidLogs.get(raid.channelId);
        if (!still) return;
        this.pendingRaidLogs.delete(raid.channelId);
        this.logRaidJoined(still.from, still.to);
      }, 120_000);
      timer.unref?.();
      this.pendingRaidLogs.set(raid.channelId, {
        from: sourceLogin,
        to: raid.targetLogin,
        raidId: raid.raidId,
        timer,
      });
    } catch (err) {
      log('info', t(this.lang, 'log.raidFail', { from: sourceLogin, to: raid.targetLogin, reason: (err as Error).message }), {
        category: 'SYSTEM',
        accountId: this.account.id,
      });
    }
  }

  private logRaidJoined(from: string, to: string): void {
    log('success', t(this.lang, 'log.raidJoin', { from, to }), {
      category: 'SYSTEM',
      accountId: this.account.id,
      streamer: to,
    });
  }

  /** После строки о начислении RAID сразу печатаем отложенное «Вступил в рейд». */
  private flushRaidJoined(channelId: string): void {
    const pending = this.pendingRaidLogs.get(channelId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pendingRaidLogs.delete(channelId);
    this.logRaidJoined(pending.from, pending.to);
  }

  /**
   * points-earned приходит при любом начислении: WATCH, CLAIM, RAID,
   * WATCH_STREAK, CHAT_MENTION, COMMUNITY_GOAL и т.д.
   */
  private handlePoints(earned: PointsEarned): void {
    const channel = this.tracked.get(earned.channelId);
    const login = channel?.login ?? earned.channelId;
    const game = String(channel?.game ?? '').trim();
    const label = withGame(login, game);
    const reason = earned.reasonCode ?? 'UNKNOWN';

    this.deps.monitor.primeBalance(this.account.id, login, {
      channelId: earned.channelId,
      userId: this.userId ?? '',
      balance: earned.balance,
      availableClaimId: null,
    });
    this.pointsByLogin.set(login.toLowerCase(), earned.balance);

    // Стрик получен — снимаем флаг (как watch_streak_missing=False в TCPM).
    if (earned.reasonCode === 'WATCH_STREAK') {
      const currentStreamId = this.tracked.get(earned.channelId)?.streamId ?? null;
      const streak = this.deps.streaks.onAward(this.account.id, login, currentStreamId);
      // Мгновенно обновляем счётчик и галочку в UI (не ждём следующего опроса статистики).
      emitEvent({
        type: 'streak',
        accountId: this.account.id,
        channelLogin: login,
        count: streak.count,
        awarded: true,
      });
      if (streak.incremented) {
        log('success', `🔥 ${login}: стрик просмотра ${streak.count}`, {
          category: 'SYSTEM',
          accountId: this.account.id,
          streamer: login,
        });
      }
      this.streakPending.delete(earned.channelId);
      // После бонуса перечитаем счётчик с Twitch (чуть позже, когда Twitch обновит значение).
      this.streakCountSyncedAt.delete(login.toLowerCase());
      // Освободился слот — сразу пересобираем цели под следующие стрики/дропы.
      this.targetsUntil = 0;
    }

    void this.deps.points.add({
      accountId: this.account.id,
      login,
      delta: earned.points,
      reason,
      balance: earned.balance,
    });

    // points-earned по ставке: показываем подробную строку TCPM, а не общий WATCH-формат.
    // Связываем только со ставкой, которая реально завершилась последние 2 минуты
    // и ещё не залогирована. Иначе старый/чужой предикшн выдавался за актуальный результат.
    const predictionBet =
      reason === 'PREDICTION'
        ? this.deps.bets.recentlyResolvedForChannel(this.account.id, login, 2 * 60_000)
        : null;
    if (predictionBet && !this.isResultLogged(predictionBet)) {
      this.markResultLogged(predictionBet.id);
      // points-earned приходит только при выигрыше/возврате, баланс здесь самый свежий.
      const status =
        predictionBet.status === 'refunded' || predictionBet.status === 'canceled'
          ? predictionBet.status
          : 'won';
      this.logPredictionResult(
        { ...predictionBet, status },
        earned.balance,
        status === 'won' ? earned.points : 0,
      );
    } else {
      log('info', `🚀 +${earned.points} → ${streamerWithPoints(label, earned.balance)} - Reason: ${reason}.`, {
        category: 'CLAIM',
        accountId: this.account.id,
        channelLogin: login,
        delta: earned.points,
        balance: earned.balance,
        reason,
      });
    }

    if (reason === 'RAID') this.flushRaidJoined(earned.channelId);

    emitEvent({
      type: 'points',
      accountId: this.account.id,
      channelLogin: login,
      channelId: earned.channelId,
      balance: earned.balance,
      delta: earned.points,
      reason,
    });
  }

  private async handleClaim(claim: ClaimAvailable): Promise<void> {
    if (!claim.claimId || !claim.channelId) return;
    if (this.config.minerSettings?.autoClaimChests === false) return;
    if (this.claimedChests.has(claim.claimId)) return;
    this.claimedChests.add(claim.claimId);

    // Twitch повторяет claim-available после реконнекта — не долбим один канал чаще раза в минуту.
    const now = Date.now();
    if (now - (this.lastClaimAt.get(claim.channelId) ?? 0) < 60_000) return;
    this.lastClaimAt.set(claim.channelId, now);

    const channel = this.tracked.get(claim.channelId);
    const channelLogin = channel?.login ?? claim.channelId;

    // Человекоподобная пауза перед кликом — защита от детекта, не имитация.
    const antiDetect = this.config.antiDetect ?? {};
    if (antiDetect.humanizerEnabled) {
      const min = Number(antiDetect.minClaimDelaySec ?? 3) * 1000;
      const max = Number(antiDetect.maxClaimDelaySec ?? 25) * 1000;
      if (max > min) await sleep(min + Math.random() * (max - min));
    }

    // Twitch присылает claim-available повторно (реконнект, переподписка),
    // и второй claim отвечает NOT_FOUND. Сверяемся с реальным availableClaim.
    const snapshot = await this.gql.fetchChannelPoints(channelLogin).catch(() => null);
    if (snapshot && snapshot.availableClaimId !== claim.claimId) {
      return;
    }

    let ok = false;
    try {
      ok = await this.gql.claimCommunityPoints(claim.channelId, claim.claimId);
    } catch (err) {
      if (/NOT_FOUND/i.test((err as Error).message)) {
        // Сундук уже забран (обычно первым сработавшим claim'ом) — это не ошибка и не событие.
        return;
      }
      throw err;
    }

    // Начисление прилетит отдельным points-earned с Reason: CLAIM.
    // Здесь логируем только ошибку, чтобы не дублировать строку.
    if (!ok) {
      log('warn', `⚠️ Сундук не забран · ${channelLogin}`, {
        category: 'CLAIM',
        accountId: this.account.id,
      });
    }

    emitEvent({
      type: 'claim',
      accountId: this.account.id,
      channelId: claim.channelId,
      channelLogin,
      points: claim.points,
      balance: null,
      ok,
    });
  }

  private async handlePrediction(kind: string, event: PredictionEvent): Promise<void> {
    const channel = this.tracked.get(event.channelId);
    const channelLogin = channel?.login ?? event.channelId;
    const channelGame = String(channel?.game ?? '').trim() || null;

    // Держим живой снимок: в event-updated приходят актуальные пулы,
    // кефы и lockedAt. Без этого ставка считалась по нулям из event-created.
    if (kind === 'event-created' || kind === 'event-updated') {
      this.predictions.set(event.id, event);
    }
    if (kind === 'event-resolved' || kind === 'event-canceled') {
      this.predictions.set(event.id, event);
      setTimeout(() => this.predictions.delete(event.id), 10 * 60_000).unref?.();
    }

    // Стример может закрыть предикшн раньше объявленного окна.
    // Запоминаем это, чтобы не отправить ставку в уже неактивное событие.
    // Повторный event-created после реконнекта НЕ должен «открывать» событие заново.
    if (kind === 'event-created' && !this.seenEvents.has(event.id)) {
      this.seenEvents.add(event.id);
      this.closedEvents.delete(event.id);
    }
    if (event.status === 'LOCKED' || event.status === 'RESOLVED' || event.status === 'CANCELED') {
      this.closedEvents.add(event.id);
    }

    emitEvent({
      type: 'prediction',
      at: event.createdAt ?? new Date().toISOString(),
      accountId: this.account.id,
      channelLogin,
      kind,
      event,
    });

    if (kind === 'event-created') {
      log('info', t(this.lang, 'log.predictionOpen', { channel: withGame(channelLogin, channelGame), title: event.title, seconds: event.windowSeconds }) + ` · event=${event.id}`, {
        category: 'BET',
        accountId: this.account.id,
        channelLogin,
      });
      await this.maybeBet(event, channelLogin, channelGame);
      return;
    }

    if (kind === 'event-updated' && event.status === 'LOCKED') {
      log('info', t(this.lang, 'log.predictionLocked', { channel: withGame(channelLogin, channelGame), title: event.title }) + ` · event=${event.id}`, {
        category: 'BET',
        accountId: this.account.id,
        channelLogin,
      });
      return;
    }

    if (kind === 'event-resolved' || (kind === 'event-updated' && (event.status === 'RESOLVED' || event.status === 'CANCELED'))) {
      // Twitch может прислать финал как event-resolved, так и event-updated
      // со статусом RESOLVED. Раньше обрабатывался только первый вариант,
      // из-за чего ставки оставались pending.
      if (!event.winningOutcomeId && event.status === 'RESOLVED') return;
      const resolved = await this.deps.bets.resolve(event.id, event.winningOutcomeId, event.status === 'CANCELED');
      for (const bet of resolved) {
        const balance = this.pointsByLogin.get(bet.channelLogin.toLowerCase()) ?? 0;

        if (bet.status === 'won') {
          // Баланс и сумма в points-earned свежее, поэтому победу логируем там.
          // Если событие почему-то не пришло — через 30 секунд пишем сами.
          setTimeout(() => {
            if (this.isResultLogged(bet)) return;
            this.markResultLogged(bet.id);
            this.logPredictionResult(bet, this.pointsByLogin.get(bet.channelLogin.toLowerCase()) ?? 0);
          }, 30_000).unref();
        } else if (!this.isResultLogged(bet)) {
          this.markResultLogged(bet.id);
          this.logPredictionResult(bet, balance);
        }

        emitEvent({ type: 'bet', accountId: this.account.id, channelLogin: bet.channelLogin, bet, resolved: true });
      }
    }
  }

  /** Категория канала по текущему трекингу (если стрим ещё в списке). */
  private gameForLogin(login: string): string | null {
    const key = login.toLowerCase();
    for (const channel of this.tracked.values()) {
      if (channel.login.toLowerCase() === key) {
        return String(channel.game ?? '').trim() || null;
      }
    }
    return null;
  }

  private isResultLogged(bet: BetRecord): boolean {
    return this.resultLogged.has(bet.id) || Boolean(bet.resultLoggedAt);
  }

  private markResultLogged(betId: string): void {
    this.resultLogged.add(betId);
    void this.deps.bets.markLogged(betId).catch(() => undefined);
  }

  /** Результат ставки в формате TCPM: 📊 EventPrediction: … - Result: WIN/LOSE, Gained: … */
  private logPredictionResult(bet: BetRecord, balance: number, gained?: number): void {
    const result =
      bet.status === 'lost' ? 'LOSE' : bet.status === 'refunded' || bet.status === 'canceled' ? 'REFUND' : 'WIN';
    const gain =
      gained ??
      (result === 'WIN' ? (bet.payout ?? 0) - bet.points : result === 'LOSE' ? -bet.points : 0);
    const index = bet.outcomeIndex ?? 1;
    const color = bet.outcomeColor ? ` (${bet.outcomeColor})` : '';

    const game = String(bet.game ?? '').trim() || this.gameForLogin(bet.channelLogin);
    const line =
      `📊 EventPrediction: ${streamerWithPoints(withGame(bet.channelLogin, game), balance)} - ${bet.eventTitle}` +
      ` - Decision: ${index}: ${bet.outcomeTitle}${color}` +
      ` - Result: ${result}, Gained: ${gain > 0 ? '+' : ''}${millify(gain)}`;

    log(result === 'WIN' ? 'success' : result === 'LOSE' ? 'warn' : 'info', line, {
      category: 'BET',
      accountId: this.account.id,
      channelLogin: bet.channelLogin,
      delta: gain,
      betEvent: result === 'WIN' ? 'BET_WIN' : result === 'LOSE' ? 'BET_LOSE' : 'BET_REFUND',
    });
  }

  private async maybeBet(event: PredictionEvent, channelLogin: string, game: string | null): Promise<void> {
    if (this.handledEvents.has(event.id)) return;
    this.handledEvents.add(event.id);

    const gameName = String(game ?? '').trim() || this.gameForLogin(channelLogin);
    const chLabel = withGame(channelLogin, gameName);

    // После рестарта PubSub может прислать событие повторно — не ставим второй раз.
    if (this.deps.bets.hasEvent(this.account.id, event.id)) {
      log('info', `[${this.account.username}] ставка на этот предикшн уже есть · ${chLabel}`, {
        category: 'BET',
        accountId: this.account.id,
        channelLogin,
      });
      return;
    }

    // Настройки каскадом: стример → аккаунт → дефолты панели.
    const settings = this.settingsFor(channelLogin);
    if (!settings.makePredictions) return;

    // Берём самый свежий снимок события (пулы могли уже обновиться).
    event = this.predictions.get(event.id) ?? event;
    if (event.status !== 'ACTIVE') return;

    const now = Date.now();
    const startedAt = event.createdAt ? Date.parse(event.createdAt) : now;
    const started = Number.isFinite(startedAt) ? startedAt : now;
    const windowMs = event.windowSeconds > 0 ? event.windowSeconds * 1000 : 60_000;
    // lockedAt — точное время закрытия от Twitch. Если есть, используем его,
    // иначе считаем от createdAt + окно.
    const lockedAt = event.lockedAt ? Date.parse(event.lockedAt) : NaN;
    const deadline = Number.isFinite(lockedAt) ? lockedAt : started + windowMs;
    const effectiveWindowMs = Math.max(1000, deadline - started);
    const bet = settings.bet;

    // Момент ставки:
    //   FROM_END         — за delay секунд до конца окна;
    //   FROM_START       — через delay секунд после открытия;
    //   PERCENT_REMAINING — когда до конца осталось delayPercent % окна.
    const plannedBetAt =
      bet.delayMode === 'FROM_END'
        ? deadline - Math.max(0, bet.delay) * 1000
        : bet.delayMode === 'PERCENT_REMAINING'
          ? deadline - effectiveWindowMs * Math.min(99, Math.max(1, bet.delayPercent)) / 100
          : started + Math.max(0, bet.delay) * 1000;
    // Всегда оставляем ~1 секунду на саму мутацию.
    const betAt = Math.min(plannedBetAt, deadline - 1200);

    if (betAt - Date.now() < 3000) {
      log(
        'info',
        t(this.lang, 'log.betLate', {
          seconds: Math.max(0, Math.round((betAt - Date.now()) / 1000)),
          channel: chLabel,
        }),
        { category: 'BET', accountId: this.account.id, channelLogin, betEvent: 'BET_FAILED' },
      );
      return;
    }

    const balance = (await this.pointsFor(channelLogin)) ?? 0;

    const aiSettings = ((this.account.betSettings ?? {}) as Record<string, any>).aiSettings ?? {};
    const threshold = Number(aiSettings.confidenceThreshold ?? 60);

    let decision: {
      outcomeId: string;
      reason: string;
      confidence: number | null;
      probability: number | null;
      model: string;
    } | null = null;

    // ИИ делает два прохода и стартует за 25 с до ставки.
    // Если до выбранного момента меньше ~28 с, анализ не успеет — решает стратегия.
    event = this.predictions.get(event.id) ?? event;
    const aiHasTime = betAt - Date.now() >= 28_000;

    const aiOn = this.deps.advisor.enabled && aiSettings.enabled !== false;
    if (aiOn && Date.now() < this.aiQuotaUntil) {
      if (!this.aiQuotaLogged) {
        this.aiQuotaLogged = true;
        log('warn', `🤖 ИИ на паузе после 429/квоты — работаем по стратегии · ${chLabel}`, {
          category: 'BET',
          accountId: this.account.id,
          channelLogin,
        });
      }
    } else if (aiOn) {
      this.aiQuotaLogged = false;
    }
    const aiReady = aiOn && Date.now() >= this.aiQuotaUntil;

    if (aiReady && !aiHasTime) {
      log('warn', `🤖 Мало времени до ставки (${Math.max(0, Math.round((betAt - Date.now()) / 1000))} с) · ИИ пропущен · ${chLabel}`, {
        category: 'BET',
        accountId: this.account.id,
        channelLogin,
      });
    }

    if (aiReady && aiHasTime) {
      // --- Проход 1: чат с открытия предикшна до T-25с ---
      await waitUntil(Math.max(Date.now(), betAt - 25_000));
      event = this.predictions.get(event.id) ?? event;
      if (Date.now() >= betAt - 2500) {
        log('info', t(this.lang, 'log.betAnalysisClosed', { channel: chLabel }), {
          category: 'BET',
          accountId: this.account.id,
          channelLogin,
          betEvent: 'BET_FAILED',
        });
        return;
      }

      const pass1 = await this.adviseOnce(
        event,
        channelLogin,
        game,
        balance,
        startedAt,
        deadline,
        `${this.account.id}:${event.id}:p1`,
        15_000,
        null,
      );

      // --- Проход 2: свежий чат + результат первого прохода, бюджет 8 с ---
      await waitUntil(Math.max(Date.now(), betAt - 10_000));
      event = this.predictions.get(event.id) ?? event;
      const pass2 =
        Date.now() < betAt - 1500
          ? await this.adviseOnce(
              event,
              channelLogin,
              game,
              balance,
              startedAt,
              deadline,
              `${this.account.id}:${event.id}:p2`,
              8_000,
              pass1,
            )
          : null;

      const finalAdvice = pass2 ?? pass1;

      if (finalAdvice) {
        // Модель иногда заканчивает reason точкой/двоеточием — убираем хвостовые
        // точки, чтобы в логе не получалось «..» или «...».
        const aiReason = String(finalAdvice.reason ?? '')
          .replace(/[\s.…]+$/u, '')
          .trim();
        if (
          finalAdvice.decision === 'BET' &&
          finalAdvice.outcomeId &&
          finalAdvice.confidence >= threshold
        ) {
          decision = {
            outcomeId: finalAdvice.outcomeId,
            reason: `ИИ ${finalAdvice.confidence}%: ${aiReason}`,
            confidence: finalAdvice.confidence,
            probability: finalAdvice.probability,
            model: finalAdvice.model,
          };
          log('info', `🤖 ИИ уверен (${finalAdvice.confidence}% ≥ ${threshold}%) · ${withGame(channelLogin, game)} · «${event.title}» — ${aiReason}. Ставим по ИИ.`, {
            category: 'BET',
            accountId: this.account.id,
            channelLogin,
          });
        } else if (finalAdvice.confidence >= threshold) {
          // ИИ уверенно отказался ставить (SKIP) — это отличается от низкой уверенности.
          log('info', `🤖 ИИ не ставит (${finalAdvice.confidence}% ≥ ${threshold}%) · ${withGame(channelLogin, game)} · «${event.title}» — ${aiReason}. Дальше решает стратегия.`, {
            category: 'BET',
            accountId: this.account.id,
            channelLogin,
          });
        } else {
          // ИИ не уверен — не пропускаем предикшн, а отдаём выбор обычной стратегии.
          log('info', `🤖 ИИ не уверен (${finalAdvice.confidence}% < ${threshold}%) · ${withGame(channelLogin, game)} · «${event.title}» — ${aiReason}. Дальше решает стратегия.`, {
            category: 'BET',
            accountId: this.account.id,
            channelLogin,
          });
        }
      } else {
        const failure = this.deps.advisor.lastFailure;
        if (/429|quota|exceeded/i.test(failure ?? '')) {
          // Квота исчерпана: час не тратим запросы и не спамим одним и тем же логом.
          this.aiQuotaUntil = Date.now() + 60 * 60_000;
          this.aiQuotaLogged = true;
          log('warn', `🤖 ИИ: квота исчерпана — час работаем по стратегии · «${event.title}»`, {
            category: 'BET',
            accountId: this.account.id,
            channelLogin,
          });
        } else {
          log(
            'warn',
            `[${this.account.username}] ИИ не ответил${failure ? ` (${failure.slice(0, 160)})` : ''} · берём стратегию «${event.title}»`,
            {
              category: 'BET',
              accountId: this.account.id,
            },
          );
        }
      }
    }

    // Дожидаемся выбранного момента ставки и только потом считаем стратегию
    // и проверяем фильтры: к этому времени в event-updated уже приходят
    // реальные users/points, даже если ИИ был пропущен и не ждал сам.
    const stillActive = await this.waitForActiveEvent(event.id, betAt - 800);
    if (!stillActive || Date.now() > deadline - 800 || this.closedEvents.has(event.id)) {
      log('info', t(this.lang, 'log.betWindowClosed', { channel: chLabel }), {
        category: 'BET',
        accountId: this.account.id,
        channelLogin,
      });
      return;
    }

    // Перед финальным решением перечитываем пулы: за время ожидания/анализа ИИ
    // в event-updated пришли актуальные users/points/odds.
    event = this.predictions.get(event.id) ?? event;
    const outcomes = event.outcomes.map((outcome) => ({
      id: outcome.id,
      title: outcome.title,
      users: outcome.users,
      points: outcome.points,
      topPoints: outcome.topPoints ?? 0,
    }));

    // Фильтр (OutcomeKeys/Condition), minimum_points и лимиты проверяются
    // в момент ставки, а не по нулевому снимку event-created.
    const strategy = computeStrategyBet(outcomes, bet, balance);
    if (strategy.skip) {
      log('info', t(this.lang, 'log.betSkip', { channel: chLabel, reason: strategy.reason }), {
        category: 'BET',
        accountId: this.account.id,
        channelLogin,
        betEvent: 'BET_FILTERS',
      });
      emitEvent({ type: 'bet', accountId: this.account.id, channelLogin, skipped: true, reason: strategy.reason });
      return;
    }

    // ИИ выключен, не ответил или его исход не найден — решает стратегия.
    if (decision && !event.outcomes.some((outcome) => outcome.id === decision?.outcomeId)) {
      log('warn', `🤖 ИИ вернул неизвестный исход · берём стратегию «${event.title}»`, {
        category: 'BET',
        accountId: this.account.id,
        channelLogin,
      });
      decision = null;
    }
    if (!decision) {
      decision = {
        outcomeId: String(strategy.outcomeId),
        reason: strategy.reason,
        confidence: null,
        probability: null,
        model: 'strategy',
      };
    }

    // Если предикшн закрылся, пока ИИ думал, ставку уже не ставим.
    if (this.closedEvents.has(event.id)) {
      log('info', `[${this.account.username}] предикшн закрылся до ставки · ${chLabel}`, {
        category: 'BET',
        accountId: this.account.id,
        channelLogin,
      });
      return;
    }

    const index = event.outcomes.findIndex((outcome) => outcome.id === decision?.outcomeId);
    if (index === -1) return;

    const outcome = event.outcomes[index];
    const odds = oddsFor(event.outcomes, index) ?? strategy.odds;
    const amount = stakeFor(bet, balance, outcome.topPoints ?? 0);

    if (amount < MIN_TWITCH_BET) {
      log('info', t(this.lang, 'log.betBelowMin', { amount, channel: chLabel }), {
        category: 'BET',
        accountId: this.account.id,
        channelLogin,
        betEvent: 'BET_FAILED',
      });
      return;
    }

    let predictionId: string;
    try {
      predictionId = await this.gql.makePrediction(event.id, outcome.id, amount);
    } catch (err) {
      const message = (err as Error).message;
      // EVENT_NOT_ACTIVE — гонка: событие закрылось между проверкой и мутацией.
      // Это не сбой бота и не повод слать тревогу в Telegram.
      const closed = /EVENT_NOT_ACTIVE|NOT_ACTIVE|NOT_FOUND/i.test(message);
      if (closed) {
        log('info', `[${this.account.username}] предикшн закрылся до ставки · ${chLabel}`, {
          category: 'BET',
          accountId: this.account.id,
          channelLogin,
        });
        return;
      }

      log('error', t(this.lang, 'log.betFailed', {
        channel: chLabel,
        reason: `${message} · event=${event.id} · outcome=${outcome.title} · ${amount} pts`,
      }), {
        category: 'BET',
        accountId: this.account.id,
        channelLogin,
        betEvent: 'BET_FAILED',
      });
      return;
    }
    const record = await this.deps.bets.add({
      accountId: this.account.id,
      channelLogin,
      game: gameName,
      eventId: event.id,
      eventTitle: event.title,
      outcomeId: outcome.id,
      outcomeTitle: outcome.title,
      outcomeIndex: index + 1,
      outcomeColor: event.outcomes[index].color ?? null,
      points: amount,
      odds,
      probability: decision.probability ?? (odds > 0 ? 1 / odds : 0),
      confidence: decision.confidence ?? 0,
      reason: decision.reason,
      model: decision.model,
    });

    log('success', t(this.lang, 'log.betPlaced', {
      amount,
      outcome: outcome.title,
      odds: odds.toFixed(2),
      channel: chLabel,
      reason: decision.reason,
    }), {
      category: 'BET',
      accountId: this.account.id,
      channelLogin,
      betEvent: 'BET_START',
    });
    emitEvent({
      type: 'bet',
      accountId: this.account.id,
      channelLogin,
      bet: { ...record, predictionId },
    });
  }

  /**
   * Ждём до момента ставки, но прерываемся сразу, как только Twitch
   * сообщил, что предикшн закрыт (LOCKED/RESOLVED/CANCELED).
   * Возвращает false, если ставить уже нельзя.
   */
  private async waitForActiveEvent(eventId: string, until: number): Promise<boolean> {
    while (Date.now() < until) {
      if (this.closedEvents.has(eventId)) return false;
      await sleep(Math.min(250, Math.max(0, until - Date.now())));
    }
    return !this.closedEvents.has(eventId);
  }

  /**
   * Один проход анализа: чат строго с момента открытия предикшна,
   * жёсткий бюджет времени, ключ кеша на проход.
   */
  private async adviseOnce(
    event: PredictionEvent,
    channelLogin: string,
    game: string | null,
    balance: number,
    startedAt: number,
    deadline: number,
    cacheKey: string,
    timeoutMs: number,
    previous: PredictionAdvice | null,
  ): Promise<PredictionAdvice | null> {
    const now = Date.now();
    const aiSettings = ((this.account.betSettings ?? {}) as Record<string, any>).aiSettings ?? {};
    const includeWinRate = aiSettings.includeStreamerWinrate !== false;
    const betWinRate = includeWinRate
      ? this.deps.bets.channelWinRate(this.account.id, channelLogin)
      : null;

    return this.deps.advisor.advise(
      {
        channelLogin,
        game,
        title: event.title,
        balance,
        betWinRate: betWinRate
          ? { winRate: betWinRate.winRate, won: betWinRate.won, lost: betWinRate.lost }
          : null,
        outcomes: event.outcomes.map((outcome, index) => ({
          id: outcome.id,
          title: outcome.title,
          points: outcome.points,
          users: outcome.users,
          odds: oddsFor(event.outcomes, index),
        })),
        chat: this.chat.since(channelLogin, startedAt, 400),
        secondsLeft: (deadline - now) / 1000,
        elapsedSeconds: (now - startedAt) / 1000,
        previous: previous
          ? {
              outcomeTitle: event.outcomes.find((outcome) => outcome.id === previous.outcomeId)?.title ?? '—',
              probability: previous.probability,
              confidence: previous.confidence,
            }
          : null,
      },
      cacheKey,
      {
        timeoutMs,
        proxyChain: this.proxyChain('ai'),
        systemPrompt: String(aiSettings.customPrompt ?? ''),
      },
    );
  }
}

export class MinerManager {
  private runtimes = new Map<string, AccountRuntime>();
  private syncChain: Promise<void> = Promise.resolve();
  /** Backoff и эскалация при неудачном старте рантайма аккаунта. */
  private startFailures = new Map<string, { failures: number; nextAt: number; alertLevel: number }>();

  constructor(private readonly deps: MinerDeps) {}

  /** Слоты просмотра аккаунта (для /api/watch/slots). */
  watchSlotsStatus(accountId: string) {
    const runtime = this.runtimes.get(accountId);
    return runtime ? runtime.watchSlotsStatus() : null;
  }

  /** Закрепить каналы за слотами 1/2; null — авто. */
  async setWatchSlots(accountId: string, slots: unknown) {
    const runtime = this.runtimes.get(accountId);
    if (!runtime) throw new Error('Аккаунт не запущен');
    return runtime.setWatchSlots(slots);
  }

  async swapWatchSlots(accountId: string) {
    const runtime = this.runtimes.get(accountId);
    if (!runtime) throw new Error('Аккаунт не запущен');
    return runtime.swapWatchSlots();
  }

  async clearWatchSlots(accountId: string) {
    const runtime = this.runtimes.get(accountId);
    if (!runtime) throw new Error('Аккаунт не запущен');
    return runtime.clearWatchSlots();
  }

  /** Сводка по квестам/бейджам аккаунта. */
  rewardsStatus(accountId: string) {
    const runtime = this.runtimes.get(accountId);
    return runtime ? runtime.rewards.summary() : null;
  }

  /** Получен ли WATCH_STREAK за текущий стрим канала (для ручной установки стрика). */
  isStreakAwarded(accountId: string, login: string): boolean {
    const runtime = this.runtimes.get(accountId);
    return runtime ? runtime.isStreakAwarded(login) : false;
  }

  /** Срезы дропов всех запущенных аккаунтов (для первичной отправки в WS). */
  dropsSnapshots(): Array<{
    accountId: string;
    username: string;
    drops: ReturnType<DropsTracker['snapshot']>;
  }> {
    return [...this.runtimes.values()]
      .map((runtime) => runtime.dropsSnapshot())
      .filter((snapshot) => snapshot.drops.length > 0);
  }

  /** Текущий срез дропов аккаунта для HTTP-запроса панели. */
  getDropsSnapshot(accountId: string): ReturnType<DropsTracker['snapshot']> {
    return this.runtimes.get(accountId)?.dropsSnapshot().drops ?? [];
  }

  /** Список отключённых вручную дропов у аккаунта. */
  getDisabledDrops(accountId: string): Array<{
    campaignId: string;
    dropId: string;
    name: string;
    campaignName: string;
    gameName: string;
  }> {
    const runtime = this.runtimes.get(accountId);
    return runtime ? runtime.getDisabledDrops() : [];
  }

  /** Включить/выключить фарм конкретного дропа у аккаунта. */
  async setDropDisabled(
    accountId: string,
    campaignId: string,
    dropId: string,
    disabled: boolean,
  ): Promise<{ changed: boolean; name: string }> {
    const runtime = this.runtimes.get(accountId);
    if (!runtime) throw new Error('Аккаунт не запущен');
    return runtime.setDropDisabled(campaignId, dropId, disabled);
  }

  /**
   * Сериализуем вызовы: sync() дёргается из device-flow, сохранения конфига
   * и таймера. Без очереди два параллельных вызова стартовали один аккаунт
   * дважды (дубли PubSub и двойные claim).
   */
  sync(): Promise<void> {
    this.syncChain = this.syncChain.then(
      () => this.syncOnce(),
      () => this.syncOnce(),
    );
    return this.syncChain;
  }

  private async syncOnce(): Promise<void> {
    const config = await this.deps.store.read();
    const accounts = config.accounts ?? [];
    const wanted = new Set<string>();

    for (const account of accounts) {
      if (account.status !== 'running') continue;
      if (!accountToken(account)) {
        log('warn', `[${account.username}] нет OAuth-токена — монитор не запущен`, { accountId: account.id });
        continue;
      }
      wanted.add(account.id);

      const existing = this.runtimes.get(account.id);
      if (existing) {
        existing.update(account, config);
        continue;
      }

      // После сбоя старта не долбим Twitch каждые 30 секунд: backoff 30 с → 10 мин.
      const fail = this.startFailures.get(account.id);
      if (fail && Date.now() < fail.nextAt) continue;

      const runtime = new AccountRuntime(account, config, this.deps);
      this.runtimes.set(account.id, runtime);
      try {
        await runtime.start();
        this.startFailures.delete(account.id);
      } catch (err) {
        this.runtimes.delete(account.id);
        const failures = (fail?.failures ?? 0) + 1;
        const delay = Math.min(10 * 60_000, 30_000 * 2 ** (failures - 1));
        const nextAt = Date.now() + delay + Math.round(Math.random() * 2000);
        const level = failures >= 5 ? 2 : failures >= 3 ? 1 : 0;
        const prevLevel = fail?.alertLevel ?? 0;
        this.startFailures.set(account.id, {
          failures,
          nextAt,
          alertLevel: Math.max(level, prevLevel),
        });
        const reason = (err as Error).message;
        const waitSec = Math.round(delay / 1000);

        if (level > prevLevel) {
          // Эскалация: 3-я неудача — предупреждение, 5-я — ошибка.
          log(
            level === 1 ? 'warn' : 'error',
            level === 1
              ? `⚠️ [${account.username}] монитор не запускается (${failures} попытки подряд): ${reason} · повтор через ${waitSec} с (backoff до 10 мин)`
              : `⚠️ [${account.username}] монитор не запускается (${failures} неудач подряд): ${reason} · проверьте токен/сеть/прокси, повторы с backoff до 10 мин`,
            { accountId: account.id, connectionProblem: true, service: 'Twitch' },
          );
        } else if (failures === 1 || failures === 2) {
          log(
            'warn',
            `[${account.username}] не удалось запустить монитор (попытка ${failures}): ${reason} · повтор через ${waitSec} с`,
            { accountId: account.id },
          );
        }
      }
    }

    for (const [accountId, runtime] of [...this.runtimes]) {
      if (wanted.has(accountId)) continue;
      runtime.stop();
      this.runtimes.delete(accountId);
    }
    // Аккаунт выключен/удалён — сбрасываем и его backoff, чтобы ручной старт был сразу.
    for (const accountId of [...this.startFailures.keys()]) {
      if (!wanted.has(accountId)) this.startFailures.delete(accountId);
    }
  }

  /** Статусы всех отслеживаемых каналов + онлайн/оффлайн + drops. */
  async refreshLiveChannels(): Promise<void> {
    if (this.runtimes.size === 0) return;
    const config = await this.deps.store.read();
    const blacklist = new Set((config.blacklist ?? []).map((name) => String(name).toLowerCase()));

    for (const [accountId, runtime] of this.runtimes) {
      const account = await this.deps.registry.find(accountId);
      if (!account) continue;

      const logins = ((account.streamers ?? []) as Array<Record<string, any>>)
        .map((streamer) => String(streamer.name ?? '').toLowerCase())
        .filter((login) => login && !blacklist.has(login));

      if (logins.length === 0) continue;

      try {
        const gql = await this.deps.registry.client(accountId);
        const streams = await this.deps.monitor.getStreams(gql, logins);
        await runtime.applyStreams(streams);
      } catch (err) {
        if (isTokenRejected(err)) {
          log('error', `[${account.username}] токен отклонён Twitch — монитор остановлен`, { accountId });
          runtime.stop();
          this.runtimes.delete(accountId);
        } else {
          log('warn', `[${account.username}] статусы не обновлены: ${(err as Error).message}`, { accountId });
        }
      }
    }
  }

  get activeAccountIds(): string[] {
    return [...this.runtimes.keys()];
  }

  /** Диагностика планировщика по аккаунту (для /api/watch/status). */
  watchStatus(accountId: string) {
    return this.runtimes.get(accountId)?.watchStatus() ?? null;
  }

  stopAll(): void {
    for (const runtime of this.runtimes.values()) runtime.stop();
    this.runtimes.clear();
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Ждём до абсолютного момента; если он в прошлом — сразу продолжаем. */
async function waitUntil(timestamp: number): Promise<void> {
  const delay = timestamp - Date.now();
  if (delay > 0) await sleep(delay);
}
