/**
 * Проверка Telegram WebApp initData + диагностика причины отказа.
 *
 * secret = HMAC_SHA256(key="WebAppData", msg=bot_token)
 * hash   = HMAC_SHA256(key=secret,       msg=data_check_string)
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

export interface TelegramUser {
  id: number;
  username?: string;
  first_name?: string;
}

export interface InitDataDiagnosis {
  ok: boolean;
  user: TelegramUser | null;
  /** Человекопонятная причина отказа (null при успехе). */
  reason: string | null;
}

export function diagnoseInitData(
  initData: string | undefined,
  botToken: string,
  options: { maxAgeSec?: number; allowedIds?: number[] } = {},
): InitDataDiagnosis {
  if (!initData) {
    return { ok: false, user: null, reason: 'initData не передан (страница открыта не из Telegram)' };
  }
  if (!botToken) {
    return { ok: false, user: null, reason: 'на сервере не задан TELEGRAM_BOT_TOKEN' };
  }

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) {
    return { ok: false, user: null, reason: 'в initData нет поля hash' };
  }
  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');

  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calculated = createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  const provided = Buffer.from(hash, 'hex');
  const expected = Buffer.from(calculated, 'hex');
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return {
      ok: false,
      user: null,
      reason: 'подпись initData не совпала — токен бота на сервере и в Mini App разные',
    };
  }

  const authDate = Number(params.get('auth_date') ?? 0);
  if (!authDate) {
    return { ok: false, user: null, reason: 'в initData нет auth_date' };
  }
  if (Date.now() / 1000 - authDate > (options.maxAgeSec ?? 86_400)) {
    return { ok: false, user: null, reason: 'initData просрочен (старше суток) — закрой и открой Mini App заново' };
  }

  let user: TelegramUser | null = null;
  try {
    user = JSON.parse(params.get('user') ?? 'null');
  } catch {
    return { ok: false, user: null, reason: 'не удалось разобрать поле user' };
  }
  if (!user?.id) {
    return { ok: false, user: null, reason: 'в initData нет user.id' };
  }

  const allowed = options.allowedIds ?? [];
  if (allowed.length > 0 && !allowed.includes(user.id)) {
    return {
      ok: false,
      user: null,
      reason: `твой Telegram id ${user.id} отсутствует в TELEGRAM_ALLOWED_IDS`,
    };
  }

  return { ok: true, user, reason: null };
}

export function validateInitData(
  initData: string | undefined,
  botToken: string,
  options: { maxAgeSec?: number; allowedIds?: number[] } = {},
): TelegramUser | null {
  return diagnoseInitData(initData, botToken, options).user;
}
