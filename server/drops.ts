/**
 * Drops: прогресс и получение награды.
 *
 * Логика повторяет TCPM (rdavydov v2):
 *  1. AccessDrops по каналам → какие кампании доступны на канале;
 *  2. Inventory → `dropCampaignsInProgress[].timeBasedDrops[].self`
 *     (currentMinutesWatched / requiredMinutesWatched / dropInstanceID / isClaimed);
 *  3. когда dropInstanceID появился и isClaimed = false → ClaimDropRewards.
 *
 * Формат строки награды как в TCPM: `Mailbox (Mailbox) 120/120 (100%)`.
 */

import type { TwitchGql, ChannelCampaignProgress } from './twitch/gql';
import { emitEvent, log } from './bus';
import { t, normalizeLanguage, type Language } from './i18n';

export interface DropProgress {
  campaignId: string;
  campaignName: string;
  dropId: string;
  name: string;
  benefit: string;
  requiredMinutes: number;
  watchedMinutes: number;
  percent: number;
  isClaimed: boolean;
  isClaimable: boolean;
  dropInstanceId: string | null;
  /** Логины каналов, на которых идёт эта кампания (для таблицы панели). */
  channelLogins: string[];
  /** Игра кампании. */
  gameName: string | null;
}

export interface DropsTrackerOptions {
  accountId: string;
  username: string;
  autoClaim: boolean;
  /** Текущий язык уведомлений. */
  getLanguage?: () => Language;
  /** Канал, закреплённый за кампанией (для строки «у какого стримера»). */
  getPinnedChannel?: (campaignId: string) => string | null | undefined;
}

/** Не больше 20 новых каналов за проход: дропсы не должны давать всплеск запросов. */
const MAX_CHANNEL_LOOKUPS_PER_REFRESH = 20;
/** Прогресс меняется минутами, поэтому кеш короткий — иначе каналы «отстают». */
const CHANNEL_CACHE_TTL_MS = 15 * 60 * 1000;

export class DropsTracker {
  private lastPercent = new Map<string, number>();
  private claimLog = new Map<string, 'success' | 'not-connected' | 'failed'>();
  private channelCampaigns = new Map<
    string,
    { login: string; campaigns: ChannelCampaignProgress[]; at: number }
  >();
  private lastResult: DropProgress[] = [];

  constructor(private options: DropsTrackerOptions) {}

  /** Последний срез прогресса — нужен приоритету DROPS. */
  snapshot(): DropProgress[] {
    return this.lastResult;
  }

  setAutoClaim(enabled: boolean): void {
    this.options = { ...this.options, autoClaim: enabled };
  }

  /**
   * План просмотра: какой канал реально качает дропсы и сколько минут осталось.
   * Берём только кампании с requirementType=WATCH — SUB-кампании просмотром
   * не прокачиваются, и держать на них слот бессмысленно.
   */
  watchPlan(): Map<string, { campaignId: string; remainingMinutes: number }> {
    const plan = new Map<string, { campaignId: string; remainingMinutes: number }>();

    for (const entry of this.channelCampaigns.values()) {
      for (const campaign of entry.campaigns) {
        if (!campaign.watchable || campaign.remainingMinutes <= 0) continue;
        // Кампания закончилась или ещё не началась — слот ей не отдаём.
        const now = Date.now();
        if (campaign.endsAt !== null && campaign.endsAt <= now) continue;
        if (campaign.startsAt !== null && campaign.startsAt > now) continue;

        const login = entry.login.toLowerCase();
        const current = plan.get(login);
        if (!current || campaign.remainingMinutes < current.remainingMinutes) {
          plan.set(login, { campaignId: campaign.campaignId, remainingMinutes: campaign.remainingMinutes });
        }
      }
    }

    return plan;
  }

  /**
   * @param liveChannels каналы, которые сейчас в эфире (по ним ищутся кампании)
   */
  async refresh(
    gql: TwitchGql,
    liveChannels: Array<{ login: string; channelId: string }>,
  ): Promise<DropProgress[]> {
    if (!this.options.autoClaim) return [];

    // 1. Кампании и прогресс по каждому живому каналу (порциями, с коротким кешем).
    let lookups = 0;
    for (const channel of liveChannels) {
      const cached = this.channelCampaigns.get(channel.channelId);
      // У «горящих» кампаний (мало минут до награды) кеш не используем:
      // иначе бот держит слот на уже добитом дропе.
      const isUrgent = Boolean(cached?.campaigns.some((campaign) => campaign.remainingMinutes > 0 && campaign.remainingMinutes <= 10));
      if (cached && !isUrgent && Date.now() - cached.at < CHANNEL_CACHE_TTL_MS) continue;
      if (lookups >= MAX_CHANNEL_LOOKUPS_PER_REFRESH) break;

      lookups += 1;
      const campaigns = await gql.fetchChannelCampaigns(channel.channelId).catch(() => []);
      this.channelCampaigns.set(channel.channelId, {
        login: channel.login,
        campaigns,
        at: Date.now(),
      });
    }

    // campaignId → логины каналов, чтобы панель знала, к какой строке отнести прогресс.
    const loginsByCampaign = new Map<string, string[]>();
    for (const channel of liveChannels) {
      for (const campaign of this.channelCampaigns.get(channel.channelId)?.campaigns ?? []) {
        const logins = loginsByCampaign.get(campaign.campaignId) ?? [];
        if (!logins.includes(channel.login)) logins.push(channel.login);
        loginsByCampaign.set(campaign.campaignId, logins);
      }
    }

    // 2. Прогресс кампаний из инвентаря.
    const campaigns = await gql.fetchInventory().catch(() => [] as any[]);
    const result: DropProgress[] = [];

    for (const campaign of campaigns) {
      // Кампания закончилась — награду уже не получить, не показываем и не качаем.
      const campaignEnd = campaign?.endAt ? Date.parse(campaign.endAt) : null;
      if (campaignEnd !== null && campaignEnd <= Date.now()) continue;

      const campaignId = String(campaign?.id ?? '');
      const campaignName = String(campaign?.name ?? campaign?.game?.displayName ?? 'Campaign');

      for (const drop of campaign?.timeBasedDrops ?? []) {
        const dropEnd = drop?.endAt ? Date.parse(drop.endAt) : null;
        if (dropEnd !== null && dropEnd <= Date.now()) continue;
        const state = drop?.self ?? {};
        const required = Number(drop?.requiredMinutesWatched ?? 0);
        const watched = Number(state?.currentMinutesWatched ?? 0);
        const percent = required > 0 ? Math.min(100, Math.round((watched / required) * 100)) : 0;
        const dropInstanceId = state?.dropInstanceID ? String(state.dropInstanceID) : null;
        // Верим только Twitch: локальный «успех» может быть принят, но не выдан
        // (например, пока не привязан игровой аккаунт).
        const isClaimed = Boolean(state?.isClaimed);

        const benefit =
          [...new Set((drop?.benefitEdges ?? []).map((edge: any) => edge?.benefit?.name).filter(Boolean))].join(', ') ||
          String(drop?.name ?? campaignName);

        const progress: DropProgress = {
          campaignId,
          campaignName,
          dropId: String(drop?.id ?? ''),
          name: String(drop?.name ?? campaignName),
          benefit,
          requiredMinutes: required,
          watchedMinutes: watched,
          percent,
          isClaimed,
          isClaimable: !isClaimed && Boolean(dropInstanceId),
          dropInstanceId,
          channelLogins: loginsByCampaign.get(campaignId) ?? [],
          gameName: campaign?.game?.name ?? null,
        };
        result.push(progress);

        this.logProgress(progress);
        if (progress.isClaimable) await this.claim(gql, progress);
      }
    }

    if (result.length) {
      this.lastResult = result;
      emitEvent({
        type: 'drops',
        accountId: this.options.accountId,
        username: this.options.username,
        drops: result,
      });
    }

    return result;
  }

  private lang(): Language {
    return normalizeLanguage(this.options.getLanguage?.() ?? 'ru');
  }

  private logProgress(progress: DropProgress): void {
    if (progress.isClaimed) return;

    const key = `${progress.campaignId}:${progress.dropId}`;
    const previous = this.lastPercent.get(key);
    const isQuarter = progress.percent >= 100 || (progress.percent > 0 && progress.percent % 25 === 0);
    const increased = previous === undefined ? progress.watchedMinutes > 0 : progress.percent > previous;

    if (!isQuarter || !increased) return;
    this.lastPercent.set(key, progress.percent);

    const where = this.describeWhere(progress);
    log('info', `📦 ${this.describe(progress)}${where ? ` • ${where}` : ''}`, {
      category: 'DROP',
      accountId: this.options.accountId,
      streamer: progress.name,
      noRender: false,
    });
  }

  /** Игра и канал, через который качалась кампания. */
  private describeWhere(progress: DropProgress): string {
    const pinned = this.options.getPinnedChannel?.(progress.campaignId);
    const channel = String(pinned ?? progress.channelLogins[0] ?? '').trim();
    return [progress.gameName, channel].filter(Boolean).join(' • ');
  }

  private async claim(gql: TwitchGql, progress: DropProgress): Promise<void> {
    const instance = progress.dropInstanceId;
    if (!instance) return;

    let result;
    try {
      result = await gql.claimDrop(instance);
    } catch (err) {
      this.logClaimState(instance, 'failed', progress, (err as Error).message);
      return;
    }

    const state: 'success' | 'not-connected' | 'failed' = !result.ok
      ? 'failed'
      : result.isUserAccountConnected === false
        ? 'not-connected'
        : 'success';

    this.logClaimState(instance, state, progress, result.status ?? '');

    if (state === 'success') {
      this.lastPercent.set(`${progress.campaignId}:${progress.dropId}`, 100);
    }
  }

  /** Одну и ту же причину не повторяем каждые 5 минут. */
  private logClaimState(
    instance: string,
    state: 'success' | 'not-connected' | 'failed',
    progress: DropProgress,
    detail: string,
  ): void {
    if (this.claimLog.get(instance) === state) return;
    this.claimLog.set(instance, state);

    const meta = { category: 'DROP' as const, accountId: this.options.accountId };
    const where = this.describeWhere(progress);
    const suffix = where ? ` • ${where}` : '';

    if (state === 'success') {
      log('success', `${t(this.lang(), 'log.dropClaim', {
        name: progress.name,
        benefit: progress.benefit,
        watched: progress.watchedMinutes,
        required: progress.requiredMinutes,
        percent: progress.percent,
      })}${suffix}`, { ...meta, streamer: progress.name });
      return;
    }

    if (state === 'not-connected') {
      log(
        'warn',
        `${t(this.lang(), 'log.dropNotConnected', { name: progress.name, benefit: progress.benefit })}${suffix}`,
        meta,
      );
      return;
    }

    log('warn', `${t(this.lang(), 'log.dropFailed', {
      name: progress.name,
      benefit: progress.benefit,
      reason: detail || 'Twitch',
    })}${suffix}`, meta);
  }

  private describe(progress: DropProgress): string {
    return `${progress.name} (${progress.benefit}) ${progress.watchedMinutes}/${progress.requiredMinutes} (${progress.percent}%)`;
  }
}
