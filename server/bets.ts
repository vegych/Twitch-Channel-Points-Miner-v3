/** История ставок на диск (JSON) + честная статистика ROI. */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export type BetStatus = 'pending' | 'won' | 'lost' | 'refunded' | 'canceled';

export interface BetRecord {
  id: string;
  accountId: string;
  channelLogin: string;
  /** Категория (игра) стримера на момент ставки. */
  game?: string | null;
  eventId: string;
  eventTitle: string;
  outcomeId: string;
  outcomeTitle: string;
  /** Номер исхода в предикшне (1-based), как в TCPM-логе. */
  outcomeIndex?: number;
  /** Цвет исхода (BLUE/PINK) для формата EventPrediction. */
  outcomeColor?: string | null;
  points: number;
  odds: number;
  probability: number;
  confidence: number;
  reason: string;
  model: string;
  placedAt: string;
  status: BetStatus;
  payout: number | null;
  resolvedAt: string | null;
  /** Когда результат ставки уже записан в лог (чтобы не дублировать после рестарта). */
  resultLoggedAt?: string | null;
}

export interface BetStats {
  total: number;
  pending: number;
  won: number;
  lost: number;
  staked: number;
  returned: number;
  profit: number;
  roi: number;
  winRate: number;
}

export class BetStore {
  private bets: BetRecord[] = [];
  private loaded = false;
  private pendingWrite: Promise<void> = Promise.resolve();

  constructor(private readonly file: string) {}

  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = await fs.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) this.bets = parsed;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn(`[bets] не удалось прочитать ${this.file}:`, (err as Error).message);
      }
    }
  }

  /**
   * Старые pending-ставки, результат которых так и не пришёл (например,
   * предикшн был закрыт, пока панель не работала), помечаем canceled.
   * Иначе они копятся и могут связаться с чужим points-earned.
   */
  async expirePending(maxAgeMs = 24 * 60 * 60_000): Promise<number> {
    await this.load();
    const now = Date.now();
    let changed = 0;

    for (const bet of this.bets) {
      if (bet.status !== 'pending') continue;
      const placedAt = Date.parse(bet.placedAt);
      if (!Number.isFinite(placedAt) || now - placedAt <= maxAgeMs) continue;
      bet.status = 'canceled';
      bet.payout = null;
      bet.resolvedAt = new Date().toISOString();
      changed += 1;
    }

    if (changed) await this.persist();
    return changed;
  }

  async markLogged(id: string): Promise<void> {
    await this.load();
    const bet = this.bets.find((item) => item.id === id);
    if (!bet || bet.resultLoggedAt) return;
    bet.resultLoggedAt = new Date().toISOString();
    await this.persist();
  }

  async add(bet: Omit<BetRecord, 'id' | 'placedAt' | 'status' | 'payout' | 'resolvedAt'>): Promise<BetRecord> {
    await this.load();
    const record: BetRecord = {
      ...bet,
      id: randomUUID(),
      placedAt: new Date().toISOString(),
      status: 'pending',
      payout: null,
      resolvedAt: null,
    };
    this.bets.unshift(record);
    if (this.bets.length > 5000) this.bets.length = 5000;
    await this.persist();
    return record;
  }

  async resolve(eventId: string, winningOutcomeId: string | null, canceled = false): Promise<BetRecord[]> {
    await this.load();
    const touched: BetRecord[] = [];

    for (const bet of this.bets) {
      if (bet.eventId !== eventId || bet.status !== 'pending') continue;

      if (canceled || !winningOutcomeId) {
        bet.status = 'refunded';
        bet.payout = bet.points;
      } else if (bet.outcomeId === winningOutcomeId) {
        bet.status = 'won';
        bet.payout = Math.round(bet.points * bet.odds);
      } else {
        bet.status = 'lost';
        bet.payout = 0;
      }
      bet.resolvedAt = new Date().toISOString();
      touched.push(bet);
    }

    if (touched.length) await this.persist();
    return touched;
  }

  list(accountId?: string, limit = 100): BetRecord[] {
    const source = accountId ? this.bets.filter((b) => b.accountId === accountId) : this.bets;
    return source.slice(0, limit);
  }

  /** Последняя выигравшая ставка по каналу (для points-earned). */
  latestWonForChannel(accountId: string, login: string, withinMs = 72 * 60 * 60_000): BetRecord | null {
    const now = Date.now();
    const key = login.toLowerCase();
    let best: BetRecord | null = null;
    let bestAt = 0;

    for (const bet of this.bets) {
      if (bet.accountId !== accountId || bet.channelLogin.toLowerCase() !== key || bet.status !== 'won') continue;
      const at = Date.parse(bet.resolvedAt ?? bet.placedAt);
      if (!Number.isFinite(at) || now - at > withinMs) continue;
      if (at > bestAt) {
        bestAt = at;
        best = bet;
      }
    }
    return best;
  }

  /**
   * Ставка, которая завершилась совсем недавно и ещё не попала в лог.
   * Только её можно связать с пришедшим points-earned(PREDICTION):
   * иначе старое начисление/чужой предикшн выдавались за неактуальный результат.
   */
  recentlyResolvedForChannel(accountId: string, login: string, withinMs = 2 * 60_000): BetRecord | null {
    const now = Date.now();
    const key = login.toLowerCase();
    let best: BetRecord | null = null;
    let bestAt = 0;

    for (const bet of this.bets) {
      if (bet.accountId !== accountId || bet.channelLogin.toLowerCase() !== key) continue;
      if (bet.status !== 'won' && bet.status !== 'refunded') continue;
      if (bet.resultLoggedAt) continue;
      const at = Date.parse(bet.resolvedAt ?? '');
      if (!Number.isFinite(at) || at > now || now - at > withinMs) continue;
      if (at > bestAt) {
        bestAt = at;
        best = bet;
      }
    }
    return best;
  }

  /** Последняя ставка по каналу — для привязки points-earned к результату. */
  latestForChannel(accountId: string, login: string, withinMs = 72 * 60 * 60_000): BetRecord | null {
    const now = Date.now();
    const key = login.toLowerCase();
    for (const bet of this.bets) {
      if (bet.accountId !== accountId || bet.channelLogin.toLowerCase() !== key) continue;
      const at = Date.parse(bet.resolvedAt ?? bet.placedAt);
      if (!Number.isFinite(at) || now - at > withinMs) continue;
      return bet;
    }
    return null;
  }

  /** Процент выигранных ставок по каналам (только завершённые won/lost). */
  channelWinRates(accountId?: string): Record<
    string,
    { won: number; lost: number; settled: number; pending: number; winRate: number }
  > {
    const out: Record<
      string,
      { won: number; lost: number; settled: number; pending: number; winRate: number }
    > = {};

    for (const bet of this.bets) {
      if (accountId && bet.accountId !== accountId) continue;
      const key = String(bet.channelLogin ?? '').toLowerCase();
      if (!key) continue;
      const entry = (out[key] ??= { won: 0, lost: 0, settled: 0, pending: 0, winRate: 0 });
      if (bet.status === 'won') {
        entry.won += 1;
        entry.settled += 1;
      } else if (bet.status === 'lost') {
        entry.lost += 1;
        entry.settled += 1;
      } else if (bet.status === 'pending') {
        entry.pending += 1;
      }
    }

    for (const entry of Object.values(out)) {
      entry.winRate =
        entry.settled > 0 ? Number(((entry.won / entry.settled) * 100).toFixed(1)) : 0;
    }
    return out;
  }

  /** Винрейт ставок по конкретному каналу (null — завершённых ставок ещё нет). */
  channelWinRate(
    accountId: string,
    login: string,
  ): { won: number; lost: number; settled: number; winRate: number } | null {
    const entry = this.channelWinRates(accountId)[String(login ?? '').toLowerCase()];
    if (!entry || entry.settled <= 0) return null;
    return { won: entry.won, lost: entry.lost, settled: entry.settled, winRate: entry.winRate };
  }

  /** Проигранные ставки для дневной статистики: сколько и когда проиграно. */
  lostBets(accountId?: string): Array<{ points: number; at: string }> {
    return this.bets
      .filter((bet) => bet.status === 'lost' && (!accountId || bet.accountId === accountId))
      .map((bet) => ({ points: bet.points, at: bet.resolvedAt ?? bet.placedAt }));
  }

  /** Есть ли уже ставка на этот предикшн (защита от дублей после рестарта). */
  hasEvent(accountId: string, eventId: string): boolean {
    return this.bets.some((bet) => bet.accountId === accountId && bet.eventId === eventId);
  }

  stats(accountId?: string): BetStats {
    const source = accountId ? this.bets.filter((b) => b.accountId === accountId) : this.bets;
    const settled = source.filter((b) => b.status === 'won' || b.status === 'lost');

    const staked = settled.reduce((sum, b) => sum + b.points, 0);
    const returned = settled.reduce((sum, b) => sum + (b.payout ?? 0), 0);
    const won = settled.filter((b) => b.status === 'won').length;

    return {
      total: source.length,
      pending: source.filter((b) => b.status === 'pending').length,
      won,
      lost: settled.filter((b) => b.status === 'lost').length,
      staked,
      returned,
      profit: returned - staked,
      roi: staked > 0 ? Number((((returned - staked) / staked) * 100).toFixed(2)) : 0,
      winRate: settled.length > 0 ? Number(((won / settled.length) * 100).toFixed(1)) : 0,
    };
  }

  private async persist(): Promise<void> {
    const write = async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(this.bets, null, 2), 'utf8');
      await fs.rename(tmp, this.file);
    };
    this.pendingWrite = this.pendingWrite.then(write, write);
    await this.pendingWrite;
  }
}
