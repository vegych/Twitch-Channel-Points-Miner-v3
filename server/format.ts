/** Форматирование чисел как в TCPM: 2050000 → "2.05M", 898710 → "898.71k". */
export function millify(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${trim(value / 1_000_000)}M`;
  if (abs >= 1_000) return `${trim(value / 1_000)}k`;
  return String(Math.round(value));
}

function trim(value: number): string {
  return value.toFixed(2).replace(/\.?0+$/, '');
}

/** Тот же вид, что в логе TCPM: "streamer_a (2.05M points)". */
export function streamerWithPoints(login: string, points: number | null): string {
  return points === null ? login : `${login} (${millify(points)} points)`;
}

/**
 * "login • Категория". Если категории нет — "login •" (точка остаётся,
 * после неё ничего не пишем).
 */
export function withGame(login: string, game?: string | null): string {
  const name = String(game ?? '').trim();
  return name ? `${login} • ${name}` : `${login} •`;
}
