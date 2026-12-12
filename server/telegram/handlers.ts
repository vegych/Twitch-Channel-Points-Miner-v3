/** Бот: логи и кнопка Mini App. В чате — только аварийный стоп/старт. */

import type { BotHandlers } from './bot';
import type { ConfigStore, AccountRecord } from '../store';
import type { MinerManager } from '../miner';

export interface HandlerDeps {
  store: ConfigStore;
  miner: MinerManager;
}

export function createTelegramHandlers(deps: HandlerDeps): BotHandlers {
  return {
    pause: () => setAllStatuses(deps, 'paused', '⏸ Фарм остановлен'),
    resume: () => setAllStatuses(deps, 'running', '▶️ Фарм запущен'),
  };
}

async function setAllStatuses(
  deps: HandlerDeps,
  status: AccountRecord['status'],
  message: string,
): Promise<string> {
  const config = await deps.store.read();
  const accounts = (config.accounts ?? []).map((account) => ({ ...account, status }));

  if (accounts.length === 0) return 'Аккаунтов нет';

  await deps.store.patch({ accounts });
  await deps.miner.sync();

  return `${message} (аккаунтов: ${accounts.length})`;
}
