/**
 * Twitch GQL клиент.
 *
 * Ключевые правила, которые нарушались в старой версии:
 *  - Authorization: OAuth <token> для gql.twitch.tv (Helix — Bearer);
 *  - только один Client-ID, тот, на который выдан токен (TV-клиент);
 *  - НИКАКОГО заголовка Cookie: auth-token — с device-токеном Twitch
 *    отклоняет такие запросы;
 *  - запросы пакетируются, чтобы не ловить 429.
 */

import { randomUUID } from 'node:crypto';
import { GQL_URL, PQ, PQ_CHANNEL_POINTS, PQ_CHANNEL_POINTS_LEGACY, TV_CLIENT_ID } from './constants';
import { RateLimiter, request, sleep } from './http';

export interface GqlOperation {
  operationName?: string;
  query?: string;
  variables?: Record<string, unknown>;
  extensions?: Record<string, unknown>;
}

export interface GqlEnvelope<T = any> {
  data?: T | null;
  errors?: Array<{ message: string; path?: Array<string | number> }>;
}

export class GqlError extends Error {
  constructor(
    message: string,
    readonly errors: Array<{ message: string }> = [],
  ) {
    super(message);
    this.name = 'GqlError';
  }
}

export interface ClaimDropResult {
  ok: boolean;
  status: string | null;
  /** false → награда принята, но игровой аккаунт не привязан (в игру не придёт). */
  isUserAccountConnected: boolean | null;
}

/** Прогресс кампаний дропсов по каналу (DropChannelCampaignsProgress). */
export interface ChannelCampaignProgress {
  campaignId: string;
  campaignName: string;
  /** Бренд кампании Twitch: CREATOR_LED_BADGE_CAMPAIGN — дроп только для канала стримера. */
  brandName: string | null;
  gameId: string | null;
  gameName: string | null;
  /** Есть группа наград, которую можно прокачать просмотром. */
  watchable: boolean;
  /** Минимум минут до следующей награды (0 — прокачивать нечего). */
  remainingMinutes: number;
  watchedMinutes: number;
  requiredMinutes: number;
  /** Окончание кампании (мс). null — Twitch не сообщил. */
  endsAt: number | null;
  /** Начало кампании (мс). */
  startsAt: number | null;
}

/** Глобальная квест-кампания Twitch (бейджи/награды за просмотр). */
export interface RewardCampaign {
  id: string;
  name: string;
  startsAt: string | null;
  endsAt: string | null;
  isSitewide: boolean;
  gameId: string | null;
  gameName: string | null;
  groups: Array<{
    id: string;
    minuteWatchedGoal: number;
    subsGoal: number;
    rewards: string[];
  }>;
}

export interface RewardGroupProgress {
  campaignId: string;
  groupId: string;
  status: string;
  currentMinutesWatched: number;
}

export interface RewardBadge {
  setId: string;
  version: string;
  title: string;
}

/** Текущий прогресс по квест-кампаниям и полученные глобальные бейджи. */
export interface RewardProgressSnapshot {
  inProgress: RewardGroupProgress[];
  completedCampaignIds: Set<string>;
  earnedBadges: RewardBadge[];
}

const REWARD_CAMPAIGNS_QUERY =
  'query RewardCampaigns { rewardCampaignsAvailableToUser { id name startsAt endsAt isSitewide game { id displayName } rewardGroups { id unlockRequirements { minuteWatchedGoal subsGoal } rewards { id name } } } }';

const REWARD_PROGRESS_QUERY =
  'query RewardProgress($login: String!) { currentUser { inventory { viewerRewardDropCampaignsInProgress { id rewardGroups { id self { status currentMinutesWatched } } } completedRewardCampaigns { id } } } channelViewer(userLogin: $login, channelLogin: $login) { earnedBadges { setID version title } } }';

export interface StreamStatus {
  channelId: string;
  login: string;
  displayName: string;
  profileImageUrl: string;
  isLive: boolean;
  streamId: string | null;
  game: string | null;
  gameId: string | null;
  viewers: number;
  startedAt: string | null;
}

export interface ChannelPointsSnapshot {
  channelId: string;
  userId: string;
  balance: number;
  availableClaimId: string | null;
}

const STREAM_QUERY = `
query StreamMetadata($logins: [String!]!) {
  users(logins: $logins) {
    id
    login
    displayName
    profileImageURL(width: 70)
    stream {
      id
      type
      viewersCount
      createdAt
      game { id name }
    }
  }
}`;

const persisted = (sha256Hash: string) => ({ persistedQuery: { version: 1, sha256Hash } });

export interface GqlClientOptions {
  /** Сколько запросов в минуту разрешено этому аккаунту. */
  gqlPerMinute?: number;
  /** Разрешённый всплеск на старте (пачка статусов/балансов). */
  burst?: number;
  /** Колбэк при 429, чтобы панель показала паузу. */
  onRateLimit?: (waitMs: number) => void;
  /** Прокси-цепочка аккаунта для Twitch. */
  proxyChain?: () => Array<string | null>;
}

class TokenRejectedError extends GqlError {}

export class TwitchGql {
  private token: string | null;
  private readonly limiter: RateLimiter;
  private cooldownUntil = 0;

  constructor(
    private readonly deviceId: string,
    token: string | null = null,
    private readonly options: GqlClientOptions = {},
  ) {
    this.token = token;
    // По умолчанию 60 запросов/мин с всплеском 10 — заметно ниже того,
    // после чего Twitch начинает отвечать 429 даже с валидным токеном.
    this.limiter = new RateLimiter(options.burst ?? 10, options.gqlPerMinute ?? 60);
  }

  setToken(token: string | null) {
    this.token = token;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const headers: Record<string, string> = {
      'Client-ID': TV_CLIENT_ID,
      'Content-Type': 'application/json',
      Origin: 'https://www.twitch.tv',
      Referer: 'https://www.twitch.tv/',
      'X-Device-Id': this.deviceId,
      ...extra,
    };
    if (this.token) headers.Authorization = `OAuth ${this.token}`;
    return headers;
  }

  private async post<T>(body: unknown, extra: Record<string, string> = {}): Promise<Array<GqlEnvelope<T>>> {
    await this.waitCooldown();

    const res = await request(
      GQL_URL,
      { method: 'POST', headers: this.headers(extra), body: JSON.stringify(body) },
      { limiter: this.limiter, proxyChain: this.options.proxyChain?.() ?? [] },
    );

    if (res.status === 401) throw new TokenRejectedError('Twitch отклонил OAuth-токен (401)');

    if (res.status === 429) {
      // Twitch сам говорит, когда можно вернуться: ratelimit-reset (epoch) или retry-after.
      const reset = Number(res.headers.get('ratelimit-reset'));
      const retryAfter = Number(res.headers.get('retry-after'));
      const waitMs =
        Number.isFinite(reset) && reset > 0
          ? Math.max(1000, reset * 1000 - Date.now())
          : Number.isFinite(retryAfter) && retryAfter > 0
            ? retryAfter * 1000
            : 30_000;

      this.cooldownUntil = Math.max(this.cooldownUntil, Date.now() + waitMs);
      this.options.onRateLimit?.(waitMs);
      throw new GqlError(`Twitch rate limit (429): пауза ${Math.ceil(waitMs / 1000)} с`);
    }

    if (res.status !== 200) throw new GqlError(`GQL ${res.status}: ${res.text.slice(0, 200)}`);

    const parsed = JSON.parse(res.text);
    return Array.isArray(parsed) ? parsed : [parsed];
  }

  /** Если Twitch уже ответил 429 — все запросы аккаунта ждут, а не долбят дальше. */
  private async waitCooldown(): Promise<void> {
    const wait = this.cooldownUntil - Date.now();
    if (wait > 0) await sleep(Math.min(wait, 60_000));
  }

  private unwrap<T>(envelope: GqlEnvelope<T> | undefined, label: string): T {
    if (!envelope) throw new GqlError(`${label}: пустой ответ Twitch`);
    if (envelope.errors?.length) {
      throw new GqlError(`${label}: ${envelope.errors.map((e) => e.message).join('; ')}`, envelope.errors);
    }
    if (!envelope.data) throw new GqlError(`${label}: Twitch не вернул data`);
    return envelope.data;
  }

  // ---------------------------------------------------------------- чтение

  /** Статусы стримов: батчами по 50 логинов в одном запросе. */
  async fetchStreams(logins: string[]): Promise<Map<string, StreamStatus>> {
    const out = new Map<string, StreamStatus>();
    const unique = [...new Set(logins.map((l) => l.trim().toLowerCase()).filter(Boolean))];

    for (let i = 0; i < unique.length; i += 50) {
      const part = unique.slice(i, i + 50);
      const [envelope] = await this.post<{ users: any[] }>({
        operationName: 'StreamMetadata',
        query: STREAM_QUERY,
        variables: { logins: part },
      });
      const data = this.unwrap(envelope, 'StreamMetadata');

      for (const user of data.users ?? []) {
        if (!user?.login) continue;
        const stream = user.stream;
        out.set(String(user.login).toLowerCase(), {
          channelId: user.id,
          login: String(user.login).toLowerCase(),
          displayName: user.displayName ?? user.login,
          profileImageUrl: user.profileImageURL ?? '',
          isLive: stream?.type === 'live',
          streamId: stream?.id ?? null,
          game: stream?.game?.name ?? null,
          gameId: stream?.game?.id ?? null,
          viewers: stream?.viewersCount ?? 0,
          startedAt: stream?.createdAt ?? null,
        });
      }
    }
    return out;
  }

  /**
   * Длина watch-streak по данным Twitch (RewardList → watchStreakMilestone).
   * known=false, если Twitch не вернул milestone (стрика у канала нет).
   */
  async fetchWatchStreak(
    channelId: string,
  ): Promise<{ known: boolean; count: number } | null> {
    const [envelope] = await this.post<any>({
      operationName: 'RewardList',
      variables: { channelID: channelId, shouldIncludeAllSuspendedStreaks: false },
      extensions: persisted(PQ.rewardList),
    });
    if (envelope?.errors?.length) {
      throw new GqlError(`RewardList: ${envelope.errors.map((e) => e.message).join('; ')}`);
    }
    const self = envelope?.data?.channel?.self;
    if (!self) return null;
    const outer = self.watchStreakMilestone;
    if (!outer) return { known: false, count: 0 };
    const inner = outer.watchStreakMilestone;
    const state = String(inner?.state ?? outer?.state ?? '').toUpperCase();
    if (state === 'NONE') return { known: true, count: 0 };
    const value = inner?.value;
    if (value === undefined || value === null) return { known: false, count: 0 };
    const count = Number(String(value).trim());
    if (!Number.isFinite(count)) return { known: false, count: 0 };
    return { known: true, count: Math.max(0, Math.round(count)) };
  }

  /** Баланс баллов канала через persisted query ChannelPointsContext. */
  async fetchChannelPoints(login: string): Promise<ChannelPointsSnapshot | null> {
    let envelope = await this.queryChannelPoints(login, PQ_CHANNEL_POINTS);

    // Twitch периодически ротирует хеши — пробуем запасной, а не падаем.
    if (envelope?.errors?.length && /PersistedQueryNotFound/i.test(envelope.errors.map((e) => e.message).join('; '))) {
      envelope = await this.queryChannelPoints(login, PQ_CHANNEL_POINTS_LEGACY);
    }

    if (envelope?.errors?.length) {
      throw new GqlError(`ChannelPointsContext: ${envelope.errors.map((e) => e.message).join('; ')}`);
    }

    const community = envelope?.data?.community ?? envelope?.data?.user;
    const self = community?.channel?.self;
    const points = self?.communityPoints;
    if (!points) return null;

    return {
      channelId: community?.channel?.id ?? community?.id ?? '',
      userId: community?.id ?? '',
      balance: Number(points.balance ?? 0),
      availableClaimId: points.availableClaim?.id ?? null,
    };
  }

  private async queryChannelPoints(login: string, hash: string): Promise<GqlEnvelope<any> | undefined> {
    const [envelope] = await this.post<any>({
      operationName: 'ChannelPointsContext',
      variables: { channelLogin: login },
      extensions: persisted(hash),
    });
    return envelope;
  }

  /** Балансы пачкой (по одному запросу на логин внутри одного HTTP-пакета). */
  async fetchChannelPointsBatch(logins: string[]): Promise<Map<string, ChannelPointsSnapshot>> {
    const out = new Map<string, ChannelPointsSnapshot>();
    const unique = [...new Set(logins.map((l) => l.trim().toLowerCase()).filter(Boolean))];

    for (let i = 0; i < unique.length; i += 20) {
      const part = unique.slice(i, i + 20);
      const body = part.map((login) => ({
        operationName: 'ChannelPointsContext',
        variables: { channelLogin: login },
        extensions: persisted(PQ_CHANNEL_POINTS),
      }));

      const envelopes = await this.post<any>(body);
      envelopes.forEach((envelope, idx) => {
        const login = part[idx];
        if (!login) return;
        const community = envelope?.data?.community ?? envelope?.data?.user;
        const points = community?.channel?.self?.communityPoints;
        if (!points) return;
        out.set(login, {
          channelId: community?.channel?.id ?? community?.id ?? '',
          userId: community?.id ?? '',
          balance: Number(points.balance ?? 0),
          availableClaimId: points.availableClaim?.id ?? null,
        });
      });
    }
    return out;
  }

  /** Drops: если кампаний нет или Twitch не ответил — null (в UI это «—»). */
  async fetchDrops(channelId: string): Promise<Array<{ id: string; name: string; imageURL?: string }> | null> {
    try {
      const [envelope] = await this.post<any>({
        operationName: 'DropsHighlightService_AvailableDrops',
        variables: { channelID: channelId },
        extensions: persisted(PQ.availableDrops),
      });
      if (envelope?.errors?.length || !envelope?.data?.channel) return null;
      return envelope.data.channel.viewerDropCampaigns ?? [];
    } catch {
      return null;
    }
  }

  /** ID кампаний, доступных на конкретном канале (для привязки прогресса). */
  async fetchDropCampaignIds(channelId: string): Promise<string[]> {
    try {
      const [envelope] = await this.post<any>({
        operationName: 'DropsHighlightService_AvailableDrops',
        variables: { channelID: channelId },
        extensions: persisted(PQ.availableDrops),
      });
      const campaigns = envelope?.data?.channel?.viewerDropCampaigns;
      return Array.isArray(campaigns) ? campaigns.map((item: any) => String(item.id)) : [];
    } catch {
      return [];
    }
  }

  /** Активные кампании дропсов из дашборда. */
  async fetchDropCampaigns(): Promise<any[]> {
    const [envelope] = await this.post<any>({
      operationName: 'ViewerDropsDashboard',
      variables: { fetchRewardCampaigns: true },
      extensions: persisted(PQ.dropsDashboard),
    });
    return envelope?.data?.currentUser?.dropCampaigns ?? [];
  }

  /** Прогресс кампаний, которые пользователь уже начал смотреть. */
  async fetchInventory(): Promise<any[]> {
    const [envelope] = await this.post<any>({
      operationName: 'Inventory',
      variables: { fetchRewardCampaigns: true },
      extensions: persisted(PQ.inventory),
    });
    if (envelope?.errors?.length) {
      throw new GqlError(`Inventory: ${envelope.errors.map((e) => e.message).join('; ')}`);
    }
    const inventory = envelope?.data?.currentUser?.inventory;
    if (!inventory || !Array.isArray(inventory.dropCampaignsInProgress)) {
      throw new GqlError('Inventory: Twitch не вернул список кампаний');
    }
    return inventory.dropCampaignsInProgress;
  }

  /** Забрать конкретный дроп по dropInstanceID. */
  async claimDrop(dropInstanceId: string): Promise<ClaimDropResult> {
    const data = await this.execute<any>({
      operationName: 'DropsPage_ClaimDropRewards',
      variables: { input: { dropInstanceID: dropInstanceId } },
      extensions: persisted(PQ.dropsClaim),
    });

    const payload = data?.claimDropRewards;
    // Twitch может вернуть null + errors, либо статус, отличный от ELIGIBLE_FOR_ALL.
    if (!payload) throw new GqlError('ClaimDropRewards: Twitch не вернул результат');
    if (data?.errors?.length) throw new GqlError(`ClaimDropRewards: ${JSON.stringify(data.errors).slice(0, 200)}`);

    const status = payload.status ? String(payload.status) : null;
    return {
      ok: ['ELIGIBLE_FOR_ALL', 'DROP_INSTANCE_ALREADY_CLAIMED'].includes(String(status)),
      status,
      // false = награда принята, но игровой аккаунт не привязан → в игру не придёт
      isUserAccountConnected:
        typeof payload.isUserAccountConnected === 'boolean' ? payload.isUserAccountConnected : null,
    };
  }

  async fetchCurrentUser(): Promise<{ id: string; login: string; displayName: string } | null> {
    const [envelope] = await this.post<any>({
      operationName: 'CurrentUser',
      query: `query CurrentUser { currentUser { id login displayName } }`,
    });
    const user = envelope?.data?.currentUser;
    return user ? { id: user.id, login: user.login, displayName: user.displayName ?? user.login } : null;
  }

  /** Signature+value для плеера — без них нельзя «смотреть» поток (spade). */
  async fetchPlaybackToken(login: string): Promise<{ signature: string; value: string } | null> {
    const request = async (hash: string) => {
      const [envelope] = await this.post<any>({
        operationName: 'PlaybackAccessToken',
        variables: {
          login,
          isLive: true,
          isVod: false,
          vodID: '',
          playerType: 'site',
          platform: 'web',
        },
        extensions: persisted(hash),
      });
      const token = envelope?.data?.streamPlaybackAccessToken;
      return token?.signature && token?.value
        ? { signature: String(token.signature), value: String(token.value) }
        : null;
    };

    // Twitch меняет хеш этой ручки чаще остальных — пробуем оба.
    const fresh = await request(PQ.playback).catch(() => null);
    if (fresh) return fresh;

    return request(PQ.playbackLegacy).catch(() => null);
  }

  /** Какой дроп-прогресс есть у канала: что реально качается просмотром. */
  async fetchChannelCampaigns(channelId: string): Promise<ChannelCampaignProgress[]> {
    const request = async (hash: string) => {
      const [envelope] = await this.post<any>({
        operationName: 'DropChannelCampaignsProgress',
        variables: { channelID: channelId },
        extensions: persisted(hash),
      });
      return envelope;
    };

    let envelope = await request(PQ.dropChannelProgress);

    if (envelope?.errors?.length) {
      const message = envelope.errors.map((error) => error.message).join('; ');
      if (/PersistedQueryNotFound|not found/i.test(message)) {
        envelope = await request(PQ.dropChannelProgressLegacy);
      } else {
        throw new GqlError(`DropChannelCampaignsProgress: ${message}`);
      }
    }

    const campaigns = envelope?.data?.channelDropCampaignsProgress;
    if (!Array.isArray(campaigns)) {
      throw new GqlError('DropChannelCampaignsProgress: Twitch не вернул кампании канала');
    }

    return campaigns
      .map((campaign: any): ChannelCampaignProgress => {
        const groups: any[] = Array.isArray(campaign?.rewardGroups) ? campaign.rewardGroups : [];
        const now = Date.now();

        // Считаем прогресс по каждой watch-группе. Если окно прогресса истекло,
        // накопленные минуты сбрасываются — иначе бот «видит» 2 минуты до награды,
        // которых уже нет.
        const watchGroups = groups
          .filter(
            (group) =>
              group?.progressCriteria?.requirementType === 'WATCH' &&
              group?.progressCriteria?.isAutoProgressable !== false,
          )
          .map((group) => {
            const required = Number(group?.progressCriteria?.requirements?.minutesWatched ?? 0);
            const expiresAt = group?.self?.currentWindow?.expiresAt
              ? Date.parse(group.self.currentWindow.expiresAt)
              : null;
            const expired = expiresAt !== null && expiresAt <= now;
            const watched = expired ? 0 : Number(group?.self?.currentMinutesWatched ?? 0);
            return { required, watched, expiresAt, remaining: Math.max(0, required - watched) };
          });

        const pending = watchGroups.filter((group) => group.required > 0 && group.remaining > 0);
        const best = pending.sort((a, b) => a.remaining - b.remaining)[0];

        return {
          campaignId: String(campaign?.id ?? ''),
          campaignName: String(campaign?.name ?? ''),
          brandName: campaign?.brandName ? String(campaign.brandName) : null,
          gameId: campaign?.game?.id ? String(campaign.game.id) : null,
          gameName: campaign?.game?.name ?? null,
          watchable: watchGroups.length > 0,
          remainingMinutes: best ? best.remaining : 0,
          watchedMinutes: best ? best.watched : 0,
          requiredMinutes: best ? best.required : 0,
          endsAt: campaign?.endAt ? Date.parse(campaign.endAt) : null,
          startsAt: campaign?.startAt ? Date.parse(campaign.startAt) : null,
        };
      })
      .filter((campaign) => campaign.campaignId);
  }

  /** Активные глобальные квест-кампании Twitch (бейджи/награды за просмотр). */
  async fetchRewardCampaigns(): Promise<RewardCampaign[]> {
    const [envelope] = await this.post<any>({
      operationName: 'RewardCampaigns',
      query: REWARD_CAMPAIGNS_QUERY,
      variables: {},
    });
    if (envelope?.errors?.length) {
      throw new GqlError(`RewardCampaigns: ${envelope.errors.map((e) => e.message).join('; ')}`);
    }
    const list = envelope?.data?.rewardCampaignsAvailableToUser;
    if (!Array.isArray(list)) throw new GqlError('RewardCampaigns: Twitch не вернул список квестов');

    return list
      .map((campaign: any): RewardCampaign => {
        const groups: any[] = Array.isArray(campaign?.rewardGroups) ? campaign.rewardGroups : [];
        return {
          id: String(campaign?.id ?? ''),
          name: String(campaign?.name ?? ''),
          startsAt: campaign?.startsAt ? String(campaign.startsAt) : null,
          endsAt: campaign?.endsAt ? String(campaign.endsAt) : null,
          isSitewide: Boolean(campaign?.isSitewide),
          gameId: campaign?.game?.id ? String(campaign.game.id) : null,
          gameName: campaign?.game?.displayName ? String(campaign.game.displayName) : null,
          groups: groups
            .map((group) => ({
              id: String(group?.id ?? ''),
              minuteWatchedGoal: Number(group?.unlockRequirements?.minuteWatchedGoal ?? 0) || 0,
              subsGoal: Number(group?.unlockRequirements?.subsGoal ?? 0) || 0,
              rewards: (Array.isArray(group?.rewards) ? group.rewards : [])
                .map((reward: any) => String(reward?.name ?? ''))
                .filter(Boolean),
            }))
            .filter((group) => group.id),
        };
      })
      .filter((campaign) => campaign.id);
  }

  /** Прогресс квест-кампаний аккаунта и полученные бейджи (только чтение). */
  async fetchRewardProgress(login: string): Promise<RewardProgressSnapshot> {
    const [envelope] = await this.post<any>({
      operationName: 'RewardProgress',
      query: REWARD_PROGRESS_QUERY,
      variables: { login: login.toLowerCase() },
    });
    if (envelope?.errors?.length) {
      throw new GqlError(`RewardProgress: ${envelope.errors.map((e) => e.message).join('; ')}`);
    }
    const inventory = envelope?.data?.currentUser?.inventory;
    if (!inventory) throw new GqlError('RewardProgress: Twitch не вернул инвентарь квестов');

    const inProgress: RewardGroupProgress[] = [];
    for (const campaign of Array.isArray(inventory.viewerRewardDropCampaignsInProgress)
      ? inventory.viewerRewardDropCampaignsInProgress
      : []) {
      const campaignId = String(campaign?.id ?? '');
      if (!campaignId) continue;
      for (const group of Array.isArray(campaign?.rewardGroups) ? campaign.rewardGroups : []) {
        const groupId = String(group?.id ?? '');
        if (!groupId) continue;
        const self = group?.self ?? {};
        inProgress.push({
          campaignId,
          groupId,
          status: String(self.status ?? 'IN_PROGRESS'),
          currentMinutesWatched: Number(self.currentMinutesWatched ?? 0) || 0,
        });
      }
    }

    const completedCampaignIds = new Set<string>(
      (Array.isArray(inventory.completedRewardCampaigns) ? inventory.completedRewardCampaigns : [])
        .map((item: any) => String(item?.id ?? ''))
        .filter(Boolean),
    );

    const earnedBadges: RewardBadge[] = (
      Array.isArray(envelope?.data?.channelViewer?.earnedBadges)
        ? envelope.data.channelViewer.earnedBadges
        : []
    )
      .map((badge: any) => ({
        setId: String(badge?.setID ?? badge?.setId ?? ''),
        version: String(badge?.version ?? ''),
        title: String(badge?.title ?? ''),
      }))
      .filter((badge: RewardBadge) => badge.setId);

    return { inProgress, completedCampaignIds, earnedBadges };
  }

  /** Присоединиться к рейду (аналог JoinRaid в TCPM). */
  async joinRaid(raidId: string): Promise<boolean> {
    const data = await this.execute<any>({
      operationName: 'JoinRaid',
      variables: { input: { raidID: raidId } },
      extensions: persisted(PQ.joinRaid),
    });
    return Boolean(data?.joinRaid);
  }

  // ---------------------------------------------------------------- мутации

  /**
   * Client-Integrity намеренно НЕ отправляем: TCPM (рабочий майнер) его
   * закомментировал, а /integrity отвечает 405 на GET. Мутации проходят
   * без него — проверено на живом аккаунте (ClaimDropRewards → 200).
   */
  private async execute<T>(operation: GqlOperation): Promise<T> {
    const [envelope] = await this.post<T>(operation);

    if (envelope?.errors?.length) {
      throw new GqlError(
        `${operation.operationName}: ${envelope.errors.map((e) => e.message).join('; ')}`,
        envelope.errors,
      );
    }
    if (!envelope?.data) throw new GqlError(`${operation.operationName}: пустой ответ Twitch`);
    return envelope.data;
  }

  /** Забрать сундук. claimId приходит из PubSub (claim-available). */
  async claimCommunityPoints(channelId: string, claimId: string): Promise<boolean> {
    const data = await this.execute<any>({
      operationName: 'ClaimCommunityPoints',
      variables: { input: { channelID: channelId, claimID: claimId } },
      extensions: persisted(PQ.claimPoints),
    });
    const payload = data?.claimCommunityPoints;
    if (payload?.error?.code) throw new GqlError(`ClaimCommunityPoints: ${payload.error.code}`);
    return Boolean(payload?.claim?.id);
  }

  /** Поставить баллы на исход предикшна. */
  async makePrediction(eventId: string, outcomeId: string, points: number): Promise<string> {
    const stake = Math.max(10, Math.floor(points));
    const data = await this.execute<any>({
      operationName: 'MakePrediction',
      variables: {
        input: {
          eventID: eventId,
          outcomeID: outcomeId,
          points: stake,
          transactionID: randomUUID(),
        },
      },
      extensions: persisted(PQ.makePrediction),
    });
    const payload = data?.makePrediction;
    if (!payload || typeof payload !== 'object') {
      throw new GqlError(
        `MakePrediction: пустой ответ Twitch (${JSON.stringify(data).slice(0, 400)})`,
      );
    }
    if (payload?.error?.code) throw new GqlError(`MakePrediction: ${payload.error.code}`);
    if (payload?.error) {
      throw new GqlError(`MakePrediction: ${payload.error.message ?? JSON.stringify(payload.error)}`);
    }

    // Twitch может вернуть { error: null, __typename } без поля prediction.
    // Это НЕ ошибка: ставка принята, просто ID в ответе не пришёл.
    return payload?.prediction?.id ? String(payload.prediction.id) : '';
  }
}

export function isTokenRejected(err: unknown): boolean {
  return err instanceof TokenRejectedError;
}
