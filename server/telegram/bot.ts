/**
 * Telegram-бот панели: дублирует логи в чат и открывает Mini App кнопкой.
 *
 * Long polling: только исходящие запросы, входящих портов не требует.
 * Логи идут ровно теми строками, что и в панель — без перегруппировок.
 */

export interface BotHandlers {
  /** Аварийный стоп/старт: единственное, что удобнее в чате, чем в приложении. */
  pause?: () => Promise<string>;
  resume?: () => Promise<string>;
}

export interface TelegramBotOptions {
  token: string;
  /** Куда дублировать логи. Пусто — бот только отвечает на команды. */
  chatId?: string;
  /** Кому можно управлять. Пусто — всем (не рекомендуется). */
  allowedIds?: number[];
  /** HTTPS-адрес панели для кнопки web_app. */
  miniAppUrl?: string;
  /** Бот только отправляет логи: команды и Mini App удалены. */
  handlers?: BotHandlers;
  /** Фильтр событий: какие типы отправлять (читается из config.json). */
  isEventEnabled?: (event: any) => Promise<boolean>;
  /** Текущий язык (config.json → minerSettings.language). */
  getLanguage?: () => Language;
  /** Прокси-цепочка для Bot API (по привязке аккаунтов). */
  getProxyChain?: () => Array<string | null>;
  /** Самообновление сервера по кнопке «Обновить» под уведомлением о релизе. */
  onUpdate?: (
    tag: string,
  ) => Promise<{ ok: boolean; message: string; restart?: boolean }>;
  /** Вызывается после отправки сообщения об успешном обновлении. */
  restartAfterUpdate?: () => void;
}

import { t, normalizeLanguage, type Language } from '../i18n';
import { fetchWithProxy } from '../proxy';

interface TelegramUpdate {
  update_id: number;
  message?: {
    chat: { id: number };
    from?: { id: number; username?: string };
    text?: string;
  };
  callback_query?: {
    id: string;
    from?: { id: number; username?: string };
    data?: string;
    message?: {
      chat: { id: number };
      message_id: number;
    };
  };
}

const API = 'https://api.telegram.org';

export class TelegramBot {
  private offset = 0;
  private running = false;
  private pollTimer: NodeJS.Timeout | null = null;
  private queue: Array<{ chatId: string; text: string; keyboard?: unknown }> = [];
  private draining = false;
  /** Защита от двойного клика по кнопке обновления. */
  private updating = false;

  constructor(private readonly options: TelegramBotOptions) {}

  get enabled(): boolean {
    return Boolean(this.options.token);
  }

  start(): void {
    if (!this.enabled || this.running) return;
    this.running = true;
    // Команд нет. Если задан MINIAPP_URL — ставим только кнопку Mini App.
    void this.setup();
  }

  stop(): void {
    this.running = false;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  /**
   * Вызывается из bus. Шлём только готовые строки логов (type === 'log'),
   * структурные события (points/bet/claim) не дублируем.
   */
  private notifyChain: Promise<void> = Promise.resolve();

  notify(event: { type?: string; message?: string; [key: string]: unknown }): Promise<void> {
    // Строгая очередь: события из bus обрабатываются в том же порядке,
    // в котором пришли (чтобы парные сообщения вроде «+250 RAID» и «Вступил
    // в рейд» не могли поменяться местами из-за асинхронной проверки фильтра).
    this.notifyChain = this.notifyChain.then(() => this.notifyNow(event)).catch(() => undefined);
    return this.notifyChain;
  }

  private async notifyNow(event: {
    type?: string;
    message?: string;
    [key: string]: unknown;
  }): Promise<void> {
    if (!this.options.chatId) return;
    if (event?.type !== 'log') return;

    const text = String(event.message ?? '').trim();
    if (!text) return;

    if (this.options.isEventEnabled) {
      const enabled = await this.options.isEventEnabled(event).catch(() => true);
      if (!enabled) return;
    }

    // Логи отправляются с parse_mode=HTML. Символы < > & в тексте
    // (например, «ИИ не уверен (40% < 75%)») ломали разметку, и Telegram
    // отклонял всё сообщение. Экранируем их перед отправкой.
    const safeText = escapeHtml(text);

    // Под уведомлением о новой версии — кнопка самообновления (Linux-сервер)
    // и ссылка на релиз. Остальные логи уходят без клавиатуры.
    let keyboard: unknown;
    const updateTag = event.updateAvailable
      ? String(event.updateAvailable).replace(/^v/i, '').trim()
      : '';
    if (updateTag) {
      const buttons: Array<Record<string, string>> = [];
      if (this.options.onUpdate) {
        buttons.push({
          text: `⬆️ Обновить до v${updateTag}`,
          callback_data: `upd:install:${updateTag}`,
        });
      }
      const releaseUrl = String(event.updateUrl ?? '').trim();
      if (/^https?:\/\//i.test(releaseUrl)) {
        buttons.push({ text: '🌐 Открыть релиз', url: releaseUrl });
      }
      if (buttons.length) keyboard = { inline_keyboard: [buttons] };
    }

    this.enqueue(String(this.options.chatId), safeText, keyboard);
  }

  // ---------------------------------------------------------------- настройка

  private lang(): Language {
    return normalizeLanguage(this.options.getLanguage?.() ?? 'ru');
  }

  /** Обновить URL Mini App без перезапуска панели (quick tunnel). */
  setMiniAppUrl(url: string): void {
    this.options.miniAppUrl = url;
    void this.refreshCommands();
  }

  private async setup(): Promise<void> {
    try {
      const lang = this.lang();
      // Команд в чате нет — очищаем старые, если они остались.
      await this.call('setMyCommands', { commands: [] });

      const button = this.options.miniAppUrl
        ? {
            type: 'web_app',
            text: t(lang, 'bot.menu'),
            web_app: { url: this.options.miniAppUrl },
          }
        : { type: 'default' };
      const menuButton = JSON.stringify(button);

      await this.call('setChatMenuButton', { menu_button: menuButton });

      // У личного чата может быть свой menu button (например, старый «default»),
      // который перекрывает глобальный — обновляем и его.
      if (this.options.chatId) {
        const chatId = /^-?\d+$/.test(this.options.chatId)
          ? Number(this.options.chatId)
          : this.options.chatId;
        await this.call('setChatMenuButton', { chat_id: chatId, menu_button: menuButton });
      }
    } catch (err) {
      console.warn(`[telegram] setup: ${(err as Error).message}`);
    }
  }

  /** Перечитать язык и обновить команды/кнопку без перезапуска процесса. */
  async refreshCommands(): Promise<void> {
    if (!this.enabled) return;
    await this.setup();
  }

  // ---------------------------------------------------------------- polling

  private async pollLoop(): Promise<void> {
    if (!this.running) return;

    try {
      const updates = await this.call<TelegramUpdate[]>('getUpdates', {
        offset: this.offset,
        timeout: 25,
        allowed_updates: ['message', 'callback_query'],
      });

      for (const update of updates ?? []) {
        this.offset = update.update_id + 1;
        await this.handleUpdate(update);
      }
    } catch (err) {
      console.warn(`[telegram] poll: ${(err as Error).message}`);
      await sleep(3000);
    }

    if (!this.running) return;
    this.pollTimer = setTimeout(() => void this.pollLoop(), 250);
    this.pollTimer.unref?.();
  }

  private async handleUpdate(update: TelegramUpdate): Promise<void> {
    if (update.callback_query) {
      await this.handleCallbackQuery(update.callback_query);
      return;
    }

    const message = update.message;
    if (!message?.text) return;

    const chatId = String(message.chat.id);
    const userId = message.from?.id;
    const allowed = this.options.allowedIds ?? [];

    if (allowed.length > 0 && (!userId || !allowed.includes(userId))) {
      await this.send(chatId, t(this.lang(), 'bot.denied'));
      return;
    }

    const command = message.text.trim().split(/\s+/)[0].toLowerCase();

    switch (command) {
      case '/start':
        await this.send(
          chatId,
          `<b>TCPM v3</b> — Twitch Channel Points Miner v3\n\n${t(this.lang(), 'bot.start')}`,
          this.panelKeyboard(),
        );
        return;
      case '/panel':
        if (!this.options.miniAppUrl) {
          await this.send(chatId, t(this.lang(), 'bot.miniappMissing'));
          return;
        }
        await this.send(chatId, `${t(this.lang(), 'bot.panel')}:`, this.panelKeyboard());
        return;
      case '/pause':
        await this.send(chatId, this.options.handlers?.pause ? await this.options.handlers.pause() : t(this.lang(), 'bot.notSupported'));
        return;
      case '/resume':
        await this.send(chatId, this.options.handlers?.resume ? await this.options.handlers.resume() : t(this.lang(), 'bot.notSupported'));
        return;
      default:
        // Логи идут сами; на прочие команды не отвечаем, чтобы не засорять чат.
        return;
    }
  }

  /** Кнопка «Обновить» под уведомлением о релизе (callback_query). */
  private async handleCallbackQuery(
    callback: NonNullable<TelegramUpdate['callback_query']>,
  ): Promise<void> {
    const data = String(callback.data ?? '');
    if (!data.startsWith('upd:install:')) {
      await this.answerCallback(callback.id, 'Неизвестное действие').catch(() => undefined);
      return;
    }

    const chatId = String(callback.message?.chat?.id ?? this.options.chatId ?? '');
    const userId = callback.from?.id;
    const allowed = this.options.allowedIds ?? [];
    if (allowed.length > 0 && (!userId || !allowed.includes(userId))) {
      await this.answerCallback(callback.id, t(this.lang(), 'bot.denied'), true).catch(
        () => undefined,
      );
      return;
    }

    if (!this.options.onUpdate) {
      await this.answerCallback(callback.id, 'Автообновление доступно только на Linux-сервере', true).catch(
        () => undefined,
      );
      return;
    }

    if (this.updating) {
      await this.answerCallback(callback.id, 'Обновление уже выполняется…').catch(() => undefined);
      return;
    }

    const tag = data.slice('upd:install:'.length).replace(/^v/i, '').trim();
    this.updating = true;
    try {
      // Отвечаем сразу, чтобы Telegram убрал «часики» с кнопки.
      await this.answerCallback(callback.id, `Запускаю обновление до v${tag}…`).catch(
        () => undefined,
      );
      // Убираем кнопку уведомления, чтобы по ней нельзя было кликнуть повторно.
      if (callback.message?.message_id && chatId) {
        await this.call('editMessageReplyMarkup', {
          chat_id: chatId,
          message_id: callback.message.message_id,
          reply_markup: { inline_keyboard: [] },
        }).catch(() => undefined);
      }

      const result = await this.options.onUpdate(tag);
      if (chatId) {
        await this.send(chatId, escapeHtml(result.message)).catch((err) => {
          console.warn(`[telegram] send update result: ${(err as Error).message}`);
        });
      }
      if (result.ok && result.restart) this.options.restartAfterUpdate?.();
    } catch (err) {
      if (chatId) {
        await this.send(
          chatId,
          escapeHtml(`❌ Не удалось обновить: ${(err as Error).message}`),
        ).catch(() => undefined);
      }
    } finally {
      this.updating = false;
    }
  }

  private async answerCallback(id: string, text: string, showAlert = false): Promise<void> {
    await this.call('answerCallbackQuery', {
      callback_query_id: id,
      text: text.slice(0, 200),
      ...(showAlert ? { show_alert: true } : {}),
    });
  }

  private panelKeyboard(): unknown | undefined {
    if (!this.options.miniAppUrl) return undefined;
    return {
      inline_keyboard: [[{ text: `📊 ${t(this.lang(), 'bot.panel')}`, web_app: { url: this.options.miniAppUrl } }]],
    };
  }

  // ---------------------------------------------------------------- отправка

  private enqueue(chatId: string, text: string, keyboard?: unknown): void {
    if (this.queue.length > 200) this.queue.shift();
    this.queue.push({ chatId, text, keyboard });
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;

    while (this.queue.length > 0) {
      const item = this.queue.shift() as { chatId: string; text: string; keyboard?: unknown };
      try {
        await this.send(item.chatId, item.text, item.keyboard);
      } catch (err) {
        // сеть/лимиты Telegram — не роняем очередь, но пишем причину в journal
        console.warn(`[telegram] send: ${(err as Error).message}`);
      }
      await sleep(1000);
    }

    this.draining = false;
  }

  private async send(chatId: string, text: string, keyboard?: unknown): Promise<void> {
    await this.call('sendMessage', {
      chat_id: chatId,
      text: text.slice(0, 4000),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...(keyboard ? { reply_markup: keyboard } : {}),
    });
  }

  private async call<T>(method: string, body: Record<string, unknown>): Promise<T> {
    const res = await fetchWithProxy(`${API}/bot${this.options.token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(35_000),
    }, this.options.getProxyChain?.() ?? []);

    const data = (await res.json()) as { ok: boolean; result?: T; description?: string };
    if (!data.ok) throw new Error(data.description ?? `Telegram ${res.status}`);
    return data.result as T;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
