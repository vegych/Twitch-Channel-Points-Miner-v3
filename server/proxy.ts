/**
 * Глобальный исходящий прокси для Twitch, ИИ и Telegram.
 *
 * Поддерживаются HTTP/HTTPS-прокси (в том числе с логином/паролем):
 *   http://user:pass@host:8080
 *   https://host:443
 *
 * SOCKS/VLESS сюда не подходят напрямую: VLESS-ноду нужно поднять через
 * sing-box/Xray и отдать локальный HTTP-порт (mixed inbound).
 *
 * fetch заменяется на undici-fetch, потому что глобальный fetch Node
 * не принимает dispatcher и прокси иначе не применить.
 */

import { Agent, ProxyAgent, fetch as undiciFetch, setGlobalDispatcher } from 'undici';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { log } from './bus';

// Все fetch() в проекте начинают ходить через undici, которому можно
// подсунуть ProxyAgent. Без прокси поведение остаётся прямым.
globalThis.fetch = undiciFetch as unknown as typeof fetch;

let wsAgent: HttpsProxyAgent<string> | null = null;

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

export interface ProxyState {
  enabled: boolean;
  url: string | null;
  error?: string;
}

/** Применить прокси при старте. Пустое значение — прямое подключение. */
export function applyProxy(raw: unknown): ProxyState {
  try {
    const url = normalizeProxy(raw);
    if (!url) {
      setGlobalDispatcher(new Agent());
      wsAgent = null;
      return { enabled: false, url: null };
    }

    setGlobalDispatcher(new ProxyAgent(url));
    wsAgent = new HttpsProxyAgent(url);
    return { enabled: true, url };
  } catch (err) {
    setGlobalDispatcher(new Agent());
    wsAgent = null;
    const error = err instanceof Error ? err.message : String(err);
    log('error', `🌐 Прокси не применён: ${error}. Работаем напрямую.`, { category: 'SYSTEM' });
    return { enabled: false, url: null, error };
  }
}

/** Агент для WebSocket (PubSub, IRC) через тот же прокси. */
export function wsProxyAgent(): HttpsProxyAgent<string> | null {
  return wsAgent;
}
