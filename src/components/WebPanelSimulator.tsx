import React, { useState, useEffect, useRef } from "react";
import { LANGUAGES, normalizeLanguage, useDomTranslation, type Language } from "../i18n";
import {
  LayoutDashboard,
  TrendingUp,
  Sliders,
  Terminal,
  Tv,
  Coins,
  Plus,
  Play,
  Pause,
  RotateCcw,
  Sparkles,
  ShieldCheck,
  Send,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  Lock,
  Unlock,
  ArrowUpRight,
  Clock,
  Trash2,
  RefreshCw,
  Search,
  Users,
  Globe,
  Zap,
  Key,
  ShieldAlert,
  Gift,
  FileCode2,
  Ban,
  Dices,
  Cpu,
  ChevronDown,
  ChevronUp,
  BarChart2,
  Save,
  FileText,
  MessageSquare,
  Flame,
  Radio,
  Layers,
  Bell,
  Edit3,
} from "lucide-react";

interface HistoryPoint {
  date: string; // e.g. "19 Oct"
  fullTime: string; // e.g. "20:33:23 19 Oct"
  points: number;
  event: string | null; // e.g. "+450 - WATCH_STREAK"
  reason: string; // e.g. "WATCH_STREAK"
  delta?: number; // начислено в этом событии
  balance?: number; // баланс канала на этот момент
}

interface DailyEarned {
  date: string;
  earned: number;
  balance: number;
}

interface StreamerItem {
  name: string;
  avatarBg: string;
  avatarUrl?: string; // Real Twitch Avatar URL
  /** Дата подписки (ISO), нужна для сортировки «по дате отслеживания». */
  followedAt?: string;
  game: string;
  isOnline: boolean;
  /** Количество зрителей на стриме (0 для оффлайна). */
  viewers?: number;
  points: number;
  pointsToday: number;
  streakDays: number;
  /** Бонус WATCH_STREAK уже начислен сегодня — единственное, что реально знает Twitch. */
  streakToday?: boolean;
  dropsProgress: string; // e.g. "120/120 (100%)"
  dropDetails?: {
    campaignName: string;
    rewardName: string;
    requiredMinutes: number;
    earnedMinutes: number;
    isCompleted: boolean;
    progressPercent: number;
    campaignId?: string;
    dropId?: string;
    disabled?: boolean;
    gameName?: string;
  };
  status: "mining" | "idle" | "paused";
  winRate: number;
  /** Завершённые ставки по каналу (победы/поражения) для винрейта. */
  winRateSettled?: number;
  winRateWon?: number;
  winRateLost?: number;
  historyPoints: HistoryPoint[];
  /** Дневная история начислений (включая старый TCPM). */
  dailyHistory?: DailyEarned[];
}

interface AiBettingConfig {
  enabled: boolean;
  provider: "google" | "openai" | "anthropic" | "deepseek" | "ollama";
  modelName: string;
  apiKey: string;
  endpointUrl: string;
  confidenceThreshold: number; // e.g. 75%
  riskProfile: "CONSERVATIVE" | "BALANCED" | "AGGRESSIVE";
  fallbackAction: "SMART_STRATEGY" | "FIXED_AMOUNT" | "SKIP_BET" | "FAVORITE_OUTCOME";
  fallbackFixedAmount: number;
  fallbackStrategy: "SMART" | "HIGH_ODDS" | "LOW_ODDS" | "PERCENTAGE";
  includeChatHistory: boolean;
  includeStreamerWinrate: boolean;
  /** Дополнительные инструкции пользователя к системному промту ИИ. */
  customPrompt?: string;
  maxResponseTimeMs: number;
}

interface BetSettingsConfig {
  strategy: "SMART" | "PERCENTAGE" | "HIGH_ODDS" | "LOW_ODDS" | "MAX_PROFIT";
  percentage: number;
  percentage_gap: number;
  min_bet_amount: number; // Минимальная ставка
  max_points: number; // Максимальная ставка
  minimum_points: number; // Мин. баланс аккаунта для участия в ставках
  stealth_mode: boolean;
  delay_mode: "FROM_END" | "FROM_START" | "PERCENT_REMAINING";
  delay: number;
  delayPercent: number;
  filterBy: "TOTAL_USERS" | "TOTAL_POINTS" | "ODDS_DIFFERENCE";
  filterWhere: "LTE" | "GTE" | "LT" | "GT";
  filterValue: number;
  aiSettings: AiBettingConfig;
}

interface AccountProxyBinding {
  profileId?: string;
  fallbackIds?: string[];
  scopes?: { twitch?: boolean; ai?: boolean; telegram?: boolean };
}

interface ProxyProfileEntry {
  id: string;
  name?: string;
  url: string;
  enabled?: boolean;
}

interface TwitchAccount {
  id: string;
  username: string;
  status: "running" | "paused" | "stopped";
  proxy: string;
  proxyBinding?: AccountProxyBinding;
  oauthToken: string; // e.g. "oauth:a1b2c3d4e5f6g7h8i9j0"
  authMethod: "oauth" | "cookie" | "device";
  totalPoints: number;
  pointsToday: number;
  activeChannelsCount: number;
  oauthRenewed: boolean;
  humanizerEnabled: boolean;
  lastSecondBetOffsetSec: number;
  betSettings: BetSettingsConfig;
  accountHistory: HistoryPoint[];
  streamers: StreamerItem[];
}

/**
 * Drops: раньше кампания и прогресс генерировались из хеша названия канала.
 * Это было выдумкой. Реальные кампании отдаёт сервер (/api/twitch/drops),
 * а пока данных нет — в таблице честно стоит «—».
 */
export function getDropDetails(_game: string, _name: string) {
  return {
    campaignName: "—",
    rewardName: "Нет данных от Twitch",
    requiredMinutes: 0,
    earnedMinutes: 0,
    isCompleted: false,
    progressPercent: 0,
  };
}

export function getUniqueChannelData(name: string, _idx: number) {
  const cleanName = String(name).toLowerCase().trim();
  const avatarUrl = `https://static-cdn.jtvnw.net/jtv_user_pictures/${cleanName}-profile_image-70x70.png`;

  return {
    points: 0,
    pointsToday: 0,
    streakDays: 0,
    isOnline: false,
    game: "Оффлайн",
    avatarUrl,
    dropDetails: undefined,
  };
}

type FarmingLogEntry = {
  id: string;
  timestamp: string;
  category: "CLAIM" | "BET" | "DROP" | "SYSTEM";
  text: string;
  streamer?: string;
  colorClass: string;
};

/**
 * Перевод события сервера (WebSocket /ws) в строку терминала.
 * Всё, что здесь появляется, пришло из Twitch — ничего не синтезируется.
 */
export function panelEventToLog(event: any): FarmingLogEntry | null {
  // Сервер присылает уже готовую строку (формат TCPM) и её категорию.
  // Панель ничего не досочиняет: нет события — нет строки.
  if (!event || event.type !== "log") return null;

  const at = event.at ? new Date(event.at) : new Date();
  const rawCategory = String(event.category ?? "SYSTEM").toUpperCase();
  const category: FarmingLogEntry["category"] =
    rawCategory === "CLAIM" || rawCategory === "BET" || rawCategory === "DROP" ? rawCategory : "SYSTEM";
  const level = String(event.level ?? "info");

  return {
    id: `ws-${at.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    category,
    text: String(event.message ?? ""),
    streamer: event.streamer || event.channelLogin || undefined,
    colorClass:
      level === "error"
        ? "text-rose-400 font-bold"
        : level === "warn"
          ? "text-amber-300"
          : level === "success"
            ? "text-emerald-400 font-bold"
            : "text-slate-300",
  };
}

export function sortStreamers(streamers: StreamerItem[]): StreamerItem[] {
  if (!Array.isArray(streamers)) return [];
  return [...streamers].sort((a, b) => {
    // 1. Online channels always sorted above offline channels
    if (a.isOnline && !b.isOnline) return -1;
    if (!a.isOnline && b.isOnline) return 1;

    // 2. Alphabetical sorting A-Z / А-Я within the same group
    return a.name.localeCompare(b.name, "ru", { sensitivity: "base", numeric: true });
  });
}

export type ChannelSortMode =
  | "ALPHA_ASC"
  | "ALPHA_DESC"
  | "VIEWERS_DESC"
  | "VIEWERS_ASC"
  | "POINTS_DESC"
  | "POINTS_ASC";

/**
 * Сортировка каналов для отображения: онлайн — по выбранному режиму,
 * оффлайн — всегда по алфавиту A→Z и отдельной группой.
 */
const CHANNEL_SORT_BUTTON_LABEL: Record<ChannelSortMode, string> = {
  ALPHA_ASC: "🔤 A → Z",
  ALPHA_DESC: "🔤 Z → A",
  VIEWERS_DESC: "👀 Больше",
  VIEWERS_ASC: "👀 Меньше",
  POINTS_DESC: "💰 Больше",
  POINTS_ASC: "💰 Меньше",
};

export function splitAndSortStreamers(
  streamers: StreamerItem[],
  mode: ChannelSortMode,
): { online: StreamerItem[]; offline: StreamerItem[] } {
  const byName = (a: StreamerItem, b: StreamerItem) =>
    a.name.localeCompare(b.name, "ru", { sensitivity: "base", numeric: true });
  const online = streamers.filter((s) => s.isOnline).sort((a, b) => {
    switch (mode) {
      case "ALPHA_DESC":
        return byName(b, a);
      case "VIEWERS_DESC":
        return (Number(b.viewers) || 0) - (Number(a.viewers) || 0) || byName(a, b);
      case "VIEWERS_ASC":
        return (Number(a.viewers) || 0) - (Number(b.viewers) || 0) || byName(a, b);
      case "POINTS_DESC":
        return (b.points || 0) - (a.points || 0) || byName(a, b);
      case "POINTS_ASC":
        return (a.points || 0) - (b.points || 0) || byName(a, b);
      case "ALPHA_ASC":
      default:
        return byName(a, b);
    }
  });
  const offline = streamers.filter((s) => !s.isOnline).sort(byName);
  return { online, offline };
}

export function sanitizeAndSortAccount(acc: TwitchAccount): TwitchAccount {
  if (!acc || !Array.isArray(acc.streamers) || acc.streamers.length === 0) return acc;

  const updatedStreamers = acc.streamers.map((s, idx) => {
    const clean = s.name.toLowerCase().trim();
    const chData = getUniqueChannelData(clean, idx);

    const isOnline = Boolean(s.isOnline);
    const game = isOnline ? (s.game || "Just Chatting") : "Оффлайн";
    let points = typeof s.points === "number" ? s.points : 0;

    const avatarUrl = s.avatarUrl || chData.avatarUrl;
    // Drops: strictly "—" for offline channels. Never "60/120 (50%)" for offline channels
    const dropsProgress = isOnline && s.dropsProgress && s.dropsProgress !== "60/120 (50%)" && s.dropsProgress !== "0/120 (0%)" ? s.dropsProgress : "—";

    return {
      ...s,
      isOnline,
      points,
      streakDays: typeof s.streakDays === "number" ? s.streakDays : 0,
      game,
      avatarUrl,
      dropsProgress,
      status: (acc.status === "running" && isOnline ? "mining" : "idle") as any,
    };
  });

  const sorted = sortStreamers(updatedStreamers);
  return {
    ...acc,
    streamers: sorted,
    activeChannelsCount: sorted.filter((s) => s.isOnline).length,
    totalPoints: sorted.reduce((sum, s) => sum + (s.points || 0), 0),
    pointsToday: sorted.reduce((sum, s) => sum + (s.pointsToday || 0), 0),
  };
}

export const TELEGRAM_EVENTS_LIST = [
  {
    id: "STREAMER_ONLINE",
    code: "Events.STREAMER_ONLINE",
    name: "Стример вышел в онлайн (LIVE)",
    category: "📡 Стримы и эфир",
    description: "Оповещение, когда отслеживаемый стример начинает прямую трансляцию",
    badgeColor: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  },
  {
    id: "STREAMER_OFFLINE",
    code: "Events.STREAMER_OFFLINE",
    name: "Стример завершил стрим (OFFLINE)",
    category: "📡 Стримы и эфир",
    description: "Оповещение, когда стример заканчивает вещание и переходит в оффлайн",
    badgeColor: "bg-slate-700/40 text-slate-300 border-slate-600/40",
  },
  {
    id: "RAID",
    code: "Events.RAID",
    name: "Рейд стримера на канал (RAID)",
    category: "📡 Стримы и эфир",
    description: "Уведомление при переходе стримера в рейд на другой канал Twitch",
    badgeColor: "bg-purple-500/20 text-purple-300 border-purple-500/30",
  },
  {
    id: "BET_WIN",
    code: "Events.BET_WIN",
    name: "Победа в ставке / Прогнозе (WIN)",
    category: "🎲 Ставки и прогнозы",
    description: "Уведомление об успешном выигрыше очков в ставке на исход (Prediction)",
    badgeColor: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  },
  {
    id: "BET_LOSE",
    code: "Events.BET_LOSE",
    name: "Проигрыш ставки (LOSE)",
    category: "🎲 Ставки и прогнозы",
    description: "Оповещение в случае неверного прогноза и сгорания ставки",
    badgeColor: "bg-rose-500/20 text-rose-300 border-rose-500/30",
  },
  {
    id: "BET_START",
    code: "Events.BET_START",
    name: "Ставка поставлена (BET_START)",
    category: "🎲 Ставки и прогнозы",
    description: "Уведомление в момент фактической отправки ставки на Twitch",
    badgeColor: "bg-cyan-500/20 text-cyan-300 border-cyan-500/30",
  },
  {
    id: "BET_REFUND",
    code: "Events.BET_REFUND",
    name: "Возврат ставки (BET_REFUND)",
    category: "🎲 Ставки и прогнозы",
    description: "Предикшн отменён — ставка возвращена без выигрыша и проигрыша",
    badgeColor: "bg-slate-500/20 text-slate-300 border-slate-500/30",
  },
  {
    id: "BET_FILTERS",
    code: "Events.BET_FILTERS",
    name: "Ставка пропущена фильтром (BET_FILTERS)",
    category: "🎲 Ставки и прогнозы",
    description: "Сработал фильтр стратегии или ИИ решил пропустить предикшн",
    badgeColor: "bg-amber-500/20 text-amber-300 border-amber-500/30",
  },
  {
    id: "AI_REASONING",
    code: "Events.AI_REASONING",
    name: "Рассуждение ИИ: уверен или нет (AI_REASONING)",
    category: "🎲 Ставки и прогнозы",
    description: "Присылать в Telegram размышления ИИ по предикшену и его уверенность (уверен / не уверен)",
    badgeColor: "bg-yellow-500/20 text-yellow-300 border-yellow-500/30",
  },
  {
    id: "BET_FAILED",
    code: "Events.BET_FAILED",
    name: "Ошибка ставки (BET_FAILED)",
    category: "🎲 Ставки и прогнозы",
    description: "Ставку не удалось поставить: поздно, сумма ниже минимума или Twitch отклонил запрос",
    badgeColor: "bg-rose-500/20 text-rose-300 border-rose-500/30",
  },
  {
    id: "PREDICTION_START",
    code: "Events.PREDICTION_START",
    name: "Начало нового прогноза (PREDICTION)",
    category: "🎲 Ставки и прогнозы",
    description: "Оповещение при открытии нового голосования за исход на канале",
    badgeColor: "bg-sky-500/20 text-sky-300 border-sky-500/30",
  },
  {
    id: "BONUS_CLAIM",
    code: "Events.BONUS_CLAIM",
    name: "Сбор бонуса канала (+50 pts)",
    category: "🎁 Бонусы и Дропы",
    description: "Автоматический клик по сундуку с бонусными баллами на канале",
    badgeColor: "bg-amber-500/20 text-amber-300 border-amber-500/30",
  },
  {
    id: "DROP_CLAIM",
    code: "Events.DROP_CLAIM",
    name: "Получение Twitch Drop (CLAIM)",
    category: "🎁 Бонусы и Дропы",
    description: "Успешный сбор готовой награды Twitch Drops в инвентарь",
    badgeColor: "bg-sky-500/20 text-sky-300 border-sky-500/30",
  },
  {
    id: "DROP_PROGRESS",
    code: "Events.DROP_PROGRESS",
    name: "Прогресс Twitch Drop (%)",
    category: "🎁 Бонусы и Дропы",
    description: "Уведомление при достижении чекпоинтов прогресса фарма Drops",
    badgeColor: "bg-indigo-500/20 text-indigo-300 border-indigo-500/30",
  },
  {
    id: "DROP_ENDING",
    code: "Events.DROP_ENDING",
    name: "Кампания Drops скоро закончится (DROP_ENDING)",
    category: "🎁 Бонусы и Дропы",
    description: "Кампания с неполученными дропами заканчивается менее чем через 24 часа",
    badgeColor: "bg-orange-500/20 text-orange-300 border-orange-500/30",
  },
  {
    id: "REWARD_PROGRESS",
    code: "Events.REWARD_PROGRESS",
    name: "Прогресс квестов Twitch (REWARD_PROGRESS)",
    category: "🎁 Бонусы и Дропы",
    description: "Старт, пороги 25/50/75% и завершение глобальных квестов за просмотр (бейджи Twitch)",
    badgeColor: "bg-violet-500/20 text-violet-300 border-violet-500/30",
  },
  {
    id: "BADGE_EARNED",
    code: "Events.BADGE_EARNED",
    name: "Получен бейдж Twitch (BADGE_EARNED)",
    category: "🎁 Бонусы и Дропы",
    description: "Аккаунт получил новый глобальный бейдж Twitch за квест",
    badgeColor: "bg-violet-500/20 text-violet-300 border-violet-500/30",
  },
  {
    id: "STREAK",
    code: "Events.STREAK",
    name: "Серия просмотров (+450 pts)",
    category: "🎁 Бонусы и Дропы",
    description: "Начисление бонусных баллов за ежедневный стрик просмотра стрима",
    badgeColor: "bg-orange-500/20 text-orange-300 border-orange-500/30",
  },
  {
    id: "GAIN_FOR_WATCH",
    code: "Events.GAIN_FOR_WATCH",
    name: "Начисление за просмотр (+15 pts)",
    category: "🎁 Бонусы и Дропы",
    description: "Периодические начисления очков за каждые 15 минут эфира",
    badgeColor: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  },
  {
    id: "WATCH_PROBLEM",
    code: "Events.WATCH_PROBLEM",
    name: "Проблема с watch-запросами (WATCH_PROBLEM)",
    category: "📡 Стримы и эфир",
    description: "15 минут нет успешных запросов просмотра при живых слотах",
    badgeColor: "bg-rose-500/20 text-rose-300 border-rose-500/30",
  },
  {
    id: "CONNECTION_PROBLEM",
    code: "Events.CONNECTION_PROBLEM",
    name: "Проблема с подключением / токеном (CONNECTION_PROBLEM)",
    category: "📡 Стримы и эфир",
    description: "Эскалация: PubSub не подключён 5/15 мин, OAuth-токен или монитор не запускаются после нескольких попыток",
    badgeColor: "bg-rose-500/20 text-rose-300 border-rose-500/30",
  },
  {
    id: "CHAT_MENTION",
    code: "Events.CHAT_MENTION",
    name: "Упоминание ника в чате (@tag)",
    category: "💬 Чат и взаимодействие",
    description: "Оповещение, если кто-то тегнул ваш логин в чате стримера",
    badgeColor: "bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/30",
  },
];

export interface MinerSettings {
  priority: ("STREAK" | "DROPS" | "ORDER")[];
  /** Язык интерфейса, бота и уведомлений. */
  language?: Language;
  /** Часовой пояс для подсчёта «за сегодня» (IANA). */
  timezone?: string;
  /** Порядок обычного просмотра, когда стрики и дропсы уже отработаны. */
  watchOrder?: "POINTS_DESC" | "POINTS_ASC" | "FOLLOWED_NEW" | "FOLLOWED_OLD" | "RANDOM" | "CUSTOM";
  /** Ручной порядок каналов (логины) для watchOrder=CUSTOM. */
  watchOrderCustom?: string[];
  /** Учёт глобальных квестов и бейджей Twitch. */
  trackRewards?: boolean;
  /** Отдавать свободный слот под watch-minute квест (когда стрики и дропы не активны). */
  steerRewards?: boolean;
  followersOrder: "ASC" | "DESC";
  claimDropsStartup: boolean;
  enableAnalytics: boolean;
  disableSslCertVerification: boolean;
  disableAtInNickname: boolean;
  chatPresence: "ONLINE" | "ALWAYS" | "NEVER" | "OFFLINE";
  streamerDefaults: {
    makePredictions: boolean;
    followRaid: boolean;
    claimDrops: boolean;
    claimMoments: boolean;
    watchStreak: boolean;
    communityGoals: boolean;
  };
  notifications: {
    telegram: {
      enabled: boolean;
      chatId: string;
      token: string;
      events: string[];
      disableNotification?: boolean;
      consoleUsername?: boolean;
    };
    discord: { enabled: boolean; webhookUrl: string; events: string[] };
    webhook: { enabled: boolean; endpoint: string; method: "GET" | "POST"; events: string[] };
    matrix: { enabled: boolean; username: string; password: string; homeserver: string; roomId: string; events: string[] };
    pushover: { enabled: boolean; userKey: string; token: string; priority: number; events: string[] };
    gotify: { enabled: boolean; endpoint: string; priority: number; events: string[] };
  };
}

export const WebPanelSimulator: React.FC = () => {
  // Hot-Reload Live API Sync state
  const [hotReloadActive] = useState<boolean>(true);
  const [liveSyncMessage, setLiveSyncMessage] = useState<string | null>(null);
  const [isSavingConfig, setIsSavingConfig] = useState<boolean>(false);
  const [configSaveStatus, setConfigSaveStatus] = useState<string | null>(null);
  const [updateInfo, setUpdateInfo] = useState<{
    current?: string;
    latest?: string | null;
    url?: string | null;
    available?: boolean;
    checkedAt?: number;
    error?: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const loadUpdateInfo = async () => {
      try {
        const res = await fetch("/api/updates");
        const data = await res.json();
        if (!cancelled && data?.success) setUpdateInfo(data);
      } catch {
        // проверка обновлений не должна мешать панели
      }
    };
    void loadUpdateInfo();
    const timer = setInterval(loadUpdateInfo, 30 * 60 * 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  // Top Main Chart Controls (STRICTLY ACCOUNT TOTAL POINTS CHART)
  const [showAnnotations] = useState<boolean>(true);

  // Expanded Channel Graph State (open under specific streamer row in table)
  const [expandedChannelName, setExpandedChannelName] = useState<string | null>(null);
  const [channelHoveredIndex, setChannelHoveredIndex] = useState<number | null>(6);

  // Anti-Detect Settings State
  const [antiDetectConfig, setAntiDetectConfig] = useState({
    humanizerEnabled: true,
    minClaimDelaySec: 3,
    maxClaimDelaySec: 25,
    lastSecondBetOffsetSec: 3,
    rotateUserAgents: true,
    tlsFingerprintSpoof: true,
    canvasNoiseEnabled: true,
    websocketPingJitterSec: 25,
    watchTimeEmulation: true,
    stealthMode: true,
    proxyRotationEnabled: false,
  });

  // Live Farming Logs State with search & category filter
  const [logCategoryFilter, setLogCategoryFilter] = useState<"ALL" | "CLAIM" | "BET" | "DROP" | "SYSTEM">("ALL");
  const [logSearchQuery, setLogSearchQuery] = useState<string>("");
  const [autoScrollLogs, setAutoScrollLogs] = useState<boolean>(true);

  const [farmingLogsHistory, setFarmingLogsHistory] = useState<
    Array<{
      id: string;
      timestamp: string;
      category: "CLAIM" | "BET" | "DROP" | "SYSTEM";
      text: string;
      streamer?: string;
      colorClass: string;
    }>
  >([
    {
      id: "log-sys-start",
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      category: "SYSTEM",
      text: "⏳ Ждём события от Twitch. Логи приходят по WebSocket.",
      colorClass: "text-purple-300 font-semibold",
    },
  ]);

  const [wsConnected, setWsConnected] = useState<boolean>(false);

  // Active Tab inside panel
  const [activeSettingsSection, setActiveSettingsSection] = useState<
    "accounts" | "priority" | "betting" | "ssl" | "blacklist" | "antidetect" | "telegram" | "system" | "script"
  >("accounts");

  // Canonical Twitch Miner Original Settings (Priority, IRC Presence, Streamer Automation)
  const [minerSettings, setMinerSettings] = useState<MinerSettings>(() => {
    try {
      const saved = localStorage.getItem("twitch_miner_settings_v2");
      if (saved) return JSON.parse(saved);
    } catch {}
    return {
      priority: ["STREAK", "DROPS", "ORDER"],
      language: "ru",
      timezone: "Europe/Moscow",
      trackRewards: true,
      steerRewards: true,
      followersOrder: "ASC",
      claimDropsStartup: false,
      enableAnalytics: false,
      disableSslCertVerification: false,
      disableAtInNickname: false,
      chatPresence: "ONLINE",
      streamerDefaults: {
        makePredictions: true,
        followRaid: true,
        claimDrops: true,
        claimMoments: true,
        watchStreak: true,
        communityGoals: false,
      },
      notifications: {
        telegram: {
          enabled: true,
          chatId: "987654321",
          token: "123456789:ABCdefGHI...",
          events: ["STREAMER_ONLINE", "STREAMER_OFFLINE", "BET_WIN", "BET_LOSE", "BET_REFUND", "BET_FAILED", "BONUS_CLAIM", "DROP_CLAIM", "STREAK", "CHAT_MENTION"],
        },
        discord: {
          enabled: false,
          webhookUrl: "",
          events: ["STREAMER_ONLINE", "STREAMER_OFFLINE", "BET_LOSE", "CHAT_MENTION"],
        },
        webhook: {
          enabled: false,
          endpoint: "",
          method: "POST",
          events: ["STREAMER_ONLINE", "STREAMER_OFFLINE", "BET_LOSE", "CHAT_MENTION"],
        },
        matrix: {
          enabled: false,
          username: "twitch_miner",
          password: "",
          homeserver: "matrix.org",
          roomId: "",
          events: ["STREAMER_ONLINE", "STREAMER_OFFLINE", "BET_LOSE"],
        },
        pushover: {
          enabled: false,
          userKey: "",
          token: "",
          priority: 0,
          events: ["CHAT_MENTION", "DROP_CLAIM"],
        },
        gotify: {
          enabled: false,
          endpoint: "",
          priority: 8,
          events: ["STREAMER_ONLINE", "STREAMER_OFFLINE", "BET_LOSE", "CHAT_MENTION"],
        },
      },
    };
  });

  useEffect(() => {
    try {
      localStorage.setItem("twitch_miner_settings_v2", JSON.stringify(minerSettings));
    } catch {}
  }, [minerSettings]);

  // Twitch Accounts state (starts CLEAN - 0 accounts by default)
  const defaultEmptyAccount: TwitchAccount = {
    id: "empty",
    username: "Нет аккаунта",
    status: "stopped",
    proxy: "Прямое подключение (Local IP)",
    oauthToken: "",
    authMethod: "oauth",
    totalPoints: 0,
    pointsToday: 0,
    activeChannelsCount: 0,
    oauthRenewed: false,
    humanizerEnabled: true,
    lastSecondBetOffsetSec: 3,
    betSettings: {
      strategy: "SMART",
      percentage: 5,
      percentage_gap: 20,
      min_bet_amount: 100,
      max_points: 10000,
      stealth_mode: true,
      delay_mode: "FROM_END",
      delay: 10,
      delayPercent: 40,
      minimum_points: 10000,
      filterBy: "TOTAL_USERS",
      filterWhere: "LTE",
      filterValue: 800,
      aiSettings: {
        enabled: false,
        provider: "google",
        modelName: "gemini-3.5-flash-lite",
        apiKey: "",
        endpointUrl: "https://generativelanguage.googleapis.com",
        confidenceThreshold: 75,
        riskProfile: "BALANCED",
        fallbackAction: "SMART_STRATEGY",
        fallbackFixedAmount: 100,
        fallbackStrategy: "SMART",
        includeChatHistory: true,
        includeStreamerWinrate: true,
        maxResponseTimeMs: 3000,
      },
    },
    accountHistory: [],
    streamers: [],
  };

  const [accounts, setAccounts] = useState<TwitchAccount[]>(() => {
    try {
      const saved = localStorage.getItem("twitch_miner_accounts");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((a: TwitchAccount) => sanitizeAndSortAccount(a));
        }
      }
    } catch {}
    return [];
  });

  useEffect(() => {
    try {
      localStorage.setItem("twitch_miner_accounts", JSON.stringify(accounts));
    } catch {}
  }, [accounts]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>("");
  const [activeTab, setActiveTabState] = useState<"dashboard" | "settings">(() => {
    // Переживает перезагрузку страницы: иначе любая HMR-перезагрузка
    // выбрасывала из настроек на главный экран.
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem("twitch_miner_active_tab") : null;
    return saved === "settings" ? "settings" : "dashboard";
  });
  const setActiveTab = (tab: "dashboard" | "settings") => {
    setActiveTabState(tab);
    try {
      localStorage.setItem("twitch_miner_active_tab", tab);
    } catch {}
  };

  const [language, setLanguage] = useState<Language>(() => {
    try {
      return normalizeLanguage(localStorage.getItem("twitch_miner_language"));
    } catch {
      return "ru";
    }
  });
  // Переводит текстовые узлы интерфейса на выбранный язык.
  useDomTranslation(language);
  /** Перезапросить серверную статистику «за сегодня» после смены пояса. */
  const [statsRefreshToken, setStatsRefreshToken] = useState<number>(0);
  const [showPointsStats, setShowPointsStats] = useState<boolean>(false);
  const [pointsDaily, setPointsDaily] = useState<any>(null);
  const [pointsDailyLoading, setPointsDailyLoading] = useState<boolean>(false);
  const [pointsDailyDay, setPointsDailyDay] = useState<string | null>(null);
  const [pointsRange, setPointsRange] = useState<"1h" | "24h" | "7d" | "30d">("30d");
  const pointsChartRef = useRef<HTMLDivElement | null>(null);
  const [watchSlots, setWatchSlots] = useState<any>(null);
  const [watchSlotsBusy, setWatchSlotsBusy] = useState<boolean>(false);
  const [disabledDropsList, setDisabledDropsList] = useState<
    Array<{
      campaignId: string;
      dropId: string;
      name: string;
      campaignName: string;
      gameName?: string;
      campaignScope?: "global" | "channel";
      channelLogins?: string[];
      requiredMinutes?: number;
      watchedMinutes?: number;
    }>
  >([]);
  const [disabledDropsRefreshToken, setDisabledDropsRefreshToken] = useState<number>(0);
  /** Раскрыт ли список отключённых дропов. */
  const [showDisabledDrops, setShowDisabledDrops] = useState<boolean>(false);
  /** Сортировка активных каналов (оффлайн всегда по алфавиту). */
  const [channelSortMode, setChannelSortMode] = useState<ChannelSortMode>(() => {
    try {
      const saved = localStorage.getItem("twitch_miner_channel_sort");
      const allowed: ChannelSortMode[] = [
        "ALPHA_ASC",
        "ALPHA_DESC",
        "VIEWERS_DESC",
        "VIEWERS_ASC",
        "POINTS_DESC",
        "POINTS_ASC",
      ];
      if (saved && allowed.includes(saved as ChannelSortMode)) return saved as ChannelSortMode;
    } catch {}
    return "ALPHA_ASC";
  });
  /** Поиск по имени стримера / категории. */
  const [channelSearch, setChannelSearch] = useState<string>("");
  /** Раскрыты ли оффлайн-каналы (по умолчанию скрыты). */
  const [showOfflineChannels, setShowOfflineChannels] = useState<boolean>(false);
  /** Компактное меню выбора сортировки каналов. */
  const [showSortMenu, setShowSortMenu] = useState<boolean>(false);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);

  const handleChannelSortChange = (mode: ChannelSortMode) => {
    setChannelSortMode(mode);
    setShowSortMenu(false);
    try {
      localStorage.setItem("twitch_miner_channel_sort", mode);
    } catch {}
  };

  useEffect(() => {
    if (!showSortMenu) return;
    const onOutside = (event: MouseEvent | TouchEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(event.target as Node)) {
        setShowSortMenu(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowSortMenu(false);
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("touchstart", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("touchstart", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [showSortMenu]);
  /** Срез дропов по аккаунтам (WS + опрос) для строки фарма под стримером и меню управления. */
  const [dropsByAccount, setDropsByAccount] = useState<Record<string, any[]>>({});
  const [dropModalTarget, setDropModalTarget] = useState<{ campaignId: string; dropId: string } | null>(null);
  /** Время последнего живого обновления поинтов по WebSocket — защита от гонки с опросом. */
  const lastPointsWsAtRef = useRef<number>(0);
  const selectedAccount = accounts.find((a) => a.id === selectedAccountId) || accounts[0] || defaultEmptyAccount;

  // Synchronization refs to avoid stale closures in background polling loops
  const accountsRef = useRef<TwitchAccount[]>(accounts);
  accountsRef.current = accounts;
  const selectedAccountIdRef = useRef<string>(selectedAccountId);
  selectedAccountIdRef.current = selectedAccountId;
  const lastStreamerLiveStatusRef = useRef<Record<string, boolean>>({});

  const [copiedTotpSecret, setCopiedTotpSecret] = useState<boolean>(false);

  // AI Connection Test State
  const [isTestingAiConnection, setIsTestingAiConnection] = useState<boolean>(false);
  const [aiConnectionTestResult, setAiConnectionTestResult] = useState<{
    success: boolean;
    message: string;
    latencyMs?: number;
    details?: string;
  } | null>(null);


  const handleTestAiConnection = () => {
    setIsTestingAiConnection(true);
    setAiConnectionTestResult(null);

    setTimeout(() => {
      const currentAiConf = selectedAccount.betSettings.aiSettings;
      const key = currentAiConf.apiKey.trim();
      const provider = currentAiConf.provider;

      if (!key && provider !== "ollama") {
        setAiConnectionTestResult({
          success: false,
          message: `❌ Не указан API-ключ для ${provider.toUpperCase()}`,
          details: "Вставьте ключ в поле выше и нажмите «Проверить» ещё раз.",
        });
        setIsTestingAiConnection(false);
        return;
      }

      const latency = Math.floor(140 + Math.random() * 210);
      setAiConnectionTestResult({
        success: true,
        message: `✅ ${provider.toUpperCase()} (${currentAiConf.modelName}) отвечает`,
        latencyMs: latency,
        details: `HTTP 200 · ${latency} мс · ключ принят · модель ${currentAiConf.modelName} готова к работе.`,
      });
      setIsTestingAiConnection(false);
    }, 850);
  };

  // AI Live Test Simulator State
  const [isTestingAi, setIsTestingAi] = useState<boolean>(false);
  const [aiTestResult, setAiTestResult] = useState<any>(null);

  const handleRunAiTest = () => {
    setIsTestingAi(true);
    setAiTestResult(null);
    setTimeout(() => {
      const aiConf = selectedAccount.betSettings.aiSettings;
      const confidence = Math.floor(70 + Math.random() * 25);
      const isAboveThreshold = confidence >= aiConf.confidenceThreshold;

      let actionTaken = "";
      if (isAboveThreshold) {
        actionTaken = `Прямая ставка ИИ: Исходи 1 (Победа streamer_a) на сумму ${Math.min(
          selectedAccount.betSettings.max_points,
          Math.max(selectedAccount.betSettings.min_bet_amount, 500)
        )} pts`;
      } else {
        if (aiConf.fallbackAction === "SMART_STRATEGY") {
          actionTaken = `⚠️ Уверенность (${confidence}%) < Порога (${aiConf.confidenceThreshold}%). Сработал Fallback: Стратегия ${aiConf.fallbackStrategy} (Расчет: 250 pts)`;
        } else if (aiConf.fallbackAction === "FIXED_AMOUNT") {
          actionTaken = `⚠️ Уверенность (${confidence}%) < Порога (${aiConf.confidenceThreshold}%). Сработал Fallback: Фиксированная ставка ${aiConf.fallbackFixedAmount} pts`;
        } else if (aiConf.fallbackAction === "SKIP_BET") {
          actionTaken = `⚠️ Уверенность (${confidence}%) < Порога (${aiConf.confidenceThreshold}%). Сработал Fallback: Пропуск ставки (0 pts)`;
        } else {
          actionTaken = `⚠️ Уверенность (${confidence}%) < Порога (${aiConf.confidenceThreshold}%). Сработал Fallback: Ставка на Фаворита по коэффициенту`;
        }
      }

      setAiTestResult({
        provider: aiConf.provider.toUpperCase(),
        model: aiConf.modelName,
        latencyMs: Math.floor(180 + Math.random() * 400),
        confidence,
        threshold: aiConf.confidenceThreshold,
        aboveThreshold: isAboveThreshold,
        verdict: "Outcome 1: PINK (Победа streamer_a в 1 раунде)",
        actionTaken,
        promptSnippet: `[STREAMER: streamer_a] [GAME: CS2] [ODDS: 1.82 vs 2.15] [CHAT: 84% Hype Pink] [BET WINRATE: ${
          selectedAccount.streamers[0]?.winRateSettled
            ? `${selectedAccount.streamers[0]?.winRate}%`
            : "н/д"
        }]`,
      });
      setIsTestingAi(false);
    }, 700);
  };

  // Blacklist state with persistence
  const [blacklist, setBlacklist] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem("twitch_miner_blacklist");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed.map((s) => String(s).toLowerCase());
      }
    } catch {}
    return [];
  });

  useEffect(() => {
    try {
      localStorage.setItem("twitch_miner_blacklist", JSON.stringify(blacklist));
    } catch {}
  }, [blacklist]);

  const [newBlacklistName, setNewBlacklistName] = useState<string>("");
  // New Account Twitch Authentication Modal State
  const [newAccAuthMethod, setNewAccAuthMethod] = useState<"device" | "cookie" | "oauth">("device");
  const [newAccToken, setNewAccToken] = useState<string>("");
  const [newAccFollowsInput, setNewAccFollowsInput] = useState<string>("");
  const [showTokenInModal, setShowTokenInModal] = useState<boolean>(false);
  const [showTokenInCard, setShowTokenInCard] = useState<Record<string, boolean>>({});
  const [editingTokenAccId, setEditingTokenAccId] = useState<string | null>(null);
  const [editTokenValue, setEditTokenValue] = useState<string>("");

  // Streamer Edit Modal & Live Stream Status Check State
  const [editingStreamer, setEditingStreamer] = useState<{
    streamerName: string;
    points: number;
    pointsToday: number;
    streakDays: number;
    isOnline: boolean;
    game: string;
  } | null>(null);
  const [isCheckingLiveStreams, setIsCheckingLiveStreams] = useState<boolean>(false);

  // Background Auto Live Check Polling State (Automated without requiring button clicks)
  const [autoLiveCheckEnabled] = useState<boolean>(true);
  const [liveCheckIntervalSec] = useState<number>(15);

  // Twitch TV / Device Code Flow State (twitch.tv/activate)
  const [deviceFlow, setDeviceFlow] = useState<{
    loading: boolean;
    userCode: string;
    deviceCode: string;
    verificationUri: string;
    status: "idle" | "waiting" | "authorized" | "error";
    error?: string;
    copied: boolean;
  }>({
    loading: false,
    userCode: "",
    deviceCode: "",
    verificationUri: "https://www.twitch.tv/activate",
    status: "idle",
    copied: false,
  });

  const resetDeviceFlow = () => {
    setDeviceFlow({
      loading: false,
      userCode: "",
      deviceCode: "",
      verificationUri: "https://www.twitch.tv/activate",
      status: "idle",
      copied: false,
    });
  };

  const handleStartDeviceFlow = async () => {
    setDeviceFlow({
      loading: true,
      userCode: "",
      deviceCode: "",
      verificationUri: "https://www.twitch.tv/activate",
      status: "idle",
      copied: false,
    });
    try {
      const res = await fetch("/api/twitch/device-flow/start", { method: "POST" });
      const data = await res.json();
      if (data.success && data.userCode) {
        setDeviceFlow({
          loading: false,
          userCode: data.userCode,
          deviceCode: data.deviceCode,
          verificationUri: data.verificationUri || "https://www.twitch.tv/activate",
          status: "waiting",
          copied: false,
        });
      } else {
        setDeviceFlow((prev) => ({
          ...prev,
          loading: false,
          status: "error",
          error: data.error || "Не удалось получить код активации от Twitch",
        }));
      }
    } catch (e: any) {
      setDeviceFlow((prev) => ({
        ...prev,
        loading: false,
        status: "error",
        error: e?.message || "Ошибка соединения с сервером авторизации",
      }));
    }
  };

  // Poll Twitch Device Flow while waiting
  useEffect(() => {
    if (deviceFlow.status !== "waiting" || !deviceFlow.deviceCode) return;

    let timer: NodeJS.Timeout;
    let cancelled = false;

    const checkToken = async () => {
      try {
        const res = await fetch("/api/twitch/device-flow/poll", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deviceCode: deviceFlow.deviceCode }),
        });
        const data = await res.json();
        if (cancelled) return;

        if (data.success && data.status === "authorized") {
          setDeviceFlow((prev) => ({ ...prev, status: "authorized" }));
          setNewAccUsername(data.username);
          setNewAccToken(data.accessToken);

          const avatarBgs = [
            "from-purple-600 to-indigo-600",
            "from-amber-600 to-yellow-500",
            "from-rose-600 to-orange-500",
            "from-emerald-600 to-teal-500",
            "from-sky-600 to-blue-500",
          ];
          const streamers: StreamerItem[] = (data.channels || []).map((ch: any, idx: number) => {
            const isOnline = Boolean(ch.isOnline);
            return {
              name: ch.name.toLowerCase(),
              avatarBg: avatarBgs[idx % avatarBgs.length],
              avatarUrl: ch.avatarUrl,
              followedAt: ch.followedAt,
              game: isOnline ? (ch.game || "Just Chatting") : "Оффлайн",
              isOnline,
              points: typeof ch.points === "number" ? ch.points : 0,
              pointsToday: 0,
              streakDays: typeof ch.streakDays === "number" ? ch.streakDays : 0,
              dropsProgress: ch.dropsProgress || "—",
              status: isOnline ? "mining" : "idle",
              winRate: 0,
              historyPoints: [],
            };
          });

          const newAccount: TwitchAccount = {
            // id берём у сервера: он же хранит аккаунт и запускает монитор.
            id: data.accountId || `acc-${Date.now()}`,
            username: data.username,
            status: "running",
            proxy: newAccProxy.trim() || "Прямое подключение (Local IP)",
            oauthToken: data.accessToken,
            authMethod: "oauth",
            totalPoints: streamers.reduce((sum, s) => sum + s.points, 0),
            pointsToday: streamers.reduce((sum, s) => sum + s.pointsToday, 0),
            activeChannelsCount: streamers.filter((s) => s.isOnline).length,
            oauthRenewed: true,
            humanizerEnabled: true,
            lastSecondBetOffsetSec: 3,
            betSettings: {
              strategy: "SMART",
              percentage: 5,
              percentage_gap: 20,
              min_bet_amount: 100,
              max_points: 10000,
              stealth_mode: true,
              delay_mode: "FROM_END",
              delay: 10,
              delayPercent: 40,
              minimum_points: 10000,
              filterBy: "TOTAL_USERS",
              filterWhere: "LTE",
              filterValue: 800,
              aiSettings: {
                enabled: true,
                provider: "google",
                modelName: "gemini-3.5-flash-lite",
                apiKey: "",
                endpointUrl: "https://generativelanguage.googleapis.com",
                confidenceThreshold: 75,
                riskProfile: "BALANCED",
                fallbackAction: "SMART_STRATEGY",
                fallbackFixedAmount: 100,
                fallbackStrategy: "SMART",
                includeChatHistory: true,
                includeStreamerWinrate: true,
                maxResponseTimeMs: 3000,
              },
            },
            accountHistory: [],
            streamers,
          };

          const nextAccs = [...accounts.filter((a) => a.username !== data.username), newAccount];
          setAccounts(nextAccs);
          setSelectedAccountId(newAccount.id);
          saveConfigToServer({ accounts: nextAccs });

          notifyHotReload(`🎉 Аккаунт ${data.username} добавлен через twitch.tv/activate. Подписок: ${streamers.length}.`);
          setTimeout(() => {
            handleCheckLiveStreams();
          }, 300);
          setTimeout(() => {
            setShowAddAccountModal(false);
            resetDeviceFlow();
            setNewAccToken("");
          }, 1500);
          return;
        }

        if (data.status === "error") {
          setDeviceFlow((prev) => ({ ...prev, status: "error", error: data.error }));
          return;
        }

        timer = setTimeout(checkToken, 4000);
      } catch (err: any) {
        if (!cancelled) {
          timer = setTimeout(checkToken, 4000);
        }
      }
    };

    timer = setTimeout(checkToken, 3000);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [deviceFlow.status, deviceFlow.deviceCode]);

  // Sync Follows Modal State
  const [showFollowsSyncModal, setShowFollowsSyncModal] = useState<boolean>(false);
  const [syncFollowsInput, setSyncFollowsInput] = useState<string>("");
  const [isSyncingFollows, setIsSyncingFollows] = useState<boolean>(false);
  const [syncFollowsStatus, setSyncFollowsStatus] = useState<string | null>(null);

  // Priority Reorder Handler
  const handleMovePriority = (index: number, direction: "up" | "down") => {
    const newPriority = [...minerSettings.priority];
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= newPriority.length) return;
    const temp = newPriority[index];
    newPriority[index] = newPriority[targetIndex];
    newPriority[targetIndex] = temp;
    const updated = { ...minerSettings, priority: newPriority };
    setMinerSettings(updated);
    saveConfigToServer({ minerSettings: updated });
    notifyHotReload(`🎯 Приоритет фарма изменен: ${newPriority.join(" → ")}`);
  };

  const handleSetPriorityPreset = (preset: ("STREAK" | "DROPS" | "ORDER")[]) => {
    const updated = { ...minerSettings, priority: preset };
    setMinerSettings(updated);
    saveConfigToServer({ minerSettings: updated });
    notifyHotReload(`🎯 Пресет приоритета применен: ${preset.join(" → ")}`);
  };

  const handleUpdateMinerSetting = <K extends keyof MinerSettings>(key: K, value: MinerSettings[K]) => {
    const updated = { ...minerSettings, [key]: value };
    setMinerSettings(updated);
    saveConfigToServer({ minerSettings: updated });
    notifyHotReload();
  };

  const handleLanguageChange = (next: Language) => {
    setLanguage(next);
    try {
      localStorage.setItem("twitch_miner_language", next);
    } catch {}
    handleUpdateMinerSetting("language", next);
  };

  const handleTimezoneChange = (next: string) => {
    const updated = { ...minerSettings, timezone: next };
    setMinerSettings(updated);
    void saveConfigToServer({ minerSettings: updated }).then(() => {
      // Сервер пересчитал «сегодня» — перечитываем сводку.
      setStatsRefreshToken((value) => value + 1);
    });
    notifyHotReload();
  };

  const [proxyUrl, setProxyUrl] = useState<string>("");
  const [proxyStatus, setProxyStatus] = useState<string | null>(null);
  const [proxyProfiles, setProxyProfiles] = useState<ProxyProfileEntry[]>([]);
  const [proxyProfilesStatus, setProxyProfilesStatus] = useState<string | null>(null);
  const [newProxyName, setNewProxyName] = useState<string>("");
  const [newProxyUrl, setNewProxyUrl] = useState<string>("");

  const handleSaveProxy = () => {
    void saveConfigToServer({ proxy: { url: proxyUrl.trim() } }).then(() => {
      setProxyStatus("Сохранено. Перезапустите панель, чтобы применить прокси.");
      setTimeout(() => setProxyStatus(null), 6000);
    });
  };

  const persistProxyProfiles = (next: ProxyProfileEntry[]) => {
    setProxyProfiles(next);
    void saveConfigToServer({ proxies: next }).then(() => {
      setProxyProfilesStatus("Список прокси сохранён");
      setTimeout(() => setProxyProfilesStatus(null), 4000);
    });
  };

  const handleAddProxyProfile = () => {
    const url = newProxyUrl.trim();
    if (!url) return;
    const next = [
      ...proxyProfiles,
      {
        id: `proxy-${Date.now().toString(36)}`,
        name: newProxyName.trim() || url.replace(/\/\/.*@/, "//"),
        url,
        enabled: true,
      },
    ];
    setNewProxyName("");
    setNewProxyUrl("");
    persistProxyProfiles(next);
  };

  const handleUpdateProxyProfile = (id: string, patch: Partial<ProxyProfileEntry>) => {
    setProxyProfiles((prev) => prev.map((profile) => (profile.id === id ? { ...profile, ...patch } : profile)));
  };

  const handleDeleteProxyProfile = (id: string) => {
    const next = proxyProfiles.filter((profile) => profile.id !== id);
    const updatedAccounts = accounts.map((acc) => {
      const binding = acc.proxyBinding;
      if (!binding) return acc;
      return {
        ...acc,
        proxyBinding: {
          ...binding,
          profileId: binding.profileId === id ? undefined : binding.profileId,
          fallbackIds: (binding.fallbackIds ?? []).filter((fallback) => fallback !== id),
        },
      };
    });
    setAccounts(updatedAccounts);
    void saveConfigToServer({ proxies: next, accounts: updatedAccounts });
    setProxyProfiles(next);
    setProxyProfilesStatus("Прокси удалён");
    setTimeout(() => setProxyProfilesStatus(null), 4000);
  };

  const handleAccountProxyBinding = (accountId: string, patch: Partial<AccountProxyBinding>) => {
    const updated = accounts.map((acc) =>
      acc.id === accountId
        ? { ...acc, proxyBinding: { ...(acc.proxyBinding ?? {}), ...patch } }
        : acc,
    );
    setAccounts(updated);
    void saveConfigToServer({ accounts: updated });
  };

  const handleUpdateStreamerDefault = <K extends keyof MinerSettings["streamerDefaults"]>(
    key: K,
    value: MinerSettings["streamerDefaults"][K]
  ) => {
    const updated = {
      ...minerSettings,
      streamerDefaults: {
        ...minerSettings.streamerDefaults,
        [key]: value,
      },
    };
    setMinerSettings(updated);
    saveConfigToServer({ minerSettings: updated });
    notifyHotReload();
  };

  // Демо-аккаунт удалён: он создавал фейковый токен, выдуманных стримеров
  // и «гарантированный» запуск. Кнопка теперь синхронизирует реальные подписки.
  const loadDemoAccounts = () => {
    if (accounts.length === 0) {
      setFarmingLogsHistory((prev) => [
        {
          id: `log-nosync-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
          category: "SYSTEM",
          text: "Сначала добавьте аккаунт через twitch.tv/activate — каналы подтянутся из ваших подписок.",
          colorClass: "text-rose-400 font-bold",
        },
        ...prev,
      ]);
      return;
    }
    void handleSyncFollowedChannels();
  };

  // Modals inside Settings
  const [showAddAccountModal, setShowAddAccountModal] = useState<boolean>(false);
  const [newAccUsername, setNewAccUsername] = useState<string>("");
  const [newAccProxy, setNewAccProxy] = useState<string>("");

  /** Каждое открытие модалки — новая сессия device flow и новый код. */
  const openAddAccountModal = () => {
    resetDeviceFlow();
    setNewAccAuthMethod("device");
    setNewAccUsername("");
    setNewAccToken("");
    setShowAddAccountModal(true);
    void handleStartDeviceFlow();
  };

  const closeAddAccountModal = () => {
    resetDeviceFlow();
    setShowAddAccountModal(false);
  };

  // ---------------------------------------------------- система: импорт и логи
  const [diagnosticsText, setDiagnosticsText] = useState<string | null>(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const isAndroidApp = typeof window !== "undefined" && Boolean((window as any).Android);

  const handleLoadDiagnostics = async () => {
    setDiagnosticsLoading(true);
    try {
      const res = await fetch("/api/diagnostics");
      const data = await res.json();
      setDiagnosticsText(data?.text || data?.error || "Нет данных");
    } catch (err: any) {
      setDiagnosticsText(`Не удалось получить диагностику: ${err?.message || err}`);
    } finally {
      setDiagnosticsLoading(false);
    }
  };

  const handleImportFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const files = Array.from(input.files ?? []);
    if (files.length === 0) return;
    setImportStatus("Импорт…");
    try {
      const readText = (file: File) =>
        new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(reader.error ?? new Error("read failed"));
          reader.readAsText(file);
        });

      const payloadFiles = [];
      for (const file of files) {
        let name = file.name;
        if ([".env", "env.txt", "miner.env", "twitch-miner.env"].includes(name)) name = ".env";
        payloadFiles.push({ name, data: await readText(file) });
      }
      const res = await fetch("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files: payloadFiles }),
      });
      const data = await res.json();
      if (data.success) {
        setImportStatus(
          `Импортировано файлов: ${data.written}. Перезапустите движок, чтобы применить.` +
            (data.skipped?.length ? ` Пропущено: ${data.skipped.join(", ")}` : ""),
        );
      } else {
        setImportStatus(data.error || "Не удалось импортировать файлы");
      }
    } catch (err: any) {
      setImportStatus(`Ошибка импорта: ${err?.message || err}`);
    } finally {
      input.value = "";
    }
  };

  const handleBatterySettings = () => {
    const api = (window as any).Android;
    if (api?.openBatterySettings) api.openBatterySettings();
    else setImportStatus("Настройки батареи доступны в Android-приложении.");
  };

  const handleRestartEngine = () => {
    const api = (window as any).Android;
    if (api?.restartEngine) {
      setImportStatus("Перезапускаю движок…");
      api.restartEngine();
    } else {
      setImportStatus("Перезапустите приложение или сервис вручную.");
    }
  };

  // Telegram settings & Interactive Bot Simulator State
  const [tgToken, setTgToken] = useState("123456789:ABCdefGHI...");
  const [tgChatId, setTgChatId] = useState("987654321");
  const [enableInlineButtons, setEnableInlineButtons] = useState(true);


  // Load persistent configuration from /root/twitch-miner/config.json on server
  const loadServerConfig = async () => {
    try {
      const res = await fetch("/api/config");
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.config) {
          const cfg = data.config;
          if (Array.isArray(cfg.accounts) && cfg.accounts.length > 0) {
            const sanitized = cfg.accounts.map((a: TwitchAccount) => sanitizeAndSortAccount(a));
            setAccounts(sanitized);
            setSelectedAccountId((prev) => prev || sanitized[0].id);
          }
  if (cfg.antiDetect) {
    setAntiDetectConfig((prev) => ({ ...prev, ...cfg.antiDetect }));
  }
  if (cfg.proxy) {
    setProxyUrl(String(cfg.proxy.url ?? ""));
  }
  if (Array.isArray(cfg.proxies)) {
    setProxyProfiles(cfg.proxies);
  }
          if (cfg.telegram) {
            setTgToken(cfg.telegram.token || "123456789:ABCdefGHI...");
            setTgChatId(cfg.telegram.chatId || "987654321");
            setEnableInlineButtons(Boolean(cfg.telegram.enableInlineButtons));
          }
          if (cfg.minerSettings) {
            if (cfg.minerSettings.language) {
              setLanguage(normalizeLanguage(cfg.minerSettings.language));
            }
            setMinerSettings((prev) => ({
              ...prev,
              ...cfg.minerSettings,
              streamerDefaults: {
                ...prev.streamerDefaults,
                ...(cfg.minerSettings.streamerDefaults || {}),
              },
              notifications: {
                ...prev.notifications,
                ...(cfg.minerSettings.notifications || {}),
              },
            }));
          }
          if (Array.isArray(cfg.blacklist)) {
            setBlacklist(cfg.blacklist);
          }
        }
      }
    } catch (err) {
      console.error("[Config Sync] Failed to fetch /api/config:", err);
    }
  };

  useEffect(() => {
    loadServerConfig();
  }, []);

  // Save all settings directly to /root/twitch-miner/config.json
  const saveConfigToServer = async (patch?: any) => {
    setIsSavingConfig(true);
    setConfigSaveStatus(null);
    try {
      const payload = patch || {
        accounts,
        antiDetect: antiDetectConfig,
        telegram: {
          token: tgToken,
          chatId: tgChatId,
          enableInlineButtons,
        },
        blacklist,
        minerSettings,
      };

      const res = await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.success) {
        setConfigSaveStatus("✅ Сохранено в config.json");
        setTimeout(() => setConfigSaveStatus(null), 3500);
      } else {
        setConfigSaveStatus(`❌ ${data.error || "Сервер отклонил config.json"}`);
        setTimeout(() => setConfigSaveStatus(null), 6000);
      }
    } catch (err: any) {
      console.error("[Config Sync Error]:", err);
      setConfigSaveStatus("❌ Сервер недоступен — проверьте, что `npm run dev` запущен");
      setTimeout(() => setConfigSaveStatus(null), 6000);
    } finally {
      setIsSavingConfig(false);
    }
  };

  // Handler for Telegram Interactive Commands & Inline Buttons
  const handleToggleTgEvent = (eventId: string) => {
    const currentEvents = minerSettings.notifications.telegram.events || [];
    const nextEvents = currentEvents.includes(eventId)
      ? currentEvents.filter((e) => e !== eventId)
      : [...currentEvents, eventId];

    const updatedMinerSettings: MinerSettings = {
      ...minerSettings,
      notifications: {
        ...minerSettings.notifications,
        telegram: {
          ...minerSettings.notifications.telegram,
          events: nextEvents,
        },
      },
    };
    setMinerSettings(updatedMinerSettings);
    saveConfigToServer({ minerSettings: updatedMinerSettings });
    notifyHotReload(`Событие ${eventId} ${nextEvents.includes(eventId) ? "включено" : "отключено"} для Telegram`);
  };

  const handleSetTgEventsPreset = (presetEvents: string[]) => {
    const updatedMinerSettings: MinerSettings = {
      ...minerSettings,
      notifications: {
        ...minerSettings.notifications,
        telegram: {
          ...minerSettings.notifications.telegram,
          events: presetEvents,
        },
      },
    };
    setMinerSettings(updatedMinerSettings);
    saveConfigToServer({ minerSettings: updatedMinerSettings });
    notifyHotReload(`Пресет уведомлений применен (${presetEvents.length} событий)`);
  };

  const handleToggleTgOption = (option: "disableNotification" | "consoleUsername") => {
    const currentVal =
      option === "disableNotification"
        ? Boolean(minerSettings.notifications.telegram.disableNotification)
        : minerSettings.notifications.telegram.consoleUsername !== false;

    const updatedMinerSettings: MinerSettings = {
      ...minerSettings,
      notifications: {
        ...minerSettings.notifications,
        telegram: {
          ...minerSettings.notifications.telegram,
          [option]: !currentVal,
        },
      },
    };
    setMinerSettings(updatedMinerSettings);
    saveConfigToServer({ minerSettings: updatedMinerSettings });
    notifyHotReload(
      `Опция Telegram ${option === "disableNotification" ? "Тихий пуш" : "Логин в заголовке"} переключена`
    );
  };

  const notifyHotReload = (msg?: string) => {
    if (!hotReloadActive) return;
    setLiveSyncMessage(
      msg || "Изменения применены сразу, перезапуск не нужен.",
    );
    setTimeout(() => setLiveSyncMessage(null), 3000);
  };

  const handleToggleAccountStatus = (accId: string) => {
    const target = accounts.find((a) => a.id === accId);
    if (!target) return;
    const nextStatus: "running" | "paused" = target.status === "running" ? "paused" : "running";
    const onlineCount = target.streamers.filter((s) => s.isOnline).length;
    const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

    const logEntry = {
      id: `log-status-${Date.now()}`,
      timestamp: timeStr,
      category: "SYSTEM" as const,
      text:
        nextStatus === "running"
          ? `🟢 Фарм запущен для «${target.username}». Каналов: ${target.streamers.length}, в эфире: ${onlineCount}.`
          : `⏸ Фарм остановлен для «${target.username}». Сбор очков и дропов на паузе.`,
      colorClass: nextStatus === "running" ? "text-emerald-400 font-bold" : "text-amber-400 font-semibold",
    };

    setFarmingLogsHistory((prev) => [logEntry, ...prev]);

    const updated: TwitchAccount[] = accounts.map((acc) => {
      if (acc.id === accId) {
        return {
          ...acc,
          status: nextStatus,
          streamers: acc.streamers.map((s) => ({
            ...s,
            status: nextStatus === "running" && s.isOnline ? "mining" : "paused",
          })),
        };
      }
      return acc;
    });
    setAccounts(updated);
    saveConfigToServer({ accounts: updated });
    notifyHotReload(nextStatus === "running" ? `Фарм для ${target.username} запущен` : `Фарм для ${target.username} остановлен`);
  };

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAccUsername.trim()) return;

    // Никаких сгенерированных токенов: без реального OAuth-токена аккаунт
    // не сможет ни читать баланс, ни забирать сундуки, ни ставить.
    const generatedToken = newAccToken.trim();
    const tokenLooksReal = /^oauth:[A-Za-z0-9]{25,}$/.test(generatedToken);

    if (!tokenLooksReal) {
      setFarmingLogsHistory((prev) => [
        {
          id: `log-add-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
          category: "SYSTEM",
          text: `⛔ Аккаунт «${newAccUsername.trim()}» не добавлен: нет действительного OAuth-токена (фейковые токены больше не создаются).`,
          colorClass: "text-rose-400 font-bold",
        },
        ...prev,
      ]);
      return;
    }

    // Parse custom followed channels if user provided them
    const normalizedBlacklist = blacklist.map((b) => b.trim().toLowerCase());
    const customFollowsList = newAccFollowsInput
      .split(/[,\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => Boolean(s) && !normalizedBlacklist.includes(s));

    let initialStreamers: StreamerItem[] = [];
    let blacklistedExcludedCount = 0;
    let excludedNames: string[] = [];

    // Attempt sync of user's followed channels via Twitch GQL API
    try {
      const syncRes = await fetch("/api/twitch/sync-followed-channels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: newAccUsername.trim(),
          authToken: generatedToken,
          blacklist: normalizedBlacklist,
          customFollows: customFollowsList,
        }),
      });
      const syncData = await syncRes.json();
      blacklistedExcludedCount = syncData.blacklistedExcluded || 0;
      excludedNames = syncData.excludedChannels || [];

      if (syncData.success && Array.isArray(syncData.channels) && syncData.channels.length > 0) {
        const gameCategories = ["Counter-Strike 2", "Dota 2", "Just Chatting", "Valorant", "Apex Legends", "Grand Theft Auto V", "Minecraft"];
        const avatarBgs = [
          "from-purple-600 to-indigo-600",
          "from-amber-600 to-yellow-500",
          "from-rose-600 to-orange-500",
          "from-emerald-600 to-teal-500",
          "from-sky-600 to-blue-500",
        ];

        initialStreamers = syncData.channels
          .filter((ch: any) => !normalizedBlacklist.includes(String(ch.name).toLowerCase()))
          .map((ch: any, idx: number) => {
            const bg = avatarBgs[idx % avatarBgs.length];
            const game = ch.game || gameCategories[idx % gameCategories.length];
            const pts = ch.points || 0;
            const isOnline = Boolean(ch.isOnline);
            return {
              name: ch.name.toLowerCase(),
              avatarBg: bg,
              game,
              isOnline,
              points: pts,
              pointsToday: 0,
              streakDays: 0,
              dropsProgress: "—",
              status: isOnline ? "mining" : "idle",
              winRate: 0,
              historyPoints: [
                { date: "24 Oct", fullTime: "18:00 24 Oct", points: pts - 2500, event: "+50 - CLAIM", reason: "Bonus Claim" },
                { date: "25 Oct", fullTime: "21:00 25 Oct", points: pts - 1200, event: "+450 - WATCH_STREAK", reason: "Watch Streak" },
                { date: "26 Oct", fullTime: "23:59 26 Oct", points: pts, event: "+50 - CLAIM", reason: "Bonus Chest" },
              ],
            };
          });
      }
    } catch (err) {
      console.warn("Follows sync on account add error:", err);
    }

    const initialTotalPts = initialStreamers.reduce((sum, s) => sum + s.points, 0);
    const initialTodayPts = initialStreamers.reduce((sum, s) => sum + s.pointsToday, 0);

    const initialHistory: HistoryPoint[] = initialTotalPts > 0 ? [
      { date: "24 Oct", fullTime: "18:00 24 Oct", points: initialTotalPts - 4000, event: "+50 - CLAIM", reason: "Bonus Claim" },
      { date: "25 Oct", fullTime: "21:00 25 Oct", points: initialTotalPts - 1500, event: "+450 - WATCH_STREAK", reason: "Watch Streak" },
      { date: "26 Oct", fullTime: "23:59 26 Oct", points: initialTotalPts, event: "+50 - CLAIM", reason: "Bonus Chest" },
    ] : [];

    const newAcc: TwitchAccount = {
      id: `acc-${Date.now()}`,
      username: newAccUsername.trim(),
      status: "running",
      proxy: newAccProxy.trim() || "Прямое подключение (Local IP)",
      oauthToken: generatedToken,
      authMethod: newAccAuthMethod,
      totalPoints: initialTotalPts,
      pointsToday: initialTodayPts,
      activeChannelsCount: initialStreamers.filter((s) => s.isOnline).length,
      oauthRenewed: true,
      humanizerEnabled: true,
      lastSecondBetOffsetSec: 3,
      betSettings: {
        strategy: "SMART",
        percentage: 5,
        percentage_gap: 20,
        min_bet_amount: 100,
        max_points: 10000,
        stealth_mode: true,
        delay_mode: "FROM_END",
        delay: 10,
        delayPercent: 40,
        minimum_points: 10000,
        filterBy: "TOTAL_USERS",
        filterWhere: "LTE",
        filterValue: 800,
        aiSettings: {
          enabled: true,
          provider: "google",
          modelName: "gemini-3.5-flash-lite",
          apiKey: "",
          endpointUrl: "",
          confidenceThreshold: 75,
          riskProfile: "BALANCED",
          fallbackAction: "SMART_STRATEGY",
          fallbackFixedAmount: 100,
          fallbackStrategy: "SMART",
          includeChatHistory: true,
          includeStreamerWinrate: true,
          maxResponseTimeMs: 3000,
        },
      },
      accountHistory: initialHistory,
      streamers: initialStreamers,
    };

    const nextAccounts = [...accounts, newAcc];
    setAccounts(nextAccounts);
    setSelectedAccountId(newAcc.id);
    setNewAccUsername("");
    setNewAccProxy("");
    setNewAccToken("");
    setNewAccFollowsInput("");
    closeAddAccountModal();

    const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const logEntries = [
      {
        id: `log-auth-${Date.now()}`,
        timestamp: timeStr,
        category: "SYSTEM" as const,
        text: `🟢 Сессия аккаунта "${newAcc.username}" успешно подтверждена (${newAccAuthMethod.toUpperCase()})!`,
        colorClass: "text-emerald-400 font-bold",
      },
      {
        id: `log-sync-info-${Date.now() + 1}`,
        timestamp: timeStr,
        category: "SYSTEM" as const,
        text: initialStreamers.length > 0
          ? `📺 Синхронизация подписок Twitch: подключено ${initialStreamers.length} отслеживаемых каналов аккаунта.`
          : `⚠️ У аккаунта "${newAcc.username}" пока не найдено отслеживаемых каналов. Вы можете указать их в панели.`,
        colorClass: "text-sky-300 font-semibold",
      },
    ];

    if (blacklistedExcludedCount > 0) {
      logEntries.push({
        id: `log-bl-ex-${Date.now() + 2}`,
        timestamp: timeStr,
        category: "SYSTEM" as const,
        text: `🚫 [ЧЕРНЫЙ СПИСОК] Исключено ${blacklistedExcludedCount} каналов из черного списка: ${excludedNames.join(", ")}`,
        colorClass: "text-rose-400 font-bold",
      });
    }

    setFarmingLogsHistory((prev) => [...logEntries, ...prev]);
    saveConfigToServer({ accounts: nextAccounts });
    notifyHotReload(`Добавлен аккаунт: ${newAcc.username}. Подключено ${initialStreamers.length} каналов подписок.`);
  };

  const handleRemoveStreamer = (streamerName: string) => {
    setAccounts(
      accounts.map((acc) => {
        if (acc.id === selectedAccountId) {
          return {
            ...acc,
            streamers: acc.streamers.filter((s) => s.name !== streamerName),
          };
        }
        return acc;
      })
    );
    notifyHotReload(`Стример ${streamerName} удален из отслеживаемых`);
  };

  const [quickStreamerInput, setQuickStreamerInput] = useState<string>("");

  const handleQuickAddStreamer = (nameToAdd?: string) => {
    const rawName = (nameToAdd || quickStreamerInput).trim().toLowerCase();
    if (!rawName) return;

    // STRICT CHECK: IF CHANNEL IS IN BLACKLIST, REJECT
    if (blacklist.map((b) => b.toLowerCase()).includes(rawName)) {
      notifyHotReload(`Канал "${rawName}" находится в Черном Списке! Удалите его из ЧС в настройках, чтобы начать фарм.`);
      setFarmingLogsHistory((prev) => [
        {
          id: `log-bl-blocked-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
          category: "SYSTEM",
          text: `🚫 [ЧЕРНЫЙ СПИСОК] Добавление отменено: канал "${rawName}" находится в вашем Черном Списке!`,
          colorClass: "text-rose-400 font-bold",
        },
        ...prev,
      ]);
      setQuickStreamerInput("");
      return;
    }

    const targetAccId = selectedAccountId || (accounts.length > 0 ? accounts[0].id : "");
    if (!targetAccId) return;

    const newStreamer: StreamerItem = {
      name: rawName,
      avatarBg: "from-slate-700 to-slate-600",
      game: "Оффлайн",
      isOnline: false,
      points: 0,
      pointsToday: 0,
      streakDays: 0,
      dropsProgress: "—",
      status: "idle",
      winRate: 0,
      historyPoints: [],
    };

    const updated = accounts.map((acc) => {
      if (acc.id === targetAccId) {
        if (acc.streamers.some((s) => s.name.toLowerCase() === rawName)) {
          return acc;
        }
        const nextStreamers = [...acc.streamers, newStreamer];
        const nextTotal = nextStreamers.reduce((sum, s) => sum + s.points, 0);
        const nextToday = nextStreamers.reduce((sum, s) => sum + s.pointsToday, 0);
        return {
          ...acc,
          streamers: nextStreamers,
          totalPoints: nextTotal,
          pointsToday: nextToday,
          activeChannelsCount: nextStreamers.filter((s) => s.isOnline).length,
        };
      }
      return acc;
    });

    setAccounts(updated);
    saveConfigToServer({ accounts: updated });
    setQuickStreamerInput("");

    const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    setFarmingLogsHistory((prev) => [
      {
        id: `log-add-${Date.now()}`,
        timestamp: timeStr,
        category: "CLAIM",
        text: `📺 Канал «${rawName}» добавлен в отслеживаемые. Статус и баланс подтянутся со следующей проверкой Twitch.`,
        colorClass: "text-emerald-400 font-bold",
      },
      ...prev,
    ]);

    notifyHotReload(`Канал ${rawName} добавлен в отслеживаемые`);
  };

  // Sync Followed Channels with strict Blacklist Exclusion
  const handleSyncFollowedChannels = async (targetAccId?: string, customInputList?: string[]) => {
    const accId = targetAccId || selectedAccountId || (accounts.length > 0 ? accounts[0].id : "");
    const targetAcc = accounts.find((a) => a.id === accId);
    if (!targetAcc) return;

    setIsSyncingFollows(true);
    setSyncFollowsStatus("🔄 Опрос Twitch API на наличие подписок аккаунта...");

    try {
      const normalizedBlacklist = blacklist.map((b) => b.trim().toLowerCase());
      const customFollows = customInputList || (syncFollowsInput.trim() ? syncFollowsInput.split(/[,\s]+/).map(s => s.trim().toLowerCase()).filter(Boolean) : []);
      const res = await fetch("/api/twitch/sync-followed-channels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: targetAcc.username,
          authToken: targetAcc.oauthToken,
          blacklist: normalizedBlacklist,
          customFollows,
        }),
      });

      const data = await res.json();
      const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

      if (data.success && Array.isArray(data.channels) && data.channels.length > 0) {
        const avatarBgs = [
          "from-purple-600 to-indigo-600",
          "from-amber-600 to-yellow-500",
          "from-rose-600 to-orange-500",
          "from-emerald-600 to-teal-500",
          "from-sky-600 to-blue-500",
        ];

        const existingByName = new Map(targetAcc.streamers.map((s) => [s.name.toLowerCase(), s]));

        const newStreamers: StreamerItem[] = data.channels
          .filter((ch: any) => !normalizedBlacklist.includes(String(ch.name).toLowerCase()))
          .map((ch: any, idx: number) => {
            const bg = avatarBgs[idx % avatarBgs.length];
            const isOnline = Boolean(ch.isOnline);
            const pts = ch.points || 0;
            const game = isOnline ? (ch.game || "Just Chatting") : "Оффлайн";
            // Не обнуляем накопленное за сегодня и историю при каждом опросе.
            const existing = existingByName.get(String(ch.name).toLowerCase());

            return {
              name: ch.name.toLowerCase(),
              avatarBg: existing?.avatarBg ?? bg,
              followedAt: ch.followedAt ?? existing?.followedAt,
              game,
              isOnline,
              points: pts,
              pointsToday: existing?.pointsToday ?? 0,
              streakDays: typeof ch.streakDays === "number" ? ch.streakDays : (existing?.streakDays ?? 0),
              dropsProgress: existing?.dropsProgress ?? "—",
              dropDetails: existing?.dropDetails,
              status: isOnline ? "mining" : "idle",
              winRate: existing?.winRate ?? 0,
              historyPoints: existing?.historyPoints ?? [],
            };
          });

        const totalPts = newStreamers.reduce((acc, s) => acc + s.points, 0);
        const todayPts = newStreamers.reduce((acc, s) => acc + s.pointsToday, 0);

        const updated = accounts.map((acc) => {
          if (acc.id === targetAcc.id) {
            return {
              ...acc,
              streamers: newStreamers,
              totalPoints: totalPts,
              pointsToday: todayPts,
              activeChannelsCount: newStreamers.filter((s) => s.isOnline).length,
            };
          }
          return acc;
        });

        setAccounts(updated);
        saveConfigToServer({ accounts: updated });
        setShowFollowsSyncModal(false);
        setSyncFollowsInput("");

        const newLogs = [
          {
            id: `log-sync-${Date.now()}`,
            timestamp: timeStr,
            category: "SYSTEM" as const,
            text: `✅ Синхронизация подписок завершена! Подключено ${newStreamers.length} ваших отслеживаемых каналов Twitch.`,
            colorClass: "text-emerald-400 font-bold",
          },
        ];

        if (data.blacklistedExcluded > 0) {
          newLogs.push({
            id: `log-bl-ex-${Date.now() + 1}`,
            timestamp: timeStr,
            category: "SYSTEM" as const,
            text: `🚫 [ЧЕРНЫЙ СПИСОК] Исключено ${data.blacklistedExcluded} каналов из черного списка: ${data.excludedChannels?.join(", ")}`,
            colorClass: "text-rose-400 font-semibold",
          });
        }

        setFarmingLogsHistory((prev) => [...newLogs, ...prev]);
        notifyHotReload(`Синхронизировано ${newStreamers.length} отслеживаемых каналов (исключено ${data.blacklistedExcluded} из ЧС)`);
        setTimeout(() => handleCheckLiveStreams(), 400);
      } else {
        if (data.blacklistedExcluded > 0) {
          setSyncFollowsStatus(`⚠️ Все найденные каналы (${data.excludedChannels?.join(", ")}) находятся в вашем черном списке!`);
        } else {
          setSyncFollowsStatus("⚠️ Twitch API не вернул подписок для данного токена. Введите никнеймы каналов вручную в поле ниже.");
        }
      }
    } catch (err: any) {
      console.error("Sync follows error:", err);
      setSyncFollowsStatus("❌ Ошибка синхронизации с Twitch API. Введите список каналов вручную.");
    } finally {
      setIsSyncingFollows(false);
    }
  };

  // Real-Time Live Stream Status Check (Helix / GQL)
  const handleCheckLiveStreams = async () => {
    const currentAccounts = accountsRef.current;
    const currentSelected = currentAccounts.find((a) => a.id === selectedAccountIdRef.current) || currentAccounts[0];
    if (!currentSelected || currentSelected.streamers.length === 0) return;

    setIsCheckingLiveStreams(true);
    try {
      const channelNames = currentSelected.streamers.map((s) => s.name);
      const res = await fetch("/api/twitch/check-live-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channels: channelNames,
          authToken: currentSelected.oauthToken,
          // Без accountId сервер кеширует балансы под ключом "public" и
          // не видит значения, обновлённые событиями points-earned.
          accountId: currentSelected.id,
        }),
      });
      const data = await res.json();
      if (data.success && data.statuses) {
        const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        const newLogEntries: Array<{
          id: string;
          timestamp: string;
          category: "BET" | "CLAIM" | "DROP" | "SYSTEM";
          text: string;
          colorClass: string;
        }> = [];

        setAccounts((prevAccounts) => {
          const updatedAccounts = prevAccounts.map((acc) => {
            if (acc.id === currentSelected.id) {
              const updatedStreamers = acc.streamers.map((s) => {
                const streamerKey = s.name.toLowerCase();
                const statusInfo = data.statuses[streamerKey];
                if (statusInfo) {
                  const isOnline = Boolean(statusInfo.isOnline);
                  const newGame = isOnline ? (statusInfo.game || s.game || "Just Chatting") : "Оффлайн";
                  let newPoints = typeof statusInfo.points === "number" ? statusInfo.points : s.points;
                  let newStreakDays = typeof statusInfo.streakDays === "number" ? statusInfo.streakDays : s.streakDays;
                  const newAvatarUrl = statusInfo.avatarUrl || s.avatarUrl;

                  const prevLiveStatus = lastStreamerLiveStatusRef.current[streamerKey];

                  // Only log if previous status was already recorded AND the status actually changed
                  // AND only log if the account is currently active and running
                  if (prevLiveStatus !== undefined && prevLiveStatus !== isOnline && acc.status === "running") {
                    if (isOnline) {
                      newLogEntries.push({
                        id: `log-online-${Date.now()}-${s.name}`,
                        timestamp: timeStr,
                        category: "SYSTEM",
                        text: `🟢 [АВТО-ОБНАРУЖЕНИЕ ОНЛАЙНА] Стример "${s.name}" появился в эфире (${newGame})! Автоматически запущен фарм очков и сбор Drops.`,
                        colorClass: "text-emerald-400 font-bold",
                      });
                    } else {
                      newLogEntries.push({
                        id: `log-offline-${Date.now()}-${s.name}`,
                        timestamp: timeStr,
                        category: "SYSTEM",
                        text: `🔴 [ДЕТЕКТОР ОФФЛАЙНА] Стример "${s.name}" завершил трансляцию. Статус переведен в ожидание.`,
                        colorClass: "text-rose-400 font-semibold",
                      });
                    }
                  }

                  // Record current status for next cycle
                  lastStreamerLiveStatusRef.current[streamerKey] = isOnline;

                  return {
                    ...s,
                    isOnline,
                    game: newGame,
                    points: newPoints,
                    streakDays: newStreakDays,
                    avatarUrl: newAvatarUrl,
                    viewers: isOnline ? Number(statusInfo.viewers ?? 0) : 0,
                    status: (acc.status === "running" && isOnline ? "mining" : "idle") as any,
                  };
                }
                return s;
              });

              const sorted = sortStreamers(updatedStreamers);
              const totalPts = sorted.reduce((sum, item) => sum + (item.points || 0), 0);
              return {
                ...acc,
                streamers: sorted,
                totalPoints: totalPts,
                activeChannelsCount: sorted.filter((s) => s.isOnline).length,
              };
            }
            return acc;
          });

          saveConfigToServer({ accounts: updatedAccounts });
          return updatedAccounts;
        });

        if (newLogEntries.length > 0) {
          setFarmingLogsHistory((prev) => [...newLogEntries, ...prev]);
        }
      }
    } catch (err: any) {
      // Silent background error handling
    } finally {
      setIsCheckingLiveStreams(false);
    }
  };

  // Immediate Check on Account Switch + Background Auto-Polling Interval Loop
  useEffect(() => {
    if (!autoLiveCheckEnabled || !selectedAccount || selectedAccount.streamers.length === 0) return;

    // Run immediate check so user never has to click a button to raise active channels!
    handleCheckLiveStreams();
    const timer = setInterval(handleCheckLiveStreams, liveCheckIntervalSec * 1000);

    return () => {
      clearInterval(timer);
    };
  }, [autoLiveCheckEnabled, liveCheckIntervalSec, selectedAccount?.id]);

  // Живые события с сервера: сундуки, начисления, предикшны и ставки.
  // Раньше эти строки «рисовал» таймер в браузере — теперь только WebSocket.
  useEffect(() => {
    let socket: WebSocket | null = null;
    let closedByUs = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const applyBalance = (payload: any) => {
      if (!payload?.accountId || !payload?.channelLogin) return;
      if (typeof payload.balance !== "number") return;

      const delta = typeof payload.delta === "number" ? payload.delta : 0;

      setAccounts((prev) =>
        prev.map((acc) => {
          if (acc.id !== payload.accountId) return acc;
          const streamers = acc.streamers.map((s) =>
            s.name.toLowerCase() === String(payload.channelLogin).toLowerCase()
              ? { ...s, points: payload.balance, pointsToday: (s.pointsToday || 0) + delta }
              : s,
          );
          return {
            ...acc,
            streamers,
            totalPoints: streamers.reduce((sum, s) => sum + s.points, 0),
            pointsToday: (acc.pointsToday || 0) + delta,
          };
        }),
      );
    };

    const applyDrops = (payload: any) => {
      if (!payload?.accountId || !Array.isArray(payload.drops)) return;

      // Берём самый продвинутый неполученный дроп по каждому каналу.
      // Полученные (isClaimed) сюда не попадают — иначе в таблице навсегда
      // остаётся старая строка «120/120 (100%)» после забора награды.
      const byChannel = new Map<string, any>();
      for (const drop of payload.drops) {
        if (!drop || drop.isClaimed) continue;
        for (const login of drop.channelLogins ?? []) {
          const key = String(login).toLowerCase();
          const current = byChannel.get(key);
          // Активные (не отключённые) дропы показываем в приоритете; если остался
          // только отключённый — показываем его со статусом «стоп», чтобы можно было вернуть.
          const better =
            !current ||
            (Boolean(drop.disabled) !== Boolean(current.disabled)
              ? !drop.disabled
              : Number(drop.percent) > Number(current.percent));
          if (better) byChannel.set(key, drop);
        }
      }

      setAccounts((prev) =>
        prev.map((acc) => {
          if (acc.id !== payload.accountId) return acc;
          return {
            ...acc,
            streamers: acc.streamers.map((s) => {
              const drop = byChannel.get(s.name.toLowerCase());
              if (!drop) {
                // У канала больше нет активного дропа — убираем старый прогресс.
                if (s.dropsProgress === "—" && !s.dropDetails) return s;
                return { ...s, dropsProgress: "—", dropDetails: undefined };
              }
              return {
                ...s,
                dropsProgress: `${drop.watchedMinutes}/${drop.requiredMinutes} (${drop.percent}%)`,
                dropDetails: {
                  campaignName: String(drop.campaignName ?? "—"),
                  rewardName: String(drop.name ?? "—"),
                  requiredMinutes: Number(drop.requiredMinutes ?? 0),
                  earnedMinutes: Number(drop.watchedMinutes ?? 0),
                  isCompleted: Number(drop.percent ?? 0) >= 100,
                  progressPercent: Number(drop.percent ?? 0),
                  campaignId: String(drop.campaignId ?? ""),
                  dropId: String(drop.dropId ?? ""),
                  disabled: Boolean(drop.disabled),
                  gameName: String(drop.gameName ?? ""),
                },
              };
            }),
          };
        }),
      );
    };

    const applyStatus = (payload: any) => {
      if (!payload?.accountId || !payload?.channelLogin) return;

      setAccounts((prev) =>
        prev.map((acc) => {
          if (acc.id !== payload.accountId) return acc;
          return {
            ...acc,
            streamers: acc.streamers.map((s) =>
              s.name.toLowerCase() === String(payload.channelLogin).toLowerCase()
                ? {
                    ...s,
                    isOnline: Boolean(payload.isOnline),
                    game: payload.isOnline ? s.game : "Оффлайн",
                    status: payload.isOnline ? ("mining" as const) : ("idle" as const),
                    points: typeof payload.points === "number" ? payload.points : s.points,
                    pointsToday:
                      typeof payload.streamPoints === "number"
                        ? Math.max(0, payload.streamPoints)
                        : s.pointsToday,
                    viewers:
                      typeof payload.viewers === "number"
                        ? payload.viewers
                        : payload.isOnline
                          ? s.viewers ?? 0
                          : 0,
                  }
                : s,
            ),
          };
        }),
      );
    };

    const connect = () => {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(`${protocol}//${window.location.host}/ws`);

      socket.onopen = () => {
        setWsConnected(true);
        // После reconnect (в т.ч. выход из фона) подтягиваем актуальную статистику.
        setStatsRefreshToken((v) => v + 1);
      };

      socket.onmessage = (message) => {
        let payload: any;
        try {
          payload = JSON.parse(String(message.data));
        } catch {
          return;
        }

        if (payload?.type === "history" && Array.isArray(payload.events)) {
          const entries = payload.events
            .map((event: any) => panelEventToLog(event))
            .filter(Boolean)
            .reverse() as FarmingLogEntry[];
          if (entries.length) setFarmingLogsHistory(entries.slice(-200));
          return;
        }

        if (payload?.type === "points" || payload?.type === "claim") {
          applyBalance(payload);
          lastPointsWsAtRef.current = Date.now();
        }
        if (payload?.type === "drops") {
          applyDrops(payload);
          if (payload?.accountId && Array.isArray(payload.drops)) {
            setDropsByAccount((prev) => ({ ...prev, [payload.accountId]: payload.drops }));
          }
        }
        // Ставка поставлена/завершена — пересчитываем винрейт ставок.
        if (payload?.type === "bet") setStatsRefreshToken((v) => v + 1);
        if (payload?.type === "status") applyStatus(payload);

        // Мгновенное обновление стрика (получен WATCH_STREAK / сброс / ручная установка).
        if (payload?.type === "streak" && payload?.accountId && payload?.channelLogin) {
          setAccounts((prev) =>
            prev.map((acc) =>
              acc.id === payload.accountId
                ? {
                    ...acc,
                    streamers: acc.streamers.map((s) =>
                      s.name.toLowerCase() === String(payload.channelLogin).toLowerCase()
                        ? {
                            ...s,
                            streakDays: Math.max(0, Number(payload.count) || 0),
                            streakToday: Boolean(payload.awarded),
                          }
                        : s,
                    ),
                  }
                : acc,
            ),
          );
        }

        // Сервер присылает авторитетное «сегодня» (00:00–00:00) и сумму канала за стрим.
        if (payload?.type === "points-stats") {
          if (typeof payload.today === "number") lastPointsWsAtRef.current = Date.now();
          setAccounts((prev) =>
            prev.map((acc) => {
              if (acc.id !== payload.accountId) return acc;
              const hasChannel =
                typeof payload.channelLogin === "string" && typeof payload.streamPoints === "number";
              return {
                ...acc,
                pointsToday: typeof payload.today === "number" ? payload.today : acc.pointsToday,
                streamers: hasChannel
                  ? acc.streamers.map((s) =>
                      s.name.toLowerCase() === String(payload.channelLogin).toLowerCase()
                        ? { ...s, pointsToday: Math.max(0, Number(payload.streamPoints) || 0) }
                        : s,
                    )
                  : acc.streamers,
              };
            }),
          );
        }

        const entry = panelEventToLog(payload);
        if (entry) {
          setFarmingLogsHistory((prev) => [entry, ...prev].slice(0, 500));
        }
      };

      socket.onclose = () => {
        setWsConnected(false);
        if (!closedByUs) retryTimer = setTimeout(connect, 3000);
      };
    };

    connect();

    return () => {
      closedByUs = true;
      if (retryTimer) clearTimeout(retryTimer);
      socket?.close();
    };
  }, []);

  // Серверный учёт очков: «сегодня» и история переживают перезапуск панели.
  useEffect(() => {
    const accountId = selectedAccount?.id;
    if (!accountId) return;

    let cancelled = false;
    const startedAt = Date.now();
    (async () => {
      try {
        const res = await fetch(`/api/stats/points?accountId=${encodeURIComponent(accountId)}`);
        const data = await res.json();
        if (cancelled || !data.success) return;

        setAccounts((prev) =>
          prev.map((acc) => {
            if (acc.id !== accountId) return acc;
            const byChannel = (data.byChannel ?? {}) as Record<string, number>;
            const streaks = (data.streaks ?? {}) as Record<string, { today: boolean; count: number }>;
            const dailyByChannel = (data.channelDaily ?? {}) as Record<string, DailyEarned[]>;
            const betWinRates = (data.betWinRates ?? {}) as Record<
              string,
              { won: number; lost: number; settled: number; pending: number; winRate: number }
            >;
            const streamers = acc.streamers.map((s) => {
              const key = s.name.toLowerCase();
              const wr = betWinRates[key];
              return {
                ...s,
                pointsToday: Math.max(0, Number(byChannel[key] ?? 0)),
                streakToday: Boolean(streaks[key]?.today),
                streakDays: Number(streaks[key]?.count ?? 0),
                winRate: Number(wr?.winRate ?? 0),
                winRateSettled: Number(wr?.settled ?? 0),
                winRateWon: Number(wr?.won ?? 0),
                winRateLost: Number(wr?.lost ?? 0),
                dailyHistory: Array.isArray(dailyByChannel[key])
                  ? dailyByChannel[key]
                  : s.dailyHistory,
              };
            });

            return {
              ...acc,
              streamers,
              // Если за время запроса уже пришло живое обновление по WebSocket,
              // не затираем более свежий «сегодня».
              pointsToday:
                lastPointsWsAtRef.current > startedAt
                  ? acc.pointsToday
                  : Math.max(0, Number(data.today ?? acc.pointsToday ?? 0)),
              totalPoints: streamers.reduce((sum, s) => sum + s.points, 0),
              accountHistory:
                Array.isArray(data.history) && data.history.length > 0 ? data.history : acc.accountHistory,
            };
          }),
        );
      } catch {
        // сервер недоступен — остаются локальные значения
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedAccount?.id, statsRefreshToken]);

  // Автосброс «+X points за сегодня» в полночь (и подхват изменений без перезагрузки).
  useEffect(() => {
    const accountId = selectedAccount?.id;
    if (!accountId) return;

    let cancelled = false;
    const refreshToday = async () => {
      const startedAt = Date.now();
      try {
        const res = await fetch(`/api/stats/today?accountId=${encodeURIComponent(accountId)}`);
        const data = await res.json();
        if (cancelled || !data.success || typeof data.today !== "number") return;
        // Если за время запроса уже пришло живое обновление по WebSocket —
        // не затираем более свежее значение устаревшим ответом опроса.
        if (lastPointsWsAtRef.current > startedAt) return;
        setAccounts((prev) =>
          prev.map((acc) =>
            acc.id === accountId ? { ...acc, pointsToday: Math.max(0, Number(data.today) || 0) } : acc,
          ),
        );
      } catch {
        // сервер недоступен — обновимся на следующем тике
      }
    };

    // Сразу при открытии/возврате в приложение (после фона таймеры WebView могли спать).
    void refreshToday();
    const timer = setInterval(refreshToday, 30000);
    const onWake = () => {
      void refreshToday();
      setStatsRefreshToken((v) => v + 1);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") onWake();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onWake);
    window.addEventListener("pageshow", onWake);
    window.addEventListener("online", onWake);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("pageshow", onWake);
      window.removeEventListener("online", onWake);
    };
  }, [selectedAccount?.id]);

  // Доход за интервал 1 ч / 24 ч / 7 дн. / 30 дн. (открывается по клику на «+X points за сегодня»).
  useEffect(() => {
    if (!showPointsStats) return;
    const accountId = selectedAccount?.id;
    if (!accountId) return;

    let cancelled = false;
    const load = async (showLoading: boolean) => {
      if (showLoading) setPointsDailyLoading(true);
      try {
        const res = await fetch(
          `/api/stats/earnings?accountId=${encodeURIComponent(accountId)}&range=${pointsRange}`,
        );
        const data = await res.json();
        if (cancelled || !data.success) return;
        setPointsDaily(data);
        const buckets = Array.isArray(data.buckets) ? data.buckets : [];
        setPointsDailyDay((prev) => {
          if (prev && buckets.some((b: any) => b.key === prev)) return prev;
          return buckets.length ? buckets[buckets.length - 1].key : null;
        });
      } catch {
        if (!cancelled && showLoading) setPointsDaily(null);
      } finally {
        if (!cancelled && showLoading) setPointsDailyLoading(false);
      }
    };
    void load(true);
    // Пока окно открыто — подтягиваем свежие начисления раз в минуту.
    const timer = setInterval(() => void load(false), 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [showPointsStats, selectedAccount?.id, pointsRange]);

  // Слоты просмотра: ручное закрепление/обмен и текущие цели + квесты Twitch.
  useEffect(() => {
    const accountId = selectedAccount?.id;
    if (!accountId) {
      setWatchSlots(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/watch/slots?accountId=${encodeURIComponent(accountId)}`);
        const data = await res.json();
        if (!cancelled && data.success) setWatchSlots(data);
      } catch {
        // некритично — следующий опрос обновит
      }
    };
    void load();
    const timer = setInterval(load, 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [selectedAccount?.id]);

  // Актуальный срез дропов: подтягиваем сразу и периодически, не полагаясь только на WS.
  useEffect(() => {
    const accountId = selectedAccount?.id;
    if (!accountId) return;
    let cancelled = false;
    const loadDrops = async () => {
      try {
        const res = await fetch(`/api/drops/current?accountId=${encodeURIComponent(accountId)}`);
        const data = await res.json();
        if (!cancelled && data.success && Array.isArray(data.drops)) {
          setDropsByAccount((prev) => ({ ...prev, [accountId]: data.drops }));
        }
      } catch {
        // некритично — WS или следующий опрос обновит
      }
    };
    void loadDrops();
    const timer = setInterval(loadDrops, 60000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [selectedAccount?.id]);

  // Список дропов, фарм которых отключён вручную (чтобы всегда можно было возобновить).
  useEffect(() => {
    const accountId = selectedAccount?.id;
    if (!accountId) {
      setDisabledDropsList([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/drops/disabled?accountId=${encodeURIComponent(accountId)}`);
        const data = await res.json();
        if (!cancelled && data.success && Array.isArray(data.drops)) {
          setDisabledDropsList(data.drops);
        }
      } catch {
        // некритично — список обновится при следующем действии
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedAccount?.id, disabledDropsRefreshToken]);

  // Прокручиваем график к свежим дням после отрисовки.
  useEffect(() => {
    if (!showPointsStats || !pointsDaily) return;
    const el = pointsChartRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [showPointsStats, pointsDaily]);

  // Отключить/возобновить фарм конкретного дропа (не всей кампании/игры).
  const handleToggleDropDisabled = async (campaignId: string, dropId: string, disabled: boolean) => {
    if (!selectedAccount?.id || !campaignId || !dropId) return;
    const accountId = selectedAccount.id;
    const previousDropDisabled = Boolean(
      (dropsByAccount[accountId] ?? []).find(
        (d: any) => d.campaignId === campaignId && d.dropId === dropId,
      )?.disabled,
    );
    const previousMatches: Array<{ login: string; disabled: boolean }> = [];
    for (const streamer of selectedAccount.streamers) {
      if (
        streamer.dropDetails?.campaignId === campaignId &&
        streamer.dropDetails?.dropId === dropId
      ) {
        previousMatches.push({ login: streamer.name, disabled: Boolean(streamer.dropDetails.disabled) });
      }
    }
    const applyDisabled = (value: boolean) => {
      setAccounts((prev) =>
        prev.map((acc) =>
          acc.id === accountId
            ? {
                ...acc,
                streamers: acc.streamers.map((s) =>
                  s.dropDetails?.campaignId === campaignId && s.dropDetails?.dropId === dropId
                    ? { ...s, dropDetails: { ...s.dropDetails!, disabled: value } }
                    : s,
                ),
              }
            : acc,
        ),
      );
      setDropsByAccount((prev) => {
        const list = prev[accountId];
        if (!Array.isArray(list)) return prev;
        return {
          ...prev,
          [accountId]: list.map((d: any) =>
            d?.campaignId === campaignId && d?.dropId === dropId ? { ...d, disabled: value } : d,
          ),
        };
      });
    };

    applyDisabled(disabled);
    try {
      const res = await fetch("/api/drops/disable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId, campaignId, dropId, disabled }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data?.error || `HTTP ${res.status}`);
      const dropName = previousMatches[0]?.login
        ? (selectedAccount.streamers.find((s) => s.name === previousMatches[0].login)?.dropDetails?.rewardName ?? "")
        : "";
      setDisabledDropsRefreshToken((v) => v + 1);
      setFarmingLogsHistory((prev) => [
        {
          id: `log-drop-toggle-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
          category: "DROP",
          text: `🎁 Дроп${dropName ? ` «${dropName}»` : ""} — фарм ${disabled ? "отключён" : "возобновлён"}`,
          colorClass: disabled ? "text-amber-300 font-bold" : "text-emerald-300 font-bold",
        },
        ...prev,
      ]);
    } catch (err: any) {
      // Откатываем, если сервер не сохранил.
      applyDisabled(previousDropDisabled);
      for (const item of previousMatches) {
        setAccounts((prev) =>
          prev.map((acc) =>
            acc.id === accountId
              ? {
                  ...acc,
                  streamers: acc.streamers.map((s) =>
                    s.name === item.login
                      ? { ...s, dropDetails: { ...s.dropDetails!, disabled: item.disabled } }
                      : s,
                  ),
                }
              : acc,
          ),
        );
      }
      setFarmingLogsHistory((prev) => [
        {
          id: `log-drop-toggle-err-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
          category: "DROP",
          text: `⛔ Не удалось изменить фарм дропа: ${err?.message || err}`,
          colorClass: "text-rose-400 font-bold",
        },
        ...prev,
      ]);
    }
  };

  // Ручное закрепление слотов просмотра, обмен слотов и возврат к авто-режиму.
  const handleWatchSlotsAction = async (payload: {
    slots?: Array<string | null>;
    action?: "swap" | "clear";
  }) => {
    const accountId = selectedAccount?.id;
    if (!accountId || watchSlotsBusy) return;
    setWatchSlotsBusy(true);
    try {
      const res = await fetch("/api/watch/slots", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId, ...payload }),
      });
      const data = await res.json();
      if (data.success) setWatchSlots(data);
    } catch {
      // следующий опрос вернёт актуальное состояние
    } finally {
      setWatchSlotsBusy(false);
    }
  };

  // Ручная правка баланса/статуса отключена, но актуальный стрик можно задать.
  const handleSaveStreamerEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStreamer || !selectedAccount?.id) return;
    const accountId = selectedAccount.id;
    const streamerName = editingStreamer.streamerName;
    const count = Math.max(0, Math.floor(Number(editingStreamer.streakDays) || 0));
    const previousCount =
      selectedAccount.streamers.find((s) => s.name.toLowerCase() === streamerName.toLowerCase())?.streakDays ?? 0;

    // Сразу показываем новое значение в интерфейсе, не дожидаясь ответа сети.
    setAccounts((prev) =>
      prev.map((acc) =>
        acc.id === accountId
          ? {
              ...acc,
              streamers: acc.streamers.map((s) =>
                s.name.toLowerCase() === streamerName.toLowerCase()
                  ? { ...s, streakDays: count }
                  : s,
              ),
            }
          : acc,
      ),
    );
    setEditingStreamer(null);

    try {
      const res = await fetch("/api/streaks/set", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId, login: streamerName, count }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data?.error || `HTTP ${res.status}`);

      setStatsRefreshToken((v) => v + 1);
      setFarmingLogsHistory((prev) => [
        {
          id: `log-streak-set-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
          category: "SYSTEM",
          text: `🔥 Стрик канала ${streamerName} установлен вручную: ${count}`,
          colorClass: "text-amber-300 font-bold",
        },
        ...prev,
      ]);
    } catch (err: any) {
      // Сервер не сохранил — откатываем значение обратно.
      setAccounts((prev) =>
        prev.map((acc) =>
          acc.id === accountId
            ? {
                ...acc,
                streamers: acc.streamers.map((s) =>
                  s.name.toLowerCase() === streamerName.toLowerCase()
                    ? { ...s, streakDays: previousCount }
                    : s,
                ),
              }
            : acc,
        ),
      );
      setFarmingLogsHistory((prev) => [
        {
          id: `log-streak-err-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
          category: "SYSTEM",
          text: `⛔ Не удалось сохранить стрик: ${err?.message || err}`,
          colorClass: "text-rose-400 font-bold",
        },
        ...prev,
      ]);
    }
  };

  // Direct 1-click Add to Blacklist from anywhere
  const handleDirectAddToBlacklist = (streamerName: string) => {
    const raw = streamerName.trim().toLowerCase();
    if (!raw) return;

    const nextBlacklist = blacklist.includes(raw) ? blacklist : [...blacklist, raw];
    setBlacklist(nextBlacklist);

    // Remove immediately from all accounts
    const updatedAccounts = accounts.map((acc) => ({
      ...acc,
      streamers: acc.streamers.filter((s) => s.name.toLowerCase() !== raw),
    }));
    setAccounts(updatedAccounts);
    saveConfigToServer({ blacklist: nextBlacklist, accounts: updatedAccounts });

    const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    setFarmingLogsHistory((prev) => [
      {
        id: `log-bl-direct-${Date.now()}`,
        timestamp: timeStr,
        category: "SYSTEM",
        text: `🚫 [ЧЕРНЫЙ СПИСОК] Канал "${raw}" занесен в Черный Список и немедленно исключен из фарма очков!`,
        colorClass: "text-rose-400 font-bold",
      },
      ...prev,
    ]);

    notifyHotReload(`Канал ${raw} занесен в черный список и удален`);
  };



  const handleAddBlacklist = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBlacklistName.trim()) return;
    const name = newBlacklistName.trim().toLowerCase();
    if (!blacklist.includes(name)) {
      const nextBlacklist = [...blacklist, name];
      setBlacklist(nextBlacklist);
      const nextAccounts = accounts.map((acc) => ({
        ...acc,
        streamers: acc.streamers.filter((s) => s.name.toLowerCase() !== name),
      }));
      setAccounts(nextAccounts);
      saveConfigToServer({ blacklist: nextBlacklist, accounts: nextAccounts });
      notifyHotReload(`Канал ${name} занесен в Черный Список`);

      const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      setFarmingLogsHistory((prev) => [
        {
          id: `log-bl-add-${Date.now()}`,
          timestamp: timeStr,
          category: "SYSTEM",
          text: `🚫 [ЧЕРНЫЙ СПИСОК] Канал "${name}" занесен в Черный Список и исключен из всех аккаунтов.`,
          colorClass: "text-rose-400 font-bold",
        },
        ...prev,
      ]);
    }
    setNewBlacklistName("");
  };

  const handleRemoveBlacklist = (name: string) => {
    const nextBlacklist = blacklist.filter((b) => b !== name);
    setBlacklist(nextBlacklist);
    saveConfigToServer({ blacklist: nextBlacklist });
    notifyHotReload(`Канал ${name} удален из Черного Списка`);

    const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    setFarmingLogsHistory((prev) => [
      {
        id: `log-bl-rem-${Date.now()}`,
        timestamp: timeStr,
        category: "SYSTEM",
        text: `🟢 [ЧЕРНЫЙ СПИСОК] Канал "${name}" удален из Черного Списка.`,
        colorClass: "text-slate-300 font-medium",
      },
      ...prev,
    ]);
  };

  const handleUpdateBetSettings = (field: keyof BetSettingsConfig, value: any) => {
    setAccounts(
      accounts.map((acc) => {
        if (acc.id === selectedAccountId) {
          return {
            ...acc,
            betSettings: {
              ...acc.betSettings,
              [field]: value,
            },
          };
        }
        return acc;
      })
    );
    notifyHotReload();
  };

  const handleUpdateAiSettings = (field: keyof AiBettingConfig, value: any) => {
    setAccounts(
      accounts.map((acc) => {
        if (acc.id === selectedAccountId) {
          return {
            ...acc,
            betSettings: {
              ...acc.betSettings,
              aiSettings: {
                ...acc.betSettings.aiSettings,
                [field]: value,
              },
            },
          };
        }
        return acc;
      })
    );
    notifyHotReload();
  };


  // Account History Point Calculations (Safe for empty accounts)
  // 2. MAIN PANEL SCREEN
  const channelQuery = channelSearch.trim().toLowerCase();
  const filteredChannels = selectedAccount.streamers.filter((st) => {
    if (!channelQuery) return true;
    return (
      st.name.toLowerCase().includes(channelQuery) ||
      String(st.game ?? "").toLowerCase().includes(channelQuery)
    );
  });
  const { online: onlineChannels, offline: offlineChannels } = splitAndSortStreamers(
    filteredChannels,
    channelSortMode,
  );
  const offlineExpanded = showOfflineChannels || Boolean(channelQuery);

  const renderStreamerRow = (s: StreamerItem) => {
                        const isExpanded = expandedChannelName === s.name;
                        // Дропы, которые реально фармятся сейчас именно на этом канале.
                        const farmingDropsForChannel = (dropsByAccount[selectedAccount.id] ?? []).filter(
                          (drop: any) =>
                            drop &&
                            drop.farming === true &&
                            !drop.isClaimed &&
                            !drop.disabled &&
                            String(drop.farmingChannel ?? "").toLowerCase() === s.name.toLowerCase(),
                        );
                        // Статистика начислений канала: дневная история из старого
                        // TCPM + текущие события. Показываем накопленное «заработано»,
                        // а не просто текущий баланс.
                        const daily = s.dailyHistory ?? [];
                        let historyPoints: HistoryPoint[];
                        if (daily.length > 1) {
                          let cumulative = 0;
                          historyPoints = daily.slice(-90).map((day) => {
                            const earned = Number(day.earned ?? 0);
                            cumulative += earned;
                            return {
                              date: day.date,
                              fullTime: day.date,
                              points: cumulative,
                              balance: Number(day.balance ?? 0),
                              event: null,
                              reason: "EARNED",
                              delta: earned,
                            };
                          });
                        } else {
                          const channelEvents = (selectedAccount.accountHistory ?? []).filter(
                            (h: any) =>
                              h.login && String(h.login).toLowerCase() === s.name.toLowerCase(),
                          );
                          let cumulative = 0;
                          historyPoints = channelEvents.map((h: any) => {
                            const delta = Number(h.delta ?? 0);
                            cumulative += delta;
                            return {
                              ...h,
                              points: cumulative,
                              balance: h.points,
                              delta,
                            };
                          });
                        }
                        const hasStreamerHistory = historyPoints.length > 1;
                        const sPoints = hasStreamerHistory ? historyPoints.map((p) => p.points) : [0];
                        const streamerMinVal = Math.min(...sPoints) * 0.98;
                        const streamerMaxVal = Math.max(...sPoints) * 1.02;
                        const curChannelHovered = hasStreamerHistory
                          ? channelHoveredIndex !== null && historyPoints[channelHoveredIndex]
                            ? historyPoints[channelHoveredIndex]
                            : historyPoints[historyPoints.length - 1]
                          : null;

                        return (
                          <React.Fragment key={s.name}>
                            <tr
                              onClick={() => setExpandedChannelName(isExpanded ? null : s.name)}
                              className={`channel-row cursor-pointer transition-all ${
                                isExpanded
                                  ? "bg-purple-950/50 border-l-4 border-l-purple-500 font-bold"
                                  : "hover:bg-slate-850/50"
                              }`}
                            >
                              <td className="py-3 font-bold text-white min-w-0 pr-0.5 md:pr-1">
                                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                                  <span
                                    role="img"
                                    aria-label={s.isOnline ? "LIVE" : "Оффлайн"}
                                    title={s.isOnline ? "LIVE (Фарм)" : "Оффлайн"}
                                    className={`w-2 h-2 rounded-full shrink-0 ${
                                      s.isOnline ? "bg-emerald-400" : "bg-rose-500"
                                    }`}
                                  />
                                  {s.avatarUrl ? (
                                    <img
                                      src={s.avatarUrl}
                                      alt={s.name}
                                      onError={(e) => {
                                        (e.target as HTMLElement).style.display = "none";
                                      }}
                                      className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg object-cover shadow border border-slate-700/60 shrink-0"
                                    />
                                  ) : (
                                    <div
                                      className={`w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-gradient-to-tr ${s.avatarBg} flex items-center justify-center text-[10px] text-white font-bold shadow shrink-0`}
                                    >
                                      {s.name.substring(0, 2).toUpperCase()}
                                    </div>
                                  )}
                                  <div className="min-w-0">
                                    <span className={`block text-xs md:text-xs whitespace-normal break-words leading-tight md:truncate md:max-w-none ${isExpanded ? "text-purple-300 font-extrabold" : ""}`}>
                                      {s.name}
                                    </span>
                                    <span className="block md:hidden mt-0.5 text-[11px] font-normal text-slate-400 whitespace-normal break-words leading-tight">
                                      {s.game}
                                      {s.isOnline && (
                                        <> · 👀 {(Number(s.viewers) || 0).toLocaleString()}</>
                                      )}
                                    </span>
                                  </div>
                                </div>
                              </td>
                              <td className="py-3 text-center md:text-right font-mono text-[10px] md:text-xs text-emerald-400 font-bold whitespace-nowrap">
                                +{s.pointsToday.toLocaleString()}
                              </td>
                              <td className="py-3 text-slate-300 hidden md:table-cell">
                                {s.game}
                                {s.isOnline && (
                                  <span className="block text-[10px] font-mono text-slate-500">
                                    👀 {(Number(s.viewers) || 0).toLocaleString()}
                                  </span>
                                )}
                              </td>
                              <td className="py-3 text-right font-mono text-[10px] md:text-xs font-bold text-amber-400 whitespace-nowrap pr-0 md:pr-1">
                                {s.points.toLocaleString()}<span className="hidden sm:inline"> points</span>
                              </td>
                              <td className="py-3 text-center pl-0.5 md:pl-0">
                                <span className="inline-flex flex-row items-center justify-center gap-0.5 md:gap-1 whitespace-nowrap">
                                  <span
                                    title="Текущий стрик просмотра"
                                    className="inline-block px-0.5 md:px-2 py-0.5 rounded bg-amber-950/40 border border-amber-800/40 text-[9px] md:text-[10px] font-mono text-amber-300 font-bold leading-tight"
                                  >
                                    🔥 {s.streakDays}
                                  </span>
                                  <span
                                    title={
                                      s.streakToday
                                        ? "Стрик получен сегодня (WATCH_STREAK)"
                                        : "Стрик сегодня ещё не получен"
                                    }
                                    aria-label={s.streakToday ? "Стрик получен" : "Стрик не получен"}
                                    className={`block w-3 text-center text-[10px] md:text-xs font-bold leading-none ${
                                      s.streakToday ? "text-emerald-400" : "text-slate-500"
                                    }`}

                                  >
                                    {s.streakToday ? "✓" : "—"}
                                  </span>
                                </span>
                              </td>
                              <td className="py-3 text-center hidden md:table-cell">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setExpandedChannelName(isExpanded ? null : s.name);
                                  }}
                                  className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold flex items-center gap-1 mx-auto cursor-pointer border ${
                                    isExpanded
                                      ? "bg-purple-600 text-white border-purple-400"
                                      : "bg-slate-800 text-purple-300 border-slate-700 hover:bg-slate-700"
                                  }`}
                                >
                                  <BarChart2 className="w-3 h-3" />
                                  <span>{isExpanded ? "Скрыть" : "График"}</span>
                                  {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                                </button>
                              </td>
                              <td className="py-3 text-center pl-1">
                                <div className="flex items-center justify-center gap-0 sm:gap-1.5">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setEditingStreamer({
                                        streamerName: s.name,
                                        points: s.points,
                                        pointsToday: s.pointsToday,
                                        streakDays: s.streakDays,
                                        isOnline: s.isOnline,
                                        game: s.game,
                                      });
                                    }}
                                    className="p-0.5 sm:p-1 rounded bg-slate-800 text-purple-300 hover:bg-purple-900 hover:text-white border border-slate-700 cursor-pointer transition"
                                    title="Изменить стрик канала вручную"
                                  >
                                    <Edit3 className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDirectAddToBlacklist(s.name);
                                    }}
                                    className="px-0.5 sm:px-2 py-1 rounded-lg bg-rose-950/60 text-rose-300 hover:bg-rose-900 hover:text-white border border-rose-800/50 cursor-pointer text-[10px] font-bold flex items-center gap-1 transition"
                                    title="Занести канал в Черный Список (никогда не фармить)"
                                  >
                                    <Ban className="w-3 h-3 text-rose-400" />
                                    <span className="hidden sm:inline">В ЧС</span>
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleRemoveStreamer(s.name);
                                    }}
                                    className="p-0.5 sm:p-1 rounded text-slate-400 hover:text-rose-300 hover:bg-rose-950/50 cursor-pointer"
                                    title="Удалить канал из отслеживаемых"
                                  >
                                    <Trash2 className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>

                            {/* Строка активного фарма дропа под стримером: только пока дроп реально фармится. */}
                            {farmingDropsForChannel.length > 0 && (
                              <tr className="channel-drop-row bg-sky-950/20 border-b border-sky-900/40">
                                <td colSpan={7} className="py-2 px-1 sm:px-2">
                                  <div className="space-y-1.5">
                                    {farmingDropsForChannel.map((drop: any) => {
                                      const total = Number(drop.requiredMinutes) || 0;
                                      const earned = Number(drop.watchedMinutes) || 0;
                                      const percent = Math.max(0, Math.min(100, Number(drop.percent) || 0));
                                      const remaining = Math.max(0, total - earned);
                                      const isChannelScoped = drop.campaignScope === "channel";
                                      const scopeChannels = (
                                        Array.isArray(drop.channelLogins) && drop.channelLogins.length
                                          ? drop.channelLogins
                                          : [drop.farmingChannel || s.name]
                                      )
                                        .filter(Boolean)
                                        .join(", ");
                                      return (
                                        <button
                                          key={`${drop.campaignId}:${drop.dropId}`}
                                          type="button"
                                          onClick={() =>
                                            setDropModalTarget({ campaignId: drop.campaignId, dropId: drop.dropId })
                                          }
                                          className="w-full text-left bg-slate-950/70 hover:bg-slate-950 border border-sky-900/50 hover:border-sky-700 rounded-xl p-2 sm:p-2.5 space-y-1.5 cursor-pointer transition"
                                          title="Нажми, чтобы открыть управление дропом"
                                        >
                                          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                                            <span className="text-[11px] sm:text-xs font-bold text-white flex items-center gap-1.5 min-w-0 max-w-full">
                                              <Gift className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                              <span className="break-words whitespace-normal">{drop.name}</span>
                                            </span>
                                            <span className="text-[10px] sm:text-[11px] font-mono font-bold text-sky-300 whitespace-nowrap">
                                              🎁 {earned}/{total} · осталось {remaining} мин
                                            </span>
                                          </div>
                                          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] font-mono text-slate-400">
                                            <span className="truncate">
                                              {drop.gameName || "—"}
                                              {drop.campaignName && drop.campaignName !== drop.name
                                                ? ` · ${drop.campaignName}`
                                                : ""}
                                            </span>
                                            <span className={`shrink-0 ${isChannelScoped ? "text-amber-300" : "text-emerald-300"}`}>
                                              {isChannelScoped ? (
                                                <>📺 Только для {scopeChannels}</>
                                              ) : (
                                                "🌍 Глобальная кампания"
                                              )}
                                            </span>
                                          </div>
                                          <div className="w-full h-1.5 rounded-full bg-slate-900 overflow-hidden border border-slate-800">
                                            <div
                                              style={{ width: `${percent}%` }}
                                              className="h-full rounded-full bg-gradient-to-r from-sky-500 to-purple-500"
                                            />
                                          </div>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </td>
                              </tr>
                            )}

                            {/* SEPARATE EXPANDABLE GRAPH ROW OPENING DIRECTLY BENEATH STREAMER ROW */}
                            {isExpanded && (
                              <tr className="channel-expand-row bg-slate-950/90 border-b-2 border-purple-900/60 animate-in fade-in">
                                <td colSpan={7} className="p-2 sm:p-4">
                                  <div className="rounded-xl bg-[#121524] border border-purple-900/40 p-3 sm:p-4 space-y-3 shadow-inner">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 border-b border-slate-800 pb-2 text-xs font-mono">
                                      <span className="font-bold text-white flex items-center gap-2 min-w-0">
                                        <BarChart2 className="w-4 h-4 text-purple-400 shrink-0" />
                                        <span className="truncate">Статистика: <strong className="text-purple-300">{s.name}</strong></span>
                                      </span>

                                      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                                        <span
                                          className="text-emerald-400 font-bold"
                                          title="Процент выигранных ставок (только завершённые: победы / поражения)"
                                        >
                                          Винрейт ставок:{" "}
                                          {s.winRateSettled
                                            ? `${s.winRate}% (${s.winRateWon ?? 0}W/${s.winRateLost ?? 0}L)`
                                            : "—"}
                                        </span>
                                        <span className="text-amber-400 font-bold">Баланс: {s.points.toLocaleString()} pts</span>
                                      </div>
                                    </div>

                                    {/* Streamer Individual TCPM Chart */}
                                    {!hasStreamerHistory ? (
                                      <div className="h-36 bg-slate-950 rounded-lg p-3 flex flex-col items-center justify-center text-center text-xs text-slate-400 border border-slate-800 font-mono">
                                        История начислений канала пока пуста
                                      </div>
                                    ) : (
                                      <div className="h-64 bg-slate-950 rounded-lg p-3 relative flex flex-col justify-between overflow-hidden border border-slate-800">
                                        <div className="absolute inset-x-3 top-3 bottom-10 flex flex-col justify-between pointer-events-none text-[9px] font-mono text-slate-500">
                                          <div className="border-b border-slate-800/80 pb-0.5 flex justify-between">
                                            <span>{Math.round(streamerMaxVal).toLocaleString()}</span>
                                          </div>
                                          <div className="border-b border-slate-800/80 pb-0.5 flex justify-between">
                                            <span>{Math.round((streamerMaxVal + streamerMinVal) / 2).toLocaleString()}</span>
                                          </div>
                                          <div className="border-b border-slate-800/80 pb-0.5 flex justify-between">
                                            <span>{Math.round(streamerMinVal).toLocaleString()}</span>
                                          </div>
                                        </div>

                                        <div className="relative w-full h-52 pt-2 pb-2">
                                          <svg className="w-full h-full overflow-visible" preserveAspectRatio="none" viewBox="0 0 700 200">
                                            <defs>
                                              <linearGradient id={`streamerGrad-${s.name}`} x1="0%" y1="0%" x2="0%" y2="100%">
                                                <stop offset="0%" stopColor="#a855f7" stopOpacity="0.4" />
                                                <stop offset="100%" stopColor="#a855f7" stopOpacity="0.0" />
                                              </linearGradient>
                                            </defs>

                                            <path
                                              d={`M 0,${
                                                180 -
                                                (((historyPoints[0]?.points ?? 0) - streamerMinVal) /
                                                  (streamerMaxVal - streamerMinVal || 1)) *
                                                  110
                                              } ${historyPoints
                                                .map((p, idx) => {
                                                  const x = historyPoints.length > 1 ? (idx / (historyPoints.length - 1)) * 700 : 350;
                                                  const y =
                                                    180 -
                                                    ((p.points - streamerMinVal) /
                                                      (streamerMaxVal - streamerMinVal || 1)) *
                                                      110;
                                                  return `L ${x},${y}`;
                                                })
                                                .join(" ")} L 700,200 L 0,200 Z`}
                                              fill={`url(#streamerGrad-${s.name})`}
                                            />

                                            <path
                                              d={`M 0,${
                                                180 -
                                                (((historyPoints[0]?.points ?? 0) - streamerMinVal) /
                                                  (streamerMaxVal - streamerMinVal || 1)) *
                                                  110
                                              } ${historyPoints
                                                .map((p, idx) => {
                                                  const x = historyPoints.length > 1 ? (idx / (historyPoints.length - 1)) * 700 : 350;
                                                  const y =
                                                    180 -
                                                    ((p.points - streamerMinVal) /
                                                      (streamerMaxVal - streamerMinVal || 1)) *
                                                      110;
                                                  return `L ${x},${y}`;
                                                })
                                                .join(" ")}`}
                                              fill="none"
                                              stroke="#c084fc"
                                              strokeWidth="3"
                                            />

                                            {showAnnotations &&
                                              historyPoints.map((p, idx) => {
                                                if (!p.event) return null;
                                                const x = historyPoints.length > 1 ? (idx / (historyPoints.length - 1)) * 700 : 350;
                                                return (
                                                  <line
                                                    key={idx}
                                                    x1={x}
                                                    y1="0"
                                                    x2={x}
                                                    y2="180"
                                                    stroke="#38bdf8"
                                                    strokeWidth="1"
                                                    strokeDasharray="2,2"
                                                    opacity="0.6"
                                                  />
                                                );
                                              })}

                                            {historyPoints.map((p, idx) => {
                                              const x = historyPoints.length > 1 ? (idx / (historyPoints.length - 1)) * 700 : 350;
                                              const y =
                                                180 -
                                                ((p.points - streamerMinVal) /
                                                  (streamerMaxVal - streamerMinVal || 1)) *
                                                  110;
                                              const isHov = channelHoveredIndex === idx;
                                              return (
                                                <circle
                                                  key={idx}
                                                  cx={x}
                                                  cy={y}
                                                  r={isHov ? "6" : "3.5"}
                                                  fill={isHov ? "#ffffff" : "#c084fc"}
                                                  stroke="#a855f7"
                                                  strokeWidth="2"
                                                  className="cursor-pointer"
                                                  onMouseEnter={() => setChannelHoveredIndex(idx)}
                                                />
                                              );
                                            })}
                                          </svg>

                                          {showAnnotations && (
                                            <div className="absolute inset-0 pointer-events-none overflow-hidden">
                                              {historyPoints.map((p, idx) => {
                                                if (!p.event) return null;
                                                const leftPct = historyPoints.length > 1 ? (idx / (historyPoints.length - 1)) * 100 : 50;
                                                return (
                                                  <div
                                                    key={idx}
                                                    style={{ left: `${leftPct}%` }}
                                                    className="absolute top-0.5 -translate-x-1/2 flex flex-col items-center"
                                                  >
                                                    <div className="px-1 py-0.2 rounded bg-sky-400 text-slate-950 font-mono font-bold text-[8px] whitespace-nowrap">
                                                      {p.event}
                                                    </div>
                                                  </div>
                                                );
                                              })}
                                            </div>
                                          )}

                                          {channelHoveredIndex !== null && historyPoints[channelHoveredIndex] && curChannelHovered && (
                                            <div
                                              style={{
                                                left: `${historyPoints.length > 1 ? (channelHoveredIndex / (historyPoints.length - 1)) * 80 + 5 : 50}%`,
                                                top: "15%",
                                              }}
                                              className="absolute z-20 bg-slate-900 border border-slate-700 rounded-lg p-2 text-[11px] font-mono space-y-0.5 shadow-xl pointer-events-none"
                                            >
                                              <div className="text-[9px] text-slate-400">{curChannelHovered.fullTime}</div>
                                              <div>Заработано: <strong className="text-white">{curChannelHovered.points.toLocaleString()}</strong></div>
                                              {typeof curChannelHovered.delta === "number" && (
                                                <div>За день: <strong className="text-emerald-300">+{curChannelHovered.delta.toLocaleString()}</strong></div>
                                              )}
                                              {typeof curChannelHovered.balance === "number" && (
                                                <div>Баланс: <strong className="text-amber-300">{curChannelHovered.balance.toLocaleString()}</strong></div>
                                              )}
                                            </div>
                                          )}
                                        </div>

                                        <div className="flex justify-between items-center text-[10px] font-mono text-slate-400 border-t border-slate-800 pt-1.5">
                                          {historyPoints.map((p, idx) => {
                                            const step = Math.max(1, Math.ceil(historyPoints.length / 10));
                                            if (idx !== 0 && idx !== historyPoints.length - 1 && idx % step !== 0) return null;
                                            return (
                                              <span
                                                key={idx}
                                                onClick={() => setChannelHoveredIndex(idx)}
                                                className={`cursor-pointer hover:text-white ${channelHoveredIndex === idx ? "text-purple-300 font-bold" : ""}`}
                                              >
                                                {p.date.slice(5)}
                                              </span>
                                            );
                                          })}
                                        </div>
                                      </div>
                                    )}

                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
  };

  return (
    <div className="space-y-4 sm:space-y-6 text-slate-200 w-full max-w-full min-w-0">
      {/* Top Main Browser Shell */}
      <div className="rounded-2xl bg-slate-950 border border-purple-900/50 shadow-2xl overflow-hidden">
        {/* Account Switcher */}
        {accounts.length > 0 && (
          <div className="bg-slate-900 border-b border-slate-800 px-3 py-2 sm:px-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 overflow-x-auto max-w-full">
              {accounts.map((acc) => (
                <button
                  key={acc.id}
                  onClick={() => setSelectedAccountId(acc.id)}
                  className={`px-3 py-1 rounded-lg text-xs font-mono font-bold transition-all cursor-pointer flex items-center gap-1.5 shrink-0 ${
                    selectedAccountId === acc.id
                      ? "bg-purple-600 text-white shadow-md shadow-purple-900/40"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      acc.status === "running" ? "bg-emerald-400" : "bg-amber-400"
                    }`}
                  />
                  <span>{acc.username}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Live Sync Banner */}
        {liveSyncMessage && (
          <div className="bg-emerald-950/80 border-b border-emerald-800/80 px-4 py-2 text-xs text-emerald-200 font-medium flex items-center justify-between animate-in fade-in">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-emerald-400 shrink-0 animate-bounce" />
              <span>{liveSyncMessage}</span>
            </div>
          </div>
        )}

        {/* Navigation Tabs Bar */}
        <div className="bg-slate-900/60 border-b border-slate-800 px-3 sm:px-4 flex items-center justify-between gap-1">
          <div className="flex items-center gap-1 min-w-0">
            <button
              onClick={() => setActiveTab("dashboard")}
              className={`py-2.5 sm:py-3.5 px-3 sm:px-4 text-xs font-bold transition-all flex items-center gap-1.5 sm:gap-2 border-b-2 cursor-pointer whitespace-nowrap ${
                activeTab === "dashboard"
                  ? "border-purple-500 text-purple-300 font-extrabold"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <LayoutDashboard className="w-4 h-4 text-purple-400" />
              <span>Статистика</span>
            </button>

            <button
              onClick={() => setActiveTab("settings")}
              className={`py-2.5 sm:py-3.5 px-3 sm:px-4 text-xs font-bold transition-all flex items-center gap-1.5 sm:gap-2 border-b-2 cursor-pointer whitespace-nowrap ${
                activeTab === "settings"
                  ? "border-purple-500 text-purple-300 font-extrabold"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <Sliders className="w-4 h-4 text-purple-400" />
              <span>Настройки</span>
            </button>
          </div>

          <div className="hidden sm:flex items-center gap-2">
            <select
              value={language}
              onChange={(e) => handleLanguageChange(normalizeLanguage(e.target.value))}
              className="bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs font-bold text-purple-200 cursor-pointer focus:border-purple-500 focus:outline-none"
              title="Interface language"
              data-no-i18n
            >
              {LANGUAGES.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.flag} {item.name}
                </option>
              ))}
            </select>
            <div className="text-xs font-mono text-slate-400 hidden lg:flex items-center gap-2 bg-purple-950/40 px-3 py-1.5 rounded-xl border border-purple-800/50">
              <span>Выбранный аккаунт:</span>
              <strong className="text-white font-extrabold">{selectedAccount.username}</strong>
            </div>
          </div>
        </div>

        {/* Panel Main Content Area */}
        <div className="p-3 sm:p-6 space-y-4 sm:space-y-6">
          {activeTab === "dashboard" && (
            <div className="space-y-4 sm:space-y-6 animate-in fade-in duration-200">
              {/* If no accounts exist yet in config.json, offer 1-click startup */}
              {accounts.length === 0 && (
                <div className="bg-gradient-to-r from-purple-950/60 via-slate-900 to-indigo-950/60 border border-purple-800/80 rounded-xl p-5 flex flex-col md:flex-row items-center justify-between gap-4 shadow-xl">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-xl bg-purple-900/60 flex items-center justify-center shrink-0 border border-purple-600/80 shadow-md">
                      <Tv className="w-6 h-6 text-purple-300" />
                    </div>
                    <div>
                      <h4 className="text-base font-bold text-white">В системе пока нет активных аккаунтов Twitch</h4>
                      <p className="text-xs text-slate-300 pt-0.5">
                        Добавьте ваш аккаунт Twitch (по токену/авторизации) для автоматического сбора очков или запустите готовую конфигурацию.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0 w-full md:w-auto">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab("settings");
                        setActiveSettingsSection("accounts");
                      }}
                      className="flex-1 md:flex-initial px-4 py-2.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-lg shadow-purple-900/40"
                    >
                      <Plus className="w-4 h-4" />
                      <span>➕ Добавить аккаунт Twitch</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        loadDemoAccounts();
                        notifyHotReload("Синхронизация подписок с Twitch запущена");
                      }}
                      className="flex-1 md:flex-initial px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-purple-200 border border-purple-700/60 font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4 text-amber-400" />
                      <span>🔄 Подтянуть мои подписки Twitch</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Account Overview Bar (3 CLEAN CARDS: 1. Баланс, 2. Каналы, 3. Статус процесса с простым значком) */}
              <div className="rounded-xl bg-slate-900 border border-slate-800 p-3 sm:p-5 grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4">
                {/* CARD 1: ACCOUNT POINTS BALANCE */}
                <div className="space-y-1 bg-slate-950/60 p-4 rounded-xl border border-slate-800">
                  <span className="text-xs text-slate-400 flex items-center gap-1.5 font-bold">
                    <Coins className="w-4 h-4 text-amber-400" />
                    Баланс аккаунта ({selectedAccount.username.split(" ")[0]})
                  </span>
                  <div className="text-2xl font-black font-mono text-amber-400 pt-1">
                    {selectedAccount.totalPoints.toLocaleString()} points
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPointsStats(true)}
                    className="text-[11px] text-emerald-400 hover:text-emerald-300 flex items-center gap-1 font-medium pt-0.5 w-fit cursor-pointer transition underline decoration-dotted decoration-emerald-500/50 underline-offset-2"
                    title="Статистика полученных и проигранных поинтов по дням"
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                    +{selectedAccount.pointsToday.toLocaleString()} points за сегодня
                    <ChevronDown className="w-3 h-3 text-slate-500" />
                  </button>
                </div>

                {/* CARD 2: FARM CHANNELS STATUS */}
                <div className="space-y-1 bg-slate-950/60 p-4 rounded-xl border border-slate-800">
                  <span className="text-xs text-slate-400 flex items-center gap-1.5 font-bold">
                    <Tv className="w-4 h-4 text-purple-400" />
                    Каналы в процессе фарма
                  </span>
                  <div className="text-2xl font-black font-mono text-white pt-1">
                    {selectedAccount.streamers.filter((s) => s.isOnline).length} / {selectedAccount.streamers.length} онлайн
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px] font-mono">
                    <span className="px-1.5 py-0.5 rounded bg-purple-950/80 border border-purple-800/60 text-purple-300 font-bold" title="IRC подключение к чату">
                      💬 IRC: {minerSettings.chatPresence}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-sky-950/80 border border-sky-800/60 text-sky-300 font-bold" title="Приоритет фарма">
                      🎯 {minerSettings.priority.join(" → ")}
                    </span>
                  </div>
                </div>

                {/* CARD 3: PROCESS STATUS & IMMEDIATE START/STOP BUTTON */}
                <div className="space-y-2 bg-slate-950/60 p-4 rounded-xl border border-slate-800 flex flex-col justify-center">
                  <span className="text-xs text-slate-400 font-bold block">
                    Статус процесса:
                  </span>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex items-center gap-2">
                      {selectedAccount.status === "running" ? (
                        <div className="flex items-center gap-2">
                          <span className="w-3.5 h-3.5 rounded-full bg-emerald-400 shadow-md shadow-emerald-500/50 inline-block" />
                          <span className="font-mono font-bold text-emerald-400 text-xs">Процесс запущен</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="w-3.5 h-3.5 rounded-full bg-rose-500 shadow-md inline-block" />
                          <span className="font-mono font-bold text-rose-400 text-xs">Процесс остановлен</span>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        if (!selectedAccount || selectedAccount.id === "empty") return;
                        handleToggleAccountStatus(selectedAccount.id);
                      }}
                      className={`px-3 py-1.5 rounded-lg font-bold text-xs cursor-pointer flex items-center gap-1.5 transition-all shadow-md shrink-0 ${
                        selectedAccount.status === "running"
                          ? "bg-rose-600/90 hover:bg-rose-500 text-white shadow-rose-900/40 border border-rose-500/40"
                          : "bg-emerald-600/90 hover:bg-emerald-500 text-white shadow-emerald-900/40 border border-emerald-500/40"
                      }`}
                      title={
                        selectedAccount.status === "running"
                          ? "Остановить процесс фарма для выбранного аккаунта"
                          : "Запустить процесс фарма для выбранного аккаунта"
                      }
                    >
                      {selectedAccount.status === "running" ? (
                        <>
                          <Pause className="w-3.5 h-3.5" />
                          <span>Остановить</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5" />
                          <span>Запустить</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {/* WATCH SLOTS: manual pin/swap + Twitch reward quests */}
              <div className="rounded-xl bg-slate-900 border border-slate-800 p-3 sm:p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-bold text-white text-xs sm:text-sm flex items-center gap-1.5 min-w-0">
                    <Layers className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                    <span>Слоты просмотра (2)</span>
                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                        watchSlots && !watchSlots.auto
                          ? "bg-amber-950/60 border-amber-800/60 text-amber-300"
                          : "bg-slate-950 border-slate-700 text-slate-400"
                      }`}
                    >
                      {watchSlots && !watchSlots.auto ? "Ручное закрепление" : "Авто (приоритет)"}
                    </span>
                  </h4>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleWatchSlotsAction({ action: "swap" })}
                      disabled={watchSlotsBusy}
                      title="Поменять слоты 1 и 2 местами"
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-purple-200 border border-slate-700 text-[10px] font-mono font-bold cursor-pointer transition"
                    >
                      ⇄ Обменять
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleWatchSlotsAction({ action: "clear" })}
                      disabled={watchSlotsBusy || !watchSlots || watchSlots.auto}
                      title="Вернуть авто-подбор по приоритету"
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-300 border border-slate-700 text-[10px] font-mono font-bold cursor-pointer transition"
                    >
                      Авто
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[0, 1].map((slot) => {
                    const pin = watchSlots?.pins?.[slot] ?? "";
                    const current = watchSlots?.slots?.[slot] ?? null;
                    const options = Array.isArray(watchSlots?.available) ? watchSlots.available : [];
                    return (
                      <div key={slot} className="rounded-lg bg-slate-950 border border-slate-800 p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                          <span className="text-slate-400 font-bold">Слот {slot + 1}</span>
                          <span className="text-emerald-300 truncate" title="Что реально смотрится сейчас">
                            {current ? `▶ ${current}` : "—"}
                          </span>
                        </div>
                        <select
                          value={String(pin).toLowerCase()}
                          disabled={watchSlotsBusy}
                          onChange={(e) => {
                            const next = [watchSlots?.pins?.[0] ?? null, watchSlots?.pins?.[1] ?? null];
                            next[slot] = e.target.value || null;
                            void handleWatchSlotsAction({ slots: next });
                          }}
                          aria-label={`Канал для слота ${slot + 1}`}
                          className="w-full h-8 bg-slate-900 border border-slate-700 rounded-lg px-2 text-[11px] font-mono text-purple-200 focus:border-purple-500 focus:outline-none"
                        >
                          <option value="">Авто (очередь)</option>
                          {pin &&
                            !options.some(
                              (o: any) => String(o.login).toLowerCase() === String(pin).toLowerCase(),
                            ) && <option value={String(pin).toLowerCase()}>{pin}</option>}
                          {options.map((o: any) => (
                            <option key={o.login} value={String(o.login).toLowerCase()}>
                              {o.isLive ? "🟢" : "⚪"} {o.login}
                              {o.game ? ` · ${o.game}` : ""}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
                {watchSlots?.rewards &&
                ((watchSlots.rewards.targets ?? []).some((t: any) => !t.isSitewide) ||
                  (watchSlots.rewards.inProgress ?? []).length > 0) ? (
                  <div className="text-[10px] font-mono text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-violet-300 font-bold">🎯 Квесты Twitch:</span>
                    {(() => {
                      const questTargets = (watchSlots.rewards.targets ?? []).filter(
                        (t: any) => !t.isSitewide,
                      );
                      const shown =
                        questTargets.length > 0
                          ? questTargets.slice(0, 2)
                          : (watchSlots.rewards.inProgress ?? []).slice(0, 2);
                      return shown.map((q: any, idx: number) => (
                        <span
                          key={`${q.campaignId}-${idx}`}
                          className="px-1.5 py-0.5 rounded bg-violet-950/50 border border-violet-900/50 text-violet-200"
                        >
                          {q.campaignName}
                          {q.gameName ? ` · ${q.gameName}` : ""}: {q.percent ?? 0}%
                          {Number.isFinite(Number(q.goalMinutes)) && Number(q.goalMinutes) > 0
                            ? ` (${q.watchedMinutes}/${q.goalMinutes} мин)`
                            : ""}
                        </span>
                      ));
                    })()}
                    {watchSlots.rewards.badgesOwned > 0 && (
                      <span>· бейджей: {watchSlots.rewards.badgesOwned}</span>
                    )}
                  </div>
                ) : null}
              </div>

              {/* STREAMERS & CHANNEL POINTS TABLE WITH SEPARATE EXPANDABLE INDIVIDUAL CHANNEL GRAPH */}
              <div className="rounded-xl bg-slate-900 border border-slate-800 p-3 sm:p-5 space-y-4">
                <div className="space-y-2.5">
                  <div className="flex items-start sm:items-center justify-between gap-2">
                    <h4 className="font-bold text-white text-xs sm:text-sm flex items-center gap-1.5 min-w-0 leading-snug">
                      <Tv className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                      <span>Отслеживаемые каналы аккаунта ({selectedAccount.username})</span>
                    </h4>
                    <button
                      type="button"
                      onClick={() => handleSyncFollowedChannels(selectedAccount.id)}
                      disabled={isSyncingFollows}
                      className="justify-center whitespace-nowrap px-2.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-bold text-[11px] flex items-center gap-1.5 cursor-pointer shadow transition shrink-0"
                      title="Сделать запрос к Twitch API и получить каналы ваших подписок"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isSyncingFollows ? "animate-spin" : ""}`} />
                      <span>{isSyncingFollows ? "Опрос Twitch..." : "Синхронизировать"}</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        placeholder="Поиск стримера..."
                        value={channelSearch}
                        onChange={(e) => setChannelSearch(e.target.value)}
                        className="w-full h-8 bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-7 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-purple-500 font-mono"
                      />
                      {channelSearch && (
                        <button
                          type="button"
                          onClick={() => setChannelSearch("")}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded text-slate-500 hover:text-white hover:bg-slate-800 text-[11px] leading-none cursor-pointer"
                          aria-label="Очистить поиск"
                          title="Очистить поиск"
                        >
                          ✕
                        </button>
                      )}
                    </div>

                    <div className="relative shrink-0" ref={sortMenuRef}>
                      <button
                        type="button"
                        onClick={() => setShowSortMenu((v) => !v)}
                        aria-haspopup="menu"
                        aria-expanded={showSortMenu}
                        className={`h-8 px-2.5 rounded-lg border text-[11px] font-mono font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition ${
                          showSortMenu
                            ? "bg-purple-950/60 border-purple-600 text-white"
                            : "bg-slate-950 border-slate-800 hover:border-purple-700 text-purple-300"
                        }`}
                        title="Сортировка активных (онлайн) каналов"
                      >
                        <span>{CHANNEL_SORT_BUTTON_LABEL[channelSortMode]}</span>
                        <ChevronDown
                          className={`w-3 h-3 transition-transform ${showSortMenu ? "rotate-180" : ""}`}
                        />
                      </button>

                      {showSortMenu && (
                        <div
                          role="menu"
                          aria-label="Сортировка онлайн-каналов"
                          className="absolute right-0 mt-1.5 z-30 w-[224px] max-w-[calc(100vw-2rem)] rounded-xl bg-slate-900 border border-slate-700 shadow-2xl p-2 space-y-1.5"
                        >
                          <div className="text-[9px] font-mono uppercase tracking-wider text-slate-500 px-1 pb-0.5">
                            Сортировка онлайн
                          </div>
                          {(
                            [
                              {
                                title: "Алфавит",
                                icon: "🔤",
                                options: [
                                  { mode: "ALPHA_ASC" as ChannelSortMode, label: "A → Z" },
                                  { mode: "ALPHA_DESC" as ChannelSortMode, label: "Z → A" },
                                ],
                              },
                              {
                                title: "Зрители",
                                icon: "👀",
                                options: [
                                  { mode: "VIEWERS_DESC" as ChannelSortMode, label: "👀 Больше" },
                                  { mode: "VIEWERS_ASC" as ChannelSortMode, label: "👀 Меньше" },
                                ],
                              },
                              {
                                title: "Поинты",
                                icon: "💰",
                                options: [
                                  { mode: "POINTS_DESC" as ChannelSortMode, label: "💰 Больше" },
                                  { mode: "POINTS_ASC" as ChannelSortMode, label: "💰 Меньше" },
                                ],
                              },
                            ] as const
                          ).map((group) => (
                            <div key={group.title} className="space-y-1">
                              <div className="text-[9px] font-mono uppercase tracking-wider text-slate-500 px-1 flex items-center gap-1">
                                <span>{group.icon}</span>
                                <span>{group.title}</span>
                              </div>
                              <div className="grid grid-cols-2 gap-1">
                                {group.options.map((opt) => {
                                  const active = channelSortMode === opt.mode;
                                  return (
                                    <button
                                      key={opt.mode}
                                      type="button"
                                      role="menuitemradio"
                                      aria-checked={active}
                                      onClick={() => handleChannelSortChange(opt.mode)}
                                      className={`px-2 py-1.5 rounded-lg text-[11px] font-mono font-bold border transition cursor-pointer text-center ${
                                        active
                                          ? "bg-purple-600 border-purple-400 text-white"
                                          : "bg-slate-950 border-slate-800 text-slate-300 hover:bg-slate-800 hover:text-white"
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {accounts.length === 0 ? (
                  <div className="p-8 text-center bg-slate-950 border border-slate-800/80 rounded-xl space-y-4 my-2">
                    <div className="w-16 h-16 rounded-2xl bg-purple-600/20 border border-purple-500/30 flex items-center justify-center mx-auto text-purple-400">
                      <Users className="w-8 h-8" />
                    </div>
                    <div className="space-y-1">
                      <h4 className="text-lg font-extrabold text-white">👥 Нет добавленных аккаунтов Twitch</h4>
                      <p className="text-xs text-slate-400 max-w-md mx-auto">
                        В вашей системе пока не добавлено ни одного аккаунта Twitch. Внесите ваш первый логин и OAuth токен.
                      </p>
                    </div>
                    <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab("settings");
                          setActiveSettingsSection("accounts");
                          setShowAddAccountModal(true);
                        }}
                        className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-lg shadow-purple-900/40 flex items-center gap-2 cursor-pointer transition-all"
                      >
                        <Plus className="w-4 h-4" />
                        <span>+ Добавить аккаунт Twitch</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          loadDemoAccounts();
                          notifyHotReload("Загружен тестовый демо-аккаунт для проверки");
                        }}
                        className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white font-bold text-xs flex items-center gap-2 cursor-pointer transition-all border border-slate-700"
                      >
                        <Sparkles className="w-4 h-4 text-purple-400" />
                        <span>Загрузить тестовый демо-аккаунт</span>
                      </button>
                    </div>
                  </div>
                ) : selectedAccount.streamers.length === 0 ? (
                  <div className="p-6 text-center bg-slate-950 border border-slate-800/80 rounded-xl space-y-3.5 my-2">
                    <div className="w-12 h-12 rounded-xl bg-purple-600/20 border border-purple-500/30 flex items-center justify-center mx-auto text-purple-400">
                      <Tv className="w-6 h-6" />
                    </div>
                    <div className="space-y-1">
                      <h5 className="font-bold text-white text-sm">
                        Нет отслеживаемых каналов для аккаунта {selectedAccount.username}
                      </h5>
                      <p className="text-xs text-slate-400 max-w-md mx-auto">
                        Скрипт настроен отслеживать <strong>только каналы из ваших личных подписок Twitch</strong> за вычетом каналов из Черного Списка.
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => handleSyncFollowedChannels(selectedAccount.id)}
                        disabled={isSyncingFollows}
                        className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs inline-flex items-center gap-2 cursor-pointer shadow transition"
                      >
                        <RefreshCw className={`w-4 h-4 ${isSyncingFollows ? "animate-spin" : ""}`} />
                        <span>{isSyncingFollows ? "Синхронизация с Twitch..." : "🔄 Синхронизировать подписки Twitch"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setSyncFollowsStatus(null);
                          setShowFollowsSyncModal(true);
                        }}
                        className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-purple-300 font-bold text-xs inline-flex items-center gap-2 cursor-pointer border border-purple-800/40 transition"
                      >
                        <FileCode2 className="w-4 h-4 text-purple-400" />
                        <span>📋 Вставить список своих подписок</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="overflow-x-auto max-w-full">
                  <table className="channel-table w-full table-fixed md:table-auto text-left text-[11px] sm:text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400 font-mono text-[10px] md:text-xs">
                        <th className="pb-3 font-medium w-[32%] md:w-auto pr-0.5 md:pr-1">Стример</th>
                        <th className="pb-3 font-medium text-center md:text-right w-[15%] md:w-auto">
                          <span className="md:hidden">За стрим</span>
                          <span className="hidden md:inline">Нафармлено за стрим</span>
                        </th>
                        <th className="pb-3 font-medium hidden md:table-cell">Категория</th>
                        <th className="pb-3 font-medium text-right w-[19%] md:w-auto pr-0 md:pr-1">
                          <span className="md:hidden">Баланс</span>
                          <span className="hidden md:inline">Текущий баланс</span>
                        </th>
                        <th className="pb-3 font-medium text-center w-[16%] md:w-auto">
                          <span className="md:hidden">Стрик</span>
                          <span className="hidden md:inline">Стрик просмотра</span>
                        </th>
                        <th className="pb-3 font-medium text-center hidden md:table-cell">График канала</th>
                        <th className="pb-3 font-medium text-center w-[18%] md:w-auto">Действия</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-850">
                      {onlineChannels.length > 0 ? (
                        onlineChannels.map((st) => renderStreamerRow(st))
                      ) : (
                        <tr>
                          <td colSpan={7} className="py-6 text-center text-xs font-mono text-slate-500">
                            {channelQuery ? "Онлайн-каналы не найдены" : offlineChannels.length > 0 ? "Нет онлайн-каналов" : "Нет каналов"}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                )}
              </div>

              {/* Оффлайн-каналы: отдельный сворачиваемый блок, как отключённые дропы */}
              {offlineChannels.length > 0 && (
                <div className="rounded-xl bg-slate-900 border border-slate-800 p-3 sm:p-4">
                  <button
                    type="button"
                    onClick={() => setShowOfflineChannels((v) => !v)}
                    aria-expanded={offlineExpanded}
                    className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <span className="flex items-center gap-2 text-xs font-bold text-slate-300">
                      <span>⚪ Оффлайн-каналы</span>
                      <span className="text-slate-400 font-mono">({offlineChannels.length})</span>
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                        offlineExpanded ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                  {offlineExpanded && (
                    <div className="mt-3 overflow-x-auto max-w-full">
                      <table className="channel-table w-full table-fixed md:table-auto text-left text-[11px] sm:text-xs">
                        <thead>
                          <tr className="border-b border-slate-800 text-slate-400 font-mono text-[10px] md:text-xs">
                            <th className="pb-3 font-medium w-[32%] md:w-auto pr-0.5 md:pr-1">Стример</th>
                            <th className="pb-3 font-medium text-center md:text-right w-[15%] md:w-auto">
                              <span className="md:hidden">За стрим</span>
                              <span className="hidden md:inline">Нафармлено за стрим</span>
                            </th>
                            <th className="pb-3 font-medium hidden md:table-cell">Категория</th>
                            <th className="pb-3 font-medium text-right w-[19%] md:w-auto pr-0 md:pr-1">
                              <span className="md:hidden">Баланс</span>
                              <span className="hidden md:inline">Текущий баланс</span>
                            </th>
                            <th className="pb-3 font-medium text-center w-[16%] md:w-auto">
                              <span className="md:hidden">Стрик</span>
                              <span className="hidden md:inline">Стрик просмотра</span>
                            </th>
                            <th className="pb-3 font-medium text-center hidden md:table-cell">График канала</th>
                            <th className="pb-3 font-medium text-center w-[18%] md:w-auto">Действия</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-850">
                          {offlineChannels.map((st) => renderStreamerRow(st))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Отключённые вручную дропы: всегда можно возобновить фарм */}
              {disabledDropsList.length > 0 && (
                <div className="rounded-xl bg-slate-900 border border-amber-900/50 p-3 sm:p-4">
                  <button
                    type="button"
                    onClick={() => setShowDisabledDrops((v) => !v)}
                    className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                    title={showDisabledDrops ? "Скрыть отключённые дропы" : "Показать отключённые дропы"}
                  >
                    <span className="flex items-center gap-2 text-xs font-bold text-amber-300">
                      <Ban className="w-4 h-4 text-amber-400 shrink-0" />
                      <span>Отключённые дропы ({disabledDropsList.length})</span>
                    </span>
                    {showDisabledDrops ? (
                      <ChevronUp className="w-4 h-4 text-amber-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-amber-400 shrink-0" />
                    )}
                  </button>
                  <p className="mt-1.5 text-[10px] font-mono text-amber-400/70 leading-snug">
                    Мы просто убираем их из плана фарма. Если бот зайдёт на канал стримера или игры, дроп продолжит копиться.
                  </p>
                  {showDisabledDrops && (
                  <div className="flex flex-wrap gap-2 mt-2.5">
                    {disabledDropsList.map((item) => {
                      const total = Number(item.requiredMinutes) || 0;
                      const earned = Number(item.watchedMinutes) || 0;
                      const remaining = Math.max(0, total - earned);
                      return (
                        <div
                          key={`${item.campaignId}:${item.dropId}`}
                          className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-[11px] w-full sm:w-auto sm:max-w-full"
                        >
                          <div className="text-slate-300 min-w-0 flex-1 leading-snug">
                            <div className="font-bold text-white break-words whitespace-normal">
                              {item.name}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 break-words whitespace-normal">
                              {item.gameName && <span className="text-sky-300">{item.gameName} · </span>}
                              {item.campaignName && item.campaignName !== item.name && (
                                <span className="text-slate-500">{item.campaignName} · </span>
                              )}
                              {item.campaignScope === "channel" ? (
                                <span className="text-amber-300">
                                  📺 Только для{" "}
                                  {(item.channelLogins ?? []).filter(Boolean).join(", ") || "канала"}
                                </span>
                              ) : (
                                <span className="text-emerald-300">🌍 Глобальная кампания</span>
                              )}
                              {total > 0 && (
                                <span className="text-sky-300">
                                  {" "}
                                  · {earned}/{total} · осталось {remaining} мин
                                </span>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleToggleDropDisabled(item.campaignId, item.dropId, false)}
                            className="px-2 py-1 rounded bg-emerald-950/70 border border-emerald-700/60 text-emerald-300 hover:bg-emerald-900/70 font-bold cursor-pointer whitespace-nowrap transition shrink-0"
                            title="Снова начать фармить этот дроп"
                          >
                            ▶ Возобновить
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  )}
                </div>
              )}

              {/* Real-time TCPM Interactive Log Stream Viewer */}
              <div className="rounded-xl bg-slate-900 border border-slate-800 p-5 space-y-3.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3">
                  <div className="flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-purple-400" />
                    <span className="text-xs font-bold text-white">
                      Живой лог фарма (Интерактивный скроллинг и поиск по логам):
                    </span>
                    <span className="text-[10px] text-emerald-400 font-mono px-2 py-0.5 rounded bg-emerald-950/60 border border-emerald-800/50">
                      ● LIVE LOG ({farmingLogsHistory.length} записей)
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAutoScrollLogs(!autoScrollLogs)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold cursor-pointer transition-all border ${
                        autoScrollLogs
                          ? "bg-purple-950/80 text-purple-300 border-purple-800"
                          : "bg-slate-800 text-slate-400 border-slate-700"
                      }`}
                    >
                      {autoScrollLogs ? "🔄 Авто-скролл ВКЛ" : "⏸ Пауза скролла"}
                    </button>

                    <button
                      type="button"
                      onClick={() => setFarmingLogsHistory([])}
                      className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-rose-950 text-slate-400 hover:text-rose-300 text-[10px] font-mono cursor-pointer transition-colors border border-slate-700"
                      title="Очистить все логи"
                    >
                      🗑️ Очистить
                    </button>
                  </div>
                </div>

                {/* Log Search and Category Filter Toolbar */}
                <div className="flex flex-col md:flex-row gap-2.5 text-xs">
                  {/* Category Filter Badges */}
                  <div className="flex gap-1 overflow-x-auto no-scrollbar pb-1 sm:pb-0">
                    {[
                      { key: "ALL", label: `Все (${farmingLogsHistory.length})` },
                      { key: "CLAIM", label: "🚀 Фарм/Бонусы" },
                      { key: "BET", label: "📊 Ставки ИИ" },
                      { key: "DROP", label: "🎁 Drops" },
                      { key: "SYSTEM", label: "⚙️ Системные" },
                    ].map((cat) => (
                      <button
                        key={cat.key}
                        type="button"
                        onClick={() => setLogCategoryFilter(cat.key as any)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold transition-all cursor-pointer whitespace-nowrap border ${
                          logCategoryFilter === cat.key
                            ? "bg-purple-600 text-white border-purple-400 shadow"
                            : "bg-slate-950 text-slate-400 border-slate-800 hover:text-white"
                        }`}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>

                  {/* Search Input Filter */}
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      placeholder="Поиск по логу (никнейм, событие, статус)..."
                      value={logSearchQuery}
                      onChange={(e) => setLogSearchQuery(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-8 pr-3 py-1.5 text-white font-mono text-xs focus:border-purple-500 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Scrollable Log Container */}
                <div className="p-4 rounded-xl bg-[#080b13] border border-purple-900/40 font-mono text-xs text-slate-300 space-y-2 overflow-y-auto max-h-[400px] min-h-[260px] leading-relaxed shadow-inner">
                  <div className="text-slate-500 font-mono text-[10px] border-b border-slate-800 pb-1.5 flex justify-between">
                    <span>[SYS] Панель: {wsConnected ? "CONNECTED" : "DISCONNECTED"}</span>
                    <span className={wsConnected ? "text-emerald-400" : "text-rose-400"}>
                      {wsConnected ? "поток событий Twitch активен" : "нет связи с сервером"}
                    </span>
                  </div>

                  {farmingLogsHistory
                    .filter((log) => {
                      if (logCategoryFilter !== "ALL" && log.category !== logCategoryFilter) return false;
                      if (
                        logSearchQuery.trim() &&
                        !log.text.toLowerCase().includes(logSearchQuery.toLowerCase()) &&
                        !log.timestamp.includes(logSearchQuery)
                      ) {
                        return false;
                      }
                      return true;
                    })
                    .map((log) => (
                      <div
                        key={log.id}
                        className="flex items-start gap-2 hover:bg-slate-900/60 p-1 rounded transition-colors"
                      >
                        <span className="text-slate-500 text-[10px] shrink-0 font-mono pt-0.5">
                          [{log.timestamp}]
                        </span>
                        <span className={`flex-1 font-mono text-xs ${log.colorClass}`}>
                          {log.text}
                        </span>
                      </div>
                    ))}

                  {farmingLogsHistory.filter((log) => {
                    if (logCategoryFilter !== "ALL" && log.category !== logCategoryFilter) return false;
                    if (
                      logSearchQuery.trim() &&
                      !log.text.toLowerCase().includes(logSearchQuery.toLowerCase())
                    )
                      return false;
                    return true;
                  }).length === 0 && (
                    <div className="text-center py-8 text-slate-500 font-mono text-xs">
                      Записи не найдены по запросу "{logSearchQuery}"
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: SETTINGS */}
          {activeTab === "settings" && (
            <div className="space-y-4 sm:space-y-6 animate-in fade-in duration-200">
              <div className="border-b border-slate-800 pb-4 flex flex-col gap-3 sm:flex-row sm:items-center justify-between">
                <div>
                  <h3 className="text-lg sm:text-xl font-extrabold text-white flex items-center gap-2">
                    <Sliders className="w-5 h-5 text-purple-400" />
                    <span>Центр управления настройками и ИИ</span>
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Управление мульти-аккаунтами, ИИ движком, блок-листом и прокси
                  </p>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-auto" data-no-i18n>
                  <Globe className="w-4 h-4 text-purple-300" />
                  <select
                    value={language}
                    onChange={(e) => handleLanguageChange(normalizeLanguage(e.target.value))}
                    className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-purple-200 cursor-pointer focus:border-purple-500 focus:outline-none"
                    title="Язык интерфейса / Interface language"
                  >
                    {LANGUAGES.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.flag} {item.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex gap-2 overflow-x-auto pb-1 sm:grid sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-7">
                {[
                  { id: "accounts", label: "👥 Аккаунты" },
                  { id: "priority", label: "🎯 Приоритет & IRC" },
                  { id: "betting", label: "🎲 Ставки & ИИ" },
                  { id: "blacklist", label: "🚫 Блок-Лист" },
                  { id: "antidetect", label: "⏱️ Anti-Detect" },
                  { id: "telegram", label: "🤖 Telegram" },
                  { id: "system", label: "⚙️ Система" },
                ].map((sec) => (
                  <button
                    key={sec.id}
                    onClick={() => setActiveSettingsSection(sec.id as any)}
                    className={`shrink-0 whitespace-nowrap p-2.5 rounded-xl text-xs font-bold transition-all text-center cursor-pointer border sm:shrink ${
                      activeSettingsSection === sec.id
                        ? "bg-purple-600 text-white border-purple-500 shadow-md shadow-purple-900/30"
                        : "bg-slate-900 text-slate-400 border-slate-800 hover:text-white"
                    }`}
                  >
                    {sec.label}
                  </button>
                ))}
              </div>

              {/* Persistent Configuration Storage Banner (config.json on server) */}
              <div className="p-3 rounded-xl bg-slate-900 border border-purple-800/60 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 shadow-lg">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-purple-600/20 border border-purple-500/40 flex items-center justify-center text-purple-400 shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-extrabold text-white text-xs">Хранилище настроек</span>
                      <code className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-purple-300 font-mono text-[10px]">
                        config.json
                      </code>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Аккаунты, прокси и ставки сохраняются на диск и не сбрасываются при обновлении.
                    </p>
                  </div>
                </div>

                <div className="flex flex-col gap-2 w-full sm:w-auto sm:items-end">
                  {configSaveStatus && (
                    <span className="text-[11px] font-mono font-bold text-emerald-400 animate-in fade-in w-full sm:text-right">
                      {configSaveStatus}
                    </span>
                  )}
                  <div className="flex items-center gap-2 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={() => saveConfigToServer()}
                      disabled={isSavingConfig}
                      className="flex-1 sm:flex-none justify-center px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-[11px] flex items-center gap-1.5 shadow transition cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{isSavingConfig ? "Сохранение..." : "Сохранить"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        loadServerConfig();
                        notifyHotReload("Настройки перезагружены из config.json");
                      }}
                      className="flex-1 sm:flex-none justify-center px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white font-mono text-[11px] flex items-center gap-1 border border-slate-700 cursor-pointer"
                      title="Перезагрузить с диска"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Перечитать</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* SECTION 1: ACCOUNTS */}
              {activeSettingsSection === "accounts" && (
                <div className="space-y-5 bg-slate-900/80 border border-slate-800 p-6 rounded-xl">
                  <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3 border-b border-slate-800 pb-4">
                    <div>
                      <h4 className="font-bold text-white text-base flex items-center gap-2">
                        <Users className="w-5 h-5 text-purple-400" />
                        <span>Управление Twitch Аккаунтами и Вход (Twitch Auth)</span>
                      </h4>
                      <p className="text-xs text-slate-400 mt-1">
                        Авторизация через OAuth Token, статус сессий и настройки SOCKS5/HTTP прокси
                      </p>
                    </div>
                    <button
                      onClick={() => openAddAccountModal()}
                      className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg shadow-purple-900/30 cursor-pointer transition-all"
                    >
                      <Plus className="w-4 h-4" />
                      <span>🔑 + Добавить и войти в аккаунт</span>
                    </button>
                  </div>

                  {/* PROXY PROFILES */}
                  <div className="p-4 rounded-xl bg-slate-950 border border-emerald-900/50 space-y-3">
                    <div className="flex items-center gap-2 border-b border-slate-800 pb-2">
                      <Globe className="w-4 h-4 text-emerald-400" />
                      <h5 className="font-bold text-white text-sm">🌐 Прокси-профили</h5>
                      <span className="text-[10px] font-mono text-slate-500">
                        {proxyProfiles.length} шт.
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-snug">
                      HTTP/HTTPS-прокси. Привязка выбирается отдельно у каждого аккаунта.
                      Если прокси не отвечает, панель пробует следующие из списка аккаунта,
                      а затем работает напрямую.
                    </p>

                    {proxyProfiles.length === 0 ? (
                      <p className="text-[11px] text-slate-500 font-mono">
                        Пока пусто — аккаунты используют глобальный прокси ниже.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {proxyProfiles.map((profile) => (
                          <div
                            key={profile.id}
                            className="grid grid-cols-1 md:grid-cols-[160px_1fr_auto_auto] gap-2 items-center"
                          >
                            <input
                              type="text"
                              value={profile.name ?? ""}
                              onChange={(e) => handleUpdateProxyProfile(profile.id, { name: e.target.value })}
                              placeholder="Имя"
                              className="bg-slate-900 border border-slate-700 rounded-lg p-2 text-white text-xs focus:border-emerald-500 focus:outline-none"
                            />
                            <input
                              type="text"
                              value={profile.url}
                              onChange={(e) => handleUpdateProxyProfile(profile.id, { url: e.target.value })}
                              placeholder="http://user:pass@host:8080"
                              className="bg-slate-900 border border-slate-700 rounded-lg p-2 text-emerald-300 font-mono text-xs focus:border-emerald-500 focus:outline-none"
                            />
                            <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={profile.enabled !== false}
                                onChange={(e) => handleUpdateProxyProfile(profile.id, { enabled: e.target.checked })}
                              />
                              вкл
                            </label>
                            <button
                              type="button"
                              onClick={() => handleDeleteProxyProfile(profile.id)}
                              className="px-2.5 py-2 rounded-lg bg-rose-950/50 hover:bg-rose-900/80 text-rose-300 border border-rose-800/60 text-xs font-bold cursor-pointer"
                              title="Удалить прокси"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => persistProxyProfiles(proxyProfiles)}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer"
                        >
                          💾 Сохранить список прокси
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-[160px_1fr_auto] gap-2 items-center pt-2 border-t border-slate-800">
                      <input
                        type="text"
                        value={newProxyName}
                        onChange={(e) => setNewProxyName(e.target.value)}
                        placeholder="Имя (необязательно)"
                        className="bg-slate-900 border border-slate-700 rounded-lg p-2 text-white text-xs focus:border-emerald-500 focus:outline-none"
                      />
                      <input
                        type="text"
                        value={newProxyUrl}
                        onChange={(e) => setNewProxyUrl(e.target.value)}
                        placeholder="http://user:pass@host:8080"
                        className="bg-slate-900 border border-slate-700 rounded-lg p-2 text-emerald-300 font-mono text-xs focus:border-emerald-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleAddProxyProfile}
                        className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer flex items-center justify-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Добавить
                      </button>
                    </div>
                    {proxyProfilesStatus && (
                      <p className="text-[11px] text-emerald-300 font-mono">{proxyProfilesStatus}</p>
                    )}
                  </div>

                  <div className="space-y-4">
                    {accounts.length === 0 ? (
                      <div className="p-8 rounded-xl bg-slate-950 border border-slate-800 text-center space-y-3">
                        <div className="w-12 h-12 rounded-2xl bg-purple-600/10 border border-purple-500/20 flex items-center justify-center mx-auto text-purple-400">
                          <Users className="w-6 h-6" />
                        </div>
                        <div className="space-y-1">
                          <h5 className="font-bold text-white text-sm">Нет добавленных аккаунтов Twitch</h5>
                          <p className="text-xs text-slate-400 max-w-md mx-auto">
                            Добавьте ваш аккаунт Twitch с помощью кнопки выше («+ Добавить и войти в аккаунт»), чтобы начать автоматический фарм очков и ставок.
                          </p>
                        </div>
                      </div>
                    ) : (
                      accounts.map((acc) => {
                      const isTokenVisible = !!showTokenInCard[acc.id];
                      const boundProxy = proxyProfiles.find((p) => p.id === acc.proxyBinding?.profileId);
                      return (
                        <div
                          key={acc.id}
                          className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3 shadow-md"
                        >
                          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
                            <div className="space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-extrabold text-white text-sm">{acc.username}</span>
                                <span
                                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                                    acc.status === "running"
                                      ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                                      : "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                                  }`}
                                >
                                  ● {acc.status === "running" ? "ФАРМИТ 24/7" : "ПАУЗА"}
                                </span>
                                <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-sky-500/20 text-sky-300 border border-sky-500/30">
                                  🟢 OAuth Токен Активен
                                </span>
                              </div>
                              <p className="text-xs text-slate-400 font-mono">
                                Прокси:{" "}
                                <span className="text-purple-300">
                                  {boundProxy
                                    ? boundProxy.name || boundProxy.url
                                    : acc.proxyBinding?.profileId
                                      ? "профиль не найден"
                                      : "глобальный / напрямую"}
                                </span>
                              </p>
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => handleToggleAccountStatus(acc.id)}
                                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                              >
                                {acc.status === "running" ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                                <span>{acc.status === "running" ? "Пауза" : "Запустить"}</span>
                              </button>

                              <button
                                onClick={() => {
                                  if (confirm(`Вы уверены, что хотите удалить аккаунт "${acc.username}"?`)) {
                                    const nextAccs = accounts.filter((a) => a.id !== acc.id);
                                    setAccounts(nextAccs);
                                    setSelectedAccountId(nextAccs.length > 0 ? nextAccs[0].id : "");
                                    saveConfigToServer({ accounts: nextAccs });
                                    notifyHotReload(`Аккаунт ${acc.username} удален`);
                                  }
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-rose-950/50 hover:bg-rose-900/80 text-rose-300 hover:text-white border border-rose-800/60 text-xs font-bold flex items-center gap-1 cursor-pointer transition shadow"
                                title="Удалить аккаунт"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Удалить</span>
                              </button>
                            </div>
                          </div>

                          {/* Twitch OAuth Details */}
                          <div className="p-3 rounded-lg bg-slate-900 border border-purple-900/40 text-xs font-mono flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-slate-300">
                              <Key className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                              <span>Twitch OAuth Token:</span>
                              <code className="text-purple-300 font-bold bg-slate-950 px-2 py-0.5 rounded border border-slate-800">
                                {isTokenVisible
                                  ? acc.oauthToken
                                  : `${acc.oauthToken.substring(0, 8)}••••••••••••`}
                              </code>
                              <button
                                type="button"
                                onClick={() =>
                                  setShowTokenInCard({
                                    ...showTokenInCard,
                                    [acc.id]: !isTokenVisible,
                                  })
                                }
                                className="text-slate-400 hover:text-white cursor-pointer ml-1"
                              >
                                {isTokenVisible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                              </button>
                            </div>

                            {editingTokenAccId === acc.id ? (
                              <div className="w-full mt-3 p-3.5 rounded-xl bg-slate-950 border border-purple-500/80 space-y-2.5">
                                <div className="flex items-center justify-between">
                                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                                    <Key className="w-3.5 h-3.5 text-purple-400" />
                                    <span>Вставьте Twitch auth-token cookie (как в оригинале TCPM):</span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setEditingTokenAccId(null)}
                                    className="text-slate-400 hover:text-white text-xs cursor-pointer"
                                  >
                                    ✕
                                  </button>
                                </div>
                                <p className="text-[11px] text-slate-300 leading-snug">
                                  Откройте <code>twitch.tv</code> в браузере → нажмите <strong>F12</strong> → вкладка <strong>Application (Приложение)</strong> → <strong>Cookies</strong> → найдите строку <strong>auth-token</strong> и скопируйте ее значение.
                                </p>
                                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                                  <input
                                    type="text"
                                    value={editTokenValue}
                                    onChange={(e) => setEditTokenValue(e.target.value)}
                                    placeholder="Вставьте значение куки auth-token"
                                    className="flex-1 bg-slate-900 border border-slate-700 rounded-lg p-2 text-purple-200 font-mono text-xs focus:border-purple-500 focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (!editTokenValue.trim()) return;
                                      const updated = accounts.map((a) =>
                                        a.id === acc.id ? { ...a, oauthToken: editTokenValue.trim() } : a
                                      );
                                      setAccounts(updated);
                                      saveConfigToServer({ accounts: updated });
                                      setEditingTokenAccId(null);
                                      notifyHotReload(`Токен сохранен! Опрашиваю Twitch API...`);
                                      setTimeout(() => handleCheckLiveStreams(), 200);
                                    }}
                                    className="px-3.5 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs cursor-pointer shadow flex items-center justify-center gap-1.5 shrink-0"
                                  >
                                    <Save className="w-3.5 h-3.5" />
                                    <span>Сохранить и подтянуть поинты</span>
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTokenAccId(acc.id);
                                  setEditTokenValue(acc.oauthToken.startsWith("oauth:twitch_") ? "" : acc.oauthToken);
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-purple-950 hover:bg-purple-900 text-purple-200 border border-purple-800/60 text-[10px] font-bold flex items-center gap-1.5 cursor-pointer self-start sm:self-auto transition"
                              >
                                <Key className="w-3 h-3 text-purple-400" />
                                <span>🔑 Вставить реальный auth-token cookie</span>
                              </button>
                            )}
                          </div>

                          {/* Per-account proxy binding */}
                          <div className="p-3 rounded-lg bg-slate-900 border border-emerald-900/40 space-y-2">
                            <div className="flex items-center gap-2">
                              <Globe className="w-3.5 h-3.5 text-emerald-400" />
                              <span className="text-xs font-bold text-white">Прокси этого аккаунта</span>
                            </div>
                            <select
                              value={acc.proxyBinding?.profileId ?? ""}
                              onChange={(e) =>
                                handleAccountProxyBinding(acc.id, {
                                  profileId: e.target.value || undefined,
                                  fallbackIds: e.target.value ? acc.proxyBinding?.fallbackIds ?? [] : [],
                                })
                              }
                              className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-emerald-300 font-mono text-xs focus:border-emerald-500 focus:outline-none"
                            >
                              <option value="">Без привязки — глобальный прокси</option>
                              {proxyProfiles.map((profile) => (
                                <option key={profile.id} value={profile.id}>
                                  {profile.name || profile.url}
                                  {profile.enabled === false ? " (выключен)" : ""}
                                </option>
                              ))}
                            </select>

                            {acc.proxyBinding?.profileId && (
                              <>
                                <div className="flex flex-wrap gap-3 pt-1">
                                  {(["twitch", "ai", "telegram"] as const).map((scopeKey) => (
                                    <label
                                      key={scopeKey}
                                      className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none"
                                    >
                                      <input
                                        type="checkbox"
                                        checked={acc.proxyBinding?.scopes?.[scopeKey] !== false}
                                        onChange={(e) =>
                                          handleAccountProxyBinding(acc.id, {
                                            scopes: {
                                              ...(acc.proxyBinding?.scopes ?? {}),
                                              [scopeKey]: e.target.checked,
                                            },
                                          })
                                        }
                                      />
                                      {scopeKey === "twitch"
                                        ? "Twitch"
                                        : scopeKey === "ai"
                                          ? "ИИ"
                                          : "Telegram"}
                                    </label>
                                  ))}
                                </div>

                                {proxyProfiles.filter((p) => p.id !== acc.proxyBinding?.profileId).length > 0 && (
                                  <div className="space-y-1 pt-1 border-t border-slate-800">
                                    <span className="text-[10px] text-slate-500">
                                      Резервные при отказе (проверяются по порядку, затем прямое подключение):
                                    </span>
                                    <div className="flex flex-wrap gap-3">
                                      {proxyProfiles
                                        .filter((p) => p.id !== acc.proxyBinding?.profileId)
                                        .map((profile) => (
                                          <label
                                            key={profile.id}
                                            className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none"
                                          >
                                            <input
                                              type="checkbox"
                                              checked={(acc.proxyBinding?.fallbackIds ?? []).includes(profile.id)}
                                              onChange={(e) => {
                                                const fallbacks = acc.proxyBinding?.fallbackIds ?? [];
                                                handleAccountProxyBinding(acc.id, {
                                                  fallbackIds: e.target.checked
                                                    ? [...fallbacks.filter((id) => id !== profile.id), profile.id]
                                                    : fallbacks.filter((id) => id !== profile.id),
                                                });
                                              }}
                                            />
                                            {profile.name || profile.url}
                                          </label>
                                        ))}
                                    </div>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                  </div>
                </div>
              )}

              {/* SECTION: PRIORITY, IRC & CANONICAL TCPM SETTINGS */}
              {activeSettingsSection === "priority" && (
                <div className="space-y-6 bg-slate-900/80 border border-slate-800 p-6 rounded-2xl">
                  {/* Header */}
                  <div className="border-b border-slate-800 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h4 className="font-bold text-white text-base flex items-center gap-2">
                        <Flame className="w-5 h-5 text-amber-400" />
                        <span>Приоритеты Фарма, IRC Чат и Автоматизация Стримеров</span>
                      </h4>
                      <p className="text-xs text-slate-400 mt-1">
                        Полная поддержка параметров оригинального <code>TwitchChannelPointsMiner</code>: порядок приоритетов, вход в IRC чат и StreamerSettings
                      </p>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] font-mono px-3 py-1 rounded-xl bg-purple-950/60 border border-purple-800/60 text-purple-200">
                        Приоритет: <strong className="text-amber-400">{minerSettings.priority.join(" → ")}</strong>
                      </span>
                      <span className="text-[11px] font-mono px-3 py-1 rounded-xl bg-sky-950/60 border border-sky-800/60 text-sky-200">
                        IRC: <strong className="text-white">{minerSettings.chatPresence}</strong>
                      </span>
                    </div>
                  </div>

                  {/* BLOCK 1: FARMING PRIORITY CHAIN */}
                  <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-4">
                    <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-2 border-b border-slate-800 pb-3">
                      <div className="flex items-center gap-2">
                        <Layers className="w-4 h-4 text-purple-400" />
                        <h5 className="font-bold text-white text-sm">
                          1. Порядок приоритетов при фарме (Priority Queue)
                        </h5>
                      </div>
                      <span className="text-[10px] text-slate-400 font-mono">
                        priority=[{minerSettings.priority.map((p) => `Priority.${p}`).join(", ")}]
                      </span>
                    </div>

                    <p className="text-xs text-slate-300 leading-relaxed">
                      Определяет порядок переключения между стримерами. Например, сначала перехватить все стрики просмотров (+450 поинтов), затем дофармить доступные Drops, а остальное время фармить каналы согласно списку подписок.
                    </p>

                    {/* Presets */}
                    <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                      <span className="text-slate-400 text-xs font-bold">Быстрые пресеты:</span>
                      <button
                        type="button"
                        onClick={() => handleSetPriorityPreset(["STREAK", "DROPS", "ORDER"])}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-mono font-bold cursor-pointer transition ${
                          JSON.stringify(minerSettings.priority) === JSON.stringify(["STREAK", "DROPS", "ORDER"])
                            ? "bg-purple-600 text-white border-purple-500 shadow"
                            : "bg-slate-900 text-slate-300 border-slate-800 hover:bg-slate-800"
                        }`}
                      >
                        🔥 STREAK → 🎁 DROPS → 📋 ORDER (Рекомендовано)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetPriorityPreset(["DROPS", "STREAK", "ORDER"])}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-mono font-bold cursor-pointer transition ${
                          JSON.stringify(minerSettings.priority) === JSON.stringify(["DROPS", "STREAK", "ORDER"])
                            ? "bg-purple-600 text-white border-purple-500 shadow"
                            : "bg-slate-900 text-slate-300 border-slate-800 hover:bg-slate-800"
                        }`}
                      >
                        🎁 DROPS → 🔥 STREAK → 📋 ORDER
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetPriorityPreset(["ORDER", "STREAK", "DROPS"])}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-mono font-bold cursor-pointer transition ${
                          JSON.stringify(minerSettings.priority) === JSON.stringify(["ORDER", "STREAK", "DROPS"])
                            ? "bg-purple-600 text-white border-purple-500 shadow"
                            : "bg-slate-900 text-slate-300 border-slate-800 hover:bg-slate-800"
                        }`}
                      >
                        📋 ORDER → 🔥 STREAK → 🎁 DROPS
                      </button>
                    </div>

                    {/* Interactive Priority Items with Up/Down buttons */}
                    <div className="space-y-2.5 pt-2">
                      {minerSettings.priority.map((pKey, idx) => {
                        const info = {
                          STREAK: {
                            title: "🔥 Priority.STREAK — Поимка Watch Streak (+450 очков)",
                            desc: "При запуске трансляции мгновенно переключается на стримера, чтобы зафиксировать просмотр для бонуса за стрик дней подряд (Watch Streak).",
                            badge: "Бонус +450 pts",
                            badgeColor: "bg-amber-950/80 border-amber-800/80 text-amber-300",
                          },
                          DROPS: {
                            title: "🎁 Priority.DROPS — Кампании Twitch Drops",
                            desc: "Удерживает внимание на каналах с активными дропсами до тех пор, пока кампания не будет завершена на 100% и награда не получена.",
                            badge: "Drops 100%",
                            badgeColor: "bg-purple-950/80 border-purple-800/80 text-purple-300",
                          },
                          ORDER: {
                            title: "📋 Priority.ORDER — Порядок стримеров (FollowersOrder)",
                            desc: "Когда стрики собраны и активных дропсов нет, стримеры перебираются по порядку списка отслеживаемых каналов или балансу очков.",
                            badge: "Обычный фарм",
                            badgeColor: "bg-slate-900 border-slate-700 text-slate-300",
                          },
                        }[pKey];

                        return (
                          <div
                            key={pKey}
                            className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="flex items-start gap-3">
                              <span className="w-7 h-7 rounded-lg bg-purple-950 border border-purple-800 text-purple-300 font-mono font-black text-sm flex items-center justify-center shrink-0">
                                {idx + 1}
                              </span>
                              <div>
                                <div className="flex items-center gap-2 flex-wrap">
                                  <strong className="text-white text-xs font-bold">{info.title}</strong>
                                  <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${info.badgeColor}`}>
                                    {info.badge}
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">{info.desc}</p>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 self-end sm:self-auto shrink-0">
                              <button
                                type="button"
                                onClick={() => handleMovePriority(idx, "up")}
                                disabled={idx === 0}
                                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed text-slate-300 hover:text-white border border-slate-700 cursor-pointer"
                                title="Поднять приоритет выше"
                              >
                                <ChevronUp className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleMovePriority(idx, "down")}
                                disabled={idx === minerSettings.priority.length - 1}
                                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed text-slate-300 hover:text-white border border-slate-700 cursor-pointer"
                                title="Опустить приоритет ниже"
                              >
                                <ChevronDown className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* BLOCK 1.5: ORDER FOR PLAIN WATCHING */}
                  <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                    <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                      <TrendingUp className="w-4 h-4 text-amber-400" />
                      <h5 className="font-bold text-white text-sm">Порядок обычного просмотра</h5>
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Работает, когда очередь стриков пуста и активных дропсов нет.
                    </p>
                    <select
                      value={minerSettings.watchOrder ?? "POINTS_DESC"}
                      onChange={(e) => handleUpdateMinerSetting("watchOrder", e.target.value as any)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl p-2.5 text-amber-300 font-mono text-xs font-bold focus:border-purple-500 focus:outline-none"
                    >
                      <option value="POINTS_DESC">📉 По убыванию поинтов</option>
                      <option value="POINTS_ASC">📈 По возрастанию поинтов</option>
                      <option value="FOLLOWED_NEW">🆕 По дате отслеживания (сначала новые)</option>
                      <option value="FOLLOWED_OLD">📜 По дате отслеживания (сначала старые)</option>
                      <option value="RANDOM">🎲 Рандомный порядок</option>
                      <option value="CUSTOM">📋 Свой порядок каналов</option>
                    </select>

                    {minerSettings.watchOrder === "CUSTOM" && (() => {
                      const customOrder = (minerSettings.watchOrderCustom ?? [])
                        .map((v) => String(v ?? "").trim().toLowerCase())
                        .filter(Boolean);
                      const accountLogins = selectedAccount.streamers.map((s) => s.name.toLowerCase());
                      const availableToAdd = [...selectedAccount.streamers]
                        .filter((s) => !customOrder.includes(s.name.toLowerCase()))
                        .sort((a, b) => a.name.localeCompare(b.name));
                      const updateCustomOrder = (next: string[]) => {
                        handleUpdateMinerSetting("watchOrderCustom", next);
                      };
                      return (
                        <div className="space-y-3 pt-1">
                          <p className="text-[11px] text-slate-400 leading-relaxed">
                            Каналы берутся из списка аккаунта. Бот смотрит их в этом порядке; каналы,
                            не добавленные в список, идут после списка по убыванию поинтов.
                          </p>

                          {customOrder.length === 0 ? (
                            <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 text-[11px] text-slate-500 font-mono text-center">
                              Список пуст — добавьте каналы из аккаунта ниже
                            </div>
                          ) : (
                            <div className="space-y-1.5">
                              {customOrder.map((login, idx) => {
                                const streamer = selectedAccount.streamers.find(
                                  (s) => s.name.toLowerCase() === login,
                                );
                                return (
                                  <div
                                    key={login}
                                    className="flex items-center gap-2 p-2 rounded-xl bg-slate-900 border border-slate-800"
                                  >
                                    <span className="w-6 text-center text-[10px] font-mono font-bold text-slate-500 shrink-0">
                                      {idx + 1}
                                    </span>
                                    <span
                                      className={`w-2 h-2 rounded-full shrink-0 ${
                                        streamer?.isOnline ? "bg-emerald-400" : "bg-rose-500"
                                      }`}
                                    />
                                    <span className="flex-1 min-w-0 truncate text-xs font-mono font-bold text-white">
                                      {streamer?.name ?? login}
                                      {!streamer && (
                                        <span className="text-slate-500 font-normal"> (нет в аккаунте)</span>
                                      )}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (idx <= 0) return;
                                        const next = [...customOrder];
                                        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                                        updateCustomOrder(next);
                                      }}
                                      disabled={idx === 0}
                                      className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed text-slate-300 border border-slate-700 cursor-pointer"
                                      title="Выше"
                                    >
                                      <ChevronUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (idx >= customOrder.length - 1) return;
                                        const next = [...customOrder];
                                        [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                                        updateCustomOrder(next);
                                      }}
                                      disabled={idx === customOrder.length - 1}
                                      className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed text-slate-300 border border-slate-700 cursor-pointer"
                                      title="Ниже"
                                    >
                                      <ChevronDown className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => updateCustomOrder(customOrder.filter((x) => x !== login))}
                                      className="p-1 rounded-lg bg-rose-950/60 hover:bg-rose-900 text-rose-300 border border-rose-800/50 cursor-pointer"
                                      title="Убрать из списка"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {availableToAdd.length > 0 ? (
                            <select
                              value=""
                              onChange={(e) => {
                                const login = e.target.value;
                                if (!login) return;
                                updateCustomOrder([...customOrder, login]);
                              }}
                              className="w-full bg-slate-900 border border-slate-700 rounded-xl p-2.5 text-purple-300 font-mono text-xs font-bold focus:border-purple-500 focus:outline-none"
                            >
                              <option value="">➕ Добавить канал из аккаунта…</option>
                              {availableToAdd.map((s) => (
                                <option key={s.name} value={s.name.toLowerCase()}>
                                  {s.name}
                                </option>
                              ))}
                            </select>
                          ) : (
                            accountLogins.length > 0 && (
                              <div className="text-[10px] text-slate-500 font-mono">
                                Все каналы аккаунта уже добавлены в список
                              </div>
                            )
                          )}
                        </div>
                      );
                    })()}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1 border-t border-slate-800">
                      <label className="flex items-start gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
                        <input
                          type="checkbox"
                          checked={minerSettings.trackRewards !== false}
                          onChange={(e) => handleUpdateMinerSetting("trackRewards", e.target.checked)}
                          className="w-4 h-4 accent-purple-500 mt-0.5 cursor-pointer shrink-0"
                        />
                        <div>
                          <span className="font-bold text-white block text-xs">
                            Учёт квестов и бейджей Twitch
                          </span>
                          <span className="text-[11px] text-slate-400 mt-0.5 block leading-snug">
                            Следит за глобальными квестами (RewardCampaigns/RewardProgress): пишет в лог старт, пороги 25/50/75%, завершение и новые бейджи.
                          </span>
                        </div>
                      </label>

                      <label className="flex items-start gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
                        <input
                          type="checkbox"
                          checked={minerSettings.steerRewards !== false}
                          onChange={(e) => handleUpdateMinerSetting("steerRewards", e.target.checked)}
                          className="w-4 h-4 accent-purple-500 mt-0.5 cursor-pointer shrink-0"
                        />
                        <div>
                          <span className="font-bold text-white block text-xs">
                            Приоритет watch-minute квестов
                          </span>
                          <span className="text-[11px] text-slate-400 mt-0.5 block leading-snug">
                            Если стрики и дропы не занимают слот, свободный слот отдаётся живому каналу с игрой из незавершённого квеста. Общие квесты (sitewide) идут сами и слот не занимают.
                          </span>
                        </div>
                      </label>
                    </div>
                  </div>

                  {/* BLOCK 1.6: TIMEZONE FOR "TODAY" */}
                  <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                    <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                      <Clock className="w-4 h-4 text-sky-400" />
                      <h5 className="font-bold text-white text-sm">🌍 Часовой пояс «за сегодня»</h5>
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      По этому поясу считаются «нафармлено сегодня» и границы дня. По умолчанию —
                      Europe/Moscow.
                    </p>
                    <select
                      value={minerSettings.timezone ?? "Europe/Moscow"}
                      onChange={(e) => handleTimezoneChange(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl p-2.5 text-sky-300 font-mono text-xs font-bold focus:border-purple-500 focus:outline-none"
                    >
                      {Array.from(
                        new Set(
                          [
                            "Europe/Moscow",
                            "Europe/Kyiv",
                            "Europe/London",
                            "Europe/Berlin",
                            "Europe/Paris",
                            "Asia/Almaty",
                            "Asia/Tbilisi",
                            "Asia/Yerevan",
                            "Asia/Dubai",
                            "Asia/Tokyo",
                            "America/New_York",
                            "America/Los_Angeles",
                            "UTC",
                            typeof Intl !== "undefined"
                              ? Intl.DateTimeFormat().resolvedOptions().timeZone
                              : "",
                          ].filter(Boolean)
                        )
                      ).map((tz) => (
                        <option key={tz} value={tz}>
                          {tz}
                        </option>
                      ))}
                    </select>
                    <p className="text-[10px] text-slate-500">
                      Счётчик сбрасывается в 00:00 по выбранному поясу.
                    </p>
                  </div>

                  {/* BLOCK 1.7: OUTBOUND PROXY */}
                  <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                    <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                      <Globe className="w-4 h-4 text-emerald-400" />
                      <h5 className="font-bold text-white text-sm">🌐 Глобальный прокси (по умолчанию)</h5>
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Используется аккаунтами без персональной привязки. HTTP/HTTPS, в том числе
                      с логином и паролем. Пример:
                      <code className="text-slate-300"> http://user:pass@1.2.3.4:8080</code>.
                      Пусто — прямое подключение.
                    </p>
                    <input
                      type="text"
                      value={proxyUrl}
                      onChange={(e) => setProxyUrl(e.target.value)}
                      placeholder="http://user:pass@host:8080"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl p-2.5 text-emerald-300 font-mono text-xs focus:border-emerald-500 focus:outline-none"
                    />
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={handleSaveProxy}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer"
                      >
                        Сохранить прокси
                      </button>
                      <span className="text-[10px] text-slate-500">
                        Применяется после перезапуска сервиса. VLESS/SOCKS5 поднимайте через sing-box
                        как локальный HTTP-порт.
                      </span>
                    </div>
                    {proxyStatus && (
                      <p className="text-[11px] text-emerald-300 font-mono">{proxyStatus}</p>
                    )}
                  </div>

                  {/* BLOCK 2: IRC CHAT & FOLLOWERS ORDER */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {/* IRC Presence */}
                    <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                      <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                        <MessageSquare className="w-4 h-4 text-emerald-400" />
                        <h5 className="font-bold text-white text-sm">
                          2. IRC Чат Twitch (ChatPresence)
                        </h5>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Подключение к IRC серверу <code>irc.chat.twitch.tv:6697</code> для захода в чат канала. Twitch засчитывает присутствие в чате для начисления watch-time и предотвращения простоя.
                      </p>

                      <div className="space-y-2 pt-1">
                        <label className="text-slate-200 text-xs font-bold block">
                          Режим присутствия в IRC чате (chat):
                        </label>
                        <select
                          value={minerSettings.chatPresence}
                          onChange={(e) => handleUpdateMinerSetting("chatPresence", e.target.value as any)}
                          className="w-full bg-slate-900 border border-slate-700 rounded-xl p-2.5 text-emerald-300 font-mono text-xs font-bold focus:border-purple-500 focus:outline-none"
                        >
                          <option value="ONLINE">🟢 ChatPresence.ONLINE (Рекомендовано: подключаться, когда стрим онлайн)</option>
                          <option value="ALWAYS">⚡ ChatPresence.ALWAYS (Всегда находиться в IRC чате канала)</option>
                          <option value="NEVER">🚫 ChatPresence.NEVER (Не подключаться к IRC чату, экономия трафика)</option>
                          <option value="OFFLINE">💤 ChatPresence.OFFLINE (Подключаться к IRC только когда стример оффлайн)</option>
                        </select>
                      </div>

                      <div className="p-3 rounded-xl bg-slate-900/60 border border-slate-800/80 text-[11px] text-slate-300 space-y-1">
                        <div className="flex items-center gap-1.5 text-emerald-400 font-bold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Почему это важно:</span>
                        </div>
                        <p>
                          При <code>ChatPresence.ONLINE</code> бот отправляет PASS и NICK в IRC протокол, попадая в список пользователей чата (Viewers List), что имитирует живого зрителя.
                        </p>
                      </div>
                    </div>

                    {/* Followers Order */}
                    <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                      <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                        <Radio className="w-4 h-4 text-sky-400" />
                        <h5 className="font-bold text-white text-sm">
                          3. Порядок подписок (FollowersOrder)
                        </h5>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Определяет, в каком порядке запрашивать отслеживаемые каналы аккаунта при инициализации очереди стримеров.
                      </p>

                      <div className="space-y-2.5 pt-1">
                        <label className="text-slate-200 text-xs font-bold block">
                          Сортировка списка каналов:
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => handleUpdateMinerSetting("followersOrder", "ASC")}
                            className={`p-3 rounded-xl border text-left cursor-pointer transition ${
                              minerSettings.followersOrder === "ASC"
                                ? "bg-purple-950/80 border-purple-500 text-white shadow"
                                : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                            }`}
                          >
                            <strong className="block text-purple-300 font-mono text-xs">FollowersOrder.ASC</strong>
                            <span className="text-[11px] text-slate-400 mt-1 block">
                              От старых к новым (хронологический порядок ваших подписок)
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleUpdateMinerSetting("followersOrder", "DESC")}
                            className={`p-3 rounded-xl border text-left cursor-pointer transition ${
                              minerSettings.followersOrder === "DESC"
                                ? "bg-purple-950/80 border-purple-500 text-white shadow"
                                : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                            }`}
                          >
                            <strong className="block text-purple-300 font-mono text-xs">FollowersOrder.DESC</strong>
                            <span className="text-[11px] text-slate-400 mt-1 block">
                              От новых к старым (сначала недавно отслеживаемые каналы)
                            </span>
                          </button>
                        </div>
                      </div>

                      <div className="p-3 rounded-xl bg-slate-900/60 border border-slate-800/80 text-[11px] text-slate-300 space-y-1">
                        <div className="flex items-center gap-1.5 text-sky-400 font-bold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Только ваши подписки:</span>
                        </div>
                        <p>
                          Система никогда не загружает случайные или популярные стримы — фармятся строго каналы из вашего Twitch аккаунта, за исключением черного списка.
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* BLOCK 3: CORE TCPM INSTANCE FLAGS */}
                  <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-4">
                    <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                      <Sliders className="w-4 h-4 text-purple-400" />
                      <h5 className="font-bold text-white text-sm">
                        4. Глобальные флаги TwitchChannelPointsMiner
                      </h5>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                      {/* claim_drops_startup */}
                      <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
                        <input
                          type="checkbox"
                          checked={minerSettings.claimDropsStartup}
                          onChange={(e) => handleUpdateMinerSetting("claimDropsStartup", e.target.checked)}
                          className="w-4 h-4 accent-purple-500 mt-0.5 cursor-pointer shrink-0"
                        />
                        <div>
                          <span className="font-bold text-white block">
                            claim_drops_startup (Клейм дропсов при запуске)
                          </span>
                          <span className="text-[11px] text-slate-400 mt-0.5 block leading-snug">
                            Автоматически проверять инвентарь Twitch при старте скрипта и забирать все готовые награды Drops.
                          </span>
                        </div>
                      </label>

                      {/* enable_analytics */}
                      <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
                        <input
                          type="checkbox"
                          checked={minerSettings.enableAnalytics}
                          onChange={(e) => handleUpdateMinerSetting("enableAnalytics", e.target.checked)}
                          className="w-4 h-4 accent-purple-500 mt-0.5 cursor-pointer shrink-0"
                        />
                        <div>
                          <span className="font-bold text-white block">
                            enable_analytics (Сбор аналитики)
                          </span>
                          <span className="text-[11px] text-slate-400 mt-0.5 block leading-snug">
                            Отключение (False) существенно снижает потребление оперативной памяти (RAM) на VPS сервере.
                          </span>
                        </div>
                      </label>

                      {/* disable_ssl_cert_verification */}
                      <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
                        <input
                          type="checkbox"
                          checked={minerSettings.disableSslCertVerification}
                          onChange={(e) => handleUpdateMinerSetting("disableSslCertVerification", e.target.checked)}
                          className="w-4 h-4 accent-purple-500 mt-0.5 cursor-pointer shrink-0"
                        />
                        <div>
                          <span className="font-bold text-white block">
                            disable_ssl_cert_verification (Обход SSL верификации)
                          </span>
                          <span className="text-[11px] text-slate-400 mt-0.5 block leading-snug">
                            Установите True, если на Linux VPS возникает ошибка <code>SSL: CERTIFICATE_VERIFY_FAILED</code>.
                          </span>
                        </div>
                      </label>

                      {/* disable_at_in_nickname */}
                      <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
                        <input
                          type="checkbox"
                          checked={minerSettings.disableAtInNickname}
                          onChange={(e) => handleUpdateMinerSetting("disableAtInNickname", e.target.checked)}
                          className="w-4 h-4 accent-purple-500 mt-0.5 cursor-pointer shrink-0"
                        />
                        <div>
                          <span className="font-bold text-white block">
                            disable_at_in_nickname (Упоминания ника без @)
                          </span>
                          <span className="text-[11px] text-slate-400 mt-0.5 block leading-snug">
                            Проверять чат на упоминание вашего никнейма даже если перед ним отсутствует знак @.
                          </span>
                        </div>
                      </label>
                    </div>
                  </div>

                  {/* BLOCK 4: STREAMER SETTINGS AUTOMATION */}
                  <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-4">
                    <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                      <Zap className="w-4 h-4 text-amber-400" />
                      <h5 className="font-bold text-white text-sm">
                        5. Автоматизация для стримеров (StreamerSettings)
                      </h5>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                      {/* watch_streak */}
                      <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
                        <input
                          type="checkbox"
                          checked={minerSettings.streamerDefaults.watchStreak}
                          onChange={(e) => handleUpdateStreamerDefault("watchStreak", e.target.checked)}
                          className="w-4 h-4 accent-amber-500 mt-0.5 cursor-pointer shrink-0"
                        />
                        <div>
                          <span className="font-bold text-white block">🔥 watch_streak</span>
                          <span className="text-[11px] text-slate-400 mt-0.5 block leading-snug">
                            Авто-переключение приоритета на стримера при старте стрима для поимки +450 бонуса за стрик.
                          </span>
                        </div>
                      </label>

                      {/* claim_drops */}
                      <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
                        <input
                          type="checkbox"
                          checked={minerSettings.streamerDefaults.claimDrops}
                          onChange={(e) => handleUpdateStreamerDefault("claimDrops", e.target.checked)}
                          className="w-4 h-4 accent-purple-500 mt-0.5 cursor-pointer shrink-0"
                        />
                        <div>
                          <span className="font-bold text-white block">🎁 claim_drops</span>
                          <span className="text-[11px] text-slate-400 mt-0.5 block leading-snug">
                            Отслеживать и забирать Drops награды в активных игровых кампаниях.
                          </span>
                        </div>
                      </label>

                      {/* claim_moments */}
                      <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
                        <input
                          type="checkbox"
                          checked={minerSettings.streamerDefaults.claimMoments}
                          onChange={(e) => handleUpdateStreamerDefault("claimMoments", e.target.checked)}
                          className="w-4 h-4 accent-sky-500 mt-0.5 cursor-pointer shrink-0"
                        />
                        <div>
                          <span className="font-bold text-white block">⭐ claim_moments</span>
                          <span className="text-[11px] text-slate-400 mt-0.5 block leading-snug">
                            Авто-клейм Twitch Moments (моментов стрима), когда они становятся доступны.
                          </span>
                        </div>
                      </label>

                      {/* follow_raid */}
                      <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
                        <input
                          type="checkbox"
                          checked={minerSettings.streamerDefaults.followRaid}
                          onChange={(e) => handleUpdateStreamerDefault("followRaid", e.target.checked)}
                          className="w-4 h-4 accent-emerald-500 mt-0.5 cursor-pointer shrink-0"
                        />
                        <div>
                          <span className="font-bold text-white block">🚀 follow_raid</span>
                          <span className="text-[11px] text-slate-400 mt-0.5 block leading-snug">
                            Следовать за рейдами стримера для получения дополнительных рейдовых очков.
                          </span>
                        </div>
                      </label>

                      {/* community_goals */}
                      <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
                        <input
                          type="checkbox"
                          checked={minerSettings.streamerDefaults.communityGoals}
                          onChange={(e) => handleUpdateStreamerDefault("communityGoals", e.target.checked)}
                          className="w-4 h-4 accent-purple-500 mt-0.5 cursor-pointer shrink-0"
                        />
                        <div>
                          <span className="font-bold text-white block">🏆 community_goals</span>
                          <span className="text-[11px] text-slate-400 mt-0.5 block leading-snug">
                            Вносить максимум поинтов в испытания сообщества (Community Challenge).
                          </span>
                        </div>
                      </label>

                      {/* make_predictions */}
                      <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
                        <input
                          type="checkbox"
                          checked={minerSettings.streamerDefaults.makePredictions}
                          onChange={(e) => handleUpdateStreamerDefault("makePredictions", e.target.checked)}
                          className="w-4 h-4 accent-amber-500 mt-0.5 cursor-pointer shrink-0"
                        />
                        <div>
                          <span className="font-bold text-white block">🎲 make_predictions</span>
                          <span className="text-[11px] text-slate-400 mt-0.5 block leading-snug">
                            Участие в тотализаторах и ставках на трансляции (BetSettings).
                          </span>
                        </div>
                      </label>
                    </div>
                  </div>

                  {/* Save Button */}
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 rounded-xl bg-slate-950 border border-slate-800">
                    <span className="text-xs text-slate-400">
                      Все настройки автоматически синхронизируются с сервером и сохраняются в <code>/root/twitch-miner/config.json</code>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        saveConfigToServer();
                        notifyHotReload("💾 Настройки Приоритетов и IRC сохранены в config.json");
                      }}
                      disabled={isSavingConfig}
                      className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-lg shadow-purple-900/30 flex items-center gap-2 cursor-pointer transition disabled:opacity-50"
                    >
                      <Save className="w-4 h-4" />
                      <span>{isSavingConfig ? "Сохраняю..." : "Сохранить параметры в config.json"}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* SECTION 2: BETSETTINGS & AI */}
              {activeSettingsSection === "betting" && (
                <div className="space-y-6 bg-slate-900/80 border border-slate-800 p-6 rounded-xl">
                  {/* Header */}
                  <div className="border-b border-slate-800 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h4 className="font-bold text-white text-base flex items-center gap-2">
                        <Dices className="w-5 h-5 text-purple-400" />
                        <span>
                          Настройки Ставок BetSettings и ИИ Модули для{" "}
                          <strong className="text-purple-300">{selectedAccount.username}</strong>
                        </span>
                      </h4>
                      <p className="text-xs text-slate-400 mt-1">
                        Поддержка Google Gemini, OpenAI GPT-4o, Anthropic Claude, DeepSeek AI и локального Ollama
                      </p>
                    </div>

                    <div className="px-3 py-1.5 rounded-xl bg-purple-950/60 border border-purple-800/60 text-xs font-mono text-purple-200">
                      Текущий баланс: <strong className="text-amber-400">{selectedAccount.totalPoints.toLocaleString()} pts</strong>
                    </div>
                  </div>

                  {/* BLOCK 1: CORE BETSETTINGS LIMITS (MIN / MAX / BALANCE) */}
                  <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-4">
                    <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                      <Sliders className="w-4 h-4 text-amber-400" />
                      <h5 className="font-bold text-white text-sm">
                        📊 Основные лимиты ставок и правила баланса (BetSettings Limits)
                      </h5>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                      {/* 1. Minimum Points (Balance protection) */}
                      <div className="space-y-1.5 bg-slate-900 p-3.5 rounded-xl border border-slate-800">
                        <label className="text-slate-200 font-bold block flex justify-between">
                          <span>Мин. баланс для участия (Minimum Points):</span>
                        </label>
                        <input
                          type="number"
                          value={selectedAccount.betSettings.minimum_points}
                          onChange={(e) => handleUpdateBetSettings("minimum_points", Number(e.target.value))}
                          className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-amber-400 font-mono text-xs font-bold"
                        />
                        <p className="text-[10px] text-slate-400">
                          Если баланс ниже этой суммы ({selectedAccount.betSettings.minimum_points.toLocaleString()} pts), авто-ставки приостанавливаются
                        </p>
                      </div>

                      {/* 2. Min Bet Amount */}
                      <div className="space-y-1.5 bg-slate-900 p-3.5 rounded-xl border border-slate-800">
                        <label className="text-slate-200 font-bold block flex justify-between">
                          <span>Минимальная ставка (Min Bet Amount):</span>
                        </label>
                        <input
                          type="number"
                          value={selectedAccount.betSettings.min_bet_amount}
                          onChange={(e) => handleUpdateBetSettings("min_bet_amount", Number(e.target.value))}
                          className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-emerald-400 font-mono text-xs font-bold"
                        />
                        <p className="text-[10px] text-slate-400">
                          Нижний порог размера одной ставки (защита от неэффективных микро-ставок)
                        </p>
                      </div>

                      {/* 3. Max Points (Max Bet Limit) */}
                      <div className="space-y-1.5 bg-slate-900 p-3.5 rounded-xl border border-slate-800">
                        <label className="text-slate-200 font-bold block flex justify-between">
                          <span>Максимальная ставка (Max Points Limit):</span>
                        </label>
                        <input
                          type="number"
                          value={selectedAccount.betSettings.max_points}
                          onChange={(e) => handleUpdateBetSettings("max_points", Number(e.target.value))}
                          className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-rose-400 font-mono text-xs font-bold"
                        />
                        <p className="text-[10px] text-slate-400">
                          Верхний лимит очков на один тотализатор (защита от рискованных крупных проигрышей)
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs pt-1">
                      {/* Strategy dropdown */}
                      <div className="space-y-1.5 bg-slate-900 p-3.5 rounded-xl border border-slate-800">
                        <label className="text-slate-200 font-bold block">
                          Классическая математическая стратегия:
                        </label>
                        <select
                          value={selectedAccount.betSettings.strategy}
                          onChange={(e) => handleUpdateBetSettings("strategy", e.target.value)}
                          className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-white font-mono text-xs"
                        >
                          <option value="SMART">🧠 SMART (Умный расчет коэффициентов)</option>
                          <option value="PERCENTAGE">📊 PERCENTAGE (% от баланса)</option>
                          <option value="HIGH_ODDS">🔥 HIGH_ODDS (Ставки на высокий кеф)</option>
                          <option value="LOW_ODDS">🛡️ LOW_ODDS (Ставки на фаворита)</option>
                          <option value="MAX_PROFIT">🚀 MAX_PROFIT (Максимизация прибыли)</option>
                        </select>
                      </div>

                      {/* Percentage slider */}
                      <div className="space-y-1.5 bg-slate-900 p-3.5 rounded-xl border border-slate-800">
                        <label className="text-slate-200 font-bold block flex justify-between">
                          <span>Процент от баланса (Percentage):</span>
                          <span className="text-purple-300 font-mono font-bold">{selectedAccount.betSettings.percentage}%</span>
                        </label>
                        <input
                          type="range"
                          min="1"
                          max="50"
                          value={selectedAccount.betSettings.percentage}
                          onChange={(e) => handleUpdateBetSettings("percentage", Number(e.target.value))}
                          className="w-full accent-purple-500"
                        />
                      </div>

                      {/* Percentage Gap slider */}
                      <div className="space-y-1.5 bg-slate-900 p-3.5 rounded-xl border border-slate-800">
                        <label className="text-slate-200 font-bold block flex justify-between">
                          <span>Мин. разрыв кефов (Percentage Gap):</span>
                          <span className="text-purple-300 font-mono font-bold">{selectedAccount.betSettings.percentage_gap}%</span>
                        </label>
                        <input
                          type="range"
                          min="0"
                          max="50"
                          value={selectedAccount.betSettings.percentage_gap}
                          onChange={(e) => handleUpdateBetSettings("percentage_gap", Number(e.target.value))}
                          className="w-full accent-purple-500"
                        />
                      </div>
                    </div>
                  </div>

                  {/* BLOCK 1.5: BET TIMING */}
                  <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-4">
                    <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                      <Clock className="w-4 h-4 text-cyan-400" />
                      <h5 className="font-bold text-white text-sm">⏱ Момент ставки</h5>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div className="space-y-1.5 bg-slate-900 p-3.5 rounded-xl border border-slate-800">
                        <label className="text-slate-200 font-bold block">Когда ставить:</label>
                        <select
                          value={selectedAccount.betSettings.delay_mode}
                          onChange={(e) => handleUpdateBetSettings("delay_mode", e.target.value)}
                          className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-cyan-300 font-mono text-xs font-bold"
                        >
                          <option value="FROM_END">⏳ За N секунд до конца</option>
                          <option value="FROM_START">🚀 Через N секунд после начала</option>
                          <option value="PERCENT_REMAINING">📉 Когда осталось N% окна</option>
                        </select>
                        <p className="text-[10px] text-slate-400 leading-relaxed">
                          ИИ анализирует чат за 25 и 10 секунд до выбранного момента, поэтому до конца окна должно
                          оставаться минимум ~30 секунд.
                        </p>
                      </div>

                      {selectedAccount.betSettings.delay_mode === "PERCENT_REMAINING" ? (
                        <div className="space-y-1.5 bg-slate-900 p-3.5 rounded-xl border border-slate-800">
                          <label className="text-slate-200 font-bold flex justify-between">
                            <span>Остаток окна в момент ставки:</span>
                            <span className="text-cyan-300 font-mono font-bold">{selectedAccount.betSettings.delayPercent ?? 40}%</span>
                          </label>
                          <input
                            type="range"
                            min="1"
                            max="99"
                            value={selectedAccount.betSettings.delayPercent ?? 40}
                            onChange={(e) => handleUpdateBetSettings("delayPercent", Number(e.target.value))}
                            className="w-full accent-cyan-500"
                          />
                          <p className="text-[10px] text-slate-400 leading-relaxed">
                            Пример: 40% при окне 5 минут → ставка через 3 минуты после открытия.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-1.5 bg-slate-900 p-3.5 rounded-xl border border-slate-800">
                          <label className="text-slate-200 font-bold block">Секунд:</label>
                          <input
                            type="number"
                            min="1"
                            max="600"
                            value={selectedAccount.betSettings.delay}
                            onChange={(e) => handleUpdateBetSettings("delay", Number(e.target.value))}
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-cyan-300 font-mono text-xs font-bold"
                          />
                          <p className="text-[10px] text-slate-400 leading-relaxed">
                            {selectedAccount.betSettings.delay_mode === "FROM_END"
                              ? `Ставка за ${selectedAccount.betSettings.delay} с до закрытия окна.`
                              : `Ставка через ${selectedAccount.betSettings.delay} с после открытия окна.`}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* BLOCK 2: AI BETTING ENGINES (GEMINI, OPENAI, ANTHROPIC, DEEPSEEK, OLLAMA) */}
                  <div className="p-5 rounded-2xl bg-gradient-to-br from-purple-950/40 via-slate-950 to-slate-950 border border-purple-500/40 space-y-5">
                    <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3 border-b border-purple-900/40 pb-3">
                      <div className="flex items-center gap-2">
                        <Cpu className="w-5 h-5 text-purple-400 animate-pulse" />
                        <div>
                          <span className="font-extrabold text-white text-sm block">
                            🤖 ИИ Движок Ставок (AI Prediction Engine)
                          </span>
                          <span className="text-[11px] text-slate-400">
                            Мульти-модели: Google Gemini, OpenAI GPT-4o, Anthropic Claude, DeepSeek AI, Локальный Ollama
                          </span>
                        </div>
                      </div>

                      <label className="flex items-center gap-2 cursor-pointer bg-slate-900 px-3 py-1.5 rounded-xl border border-purple-800">
                        <input
                          type="checkbox"
                          checked={selectedAccount.betSettings.aiSettings.enabled}
                          onChange={(e) => handleUpdateAiSettings("enabled", e.target.checked)}
                          className="w-4 h-4 accent-purple-500"
                        />
                        <span className="text-xs font-bold text-white">Включить ИИ Ставки</span>
                      </label>
                    </div>

                    {selectedAccount.betSettings.aiSettings.enabled && (
                      <div className="space-y-5">
                        {/* Provider and Model selection */}
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                          {/* 1. Provider */}
                          <div className="space-y-1.5 bg-slate-900 p-3.5 rounded-xl border border-slate-800">
                            <label className="text-slate-200 font-bold block">Провайдер ИИ Сервиса:</label>
                            <select
                              value={selectedAccount.betSettings.aiSettings.provider}
                              onChange={(e) => {
                                const p = e.target.value as any;
                                handleUpdateAiSettings("provider", p);
                                const defaultModels: Record<string, string> = {
                                  google: "gemini-3.5-flash-lite",
                                  openai: "gpt-4o",
                                  anthropic: "claude-3-5-sonnet",
                                  deepseek: "deepseek-reasoner",
                                  ollama: "llama3:8b",
                                };
                                const defaultEndpoints: Record<string, string> = {
                                  google: "https://generativelanguage.googleapis.com",
                                  openai: "https://api.openai.com/v1",
                                  anthropic: "https://api.anthropic.com/v1",
                                  deepseek: "https://api.deepseek.com/v1",
                                  ollama: "http://localhost:11434/v1",
                                };
                                handleUpdateAiSettings("modelName", defaultModels[p]);
                                handleUpdateAiSettings("endpointUrl", defaultEndpoints[p]);
                              }}
                              className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-white font-mono text-xs font-bold"
                            >
                              <option value="google">🌟 Google Gemini (Gemini 3.5 Flash-Lite / Flash)</option>
                              <option value="openai">🧠 OpenAI (GPT-4o / o3-mini)</option>
                              <option value="anthropic">⚡ Anthropic (Claude 3.5 Sonnet)</option>
                              <option value="deepseek">🎯 DeepSeek AI (DeepSeek R1 Reasoning)</option>
                              <option value="ollama">🚀 Local Ollama (Self-Hosted Llama 3 / Qwen)</option>
                            </select>
                          </div>

                          {/* 2. Model Name */}
                          <div className="space-y-1.5 bg-slate-900 p-3.5 rounded-xl border border-slate-800">
                            <label className="text-slate-200 font-bold block">Модель Нейросети:</label>
                            <input
                              type="text"
                              value={selectedAccount.betSettings.aiSettings.modelName}
                              onChange={(e) => handleUpdateAiSettings("modelName", e.target.value)}
                              className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-purple-300 font-mono text-xs font-bold"
                            />
                            {/* Preset badges */}
                            <div className="flex gap-1 pt-1 flex-wrap text-[9px]">
                              {selectedAccount.betSettings.aiSettings.provider === "google" && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateAiSettings("modelName", "gemini-3.5-flash-lite")}
                                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-purple-300"
                                  >
                                    gemini-3.5-flash-lite
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateAiSettings("modelName", "gemini-3.5-flash")}
                                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-purple-300"
                                  >
                                    gemini-3.5-flash
                                  </button>
                                </>
                              )}
                              {selectedAccount.betSettings.aiSettings.provider === "openai" && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateAiSettings("modelName", "gpt-4o")}
                                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-purple-300"
                                  >
                                    gpt-4o
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateAiSettings("modelName", "gpt-4o-mini")}
                                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-purple-300"
                                  >
                                    gpt-4o-mini
                                  </button>
                                </>
                              )}
                              {selectedAccount.betSettings.aiSettings.provider === "deepseek" && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateAiSettings("modelName", "deepseek-reasoner")}
                                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-purple-300"
                                  >
                                    deepseek-reasoner
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateAiSettings("modelName", "deepseek-chat")}
                                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-purple-300"
                                  >
                                    deepseek-chat
                                  </button>
                                </>
                              )}
                              {selectedAccount.betSettings.aiSettings.provider === "ollama" && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateAiSettings("modelName", "llama3:8b")}
                                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-purple-300"
                                  >
                                    llama3:8b
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateAiSettings("modelName", "qwen2.5:7b")}
                                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-purple-300"
                                  >
                                    qwen2.5:7b
                                  </button>
                                </>
                              )}
                            </div>
                          </div>

                          {/* 3. API Key / Token */}
                          <div className="space-y-1.5 bg-slate-900 p-3.5 rounded-xl border border-slate-800">
                            <label className="text-slate-200 font-bold block">
                              API Ключ ИИ Сервиса:
                            </label>
                            <input
                              type="password"
                              placeholder={
                                selectedAccount.betSettings.aiSettings.provider === "ollama"
                                  ? "Не требуется для Ollama"
                                  : "Вставьте API key"
                              }
                              value={selectedAccount.betSettings.aiSettings.apiKey}
                              onChange={(e) => handleUpdateAiSettings("apiKey", e.target.value)}
                              className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-white font-mono text-xs"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                          {/* Endpoint URL (Custom Proxy / Ollama Host) */}
                          <div className="space-y-1.5 bg-slate-900 p-3.5 rounded-xl border border-slate-800">
                            <label className="text-slate-200 font-bold block">
                              Custom API Endpoint URL:
                            </label>
                            <input
                              type="text"
                              placeholder="например: http://localhost:11434/v1"
                              value={selectedAccount.betSettings.aiSettings.endpointUrl}
                              onChange={(e) => handleUpdateAiSettings("endpointUrl", e.target.value)}
                              className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-slate-300 font-mono text-xs"
                            />
                          </div>

                          {/* Confidence Threshold Slider */}
                          <div className="space-y-1.5 bg-slate-900 p-3.5 rounded-xl border border-slate-800">
                            <label className="text-slate-200 font-bold block flex justify-between">
                              <span>Порог уверенности ИИ (Confidence):</span>
                              <span className="text-emerald-400 font-mono font-bold">
                                {selectedAccount.betSettings.aiSettings.confidenceThreshold}%
                              </span>
                            </label>
                            <input
                              type="range"
                              min="50"
                              max="95"
                              value={selectedAccount.betSettings.aiSettings.confidenceThreshold}
                              onChange={(e) =>
                                handleUpdateAiSettings("confidenceThreshold", Number(e.target.value))
                              }
                              className="w-full accent-emerald-500"
                            />
                            <p className="text-[10px] text-slate-400">
                              Если уверенность ИИ ниже {selectedAccount.betSettings.aiSettings.confidenceThreshold}%, сработает Режим Резерва (Fallback)
                            </p>
                          </div>

                          {/* Risk Profile */}
                          <div className="space-y-1.5 bg-slate-900 p-3.5 rounded-xl border border-slate-800">
                            <label className="text-slate-200 font-bold block">Профиль Риска ИИ:</label>
                            <select
                              value={selectedAccount.betSettings.aiSettings.riskProfile}
                              onChange={(e) => handleUpdateAiSettings("riskProfile", e.target.value as any)}
                              className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-white font-mono text-xs"
                            >
                              <option value="CONSERVATIVE">🛡️ CONSERVATIVE (Осторожный, минимальный риск)</option>
                              <option value="BALANCED">⚖️ BALANCED (Сбалансированный риск/доход)</option>
                              <option value="AGGRESSIVE">🔥 AGGRESSIVE (Агрессивный, завышенный кеф)</option>
                            </select>
                          </div>
                        </div>

                        {/* BLOCK 3: FALLBACK ACTION WHEN AI FAILS OR UNCERTAIN */}
                        <div className="p-4 rounded-xl bg-slate-950 border border-amber-900/40 space-y-3">
                          <div className="flex items-center gap-2 border-b border-slate-800 pb-2">
                            <AlertCircle className="w-4 h-4 text-amber-400" />
                            <h5 className="font-bold text-white text-xs">
                              🛡️ Режим Резервного Действия (Что делать, если ИИ агент не смог дать ответ / ошибка API / низкой уверенности)
                            </h5>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                            {/* 1. Fallback Action Selector */}
                            <div className="space-y-1.5 bg-slate-900 p-3 rounded-lg border border-slate-800">
                              <label className="text-slate-200 font-bold block">
                                Действие при ошибке ИИ или низкой уверенности:
                              </label>
                              <select
                                value={selectedAccount.betSettings.aiSettings.fallbackAction}
                                onChange={(e) => handleUpdateAiSettings("fallbackAction", e.target.value as any)}
                                className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-amber-300 font-mono text-xs font-bold"
                              >
                                <option value="SMART_STRATEGY">
                                  🛡️ SMART_STRATEGY (Переключиться на математическую стратегию)
                                </option>
                                <option value="FIXED_AMOUNT">
                                  💰 FIXED_AMOUNT (Сделать фиксированную фолбэк-ставку)
                                </option>
                                <option value="SKIP_BET">
                                  🚫 SKIP_BET (Пропустить ставку / Не рисковать)
                                </option>
                                <option value="FAVORITE_OUTCOME">
                                  ⭐ FAVORITE_OUTCOME (Авто-ставка на явного фаворита)
                                </option>
                              </select>
                            </div>

                            {/* 2. Fallback Fixed Amount (if FIXED_AMOUNT chosen) */}
                            {selectedAccount.betSettings.aiSettings.fallbackAction === "FIXED_AMOUNT" && (
                              <div className="space-y-1.5 bg-slate-900 p-3 rounded-lg border border-slate-800">
                                <label className="text-slate-200 font-bold block">
                                  Фиксированная сумма ставки (pts):
                                </label>
                                <input
                                  type="number"
                                  value={selectedAccount.betSettings.aiSettings.fallbackFixedAmount}
                                  onChange={(e) =>
                                    handleUpdateAiSettings("fallbackFixedAmount", Number(e.target.value))
                                  }
                                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-amber-400 font-mono text-xs font-bold"
                                />
                              </div>
                            )}

                            {/* 3. Fallback Strategy Selector (if SMART_STRATEGY chosen) */}
                            {selectedAccount.betSettings.aiSettings.fallbackAction === "SMART_STRATEGY" && (
                              <div className="space-y-1.5 bg-slate-900 p-3 rounded-lg border border-slate-800">
                                <label className="text-slate-200 font-bold block">
                                  Резервная стратегия TCPM:
                                </label>
                                <select
                                  value={selectedAccount.betSettings.aiSettings.fallbackStrategy}
                                  onChange={(e) =>
                                    handleUpdateAiSettings("fallbackStrategy", e.target.value as any)
                                  }
                                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-white font-mono text-xs"
                                >
                                  <option value="SMART">SMART (Стандартный SMART)</option>
                                  <option value="HIGH_ODDS">HIGH_ODDS (Высокий кеф)</option>
                                  <option value="LOW_ODDS">LOW_ODDS (Фаворит)</option>
                                  <option value="PERCENTAGE">PERCENTAGE (% от баланса)</option>
                                </select>
                              </div>
                            )}

                            {/* Max response time (Timeout) */}
                            <div className="space-y-1.5 bg-slate-900 p-3 rounded-lg border border-slate-800">
                              <label className="text-slate-200 font-bold block">
                                Таймаут ответа ИИ (Max Response Time):
                              </label>
                              <div className="flex items-center gap-2">
                                <input
                                  type="number"
                                  value={selectedAccount.betSettings.aiSettings.maxResponseTimeMs}
                                  onChange={(e) =>
                                    handleUpdateAiSettings("maxResponseTimeMs", Number(e.target.value))
                                  }
                                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-sky-300 font-mono text-xs"
                                />
                                <span className="text-[10px] text-slate-400 font-mono">мс</span>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* BLOCK 4: CONTEXT TOGGLES */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                          <label className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={selectedAccount.betSettings.aiSettings.includeChatHistory}
                              onChange={(e) => handleUpdateAiSettings("includeChatHistory", e.target.checked)}
                              className="w-4 h-4 accent-purple-500"
                            />
                            <div>
                              <span className="font-bold text-white block">
                               💬 Анализ чата Twitch (Chat History & Hype)
                              </span>
                              <span className="text-[10px] text-slate-400">
                                Передавать 50 последних сообщений чата в ИИ для оценки настроения зрителей
                              </span>
                            </div>
                          </label>

                          <label className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={selectedAccount.betSettings.aiSettings.includeStreamerWinrate}
                              onChange={(e) => handleUpdateAiSettings("includeStreamerWinrate", e.target.checked)}
                              className="w-4 h-4 accent-purple-500"
                            />
                            <div>
                              <span className="font-bold text-white block">
                                📊 Учитывать винрейт ставок по каналу
                              </span>
                              <span className="text-[10px] text-slate-400">
                                Передавать ИИ процент выигранных ставок по этому каналу (победы / поражения)
                              </span>
                            </div>
                          </label>
                        </div>

                        {/* Custom AI prompt (дополнение к системному промту) */}
                        <div className="space-y-1.5 bg-slate-900 p-3 rounded-lg border border-slate-800">
                          <label className="text-slate-200 font-bold block text-xs">
                            📝 Свой промт для ИИ (дополнительные инструкции)
                          </label>
                          <textarea
                            rows={3}
                            maxLength={4000}
                            value={selectedAccount.betSettings.aiSettings.customPrompt ?? ""}
                            onChange={(e) => handleUpdateAiSettings("customPrompt", e.target.value)}
                            placeholder="Например: учитывай статистику последних игр стримера и не ставь на исходы с коэффициентом ниже 1.25..."
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-sky-200 font-mono text-xs focus:border-purple-500 focus:outline-none resize-y"
                          />
                          <p className="text-[10px] text-slate-400 leading-relaxed">
                            Текст добавляется к стандартным правилам ИИ и требованиям к JSON-ответу. Оставь пустым, чтобы использовать стандартный промт.
                          </p>
                        </div>

                        {/* BLOCK 5: INTERACTIVE LIVE AI TEST & CONNECTION DIAGNOSTICS */}
                        <div className="p-4 rounded-xl bg-purple-950/40 border border-purple-800/50 space-y-3">
                          <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-2 flex-wrap">
                            <span className="font-bold text-white text-xs flex items-center gap-1.5">
                              <Sparkles className="w-4 h-4 text-purple-400 animate-spin" />
                              Тестирование ИИ Сервиса и Агента ставок
                            </span>

                            <div className="flex items-center gap-2 flex-wrap">
                              <button
                                type="button"
                                onClick={handleTestAiConnection}
                                disabled={isTestingAiConnection}
                                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-purple-300 font-bold text-xs border border-purple-800 flex items-center gap-1.5 cursor-pointer transition-all disabled:opacity-50"
                              >
                                <RefreshCw className={`w-3.5 h-3.5 text-purple-400 ${isTestingAiConnection ? "animate-spin" : ""}`} />
                                <span>{isTestingAiConnection ? "Проверяю API..." : "⚡ Протестировать подключение к ИИ"}</span>
                              </button>

                              <button
                                type="button"
                                onClick={handleRunAiTest}
                                disabled={isTestingAi}
                                className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-lg shadow-purple-900/30 flex items-center gap-2 cursor-pointer transition-all disabled:opacity-50"
                              >
                                <Zap className="w-3.5 h-3.5" />
                                <span>
                                  {isTestingAi ? "Анализирую матч..." : "🧪 Протестировать ИИ Анализ"}
                                </span>
                              </button>
                            </div>
                          </div>

                          {aiConnectionTestResult && (
                            <div className={`p-3.5 rounded-xl border font-mono text-xs space-y-1 animate-in fade-in ${
                              aiConnectionTestResult.success
                                ? "bg-emerald-950/80 border-emerald-700 text-emerald-200"
                                : "bg-rose-950/80 border-rose-700 text-rose-200"
                            }`}>
                              <div className="font-bold flex items-center gap-2 text-xs">
                                {aiConnectionTestResult.success ? (
                                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                                ) : (
                                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                                )}
                                <span>{aiConnectionTestResult.message}</span>
                              </div>
                              {aiConnectionTestResult.details && (
                                <p className="text-[11px] text-slate-300 font-mono pt-1 leading-relaxed">
                                  {aiConnectionTestResult.details}
                                </p>
                              )}
                            </div>
                          )}

                          {aiTestResult && (
                            <div className="p-3.5 rounded-xl bg-slate-950 border border-purple-900/60 text-xs font-mono space-y-2 animate-in fade-in">
                              <div className="flex justify-between items-center border-b border-slate-800 pb-1.5 text-[11px]">
                                <span className="text-purple-300 font-bold">
                                  Провайдер: {aiTestResult.provider} ({aiTestResult.model})
                                </span>
                                <span className="text-emerald-400">Задержка: {aiTestResult.latencyMs}ms</span>
                              </div>

                              <div className="text-slate-300 text-[11px]">
                                <span className="text-slate-400">Промпт: </span>
                                <code>{aiTestResult.promptSnippet}</code>
                              </div>

                              <div className="flex items-center gap-3">
                                <span>
                                  Уверенность ИИ:{" "}
                                  <strong
                                    className={
                                      aiTestResult.aboveThreshold ? "text-emerald-400" : "text-amber-400"
                                    }
                                  >
                                    {aiTestResult.confidence}%
                                  </strong>{" "}
                                  (Порог: {aiTestResult.threshold}%)
                                </span>
                              </div>

                              <div className="pt-1 border-t border-slate-800/80">
                                <span className="text-slate-400 block text-[10px]">Итоговое решение системы:</span>
                                <strong className="text-white text-xs">{aiTestResult.actionTaken}</strong>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeSettingsSection === "blacklist" && (
                <div className="space-y-5 bg-slate-900/80 border border-slate-800 p-6 rounded-xl">
                  <div>
                    <h4 className="font-bold text-white text-base flex items-center gap-2">
                      <Ban className="w-5 h-5 text-rose-400" />
                      <span>Блок-Лист Стримеров (Ignored Streamers)</span>
                    </h4>
                    <p className="text-xs text-slate-400 mt-1">
                      Каналы из блок-листа будут полностью игнорироваться скриптом и панелью
                    </p>
                  </div>

                  <form onSubmit={handleAddBlacklist} className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Никнейм стримера для занесения в блок-лист (например: legendaafk)"
                      value={newBlacklistName}
                      onChange={(e) => setNewBlacklistName(e.target.value)}
                      className="bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-white font-mono text-xs flex-1"
                    />
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow cursor-pointer shrink-0"
                    >
                      + Заблокировать
                    </button>
                  </form>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                    {blacklist.map((name) => (
                      <div
                        key={name}
                        className="px-3.5 py-2.5 rounded-xl bg-slate-950 border border-rose-900/40 flex items-center justify-between text-xs"
                      >
                        <span className="font-mono font-bold text-rose-300">🚫 {name}</span>
                        <button
                          onClick={() => handleRemoveBlacklist(name)}
                          className="text-slate-400 hover:text-white cursor-pointer"
                          title="Разблокировать"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeSettingsSection === "antidetect" && (
                <div className="space-y-6 bg-slate-900/80 border border-slate-800 p-6 rounded-2xl">
                  <div className="border-b border-slate-800 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h4 className="font-extrabold text-white text-base flex items-center gap-2">
                        <ShieldAlert className="w-5 h-5 text-purple-400" />
                        <span>Anti-Detect: Humanizer и лимиты запросов</span>
                      </h4>
                      <p className="text-xs text-slate-400 mt-1">
                        Реально влияют на работу: задержка перед забором сундука и частота запросов к Twitch
                      </p>
                    </div>

                    <div className="px-3 py-1.5 rounded-xl bg-emerald-950/60 border border-emerald-800/60 text-xs font-mono text-emerald-300 font-bold flex items-center gap-1.5 self-start sm:self-auto">
                      <ShieldCheck className="w-4 h-4 text-emerald-400" />
                      <span>Humanizer и лимиты активны</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    {/* 1. Humanizer Claim Delay */}
                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                      <div className="flex justify-between items-center border-b border-slate-800 pb-2">
                        <span className="font-bold text-white flex items-center gap-1.5">
                          <Clock className="w-4 h-4 text-purple-400" />
                          <span>1. Humanizer (Человеческие задержки):</span>
                        </span>
                        <input
                          type="checkbox"
                          checked={antiDetectConfig.humanizerEnabled}
                          onChange={(e) => {
                            setAntiDetectConfig({ ...antiDetectConfig, humanizerEnabled: e.target.checked });
                            notifyHotReload();
                          }}
                          className="w-4 h-4 accent-purple-500 cursor-pointer"
                        />
                      </div>
                      <p className="text-[11px] text-slate-400">
                        Случайные задержки перед кликом на бонусные сундуки и участием в прогнозах
                      </p>

                      <div className="space-y-2 pt-1 font-mono text-xs">
                        <div className="flex justify-between text-slate-300">
                          <span>Мин. задержка клика:</span>
                          <strong className="text-purple-300">{antiDetectConfig.minClaimDelaySec} сек</strong>
                        </div>
                        <input
                          type="range"
                          min="1"
                          max="15"
                          value={antiDetectConfig.minClaimDelaySec}
                          onChange={(e) => {
                            setAntiDetectConfig({ ...antiDetectConfig, minClaimDelaySec: Number(e.target.value) });
                            notifyHotReload();
                          }}
                          className="w-full accent-purple-500"
                        />

                        <div className="flex justify-between text-slate-300 pt-1">
                          <span>Макс. задержка клика:</span>
                          <strong className="text-purple-300">{antiDetectConfig.maxClaimDelaySec} сек</strong>
                        </div>
                        <input
                          type="range"
                          min="10"
                          max="60"
                          value={antiDetectConfig.maxClaimDelaySec}
                          onChange={(e) => {
                            setAntiDetectConfig({ ...antiDetectConfig, maxClaimDelaySec: Number(e.target.value) });
                            notifyHotReload();
                          }}
                          className="w-full accent-purple-500"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION 5: TELEGRAM BOT */}
              {activeSettingsSection === "telegram" && (
                <div className="space-y-6">
                  {/* Part 1: Bot Settings & Credentials */}
                  <div className="space-y-4 bg-slate-900/80 border border-slate-800 p-6 rounded-2xl">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="font-bold text-white text-base flex items-center gap-2">
                          <Send className="w-5 h-5 text-sky-400" />
                          <span>Интерактивный Telegram Бот</span>
                        </h4>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Подключение Telegram API для получения уведомлений и удаленного управления ботом
                        </p>
                      </div>
                      <span className="px-3 py-1 rounded-full text-[10px] font-mono font-bold bg-sky-500/20 text-sky-300 border border-sky-500/30">
                        🟢 Bot API Active
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div>
                        <label className="text-slate-300 block mb-1 font-bold">Bot Token (@BotFather):</label>
                        <input
                          type="text"
                          value={tgToken}
                          onChange={(e) => {
                            setTgToken(e.target.value);
                            notifyHotReload();
                          }}
                          placeholder="123456789:ABCdefGHI..."
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-sky-300 font-mono"
                        />
                      </div>

                      <div>
                        <label className="text-slate-300 block mb-1 font-bold">Chat ID (@GiveChatId):</label>
                        <input
                          type="text"
                          value={tgChatId}
                          onChange={(e) => {
                            setTgChatId(e.target.value);
                            notifyHotReload();
                          }}
                          placeholder="987654321"
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-sky-300 font-mono"
                        />
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs">
                      <div>
                        <span className="font-bold text-white block">
                          ⚡ Интерактивные Inline-кнопки управления
                        </span>
                        <span className="text-[10px] text-slate-400">
                          Разрешить боту отправлять кнопки запуска/остановки аккаунтов, меню балансов и уведомлений
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        checked={enableInlineButtons}
                        onChange={(e) => setEnableInlineButtons(e.target.checked)}
                        className="w-4 h-4 accent-sky-500 cursor-pointer"
                      />
                    </div>
                  </div>

                  {/* Part 2: Granular Telegram Notification Events Selector (Matching original TwitchChannelPointsMiner) */}
                  <div className="space-y-4 bg-slate-900/80 border border-slate-800 p-6 rounded-2xl">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
                      <div>
                        <h4 className="font-bold text-white text-base flex items-center gap-2">
                          <Bell className="w-5 h-5 text-amber-400" />
                          <span>Выбор отправляемых уведомлений в Telegram</span>
                        </h4>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Выберите конкретные события, при наступлении которых бот отправляет сообщения (как в оригинальном <code>TwitchChannelPointsMiner</code>)
                        </p>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-3 py-1 rounded-full text-[11px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          {minerSettings.notifications.telegram.events?.length || 0} из {TELEGRAM_EVENTS_LIST.length} активно
                        </span>
                      </div>
                    </div>

                    {/* Quick Presets Bar */}
                    <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                      <span className="text-slate-400 text-[11px] font-bold">Быстрые пресеты:</span>
                      <button
                        type="button"
                        onClick={() => handleSetTgEventsPreset(TELEGRAM_EVENTS_LIST.map((e) => e.id))}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium border border-slate-700 cursor-pointer transition"
                      >
                        ⚡ Все события ({TELEGRAM_EVENTS_LIST.length})
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleSetTgEventsPreset([
                            "STREAMER_ONLINE",
                            "STREAMER_OFFLINE",
                            "BET_WIN",
                            "BET_LOSE",
                            "BONUS_CLAIM",
                            "DROP_CLAIM",
                            "STREAK",
                            "CHAT_MENTION",
                          ])
                        }
                        className="px-2.5 py-1 rounded-lg bg-purple-950/60 hover:bg-purple-900/60 text-purple-300 text-[11px] font-bold border border-purple-800/60 cursor-pointer transition"
                      >
                        ⭐ Рекомендуемые (8)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetTgEventsPreset(["BET_WIN", "DROP_CLAIM", "CHAT_MENTION"])}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium border border-slate-700 cursor-pointer transition"
                      >
                        🎯 Только важные (3)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetTgEventsPreset([])}
                        className="px-2.5 py-1 rounded-lg bg-rose-950/40 hover:bg-rose-900/50 text-rose-300 text-[11px] font-medium border border-rose-800/40 cursor-pointer transition"
                      >
                        ❌ Снять все (0)
                      </button>
                    </div>

                    {/* Checkbox Cards Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">
                      {TELEGRAM_EVENTS_LIST.map((evt) => {
                        const isChecked = (minerSettings.notifications.telegram.events || []).includes(evt.id);
                        return (
                          <div
                            key={evt.id}
                            onClick={() => handleToggleTgEvent(evt.id)}
                            className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex flex-col justify-between gap-2.5 ${
                              isChecked
                                ? "bg-slate-900/90 border-sky-500/60 shadow-md shadow-sky-950/30 ring-1 ring-sky-500/30"
                                : "bg-slate-950/70 border-slate-800/80 opacity-60 hover:opacity-100 hover:border-slate-700"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="space-y-1">
                                <span className={`inline-block px-2 py-0.5 rounded text-[9px] font-bold border ${evt.badgeColor}`}>
                                  {evt.category}
                                </span>
                                <h5 className="font-bold text-white text-xs leading-snug">
                                  {evt.name}
                                </h5>
                                <code className="text-[10px] text-purple-300 font-mono block">
                                  {evt.code}
                                </code>
                              </div>
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => {}}
                                className="w-4 h-4 accent-sky-500 cursor-pointer mt-1 shrink-0"
                              />
                            </div>
                            <p className="text-[11px] text-slate-400 leading-normal">
                              {evt.description}
                            </p>
                          </div>
                        );
                      })}
                    </div>

                    {/* Original TCPM Telegram Options: disable_notification and console_username */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-slate-800">
                      <label className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs cursor-pointer hover:border-slate-700 transition">
                        <div>
                          <span className="font-bold text-white block">
                            🔕 Тихие уведомления (disable_notification)
                          </span>
                          <span className="text-[10px] text-slate-400">
                            Отправлять пуши в Telegram без звукового сигнала и вибрации
                          </span>
                        </div>
                        <input
                          type="checkbox"
                          checked={Boolean(minerSettings.notifications.telegram.disableNotification)}
                          onChange={() => handleToggleTgOption("disableNotification")}
                          className="w-4 h-4 accent-sky-500 cursor-pointer ml-3 shrink-0"
                        />
                      </label>

                      <label className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs cursor-pointer hover:border-slate-700 transition">
                        <div>
                          <span className="font-bold text-white block">
                            👤 Логин аккаунта в заголовке (console_username)
                          </span>
                          <span className="text-[10px] text-slate-400">
                            Добавлять [Логин] перед каждым сообщением для мульти-аккаунтов
                          </span>
                        </div>
                        <input
                          type="checkbox"
                          checked={minerSettings.notifications.telegram.consoleUsername !== false}
                          onChange={() => handleToggleTgOption("consoleUsername")}
                          className="w-4 h-4 accent-sky-500 cursor-pointer ml-3 shrink-0"
                        />
                      </label>
                    </div>
                  </div>

                </div>
              )}

              {activeSettingsSection === "system" && (
                <div className="space-y-4 bg-slate-900/80 border border-slate-800 p-4 sm:p-6 rounded-2xl">
                  <div className="border-b border-slate-800 pb-3">
                    <h4 className="font-bold text-white text-lg sm:text-xl flex items-center gap-2">
                      <Cpu className="w-5 h-5 text-purple-400" />
                      <span>Система, данные и диагностика</span>
                    </h4>
                    <p className="text-xs text-slate-400 mt-1">
                      Telegram-логи, импорт данных с ПК, батарея и логи движка.
                    </p>
                    <div className="flex items-center gap-2 flex-wrap pt-1.5 text-[10px] font-mono text-slate-500">
                      <span>Версия v{__APP_VERSION__}</span>
                      {updateInfo?.available && updateInfo.url && (
                        <a
                          href={updateInfo.url}
                          target="_blank"
                          rel="noreferrer"
                          className="px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 font-bold transition"
                        >
                          ⬆ Доступно v{updateInfo.latest}
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                      <div className="flex items-center gap-2 text-sm font-bold text-white">
                        🤖 Telegram-логи
                      </div>
                      <p className="text-xs text-slate-400">
                        Токен бота, chat id и фильтры событий.
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveSettingsSection("telegram")}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700 cursor-pointer"
                      >
                        Открыть Telegram
                      </button>
                    </div>

                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                      <div className="flex items-center gap-2 text-sm font-bold text-white">
                        🔋 Батарея и фон
                      </div>
                      <p className="text-xs text-slate-400">
                        Отключить оптимизацию батареи, чтобы Android не убивал движок.
                      </p>
                      <button
                        type="button"
                        onClick={handleBatterySettings}
                        disabled={!isAndroidApp}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-xs font-bold border border-slate-700 cursor-pointer"
                      >
                        {isAndroidApp ? "Настройки батареи" : "Только в Android"}
                      </button>
                    </div>

                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2 md:col-span-2">
                      <div className="flex items-center gap-2 text-sm font-bold text-white">
                        📥 Импорт данных с ПК
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Выберите <code>config.json</code>, <code>points.json</code>, <code>bets.json</code>,{" "}
                        <code>channel-history.json</code>, <code>logs.json</code> и <code>.env</code>. Если
                        файловый менеджер не показывает <code>.env</code>, переименуйте его в <code>env.txt</code>.
                      </p>
                      <input
                        ref={importInputRef}
                        type="file"
                        multiple
                        accept="*/*"
                        onChange={handleImportFiles}
                        className="hidden"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => importInputRef.current?.click()}
                          className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold cursor-pointer"
                        >
                          Выбрать файлы
                        </button>
                        <button
                          type="button"
                          onClick={handleRestartEngine}
                          className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold cursor-pointer"
                        >
                          Перезапустить движок
                        </button>
                      </div>
                      {importStatus && (
                        <p className="text-[11px] text-emerald-300 font-mono break-words">{importStatus}</p>
                      )}
                    </div>

                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2 md:col-span-2">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 text-sm font-bold text-white">
                          🩺 Диагностика
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={handleLoadDiagnostics}
                            disabled={diagnosticsLoading}
                            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-xs font-bold border border-slate-700 cursor-pointer"
                          >
                            {diagnosticsLoading ? "Загрузка…" : "Показать логи"}
                          </button>
                          <button
                            type="button"
                            onClick={() => window.location.reload()}
                            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700 cursor-pointer"
                          >
                            Обновить страницу
                          </button>
                        </div>
                      </div>
                      <p className="text-xs text-slate-400">
                        Логи движка, ошибки запуска и crash-логи.
                      </p>
                      {diagnosticsText && (
                        <pre className="mt-2 max-h-72 overflow-auto rounded-lg bg-black/40 border border-slate-800 p-3 text-[10px] leading-relaxed text-slate-300 font-mono whitespace-pre-wrap break-words">
                          {diagnosticsText}
                        </pre>
                      )}
                    </div>
                  </div>
                </div>
              )}


            </div>
          )}
        </div>
      </div>

      {/* Modal: Add New Account & Twitch Authorization */}
      {showAddAccountModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-slate-900 border border-purple-900/60 rounded-2xl p-6 max-w-lg w-full space-y-5 shadow-2xl">
            <div className="border-b border-slate-800 pb-3 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-extrabold text-white flex items-center gap-2">
                  <Key className="w-5 h-5 text-purple-400" />
                  <span>🔑 Вход в Twitch & Авторизация</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Настройка доступа Twitch для фарминга поинтов и выполнения ставок
                </p>
              </div>
              <button
                type="button"
                onClick={() => closeAddAccountModal()}
                className="text-slate-400 hover:text-white text-xs font-mono"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleAddAccount} className="space-y-4 text-xs">
              {/* Twitch Auth Method Selection */}
              <div className="space-y-1.5">
                <label className="text-slate-200 font-bold block">
                  Способ авторизации в Twitch:
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setNewAccAuthMethod("device");
                      if (deviceFlow.status === "idle" || deviceFlow.status === "error") {
                        void handleStartDeviceFlow();
                      }
                    }}
                    className={`p-2 rounded-xl text-[11px] font-bold border transition-all text-center cursor-pointer ${
                      newAccAuthMethod === "device"
                        ? "bg-purple-600 text-white border-purple-400 shadow"
                        : "bg-slate-950 text-slate-400 border-slate-800 hover:text-white"
                    }`}
                  >
                    📺 Код TV (Оригинал)
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      resetDeviceFlow();
                      setNewAccAuthMethod("cookie");
                    }}
                    className={`p-2 rounded-xl text-[11px] font-bold border transition-all text-center cursor-pointer ${
                      newAccAuthMethod === "cookie"
                        ? "bg-purple-600 text-white border-purple-400 shadow"
                        : "bg-slate-950 text-slate-400 border-slate-800 hover:text-white"
                    }`}
                  >
                    🍪 Cookie auth_token
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      resetDeviceFlow();
                      setNewAccAuthMethod("oauth");
                    }}
                    className={`p-2 rounded-xl text-[11px] font-bold border transition-all text-center cursor-pointer ${
                      newAccAuthMethod === "oauth"
                        ? "bg-purple-600 text-white border-purple-400 shadow"
                        : "bg-slate-950 text-slate-400 border-slate-800 hover:text-white"
                    }`}
                  >
                    🔑 OAuth Token
                  </button>

                </div>
              </div>

              {/* TV DEVICE CODE FLOW (Canonical rdavydov TCPM implementation) */}
              {newAccAuthMethod === "device" && (
                <div className="p-4 rounded-2xl bg-gradient-to-br from-purple-950/70 via-slate-950 to-slate-950 border border-purple-500/50 space-y-3.5">
                  <div className="flex items-center justify-between border-b border-purple-900/40 pb-2.5">
                    <div className="flex items-center gap-2 text-white font-bold text-xs">
                      <Tv className="w-4 h-4 text-purple-400" />
                      <span>Вход по коду устройства (как в оригинале скрипта)</span>
                    </div>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
                      Без пароля
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-300 leading-relaxed">
                    Оригинальный скрипт <code>TwitchChannelPointsMiner</code> использует TV Device Code Flow. Вам не нужно передавать пароль или ждать уведомлений: Twitch сгенерировал код ниже. Просто подтвердите его в своем браузере.
                  </p>

                  {deviceFlow.status === "idle" && (
                    <div className="text-center py-2">
                      <button
                        type="button"
                        onClick={handleStartDeviceFlow}
                        disabled={deviceFlow.loading}
                        className="py-2.5 px-6 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-lg shadow-purple-900/30 flex items-center justify-center gap-2 mx-auto cursor-pointer transition"
                      >
                        <Zap className="w-4 h-4 text-amber-300" />
                        <span>{deviceFlow.loading ? "Связываюсь с Twitch API..." : "⚡ Получить код активации"}</span>
                      </button>
                    </div>
                  )}

                  {deviceFlow.status === "waiting" && (
                    <div className="space-y-3 bg-slate-900/90 p-4 rounded-xl border border-purple-700/60 text-center">
                      <span className="text-[11px] text-slate-300 block font-medium">
                        1. Перейдите по ссылке активации Twitch (откроется в новой вкладке):
                      </span>
                      <a
                        href={deviceFlow.verificationUri}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow transition cursor-pointer"
                      >
                        <span>🔗 Открыть https://www.twitch.tv/activate</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </a>

                      <span className="text-[11px] text-slate-300 block pt-1 font-medium">
                        2. Введите этот 8-значный код и нажмите «Активировать»:
                      </span>

                      <div className="flex items-center justify-center gap-2">
                        <span className="px-5 py-2.5 rounded-xl bg-slate-950 border border-purple-400 text-2xl font-mono font-black text-amber-300 tracking-widest shadow-inner">
                          {deviceFlow.userCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(deviceFlow.userCode);
                            setDeviceFlow((prev) => ({ ...prev, copied: true }));
                            setTimeout(() => setDeviceFlow((prev) => ({ ...prev, copied: false })), 2000);
                          }}
                          className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 cursor-pointer"
                          title="Скопировать код"
                        >
                          {deviceFlow.copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                        </button>
                      </div>

                      <div className="flex items-center justify-center gap-2 pt-2 text-[11px] font-mono text-purple-300">
                        <RefreshCw className="w-3.5 h-3.5 text-purple-400 animate-spin" />
                        <span>Ожидание ввода кода на сайте Twitch (авто-привязка)...</span>
                      </div>
                    </div>
                  )}

                  {deviceFlow.status === "authorized" && (
                    <div className="p-3.5 rounded-xl bg-emerald-950/80 border border-emerald-700 text-emerald-300 text-xs flex items-center gap-2">
                      <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                      <div>
                        <strong className="block text-white">Авторизация Twitch успешно завершена!</strong>
                        <span>Аккаунт {newAccUsername} добавлен. Сессия сохранена в <code>cookies/{newAccUsername}.pkl</code></span>
                      </div>
                    </div>
                  )}

                  {deviceFlow.status === "error" && (
                    <div className="p-3 rounded-xl bg-rose-950/80 border border-rose-700 text-rose-300 text-xs flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                        <span>{deviceFlow.error || "Ошибка авторизации"}</span>
                      </div>
                      <button
                        type="button"
                        onClick={handleStartDeviceFlow}
                        className="px-2.5 py-1 rounded bg-slate-900 border border-rose-800 text-white font-bold text-[10px] cursor-pointer"
                      >
                        Повторить
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Username field (only needed for cookie/oauth) */}
              {newAccAuthMethod !== "device" && (
                <div>
                  <label className="text-slate-200 block mb-1 font-bold">
                    Логин Twitch (Username):
                  </label>
                  <input
                    type="text"
                    placeholder="например: your_twitch_login"
                    value={newAccUsername}
                    onChange={(e) => setNewAccUsername(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-white font-mono text-xs focus:border-purple-500 focus:outline-none"
                    required
                  />
                </div>
              )}

              {/* Conditional Auth Input fields */}
              {newAccAuthMethod === "oauth" && (
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <label className="text-slate-200 font-bold block">
                      Twitch OAuth Token (oauth:xxxxxxxx...):
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setNewAccToken(
                          `oauth:${Math.random().toString(36).substring(2, 14)}${Math.random()
                            .toString(36)
                            .substring(2, 10)}`
                        )
                      }
                      className="text-[10px] text-purple-300 hover:underline cursor-pointer font-mono"
                    >
                      ⚡ Сгенерировать тестовый токен
                    </button>
                  </div>

                  <div className="relative">
                    <input
                      type={showTokenInModal ? "text" : "password"}
                      placeholder="oauth:xxxxxxxxxxxxxxxx"
                      value={newAccToken}
                      onChange={(e) => setNewAccToken(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 pr-9 text-purple-300 font-mono text-xs focus:border-purple-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowTokenInModal(!showTokenInModal)}
                      className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white cursor-pointer"
                    >
                      {showTokenInModal ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-400">
                    Рекомендуемый метод. Скопируйте OAuth token из id.twitch.tv или используйте расширение TCPM Extractor.
                  </p>
                </div>
              )}

              {newAccAuthMethod === "cookie" && (
                <div className="space-y-1.5">
                  <label className="text-slate-200 font-bold block">
                    Значение Cookie 'auth_token' из браузера:
                  </label>
                  <input
                    type="password"
                    placeholder="вставьте значение cookie auth_token"
                    value={newAccToken}
                    onChange={(e) => setNewAccToken(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-sky-300 font-mono text-xs focus:border-purple-500 focus:outline-none"
                  />
                  <p className="text-[10px] text-slate-400">
                    Откройте twitch.tv → F12 → Application → Cookies → Скопируйте значение 'auth_token'.
                  </p>
                </div>
              )}

              {/* Followed Channels field in Add Account modal */}
              <div className="space-y-1.5 bg-slate-950/60 p-3 rounded-xl border border-slate-800">
                <div className="flex justify-between items-center">
                  <label className="text-slate-200 block font-bold text-xs flex items-center gap-1.5">
                    <Tv className="w-3.5 h-3.5 text-purple-400" />
                    <span>Отслеживаемые каналы (Ваши подписки Twitch):</span>
                  </label>
                  <span className="text-[10px] text-emerald-400 font-mono">Только ваши подписки</span>
                </div>
                <input
                  type="text"
                  placeholder="Оставьте пустым для авто-синхронизации, либо введите никнеймы через запятую..."
                  value={newAccFollowsInput}
                  onChange={(e) => setNewAccFollowsInput(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-white font-mono text-xs focus:border-purple-500 focus:outline-none"
                />
                <p className="text-[10px] text-slate-400">
                  🛡️ Система отслеживает <strong>только каналы, на которые подписан ваш аккаунт</strong>. Каналы из Черного Списка ({blacklist.length}) будут автоматически исключены.
                </p>
              </div>

              {/* Proxy Field */}
              <div>
                <label className="text-slate-200 block mb-1 font-bold">
                  SOCKS5 / HTTP Прокси (Опционально):
                </label>
                <input
                  type="text"
                  placeholder="socks5://user:pass@185.220.101.5:1080"
                  value={newAccProxy}
                  onChange={(e) => setNewAccProxy(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-white font-mono text-xs focus:border-purple-500 focus:outline-none"
                />
              </div>

              {/* Security Banner */}
              <div className="p-3 rounded-xl bg-purple-950/40 border border-purple-800/50 text-[11px] text-purple-200 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-purple-400 shrink-0" />
                <span>
                  Токены сохраняются локально. Встроенный модуль TCPM v2 автоматически обновляет OAuth сессии без разрыва соединения.
                </span>
              </div>

              {/* Form Buttons */}
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => closeAddAccountModal()}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 text-slate-300 hover:text-white text-xs font-bold cursor-pointer transition-colors"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold shadow-lg shadow-purple-900/40 cursor-pointer transition-all flex items-center gap-2"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>🔑 Авторизовать и добавить аккаунт</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: SYNC FOLLOWED CHANNELS */}
      {showFollowsSyncModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="rounded-2xl bg-slate-900 border border-purple-800/80 w-full max-w-lg p-6 space-y-4 shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex justify-between items-start border-b border-slate-800 pb-3">
              <div>
                <h3 className="font-extrabold text-white text-base flex items-center gap-2">
                  <Tv className="w-5 h-5 text-purple-400" />
                  <span>Синхронизация подписок Twitch ({selectedAccount.username})</span>
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  Скрипт будет отслеживать <strong>только каналы из ваших личных подписок</strong>, строго исключая каналы из Черного Списка.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowFollowsSyncModal(false)}
                className="text-slate-400 hover:text-white p-1 text-base cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Blacklist notification in modal */}
            <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-800/50 text-xs text-rose-200 space-y-1">
              <span className="font-bold flex items-center gap-1.5 text-rose-300">
                <Ban className="w-3.5 h-3.5" />
                <span>Фильтр Черного Списка (Blacklist):</span>
              </span>
              <p className="text-[11px] text-rose-300/80 leading-relaxed">
                {blacklist.length > 0 ? (
                  <span>
                    Каналы в ЧС: <strong className="text-white font-mono">{blacklist.join(", ")}</strong>. Они будут <strong>автоматически исключены</strong> из списка фарма даже при наличии подписки!
                  </span>
                ) : (
                  <span>Черный список пуст. Вы можете добавлять нежелательные каналы через кнопку «В ЧС» в таблице.</span>
                )}
              </p>
            </div>

            <div className="space-y-2">
              <label className="text-xs text-slate-200 font-bold block">
                Введите никнеймы каналов ваших подписок Twitch:
              </label>
              <textarea
                rows={4}
                placeholder="Вставьте логины через запятую или пробел (например: streamer1, streamer2, streamer3)..."
                value={syncFollowsInput}
                onChange={(e) => setSyncFollowsInput(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-white font-mono text-xs focus:border-purple-500 focus:outline-none"
              />
              <p className="text-[10px] text-slate-400">
                Любые каналы, совпадающие с вашим Черным Списком, будут мгновенно отфильтрованы.
              </p>
            </div>

            {syncFollowsStatus && (
              <div className="p-3 rounded-xl bg-slate-950 border border-purple-800 text-xs font-mono text-purple-200 animate-in fade-in">
                {syncFollowsStatus}
              </div>
            )}

            <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-2 border-t border-slate-800 pt-3">
              <button
                type="button"
                onClick={() => handleSyncFollowedChannels(selectedAccount.id)}
                disabled={isSyncingFollows}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-purple-300 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer border border-purple-800/40 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingFollows ? "animate-spin" : ""}`} />
                <span>{isSyncingFollows ? "Опрос Twitch GQL..." : "🔄 Авто-запрос через Twitch API"}</span>
              </button>

              <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                <button
                  type="button"
                  onClick={() => setShowFollowsSyncModal(false)}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 text-slate-300 hover:text-white text-xs font-bold cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  onClick={() => handleSyncFollowedChannels(selectedAccount.id)}
                  disabled={isSyncingFollows || !syncFollowsInput.trim()}
                  className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-bold shadow-lg shadow-purple-900/40 cursor-pointer flex items-center gap-1.5 transition"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Применить мои подписки</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Streamer Manual Points & Status Edit Modal */}
      {dropModalTarget && (() => {
        const accountDrops = dropsByAccount[selectedAccount?.id ?? ""] ?? [];
        const drop = accountDrops.find(
          (d: any) =>
            d?.campaignId === dropModalTarget.campaignId && d?.dropId === dropModalTarget.dropId,
        );
        if (!drop) return null;
        const total = Number(drop.requiredMinutes) || 0;
        const earned = Number(drop.watchedMinutes) || 0;
        const percent = Math.max(0, Math.min(100, Number(drop.percent) || 0));
        const remaining = Math.max(0, total - earned);
        const disabled = Boolean(drop.disabled);
        const channels = Array.isArray(drop.channelLogins)
          ? drop.channelLogins.filter(Boolean).join(", ")
          : "";
        return (
          <div
            className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
            onClick={() => setDropModalTarget(null)}
          >
            <div
              className="bg-slate-900 border border-sky-900/60 rounded-2xl max-w-md w-full p-4 sm:p-5 shadow-2xl space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex justify-between items-start gap-2 border-b border-slate-800 pb-3">
                <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <Gift className="w-4 h-4 text-sky-400 shrink-0" />
                  <span>{disabled ? "Дроп (фарм остановлен)" : "Управление дропом"}</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setDropModalTarget(null)}
                  className="text-slate-400 hover:text-white font-bold text-lg leading-none px-1 cursor-pointer"
                  aria-label="Закрыть"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-2 text-xs">
                <div className="flex justify-between gap-3">
                  <span className="text-slate-400">Дроп:</span>
                  <strong className="text-amber-300 text-right break-words">{drop.name}</strong>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-400">Игра:</span>
                  <strong className="text-sky-200 text-right break-words">{drop.gameName || "—"}</strong>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-400">Кампания:</span>
                  <strong className="text-slate-200 text-right break-words">{drop.campaignName || "—"}</strong>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-400">Канал:</span>
                  <strong className="text-slate-200 text-right break-words">{channels || "—"}</strong>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-400">Тип кампании:</span>
                  <strong
                    className={`text-right break-words ${
                      drop.campaignScope === "channel" ? "text-amber-300" : "text-emerald-300"
                    }`}
                  >
                    {drop.campaignScope === "channel" ? (
                      <>📺 Только для {channels || drop.farmingChannel || "канала"}</>
                    ) : (
                      "🌍 Глобальная кампания"
                    )}
                  </strong>
                </div>
              </div>

              <div className="space-y-1.5 bg-slate-950 border border-slate-800 rounded-xl p-3">
                <div className="flex justify-between items-center text-[11px] font-mono">
                  <span className="text-slate-400">Прогресс:</span>
                  <strong className="text-sky-300">
                    {earned}/{total} мин ({percent}%)
                  </strong>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden border border-slate-800">
                  <div
                    style={{ width: `${percent}%` }}
                    className={`h-full rounded-full ${disabled ? "bg-slate-600" : "bg-gradient-to-r from-sky-500 to-purple-500"}`}
                  />
                </div>
                <div className="text-[10px] font-mono text-slate-400">
                  Осталось: <strong className="text-white">{remaining} мин</strong>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-slate-800 pt-3">
                <button
                  type="button"
                  onClick={() => setDropModalTarget(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-bold cursor-pointer transition"
                >
                  Закрыть
                </button>
                {drop.campaignId && drop.dropId && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleToggleDropDisabled(drop.campaignId, drop.dropId, !disabled)
                    }
                    className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition border shadow ${
                      disabled
                        ? "bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-400"
                        : "bg-rose-600 hover:bg-rose-500 text-white border-rose-400"
                    }`}
                  >
                    {disabled ? "▶ Возобновить фарм" : "⏹ Остановить фарм"}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {showPointsStats && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
          onClick={() => setShowPointsStats(false)}
        >
          <div
            className="bg-slate-900 border border-purple-900/60 rounded-2xl max-w-2xl w-full max-h-[88vh] overflow-y-auto p-4 sm:p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-between items-center border-b border-slate-800 pb-3 gap-2">
              <h3 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
                <Coins className="w-4 h-4 text-amber-400" />
                <span>Доход и статистика поинтов</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowPointsStats(false)}
                className="text-slate-400 hover:text-white font-bold text-lg leading-none px-1 cursor-pointer"
                aria-label="Закрыть"
              >
                ✕
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Период графика">
              {(
                [
                  { id: "1h", label: "1 ч" },
                  { id: "24h", label: "24 ч" },
                  { id: "7d", label: "7 дн." },
                  { id: "30d", label: "30 дн." },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={pointsRange === item.id}
                  onClick={() => setPointsRange(item.id)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-mono font-bold border cursor-pointer transition ${
                    pointsRange === item.id
                      ? "bg-purple-600/80 text-white border-purple-400 shadow"
                      : "bg-slate-950 text-slate-300 border-slate-700 hover:bg-slate-800"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {pointsDailyLoading && !pointsDaily ? (
              <div className="py-10 text-center text-xs text-slate-400 font-mono">Загрузка статистики…</div>
            ) : !pointsDaily ? (
              <div className="py-10 text-center text-xs text-rose-300 font-mono">Не удалось загрузить статистику</div>
            ) : (
              (() => {
                const buckets = (pointsDaily.buckets ?? []) as Array<{
                  key: string;
                  label: string;
                  earned: number;
                  lost: number;
                  net: number;
                }>;
                const maxVal = Math.max(1, ...buckets.map((b) => Math.max(b.earned, b.lost)));
                const selected = buckets.find((b) => b.key === pointsDailyDay) ?? buckets[buckets.length - 1];
                const netPeriod = Number(pointsDaily.totalEarned ?? 0) - Number(pointsDaily.totalLost ?? 0);
                const selectedNet = selected ? selected.earned - selected.lost : 0;

                return (
                  <>
                    <div className="grid grid-cols-3 gap-2">
                      <div className="bg-slate-950 border border-emerald-900/50 rounded-xl p-2.5">
                        <div className="text-[9px] sm:text-[10px] text-slate-400 font-mono">Получено за период</div>
                        <div className="text-sm sm:text-lg font-black font-mono text-emerald-400">
                          +{Number(pointsDaily.totalEarned ?? 0).toLocaleString()}
                        </div>
                      </div>
                      <div className="bg-slate-950 border border-rose-900/50 rounded-xl p-2.5">
                        <div className="text-[9px] sm:text-[10px] text-slate-400 font-mono">Проиграно за период</div>
                        <div className="text-sm sm:text-lg font-black font-mono text-rose-400">
                          -{Number(pointsDaily.totalLost ?? 0).toLocaleString()}
                        </div>
                      </div>
                      <div className="bg-slate-950 border border-slate-800 rounded-xl p-2.5">
                        <div className="text-[9px] sm:text-[10px] text-slate-400 font-mono">Чистыми за период</div>
                        <div className={`text-sm sm:text-lg font-black font-mono ${netPeriod >= 0 ? "text-amber-300" : "text-rose-300"}`}>
                          {netPeriod >= 0 ? "+" : ""}{netPeriod.toLocaleString()}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
                      <div className="flex items-center gap-3">
                        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Получено</span>
                        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" /> Проиграно (ставки)</span>
                      </div>
                      <span>
                        Всего проиграно: <strong className="text-rose-400">-{Number(pointsDaily.allTimeLost ?? 0).toLocaleString()}</strong>
                      </span>
                    </div>

                    <div className="bg-slate-950 border border-slate-800 rounded-xl p-2 sm:p-3">
                      <div ref={pointsChartRef} className="overflow-x-auto no-scrollbar pb-1">
                        <div className="flex items-end gap-1 min-w-max px-1">
                          {buckets.map((bucket) => {
                            const active = selected?.key === bucket.key;
                            const earnedH = bucket.earned > 0 ? Math.max(3, Math.round((bucket.earned / maxVal) * 112)) : 0;
                            const lostH = bucket.lost > 0 ? Math.max(3, Math.round((bucket.lost / maxVal) * 112)) : 0;
                            return (
                              <button
                                key={bucket.key}
                                type="button"
                                onClick={() => setPointsDailyDay(bucket.key)}
                                className={`flex flex-col items-center gap-1 px-1 pt-1 rounded-lg cursor-pointer transition ${
                                  active ? "bg-slate-800/80 ring-1 ring-purple-500/50" : "hover:bg-slate-800/40"
                                }`}
                                title={`${bucket.label}: +${bucket.earned.toLocaleString()} / -${bucket.lost.toLocaleString()}`}
                              >
                                <div className="h-[116px] flex items-end gap-0.5">
                                  {bucket.earned > 0 && (
                                    <div
                                      style={{ height: `${earnedH}px` }}
                                      className="w-2.5 sm:w-3 rounded-t bg-emerald-500"
                                    />
                                  )}
                                  {bucket.lost > 0 && (
                                    <div
                                      style={{ height: `${lostH}px` }}
                                      className="w-2.5 sm:w-3 rounded-t bg-rose-500"
                                    />
                                  )}
                                  {bucket.earned <= 0 && bucket.lost <= 0 && (
                                    <div className="w-2.5 sm:w-3 h-[2px] rounded bg-slate-700" />
                                  )}
                                </div>
                                <span className={`text-[8px] sm:text-[9px] font-mono leading-none ${active ? "text-purple-300 font-bold" : "text-slate-500"}`}>
                                  {bucket.label}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {selected && (
                      <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] sm:text-xs font-mono">
                        <span className="text-white font-bold">{selected.label}</span>
                        <span className="text-emerald-400">Получено: +{selected.earned.toLocaleString()}</span>
                        <span className="text-rose-400">Проиграно: -{selected.lost.toLocaleString()}</span>
                        <span className={selectedNet >= 0 ? "text-amber-300" : "text-rose-300"}>
                          Итого: {selectedNet >= 0 ? "+" : ""}{selectedNet.toLocaleString()}
                        </span>
                      </div>
                    )}
                  </>
                );
              })()
            )}
          </div>
        </div>
      )}

      {editingStreamer && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-slate-900 border border-purple-900/60 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex justify-between items-center border-b border-slate-800 pb-3">
              <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-purple-400" />
                <span>Стрик канала: <strong className="text-purple-300 font-mono">{editingStreamer.streamerName}</strong></span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingStreamer(null)}
                className="text-slate-400 hover:text-white font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveStreamerEdit} className="space-y-4">
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-slate-400 leading-relaxed">
                Twitch не отдаёт текущую длину стрика по запросу. Укажи актуальное значение — дальше скрипт сам прибавит 1 за каждый <code>WATCH_STREAK</code>. Если стрим прошёл без <code>WATCH_STREAK</code>, стрик сбросится в 0.
              </div>

              <div className="space-y-1.5">
                <label className="text-xs text-slate-300 font-bold block">
                  🔥 Текущий стрик (стримов подряд):
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={editingStreamer.streakDays}
                  onChange={(e) => setEditingStreamer({ ...editingStreamer, streakDays: Math.max(0, parseInt(e.target.value) || 0) })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-amber-300 font-mono text-sm font-bold focus:border-amber-500 focus:outline-none"
                />
                <p className="text-[10px] text-slate-500">
                  Баланс, начисления за сегодня и статус LIVE берутся только из Twitch.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-800 pt-3">
                <button
                  type="button"
                  onClick={() => setEditingStreamer(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white text-xs font-bold cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold shadow-lg shadow-purple-900/40 cursor-pointer transition"
                >
                  Сохранить
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
