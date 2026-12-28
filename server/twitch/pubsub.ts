/**
 * Twitch PubSub — единственный «честный» источник событий:
 *  - community-points-user-v1.<user_id>  → claim-available (сундук), points-earned;
 *  - predictions-channel-v1.<channel_id> → event-created / event-updated / event-resolved.
 *
 * Никаких таймеров «раз в 15-30 секунд»: события приходят только тогда,
 * когда Twitch их реально отправил.
 */

import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { pickWsAgent } from '../proxy';
import { PUBSUB_URL } from './constants';

const PING_INTERVAL_MS = 4 * 60 * 1000;
const MIN_LISTEN_GAP_MS = 3_000; // Twitch: не более 20 LISTEN в минуту

export interface ClaimAvailable {
  channelId: string;
  claimId: string;
  points: number | null;
}

export interface PointsEarned {
  channelId: string;
  balance: number;
  points: number;
  reasonCode: string | null;
}

export interface PredictionOutcome {
  id: string;
  title: string;
  color: string | null;
  points: number;
  users: number;
  /** Максимальная ставка среди топ-предикторов (нужна для stealth_mode). */
  topPoints: number;
}

export interface PredictionEvent {
  id: string;
  channelId: string;
  title: string;
  status: 'ACTIVE' | 'LOCKED' | 'RESOLVED' | 'CANCELED' | string;
  outcomes: PredictionOutcome[];
  windowSeconds: number;
  createdAt: string | null;
  lockedAt: string | null;
  endedAt: string | null;
  winningOutcomeId: string | null;
}

export interface PubSubLogMeta {
  connectionProblem?: boolean;
  service?: string;
}

export interface PubSubOptions {
  /** Токен для приватных топиков. Без префикса "oauth:". */
  authToken?: () => Promise<string | null>;
  onLog?: (level: 'info' | 'warn' | 'error' | 'success', message: string, meta?: PubSubLogMeta) => void;
  /** Логировать незнакомые топики/типы — чтобы поймать новые фичи Twitch. */
  debugUnknown?: boolean;
  /** Прокси-цепочка аккаунта для WebSocket. */
  getProxyChain?: () => Array<string | null>;
}

export class TwitchPubSub extends EventEmitter {
  private socket: WebSocket | null = null;
  private topics = new Set<string>();
  private pingTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private attempts = 0;
  private closed = false;
  private lastListenAt = 0;
  /** Когда соединение пропало (для эскалации алертов при долгом простое). */
  private disconnectedAt = 0;
  private alertLevel = 0;

  constructor(private readonly options: PubSubOptions = {}) {
    super();
  }

  get state(): 'idle' | 'connecting' | 'connected' | 'reconnecting' {
    if (this.closed) return 'idle';
    if (!this.socket) return 'idle';
    if (this.socket.readyState === WebSocket.OPEN) return 'connected';
    return this.socket.readyState === WebSocket.CONNECTING ? 'connecting' : 'reconnecting';
  }

  connect(): void {
    if (this.socket || this.closed) return;
    void this.openSocket();
  }

  private async openSocket(): Promise<void> {
    const agent = await pickWsAgent(this.options.getProxyChain?.() ?? []);
    if (this.socket || this.closed) return;

    const socket = new WebSocket(PUBSUB_URL, agent ? { agent } : undefined);
    this.socket = socket;

    socket.on('open', async () => {
      this.attempts = 0;
      if (this.disconnectedAt) {
        const downMinutes = Math.round((Date.now() - this.disconnectedAt) / 60_000);
        if (downMinutes >= 2) this.log('success', `PubSub снова на связи (простой ~${downMinutes} мин)`);
        this.disconnectedAt = 0;
        this.alertLevel = 0;
      }
      this.emit('state', 'connected');
      this.startPing();
      await this.sendListen([...this.topics]);
    });

    socket.on('message', (raw) => this.handleMessage(raw.toString()));

    socket.on('close', () => {
      this.stopPing();
      this.socket = null;
      if (!this.disconnectedAt) this.disconnectedAt = Date.now();
      this.emit('state', 'disconnected');
      if (!this.closed) {
        this.checkOutageEscalation();
        this.scheduleReconnect();
      }
    });

    socket.on('error', (err) => {
      this.log('warn', `PubSub socket: ${(err as Error).message}`);
    });
  }

  /** Полная замена набора топиков с минимальным числом LISTEN/UNLISTEN. */
  async setTopics(next: string[]): Promise<void> {
    const nextSet = new Set(next.filter(Boolean));
    const added = [...nextSet].filter((t) => !this.topics.has(t));
    const removed = [...this.topics].filter((t) => !nextSet.has(t));
    this.topics = nextSet;

    if (added.length) await this.sendListen(added);
    if (removed.length) await this.sendUnlisten(removed);
  }

  close(): void {
    this.closed = true;
    this.stopPing();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.socket?.close();
    this.socket = null;
  }

  /** Переподключение с новым прокси (настройки аккаунта изменились). */
  reconnect(): void {
    if (this.closed) return;
    this.stopPing();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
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

  // --------------------------------------------------------------- internals

  private async sendListen(topics: string[]): Promise<void> {
    if (!topics.length || this.socket?.readyState !== WebSocket.OPEN) return;

    const wait = Math.max(0, MIN_LISTEN_GAP_MS - (Date.now() - this.lastListenAt));
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    this.lastListenAt = Date.now();

    const token = await this.options.authToken?.().catch(() => null);
    const data: Record<string, unknown> = { topics };
    if (token) data.auth_token = token.replace(/^oauth:/i, '');

    this.socket?.send(JSON.stringify({ type: 'LISTEN', nonce: randomUUID(), data }));
  }

  private async sendUnlisten(topics: string[]): Promise<void> {
    if (!topics.length || this.socket?.readyState !== WebSocket.OPEN) return;
    this.socket.send(
      JSON.stringify({
        type: 'UNLISTEN',
        nonce: randomUUID(),
        data: { topics },
      }),
    );
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify({ type: 'PING' }));
      }
    }, PING_INTERVAL_MS);
  }

  private stopPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  /**
   * Переподключение с экспоненциальным backoff (1 с → 5 мин) и разбросом,
   * чтобы после сбоя сети не долбить Twitch всем аккаунтом одновременно.
   */
  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    const exponent = Math.min(this.attempts, 9);
    const delay = Math.min(5 * 60_000, 1000 * 2 ** exponent) + Math.random() * 1000;
    this.attempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closed) return;
      this.checkOutageEscalation();
      this.connect();
    }, delay);
    this.reconnectTimer.unref?.();
  }

  /** Эскалация алертов, если PubSub не поднимается 5 / 15 минут подряд. */
  private checkOutageEscalation(): void {
    if (!this.disconnectedAt || this.closed) return;
    const downMs = Date.now() - this.disconnectedAt;
    const minutes = Math.round(downMs / 60_000);
    const level = downMs >= 15 * 60_000 ? 2 : downMs >= 5 * 60_000 ? 1 : 0;
    if (level <= this.alertLevel) return;
    this.alertLevel = level;

    if (level === 1) {
      this.log(
        'warn',
        `⚠️ PubSub не подключён уже ${minutes} мин — переподключаюсь с backoff (до 5 мин)`,
        { connectionProblem: true, service: 'PubSub' },
      );
    } else {
      this.log(
        'error',
        `⚠️ PubSub недоступен ${minutes} мин — проверьте сеть/прокси аккаунта`,
        { connectionProblem: true, service: 'PubSub' },
      );
    }
  }

  private handleMessage(raw: string): void {
    let message: any;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }

    switch (message.type) {
      case 'PONG':
        return;
      case 'RECONNECT':
        this.log('info', 'PubSub: Twitch просит переподключиться');
        this.socket?.close();
        return;
      case 'MESSAGE':
        break;
      default:
        return;
    }

    const topic = String(message.data?.topic ?? '');
    let payload: any;
    try {
      payload = JSON.parse(message.data?.message ?? '{}');
    } catch {
      return;
    }

    if (topic.startsWith('community-points-user-v1.')) {
      this.handlePoints(payload);
    } else if (topic.startsWith('predictions-channel-v1.')) {
      this.handlePrediction(payload);
    } else if (topic.startsWith('video-playback-by-id.')) {
      this.handlePlayback(topic, payload);
    } else if (topic.startsWith('raid.')) {
      this.handleRaidPayload(topic, payload);
    } else if (this.options.debugUnknown) {
      // Новые фичи Twitch (например, Legendary Emotes) приходят в новых топиках.
      // Пишем сырой payload, чтобы потом добавить обработку.
      this.log('info', `[pubsub?] ${topic} :: ${JSON.stringify(payload).slice(0, 400)}`);
    }
  }

  /** raid_update_v2: стример уходит в рейд — за вход дают баллы. */
  private handleRaidPayload(topic: string, payload: any): void {
    if (payload.type !== 'raid_update_v2' || !payload.raid?.id) return;

    this.emit('raid', {
      channelId: topic.split('.').pop() ?? '',
      raidId: String(payload.raid.id),
      targetLogin: String(payload.raid.target_login ?? ''),
      targetDisplayName: String(payload.raid.target_display_name ?? payload.raid.target_login ?? ''),
    });
  }

  /** stream-up / stream-down: мгновенный онлайн-статус, без опроса. */
  private handlePlayback(topic: string, payload: any): void {
    const channelId = topic.split('.').pop() ?? '';
    if (!channelId) return;

    if (payload.type === 'stream-up') this.emit('stream-up', { channelId });
    else if (payload.type === 'stream-down') this.emit('stream-down', { channelId });
    else if (payload.type === 'viewcount') {
      this.emit('viewcount', { channelId, viewers: Number(payload.data?.viewers ?? 0) });
    }
  }

  private handlePoints(payload: any): void {
    if (payload.type === 'claim-available') {
      const claim = payload.data?.claim ?? {};
      this.emit('claim-available', {
        channelId: String(claim.channel_id ?? ''),
        claimId: String(claim.id ?? ''),
        points: typeof claim.points === 'number' ? claim.points : null,
      } satisfies ClaimAvailable);
      return;
    }

    if (payload.type === 'points-earned') {
      // В PubSub баланс лежит вложенным объектом: data.balance.balance.
      const balance =
        typeof payload.data?.balance === 'number'
          ? payload.data.balance
          : Number(payload.data?.balance?.balance ?? 0);

      this.emit('points-earned', {
        channelId: String(payload.data?.channel_id ?? ''),
        balance,
        points: Number(payload.data?.point_gain?.total_points ?? 0),
        reasonCode: payload.data?.point_gain?.reason_code ?? null,
      } satisfies PointsEarned);
      return;
    }

    // Новые типы событий (например, сундук Legendary Emotes) — в отладке видно сырьё.
    if (this.options.debugUnknown) {
      this.log('info', `[points?] ${payload.type} :: ${JSON.stringify(payload).slice(0, 400)}`);
    }
  }

  private handlePrediction(payload: any): void {
    const event = payload?.data?.event;
    if (!event?.id) return;
    const mapped = mapPrediction(event);
    if (!mapped) return;
    this.emit('prediction', String(payload.type ?? 'unknown'), mapped);
  }

  private log(level: 'info' | 'warn' | 'error' | 'success', message: string, meta?: PubSubLogMeta): void {
    this.options.onLog?.(level, message, meta);
  }
}

export function mapPrediction(event: any): PredictionEvent | null {
  if (!event?.id) return null;
  return {
    id: String(event.id),
    channelId: String(event.channel_id ?? event.channelId ?? ''),
    title: String(event.title ?? ''),
    status: String(event.status ?? 'ACTIVE'),
    outcomes: Array.isArray(event.outcomes)
      ? event.outcomes.map((outcome: any) => {
          const predictors = Array.isArray(outcome.top_predictors) ? outcome.top_predictors : [];
          const topPoints = predictors.reduce(
            (max: number, predictor: any) => Math.max(max, Number(predictor?.points ?? 0)),
            0,
          );

          return {
            id: String(outcome.id),
            title: String(outcome.title ?? ''),
            color: outcome.color ?? null,
            points: Number(outcome.total_points ?? outcome.points ?? 0),
            users: Number(outcome.total_users ?? outcome.users ?? 0),
            topPoints,
          };
        })
      : [],
    windowSeconds: Number(event.prediction_window_seconds ?? 0),
    createdAt: event.created_at ?? null,
    lockedAt: event.locked_at ?? null,
    endedAt: event.ended_at ?? null,
    winningOutcomeId: event.winning_outcome_id ?? null,
  };
}

export const predictionTopic = (channelId: string) => `predictions-channel-v1.${channelId}`;
export const pointsTopic = (userId: string) => `community-points-user-v1.${userId}`;
export const playbackTopic = (channelId: string) => `video-playback-by-id.${channelId}`;
export const raidTopic = (channelId: string) => `raid.${channelId}`;
