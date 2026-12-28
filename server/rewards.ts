/**
 * Учёт глобальных квестов и бейджей Twitch (только чтение, без мутаций).
 *
 * Источники — те же, что у drops-планировщика:
 *  - RewardCampaigns: каталог активных квест-кампаний (минутные цели, игра, сроки);
 *  - RewardProgress: прогресс аккаунта и уже полученные глобальные бейджи.
 *
 * Логи пишутся только по реальным изменениям между опросами: старт квеста,
 * прохождение порога 25/50/75%, завершение кампании и новый бейдж.
 * Приоритет слотов: watch-minute квесты с конкретной игрой могут занять
 * свободный слот (когда стрики и дропы уже отработаны), а sitewide-квесты
 * прогрессируют на любом просмотре и слот не занимают.
 */

import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import type {
  TwitchGql,
  RewardCampaign,
  RewardProgressSnapshot,
  RewardGroupProgress,
  RewardBadge,
} from './twitch/gql';
import { emitEvent, log } from './bus';
import { t, normalizeLanguage, type Language } from './i18n';

const CAMPAIGN_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export interface RewardWatchTarget {
  campaignId: string;
  campaignName: string;
  isSitewide: boolean;
  gameId: string | null;
  gameName: string | null;
  endsAt: number | null;
  remainingMinutes: number;
  goalMinutes: number;
  watchedMinutes: number;
}

export interface RewardPick {
  login: string;
  target: RewardWatchTarget;
}

export interface RewardsTrackerOptions {
  accountId: string;
  getLanguage?: () => Language;
  stateDir?: string;
  /** Писать ли события прогресса/бейджей в лог (trackRewards). */
  shouldTrack?: () => boolean;
}

interface StoredRewardState {
  inProgress?: Array<{
    campaignId?: string;
    groupId?: string;
    status?: string;
    currentMinutesWatched?: number;
  }>;
  completed?: string[];
  badges?: Array<{ setId?: string; version?: string; title?: string }>;
}

const groupKey = (campaignId: string, groupId: string): string => `${campaignId}:${groupId}`;

function quarterOf(watched: number, goal: number): number | null {
  if (goal <= 0) return null;
  const clamped = Math.max(0, Math.min(watched, goal));
  return Math.min(4, Math.floor((clamped * 4) / goal));
}

export class RewardsTracker {
  private campaigns: RewardCampaign[] = [];
  private campaignsAt = 0;
  private progress: RewardProgressSnapshot = {
    inProgress: [],
    completedCampaignIds: new Set<string>(),
    earnedBadges: [],
  };
  /** Есть ли с чем сравнивать: после первой загрузки события не эмитим. */
  private seeded = false;
  private saveTimer: NodeJS.Timeout | null = null;
  private lastPollAt = 0;
  private lastError: string | null = null;

  constructor(private readonly options: RewardsTrackerOptions) {
    this.loadState();
  }

  private get stateFile(): string | null {
    if (!this.options.stateDir) return null;
    const safe = this.options.accountId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.options.stateDir, `rewards-state-${safe}.json`);
  }

  private lang(): Language {
    return normalizeLanguage(this.options.getLanguage?.() ?? 'ru');
  }

  private loadState(): void {
    const file = this.stateFile;
    if (!file) return;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as StoredRewardState;
      if (!raw || typeof raw !== 'object') return;
      const inProgress: RewardGroupProgress[] = (Array.isArray(raw.inProgress) ? raw.inProgress : [])
        .map((item) => ({
          campaignId: String(item?.campaignId ?? ''),
          groupId: String(item?.groupId ?? ''),
          status: String(item?.status ?? 'IN_PROGRESS'),
          currentMinutesWatched: Number(item?.currentMinutesWatched ?? 0) || 0,
        }))
        .filter((item) => item.campaignId && item.groupId);
      const completedCampaignIds = new Set<string>(
        (Array.isArray(raw.completed) ? raw.completed : []).map((id) => String(id)).filter(Boolean),
      );
      const earnedBadges: RewardBadge[] = (Array.isArray(raw.badges) ? raw.badges : [])
        .map((badge) => ({
          setId: String(badge?.setId ?? ''),
          version: String(badge?.version ?? ''),
          title: String(badge?.title ?? ''),
        }))
        .filter((badge) => badge.setId);
      if (!inProgress.length && !completedCampaignIds.size && !earnedBadges.length) return;
      this.progress = { inProgress, completedCampaignIds, earnedBadges };
      this.seeded = true;
    } catch {
      // файла ещё нет или он повреждён — начнём с чистого состояния
    }
  }

  private scheduleSave(): void {
    if (!this.stateFile || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.saveState();
    }, 400);
    this.saveTimer.unref?.();
  }

  private async saveState(): Promise<void> {
    const file = this.stateFile;
    if (!file) return;
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      const payload: StoredRewardState = {
        inProgress: this.progress.inProgress,
        completed: [...this.progress.completedCampaignIds],
        badges: this.progress.earnedBadges,
      };
      await fs.writeFile(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      await fs.rename(tmp, file);
    } catch {
      // некритично: в худшем случае после рестарта повторим сравнение
    }
  }

  /** Опросить Twitch: каталог квестов (кеш 6 ч) + прогресс аккаунта. */
  async refresh(gql: TwitchGql, login: string): Promise<void> {
    const now = Date.now();
    if (!this.campaigns.length || now - this.campaignsAt >= CAMPAIGN_CACHE_TTL_MS) {
      try {
        this.campaigns = await gql.fetchRewardCampaigns();
        this.campaignsAt = Date.now();
      } catch (err) {
        // Каталог мог быть получен раньше — работаем со старым, пока Twitch недоступен.
        if (!this.campaigns.length) {
          this.lastError = (err as Error).message;
          throw err;
        }
      }
    }

    let next: RewardProgressSnapshot;
    try {
      next = await gql.fetchRewardProgress(login);
    } catch (err) {
      this.lastError = (err as Error).message;
      throw err;
    }
    this.lastPollAt = Date.now();
    this.lastError = null;

    if (this.seeded && (this.options.shouldTrack?.() ?? true)) {
      this.emitChanges(this.progress, next);
    }
    this.progress = next;
    this.seeded = true;
    this.scheduleSave();
    emitEvent({
      type: 'rewards',
      accountId: this.options.accountId,
      rewards: this.summary(),
    });
  }

  private emitChanges(prev: RewardProgressSnapshot, current: RewardProgressSnapshot): void {
    const lang = this.lang();
    const prevGroups = new Map(prev.inProgress.map((group) => [groupKey(group.campaignId, group.groupId), group]));
    const meta = { category: 'DROP' as const, accountId: this.options.accountId };

    for (const group of current.inProgress) {
      const info = this.groupInfo(group.campaignId, group.groupId);
      const goal = info?.minuteWatchedGoal ?? 0;
      if (goal <= 0 || (info?.subsGoal ?? 0) > 0) continue;
      const name = this.campaignName(group.campaignId);
      const key = groupKey(group.campaignId, group.groupId);
      const old = prevGroups.get(key);
      if (!old) {
        log(
          'info',
          t(lang, 'log.rewardStarted', {
            name,
            watched: Math.max(0, group.currentMinutesWatched),
            goal,
          }),
          { ...meta, streamer: name, rewardEvent: 'REWARD_PROGRESS' },
        );
        continue;
      }
      const had = quarterOf(old.currentMinutesWatched, goal);
      const now = quarterOf(group.currentMinutesWatched, goal);
      if (had !== null && now !== null && now > had && now < 4) {
        log(
          'info',
          t(lang, 'log.rewardProgress', {
            name,
            percent: now * 25,
            watched: Math.max(0, group.currentMinutesWatched),
            goal,
          }),
          { ...meta, streamer: name, rewardEvent: 'REWARD_PROGRESS' },
        );
      }
    }

    for (const campaignId of current.completedCampaignIds) {
      if (prev.completedCampaignIds.has(campaignId)) continue;
      const name = this.campaignName(campaignId);
      log('success', t(lang, 'log.rewardCompleted', { name }), {
        ...meta,
        streamer: name,
        rewardEvent: 'REWARD_PROGRESS',
      });
    }

    const prevBadges = new Set(prev.earnedBadges.map((badge) => `${badge.setId}:${badge.version}`));
    for (const badge of current.earnedBadges) {
      const key = `${badge.setId}:${badge.version}`;
      if (prevBadges.has(key)) continue;
      const title = badge.title || badge.setId;
      log('success', t(lang, 'log.badgeEarned', { title }), {
        ...meta,
        rewardEvent: 'BADGE_EARNED',
      });
    }
  }

  private campaignName(campaignId: string): string {
    const campaign = this.campaigns.find((item) => item.id === campaignId);
    if (campaign?.name) return campaign.name;
    return campaignId ? `${campaignId.slice(0, 8)}…` : '—';
  }

  private groupInfo(
    campaignId: string,
    groupId: string,
  ): { minuteWatchedGoal: number; subsGoal: number } | null {
    const campaign = this.campaigns.find((item) => item.id === campaignId);
    const group = campaign?.groups.find((item) => item.id === groupId);
    return group ? { minuteWatchedGoal: group.minuteWatchedGoal, subsGoal: group.subsGoal } : null;
  }

  /** Активные и заведомо выполнимые watch-minute цели (срок ещё не истёк). */
  targets(now = Date.now()): RewardWatchTarget[] {
    const progressByKey = new Map(
      this.progress.inProgress.map((group) => [groupKey(group.campaignId, group.groupId), group]),
    );
    const out: RewardWatchTarget[] = [];

    for (const campaign of this.campaigns) {
      if (!campaign.id || this.progress.completedCampaignIds.has(campaign.id)) continue;
      const startsAt = campaign.startsAt ? Date.parse(campaign.startsAt) : null;
      const endsAt = campaign.endsAt ? Date.parse(campaign.endsAt) : null;
      if (startsAt !== null && Number.isFinite(startsAt) && startsAt > now) continue;
      if (endsAt !== null && Number.isFinite(endsAt) && endsAt <= now) continue;
      if (!campaign.isSitewide && !campaign.gameId && !campaign.gameName) continue;

      let best: { goal: number; watched: number; remaining: number } | null = null;
      for (const group of campaign.groups) {
        if (group.minuteWatchedGoal <= 0 || group.subsGoal > 0) continue;
        const entry = progressByKey.get(groupKey(campaign.id, group.id));
        const status = String(entry?.status ?? '').toUpperCase();
        if (status === 'COMPLETED' || status === 'CLAIMED') continue;
        const watched = Math.max(0, entry?.currentMinutesWatched ?? 0);
        const remaining = group.minuteWatchedGoal - watched;
        if (remaining <= 0) continue;
        // Не берём цель, которую уже не успеть досмотреть до конца кампании.
        if (endsAt !== null && Number.isFinite(endsAt) && endsAt - now < remaining * 60_000) continue;
        if (!best || remaining < best.remaining) {
          best = { goal: group.minuteWatchedGoal, watched, remaining };
        }
      }

      if (best) {
        out.push({
          campaignId: campaign.id,
          campaignName: campaign.name || this.campaignName(campaign.id),
          isSitewide: campaign.isSitewide,
          gameId: campaign.gameId,
          gameName: campaign.gameName,
          endsAt,
          remainingMinutes: best.remaining,
          goalMinutes: best.goal,
          watchedMinutes: best.watched,
        });
      }
    }

    out.sort(
      (a, b) =>
        (a.endsAt ?? Number.POSITIVE_INFINITY) - (b.endsAt ?? Number.POSITIVE_INFINITY) ||
        a.remainingMinutes - b.remainingMinutes ||
        a.campaignId.localeCompare(b.campaignId),
    );
    return out;
  }

  /** Лучший живой канал под незавершённый игровой watch-minute квест. */
  pickChannel(
    channels: Array<{ login: string; gameId: string | null; gameName: string | null }>,
  ): RewardPick | null {
    const targets = this.targets().filter((target) => !target.isSitewide);
    for (const target of targets) {
      const match = channels.find((channel) => {
        if (target.gameId && channel.gameId) {
          return target.gameId === channel.gameId;
        }
        if (!target.gameName || !channel.gameName) return false;
        return target.gameName.trim().toLowerCase() === channel.gameName.trim().toLowerCase();
      });
      if (match) return { login: match.login, target };
    }
    return null;
  }

  /** Сводка для панели и диагностики /api/watch/status. */
  summary() {
    const inProgress: Array<{
      campaignId: string;
      groupId: string;
      name: string;
      gameName: string | null;
      watchedMinutes: number;
      goalMinutes: number;
      percent: number;
      status: string;
    }> = [];

    for (const entry of this.progress.inProgress) {
      const info = this.groupInfo(entry.campaignId, entry.groupId);
      if (!info || info.minuteWatchedGoal <= 0 || info.subsGoal > 0) continue;
      const campaign = this.campaigns.find((item) => item.id === entry.campaignId);
      const watched = Math.max(0, entry.currentMinutesWatched);
      const percent = Math.min(100, Math.round((watched / info.minuteWatchedGoal) * 100));
      inProgress.push({
        campaignId: entry.campaignId,
        groupId: entry.groupId,
        name: campaign?.name || this.campaignName(entry.campaignId),
        gameName: campaign?.gameName ?? null,
        watchedMinutes: watched,
        goalMinutes: info.minuteWatchedGoal,
        percent,
        status: entry.status,
      });
    }

    return {
      campaignsTracked: this.campaigns.length,
      inProgress,
      badgesOwned: this.progress.earnedBadges.length,
      targets: this.targets().map((target) => ({
        campaignId: target.campaignId,
        campaignName: target.campaignName,
        gameName: target.gameName,
        isSitewide: target.isSitewide,
        watchedMinutes: target.watchedMinutes,
        goalMinutes: target.goalMinutes,
        remainingMinutes: target.remainingMinutes,
        percent:
          target.goalMinutes > 0
            ? Math.min(100, Math.round((target.watchedMinutes / target.goalMinutes) * 100))
            : 0,
        endsAt: target.endsAt ? new Date(target.endsAt).toISOString() : null,
      })),
      lastPollAt: this.lastPollAt ? new Date(this.lastPollAt).toISOString() : null,
      lastError: this.lastError,
    };
  }
}
