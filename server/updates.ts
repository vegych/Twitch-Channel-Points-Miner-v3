/**
 * Проверка новых релизов на GitHub.
 *
 * Сравниваем установленную версию с последним стабильным релизом.
 * Уведомление отправляется один раз на версию: отметка хранится в
 * updates.json, поэтому перезапуск панели не приводит к повторному спаму.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { log } from './bus';
import { fetchWithProxy } from './proxy';

const REPO = 'vegych/Twitch-Channel-Points-Miner-v3';
const RELEASES_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface UpdateInfo {
  current: string;
  latest: string | null;
  url: string | null;
  name: string | null;
  publishedAt: string | null;
  available: boolean;
  checkedAt: number;
  error?: string;
}

interface PersistedState {
  lastNotified?: string;
  latest?: string | null;
  url?: string | null;
  name?: string | null;
  publishedAt?: string | null;
  checkedAt?: number;
  /** Версия, файлы которой уже заменены кнопкой Telegram и ждут перезапуска. */
  pendingRestartTag?: string;
}

let state: UpdateInfo = {
  current: '0.0.0',
  latest: null,
  url: null,
  name: null,
  publishedAt: null,
  available: false,
  checkedAt: 0,
};

/** Версия приложения: package.json рядом с данными или APP_VERSION. */
export function readAppVersion(root: string): string {
  const override = String(process.env.APP_VERSION ?? '').trim();
  if (override) return override.replace(/^v/i, '');

  try {
    const raw = readFileSync(path.join(root, 'package.json'), 'utf8');
    const version = String((JSON.parse(raw) as { version?: unknown }).version ?? '').trim();
    if (version) return version.replace(/^v/i, '');
  } catch {
    // package.json может отсутствовать в старой сборке
  }
  return '0.0.0';
}

function parseVersion(value: string): [number, number, number] {
  const parts = value
    .replace(/^v/i, '')
    .split(/[.+-]/)
    .slice(0, 3)
    .map((part) => Number.parseInt(part, 10));
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

export function isNewerVersion(latest: string, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

const isNewer = isNewerVersion;

function stateFile(root: string): string {
  return path.join(root, 'updates.json');
}

function readPersisted(root: string): PersistedState {
  try {
    return JSON.parse(readFileSync(stateFile(root), 'utf8')) as PersistedState;
  } catch {
    return {};
  }
}

function writePersisted(root: string, value: PersistedState): void {
  try {
    writeFileSync(stateFile(root), `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  } catch {
    // updates.json не критичен: уведомление просто повторится
  }
}

/** Помечаем версию как установленную кнопкой: после перезапуска подтвердим в лог. */
export function markPendingRestart(root: string, tag: string): void {
  const persisted = readPersisted(root);
  writePersisted(root, {
    ...persisted,
    lastNotified: tag,
    pendingRestartTag: tag,
  });
}

async function fetchLatestRelease(chain: Array<string | null> = []): Promise<{
  tag: string;
  url: string;
  name: string | null;
  publishedAt: string | null;
}> {
  const init: RequestInit = {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'TCPM-v3',
    },
    signal: AbortSignal.timeout(20_000),
  };

  let res: Response;
  try {
    res = await fetchWithProxy(RELEASES_URL, init, chain);
  } catch (err) {
    // Прокси мог быть недоступен — одна повторная попытка напрямую.
    res = await fetchWithProxy(RELEASES_URL, init, [null]);
  }

  if (!res.ok) throw new Error(`GitHub ${res.status}`);

  const data = (await res.json()) as {
    tag_name?: string;
    html_url?: string;
    name?: string;
    published_at?: string;
    draft?: boolean;
    prerelease?: boolean;
  };
  if (data.draft || data.prerelease || !data.tag_name) {
    throw new Error('последний релиз не стабильный');
  }

  return {
    tag: data.tag_name.replace(/^v/i, ''),
    url: data.html_url ?? `https://github.com/${REPO}/releases/latest`,
    name: data.name ?? null,
    publishedAt: data.published_at ?? null,
  };
}

/**
 * Одна проверка. Возвращает состояние и, если появилась новая версия,
 * пишет строку в лог (она же уходит в Telegram).
 */
export async function checkForUpdates(
  root: string,
  proxyChain?: () => Array<string | null>,
): Promise<UpdateInfo> {
  const current = readAppVersion(root);
  let persisted = readPersisted(root);
  const checkedAt = Date.now();
  const chain = proxyChain?.() ?? [];

  // Подтверждение обновления, установленного кнопкой в Telegram.
  if (persisted.pendingRestartTag && !isNewer(persisted.pendingRestartTag, current)) {
    const installedTag = persisted.pendingRestartTag;
    log('success', `✅ Обновление до v${installedTag} установлено`, {
      category: 'SYSTEM',
      updateInstalled: installedTag,
    });
    persisted = { ...persisted, pendingRestartTag: undefined };
    writePersisted(root, persisted);
  }

  try {
    const release = await fetchLatestRelease(chain);
    const available = isNewer(release.tag, current);
    state = {
      current,
      latest: release.tag,
      url: release.url,
      name: release.name,
      publishedAt: release.publishedAt,
      available,
      checkedAt,
    };

    if (available && persisted.lastNotified !== release.tag) {
      log(
        'success',
        `🔔 Доступно обновление v${release.tag} (установлена v${current}): ${release.url}`,
        { category: 'SYSTEM', updateAvailable: release.tag, updateUrl: release.url },
      );
      writePersisted(root, {
        lastNotified: release.tag,
        latest: release.tag,
        url: release.url,
        name: release.name,
        publishedAt: release.publishedAt,
        checkedAt,
      });
    } else {
      // Отметку lastNotified не трогаем: если она уже равна latest,
      // повторно уведомлять не нужно.
      writePersisted(root, {
        ...persisted,
        latest: release.tag,
        url: release.url,
        name: release.name,
        publishedAt: release.publishedAt,
        checkedAt,
      });
    }
  } catch (err) {
    state = {
      current,
      latest: persisted.latest ?? null,
      url: persisted.url ?? null,
      name: persisted.name ?? null,
      publishedAt: persisted.publishedAt ?? null,
      available: persisted.latest ? isNewer(persisted.latest, current) : false,
      checkedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  return state;
}

export function getUpdateInfo(): UpdateInfo {
  return state;
}

/** Проверка сразу после старта и затем каждые 6 часов. */
export function startUpdateChecks(
  root: string,
  proxyChain?: () => Array<string | null>,
): void {
  const run = () => {
    void checkForUpdates(root, proxyChain).catch(() => undefined);
  };

  // Не задерживаем старт панели сетевым запросом.
  const first = setTimeout(run, 10_000);
  first.unref?.();
  const timer = setInterval(run, CHECK_INTERVAL_MS);
  timer.unref?.();
}
