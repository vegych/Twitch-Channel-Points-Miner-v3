/** HTTP-обёртка: таймауты, повторы, аккуратная обработка 429/5xx. */

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class HttpError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(`HTTP ${status} ${url}: ${body.slice(0, 300)}`);
    this.name = 'HttpError';
  }
}

/** Простой token bucket: не даёт выйти за лимиты GQL/Helix. */
export class RateLimiter {
  private tokens: number;
  private last = Date.now();

  constructor(
    private readonly capacity: number,
    private readonly refillPerMinute: number,
  ) {
    this.tokens = capacity;
  }

  private refill() {
    const now = Date.now();
    this.tokens = Math.min(
      this.capacity,
      this.tokens + ((now - this.last) / 60_000) * this.refillPerMinute,
    );
    this.last = now;
  }

  async acquire(): Promise<void> {
    for (;;) {
      this.refill();
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      const waitMs = ((1 - this.tokens) / this.refillPerMinute) * 60_000;
      await sleep(Math.min(1000, Math.max(50, waitMs)));
    }
  }
}

export interface RequestOptions {
  timeoutMs?: number;
  retries?: number;
  limiter?: RateLimiter;
  /** Цепочка прокси конкретного аккаунта/назначения. */
  proxyChain?: Array<string | null>;
}

export interface RequestResult {
  status: number;
  headers: Headers;
  text: string;
}

import { fetchWithProxy } from '../proxy';

export async function request(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string | URLSearchParams } = {},
  opts: RequestOptions = {},
): Promise<RequestResult> {
  const { timeoutMs = 15_000, retries = 2, limiter, proxyChain = [] } = opts;
  let attempt = 0;

  for (;;) {
    if (limiter) await limiter.acquire();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchWithProxy(url, {
        method: init.method ?? 'GET',
        headers: init.headers,
        body: init.body as any,
        signal: controller.signal,
      }, proxyChain);
      const text = await res.text();

      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        attempt += 1;
        await sleep(retryDelay(res.headers, attempt));
        continue;
      }
      return { status: res.status, headers: res.headers, text };
    } catch (err) {
      if (attempt >= retries) throw err instanceof Error ? err : new Error(String(err));
      attempt += 1;
      await sleep(400 * 2 ** attempt + Math.random() * 250);
    } finally {
      clearTimeout(timer);
    }
  }
}

function retryDelay(headers: Headers, attempt: number): number {
  const retryAfter = Number(headers.get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000;

  const reset = Number(headers.get('ratelimit-reset'));
  if (Number.isFinite(reset) && reset > 0) {
    const delta = reset * 1000 - Date.now();
    if (delta > 0) return Math.min(delta, 30_000);
  }
  return 500 * 2 ** attempt;
}

export function parseJson<T = any>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
