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

import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import type { TwitchGql, ChannelCampaignProgress } from './twitch/gql';
import { emitEvent, log } from './bus';
import { t, normalizeLanguage, type Language } from './i18n';

type ClaimState = 'success' | 'not-connected' | 'failed';

/** Глобальная кампания (для всех каналов/игры) или дроп только для канала стримера. */
export type CampaignScope = 'global' | 'channel';

function campaignScope(brandName: unknown): CampaignScope {
  return /creator_led/i.test(String(brandName ?? '')) ? 'channel' : 'global';
}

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
  /** Twitch-side награда (бейдж/эмодзи) — не требует привязки игрового аккаунта. */
  twitchReward: boolean;
  /** Фарм этого дропа отключён вручную (индивидуально для дропа, не кампании/игры). */
  disabled: boolean;
  /** Тип кампании: global — глобальная, channel — только для канала стримера. */
  campaignScope: CampaignScope;
  /** Дроп реально фармится сейчас (включён, не завершён и его канал в слотах просмотра). */
  farming: boolean;
  /** Канал, через который реально идёт фарм (логин), или null. */
  farmingChannel: string | null;
}

export interface DropsTrackerOptions {
  accountId: string;
  username: string;
  autoClaim: boolean;
  /** Текущий язык уведомлений. */
  getLanguage?: () => Language;
  /** Канал, закреплённый за кампанией (для строки «у какого стримера»). */
  getPinnedChannel?: (campaignId: string) => string | null | undefined;
  /** Каталог, где хранить drops-state-<account>.json (антидубль после рестарта). */
  stateDir?: string;
  /** Идёт ли реальный фарм дропа сейчас и на каком канале. */
  getFarmingState?: (progress: {
    campaignId: string;
    dropId: string;
    channelLogins: string[];
  }) => { farming: boolean; channel: string | null };
}

/**
 * Синтетический dropId для кампаний, которые Twitch отдаёт в прогрессе каналов,
 * но ещё не включает в inventory. Позволяет показывать и отключать их целиком.
 */
const PLAN_CAMPAIGN_DROP_ID = '__campaign__';

/** Не больше 20 новых каналов за проход: дропсы не должны давать всплеск запросов. */
const MAX_CHANNEL_LOOKUPS_PER_REFRESH = 20;
/**
 * Прогресс меняется минутами, поэтому кеш короткий — иначе каналы «отстают»,
 * а проверка застоя (10 мин) ложно ставит кампании на паузу из-за старого кеша.
 */
const CHANNEL_CACHE_TTL_MS = 4 * 60 * 1000;

export class DropsTracker {
  private lastPercent = new Map<string, number>();
  private claimLog = new Map<string, ClaimState>();
  private channelCampaigns = new Map<
    string,
    { login: string; campaigns: ChannelCampaignProgress[]; at: number }
  >();
  private lastResult: DropProgress[] = [];
  private saveTimer: NodeJS.Timeout | null = null;
  /** Плановая перепроверка inventory, если дроп уже добит, а claim-ID/событие ещё не пришли. */
  private claimRecheckAt = 0;
  private claimRecheckUntil = 0;
  /** Последняя ошибка inventory (для диагностики). */
  private lastInventoryError: string | null = null;
  /** Уже отправленные предупреждения о скором конце кампании: campaignId → endAt. */
  private endingNotified = new Map<string, string>();
  /** Отключённые вручную дропы: ключи campaignId:dropId. */
  private disabledDrops = new Set<string>();
  /** Временно приостановленные кампании (застой прогресса): campaignId → until ms. */
  private pausedCampaigns = new Map<string, number>();
  /** Последние известные названия/прогресс дропов — чтобы отключённые дропы не теряли имя, когда кампания ушла из inventory. */
  private dropMeta = new Map<
    string,
    {
      name: string;
      campaignName: string;
      gameName: string;
      campaignScope: CampaignScope;
      channelLogins: string[];
      requiredMinutes: number;
      watchedMinutes: number;
    }
  >();
  /** Есть ли в кампании незавершённые включённые дропы (для watchPlan). */
  private campaignWatchable = new Map<string, boolean>();

  constructor(private options: DropsTrackerOptions) {
    this.loadState();
  }

  private get stateFile(): string | null {
    if (!this.options.stateDir) return null;
    const safe = this.options.accountId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.options.stateDir, `drops-state-${safe}.json`);
  }

  /** Состояние claim/прогресса переживает рестарт — не повторяем те же строки. */
  private loadState(): void {
    const file = this.stateFile;
    if (!file) return;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as {
        claims?: Record<string, ClaimState>;
        percents?: Record<string, number>;
        ending?: Record<string, string>;
        disabled?: string[];
        paused?: Record<string, number>;
        meta?: Record<
          string,
          {
            name?: string;
            campaignName?: string;
            gameName?: string;
            campaignScope?: string;
            channelLogins?: string[];
            requiredMinutes?: number;
            watchedMinutes?: number;
          }
        >;
      };
      for (const [key, value] of Object.entries(raw.claims ?? {})) {
        if (value === 'success' || value === 'not-connected' || value === 'failed') {
          this.claimLog.set(key, value);
        }
      }
      for (const [key, value] of Object.entries(raw.percents ?? {})) {
        const percent = Number(value);
        if (Number.isFinite(percent)) this.lastPercent.set(key, percent);
      }
      for (const [key, value] of Object.entries(raw.ending ?? {})) {
        if (typeof value === 'string') this.endingNotified.set(key, value);
      }
      for (const key of Array.isArray(raw.disabled) ? raw.disabled : []) {
        if (typeof key === 'string' && key) this.disabledDrops.add(key);
      }
      for (const [key, value] of Object.entries(raw.paused ?? {})) {
        const until = Number(value);
        if (key && Number.isFinite(until) && until > Date.now()) this.pausedCampaigns.set(key, until);
      }
      for (const [key, value] of Object.entries(raw.meta ?? {})) {
        if (!key || !value || typeof value !== 'object') continue;
        this.dropMeta.set(key, {
          name: String(value.name ?? ''),
          campaignName: String(value.campaignName ?? ''),
          gameName: String(value.gameName ?? ''),
          campaignScope: value.campaignScope === 'channel' ? 'channel' : 'global',
          channelLogins: Array.isArray(value.channelLogins)
            ? value.channelLogins.map((login) => String(login)).filter(Boolean)
            : [],
          requiredMinutes: Number(value.requiredMinutes) || 0,
          watchedMinutes: Number(value.watchedMinutes) || 0,
        });
      }
    } catch {
      // файла ещё нет или он повреждён — начнём с чистого состояния
    }
  }

  private scheduleSave(): void {
    if (!this.stateFile || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.saveState();
    }, 500);
    this.saveTimer.unref?.();
  }

  private async saveState(): Promise<void> {
    const file = this.stateFile;
    if (!file) return;
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      const payload = {
        claims: Object.fromEntries(this.claimLog),
        percents: Object.fromEntries(this.lastPercent),
        ending: Object.fromEntries(this.endingNotified),
        disabled: [...this.disabledDrops],
        paused: Object.fromEntries(
          [...this.pausedCampaigns.entries()].filter(([, until]) => until > Date.now()),
        ),
        meta: Object.fromEntries(this.dropMeta),
      };
      await fs.writeFile(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      await fs.rename(tmp, file);
    } catch {
      // некритично: в худшем случае после рестарта повторим строку
    }
  }

  private isClaimSettled(instance: string | null): boolean {
    if (!instance) return false;
    const state = this.claimLog.get(instance);
    return state === 'success' || state === 'not-connected';
  }

  private label(progress: DropProgress): string {
    const benefit = String(progress.benefit ?? '').trim();
    const name = String(progress.name ?? '').trim();
    if (!benefit || benefit.toLowerCase() === name.toLowerCase()) return name;
    return `${name} (${benefit})`;
  }

  /** Последний срез прогресса — нужен приоритету DROPS. */
  snapshot(): DropProgress[] {
    return this.lastResult;
  }

  /** Последний срез с актуальными признаками фарма (для панели и WS). */
  decoratedSnapshot(): DropProgress[] {
    for (const drop of this.lastResult) this.applyFarming(drop);
    return this.lastResult;
  }

  setAutoClaim(enabled: boolean): void {
    this.options = { ...this.options, autoClaim: enabled };
  }

  /** Дополняет дроп актуальным состоянием фарма (канал в слотах просмотра). */
  private applyFarming(progress: DropProgress): DropProgress {
    const eligible =
      !progress.disabled &&
      !progress.isClaimed &&
      progress.requiredMinutes > 0 &&
      progress.watchedMinutes < progress.requiredMinutes;
    const state = eligible ? this.options.getFarmingState?.(progress) : null;
    progress.farming = Boolean(state?.farming);
    progress.farmingChannel = state?.farming ? state.channel : null;
    return progress;
  }

  private dropKey(campaignId: string, dropId: string): string {
    return `${campaignId}:${dropId}`;
  }

  /** Запоминает название, тип и прогресс дропа для списка отключённых. */
  private rememberMeta(drop: DropProgress): void {
    const key = this.dropKey(drop.campaignId, drop.dropId);
    const next = {
      name: drop.name,
      campaignName: drop.campaignName,
      gameName: String(drop.gameName ?? ''),
      campaignScope: drop.campaignScope,
      channelLogins: drop.channelLogins,
      requiredMinutes: drop.requiredMinutes,
      watchedMinutes: drop.watchedMinutes,
    };
    const prev = this.dropMeta.get(key);
    if (prev && JSON.stringify(prev) === JSON.stringify(next)) return;
    this.dropMeta.set(key, next);
    this.scheduleSave();
  }

  isDropDisabled(campaignId: string, dropId: string): boolean {
    return this.disabledDrops.has(this.dropKey(campaignId, dropId));
  }

  /** Временно убрать кампанию из watch-plan (например, прогресс не меняется). */
  pauseCampaign(campaignId: string, minutes: number): void {
    if (!campaignId) return;
    const until = Date.now() + Math.max(1, minutes) * 60_000;
    this.pausedCampaigns.set(campaignId, until);
    this.scheduleSave();
  }

  /** Список отключённых вручную дропов (для кнопки «Возобновить» в панели). */
  disabledList(): Array<{
    campaignId: string;
    dropId: string;
    name: string;
    campaignName: string;
    gameName: string;
    campaignScope: CampaignScope;
    channelLogins: string[];
    requiredMinutes: number;
    watchedMinutes: number;
  }> {
    const out: Array<{
      campaignId: string;
      dropId: string;
      name: string;
      campaignName: string;
      gameName: string;
      campaignScope: CampaignScope;
      channelLogins: string[];
      requiredMinutes: number;
      watchedMinutes: number;
    }> = [];
    for (const key of this.disabledDrops) {
      const sep = key.indexOf(':');
      if (sep <= 0) continue;
      const campaignId = key.slice(0, sep);
      const dropId = key.slice(sep + 1);
      const found = this.lastResult.find(
        (drop) => drop.campaignId === campaignId && drop.dropId === dropId,
      );
      const meta = this.dropMeta.get(key);
      out.push({
        campaignId,
        dropId,
        name: found?.name ?? meta?.name ?? dropId,
        campaignName: found?.campaignName ?? meta?.campaignName ?? campaignId,
        gameName: found?.gameName ?? meta?.gameName ?? '',
        campaignScope: found?.campaignScope ?? meta?.campaignScope ?? 'global',
        channelLogins: found?.channelLogins ?? meta?.channelLogins ?? [],
        requiredMinutes: found?.requiredMinutes ?? meta?.requiredMinutes ?? 0,
        watchedMinutes: found?.watchedMinutes ?? meta?.watchedMinutes ?? 0,
      });
    }
    return out;
  }

  private campaignHasEnabledIncomplete(campaignId: string, drops: DropProgress[]): boolean {
    return drops.some(
      (drop) =>
        drop.campaignId === campaignId &&
        !drop.isClaimed &&
        !drop.disabled &&
        drop.requiredMinutes > 0 &&
        drop.watchedMinutes < drop.requiredMinutes,
    );
  }

  /** Включить/выключить фарм конкретного дропа (состояние сохраняется на диск). */
  async setDropDisabled(
    campaignId: string,
    dropId: string,
    disabled: boolean,
  ): Promise<{ changed: boolean; name: string }> {
    const key = this.dropKey(campaignId, dropId);
    const was = this.disabledDrops.has(key);
    const currentDrop = this.lastResult.find(
      (drop) => drop.campaignId === campaignId && drop.dropId === dropId,
    );
    if (currentDrop) this.rememberMeta(currentDrop);
    let name = currentDrop?.name ?? this.dropMeta.get(key)?.name ?? dropId;

    if (was !== disabled) {
      if (disabled) this.disabledDrops.add(key);
      else this.disabledDrops.delete(key);

      for (const drop of this.lastResult) {
        if (drop.campaignId === campaignId && drop.dropId === dropId) {
          drop.disabled = disabled;
          name = drop.name;
        }
      }
      const stillIncomplete = this.campaignHasEnabledIncomplete(campaignId, this.lastResult);
      this.campaignWatchable.set(campaignId, stillIncomplete);
      // Все включённые дропы кампании добиты/отключены — снимаем отметку о конце,
      // чтобы после возобновления фарма уведомление снова могло прийти.
      if (!stillIncomplete) this.endingNotified.delete(campaignId);
      for (const drop of this.lastResult) {
        if (drop.campaignId === campaignId) this.applyFarming(drop);
      }

      if (this.saveTimer) {
        clearTimeout(this.saveTimer);
        this.saveTimer = null;
      }
      await this.saveState();

      if (this.lastResult.length) {
        emitEvent({
          type: 'drops',
          accountId: this.options.accountId,
          username: this.options.username,
          drops: this.lastResult,
        });
      }
    }

    return { changed: was !== disabled, name };
  }

  /**
   * План просмотра: какой канал реально качает дропсы и сколько минут осталось.
   * Берём только кампании с requirementType=WATCH — SUB-кампании просмотром
   * не прокачиваются, и держать на них слот бессмысленно.
   */
  watchPlan(): Map<string, { campaignId: string; campaignName: string; gameName: string | null; remainingMinutes: number }> {
    const plan = new Map<string, { campaignId: string; campaignName: string; gameName: string | null; remainingMinutes: number }>();

    for (const entry of this.channelCampaigns.values()) {
      for (const campaign of entry.campaigns) {
        if (!campaign.watchable || campaign.remainingMinutes <= 0) continue;
        // Кампания отключена целиком (в т.ч. если её ещё нет в inventory).
        if (this.disabledDrops.has(this.dropKey(campaign.campaignId, PLAN_CAMPAIGN_DROP_ID))) continue;
        // Кампания на паузе после застоя прогресса.
        if ((this.pausedCampaigns.get(campaign.campaignId) ?? 0) > Date.now()) continue;
        if (this.campaignWatchable.get(campaign.campaignId) === false) continue;
        // Кампания закончилась или ещё не началась — слот ей не отдаём.
        const now = Date.now();
        if (campaign.endsAt !== null && campaign.endsAt <= now) continue;
        if (campaign.startsAt !== null && campaign.startsAt > now) continue;

        const login = entry.login.toLowerCase();
        const current = plan.get(login);
        if (!current || campaign.remainingMinutes < current.remainingMinutes) {
          plan.set(login, {
          campaignId: campaign.campaignId,
          campaignName: campaign.campaignName,
          gameName: campaign.gameName,
          remainingMinutes: campaign.remainingMinutes,
        });
        }
      }
    }

    return plan;
  }

  /**
   * Другой живой канал для той же кампании (когда на закреплённом канале
   * прогресс дропа не растёт). Возвращает логин или null.
   */
  alternativeChannelForCampaign(
    campaignId: string,
    currentLogin: string,
    isLive: (login: string) => boolean,
    blocked?: Set<string>,
  ): string | null {
    const current = currentLogin.toLowerCase();
    const now = Date.now();
    const candidates: Array<{ login: string; remainingMinutes: number }> = [];

    for (const entry of this.channelCampaigns.values()) {
      const login = entry.login.toLowerCase();
      if (login === current || blocked?.has(login) || !isLive(login)) continue;
      const campaign = entry.campaigns.find((item) => item.campaignId === campaignId);
      if (!campaign || !campaign.watchable || campaign.remainingMinutes <= 0) continue;
      if (campaign.endsAt !== null && campaign.endsAt <= now) continue;
      if (campaign.startsAt !== null && campaign.startsAt > now) continue;
      candidates.push({ login, remainingMinutes: campaign.remainingMinutes });
    }

    candidates.sort((a, b) => a.remainingMinutes - b.remainingMinutes);
    return candidates[0]?.login ?? null;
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
      try {
        const campaigns = await gql.fetchChannelCampaigns(channel.channelId);
        this.channelCampaigns.set(channel.channelId, {
          login: channel.login,
          campaigns,
          at: Date.now(),
        });
      } catch {
        // Временный сбой Twitch: оставляем прошлый кеш канала, чтобы не терять
        // закреплённые каналы и watch-plan. Повторим на следующем проходе.
      }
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

    // 2. Прогресс кампаний из инвентаря. При сбое Twitch сохраняем последний
    // удачный срез и кеш каналов вместо того, чтобы очищать дропы и план.
    let campaigns: any[];
    try {
      campaigns = await gql.fetchInventory();
      this.lastInventoryError = null;
    } catch (err) {
      this.lastInventoryError = (err as Error).message;
      return this.lastResult;
    }
    const result: DropProgress[] = [];

    for (const campaign of campaigns) {
      // Кампания закончилась — награду уже не получить, не показываем и не качаем.
      const campaignEnd = campaign?.endAt ? Date.parse(campaign.endAt) : null;
      if (campaignEnd !== null && campaignEnd <= Date.now()) continue;

      const campaignId = String(campaign?.id ?? '');
      const campaignName = String(campaign?.name ?? campaign?.game?.displayName ?? 'Campaign');
      const gameName = campaign?.game?.name ?? null;
      let hasEnabledIncomplete = false;
      let hasActivelyFarmed = false;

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

        const benefits: any[] = (drop?.benefitEdges ?? [])
          .map((edge: any) => edge?.benefit)
          .filter(Boolean);
        const benefit =
          [...new Set(benefits.map((item) => item?.name).filter(Boolean))].join(', ') ||
          String(drop?.name ?? campaignName);
        // Бейджи и эмодзи Twitch выдаёт сам — привязка игрового аккаунта не нужна.
        const benefitTypes = [
          ...new Set(
            benefits
              .map((item) => String(item?.distributionType ?? '').toUpperCase())
              .filter(Boolean),
          ),
        ];
        const twitchReward =
          benefitTypes.length > 0 && benefitTypes.every((type) => type === 'BADGE' || type === 'EMOTE');
        const dropId = String(drop?.id ?? '');
        const disabled = this.isDropDisabled(campaignId, dropId);
        if (!isClaimed && !disabled && required > 0 && watched < required) {
          hasEnabledIncomplete = true;
        }

        const progress: DropProgress = {
          campaignId,
          campaignName,
          dropId,
          name: String(drop?.name ?? campaignName),
          benefit,
          requiredMinutes: required,
          watchedMinutes: watched,
          percent,
          isClaimed,
          isClaimable: !isClaimed && Boolean(dropInstanceId),
          dropInstanceId,
          channelLogins: loginsByCampaign.get(campaignId) ?? [],
          gameName,
          twitchReward,
          disabled,
          campaignScope: campaignScope(campaign?.brandName),
          farming: false,
          farmingChannel: null,
        };
        this.applyFarming(progress);
        if (progress.farming) hasActivelyFarmed = true;
        result.push(progress);

        if (!disabled) {
          this.logProgress(progress);
          // Уже принятую (в т.ч. без привязки игрового аккаунта) награду не дёргаем повторно.
          if (progress.isClaimable && !this.isClaimSettled(progress.dropInstanceId)) {
            await this.claim(gql, progress);
          }
        }
      }

      this.campaignWatchable.set(campaignId, hasEnabledIncomplete);

      // Предупреждаем один раз за кампанию, если до конца меньше суток,
      // и в ней есть дроп, который реально фармится сейчас (отключённые не считаем).
      const now = Date.now();
      if (
        hasActivelyFarmed &&
        campaignEnd !== null &&
        campaignEnd > now &&
        campaignEnd - now <= 24 * 60 * 60_000 &&
        this.endingNotified.get(campaignId) !== String(campaign.endAt)
      ) {
        this.endingNotified.set(campaignId, String(campaign.endAt));
        this.scheduleSave();
        const hours = Math.max(1, Math.ceil((campaignEnd - now) / 3_600_000));
        const game = String(gameName ?? '').trim();
        const campaignLabel = game ? `${campaignName} (${game})` : campaignName;
        const pinned = this.options.getPinnedChannel?.(campaignId) ?? loginsByCampaign.get(campaignId)?.[0] ?? '';
        const where = [game, pinned].filter(Boolean).join(' • ');
        log('warn', `${t(this.lang(), 'log.dropEnding', { campaign: campaignLabel, hours })}${where ? ` • ${where}` : ''}`, {
          category: 'DROP',
          accountId: this.options.accountId,
          streamer: campaignName,
          dropEvent: 'DROP_ENDING',
        });
      }
    }

    // Кампании, которые уже видны в прогрессе живых каналов (watch-plan), но ещё
    // не пришли в inventory: показываем как один общий дроп кампании, чтобы их
    // было видно под стримером и можно было отключить/возобновить.
    const knownCampaignIds = new Set(result.map((drop) => drop.campaignId));
    const nowMs = Date.now();
    const planOnly = new Map<
      string,
      { progress: ChannelCampaignProgress; logins: Set<string> }
    >();
    for (const channel of liveChannels) {
      const entry = this.channelCampaigns.get(channel.channelId);
      if (!entry) continue;
      for (const campaign of entry.campaigns) {
        if (!campaign.campaignId || knownCampaignIds.has(campaign.campaignId)) continue;
        if (!campaign.watchable || campaign.remainingMinutes <= 0) continue;
        if (campaign.endsAt !== null && campaign.endsAt <= nowMs) continue;
        if (campaign.startsAt !== null && campaign.startsAt > nowMs) continue;
        const existing = planOnly.get(campaign.campaignId);
        if (!existing) {
          planOnly.set(campaign.campaignId, {
            progress: campaign,
            logins: new Set([entry.login]),
          });
        } else {
          existing.logins.add(entry.login);
          if (campaign.remainingMinutes < existing.progress.remainingMinutes) {
            existing.progress = campaign;
          }
        }
      }
    }
    for (const [campaignId, { progress, logins }] of planOnly) {
      const required = Number(progress.requiredMinutes) || 0;
      const watched = Number(progress.watchedMinutes) || 0;
      const remaining = Number(progress.remainingMinutes) || 0;
      const total = required > 0 ? required : watched + remaining;
      const percent = total > 0 ? Math.min(100, Math.round((watched / total) * 100)) : 0;
      const name = progress.campaignName || campaignId;
      const drop: DropProgress = {
        campaignId,
        campaignName: name,
        dropId: PLAN_CAMPAIGN_DROP_ID,
        name,
        benefit: name,
        requiredMinutes: total,
        watchedMinutes: watched,
        percent,
        isClaimed: false,
        isClaimable: false,
        dropInstanceId: null,
        channelLogins: [...logins],
        gameName: progress.gameName,
        twitchReward: false,
        disabled: this.isDropDisabled(campaignId, PLAN_CAMPAIGN_DROP_ID),
        campaignScope: campaignScope(progress.brandName),
        farming: false,
        farmingChannel: null,
      };
      this.applyFarming(drop);
      result.push(drop);
    }

    // Если дроп уже добит (минуты набраны), но Twitch ещё не отдал claim-ID
    // или событие claim потерялось — перепроверим inventory через минуту,
    // не чаще раза в минуту и не дольше 15 минут подряд.
    const completedAwaitingClaim = result.some(
      (drop) =>
        !drop.isClaimed &&
        !drop.disabled &&
        drop.requiredMinutes > 0 &&
        drop.watchedMinutes >= drop.requiredMinutes &&
        !this.isClaimSettled(drop.dropInstanceId),
    );
    if (completedAwaitingClaim) {
      const now = Date.now();
      if (this.claimRecheckUntil <= now) this.claimRecheckUntil = now + 15 * 60_000;
      this.claimRecheckAt = now + 60_000;
    } else {
      this.claimRecheckAt = 0;
      this.claimRecheckUntil = 0;
    }

    const hadDrops = this.lastResult.length > 0;
    for (const drop of result) this.rememberMeta(drop);
    this.lastResult = result;
    if (result.length > 0 || hadDrops) {
      emitEvent({
        type: 'drops',
        accountId: this.options.accountId,
        username: this.options.username,
        drops: result,
      });
    }

    return result;
  }

  /** Пора ли внепланово перечитать inventory из-за добитого, но не полученного дропа. */
  needsClaimRecheck(): boolean {
    const now = Date.now();
    return this.claimRecheckAt > 0 && now >= this.claimRecheckAt && now < this.claimRecheckUntil;
  }

  lastInventoryFailure(): string | null {
    return this.lastInventoryError;
  }

  private lang(): Language {
    return normalizeLanguage(this.options.getLanguage?.() ?? 'ru');
  }

  private logProgress(progress: DropProgress): void {
    if (progress.isClaimed || progress.disabled) return;
    // 100% + доступная награда → сразу claim: не шлём две строки подряд про один дроп.
    if (progress.isClaimable && progress.percent >= 100) return;
    // Награда уже обработана (в т.ч. в прошлом запуске) — прогресс не повторяем.
    if (this.isClaimSettled(progress.dropInstanceId)) return;

    const key = `${progress.campaignId}:${progress.dropId}`;
    const previous = this.lastPercent.get(key);
    const isQuarter = progress.percent >= 100 || (progress.percent > 0 && progress.percent % 25 === 0);
    const increased = previous === undefined ? progress.watchedMinutes > 0 : progress.percent > previous;

    if (!isQuarter || !increased) return;
    this.lastPercent.set(key, progress.percent);
    this.scheduleSave();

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
    const scopeLabel =
      progress.campaignScope === 'channel' ? 'только этот канал' : 'глобальная кампания';
    return [progress.gameName, channel, scopeLabel].filter(Boolean).join(' • ');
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

    // Для бейджей/эмодзи (BADGE/EMOTE) привязка игрового аккаунта не нужна:
    // награда уже выдана на Twitch, даже если isUserAccountConnected=false.
    const state: 'success' | 'not-connected' | 'failed' = !result.ok
      ? 'failed'
      : result.isUserAccountConnected === false && !progress.twitchReward
        ? 'not-connected'
        : 'success';

    this.logClaimState(instance, state, progress, result.status ?? '');

    if (state === 'success') {
      this.lastPercent.set(`${progress.campaignId}:${progress.dropId}`, 100);
      this.scheduleSave();
    }
  }

  /** Одну и ту же причину не повторяем каждые 5 минут и после перезапуска. */
  private logClaimState(
    instance: string,
    state: ClaimState,
    progress: DropProgress,
    detail: string,
  ): void {
    if (this.claimLog.get(instance) === state) return;
    this.claimLog.set(instance, state);
    this.scheduleSave();

    const meta = { category: 'DROP' as const, accountId: this.options.accountId };
    const where = this.describeWhere(progress);
    const suffix = where ? ` • ${where}` : '';
    const label = this.label(progress);

    if (state === 'success') {
      log('success', `${t(this.lang(), 'log.dropClaim', {
        label,
        watched: progress.watchedMinutes,
        required: progress.requiredMinutes,
        percent: progress.percent,
      })}${suffix}`, { ...meta, streamer: progress.name });
      return;
    }

    if (state === 'not-connected') {
      log('warn', `${t(this.lang(), 'log.dropNotConnected', { label })}${suffix}`, meta);
      return;
    }

    log('warn', `${t(this.lang(), 'log.dropFailed', {
      label,
      reason: detail || 'Twitch',
    })}${suffix}`, meta);
  }

  private describe(progress: DropProgress): string {
    return `${this.label(progress)} ${progress.watchedMinutes}/${progress.requiredMinutes} (${progress.percent}%)`;
  }
}
