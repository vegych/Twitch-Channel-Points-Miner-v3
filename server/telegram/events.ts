/**
 * Классификация лог-события в тип уведомления Telegram.
 * Набор типов совпадает с чекбоксами панели (TELEGRAM_EVENTS_LIST).
 *
 * null — событие служебное (ошибка/служебное), такие шлём всегда,
 * чтобы не потерять важное при узком фильтре.
 */

export function classifyTelegramEvent(event: any): string | null {
  const message = String(event?.message ?? '');
  const reason = String(event?.reason ?? '').toUpperCase();
  const category = String(event?.category ?? '').toUpperCase();
  const level = String(event?.level ?? 'info').toLowerCase();

  if (event?.connectionProblem) return 'CONNECTION_PROBLEM';
  if (event?.mention) return 'CHAT_MENTION';
  if (event?.watchProblem) return 'WATCH_PROBLEM';
  // Обновления шлём всегда: это системное уведомление, а не спам аккаунта.
  if (event?.updateAvailable) return null;
  // Новые события ставок/дропов/квестов помечаются явно — надёжнее, чем разбор текста.
  if (event?.betEvent) return String(event.betEvent);
  if (event?.rewardEvent) return String(event.rewardEvent);
  if (event?.dropEvent) return String(event.dropEvent);

  switch (reason) {
    case 'WATCH':
      return 'GAIN_FOR_WATCH';
    case 'CLAIM':
      return 'BONUS_CLAIM';
    case 'WATCH_STREAK':
      return 'STREAK';
    case 'RAID':
      return 'RAID';
    default:
      break;
  }

  if (category === 'DROP') {
    return /claim/i.test(message) ? 'DROP_CLAIM' : 'DROP_PROGRESS';
  }

  if (category === 'BET') {
    if (
      message.includes('ИИ уверен') ||
      message.includes('ИИ не уверен') ||
      message.includes('ИИ не ставит') ||
      message.includes('ИИ не ответил') ||
      message.includes('ИИ: квота') ||
      message.includes('ИИ пропущен') ||
      message.includes('ИИ на паузе')
    ) {
      return 'AI_REASONING';
    }
    // Новый формат TCPM: 📊 EventPrediction: … - Result: WIN/LOSE/REFUND, Gained: …
    if (/Result:\s*WIN/i.test(message)) return 'BET_WIN';
    if (/Result:\s*LOSE/i.test(message)) return 'BET_LOSE';
    if (/Result:\s*REFUND/i.test(message)) return 'BET_REFUND';
    if (
      message.includes('Ставка не прошла') ||
      message.includes('ниже минимума') ||
      message.includes('поздно для ставки')
    ) {
      return 'BET_FAILED';
    }
    if (message.includes('🎯 Ставка ')) return 'BET_START';
    if (message.includes('Пропуск ставки') || message.includes('ИИ: SKIP')) return 'BET_FILTERS';
    if (message.includes('Предикшн открыт')) return 'PREDICTION_START';
    if (message.includes('Ставка выиграла')) return 'BET_WIN';
    if (message.includes('Ставка проиграла')) return 'BET_LOSE';
    if (message.includes('Ставки закрыты')) return 'PREDICTION_START';
    return null;
  }

  if (message.includes('is Online!')) return 'STREAMER_ONLINE';
  if (message.includes('is Offline!')) return 'STREAMER_OFFLINE';
  if (/рейд/i.test(message)) return 'RAID';

  // Предупреждения и ошибки не фильтруем.
  if (level === 'warn' || level === 'error') return null;

  return null;
}
