/**
 * Чтение публичного чата через IRC-over-WebSocket (анонимно, justinfan).
 * Нужен, чтобы ИИ видел контекст, а не только цифры тотализатора.
 */

import WebSocket from 'ws';
import { sleep } from '../twitch/http';
import { pickWsAgent } from '../proxy';

const IRC_URL = 'wss://irc-ws.chat.twitch.tv:443';
const MAX_MESSAGES = 600;
const MAX_MESSAGE_LENGTH = 300;
/** Twitch: ~20 JOIN за 10 секунд. Отправляем по 20 с паузой. */
const JOIN_CHUNK = 20;
const JOIN_PAUSE_MS = 2000;

interface ChatMessage {
  user: string;
  text: string;
  at: number;
}

export interface ChatOptions {
  /** Наш логин: по нему ищем упоминания. */
  selfLogin?: string;
  /** true — считать упоминанием и ник без @. */
  mentionWithoutAt?: boolean;
  onMention?: (mention: { channel: string; user: string; text: string }) => void;
  /** Прокси-цепочка аккаунта для WebSocket. */
  getProxyChain?: () => Array<string | null>;
  /** Диагностика переподключений IRC. */
  onLog?: (level: 'info' | 'warn' | 'error', message: string) => void;
}

const CHAT_RECONNECT_BASE_MS = 5000;
const CHAT_RECONNECT_MAX_MS = 60_000;

export class TwitchChat {
  private socket: WebSocket | null = null;
  private channels = new Set<string>();
  private buffers = new Map<string, ChatMessage[]>();
  private reconnectTimer: NodeJS.Timeout | null = null;
  private pendingJoins = new Set<string>();
  private joining = false;
  private closed = false;
  private reconnectAttempts = 0;

  constructor(private readonly options: ChatOptions = {}) {}

  connect(): void {
    if (this.socket || this.closed) return;
    void this.openSocket();
  }

  private async openSocket(): Promise<void> {
    const agent = await pickWsAgent(this.options.getProxyChain?.() ?? []);
    if (this.socket || this.closed) return;

    const socket = new WebSocket(IRC_URL, agent ? { agent } : undefined);
    this.socket = socket;

    socket.on('open', () => {
      if (this.reconnectAttempts >= 3) {
        this.options.onLog?.('info', `Чат IRC снова подключён (попыток: ${this.reconnectAttempts})`);
      }
      this.reconnectAttempts = 0;
      const nick = `justinfan${Math.floor(10000 + Math.random() * 80000)}`;
      socket.send('CAP REQ :twitch.tv/tags\r\n');
      socket.send(`NICK ${nick}\r\n`);
      for (const channel of this.channels) this.pendingJoins.add(channel);
      void this.flushJoins();
    });

    socket.on('message', (raw) => this.handleRaw(raw.toString()));

    socket.on('close', () => {
      this.socket = null;
      if (!this.closed) {
        const exponent = Math.min(this.reconnectAttempts, 4);
        const delay = Math.min(CHAT_RECONNECT_MAX_MS, CHAT_RECONNECT_BASE_MS * 2 ** exponent) + Math.random() * 500;
        this.reconnectAttempts += 1;
        if (this.reconnectAttempts === 4) {
          this.options.onLog?.('warn', 'Чат IRC не переподключается — захожу с backoff до 60 с');
        }
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.connect();
        }, delay);
        this.reconnectTimer.unref?.();
      }
    });

    socket.on('error', () => socket.close());
  }

  /** Синхронизирует набор каналов (JOIN новых, PART лишних). */
  syncChannels(channels: string[]): void {
    const next = new Set(channels.map((c) => c.toLowerCase()).filter(Boolean));
    const added = [...next].filter((c) => !this.channels.has(c));
    const removed = [...this.channels].filter((c) => !next.has(c));
    this.channels = next;

    if (this.socket?.readyState !== WebSocket.OPEN) return;

    if (added.length) {
      for (const channel of added) this.pendingJoins.add(channel);
      void this.flushJoins();
    }

    if (removed.length) {
      this.socket.send(`PART ${removed.map((c) => `#${c}`).join(',')}\r\n`);
      for (const channel of removed) this.buffers.delete(channel);
    }
  }

  private async flushJoins(): Promise<void> {
    if (this.joining) return;
    this.joining = true;

    try {
      while (this.pendingJoins.size > 0) {
        const part = [...this.pendingJoins].slice(0, JOIN_CHUNK);
        for (const channel of part) this.pendingJoins.delete(channel);

        if (this.socket?.readyState !== WebSocket.OPEN) return;
        this.socket.send(`JOIN ${part.map((c) => `#${c}`).join(',')}\r\n`);

        if (this.pendingJoins.size > 0) await sleep(JOIN_PAUSE_MS);
      }
    } finally {
      this.joining = false;
    }
  }

  recent(channel: string, limit = 60): string[] {
    return (this.buffers.get(channel.toLowerCase()) ?? []).slice(-limit).map((m) => `${m.user}: ${m.text}`);
  }

  /**
   * Чат за период: с момента открытия предикшна до текущего момента.
   * Именно это уходит в ИИ, а не «последние N сообщений».
   */
  since(channel: string, sinceMs: number, limit = 400): string[] {
    const buffer = this.buffers.get(channel.toLowerCase()) ?? [];
    return buffer
      .filter((message) => message.at >= sinceMs)
      .slice(-limit)
      .map((message) => `${message.user}: ${message.text}`);
  }

  /** Сколько сообщений в канале накопилось с указанного момента. */
  countSince(channel: string, sinceMs: number): number {
    const buffer = this.buffers.get(channel.toLowerCase()) ?? [];
    return buffer.filter((message) => message.at >= sinceMs).length;
  }

  close(): void {
    this.closed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.socket?.close();
    this.socket = null;
  }

  /** Переподключение с новым прокси (настройки аккаунта изменились). */
  reconnect(): void {
    if (this.closed) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempts = 0;
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.removeAllListeners();
      try {
        socket.terminate();
      } catch {
        // сокет уже закрыт
      }
    }
    void this.openSocket();
  }

  private handleRaw(raw: string): void {
    for (const line of raw.split('\r\n')) {
      if (!line) continue;

      if (line.startsWith('PING')) {
        this.socket?.send('PONG :tmi.twitch.tv\r\n');
        continue;
      }

      const match = /^(?:@[^ ]+ )?:(\w+)!\S+ PRIVMSG #(\w+) :(.*)$/.exec(line);
      if (!match) continue;

      const [, user, channel, rawText] = match;
      if (!user || !channel) continue;

      const text = rawText.trim().slice(0, MAX_MESSAGE_LENGTH);
      if (!text || text.startsWith('!')) continue;

      const buffer = this.buffers.get(channel) ?? [];
      buffer.push({ user, text, at: Date.now() });
      if (buffer.length > MAX_MESSAGES) buffer.splice(0, buffer.length - MAX_MESSAGES);
      this.buffers.set(channel, buffer);

      this.detectMention(channel, user, text);
    }
  }

  /** Ищем упоминание своего ника: @login или (опционально) просто login. */
  private detectMention(channel: string, user: string, text: string): void {
    const login = this.options.selfLogin?.toLowerCase();
    if (!login || !this.options.onMention) return;
    if (user.toLowerCase() === login) return;

    const escaped = login.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = this.options.mentionWithoutAt
      ? new RegExp(`(^|[^\\w])@?${escaped}([^\\w]|$)`, 'i')
      : new RegExp(`@${escaped}([^\\w]|$)`, 'i');

    if (!pattern.test(text)) return;
    this.options.onMention({ channel, user, text });
  }
}
