/**
 * Шина событий для панели + история логов.
 *
 * Правило: в лог попадает только то, что реально произошло на Twitch
 * (claim-available → ClaimCommunityPoints, prediction → MakePrediction,
 * points-earned → points). Никаких таймеров, которые «рисуют» события.
 */

import { EventEmitter } from 'node:events';
import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';

export type LogLevel = 'info' | 'warn' | 'error' | 'success';

export interface PanelEvent {
  type: 'log' | 'claim' | 'points' | 'prediction' | 'bet' | 'state' | 'status';
  at: string;
  level?: LogLevel;
  message?: string;
  [key: string]: unknown;
}

const HISTORY_LIMIT = 300;

export const bus = new EventEmitter();
export const history: PanelEvent[] = [];

let historyFile: string | null = null;
let writeTimer: NodeJS.Timeout | null = null;

/**
 * Логи переживают перезапуск сервера: история пишется в logs.json
 * и подгружается обратно при старте.
 */
export function initHistory(file: string): void {
  historyFile = file;

  try {
    const raw = readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) history.push(...parsed.slice(-HISTORY_LIMIT));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn(`[history] не удалось прочитать ${file}: ${(err as Error).message}`);
    }
  }
}

function scheduleHistoryWrite(): void {
  if (!historyFile || writeTimer) return;

  writeTimer = setTimeout(() => {
    writeTimer = null;
    const file = historyFile as string;
    const payload = JSON.stringify(history.slice(-HISTORY_LIMIT));

    void (async () => {
      try {
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(`${file}.tmp`, payload, 'utf8');
        await fs.rename(`${file}.tmp`, file);
      } catch {
        // историю логов не считаем критичной
      }
    })();
  }, 2000);

  writeTimer.unref?.();
}

export function emitEvent(event: Omit<PanelEvent, 'at'> & { at?: string }): PanelEvent {
  const full = { ...event, at: event.at ?? new Date().toISOString() } as PanelEvent;
  history.push(full);
  if (history.length > HISTORY_LIMIT) history.shift();
  scheduleHistoryWrite();
  bus.emit('event', full);
  return full;
}

export function log(level: LogLevel, message: string, meta: Record<string, unknown> = {}): void {
  emitEvent({ type: 'log', level, message, ...meta });
  const prefix = level === 'error' ? '✖' : level === 'warn' ? '⚠' : level === 'success' ? '✔' : '·';
  const line = `${prefix} ${message}`;
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}
