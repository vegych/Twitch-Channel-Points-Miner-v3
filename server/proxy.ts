/**
 * Прокси-профили и маршрутизация по аккаунтам.
 *
 * HTTP/HTTPS — через undici ProxyAgent.
 * WebSocket — через HttpsProxyAgent.
 *
 * VLESS/SOCKS5 сюда не передаются напрямую: sing-box/Xray должен отдать
 * локальный HTTP-порт, например http://127.0.0.1:1081.
 */

import { Agent, ProxyAgent, fetch as undiciFetch, setGlobalDispatcher } from 'undici';
import { HttpsProxyAgent } from 'https-proxy-agent';
import net from 'node:net';
import { log } from './bus';

export interface ProxyProfile {
  id: string;
  name?: string;
  url: string;
  enabled?: boolean;
}

export type ProxyPurpose = 'twitch' | 'ai' | 'telegram';

export interface ProxyBinding {
  profileId?: string;
  fallbackIds?: string[];
  scopes?: Partial<Record<ProxyPurpose, boolean>>;
}

export interface ProxyState {
  enabled: boolean;
  url: string | null;
  error?: string;
}

// Глобальный прокси остаётся запасным вариантом для запросов без привязки.
let globalWsAgent: HttpsProxyAgent<string> | null = null;
const httpAgents = new Map<string, ProxyAgent>();
const directAgent = new Agent();
const wsFailureUntil = new Map<string, number>();

function normalizeProxy(raw: unknown): string | null {
  const value = String(raw ?? '').trim();
  if (!value) return null;

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`;
  const url = new URL(withScheme);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Поддерживается только HTTP/HTTPS-прокси (http:// или https://)');
  }
  if (!url.hostname) throw new Error('В прокси не указан хост');
  return withScheme;
}

function maskProxy(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password) parsed.password = '***';
    return parsed.toString();
  } catch {
    return 'proxy';
  }
}

/** Глобальный прокси (settings → proxy). */
export function applyProxy(raw: unknown): ProxyState {
  try {
    const url = normalizeProxy(raw);
    if (!url) {
      setGlobalDispatcher(directAgent);
      globalWsAgent = null;
      return { enabled: false, url: null };
    }

    const agent = agentFor(url);
    setGlobalDispatcher(agent);
    globalWsAgent = new HttpsProxyAgent(url);
    return { enabled: true, url };
  } catch (err) {
    setGlobalDispatcher(directAgent);
    globalWsAgent = null;
    const error = err instanceof Error ? err.message : String(err);
    log('error', `🌐 Прокси не применён: ${error}. Работаем напрямую.`, { category: 'SYSTEM' });
    return { enabled: false, url: null, error };
  }
}

function agentFor(url: string): ProxyAgent {
  const cached = httpAgents.get(url);
  if (cached) return cached;
  const agent = new ProxyAgent(url);
  httpAgents.set(url, agent);
  return agent;
}

/**
 * Цепочка для аккаунта/назначения.
 * [] — нет привязки, используется глобальный прокси.
 * [null] — явно напрямую.
 * [url..., null] — прокси по порядку, затем прямое подключение.
 */
export function buildProxyChain(
  profiles: ProxyProfile[] | undefined,
  binding: ProxyBinding | undefined,
  purpose: ProxyPurpose,
): Array<string | null> {
  if (!binding || (!binding.profileId && !(binding.fallbackIds ?? []).length)) return [];
  if (binding.scopes && binding.scopes[purpose] === false) return [null];

  const byId = new Map((profiles ?? []).map((profile) => [profile.id, profile]));
  const ids = [binding.profileId, ...(binding.fallbackIds ?? [])].filter(
    (id): id is string => Boolean(id),
  );

  const urls: string[] = [];
  for (const id of ids) {
    const profile = byId.get(id);
    if (!profile || profile.enabled === false) continue;
    try {
      const url = normalizeProxy(profile.url);
      if (url && !urls.includes(url) && (wsFailureUntil.get(url) ?? 0) <= Date.now()) urls.push(url);
    } catch {
      // Невалидный профиль пропускаем, пробуем следующий.
    }
  }

  // Все прокси недавно падали — сразу прямое подключение, без повторных
  // задержек. Через минуту запись об ошибке истечёт и прокси снова попробуем.
  if (urls.length === 0) return [null];

  return [...urls, null];
}

/**
 * Любой включённый профиль для служебных запросов (проверка обновлений).
 * [] — профилей нет, используется глобальный прокси или прямое подключение.
 */
export function anyProxyChain(config: any): Array<string | null> {
  const profiles = Array.isArray(config?.proxies) ? config.proxies : [];
  for (const profile of profiles) {
    if (!profile || profile.enabled === false) continue;
    try {
      const url = normalizeProxy(profile.url);
      if (url) return [url, null];
    } catch {
      // невалидный профиль пропускаем
    }
  }
  return [];
}

/** Первая привязка Telegram среди аккаунтов (у бота один общий прокси). */export function telegramProxyChain(config: any): Array<string | null> {
  const accounts = Array.isArray(config?.accounts) ? config.accounts : [];
  for (const account of accounts) {
    const binding = account?.proxyBinding as ProxyBinding | undefined;
    // Аккаунт, у которого Telegram явно выключен из прокси, не должен
    // перекрывать привязку другого аккаунта.
    if (!binding || binding.scopes?.telegram === false) continue;
    const chain = buildProxyChain(config?.proxies, binding, 'telegram');
    if (chain.length > 0) return chain;
  }
  return [];
}

function isProxyFailure(error: unknown): boolean {
  const anyError = error as any;
  const code = String(anyError?.cause?.code ?? anyError?.code ?? '');
  const message = String(anyError?.cause?.message ?? anyError?.message ?? '');
  return /ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|UND_ERR_(CONNECT_TIMEOUT|SOCKET|CLOSED|HEADERS_TIMEOUT)|proxy/i.test(
    `${code} ${message}`,
  );
}

/** fetch с последовательным перебором прокси и прямым резервом. */
export async function fetchWithProxy(
  input: string | URL | Request,
  init: RequestInit,
  chain: Array<string | null>,
): Promise<Response> {
  // Пустая цепочка — глобальный прокси/прямое подключение.
  if (chain.length === 0) return (undiciFetch as any)(input, init);

  let lastError: unknown = null;
  for (const proxyUrl of chain) {
    try {
      const response = await (undiciFetch as any)(input, {
        ...init,
        dispatcher: proxyUrl ? agentFor(proxyUrl) : directAgent,
      });

      // 407 — прокси не пустил; пробуем следующий.
      if (proxyUrl && response.status === 407) {
        await response.body?.cancel().catch(() => undefined);
        lastError = new Error(`Proxy 407 ${maskProxy(proxyUrl)}`);
        wsFailureUntil.set(proxyUrl, Date.now() + 60_000);
        log('warn', `🌐 Прокси ${maskProxy(proxyUrl)} отклонил авторизацию — пробую следующий`, {
          category: 'SYSTEM',
        });
        continue;
      }

      if (proxyUrl) wsFailureUntil.delete(proxyUrl);
      return response as Response;
    } catch (err) {
      lastError = err;
      if (proxyUrl && isProxyFailure(err)) {
        wsFailureUntil.set(proxyUrl, Date.now() + 60_000);
        log('warn', `🌐 Прокси ${maskProxy(proxyUrl)} недоступен — пробую следующий`, {
          category: 'SYSTEM',
        });
        continue;
      }
      // Ошибка не прокси (например, отменённый запрос) — не подменяем маршрут.
      throw err;
    }
  }

  throw lastError ?? new Error('Все прокси недоступны');
}

function tcpReachable(host: string, port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

/** Агент для WebSocket: первый живой прокси, иначе прямое подключение. */
export async function pickWsAgent(
  chain: Array<string | null>,
): Promise<HttpsProxyAgent<string> | null> {
  if (chain.length === 0) return globalWsAgent;

  for (const proxyUrl of chain) {
    if (!proxyUrl) return null; // прямое подключение — последний кандидат
    const failedUntil = wsFailureUntil.get(proxyUrl) ?? 0;
    if (failedUntil > Date.now()) continue;

    try {
      const parsed = new URL(proxyUrl);
      const port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
      if (!(await tcpReachable(parsed.hostname, port))) {
        wsFailureUntil.set(proxyUrl, Date.now() + 60_000);
        continue;
      }
      return new HttpsProxyAgent(proxyUrl);
    } catch {
      wsFailureUntil.set(proxyUrl, Date.now() + 60_000);
    }
  }

  return null;
}
