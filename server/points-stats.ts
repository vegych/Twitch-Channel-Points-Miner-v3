/**
 * Учёт начислений: «сколько нафармлено сегодня» и история баланса.
 *
 * Раньше pointsToday жил только в браузере: любой опрос статусов обнулял его,
 * а после перезапуска панели он пропадал. Теперь источник правды — сервер:
 * каждое событие points-earned пишется в points.json, агрегаты считаются из него.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { emitEvent, log } from './bus';

export interface PointsEvent {
  at: string;
  accountId: string;
  login: string;
  delta: number;
  reason: string;
  balance: number;
}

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

const MAX_EVENTS = 50_000;
const WRITE_DEBOUNCE_MS = 4000;

export class PointsStats {
  private events: PointsEvent[] = [];
  private loaded = false;
  private writeTimer: NodeJS.Timeout | null = null;
  private dirty = false;
  /** Часовой пояс для границ дня. По умолчанию Москва. */
  private timezone = 'Europe/Moscow';
  private dayFormatter: Intl.DateTimeFormat;
  private timeFormatter: Intl.DateTimeFormat;
  /** Дневная история из старого TCPM: accountId → login → дни. */
  private historicalDaily: Record<string, Record<string, DailyEarned[]>> = {};

  constructor(
    private readonly file: string,
    private readonly channelHistoryFile?: string,
  ) {
    this.dayFormatter = this.makeDayFormatter(this.timezone);
    this.timeFormatter = this.makeTimeFormatter(this.timezone);
  }

  /** Сменить часовой пояс подсчёта «сегодня» (IANA, например Europe/Moscow). */
  setTimezone(timezone: unknown): void {
    const value = String(timezone ?? '').trim() || 'Europe/Moscow';
    try {
      this.dayFormatter = this.makeDayFormatter(value);
      this.timeFormatter = this.makeTimeFormatter(value);
      this.timezone = value;
    } catch {
      // Невалидный пояс — оставляем прежний.
    }
  }

  private makeDayFormatter(timezone: string): Intl.DateTimeFormat {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  }

  private makeTimeFormatter(timezone: string): Intl.DateTimeFormat {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      day: '2-digit',
      month: 'short',
    });
  }

  /** YYYY-MM-DD в выбранном часовом поясе. */
  private dayKey(value: string | Date): string {
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) return String(value).slice(0, 10);

    const parts = this.dayFormatter.formatToParts(date);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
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
    });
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
        const at = new Date(event.at);
        const date = new Intl.DateTimeFormat('en-GB', {
          timeZone: this.timezone,
          day: '2-digit',
          month: 'short',
        }).format(at);
        return {
          date,
          fullTime: `${this.timeFormatter.format(at)} ${date}`,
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

    return {
      today: today.total,
      byChannel: today.byChannel,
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
    if (!this.dirty) return;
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
}
