/**
 * Авторизация панели: пароль (PANEL_PASSWORD) и/или Telegram initData.
 *
 * Без этого /api/config отдаёт OAuth-токен Twitch любому, кто открыл порт.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

const COOKIE_NAME = 'panel_session';
const SESSION_DAYS = 30;

/** Секрет для подписи cookie: пароль панели, иначе токен бота. */
function secret(): string {
  return process.env.PANEL_PASSWORD || process.env.TELEGRAM_BOT_TOKEN || 'insecure-panel-secret';
}

/** Полный запрет входа через браузер: только Telegram Mini App. */
export function isBrowserDisabled(): boolean {
  const value = String(process.env.PANEL_BROWSER_DISABLED ?? '').toLowerCase();
  return value === 'true' || value === '1' || value === 'yes';
}

export function isPasswordEnabled(): boolean {
  if (isBrowserDisabled()) return false;
  return Boolean(process.env.PANEL_PASSWORD && process.env.PANEL_PASSWORD.trim().length > 0);
}

export function checkPassword(input: string): boolean {
  const expected = process.env.PANEL_PASSWORD ?? '';
  const provided = Buffer.from(String(input ?? ''));
  const target = Buffer.from(expected);
  if (provided.length !== target.length) return false;
  return timingSafeEqual(provided, target);
}

function sign(value: string): string {
  return createHmac('sha256', secret()).update(value).digest('base64url');
}

export interface SessionInfo {
  /** id пользователя Telegram, если сессия выдана по initData. */
  telegramId: number | null;
}

export function issueSession(telegramId: number | null = null): string {
  const expiresAt = Date.now() + SESSION_DAYS * 86_400_000;
  const subject = telegramId ?? '-';
  const payload = `${expiresAt}.${subject}`;
  return `${payload}.${sign(payload)}`;
}

export function verifySession(token: string | undefined | null): SessionInfo | null {
  if (!token) return null;

  const parts = String(token).split('.');
  if (parts.length !== 3) return null;

  const [expiresAt, subject, signature] = parts;
  if (!Number.isFinite(Number(expiresAt)) || Number(expiresAt) < Date.now()) return null;

  const expected = sign(`${expiresAt}.${subject}`);
  const provided = Buffer.from(signature);
  const target = Buffer.from(expected);
  if (provided.length !== target.length || !timingSafeEqual(provided, target)) return null;

  return { telegramId: subject === '-' ? null : Number(subject) };
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;

  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

export function sessionInfo(cookieHeader: string | undefined): SessionInfo | null {
  return verifySession(parseCookies(cookieHeader)[COOKIE_NAME]);
}

export function hasSession(cookieHeader: string | undefined): boolean {
  return Boolean(sessionInfo(cookieHeader));
}

export function sessionCookie(telegramId: number | null = null): string {
  const secure = process.env.PANEL_HTTPS === 'true' ? '; Secure' : '';
  return `${COOKIE_NAME}=${issueSession(telegramId)}; HttpOnly; Path=/; Max-Age=${SESSION_DAYS * 86_400}; SameSite=Lax${secure}`;
}

export function clearCookie(): string {
  return `${COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`;
}
