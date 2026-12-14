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

createRoot(document.getElementById('root')!).render(<App />);
