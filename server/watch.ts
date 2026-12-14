/**
 * Эмуляция просмотра (watch-time).
 *
 * PubSub сам по себе баллы не начисляет: он только сообщает о событиях.
 * Чтобы Twitch считал аккаунт зрителем, нужно повторить цепочку плеера,
 * как это делает TCPM:
 *
 *   1. PlaybackAccessToken (GQL) → signature + value
 *   2. usher.ttvnw.net/api/channel/hls/<login>.m3u8 → список качеств
 *   3. плейлист самого низкого качества → URL сегмента
 *   4. HEAD сегмента (запрос «плеер скачал кусок видео»)
 *   5. POST на spade.twitch.tv/track с событием minute-watched
 *
 * Twitch считает не более 2 каналов одновременно — это ограничение соблюдаем.
 */

import { request } from './twitch/http';
import type { TwitchGql } from './twitch/gql';

const SPADE_URL = process.env.SPADE_URL || 'https://spade.twitch.tv/track';
const USER_AGENT =
  process.env.WATCH_USER_AGENT ||
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0';

const TOKEN_TTL_MS = 60_000;
/** Сколько сегментов «запрашивать» за один тик (в плейлисте Twitch их ~15). */
const MAX_CHUNKS = 20;

interface StreamSession {
  streamId: string;
  variantUrl: string;
}

export interface WatchTarget {
  login: string;
  channelId: string;
  streamId: string;
  game: string | null;
  gameId: string | null;
}

export interface WatchResult {
  ok: boolean;
  reason?: string;
  /** Просмотр засчитан по HLS, но spade-событие не отправилось. */
  warning?: string;
}

export class WatchService {
  private tokens = new Map<string, { signature: string; value: string; at: number }>();
  /** Активная сессия плеера на канал: streamId → URL медиаплейлиста.
   *  Twitch копит минуты дропса в рамках одной сессии, поэтому не
   *  пересоздаём её каждый тик (как TwitchDropsMiner). */
  private sessions = new Map<string, StreamSession>();

  constructor(
    private readonly gql: TwitchGql,
    private readonly userId: string,
    private readonly proxyChain?: () => Array<string | null>,
  ) {}

  async watch(target: WatchTarget): Promise<WatchResult> {
    const key = target.login.toLowerCase();
    let variantText = '';

    // Плейлист сегментов обновляем каждый тик, но URL сессии переиспользуем.
    // Если Twitch вернул 403/404 (сессия/подпись истекли) — пересоздаём её.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let session: StreamSession | null | undefined = this.sessions.get(key);
      if (!session || session.streamId !== target.streamId) {
        session = await this.resolveVariantUrl(target);
        if (!session) return { ok: false, reason: 'Twitch не выдал playback token' };
        this.sessions.set(key, session);
      }

      const variant = await request(
        session.variantUrl,
        { headers: { 'User-Agent': USER_AGENT } },
        { timeoutMs: 20_000, retries: 0, proxyChain: this.proxyChain?.() },
      );
      if (variant.status === 200) {
        variantText = variant.text;
        break;
      }

      this.sessions.delete(key);
      if (attempt === 1) return { ok: false, reason: `variant ${variant.status}` };
    }

    // Прогресс дропсов Twitch считает по запросам HLS-чанков, а не по spade:
    // HEAD по всем сегментам плейлиста (без скачивания трафика).
    const segments = playlistUrls(variantText).slice(-MAX_CHUNKS);
    if (segments.length === 0) return { ok: false, reason: 'в варианте нет сегментов' };

    // Один исчезнувший сегмент (404 на краю live-edge) не должен отменять
    // весь просмотр: Twitch всё равно засчитывает остальные запросы.
    let okSegments = 0;
    let lastSegmentError = '';

    for (const segmentUrl of segments) {
      try {
        const segment = await request(
          segmentUrl,
          { method: 'HEAD', headers: { 'User-Agent': USER_AGENT } },
          { timeoutMs: 15_000, retries: 0, proxyChain: this.proxyChain?.() },
        );
        if (segment.status === 200 || segment.status === 206) {
          okSegments += 1;
        } else {
          lastSegmentError = `segment ${segment.status}`;
        }
      } catch (err) {
        lastSegmentError = `segment: ${(err as Error).message}`;
      }
    }

    if (okSegments === 0) {
      // Все сегменты отвалились — сессия/плейлист устарели, пересоздадим.
      this.sessions.delete(key);
      return { ok: false, reason: lastSegmentError || 'ни один сегмент не ответил' };
    }

    const payload = [
      {
        event: 'minute-watched',
        properties: {
          channel_id: target.channelId,
          broadcast_id: target.streamId,
          player: 'site',
          user_id: this.userId,
          live: true,
          is_live: true,
          logged_in: true,
          hidden: false,
          muted: false,
          minutes_logged: 1,
          client_time: new Date().toISOString(),
          channel: target.login,
          game: target.game ?? '',
          game_id: target.gameId ?? '',
        },
      },
    ];

    // TCPM отправляет событие не сырым JSON, а base64 в form-data:
    //   data = base64(json)
    // Иначе Twitch отвечает 204, но событие не учитывает.
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
    const body = new URLSearchParams({ data: encoded }).toString();

    const spade = await request(
      SPADE_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': USER_AGENT,
        },
        body,
      },
      { timeoutMs: 15_000, retries: 0, proxyChain: this.proxyChain?.() },
    ).catch((err: any) => {
      // Здесь чаще всего не баг, а сеть: DPI/провайдер рвёт TLS до spade.
      const code = err?.cause?.code ?? err?.code ?? err?.message ?? 'unknown';
      return { status: 0, headers: new Headers(), text: String(code) };
    });

    if (spade.status === 0) {
      // HLS-сегменты уже запрошены: Twitch засчитывает просмотр и дропсы
      // по ним. spade — телеметрия; если провайдер режет AWS/spade, не
      // валим весь просмотр, а продолжаем с предупреждением.
      return { ok: true, warning: `spade недоступен (${spade.text}) — смотрю по HLS` };
    }

    // Twitch отвечает 204 No Content, когда событие принято.
    if (spade.status !== 204 && spade.status !== 200) {
      return { ok: true, warning: `spade ${spade.status} — смотрю по HLS` };
    }
    return { ok: true };
  }

  /** Один раз на стрим: playback token → master playlist → URL медиаплейлиста. */
  private async resolveVariantUrl(target: WatchTarget): Promise<StreamSession | null> {
    const token = await this.playbackToken(target.login);
    if (!token) return null;

    const usherUrl =
      `https://usher.ttvnw.net/api/channel/hls/${encodeURIComponent(target.login)}.m3u8` +
      `?sig=${encodeURIComponent(token.signature)}&token=${encodeURIComponent(token.value)}` +
      `&allow_source=true&allow_audio_only=true&fast_bread=true`;

    const qualities = await request(usherUrl, { headers: { 'User-Agent': USER_AGENT } }, { timeoutMs: 20_000, proxyChain: this.proxyChain?.() });
    if (qualities.status !== 200) return null;

    // Последний URL в master-плейлисте — самое низкое качество (так делает и TCPM).
    const variantUrl = lastUrl(qualities.text);
    if (!variantUrl) return null;

    return { streamId: target.streamId, variantUrl };
  }

  private async playbackToken(login: string): Promise<{ signature: string; value: string } | null> {
    const cached = this.tokens.get(login);
    if (cached && Date.now() - cached.at < TOKEN_TTL_MS) {
      return { signature: cached.signature, value: cached.value };
    }

    const token = await this.gql.fetchPlaybackToken(login).catch(() => null);
    if (!token) return null;

    this.tokens.set(login, { ...token, at: Date.now() });
    return token;
  }
}

/** Последний URL в m3u8: у Twitch это самое низкое качество / свежий сегмент. */
function lastUrl(playlist: string): string | null {
  const urls = playlistUrls(playlist);
  return urls.length > 0 ? urls[urls.length - 1] : null;
}

/** Все URL из плейлиста (без комментариев #EXT...). */
function playlistUrls(playlist: string): string[] {
  return playlist
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('http'));
}
