/**
 * Локализация интерфейса: русский (исходный), английский, испанский,
 * немецкий, китайский и французский.
 *
 * Перевод применяется к текстовым узлам по точному совпадению, поэтому
 * данные пользователя (ники каналов, сообщения чата) не переводятся.
 */

import { useEffect } from 'react';

export type Language = 'ru' | 'en' | 'es' | 'de' | 'zh' | 'fr';

export const LANGUAGES: Array<{ code: Language; name: string; flag: string }> = [
  { code: 'ru', name: 'Русский', flag: '🇷🇺' },
  { code: 'en', name: 'English', flag: '🇬🇧' },
  { code: 'es', name: 'Español', flag: '🇪🇸' },
  { code: 'de', name: 'Deutsch', flag: '🇩🇪' },
  { code: 'zh', name: '中文', flag: '🇨🇳' },
  { code: 'fr', name: 'Français', flag: '🇫🇷' },
];

export function normalizeLanguage(value: unknown): Language {
  const code = String(value ?? '').toLowerCase().slice(0, 2);
  return LANGUAGES.some((item) => item.code === code) ? (code as Language) : 'ru';
}

/** Русская строка → перевод. Ключи совпадают с текстом в JSX. */
const UI_DICT: Record<Exclude<Language, 'ru'>, Record<string, string>> = {
  en: {
    '📊 Статистика поинтов (Дашборд)': '📊 Points statistics (Dashboard)',
    '⚙️ Все Настройки': '⚙️ All settings',
    'Выбранный аккаунт:': 'Selected account:',
    '👥 Аккаунты': '👥 Accounts',
    '🎯 Приоритет & IRC': '🎯 Priority & IRC',
    '🎲 Ставки & ИИ': '🎲 Bets & AI',
    '🔒 SSL / HTTPS': '🔒 SSL / HTTPS',
    '🚫 Блок-Лист': '🚫 Blacklist',
    '⏱️ Anti-Detect': '⏱️ Anti-Detect',
    '🤖 Telegram': '🤖 Telegram',
    '💻 Экспорт Python': '💻 Python export',
    'Центр управления настройками и ИИ': 'Settings & AI control center',
    '🚀 Фарм/Бонусы': '🚀 Farm/Bonuses',
    '📊 Ставки ИИ': '📊 AI bets',
    '🎁 Drops': '🎁 Drops',
    '⚙️ Системные': '⚙️ System',
    '▶️ Запустить все аккаунты': '▶️ Start all accounts',
    '⏸ Остановить все аккаунты': '⏸ Stop all accounts',
    '🔙 К выбору аккаунтов': '🔙 Back to accounts',
    'Сохранить': 'Save',
    'Отмена': 'Cancel',
    'Копировать': 'Copy',
    'Скопировано!': 'Copied!',
    'Скачать': 'Download',
    'Обновить': 'Refresh',
    'Удалить': 'Delete',
    'Добавить': 'Add',
    'Онлайн': 'Online',
    'Оффлайн': 'Offline',
    'Баланс': 'Balance',
    'Сегодня': 'Today',
    'Всего': 'Total',
    'Статус': 'Status',
    'Канал': 'Channel',
    'Стример': 'Streamer',
    'Очки': 'Points',
    'Прогресс': 'Progress',
    'Запустить': 'Start',
    'Остановить': 'Stop',
    'Пауза': 'Pause',
    'Продолжить': 'Resume',
    'Выход': 'Logout',
    'Настройки': 'Settings',
    'Статистика': 'Statistics',
    'Логи': 'Logs',
    'Активные каналы': 'Active channels',
    'Язык интерфейса': 'Interface language',
    'Язык': 'Language',
    'Стрик': 'Streak',
    'Сундук': 'Chest',
    'Рейд': 'Raid',
    'Упоминание': 'Mention',
    '+ Добавить': '+ Add',
    '+ Добавить аккаунт Twitch': '+ Add Twitch account',
    '⚪ Оффлайн каналы всегда снизу (по алфавиту A-Z)': '⚪ Offline channels always at the bottom (A-Z)',
    '✓ сегодня': '✓ today',
    '➕ Добавить аккаунт Twitch': '➕ Add Twitch account',
    '👥 Нет добавленных аккаунтов Twitch': '👥 No Twitch accounts added',
    '📋 Вставить список своих подписок': '📋 Paste my subscriptions',
    '📋 Указать подписки': '📋 Specify subscriptions',
    '🔄 Подтянуть мои подписки Twitch': '🔄 Sync my Twitch subscriptions',
    '🗑️ Очистить': '🗑️ Clear',
    '🟢 Активные каналы всегда сверху (по алфавиту A-Z)': '🟢 Active channels always on top (A-Z)',
    'Авто-клейм включен: скрипт заберет Drop сразу при достижении 100%': 'Auto-claim enabled: drops are claimed at 100%',
    'Активно каналов:': 'Active channels:',
    'В системе пока нет активных аккаунтов Twitch': 'No active Twitch accounts yet',
    'В ЧС': 'Blacklisted',
    'График канала': 'Channel chart',
    'Действия': 'Actions',
    'Живой лог фарма (Интерактивный скроллинг и поиск по логам):': 'Live farming log (scroll and search):',
    'за вычетом каналов из Черного Списка.': 'excluding channels from the blacklist.',
    'Забрать в инвентарь Twitch 🎁': 'Claim to Twitch inventory 🎁',
    'Загрузить тестовый демо-аккаунт': 'Load test demo account',
    'Индивидуальная статистика канала:': 'Per-channel statistics:',
    'История баллов канала пока пуста': 'Channel points history is empty',
    'Кампания Drops:': 'Drops campaign:',
    'Каналы в процессе фарма': 'Channels being farmed',
    'Категория': 'Category',
    'Награда получена (100%)': 'Reward received (100%)',
    'Награда:': 'Reward:',
    'Нафармлено сегодня': 'Farmed today',
    'Прогресс просмотра трансляции:': 'Stream watch progress:',
    'Процесс запущен': 'Process running',
    'Процесс остановлен': 'Process stopped',
    'Сбор Drops': 'Drops farming',
    'Скрипт настроен отслеживать': 'The script is configured to track',
    'Сортировка:': 'Sort:',
    'Статус процесса:': 'Process status:',
    'Стрик просмотра': 'Watch streak',
    'Текущий баланс': 'Current balance',
    'только каналы из ваших личных подписок Twitch': 'only channels from your personal Twitch subscriptions',
    'LIVE (Фарм)': 'LIVE (Farming)',
    'Отслеживаемые каналы аккаунта (': 'Tracked channels of account (',
    'Поиск стримера...': 'Search streamer...',
    'Синхронизировать': 'Sync',
    '🔤 Онлайн: по алфавиту A → Z': '🔤 Online: alphabet A → Z',
    '🔤 Онлайн: по алфавиту Z → A': '🔤 Online: alphabet Z → A',
    '👀 Онлайн: по зрителям (больше → меньше)': '👀 Online: viewers (high → low)',
    '👀 Онлайн: по зрителям (меньше → больше)': '👀 Online: viewers (low → high)',
    '💰 Онлайн: по поинтам (больше → меньше)': '💰 Online: points (high → low)',
    '💰 Онлайн: по поинтам (меньше → больше)': '💰 Online: points (low → high)',
    '⚪ Оффлайн-каналы всегда по алфавиту A→Z и скрыты — нажми на строку «Оффлайн-каналы», чтобы раскрыть.': '⚪ Offline channels are always sorted A→Z and hidden — click the “Offline channels” row to expand.',
    'нажми, чтобы раскрыть': 'click to expand',
    'нажми, чтобы скрыть': 'click to collapse',
    '⚪ Оффлайн-каналы (': '⚪ Offline channels (',
    'Ничего не найдено': 'Nothing found',
    'Нет каналов': 'No channels',
    'Отключённые дропы (': 'Disabled drops (',
    ') — бот их не фармит и не забирает': ') — the bot does not farm or claim them',
    '📺 Только для': '📺 Only for',
    '🌍 Глобальная кампания': '🌍 Global campaign',
    'Управление дропом': 'Drop management',
    'Дроп (фарм остановлен)': 'Drop (farming stopped)',
    'Дроп:': 'Drop:',
    'Игра:': 'Game:',
    'Кампания:': 'Campaign:',
    'Тип кампании:': 'Campaign type:',
    'Осталось:': 'Remaining:',
    '▶ Возобновить': '▶ Resume',
    '▶ Возобновить фарм': '▶ Resume farming',
    '⏹ Остановить фарм': '⏹ Stop farming',
    'Винрейт ставок:': 'Bet winrate:',
    '📊 Учитывать винрейт ставок по каналу': '📊 Use channel bet winrate',
    '📋 Свой порядок каналов': '📋 Custom channel order',
    'Список пуст — добавьте каналы из аккаунта ниже': 'List is empty — add channels from the account below',
    'Выше': 'Up',
    'Ниже': 'Down',
    'Убрать из списка': 'Remove from list',
    '➕ Добавить канал из аккаунта…': '➕ Add channel from account…',
    'Все каналы аккаунта уже добавлены в список': 'All account channels are already in the list',
    'Сортировка онлайн': 'Sort online',
    'Алфавит': 'Alphabet',
    'Зрители': 'Viewers',
    'Поинты': 'Points',
    '👀 Больше': '👀 More',
    '👀 Меньше': '👀 Less',
    '💰 Больше': '💰 More',
    '💰 Меньше': '💰 Less',
    'Очистить поиск': 'Clear search',
    '⚪ Оффлайн-каналы': '⚪ Offline channels',
    'показать': 'show',
    'скрыть': 'hide',
    ') — убраны из плана фарма': ') — removed from the farm plan',
    'Если скрипт зайдёт на канал стримера или игры, дроп может снова начать качаться.': 'A drop can start progressing again if the script visits the streamer\'s or game\'s channel.',
    'Мы просто убираем их из плана фарма. Если бот зайдёт на канал стримера или игры, дроп продолжит копиться.': 'We just remove them from the farm plan. If the bot visits the streamer\'s or game\'s channel, the drop keeps accumulating progress.',
    '📝 Свой промт для ИИ (дополнительные инструкции)': '📝 Custom AI prompt (extra instructions)',
    'Например: учитывай статистику последних игр стримера и не ставь на исходы с коэффициентом ниже 1.25...': 'For example: consider the streamer’s recent game stats and skip outcomes with odds below 1.25...',
    'Текст добавляется к стандартным правилам ИИ и требованиям к JSON-ответу. Оставь пустым, чтобы использовать стандартный промт.': 'This text is added to the base AI rules and JSON format requirements. Leave empty to use the default prompt.',
  },
  es: {
    '📊 Статистика поинтов (Дашборд)': '📊 Estadísticas de puntos (Panel)',
    '⚙️ Все Настройки': '⚙️ Todos los ajustes',
    'Выбранный аккаунт:': 'Cuenta seleccionada:',
    '👥 Аккаунты': '👥 Cuentas',
    '🎯 Приоритет & IRC': '🎯 Prioridad e IRC',
    '🎲 Ставки & ИИ': '🎲 Apuestas e IA',
    '🔒 SSL / HTTPS': '🔒 SSL / HTTPS',
    '🚫 Блок-Лист': '🚫 Lista negra',
    '⏱️ Anti-Detect': '⏱️ Anti-Detect',
    '🤖 Telegram': '🤖 Telegram',
    '💻 Экспорт Python': '💻 Exportar Python',
    'Центр управления настройками и ИИ': 'Centro de ajustes e IA',
    '🚀 Фарм/Бонусы': '🚀 Farmeo/Bonos',
    '📊 Ставки ИИ': '📊 Apuestas IA',
    '🎁 Drops': '🎁 Drops',
    '⚙️ Системные': '⚙️ Sistema',
    '▶️ Запустить все аккаунты': '▶️ Iniciar todas las cuentas',
    '⏸ Остановить все аккаунты': '⏸ Detener todas las cuentas',
    '🔙 К выбору аккаунтов': '🔙 Volver a cuentas',
    'Сохранить': 'Guardar',
    'Отмена': 'Cancelar',
    'Копировать': 'Copiar',
    'Скопировано!': '¡Copiado!',
    'Скачать': 'Descargar',
    'Обновить': 'Actualizar',
    'Удалить': 'Eliminar',
    'Добавить': 'Añadir',
    'Онлайн': 'En línea',
    'Оффлайн': 'Desconectado',
    'Баланс': 'Saldo',
    'Сегодня': 'Hoy',
    'Всего': 'Total',
    'Статус': 'Estado',
    'Канал': 'Canal',
    'Стример': 'Streamer',
    'Очки': 'Puntos',
    'Прогресс': 'Progreso',
    'Запустить': 'Iniciar',
    'Остановить': 'Detener',
    'Пауза': 'Pausa',
    'Продолжить': 'Continuar',
    'Выход': 'Salir',
    'Настройки': 'Ajustes',
    'Статистика': 'Estadísticas',
    'Логи': 'Registros',
    'Активные каналы': 'Canales activos',
    'Язык интерфейса': 'Idioma de la interfaz',
    'Язык': 'Idioma',
    'Стрик': 'Racha',
    'Сундук': 'Cofre',
    'Рейд': 'Raid',
    'Упоминание': 'Mención',
    'Отслеживаемые каналы аккаунта (': 'Canales seguidos de la cuenta (',
    'Поиск стримера...': 'Buscar streamer...',
    'Синхронизировать': 'Sincronizar',
    '🔤 Онлайн: по алфавиту A → Z': '🔤 En línea: alfabético A → Z',
    '🔤 Онлайн: по алфавиту Z → A': '🔤 En línea: alfabético Z → A',
    '👀 Онлайн: по зрителям (больше → меньше)': '👀 En línea: espectadores (mayor → menor)',
    '👀 Онлайн: по зрителям (меньше → больше)': '👀 En línea: espectadores (menor → mayor)',
    '💰 Онлайн: по поинтам (больше → меньше)': '💰 En línea: puntos (mayor → menor)',
    '💰 Онлайн: по поинтам (меньше → больше)': '💰 En línea: puntos (menor → mayor)',
    '⚪ Оффлайн-каналы всегда по алфавиту A→Z и скрыты — нажми на строку «Оффлайн-каналы», чтобы раскрыть.': '⚪ Los canales offline siempre están ordenados A→Z y ocultos: pulsa la fila «Canales offline» para mostrarlos.',
    'нажми, чтобы раскрыть': 'pulsa para mostrar',
    'нажми, чтобы скрыть': 'pulsa para ocultar',
    '⚪ Оффлайн-каналы (': '⚪ Canales offline (',
    'Ничего не найдено': 'No se encontró nada',
    'Нет каналов': 'No hay canales',
    'Отключённые дропы (': 'Drops desactivados (',
    ') — бот их не фармит и не забирает': ') — el bot no los farmea ni los reclama',
    '📺 Только для': '📺 Solo para',
    '🌍 Глобальная кампания': '🌍 Campaña global',
    'Управление дропом': 'Gestión del drop',
    'Дроп (фарм остановлен)': 'Drop (farmeo detenido)',
    'Дроп:': 'Drop:',
    'Игра:': 'Juego:',
    'Кампания:': 'Campaña:',
    'Тип кампании:': 'Tipo de campaña:',
    'Осталось:': 'Restante:',
    '▶ Возобновить': '▶ Reanudar',
    '▶ Возобновить фарм': '▶ Reanudar farmeo',
    '⏹ Остановить фарм': '⏹ Detener farmeo',
    'Винрейт ставок:': 'Winrate de apuestas:',
    '📊 Учитывать винрейт ставок по каналу': '📊 Usar winrate de apuestas del canal',
    '📋 Свой порядок каналов': '📋 Orden propio de canales',
    'Список пуст — добавьте каналы из аккаунта ниже': 'La lista está vacía: añade canales de la cuenta abajo',
    'Выше': 'Subir',
    'Ниже': 'Bajar',
    'Убрать из списка': 'Quitar de la lista',
    '➕ Добавить канал из аккаунта…': '➕ Añadir canal de la cuenta…',
    'Все каналы аккаунта уже добавлены в список': 'Todos los canales de la cuenta ya están en la lista',
    'Сортировка онлайн': 'Ordenar en línea',
    'Алфавит': 'Alfabeto',
    'Зрители': 'Espectadores',
    'Поинты': 'Puntos',
    '👀 Больше': '👀 Más',
    '👀 Меньше': '👀 Menos',
    '💰 Больше': '💰 Más',
    '💰 Меньше': '💰 Menos',
    'Очистить поиск': 'Limpiar búsqueda',
    '⚪ Оффлайн-каналы': '⚪ Canales offline',
    'показать': 'mostrar',
    'скрыть': 'ocultar',
    ') — убраны из плана фарма': ') — fuera del plan de farmeo',
    'Если скрипт зайдёт на канал стримера или игры, дроп может снова начать качаться.': 'Un drop puede volver a progresar si el script entra en el canal del streamer o del juego.',
    'Мы просто убираем их из плана фарма. Если бот зайдёт на канал стримера или игры, дроп продолжит копиться.': 'Simplemente los quitamos del plan de farmeo. Si el bot entra en el canal del streamer o del juego, el drop sigue acumulando progreso.',
    '📝 Свой промт для ИИ (дополнительные инструкции)': '📝 Prompt personalizado para la IA (instrucciones extra)',
    'Например: учитывай статистику последних игр стримера и не ставь на исходы с коэффициентом ниже 1.25...': 'Por ejemplo: ten en cuenta las estadísticas recientes del streamer y no apuestes en resultados con cuota inferior a 1.25...',
    'Текст добавляется к стандартным правилам ИИ и требованиям к JSON-ответу. Оставь пустым, чтобы использовать стандартный промт.': 'El texto se añade a las reglas base de la IA y a los requisitos del formato JSON. Déjalo vacío para usar el prompt estándar.',
  },
  de: {
    '📊 Статистика поинтов (Дашборд)': '📊 Punkte-Statistik (Dashboard)',
    '⚙️ Все Настройки': '⚙️ Alle Einstellungen',
    'Выбранный аккаунт:': 'Ausgewähltes Konto:',
    '👥 Аккаунты': '👥 Konten',
    '🎯 Приоритет & IRC': '🎯 Priorität & IRC',
    '🎲 Ставки & ИИ': '🎲 Wetten & KI',
    '🔒 SSL / HTTPS': '🔒 SSL / HTTPS',
    '🚫 Блок-Лист': '🚫 Sperrliste',
    '⏱️ Anti-Detect': '⏱️ Anti-Detect',
    '🤖 Telegram': '🤖 Telegram',
    '💻 Экспорт Python': '💻 Python-Export',
    'Центр управления настройками и ИИ': 'Einstellungs- und KI-Zentrale',
    '🚀 Фарм/Бонусы': '🚀 Farm/Boni',
    '📊 Ставки ИИ': '📊 KI-Wetten',
    '🎁 Drops': '🎁 Drops',
    '⚙️ Системные': '⚙️ System',
    '▶️ Запустить все аккаунты': '▶️ Alle Konten starten',
    '⏸ Остановить все аккаунты': '⏸ Alle Konten stoppen',
    '🔙 К выбору аккаунтов': '🔙 Zurück zu Konten',
    'Сохранить': 'Speichern',
    'Отмена': 'Abbrechen',
    'Копировать': 'Kopieren',
    'Скопировано!': 'Kopiert!',
    'Скачать': 'Herunterladen',
    'Обновить': 'Aktualisieren',
    'Удалить': 'Löschen',
    'Добавить': 'Hinzufügen',
    'Онлайн': 'Online',
    'Оффлайн': 'Offline',
    'Баланс': 'Guthaben',
    'Сегодня': 'Heute',
    'Всего': 'Gesamt',
    'Статус': 'Status',
    'Канал': 'Kanal',
    'Стример': 'Streamer',
    'Очки': 'Punkte',
    'Прогресс': 'Fortschritt',
    'Запустить': 'Starten',
    'Остановить': 'Stoppen',
    'Пауза': 'Pause',
    'Продолжить': 'Fortsetzen',
    'Выход': 'Abmelden',
    'Настройки': 'Einstellungen',
    'Статистика': 'Statistik',
    'Логи': 'Protokolle',
    'Активные каналы': 'Aktive Kanäle',
    'Язык интерфейса': 'Sprache der Oberfläche',
    'Язык': 'Sprache',
    'Стрик': 'Streak',
    'Сундук': 'Truhe',
    'Рейд': 'Raid',
    'Упоминание': 'Erwähnung',
    'Отслеживаемые каналы аккаунта (': 'Verfolgte Kanäle des Kontos (',
    'Поиск стримера...': 'Streamer suchen...',
    'Синхронизировать': 'Synchronisieren',
    '🔤 Онлайн: по алфавиту A → Z': '🔤 Online: alphabetisch A → Z',
    '🔤 Онлайн: по алфавиту Z → A': '🔤 Online: alphabetisch Z → A',
    '👀 Онлайн: по зрителям (больше → меньше)': '👀 Online: Zuschauer (hoch → niedrig)',
    '👀 Онлайн: по зрителям (меньше → больше)': '👀 Online: Zuschauer (niedrig → hoch)',
    '💰 Онлайн: по поинтам (больше → меньше)': '💰 Online: Punkte (hoch → niedrig)',
    '💰 Онлайн: по поинтам (меньше → больше)': '💰 Online: Punkte (niedrig → hoch)',
    '⚪ Оффлайн-каналы всегда по алфавиту A→Z и скрыты — нажми на строку «Оффлайн-каналы», чтобы раскрыть.': '⚪ Offline-Kanäle sind immer A→Z sortiert und ausgeblendet — klicke auf „Offline-Kanäle“, um sie anzuzeigen.',
    'нажми, чтобы раскрыть': 'klicken zum Aufklappen',
    'нажми, чтобы скрыть': 'klicken zum Einklappen',
    '⚪ Оффлайн-каналы (': '⚪ Offline-Kanäle (',
    'Ничего не найдено': 'Nichts gefunden',
    'Нет каналов': 'Keine Kanäle',
    'Отключённые дропы (': 'Deaktivierte Drops (',
    ') — бот их не фармит и не забирает': ') — der Bot farmt und beansprucht sie nicht',
    '📺 Только для': '📺 Nur für',
    '🌍 Глобальная кампания': '🌍 Globale Kampagne',
    'Управление дропом': 'Drop-Verwaltung',
    'Дроп (фарм остановлен)': 'Drop (Farming gestoppt)',
    'Дроп:': 'Drop:',
    'Игра:': 'Spiel:',
    'Кампания:': 'Kampagne:',
    'Тип кампании:': 'Kampagnentyp:',
    'Осталось:': 'Verbleibend:',
    '▶ Возобновить': '▶ Fortsetzen',
    '▶ Возобновить фарм': '▶ Farming fortsetzen',
    '⏹ Остановить фарм': '⏹ Farming stoppen',
    'Винрейт ставок:': 'Wett-Winrate:',
    '📊 Учитывать винрейт ставок по каналу': '📊 Wett-Winrate des Kanals verwenden',
    '📋 Свой порядок каналов': '📋 Eigene Kanalreihenfolge',
    'Список пуст — добавьте каналы из аккаунта ниже': 'Liste ist leer — füge unten Kanäle aus dem Konto hinzu',
    'Выше': 'Nach oben',
    'Ниже': 'Nach unten',
    'Убрать из списка': 'Aus Liste entfernen',
    '➕ Добавить канал из аккаунта…': '➕ Kanal aus Konto hinzufügen…',
    'Все каналы аккаунта уже добавлены в список': 'Alle Kanäle des Kontos sind bereits in der Liste',
    'Сортировка онлайн': 'Online sortieren',
    'Алфавит': 'Alphabet',
    'Зрители': 'Zuschauer',
    'Поинты': 'Punkte',
    '👀 Больше': '👀 Mehr',
    '👀 Меньше': '👀 Weniger',
    '💰 Больше': '💰 Mehr',
    '💰 Меньше': '💰 Weniger',
    'Очистить поиск': 'Suche löschen',
    '⚪ Оффлайн-каналы': '⚪ Offline-Kanäle',
    'показать': 'anzeigen',
    'скрыть': 'ausblenden',
    ') — убраны из плана фарма': ') — aus dem Farmplan entfernt',
    'Если скрипт зайдёт на канал стримера или игры, дроп может снова начать качаться.': 'Ein Drop kann wieder Fortschritt sammeln, wenn das Skript den Kanal des Streamers oder des Spiels besucht.',
    'Мы просто убираем их из плана фарма. Если бот зайдёт на канал стримера или игры, дроп продолжит копиться.': 'Wir nehmen sie einfach aus dem Farmplan. Besucht der Bot den Kanal des Streamers oder des Spiels, sammelt der Drop weiter Fortschritt.',
    '📝 Свой промт для ИИ (дополнительные инструкции)': '📝 Eigener KI-Prompt (zusätzliche Anweisungen)',
    'Например: учитывай статистику последних игр стримера и не ставь на исходы с коэффициентом ниже 1.25...': 'Zum Beispiel: berücksichtige die letzten Spielstatistiken des Streamers und überspringe Outcomes mit Quoten unter 1.25...',
    'Текст добавляется к стандартным правилам ИИ и требованиям к JSON-ответу. Оставь пустым, чтобы использовать стандартный промт.': 'Der Text wird zu den Basisregeln der KI und den JSON-Formatvorgaben hinzugefügt. Leer lassen für den Standard-Prompt.',
  },
  zh: {
    '📊 Статистика поинтов (Дашборд)': '📊 积分统计（仪表盘）',
    '⚙️ Все Настройки': '⚙️ 全部设置',
    'Выбранный аккаунт:': '已选账号：',
    '👥 Аккаунты': '👥 账号',
    '🎯 Приоритет & IRC': '🎯 优先级与 IRC',
    '🎲 Ставки & ИИ': '🎲 投注与 AI',
    '🔒 SSL / HTTPS': '🔒 SSL / HTTPS',
    '🚫 Блок-Лист': '🚫 黑名单',
    '⏱️ Anti-Detect': '⏱️ 反检测',
    '🤖 Telegram': '🤖 Telegram',
    '💻 Экспорт Python': '💻 导出 Python',
    'Центр управления настройками и ИИ': '设置与 AI 控制中心',
    '🚀 Фарм/Бонусы': '🚀 挂机/奖励',
    '📊 Ставки ИИ': '📊 AI 投注',
    '🎁 Drops': '🎁 掉落',
    '⚙️ Системные': '⚙️ 系统',
    '▶️ Запустить все аккаунты': '▶️ 启动所有账号',
    '⏸ Остановить все аккаунты': '⏸ 停止所有账号',
    '🔙 К выбору аккаунтов': '🔙 返回账号选择',
    'Сохранить': '保存',
    'Отмена': '取消',
    'Копировать': '复制',
    'Скопировано!': '已复制！',
    'Скачать': '下载',
    'Обновить': '刷新',
    'Удалить': '删除',
    'Добавить': '添加',
    'Онлайн': '在线',
    'Оффлайн': '离线',
    'Баланс': '余额',
    'Сегодня': '今天',
    'Всего': '总计',
    'Статус': '状态',
    'Канал': '频道',
    'Стример': '主播',
    'Очки': '积分',
    'Прогресс': '进度',
    'Запустить': '启动',
    'Остановить': '停止',
    'Пауза': '暂停',
    'Продолжить': '继续',
    'Выход': '退出',
    'Настройки': '设置',
    'Статистика': '统计',
    'Логи': '日志',
    'Активные каналы': '活跃频道',
    'Язык интерфейса': '界面语言',
    'Язык': '语言',
    'Стрик': '连续观看',
    'Сундук': '宝箱',
    'Рейд': '突袭',
    'Упоминание': '提及',
    'Отслеживаемые каналы аккаунта (': '账号关注的频道 (',
    'Поиск стримера...': '搜索主播...',
    'Синхронизировать': '同步',
    '🔤 Онлайн: по алфавиту A → Z': '🔤 在线：按字母 A → Z',
    '🔤 Онлайн: по алфавиту Z → A': '🔤 在线：按字母 Z → A',
    '👀 Онлайн: по зрителям (больше → меньше)': '👀 在线：观众数（多 → 少）',
    '👀 Онлайн: по зрителям (меньше → больше)': '👀 在线：观众数（少 → 多）',
    '💰 Онлайн: по поинтам (больше → меньше)': '💰 在线：积分（多 → 少）',
    '💰 Онлайн: по поинтам (меньше → больше)': '💰 在线：积分（少 → 多）',
    '⚪ Оффлайн-каналы всегда по алфавиту A→Z и скрыты — нажми на строку «Оффлайн-каналы», чтобы раскрыть.': '⚪ 离线频道始终按 A→Z 排序并默认隐藏——点击“离线频道”行展开。',
    'нажми, чтобы раскрыть': '点击展开',
    'нажми, чтобы скрыть': '点击收起',
    '⚪ Оффлайн-каналы (': '⚪ 离线频道 (',
    'Ничего не найдено': '未找到内容',
    'Нет каналов': '没有频道',
    'Отключённые дропы (': '已停用的掉落 (',
    ') — бот их не фармит и не забирает': ') — 机器人不会挂机或领取它们',
    '📺 Только для': '📺 仅限',
    '🌍 Глобальная кампания': '🌍 全球活动',
    'Управление дропом': '掉落管理',
    'Дроп (фарм остановлен)': '掉落（已停止挂机）',
    'Дроп:': '掉落：',
    'Игра:': '游戏：',
    'Кампания:': '活动：',
    'Тип кампании:': '活动类型：',
    'Осталось:': '剩余：',
    '▶ Возобновить': '▶ 恢复',
    '▶ Возобновить фарм': '▶ 恢复挂机',
    '⏹ Остановить фарм': '⏹ 停止挂机',
    'Винрейт ставок:': '投注胜率：',
    '📊 Учитывать винрейт ставок по каналу': '📊 使用频道投注胜率',
    '📋 Свой порядок каналов': '📋 自定义频道顺序',
    'Список пуст — добавьте каналы из аккаунта ниже': '列表为空——请在下方从账号添加频道',
    'Выше': '上移',
    'Ниже': '下移',
    'Убрать из списка': '从列表移除',
    '➕ Добавить канал из аккаунта…': '➕ 从账号添加频道…',
    'Все каналы аккаунта уже добавлены в список': '账号的所有频道都已在列表中',
    'Сортировка онлайн': '在线排序',
    'Алфавит': '字母',
    'Зрители': '观众',
    'Поинты': '积分',
    '👀 Больше': '👀 多',
    '👀 Меньше': '👀 少',
    '💰 Больше': '💰 多',
    '💰 Меньше': '💰 少',
    'Очистить поиск': '清除搜索',
    '⚪ Оффлайн-каналы': '⚪ 离线频道',
    'показать': '显示',
    'скрыть': '隐藏',
    ') — убраны из плана фарма': ') — 已从挂机计划中移除',
    'Если скрипт зайдёт на канал стримера или игры, дроп может снова начать качаться.': '如果脚本进入主播或游戏频道，掉落的进度可能会重新开始累计。',
    'Мы просто убираем их из плана фарма. Если бот зайдёт на канал стримера или игры, дроп продолжит копиться.': '我们只是把它们从挂机计划中移除。如果机器人进入主播或游戏频道，掉落会继续累计进度。',
    '📝 Свой промт для ИИ (дополнительные инструкции)': '📝 自定义 AI 提示词（附加指令）',
    'Например: учитывай статистику последних игр стримера и не ставь на исходы с коэффициентом ниже 1.25...': '例如：考虑主播最近的游戏数据，跳过赔率低于 1.25 的结果...',
    'Текст добавляется к стандартным правилам ИИ и требованиям к JSON-ответу. Оставь пустым, чтобы использовать стандартный промт.': '该文本会附加到 AI 基础规则和 JSON 格式要求中。留空则使用默认提示词。',
  },
  fr: {
    '📊 Статистика поинтов (Дашборд)': '📊 Statistiques de points (Tableau de bord)',
    '⚙️ Все Настройки': '⚙️ Tous les réglages',
    'Выбранный аккаунт:': 'Compte sélectionné :',
    '👥 Аккаунты': '👥 Comptes',
    '🎯 Приоритет & IRC': '🎯 Priorité & IRC',
    '🎲 Ставки & ИИ': '🎲 Paris & IA',
    '🔒 SSL / HTTPS': '🔒 SSL / HTTPS',
    '🚫 Блок-Лист': '🚫 Liste noire',
    '⏱️ Anti-Detect': '⏱️ Anti-Detect',
    '🤖 Telegram': '🤖 Telegram',
    '💻 Экспорт Python': '💻 Export Python',
    'Центр управления настройками и ИИ': 'Centre de réglages et d’IA',
    '🚀 Фарм/Бонусы': '🚀 Farm/Bonus',
    '📊 Ставки ИИ': '📊 Paris IA',
    '🎁 Drops': '🎁 Drops',
    '⚙️ Системные': '⚙️ Système',
    '▶️ Запустить все аккаунты': '▶️ Démarrer tous les comptes',
    '⏸ Остановить все аккаунты': '⏸ Arrêter tous les comptes',
    '🔙 К выбору аккаунтов': '🔙 Retour aux comptes',
    'Сохранить': 'Enregistrer',
    'Отмена': 'Annuler',
    'Копировать': 'Copier',
    'Скопировано!': 'Copié !',
    'Скачать': 'Télécharger',
    'Обновить': 'Actualiser',
    'Удалить': 'Supprimer',
    'Добавить': 'Ajouter',
    'Онлайн': 'En ligne',
    'Оффлайн': 'Hors ligne',
    'Баланс': 'Solde',
    'Сегодня': 'Aujourd’hui',
    'Всего': 'Total',
    'Статус': 'Statut',
    'Канал': 'Chaîne',
    'Стример': 'Streamer',
    'Очки': 'Points',
    'Прогресс': 'Progression',
    'Запустить': 'Démarrer',
    'Остановить': 'Arrêter',
    'Пауза': 'Pause',
    'Продолжить': 'Reprendre',
    'Выход': 'Déconnexion',
    'Настройки': 'Réglages',
    'Статистика': 'Statistiques',
    'Логи': 'Journaux',
    'Активные каналы': 'Chaînes actives',
    'Язык интерфейса': 'Langue de l’interface',
    'Язык': 'Langue',
    'Стрик': 'Série',
    'Сундук': 'Coffre',
    'Рейд': 'Raid',
    'Упоминание': 'Mention',
    'Отслеживаемые каналы аккаунта (': 'Chaînes suivies du compte (',
    'Поиск стримера...': 'Rechercher un streamer...',
    'Синхронизировать': 'Synchroniser',
    '🔤 Онлайн: по алфавиту A → Z': '🔤 En ligne : alphabétique A → Z',
    '🔤 Онлайн: по алфавиту Z → A': '🔤 En ligne : alphabétique Z → A',
    '👀 Онлайн: по зрителям (больше → меньше)': '👀 En ligne : spectateurs (plus → moins)',
    '👀 Онлайн: по зрителям (меньше → больше)': '👀 En ligne : spectateurs (moins → plus)',
    '💰 Онлайн: по поинтам (больше → меньше)': '💰 En ligne : points (plus → moins)',
    '💰 Онлайн: по поинтам (меньше → больше)': '💰 En ligne : points (moins → plus)',
    '⚪ Оффлайн-каналы всегда по алфавиту A→Z и скрыты — нажми на строку «Оффлайн-каналы», чтобы раскрыть.': '⚪ Les chaînes hors ligne sont toujours triées A→Z et masquées — cliquez sur la ligne « Chaînes hors ligne » pour les afficher.',
    'нажми, чтобы раскрыть': 'cliquer pour afficher',
    'нажми, чтобы скрыть': 'cliquer pour masquer',
    '⚪ Оффлайн-каналы (': '⚪ Chaînes hors ligne (',
    'Ничего не найдено': 'Rien trouvé',
    'Нет каналов': 'Aucune chaîne',
    'Отключённые дропы (': 'Drops désactivés (',
    ') — бот их не фармит и не забирает': ') — le bot ne les farme pas et ne les réclame pas',
    '📺 Только для': '📺 Uniquement pour',
    '🌍 Глобальная кампания': '🌍 Campagne globale',
    'Управление дропом': 'Gestion du drop',
    'Дроп (фарм остановлен)': 'Drop (farm arrêté)',
    'Дроп:': 'Drop :',
    'Игра:': 'Jeu :',
    'Кампания:': 'Campagne :',
    'Тип кампании:': 'Type de campagne :',
    'Осталось:': 'Restant :',
    '▶ Возобновить': '▶ Reprendre',
    '▶ Возобновить фарм': '▶ Reprendre le farm',
    '⏹ Остановить фарм': '⏹ Arrêter le farm',
    'Винрейт ставок:': 'Taux de victoire des paris :',
    '📊 Учитывать винрейт ставок по каналу': '📊 Utiliser le taux de victoire des paris de la chaîne',
    '📋 Свой порядок каналов': '📋 Ordre personnalisé des chaînes',
    'Список пуст — добавьте каналы из аккаунта ниже': 'La liste est vide — ajoutez des chaînes du compte ci-dessous',
    'Выше': 'Monter',
    'Ниже': 'Descendre',
    'Убрать из списка': 'Retirer de la liste',
    '➕ Добавить канал из аккаунта…': '➕ Ajouter une chaîne du compte…',
    'Все каналы аккаунта уже добавлены в список': 'Toutes les chaînes du compte sont déjà dans la liste',
    'Сортировка онлайн': 'Trier en ligne',
    'Алфавит': 'Alphabet',
    'Зрители': 'Spectateurs',
    'Поинты': 'Points',
    '👀 Больше': '👀 Plus',
    '👀 Меньше': '👀 Moins',
    '💰 Больше': '💰 Plus',
    '💰 Меньше': '💰 Moins',
    'Очистить поиск': 'Effacer la recherche',
    '⚪ Оффлайн-каналы': '⚪ Chaînes hors ligne',
    'показать': 'afficher',
    'скрыть': 'masquer',
    ') — убраны из плана фарма': ') — retirés du plan de farm',
    'Если скрипт зайдёт на канал стримера или игры, дроп может снова начать качаться.': 'Un drop peut recommencer à progresser si le script visite la chaîne du streamer ou du jeu.',
    'Мы просто убираем их из плана фарма. Если бот зайдёт на канал стримера или игры, дроп продолжит копиться.': 'On les retire simplement du plan de farm. Si le bot visite la chaîne du streamer ou du jeu, le drop continue à cumuler sa progression.',
    '📝 Свой промт для ИИ (дополнительные инструкции)': '📝 Prompt IA personnalisé (instructions supplémentaires)',
    'Например: учитывай статистику последних игр стримера и не ставь на исходы с коэффициентом ниже 1.25...': 'Par exemple : tiens compte des statistiques récentes du streamer et ignore les issues avec une cote inférieure à 1.25...',
    'Текст добавляется к стандартным правилам ИИ и требованиям к JSON-ответу. Оставь пустым, чтобы использовать стандартный промт.': 'Ce texte est ajouté aux règles de base de l’IA et aux exigences du format JSON. Laisse vide pour utiliser le prompt par défaut.',
  },
};

/** Переводы новых блоков (слоты, графики дохода, квесты, новые события Telegram). */
const EXTRA_UI_DICT: Record<Exclude<Language, 'ru'>, Record<string, string>> = {
  en: {
    '🎯 Квесты Twitch:': '🎯 Twitch quests:',
    'Доход и статистика поинтов': 'Earnings and points stats',
    'Период графика': 'Chart period',
    '1 ч': '1h',
    '24 ч': '24h',
    '7 дн.': '7d',
    '30 дн.': '30d',
    'Получено за период': 'Earned in period',
    'Проиграно за период': 'Lost in period',
    'Чистыми за период': 'Net in period',
    'Учёт квестов и бейджей Twitch': 'Track Twitch quests and badges',
    'Следит за глобальными квестами (RewardCampaigns/RewardProgress): пишет в лог старт, пороги 25/50/75%, завершение и новые бейджи.':
      'Follows global quests (RewardCampaigns/RewardProgress): logs quest start, 25/50/75% milestones, completion and new badges.',
    'Приоритет watch-minute квестов': 'Prioritize watch-minute quests',
    'Если стрики и дропы не занимают слот, свободный слот отдаётся живому каналу с игрой из незавершённого квеста. Общие квесты (sitewide) идут сами и слот не занимают.':
      'If streaks and drops leave a slot free, it goes to a live channel playing a game from an unfinished quest. Sitewide quests progress on their own and do not take a slot.',
    'Прогресс квестов Twitch (REWARD_PROGRESS)': 'Twitch quest progress (REWARD_PROGRESS)',
    'Старт, пороги 25/50/75% и завершение глобальных квестов за просмотр (бейджи Twitch)':
      'Quest start, 25/50/75% milestones and completion for global watch quests (Twitch badges)',
    'Получен бейдж Twitch (BADGE_EARNED)': 'Twitch badge earned (BADGE_EARNED)',
    'Аккаунт получил новый глобальный бейдж Twitch за квест': 'The account earned a new global Twitch badge from a quest',
    'Проблема с подключением / токеном (CONNECTION_PROBLEM)': 'Connection / token problem (CONNECTION_PROBLEM)',
    'Эскалация: PubSub не подключён 5/15 мин, OAuth-токен или монитор не запускаются после нескольких попыток':
      'Escalation: PubSub down for 5/15 min, or OAuth token / monitor fails to start after several attempts',
  },
  es: {
    '🎯 Квесты Twitch:': '🎯 Misiones de Twitch:',
    'Доход и статистика поинтов': 'Ingresos y estadísticas de puntos',
    'Период графика': 'Periodo del gráfico',
    '1 ч': '1 h',
    '24 ч': '24 h',
    '7 дн.': '7 d',
    '30 дн.': '30 d',
    'Получено за период': 'Ganado en el periodo',
    'Проиграно за период': 'Perdido en el periodo',
    'Чистыми за период': 'Neto en el periodo',
    'Учёт квестов и бейджей Twitch': 'Seguir misiones e insignias de Twitch',
    'Следит за глобальными квестами (RewardCampaigns/RewardProgress): пишет в лог старт, пороги 25/50/75%, завершение и новые бейджи.':
      'Sigue las misiones globales (RewardCampaigns/RewardProgress): registra el inicio, los hitos 25/50/75 %, la finalización y las nuevas insignias.',
    'Приоритет watch-minute квестов': 'Priorizar misiones de minutos vistos',
    'Если стрики и дропы не занимают слот, свободный слот отдаётся живому каналу с игрой из незавершённого квеста. Общие квесты (sitewide) идут сами и слот не занимают.':
      'Si las rachas y los drops dejan una ranura libre, se asigna a un canal en directo con un juego de una misión sin terminar. Las misiones generales (sitewide) avanzan solas y no ocupan ranura.',
    'Прогресс квестов Twitch (REWARD_PROGRESS)': 'Progreso de misiones de Twitch (REWARD_PROGRESS)',
    'Старт, пороги 25/50/75% и завершение глобальных квестов за просмотр (бейджи Twitch)':
      'Inicio, hitos 25/50/75 % y finalización de misiones globales de visualización (insignias de Twitch)',
    'Получен бейдж Twitch (BADGE_EARNED)': 'Insignia de Twitch obtenida (BADGE_EARNED)',
    'Аккаунт получил новый глобальный бейдж Twitch за квест': 'La cuenta obtuvo una nueva insignia global de Twitch por una misión',
    'Проблема с подключением / токеном (CONNECTION_PROBLEM)': 'Problema de conexión / token (CONNECTION_PROBLEM)',
    'Эскалация: PubSub не подключён 5/15 мин, OAuth-токен или монитор не запускаются после нескольких попыток':
      'Escalado: PubSub caído 5/15 min, o el token OAuth / monitor no arranca tras varios intentos',
  },
  de: {
    '🎯 Квесты Twitch:': '🎯 Twitch-Quests:',
    'Доход и статистика поинтов': 'Einnahmen und Punkte-Statistik',
    'Период графика': 'Zeitraum des Diagramms',
    '1 ч': '1 Std.',
    '24 ч': '24 Std.',
    '7 дн.': '7 T.',
    '30 дн.': '30 T.',
    'Получено за период': 'Im Zeitraum verdient',
    'Проиграно за период': 'Im Zeitraum verloren',
    'Чистыми за период': 'Netto im Zeitraum',
    'Учёт квестов и бейджей Twitch': 'Twitch-Quests und Abzeichen verfolgen',
    'Следит за глобальными квестами (RewardCampaigns/RewardProgress): пишет в лог старт, пороги 25/50/75%, завершение и новые бейджи.':
      'Verfolgt globale Quests (RewardCampaigns/RewardProgress): protokolliert Start, 25/50/75 %-Meilensteine, Abschluss und neue Abzeichen.',
    'Приоритет watch-minute квестов': 'Watch-Minuten-Quests bevorzugen',
    'Если стрики и дропы не занимают слот, свободный слот отдаётся живому каналу с игрой из незавершённого квеста. Общие квесты (sitewide) идут сами и слот не занимают.':
      'Wenn Streaks und Drops einen Slot freilassen, geht er an einen Live-Kanal mit einem Spiel aus einer offenen Quest. Seitenweite Quests laufen von selbst und belegen keinen Slot.',
    'Прогресс квестов Twitch (REWARD_PROGRESS)': 'Twitch-Quest-Fortschritt (REWARD_PROGRESS)',
    'Старт, пороги 25/50/75% и завершение глобальных квестов за просмотр (бейджи Twitch)':
      'Start, 25/50/75 %-Meilensteine und Abschluss globaler Watch-Quests (Twitch-Abzeichen)',
    'Получен бейдж Twitch (BADGE_EARNED)': 'Twitch-Abzeichen erhalten (BADGE_EARNED)',
    'Аккаунт получил новый глобальный бейдж Twitch за квест': 'Das Konto hat ein neues globales Twitch-Abzeichen aus einer Quest erhalten',
    'Проблема с подключением / токеном (CONNECTION_PROBLEM)': 'Verbindungs-/Token-Problem (CONNECTION_PROBLEM)',
    'Эскалация: PubSub не подключён 5/15 мин, OAuth-токен или монитор не запускаются после нескольких попыток':
      'Eskalation: PubSub 5/15 Min. getrennt oder OAuth-Token/Monitor startet nach mehreren Versuchen nicht',
  },
  zh: {
    '🎯 Квесты Twitch:': '🎯 Twitch 任务：',
    'Доход и статистика поинтов': '收益与积分统计',
    'Период графика': '图表周期',
    '1 ч': '1 小时',
    '24 ч': '24 小时',
    '7 дн.': '7 天',
    '30 дн.': '30 天',
    'Получено за период': '期间获得',
    'Проиграно за период': '期间损失',
    'Чистыми за период': '期间净收益',
    'Учёт квестов и бейджей Twitch': '跟踪 Twitch 任务和徽章',
    'Следит за глобальными квестами (RewardCampaigns/RewardProgress): пишет в лог старт, пороги 25/50/75%, завершение и новые бейджи.':
      '跟踪全球任务（RewardCampaigns/RewardProgress）：记录任务开始、25/50/75% 里程碑、完成和新徽章。',
    'Приоритет watch-minute квестов': '优先观看分钟任务',
    'Если стрики и дропы не занимают слот, свободный слот отдаётся живому каналу с игрой из незавершённого квеста. Общие квесты (sitewide) идут сами и слот не занимают.':
      '如果连击和掉宝没有占满槽位，空闲槽位会给正在玩未完成任务游戏的直播频道。全站任务（sitewide）会自动推进，不占用槽位。',
    'Прогресс квестов Twitch (REWARD_PROGRESS)': 'Twitch 任务进度（REWARD_PROGRESS）',
    'Старт, пороги 25/50/75% и завершение глобальных квестов за просмотр (бейджи Twitch)':
      '全球观看任务的开始、25/50/75% 里程碑和完成（Twitch 徽章）',
    'Получен бейдж Twitch (BADGE_EARNED)': '已获得 Twitch 徽章（BADGE_EARNED）',
    'Аккаунт получил новый глобальный бейдж Twitch за квест': '账号通过任务获得了新的全球 Twitch 徽章',
    'Проблема с подключением / токеном (CONNECTION_PROBLEM)': '连接/令牌问题（CONNECTION_PROBLEM）',
    'Эскалация: PubSub не подключён 5/15 мин, OAuth-токен или монитор не запускаются после нескольких попыток':
      '升级提醒：PubSub 断开 5/15 分钟，或 OAuth 令牌/监控多次启动失败',
  },
  fr: {
    '🎯 Квесты Twitch:': '🎯 Quêtes Twitch :',
    'Доход и статистика поинтов': 'Revenus et statistiques de points',
    'Период графика': 'Période du graphique',
    '1 ч': '1 h',
    '24 ч': '24 h',
    '7 дн.': '7 j',
    '30 дн.': '30 j',
    'Получено за период': 'Gagné sur la période',
    'Проиграно за период': 'Perdu sur la période',
    'Чистыми за период': 'Net sur la période',
    'Учёт квестов и бейджей Twitch': 'Suivre les quêtes et badges Twitch',
    'Следит за глобальными квестами (RewardCampaigns/RewardProgress): пишет в лог старт, пороги 25/50/75%, завершение и новые бейджи.':
      'Suit les quêtes globales (RewardCampaigns/RewardProgress) : journalise le début, les paliers 25/50/75 %, la fin et les nouveaux badges.',
    'Приоритет watch-minute квестов': 'Prioriser les quêtes en minutes de visionnage',
    'Если стрики и дропы не занимают слот, свободный слот отдаётся живому каналу с игрой из незавершённого квеста. Общие квесты (sitewide) идут сами и слот не занимают.':
      'Si les séries et les drops laissent un emplacement libre, il va à une chaîne en direct dont le jeu correspond à une quête inachevée. Les quêtes générales (sitewide) avancent seules et ne prennent pas d’emplacement.',
    'Прогресс квестов Twitch (REWARD_PROGRESS)': 'Progression des quêtes Twitch (REWARD_PROGRESS)',
    'Старт, пороги 25/50/75% и завершение глобальных квестов за просмотр (бейджи Twitch)':
      'Début, paliers 25/50/75 % et fin des quêtes globales de visionnage (badges Twitch)',
    'Получен бейдж Twitch (BADGE_EARNED)': 'Badge Twitch obtenu (BADGE_EARNED)',
    'Аккаунт получил новый глобальный бейдж Twitch за квест': 'Le compte a obtenu un nouveau badge global Twitch grâce à une quête',
    'Проблема с подключением / токеном (CONNECTION_PROBLEM)': 'Problème de connexion / token (CONNECTION_PROBLEM)',
    'Эскалация: PubSub не подключён 5/15 мин, OAuth-токен или монитор не запускаются после нескольких попыток':
      'Escalade : PubSub coupé 5/15 min, ou jeton OAuth / moniteur qui ne démarre pas après plusieurs essais',
  },
};

const translatedNodes = new Set<Text>();
const nodeOriginals = new WeakMap<Text, string>();
const nodeLastTranslated = new WeakMap<Text, string>();
const translatedAttrs = new Map<Element, Map<string, string>>();
const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'CODE', 'PRE', 'TEXTAREA']);

function lookup(text: string, lang: Language): string | null {
  if (lang === 'ru') return null;
  // Если для языка нет фразы — показываем английскую, а не русскую.
  return (
    UI_DICT[lang]?.[text] ??
    EXTRA_UI_DICT[lang]?.[text] ??
    UI_DICT.en[text] ??
    EXTRA_UI_DICT.en[text] ??
    null
  );
}

function translateTextNode(node: Text, lang: Language): void {
  const parent = node.parentElement;
  if (!parent || SKIP_TAGS.has(parent.tagName) || parent.closest('[data-no-i18n]')) return;

  const raw = node.nodeValue ?? '';
  const trimmed = raw.trim();
  if (!trimmed) return;

  const translated = lookup(trimmed, lang);
  if (!translated || translated === trimmed) return;

  // Если React заменил текст другим русским значением — запоминаем новый оригинал.
  const last = nodeLastTranslated.get(node);
  if (!nodeOriginals.has(node) || (last !== undefined && raw !== last)) {
    nodeOriginals.set(node, raw);
  }
  translatedNodes.add(node);
  const nextRaw = raw.replace(trimmed, translated);
  nodeLastTranslated.set(node, nextRaw);
  node.nodeValue = nextRaw;
}

function translateElement(el: Element, lang: Language): void {
  if (el.closest('[data-no-i18n]')) return;

  for (const attr of ATTRS) {
    const value = el.getAttribute(attr);
    if (!value) continue;
    const translated = lookup(value.trim(), lang);
    if (!translated) continue;

    let saved = translatedAttrs.get(el);
    if (!saved) {
      saved = new Map();
      translatedAttrs.set(el, saved);
    }
    if (!saved.has(attr)) saved.set(attr, value);
    el.setAttribute(attr, translated);
  }
}

function translateTree(root: Node, lang: Language): void {
  if (root.nodeType === Node.TEXT_NODE) {
    translateTextNode(root as Text, lang);
    return;
  }
  if (!(root instanceof Element) && root.nodeType !== Node.DOCUMENT_NODE) return;

  if (root instanceof Element) translateElement(root, lang);

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let current: Node | null = walker.nextNode();
  while (current) {
    if (current.nodeType === Node.TEXT_NODE) translateTextNode(current as Text, lang);
    else translateElement(current as Element, lang);
    current = walker.nextNode();
  }
}

function restoreAll(): void {
  for (const node of translatedNodes) {
    const original = nodeOriginals.get(node);
    if (original !== undefined) node.nodeValue = original;
  }
  translatedNodes.clear();

  for (const [el, attrs] of translatedAttrs) {
    for (const [attr, value] of attrs) el.setAttribute(attr, value);
  }
  translatedAttrs.clear();
}

/** Переводит интерфейс на выбранный язык и следит за новыми элементами. */
export function useDomTranslation(language: Language): void {
  useEffect(() => {
    if (typeof document === 'undefined') return;

    restoreAll();
    if (language === 'ru') return;

    let applying = false;
    const apply = (root: Node) => {
      applying = true;
      translateTree(root, language);
      applying = false;
    };

    apply(document.body);

    const observer = new MutationObserver((mutations) => {
      if (applying) return;
      for (const mutation of mutations) {
        if (mutation.type === 'characterData' && mutation.target.nodeType === Node.TEXT_NODE) {
          translateTextNode(mutation.target as Text, language);
        } else if (mutation.type === 'childList') {
          for (const node of Array.from(mutation.addedNodes)) apply(node);
        }
      }
    });

    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      restoreAll();
    };
  }, [language]);
}
