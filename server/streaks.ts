/**
 * Счётчик стриков просмотра.
 *
 * Twitch не отдаёт текущую длину стрика по запросу: в PubSub приходит только
 * факт начисления WATCH_STREAK. Поэтому храним число сами:
 *  - пользователь может задать актуальное значение вручную;
 *  - каждый WATCH_STREAK увеличивает его на 1;
 *  - если стрим закончился (или сменился streamId), а WATCH_STREAK не пришёл —
 *    стрик сбрасывается в 0.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';

export interface ChannelStreak {
  count: number;
  /** streamId, для которого сейчас идёт попытка стрика. */
  streamId: string | null;
  /** WATCH_STREAK уже получен для этого streamId. */
  awarded: boolean;
  /** Когда последний раз был получен WATCH_STREAK (для защиты перезапусков в тот же день). */
  lastAwardedAt?: number;
  updatedAt: number;
}

type StreakData = Record<string, Record<string, ChannelStreak>>;

export class StreakStore {
  private data: StreakData = {};
  private loaded = false;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(private readonly file: string) {}

  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = JSON.parse(await fs.readFile(this.file, 'utf8')) as StreakData;
      if (raw && typeof raw === 'object') this.data = raw;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn(`[streaks] не удалось прочитать ${this.file}: ${(err as Error).message}`);
      }
    }
  }

  private saveChain: Promise<void> = Promise.resolve();

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.save();
    }, 1000);
    this.saveTimer.unref?.();
  }

  private save(): Promise<void> {
    const write = async () => {
      try {
        await fs.mkdir(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
        await fs.writeFile(tmp, `${JSON.stringify(this.data, null, 2)}\n`, {
          encoding: 'utf8',
          mode: 0o600,
        });
        await fs.rename(tmp, this.file);
      } catch (err) {
        console.warn(`[streaks] не удалось сохранить ${this.file}: ${(err as Error).message}`);
      }
    };
    this.saveChain = this.saveChain.then(write, write);
    return this.saveChain;
  }

  private entry(accountId: string, login: string): ChannelStreak {
    const account = (this.data[accountId] ??= {});
    const key = login.toLowerCase();
    const existing = account[key];
    if (existing) return existing;
    const created: ChannelStreak = {
      count: 0,
      streamId: null,
      awarded: false,
      updatedAt: 0,
    };
    account[key] = created;
    return created;
  }

  getCount(accountId: string, login: string): number {
    return this.data[accountId]?.[login.toLowerCase()]?.count ?? 0;
  }

  /**
   * Ручная установка актуального значения.
   * `awardedStream` — WATCH_STREAK уже получен за текущий стрим (не за календарный день).
   */
  setCount(accountId: string, login: string, count: number, awardedStream = false): ChannelStreak {
    const entry = this.entry(accountId, login);
    entry.count = Math.max(0, Math.floor(Number(count) || 0));
    if (entry.count === 0) {
      entry.awarded = false;
    } else if (awardedStream) {
      // Бонус за текущий стрим уже получен: не сбрасываем при его окончании/смене.
      entry.awarded = true;
      entry.lastAwardedAt = Date.now();
    }
    entry.updatedAt = Date.now();
    void this.save();
    return { ...entry };
  }

  /**
   * Канал вышел в эфир с новым streamId.
   * Если предыдущий стрим не получил WATCH_STREAK — стрик сгорает.
   * Стрик привязан к стриму (streamId), а не к календарному дню:
   * стрим через полночь ничего не сбрасывает.
   */
  onStreamStart(
    accountId: string,
    login: string,
    streamId: string,
    awardedStream: boolean | null = null,
    protectedDay = false,
    restartSameDay = false,
  ): { reset: boolean; count: number } {
    const entry = this.entry(accountId, login);
    let reset = false;

    if (entry.streamId && entry.streamId !== streamId) {
      // Прошлый стрим не получил WATCH_STREAK, но если новый стрим начался
      // в тот же календарный день — это перезапуск, стрик не сгорает.
      if (!entry.awarded && !protectedDay && !restartSameDay && awardedStream !== true && entry.count > 0) {
        reset = true;
      }
      entry.count = reset ? 0 : entry.count;
      entry.streamId = streamId;
      entry.awarded = awardedStream === true || protectedDay;
      entry.updatedAt = Date.now();
      void this.save();
    } else if (!entry.streamId) {
      if (!protectedDay && !restartSameDay && awardedStream !== true && entry.count > 0) {
        reset = true;
      }
      entry.count = reset ? 0 : entry.count;
      entry.streamId = streamId;
      entry.awarded = awardedStream === true || protectedDay;
      entry.updatedAt = Date.now();
      void this.save();
    } else if ((awardedStream === true || protectedDay) && !entry.awarded) {
      // Синхронизация по статистике WATCH_STREAK за текущий стрим.
      // Не сбрасываем сохранённый awarded в false: событие могло не успеть
      // записаться в points.json при внезапной перезагрузке сервера.
      entry.awarded = true;
      entry.updatedAt = Date.now();
      void this.save();
    }

    return { reset, count: entry.count };
  }

  /**
   * Стрим закончился. Счётчик не сбрасываем сразу: Twitch может отдать стрик
   * на следующем стриме того же дня (перезапуск). Сброс произойдёт при старте
   * нового стрима в другой календарный день, если бонус так и не был получен.
   */
  onStreamEnd(
    accountId: string,
    login: string,
    streamId: string,
    _awardedStream: boolean | null = null,
    _protectedDay = false,
  ): { reset: boolean; count: number } {
    const entry = this.entry(accountId, login);

    if (entry.streamId === streamId) {
      entry.streamId = null;
      entry.awarded = false;
      entry.updatedAt = Date.now();
      void this.save();
    }

    return { reset: false, count: entry.count };
  }

  /** Сверка счётчика с Twitch (RewardList): обновляем число без сброса streamId/awarded. */
  syncCount(accountId: string, login: string, count: number): { changed: boolean; count: number; awarded: boolean } {
    const entry = this.entry(accountId, login);
    const next = Math.max(0, Math.floor(Number(count) || 0));
    if (entry.count === next) return { changed: false, count: entry.count, awarded: entry.awarded };
    entry.count = next;
    if (next === 0) {
      entry.awarded = false;
      entry.lastAwardedAt = undefined;
    }
    entry.updatedAt = Date.now();
    void this.save();
    return { changed: true, count: entry.count, awarded: entry.awarded };
  }

  /** Получен WATCH_STREAK: +1, но не больше одного раза за streamId. */
  onAward(accountId: string, login: string, streamId: string | null): { count: number; incremented: boolean } {
    const entry = this.entry(accountId, login);

    if (streamId && entry.streamId && entry.streamId !== streamId) {
      // Событие пришло уже для нового стрима: старую попытку закрываем,
      // если за неё не было бонуса.
      if (!entry.awarded && entry.count > 0) entry.count = 0;
      entry.streamId = streamId;
      entry.awarded = false;
    }

    if (entry.awarded) return { count: entry.count, incremented: false };

    entry.count += 1;
    entry.awarded = true;
    entry.lastAwardedAt = Date.now();
    if (streamId) entry.streamId = streamId;
    entry.updatedAt = Date.now();
    // Сохраняем сразу: при внезапном ребуте награда не должна теряться.
    void this.save();
    return { count: entry.count, incremented: true };
  }

  snapshot(
    accountId: string,
  ): Record<
    string,
    {
      count: number;
      awarded: boolean;
      streamId: string | null;
      lastAwardedAt?: number;
      updatedAt: number;
    }
  > {
    const account = this.data[accountId] ?? {};
    const out: Record<
      string,
      {
        count: number;
        awarded: boolean;
        streamId: string | null;
        lastAwardedAt?: number;
        updatedAt: number;
      }
    > = {};
    for (const [login, state] of Object.entries(account)) {
      out[login] = {
        count: state.count,
        awarded: state.awarded,
        streamId: state.streamId,
        lastAwardedAt: state.lastAwardedAt,
        updatedAt: state.updatedAt,
      };
    }
    return out;
  }

  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await this.save();
  }
}
