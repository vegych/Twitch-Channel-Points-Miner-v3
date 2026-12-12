/** Сайзинг ставки: дробный Келли с жёсткими лимитами. Без «+8% edge» из воздуха. */

export type RiskProfile = 'CONSERVATIVE' | 'BALANCED' | 'AGGRESSIVE';

import type { BetConfig } from '../streamer-settings';

export const MIN_TWITCH_BET = 10;

const RISK_PRESET: Record<RiskProfile, { kellyFraction: number; balanceCap: number }> = {
  CONSERVATIVE: { kellyFraction: 0.25, balanceCap: 0.05 },
  BALANCED: { kellyFraction: 0.5, balanceCap: 0.1 },
  AGGRESSIVE: { kellyFraction: 1, balanceCap: 0.2 },
};

export interface StakeParams {
  balance: number;
  odds: number;
  probability: number;
  risk: RiskProfile;
  minPoints?: number;
  maxPoints?: number;
}

export function computeStake(params: StakeParams): number {
  const preset = RISK_PRESET[params.risk] ?? RISK_PRESET.BALANCED;
  const odds = Math.max(params.odds, 1.01);
  const probability = clamp(params.probability, 0, 1);

  // b = чистый выигрыш на единицу ставки, q = вероятность проигрыша
  const b = odds - 1;
  const q = 1 - probability;
  const kelly = Math.max((b * probability - q) / b, 0);

  const byKelly = params.balance * Math.min(kelly * preset.kellyFraction, preset.balanceCap);
  const lower = Math.min(Math.max(params.minPoints ?? MIN_TWITCH_BET, MIN_TWITCH_BET), params.balance);
  const upper = Math.min(params.maxPoints ?? Number.POSITIVE_INFINITY, params.balance);

  if (upper <= 0) return 0;
  return Math.round(clamp(byKelly, lower, upper));
}

/**
 * Коэффициент выплаты тотализатора Twitch: вся касса / пул исхода.
 * Если исход никто не выбрал, коэффициент неизвестен (null).
 */
export function payoutOdds(outcomes: Array<{ points: number }>): number | null {
  const total = outcomes.reduce((sum, o) => sum + (o.points || 0), 0);
  if (total <= 0) return null;
  return outcomes.length > 0 ? total / Math.max(Math.min(...outcomes.map((o) => o.points || 0)), 1) : null;
}

export function oddsFor(outcomes: Array<{ points: number }>, outcomeIndex: number): number | null {
  const total = outcomes.reduce((sum, o) => sum + (o.points || 0), 0);
  const own = outcomes[outcomeIndex]?.points ?? 0;
  if (total <= 0 || own <= 0) return null;
  return total / own;
}

export interface StrategyOutcome {
  id: string;
  title: string;
  users: number;
  points: number;
  /** Максимальная ставка среди топ-предикторов (для stealth_mode). */
  topPoints: number;
}

export interface StrategyDecision {
  skip: boolean;
  reason: string;
  outcomeId: string | null;
  outcomeTitle: string | null;
  amount: number;
  odds: number;
}

/** Сумма ставки: процент от банка, cap, stealth против топ-предиктора. */
export function stakeFor(bet: BetConfig, balance: number, topPoints: number): number {
  let amount = Math.min(Math.floor((balance * bet.percentage) / 100), bet.maxPoints);

  if (bet.stealthMode && topPoints > 0 && amount >= topPoints) {
    amount = topPoints - (1 + Math.floor(Math.random() * 5));
  }
  return Math.max(0, amount);
}

/** Метрики исхода так же, как считает Bet.py. */
export function outcomeMetrics(outcomes: StrategyOutcome[]) {
  const totalUsers = outcomes.reduce((sum, o) => sum + (o.users || 0), 0);
  const totalPoints = outcomes.reduce((sum, o) => sum + (o.points || 0), 0);

  return outcomes.map((outcome) => {
    const points = outcome.points || 0;
    const odds = points === 0 || totalPoints === 0 ? 0 : totalPoints / points;
    return {
      ...outcome,
      odds,
      oddsPercentage: odds === 0 ? 0 : 100 / odds,
      percentageUsers: totalUsers === 0 ? 0 : (100 * (outcome.users || 0)) / totalUsers,
    };
  });
}

/**
 * Сайзинг и выбор исхода по стратегии TCPM (BetSettings.calculate).
 * ИИ подменяет только выбор исхода — размер считается здесь же, чтобы
 * лимиты max_points / percentage / stealth_mode всегда соблюдались.
 */
export function computeStrategyBet(
  outcomes: StrategyOutcome[],
  bet: BetConfig,
  balance: number,
): StrategyDecision {
  if (outcomes.length < 2) {
    return { skip: true, reason: 'меньше двух исходов', outcomeId: null, outcomeTitle: null, amount: 0, odds: 0 };
  }

  const metrics = outcomeMetrics(outcomes);
  const totalUsers = metrics.reduce((sum, o) => sum + (o.users || 0), 0);
  const totalPoints = metrics.reduce((sum, o) => sum + (o.points || 0), 0);

  // --- выбор исхода ---
  const indexOfMax = (key: 'odds' | 'oddsPercentage' | 'users' | 'topPoints') => {
    let best = 0;
    for (let index = 1; index < metrics.length; index += 1) {
      if (metrics[index][key] > metrics[best][key]) best = index;
    }
    return best;
  };

  let choice = 0;
  switch (bet.strategy) {
    case 'HIGH_ODDS':
      choice = indexOfMax('odds');
      break;
    case 'PERCENTAGE':
    case 'LOW_ODDS':
      choice = indexOfMax('oddsPercentage');
      break;
    case 'MOST_VOTED':
      choice = indexOfMax('users');
      break;
    case 'SMART_MONEY':
      choice = indexOfMax('topPoints');
      break;
    case 'SMART':
    default: {
      // TCPM: если разница между исходами меньше percentage_gap — берём
      // андердога (макс. коэф.), иначе фаворита (больше зрителей).
      const sorted = [...metrics].sort((a, b) => b.percentageUsers - a.percentageUsers);
      const gap = Math.abs((sorted[0]?.percentageUsers ?? 0) - (sorted[1]?.percentageUsers ?? 0));
      choice = gap < bet.percentageGap ? indexOfMax('odds') : indexOfMax('users');
      break;
    }
  }

  const chosen = metrics[choice];

  // --- фильтр (Condition/OutcomeKeys) ---
  if (bet.filter) {
    const { by, where, value } = bet.filter;
    const compared =
      by === 'TOTAL_USERS'
        ? totalUsers
        : by === 'TOTAL_POINTS'
          ? totalPoints
          : by === 'ODDS'
            ? chosen.odds
            : by === 'ODDS_PERCENTAGE'
              ? chosen.oddsPercentage
              : by === 'PERCENTAGE_USERS'
                ? chosen.percentageUsers
                : chosen.topPoints;

    const passes =
      where === 'GT' ? compared > value
      : where === 'LT' ? compared < value
      : where === 'GTE' ? compared >= value
      : compared <= value;

    if (!passes) {
      return {
        skip: true,
        reason: `фильтр ${by} ${where} ${value} не выполнен (${compared.toFixed(2)})`,
        outcomeId: null,
        outcomeTitle: null,
        amount: 0,
        odds: chosen.odds,
      };
    }
  }

  // --- сумма ---
  if (balance < bet.minimumPoints) {
    return {
      skip: true,
      reason: `баланс ${balance} < minimum_points ${bet.minimumPoints}`,
      outcomeId: null,
      outcomeTitle: null,
      amount: 0,
      odds: chosen.odds,
    };
  }

  let amount = stakeFor(bet, balance, chosen.topPoints);

  if (amount < MIN_TWITCH_BET) {
    return {
      skip: true,
      reason: `рассчитанная ставка ${amount} < ${MIN_TWITCH_BET}`,
      outcomeId: null,
      outcomeTitle: null,
      amount: 0,
      odds: chosen.odds,
    };
  }

  return {
    skip: false,
    reason: `стратегия ${bet.strategy}`,
    outcomeId: chosen.id,
    outcomeTitle: chosen.title,
    amount,
    odds: chosen.odds,
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
