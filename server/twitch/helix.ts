/** Helix API: здесь заголовок именно Bearer, в отличие от GQL (OAuth). */

import { HELIX_BASE, TV_CLIENT_ID } from './constants';
import { parseJson, request } from './http';

export interface HelixUser {
  id: string;
  login: string;
  displayName: string;
  profileImageUrl: string;
  email?: string;
}

export interface HelixFollow {
  broadcasterId: string;
  broadcasterLogin: string;
  broadcasterName: string;
  followedAt: string;
}

export class HelixAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HelixAuthError';
  }
}

async function helixGet<T>(url: string, token: string, params: Record<string, string> = {}): Promise<T> {
  const target = new URL(HELIX_BASE + url);
  for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value);

  const res = await request(target.toString(), {
    headers: {
      'Client-Id': TV_CLIENT_ID,
      Authorization: `Bearer ${token}`,
    },
  });

  if (res.status === 401) throw new HelixAuthError('Twitch отклонил токен (401) — нужен refresh или повторный вход');
  if (res.status !== 200) throw new Error(`Helix ${url}: ${res.status} ${res.text.slice(0, 200)}`);

  const data = parseJson<any>(res.text);
  if (!data) throw new Error(`Helix ${url}: некорректный JSON`);
  return data as T;
}

export async function getCurrentUser(token: string): Promise<HelixUser | null> {
  const data = await helixGet<{ data: any[] }>('/users', token);
  const user = data.data?.[0];
  if (!user) return null;
  return {
    id: user.id,
    login: user.login,
    displayName: user.display_name ?? user.login,
    profileImageUrl: user.profile_image_url ?? '',
    email: user.email,
  };
}

/** Все подписки пользователя с постраничной догрузкой (лимит Helix — 100 за раз). */
export async function getAllFollowed(token: string, userId: string, maxPages = 20): Promise<HelixFollow[]> {
  const out: HelixFollow[] = [];
  let cursor: string | undefined;

  for (let page = 0; page < maxPages; page += 1) {
    const params: Record<string, string> = { user_id: userId, first: '100' };
    if (cursor) params.after = cursor;

    const data = await helixGet<{ data: any[]; pagination?: { cursor?: string } }>('/channels/followed', token, params);

    for (const item of data.data ?? []) {
      out.push({
        broadcasterId: item.broadcaster_id,
        broadcasterLogin: String(item.broadcaster_login).toLowerCase(),
        broadcasterName: item.broadcaster_name ?? item.broadcaster_login,
        followedAt: item.followed_at,
      });
    }

    cursor = data.pagination?.cursor;
    if (!cursor) break;
  }
  return out;
}
