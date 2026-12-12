/** Бот: логи и кнопка Mini App. В чате — только аварийный стоп/старт. */

import type { BotHandlers } from './bot';
import type { ConfigStore, AccountRecord } from '../store';
import type { MinerManager } from '../miner';
import { t, normalizeLanguage } from '../i18n';

export interface HandlerDeps {
  store: ConfigStore;
  miner: MinerManager;
}

export function createTelegramHandlers(deps: HandlerDeps): BotHandlers {
  return {
    pause: () => setAllStatuses(deps, 'paused', 'bot.paused'),
    resume: () => setAllStatuses(deps, 'running', 'bot.resumed'),
  };
}

async function setAllStatuses(
  deps: HandlerDeps,
  status: AccountRecord['status'],
  messageKey: string,
): Promise<string> {
  const config = await deps.store.read();
  const lang = normalizeLanguage(config.minerSettings?.language);
  const accounts = (config.accounts ?? []).map((account) => ({ ...account, status }));

  if (accounts.length === 0) return t(lang, 'bot.noAccounts');

  await deps.store.patch({ accounts });
  await deps.miner.sync();

  return t(lang, messageKey, { count: accounts.length });
}
