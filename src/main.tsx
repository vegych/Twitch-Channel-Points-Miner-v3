import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

/**
 * Внутри Telegram Mini App каждый запрос к /api должен нести initData —
 * по нему сервер понимает, кто пришёл, и не требует пароль.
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
