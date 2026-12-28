/**
 * Учёт начислений: «сколько нафармлено сегодня» и история баланса.
 *
 * Раньше pointsToday жил только в браузере: любой опрос статусов обнулял его,
 * а после перезапуска панели он пропадал. Теперь источник правды — сервер:
 * каждое событие points-earned пишется в points.json, агрегаты считаются из него.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import moment from 'moment-timezone';
import { emitEvent, log } from './bus';

export interface PointsEvent {
  at: string;
  accountId: string;
  login: string;
  delta: number;
  reason: string;
  balance: number;
}

export type EarningsRange = '1h' | '24h' | '7d' | '30d';

export interface HistoryPoint {
  date: string;
  fullTime: string;
  points: number;
  event: string | null;
  reason: string;
  login?: string;
  /** Сколько начислено именно в этом событии. */
  delta?: number;
}

interface DailyEarned {
  date: string;
  earned: number;
  balance: number;
}

interface StreamWindow {
  streamId: string;
  startedAt: string;
  endedAt: string | null;
}

const MAX_EVENTS = 50_000;
const WRITE_DEBOUNCE_MS = 4000;

export class PointsStats {
  private events: PointsEvent[] = [];
  private loaded = false;
  private writeTimer: NodeJS.Timeout | null = null;
  private dirty = false;
  /** Часовой пояс для границ дня. По умолчанию Москва. */
  private timezone = 'Europe/Moscow';
  /** Дневная история из старого TCPM: accountId → login → дни. */
  private historicalDaily: Record<string, Record<string, DailyEarned[]>> = {};
  /** Текущее/последнее окно стрима каждого канала — для «За стрим». */
  private streamWindows: Record<string, Record<string, StreamWindow>> = {};
  private readonly streamsFile: string;
  private streamsDirty = false;

  constructor(
    private readonly file: string,
    private readonly channelHistoryFile?: string,
    streamsFile?: string,
  ) {
    this.streamsFile = streamsFile ?? path.join(path.dirname(file), 'streams.json');
  }

  /** Сменить часовой пояс подсчёта «сегодня» (IANA, например Europe/Moscow). */
  setTimezone(timezone: unknown): void {
    const value = String(timezone ?? '').trim() || 'Europe/Moscow';
    if (!moment.tz.zone(value)) return;
    this.timezone = value;
  }

  /** YYYY-MM-DD в выбранном часовом поясе. */
  private dayKey(value: string | Date): string {
    const date = moment(value);
    if (!date.isValid()) return String(value).slice(0, 10);
    return date.tz(this.timezone).format('YYYY-MM-DD');
  }

  /** Один и тот же календарный день в выбранном часовом поясе. */
  sameDay(a: string | Date, b: string | Date): boolean {
    return this.dayKey(a) === this.dayKey(b);
  }

  /** YYYY-MM-DD в выбранном часовом поясе (для внешних отчётов). */
  dayOf(value: string | Date): string {
    return this.dayKey(value);
  }

  /** Получено по дням: старый TCPM (channel-history) + текущие события. */
  earnedByDay(accountId: string): Map<string, number> {
    const out = new Map<string, number>();
    const historical = this.historicalDaily[accountId] ?? {};

    for (const days of Object.values(historical)) {
      if (!Array.isArray(days)) continue;
      for (const day of days) {
        if (!day?.date) continue;
        out.set(day.date, (out.get(day.date) ?? 0) + Number(day.earned ?? 0));
      }
    }

    // Там, где есть точные события points-earned, используем их вместо истории.
    const eventTotals = new Map<string, number>();
    for (const event of this.events) {
      if (event.accountId !== accountId) continue;
      const day = this.dayKey(event.at);
      eventTotals.set(day, (eventTotals.get(day) ?? 0) + event.delta);
    }
    for (const [day, total] of eventTotals) out.set(day, total);

    return out;
  }

  /** Ежедневный отчёт: получено / проиграно (ставки) за последние `days` дней. */
  dailyReport(
    accountId: string,
    lostBets: Array<{ points: number; at: string }>,
    days = 30,
  ): {
    days: Array<{ date: string; earned: number; lost: number }>;
    totalEarned: number;
    totalLost: number;
    allTimeEarned: number;
    allTimeLost: number;
  } {
    const earned = this.earnedByDay(accountId);
    const lostByDay = new Map<string, number>();
    let allTimeLost = 0;

    for (const bet of lostBets) {
      const day = this.dayKey(bet.at);
      lostByDay.set(day, (lostByDay.get(day) ?? 0) + bet.points);
      allTimeLost += bet.points;
    }

    const today = moment().tz(this.timezone).startOf('day');
    const out: Array<{ date: string; earned: number; lost: number }> = [];
    for (let i = days - 1; i >= 0; i -= 1) {
      const date = today.clone().subtract(i, 'days').format('YYYY-MM-DD');
      out.push({ date, earned: earned.get(date) ?? 0, lost: lostByDay.get(date) ?? 0 });
    }

    return {
      days: out,
      totalEarned: out.reduce((sum, day) => sum + day.earned, 0),
      totalLost: out.reduce((sum, day) => sum + day.lost, 0),
      allTimeEarned: [...earned.values()].reduce((sum, value) => sum + value, 0),
      allTimeLost,
    };
  }

  /**
   * Доход по интервалам 1 ч / 24 ч / 7 дн. / 30 дн.
   * 1 ч — 12 корзин по 5 мин, 24 ч — 24 часовые корзины, 7/30 дн. — дни
   * по выбранному часовому поясу. Проигрыши ставок приходят отдельным списком.
   */
  earningsReport(
    accountId: string,
    lostBets: Array<{ points: number; at: string }>,
    range: EarningsRange = '30d',
  ): {
    range: EarningsRange;
    buckets: Array<{
      key: string;
      label: string;
      start: string;
      end: string;
      earned: number;
      lost: number;
      net: number;
    }>;
    totalEarned: number;
    totalLost: number;
    net: number;
    allTimeEarned: number;
    allTimeLost: number;
  } {
    const now = Date.now();
    const events = this.events.filter((event) => event.accountId === accountId);
    const allTimeEarned = events.reduce((sum, event) => sum + Math.max(0, event.delta), 0);
    const allTimeLost = lostBets.reduce((sum, bet) => sum + Math.max(0, Number(bet.points) || 0), 0);

    let buckets: Array<{
      key: string;
      label: string;
      start: number;
      end: number;
      earned: number;
      lost: number;
    }>;

    if (range === '1h' || range === '24h') {
      const bucketMs = range === '1h' ? 5 * 60_000 : 60 * 60_000;
      const count = range === '1h' ? 12 : 24;
      const alignedNow = Math.floor(now / bucketMs) * bucketMs;
      const firstStart = alignedNow - (count - 1) * bucketMs;
      buckets = Array.from({ length: count }, (_, index) => {
        const start = firstStart + index * bucketMs;
        const label = moment(start).tz(this.timezone).format(range === '1h' ? 'HH:mm' : 'HH:00');
        return {
          key: new Date(start).toISOString(),
          label,
          start,
          end: start + bucketMs,
          earned: 0,
          lost: 0,
        };
      });

      const addAt = (atMs: number, kind: 'earned' | 'lost', points: number) => {
        if (!Number.isFinite(atMs) || atMs < firstStart || atMs > alignedNow + bucketMs) return;
        const index = Math.min(count - 1, Math.max(0, Math.floor((atMs - firstStart) / bucketMs)));
        buckets[index][kind] += points;
      };

      for (const event of events) {
        if (event.delta <= 0) continue;
        addAt(Date.parse(event.at), 'earned', event.delta);
      }
      for (const bet of lostBets) {
        addAt(Date.parse(bet.at), 'lost', Math.max(0, Number(bet.points) || 0));
      }
    } else {
      const days = range === '7d' ? 7 : 30;
      const today = moment().tz(this.timezone).startOf('day');
      const list = Array.from({ length: days }, (_, index) => {
        const day = today.clone().subtract(days - 1 - index, 'days');
        const key = day.format('YYYY-MM-DD');
        return {
          key,
          label: day.format('DD.MM'),
          start: day.valueOf(),
          end: day.clone().add(1, 'day').valueOf(),
          earned: 0,
          lost: 0,
        };
      });
      const byDay = new Map(list.map((bucket) => [bucket.key, bucket]));

      for (const event of events) {
        if (event.delta <= 0) continue;
        const bucket = byDay.get(this.dayKey(event.at));
        if (bucket) bucket.earned += event.delta;
      }
      for (const bet of lostBets) {
        const bucket = byDay.get(this.dayKey(bet.at));
        if (bucket) bucket.lost += Math.max(0, Number(bet.points) || 0);
      }
      buckets = list;
    }

    const result = buckets.map((bucket) => ({
      key: bucket.key,
      label: bucket.label,
      start: new Date(bucket.start).toISOString(),
      end: new Date(bucket.end).toISOString(),
      earned: bucket.earned,
      lost: bucket.lost,
      net: bucket.earned - bucket.lost,
    }));
    const totalEarned = result.reduce((sum, bucket) => sum + bucket.earned, 0);
    const totalLost = result.reduce((sum, bucket) => sum + bucket.lost, 0);

    return {
      range,
      buckets: result,
      totalEarned,
      totalLost,
      net: totalEarned - totalLost,
      allTimeEarned,
      allTimeLost,
    };
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;

    try {
      const raw = await fs.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.events)) this.events = parsed.events;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        log('warn', `[stats] не удалось прочитать ${this.file}: ${(err as Error).message}`);
      }
    }

    if (this.channelHistoryFile) {
      try {
        const raw = await fs.readFile(this.channelHistoryFile, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') this.historicalDaily = parsed;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
          log('warn', `[stats] не удалось прочитать ${this.channelHistoryFile}: ${(err as Error).message}`);
        }
      }
    }

    try {
      const raw = await fs.readFile(this.streamsFile, 'utf8');
      const parsed = JSON.parse(raw);
      const windows = parsed?.windows && typeof parsed.windows === 'object' ? parsed.windows : parsed;
      if (windows && typeof windows === 'object') this.streamWindows = windows;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        log('warn', `[stats] не удалось прочитать ${this.streamsFile}: ${(err as Error).message}`);
      }
    }
  }

  /** Отметить начало/продолжение стрима канала (для подсчёта «За стрим»). */
  setStream(accountId: string, login: string, streamId: string, startedAt?: string | null): void {
    const key = login.toLowerCase();
    const account = (this.streamWindows[accountId] ??= {});
    const prev = account[key];
    const start = startedAt || prev?.startedAt || new Date().toISOString();

    if (prev && prev.streamId === streamId) {
      let changed = false;
      if (startedAt && prev.startedAt !== startedAt) {
        prev.startedAt = startedAt;
        changed = true;
      }
      if (prev.endedAt !== null) {
        prev.endedAt = null;
        changed = true;
      }
      if (changed) this.notifyStreamWindow(accountId, login);
      return;
    }

    account[key] = { streamId, startedAt: start, endedAt: null };
    this.notifyStreamWindow(accountId, login);
  }

  /** Отметить окончание стрима: окно закрывается, сумма за стрим остаётся. */
  endStream(accountId: string, login: string, streamId: string, startedAt?: string | null): void {
    const key = login.toLowerCase();
    const account = this.streamWindows[accountId];
    const prev = account?.[key];

    if (!prev) {
      if (!startedAt) return;
      (this.streamWindows[accountId] ??= {})[key] = {
        streamId,
        startedAt,
        endedAt: new Date().toISOString(),
      };
      this.notifyStreamWindow(accountId, login);
      return;
    }

    if (prev.streamId !== streamId || prev.endedAt) return;
    if (startedAt && !prev.startedAt) prev.startedAt = startedAt;
    prev.endedAt = new Date().toISOString();
    this.notifyStreamWindow(accountId, login);
  }

  private notifyStreamWindow(accountId: string, login: string): void {
    this.streamsDirty = true;
    this.scheduleWrite();
    // Обновляем «За стрим» в UI (сброс на новом стриме / финальная сумма после конца).
    emitEvent({
      type: 'points-stats',
      accountId,
      channelLogin: login,
      today: this.today(accountId).total,
      streamPoints: this.streamPointsForChannel(accountId, login),
    });
  }

  /** Начисления по каналам за текущий (или последний) стрим, независимо от 00:00. */
  streamPoints(accountId: string): Record<string, number> {
    const windows = this.streamWindows[accountId] ?? {};
    const now = Date.now();
    const ranges = new Map<string, { start: number; end: number }>();

    for (const [login, window] of Object.entries(windows)) {
      const start = Date.parse(window.startedAt);
      if (!Number.isFinite(start)) continue;
      const end = window.endedAt ? Date.parse(window.endedAt) : now;
      ranges.set(login, { start, end: Number.isFinite(end) ? end : now });
    }

    const out: Record<string, number> = {};
    for (const event of this.events) {
      if (event.accountId !== accountId) continue;
      const key = String(event.login ?? '').toLowerCase();
      const range = ranges.get(key);
      if (!range) continue;
      const at = Date.parse(event.at);
      if (!Number.isFinite(at) || at < range.start || at > range.end) continue;
      out[key] = (out[key] ?? 0) + event.delta;
    }
    return out;
  }

  streamPointsForChannel(accountId: string, login: string): number {
    return this.streamPoints(accountId)[login.toLowerCase()] ?? 0;
  }

  /** Записать начисление из PubSub. */
  async add(event: Omit<PointsEvent, 'at'> & { at?: string }): Promise<void> {
    await this.load();

    this.events.push({ ...event, at: event.at ?? new Date().toISOString() });
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);

    this.dirty = true;
    this.scheduleWrite();

    emitEvent({
      type: 'points-stats',
      accountId: event.accountId,
      channelLogin: event.login,
      today: this.today(event.accountId).total,
      streamPoints: this.streamPointsForChannel(event.accountId, event.login),
    });

    // WATCH_STREAK — редкое и важное событие (для стриков и дневной статистики):
    // пишем на диск сразу, не дожидаясь debounce, чтобы перезагрузка не потеряла его.
    if (event.reason === 'WATCH_STREAK') {
      await this.flush();
    }
  }

  /** Сколько заработано за сегодня в выбранном часовом поясе. */
  today(accountId: string): { total: number; byChannel: Record<string, number>; byReason: Record<string, number> } {
    const day = this.dayKey(new Date());
    const byChannel: Record<string, number> = {};
    const byReason: Record<string, number> = {};
    let total = 0;

    for (const event of this.events) {
      if (event.accountId !== accountId) continue;
      if (this.dayKey(event.at) !== day) continue;

      total += event.delta;
      byChannel[event.login] = (byChannel[event.login] ?? 0) + event.delta;
      byReason[event.reason] = (byReason[event.reason] ?? 0) + event.delta;
    }

    return { total, byChannel, byReason };
  }

  /** Баланс на конец каждого дня — то, что рисует график панели. */
  series(accountId: string, days = 30): Array<{ date: string; points: number }> {
    const perDay = new Map<string, number>();

    for (const event of this.events) {
      if (event.accountId !== accountId) continue;
      perDay.set(this.dayKey(event.at), event.balance);
    }

    return [...perDay.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-days)
      .map(([date, points]) => ({ date, points }));
  }

  /** История для графика: формат HistoryPoint панели. */
  history(accountId: string, limit = 200): HistoryPoint[] {
    return this.events
      .filter((event) => event.accountId === accountId)
      .slice(-limit)
      .map((event) => {
        const at = moment(event.at);
        const date = at.tz(this.timezone).format('DD MMM');
        return {
          date,
          fullTime: `${at.tz(this.timezone).format('HH:mm:ss DD MMM')} ${date}`,
          points: event.balance,
          event: `${event.delta > 0 ? '+' : ''}${event.delta} - ${event.reason}`,
          reason: event.reason,
          login: event.login,
          delta: event.delta,
        };
      });
  }

  /**
   * Стрик: Twitch не отдаёт длину серии. Единственный достоверный источник —
   * событие points-earned с reason_code WATCH_STREAK. Поэтому возвращаем
   * «получен ли сегодня» и сколько разных дней вообще был бонус.
   */
  streaks(accountId: string): Record<string, { today: boolean; days: number; lastAt: string | null }> {
    const today = this.dayKey(new Date());
    const byChannel = new Map<string, { today: boolean; days: Set<string>; lastAt: string | null }>();

    for (const event of this.events) {
      if (event.accountId !== accountId || event.reason !== 'WATCH_STREAK') continue;

      const entry = byChannel.get(event.login) ?? { today: false, days: new Set<string>(), lastAt: null };
      const day = this.dayKey(event.at);
      entry.days.add(day);
      if (day === today) entry.today = true;
      if (!entry.lastAt || event.at > entry.lastAt) entry.lastAt = event.at;
      byChannel.set(event.login, entry);
    }

    const out: Record<string, { today: boolean; days: number; lastAt: string | null }> = {};
    for (const [login, value] of byChannel) {
      out[login] = { today: value.today, days: value.days.size, lastAt: value.lastAt };
    }
    return out;
  }

  /** Дневные начисления по каналам: старое TCPM + текущие события. */
  channelDaily(accountId: string): Record<string, DailyEarned[]> {
    const byLogin = new Map<string, Map<string, DailyEarned>>();

    const historical = this.historicalDaily[accountId] ?? {};
    for (const [login, days] of Object.entries(historical)) {
      if (!Array.isArray(days)) continue;
      const map = new Map<string, DailyEarned>();
      for (const day of days) {
        if (!day?.date) continue;
        map.set(day.date, {
          date: day.date,
          earned: Number(day.earned ?? 0),
          balance: Number(day.balance ?? 0),
        });
      }
      byLogin.set(login.toLowerCase(), map);
    }

    for (const event of this.events) {
      if (event.accountId !== accountId || event.delta <= 0) continue;
      const login = String(event.login ?? '').toLowerCase();
      if (!login) continue;
      const date = this.dayKey(event.at);
      const map = byLogin.get(login) ?? new Map<string, DailyEarned>();
      const entry = map.get(date) ?? { date, earned: 0, balance: event.balance };
      entry.earned += event.delta;
      entry.balance = event.balance;
      map.set(date, entry);
      byLogin.set(login, map);
    }

    const result: Record<string, DailyEarned[]> = {};
    for (const [login, map] of byLogin) {
      result[login] = [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
    }
    return result;
  }

  /** Всё, что нужно панели одним вызовом. */
  summary(accountId: string) {
    const today = this.today(accountId);
    const last = this.events.filter((event) => event.accountId === accountId).slice(-1)[0];
    const series = this.series(accountId);

    const streamByChannel = this.streamPoints(accountId);

    return {
      // Общий итог аккаунта — календарный день 00:00–00:00.
      today: today.total,
      todayByChannel: today.byChannel,
      // Колонка канала «За стрим» — полный стрим, даже если он идёт после 00:00.
      byChannel: streamByChannel,
      byReason: today.byReason,
      series,
      history: this.history(accountId),
      channelDaily: this.channelDaily(accountId),
      streaks: this.streaks(accountId),
      lastBalance: last?.balance ?? null,
      lastBalanceAt: last?.at ?? null,
      totalEarned: this.events
        .filter((event) => event.accountId === accountId)
        .reduce((sum, event) => sum + event.delta, 0),
    };
  }

  private scheduleWrite(): void {
    if (this.writeTimer) return;

    this.writeTimer = setTimeout(() => {
      this.writeTimer = null;
      void this.flush();
    }, WRITE_DEBOUNCE_MS);
    this.writeTimer.unref?.();
  }

  async flush(): Promise<void> {
    if (!this.dirty && !this.streamsDirty) return;

    if (this.dirty) {
      this.dirty = false;
      const tmp = `${this.file}.${process.pid}.tmp`;
      const json = JSON.stringify({ events: this.events }, null, 0);
      try {
        await fs.mkdir(path.dirname(this.file), { recursive: true });
        await fs.writeFile(tmp, json, 'utf8');
        await fs.rename(tmp, this.file);
      } catch (err) {
        this.dirty = true;
        log('warn', `[stats] не удалось сохранить ${this.file}: ${(err as Error).message}`);
      }
    }

    if (this.streamsDirty) {
      this.streamsDirty = false;
      const tmp = `${this.streamsFile}.${process.pid}.tmp`;
      const json = JSON.stringify({ windows: this.streamWindows }, null, 0);
      try {
        await fs.mkdir(path.dirname(this.streamsFile), { recursive: true });
        await fs.writeFile(tmp, json, 'utf8');
        await fs.rename(tmp, this.streamsFile);
      } catch (err) {
        this.streamsDirty = true;
        log('warn', `[stats] не удалось сохранить ${this.streamsFile}: ${(err as Error).message}`);
      }
    }
  }
}
