import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Старые пароли/2FA больше не используются — чистим их из localStorage.
try {
  for (const key of [
    'twitch_miner_access_password',
    'twitch_miner_auth_session',
    'twitch_miner_totp_secret',
    'twitch_miner_require_2fa',
  ]) {
    localStorage.removeItem(key);
  }
} catch {
  // localStorage может быть недоступен
}

/**
 * Mini App передаёт подписанный Telegram initData в каждом запросе к /api.
 * Локальные exe/APK работают без него: сервер пускает localhost.
 */
const telegram = (window as any).Telegram?.WebApp;
if (telegram) {
  try {
    telegram.ready();
    telegram.expand?.();
  } catch {
    // старая версия клиента
  }

  const initData = String(telegram.initData ?? '');
  if (initData) {
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/')) {
        const headers = new Headers(init?.headers ?? {});
        headers.set('X-Telegram-Init-Data', initData);
        return originalFetch(input, { ...init, headers });
      }
      return originalFetch(input, init);
    };
  }
}

createRoot(document.getElementById('root')!).render(<App />);
