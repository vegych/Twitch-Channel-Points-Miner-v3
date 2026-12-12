/**
 * Twitch Device Code Flow (twitch.tv/activate).
 *
 * Важные детали, на которых спотыкались раньше:
 *  - в запрос кода и в запрос токена передаём ОДИН набор скоупов;
 *  - grant_type строго urn:ietf:params:oauth:grant-type:device_code;
 *  - ошибки приходят как 400 + { message: "authorization_pending" }.
 */

import { DEVICE_SCOPES, OAUTH_BASE, TV_CLIENT_ID } from './constants';
import { parseJson, request } from './http';

export interface DeviceFlowSession {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  intervalMs: number;
  expiresAt: number;
  scopes: string[];
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scopes: string[];
}

export type DevicePollOutcome =
  | { kind: 'pending' }
  | { kind: 'slow-down'; intervalMs: number }
  | { kind: 'expired' }
  | { kind: 'denied' }
  | { kind: 'ok'; token: TokenSet };

export async function startDeviceFlow(scopes: string[] = DEVICE_SCOPES): Promise<DeviceFlowSession> {
  const body = new URLSearchParams({ client_id: TV_CLIENT_ID });
  for (const scope of scopes) body.append('scopes', scope);

  const res = await request(
    `${OAUTH_BASE}/device`,
    { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body },
    { retries: 1 },
  );
  const data = parseJson<any>(res.text) ?? {};

  if (res.status !== 200 || !data.device_code) {
    throw new Error(
      `Device flow: ${res.status} ${data.message ?? res.text.slice(0, 200)}` +
        (data.message === 'invalid scope' ? ` (скоупы: ${scopes.join(' ')})` : ''),
    );
  }

  return {
    deviceCode: data.device_code,
    userCode: data.user_code,
    verificationUri: data.verification_uri || 'https://www.twitch.tv/activate',
    intervalMs: Math.max(5, Number(data.interval) || 5) * 1000,
    expiresAt: Date.now() + (Number(data.expires_in) || 1800) * 1000,
    scopes,
  };
}

export async function pollDeviceFlow(session: DeviceFlowSession): Promise<DevicePollOutcome> {
  const body = new URLSearchParams({
    client_id: TV_CLIENT_ID,
    device_code: session.deviceCode,
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
  });
  for (const scope of session.scopes) body.append('scopes', scope);

  const res = await request(
    `${OAUTH_BASE}/token`,
    { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body },
    { retries: 1 },
  );
  const data = parseJson<any>(res.text) ?? {};

  if (res.status === 200 && data.access_token) {
    return { kind: 'ok', token: tokenSetFrom(data, session.scopes) };
  }

  const code = String(data.message ?? '');
  if (code.includes('authorization_pending')) return { kind: 'pending' };
  if (code.includes('slow_down')) return { kind: 'slow-down', intervalMs: session.intervalMs + 5000 };
  if (code.includes('expired_token')) return { kind: 'expired' };
  if (code.includes('access_denied')) return { kind: 'denied' };

  throw new Error(`Device flow poll: ${res.status} ${code || res.text.slice(0, 200)}`);
}

/**
 * Обновление токена. Публичный TV-клиент обычно обновляет без секрета,
 * но если Twitch потребует client_secret — ошибка вернётся текстом.
 */
export async function refreshAccessToken(refreshToken: string): Promise<TokenSet> {
  const body = new URLSearchParams({
    client_id: TV_CLIENT_ID,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
  if (process.env.TWITCH_CLIENT_SECRET) body.set('client_secret', process.env.TWITCH_CLIENT_SECRET);

  const res = await request(
    `${OAUTH_BASE}/token`,
    { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body },
    { retries: 1 },
  );
  const data = parseJson<any>(res.text) ?? {};

  if (res.status !== 200 || !data.access_token) {
    throw new Error(`Refresh token: ${res.status} ${data.message ?? res.text.slice(0, 200)}`);
  }
  return tokenSetFrom(data, []);
}

function tokenSetFrom(data: any, fallbackScopes: string[]): TokenSet {
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresAt: Date.now() + (Number(data.expires_in) || 0) * 1000,
    scopes: Array.isArray(data.scope)
      ? data.scope
      : typeof data.scope === 'string'
        ? data.scope.split(' ')
        : fallbackScopes,
  };
}
