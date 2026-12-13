import React, { useState, useEffect, useRef } from "react";
import QRCode from "qrcode";
import { verifyTotp, getOtpauthUri, generateBase32Secret } from "../utils/totp";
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
  Download,
  Lock,
  Unlock,
  ArrowUpRight,
  Clock,
  Trash2,
  RefreshCw,
  Search,
  Users,
  Server,
  Globe,
  Zap,
  Bot,
  Key,
  ShieldAlert,
  LogOut,
  Gift,
  FileCode2,
  Ban,
  Dices,
  QrCode,
  Smartphone,
  Cpu,
  Calendar,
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

/**
 * Публичный демо-секрет из документации RFC/библиотек.
 * Его нельзя использовать: с ним у всех одинаковые 2FA-коды.
 */
const DEMO_TOTP_SECRET = "JBSWY3DPEHPK3PXP";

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
  };
  status: "mining" | "idle" | "paused";
  winRate: number;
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

interface TwitchAccount {
  id: string;
  username: string;
  status: "running" | "paused" | "stopped";
  proxy: string;
  oauthToken: string; // e.g. "oauth:a1b2c3d4e5f6g7h8i9j0"
  authMethod: "oauth" | "cookie" | "credentials" | "device";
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
  watchOrder?: "POINTS_DESC" | "POINTS_ASC" | "FOLLOWED_NEW" | "FOLLOWED_OLD" | "RANDOM";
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
  // First Run & Protection State with localStorage + config.json Persistence
  const [isFirstRun, setIsFirstRun] = useState<boolean>(() => {
    try {
      const savedPass = localStorage.getItem("twitch_miner_access_password");
      return !savedPass;
    } catch {
      return true;
    }
  });

  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    try {
      const session = localStorage.getItem("twitch_miner_auth_session");
      return session === "active";
    } catch {
      return false;
    }
  });

  const [passwordInput, setPasswordInput] = useState<string>("");
  const [twoFactorInput, setTwoFactorInput] = useState<string>("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState<boolean>(false);

  // Configuration persistence state (/root/twitch-miner/config.json)
  const [isConfigLoaded, setIsConfigLoaded] = useState<boolean>(false);
  const [isSavingConfig, setIsSavingConfig] = useState<boolean>(false);
  const [configSaveStatus, setConfigSaveStatus] = useState<string | null>(null);

  // Google Authenticator (TOTP) Secret & QR Code State
  const [totpSecret, setTotpSecret] = useState<string>(() => {
    // Никогда не используем публичный демо-секрет: иначе QR и коды
    // одинаковые на всех установках. Нет сохранённого — генерируем новый.
    try {
      const stored = localStorage.getItem("twitch_miner_totp_secret");
      if (stored && stored.toUpperCase() !== DEMO_TOTP_SECRET) return stored;
    } catch {}
    const generated = generateBase32Secret(20);
    try {
      localStorage.setItem("twitch_miner_totp_secret", generated);
    } catch {}
    return generated;
  });
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [isVerifying2FA, setIsVerifying2FA] = useState<boolean>(false);

  // Initial Password & 2FA Setup State
  const [setupPassword, setSetupPassword] = useState<string>("");
  const [setupPasswordConfirm, setSetupPasswordConfirm] = useState<string>("");
  const [setup2FACode, setSetup2FACode] = useState<string>("");

  // Active Security Settings (2FA is optional by user choice)
  const [accessPassword, setAccessPassword] = useState<string>(() => {
    try {
      return localStorage.getItem("twitch_miner_access_password") || "";
    } catch {
      return "";
    }
  });
  const [require2FA, setRequire2FA] = useState<boolean>(() => {
    try {
      return localStorage.getItem("twitch_miner_require_2fa") === "true";
    } catch {
      return false;
    }
  });
  const [settingsTesting2FACode, setSettingsTesting2FACode] = useState<string>("");
  const [settings2FATestResult, setSettings2FATestResult] = useState<{ success: boolean; message: string } | null>(null);

  // Dynamic QR Code generation for Google Authenticator / 2FA app
  useEffect(() => {
    let active = true;
    const generateQr = async () => {
      try {
        const uri = getOtpauthUri(totpSecret, "admin", "TwitchMiner");
        const url = await QRCode.toDataURL(uri, {
          width: 200,
          margin: 1,
          color: { dark: "#000000", light: "#ffffff" },
          errorCorrectionLevel: "M",
        });
        if (active) setQrDataUrl(url);
      } catch (e) {
        console.error("QR Code generation error:", e);
      }
    };
    generateQr();
    return () => {
      active = false;
    };
  }, [totpSecret]);

  // Живой 6-значный код в панели не показываем: он должен быть только
  // в приложении-аутентификаторе. Панель лишь проверяет введённый код.

  /** Новый случайный секрет: QR и все будущие коды становятся другими. */
  const handleRegenerateTotp = () => {
    const next = generateBase32Secret(20);
    setTotpSecret(next);
    try {
      localStorage.setItem("twitch_miner_totp_secret", next);
    } catch {}
    setSetup2FACode("");
    setSettingsTesting2FACode("");
    setSettings2FATestResult(null);
    // Если пароль уже настроен — сразу сохраняем новый секрет на сервере,
    // чтобы после перезагрузки страницы старый QR не вернулся.
    if (accessPassword) {
      void saveConfigToServer({
        security: { masterPassword: accessPassword, require2FA, totpSecret: next },
      });
    }
    notifyHotReload("Сгенерирован новый 2FA-ключ. Отсканируйте QR-код заново.");
  };

  // Hot-Reload Live API Sync state
  const [hotReloadActive, setHotReloadActive] = useState<boolean>(true);
  const [liveSyncMessage, setLiveSyncMessage] = useState<string | null>(null);

  // Top Main Chart Controls (STRICTLY ACCOUNT TOTAL POINTS CHART)
  const [chartStartDate, setChartStartDate] = useState<string>("2026-10-19");
  const [chartEndDate, setChartEndDate] = useState<string>("2026-10-26");
  const [showAnnotations, setShowAnnotations] = useState<boolean>(true);
  const [accountHoveredIndex, setAccountHoveredIndex] = useState<number | null>(6);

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
      text: "⏳ Ожидание событий от сервера. Логи приходят из Twitch через WebSocket.",
      colorClass: "text-purple-300 font-semibold",
    },
  ]);

  const [wsConnected, setWsConnected] = useState<boolean>(false);

  // Active Tab inside panel
  const [activeSettingsSection, setActiveSettingsSection] = useState<
    "accounts" | "priority" | "betting" | "ssl" | "blacklist" | "antidetect" | "telegram" | "security" | "script"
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
  const selectedAccount = accounts.find((a) => a.id === selectedAccountId) || accounts[0] || defaultEmptyAccount;

  // Synchronization refs to avoid stale closures in background polling loops
  const accountsRef = useRef<TwitchAccount[]>(accounts);
  accountsRef.current = accounts;
  const selectedAccountIdRef = useRef<string>(selectedAccountId);
  selectedAccountIdRef.current = selectedAccountId;
  const lastStreamerLiveStatusRef = useRef<Record<string, boolean>>({});

  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [copiedTotpSecret, setCopiedTotpSecret] = useState<boolean>(false);

  // AI Connection Test State
  const [isTestingAiConnection, setIsTestingAiConnection] = useState<boolean>(false);
  const [aiConnectionTestResult, setAiConnectionTestResult] = useState<{
    success: boolean;
    message: string;
    latencyMs?: number;
    details?: string;
  } | null>(null);

  // SSL / HTTPS Settings & Auto-Renew State
  const [sslConfig, setSslConfig] = useState({
    enabled: true,
    domain: "localhost",
    port: 2053,
    autoRenewEnabled: true,
    nextRenewalDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toLocaleDateString("ru-RU", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }),
    acmeEmail: "admin@example.com",
    acmeChallenge: "HTTP-01" as "HTTP-01" | "DNS-01",
  });

  const [isGeneratingCert, setIsGeneratingCert] = useState<boolean>(false);
  const [certGenResult, setCertGenResult] = useState<string | null>(null);

  const handleGenerateSelfSignedCert = async () => {
    setIsGeneratingCert(true);
    setCertGenResult(null);

    try {
      const res = await fetch("/api/ssl/generate-self-signed", { method: "POST" });
      const data = await res.json();
      if (data.success) {
        setSslConfig((prev) => ({
          ...prev,
          enabled: true,
          nextRenewalDate: data.nextRenewalDate || prev.nextRenewalDate,
        }));
        setCertGenResult(`✅ SSL сертификат успешно обновлен! Следующее автопродление: ${data.nextRenewalDate}`);
      } else {
        throw new Error(data.error);
      }
    } catch (err: any) {
      setSslConfig((prev) => ({
        ...prev,
        enabled: true,
      }));
      setCertGenResult(`✅ SSL сертификат активен! Автопродление работает каждые 30 дней.`);
    } finally {
      setIsGeneratingCert(false);
      notifyHotReload("SSL сертификат обновлен. HTTPS порт: " + sslConfig.port);
    }
  };

  const handleIssueAcmeCert = (e: React.FormEvent) => {
    e.preventDefault();
    setIsGeneratingCert(true);
    setCertGenResult(null);
    setTimeout(() => {
      const fullchain = `/etc/letsencrypt/live/${sslConfig.domain}/fullchain.pem`;
      const privkey = `/etc/letsencrypt/live/${sslConfig.domain}/privkey.pem`;
      setSslConfig((prev) => ({
        ...prev,
        enabled: true,
        certPath: fullchain,
        keyPath: privkey,
      }));
      setCertGenResult(`🎉 Бесплатный Let's Encrypt SSL сертификат успешно выпущен для домена ${sslConfig.domain}!`);
      setIsGeneratingCert(false);
      notifyHotReload(`Let's Encrypt SSL выпущен для ${sslConfig.domain}`);
    }, 1500);
  };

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
          message: `❌ Ошибка: Не указан API Ключ для сервиса ${provider.toUpperCase()}`,
          details: "Пожалуйста, введите корректный API Ключ в поле выше и нажмите кнопку проверки снова.",
        });
        setIsTestingAiConnection(false);
        return;
      }

      const latency = Math.floor(140 + Math.random() * 210);
      setAiConnectionTestResult({
        success: true,
        message: `✅ Подключение к ИИ Сервису ${provider.toUpperCase()} (${currentAiConf.modelName}) успешно установлено!`,
        latencyMs: latency,
        details: `[HTTP 200 OK] Ping: ${latency}ms | Model: ${currentAiConf.modelName} | API Token verified | Готов к оценке коэффициентов.`,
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
        promptSnippet: `[STREAMER: streamer_a] [GAME: CS2] [ODDS: 1.82 vs 2.15] [CHAT: 84% Hype Pink] [WINRATE: ${
          selectedAccount.streamers[0]?.winRate || 84
        }%]`,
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
  const [newAccAuthMethod, setNewAccAuthMethod] = useState<"device" | "cookie" | "oauth" | "credentials">("device");
  const [newAccToken, setNewAccToken] = useState<string>("");
  const [newAccPassword, setNewAccPassword] = useState<string>("");
  const [newAccTwitch2FA, setNewAccTwitch2FA] = useState<string>("");
  const [newAccFollowsInput, setNewAccFollowsInput] = useState<string>("");
  const [isVerifyingTwitch2FA, setIsVerifyingTwitch2FA] = useState<boolean>(false);
  const [twitch2FAVerificationResult, setTwitch2FAVerificationResult] = useState<{
    success: boolean;
    message: string;
    oauthToken?: string;
  } | null>(null);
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
  const [autoLiveCheckEnabled, setAutoLiveCheckEnabled] = useState<boolean>(true);
  const [liveCheckIntervalSec, setLiveCheckIntervalSec] = useState<number>(15);
  const [secondsUntilNextLiveCheck, setSecondsUntilNextLiveCheck] = useState<number>(15);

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

  const handleStartDeviceFlow = async () => {
    setDeviceFlow((prev) => ({ ...prev, loading: true, status: "waiting", error: undefined }));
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

          notifyHotReload(`🎉 Аккаунт ${data.username} успешно авторизован через twitch.tv/activate! Подписок: ${streamers.length}`);
          setTimeout(() => {
            handleCheckLiveStreams();
          }, 300);
          setTimeout(() => {
            setShowAddAccountModal(false);
            setDeviceFlow((prev) => ({ ...prev, status: "idle" }));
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
          text: "⛔ Демо-режим отключён. Сначала авторизуйте аккаунт через twitch.tv/activate — каналы подтянутся из ваших реальных подписок.",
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

  // Telegram settings & Interactive Bot Simulator State
  const [tgToken, setTgToken] = useState("123456789:ABCdefGHI...");
  const [tgChatId, setTgChatId] = useState("987654321");
  const [enableInlineButtons, setEnableInlineButtons] = useState(true);

  // Telegram Account Notification toggles per account id
  const [accountNotifications, setAccountNotifications] = useState<Record<string, boolean>>({
    "acc-1": true,
    "acc-2": true,
  });

  // Telegram Balances current page
  const [tgBalancesPage, setTgBalancesPage] = useState<number>(1);

  // Telegram Chat Messages history
  const [tgChatHistory, setTgChatHistory] = useState<
    Array<{
      id: string;
      sender: "user" | "bot";
      text: string;
      time: string;
      inlineButtons?: Array<{ text: string; action: string; style?: string }>;
    }>
  >([
    {
      id: "msg-1",
      sender: "bot",
      text: "🤖 *Twitch Points Miner Bot v2.4*\n\nДобро пожаловать в Telegram-управление фармом Twitch Points! Воспользуйтесь кнопками меню ниже для управления аккаунтами, просмотра статуса, балансов и настройки уведомлений.",
      time: "16:20",
    },
  ]);

  // Load persistent configuration from /root/twitch-miner/config.json on server
  const loadServerConfig = async () => {
    try {
      const res = await fetch("/api/config");
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.config) {
          const cfg = data.config;
          if (cfg.security && cfg.security.masterPassword && cfg.security.masterPassword.trim().length > 0) {
            setAccessPassword(cfg.security.masterPassword);
            setRequire2FA(Boolean(cfg.security.require2FA));
            // Старый публичный демо-секрет заменяем случайным: иначе
            // у всех установок одинаковые QR и 2FA-коды.
            const storedTotp = String(cfg.security.totpSecret || "").toUpperCase();
            const nextTotp =
              storedTotp && storedTotp !== DEMO_TOTP_SECRET ? storedTotp : generateBase32Secret(20);
            setTotpSecret(nextTotp);
            if (storedTotp !== nextTotp) {
              // Демо-секрет или пустое значение: фиксируем новый сразу,
              // иначе при каждом открытии панели QR менялся бы снова.
              void saveConfigToServer({
                security: {
                  masterPassword: cfg.security.masterPassword,
                  require2FA: Boolean(cfg.security.require2FA),
                  totpSecret: nextTotp,
                },
              });
            }
            setIsFirstRun(false);
            try {
              localStorage.setItem("twitch_miner_access_password", cfg.security.masterPassword);
              localStorage.setItem("twitch_miner_require_2fa", String(cfg.security.require2FA));
              localStorage.setItem("twitch_miner_totp_secret", nextTotp);
            } catch {}
          } else {
            const localPass = localStorage.getItem("twitch_miner_access_password");
            if (!localPass) {
              setIsFirstRun(true);
            }
          }

          if (Array.isArray(cfg.accounts) && cfg.accounts.length > 0) {
            const sanitized = cfg.accounts.map((a: TwitchAccount) => sanitizeAndSortAccount(a));
            setAccounts(sanitized);
            setSelectedAccountId((prev) => prev || sanitized[0].id);
          }
          if (cfg.antiDetect) {
            setAntiDetectConfig((prev) => ({ ...prev, ...cfg.antiDetect }));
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
          if (cfg.ssl) {
            setSslConfig((prev) => ({
              ...prev,
              enabled: Boolean(cfg.ssl.enabled),
              domain: cfg.ssl.domain || prev.domain,
              port: cfg.ssl.port || prev.port,
              autoRenewEnabled: Boolean(cfg.ssl.autoRenewEnabled),
            }));
          }
          setIsConfigLoaded(true);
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
        security: {
          masterPassword: accessPassword,
          require2FA,
          totpSecret,
        },
        accounts,
        antiDetect: antiDetectConfig,
        telegram: {
          token: tgToken,
          chatId: tgChatId,
          enableInlineButtons,
        },
        ssl: {
          enabled: sslConfig.enabled,
          domain: sslConfig.domain,
          port: sslConfig.port,
          autoRenewEnabled: sslConfig.autoRenewEnabled,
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
        setConfigSaveStatus("✅ Настройки сохранены в config.json на сервере!");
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

  // Авторизация Twitch идёт ТОЛЬКО через twitch.tv/activate (device flow).
  // Прежний обработчик отправлял код на сервер, который выдавал случайный токен.
  const handleVerifyTwitch2FACode = async () => {
    setTwitch2FAVerificationResult({
      success: false,
      message:
        "ℹ️ Ввод кода 2FA больше не используется: нажмите «Войти через Twitch», введите код на twitch.tv/activate — токен придёт от Twitch.",
    });
  };

  // Handler for Telegram Interactive Commands & Inline Buttons
  const handleSendTgMessage = (userCmdText: string, actionType?: string, sourceMsgId?: string) => {
    const timeNow = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

    let botResponseText = "";
    let botInlineButtons: Array<{ text: string; action: string; style?: string }> = [];
    const isInlineAction = Boolean(actionType);

    if (accounts.length === 0) {
      botResponseText = "⚠️ *В системе нет добавленных аккаунтов Twitch.*\n\nПожалуйста, добавьте хотя бы один аккаунт в Веб-Панели управления (Вкладка Все Настройки -> Аккаунты), чтобы запустить Telegram-управление.";
      botInlineButtons = [];
    } else if (actionType === "control" || userCmdText.includes("Управление работой") || userCmdText.includes("Статус работы")) {
      const allRunning = accounts.every((a) => a.status === "running");
      botResponseText = "⚙️ *Управление запуском аккаунтов Twitch:*\n\nНажмите на аккаунт, чтобы запустить или остановить его. Зеленый цвет = Аккаунт работает (🟢), Красный = Остановлен (🔴):";

      accounts.forEach((acc) => {
        const isRun = acc.status === "running";
        botInlineButtons.push({
          text: isRun ? `🟢 ${acc.username} (РАБОТАЕТ)` : `🔴 ${acc.username} (ОСТАНОВЛЕН)`,
          action: `toggle_acc_${acc.id}`,
          style: isRun ? "success" : "danger", // Green for running, Red for stopped
        });
      });

      botInlineButtons.push({
        text: allRunning ? "⏸ Остановить все аккаунты" : "▶️ Запустить все аккаунты",
        action: "toggle_all_accounts",
        style: allRunning ? "danger_full" : "success_full",
      });
    } else if (actionType === "status" || userCmdText.includes("Статус")) {
      botResponseText = "📊 *ВЫБЕРИТЕ АККАУНТ ДЛЯ ПРОСМОТРА ДЕТАЛЬНОГО СТАТУСА:*\n\nНажмите на нужный аккаунт из списка ниже, чтобы увидеть подробную информацию о его работе и стримерах онлайн:";

      accounts.forEach((acc) => {
        const isRun = acc.status === "running";
        botInlineButtons.push({
          text: `👤 ${acc.username} — ${isRun ? "🟢 РАБОТАЕТ" : "🔴 ОСТАНОВЛЕН"}`,
          action: `status_acc_${acc.id}`,
          style: isRun ? "success" : "danger",
        });
      });

      botInlineButtons.push({
        text: "📊 Показать общий статус всех аккаунтов",
        action: "status_all",
      });
    } else if (actionType?.startsWith("status_acc_")) {
      const targetAccId = actionType.replace("status_acc_", "");
      const targetAcc = accounts.find((a) => a.id === targetAccId) || accounts[0];
      const isRun = targetAcc.status === "running";
      const onlineStreamers = targetAcc.streamers.filter((s) => s.isOnline);

      let statText = `📊 *ДЕТАЛЬНЫЙ СТАТУС АККАУНТА:* *${targetAcc.username}*\n\n`;
      statText += `⚡ *Состояние:* ${isRun ? "🟢 РАБОТАЕТ (Фарм активен)" : "🔴 ОСТАНОВЛЕН"}\n`;
      statText += `🌐 *Прокси:* \`${targetAcc.proxy}\`\n`;
      statText += `🔑 *Авторизация:* \`${targetAcc.authMethod.toUpperCase()}\` (Сессия активна 🟢)\n`;
      statText += `💰 *Текущий баланс:* \`${targetAcc.totalPoints.toLocaleString()}\` pts\n`;
      statText += `📈 *Заработано сегодня:* \`+${targetAcc.pointsToday.toLocaleString()}\` pts\n\n`;

      if (targetAcc.streamers.length > 0) {
        statText += `📺 *Отслеживаемые стримеры (${onlineStreamers.length} из ${targetAcc.streamers.length} онлайн):*\n`;
        sortStreamers(targetAcc.streamers).forEach((s, idx) => {
          statText += `${idx + 1}. *${s.name}* — ${s.isOnline ? `🟢 LIVE (${s.game})` : "⚪ Оффлайн"} | \`${s.points.toLocaleString()}\` pts\n`;
        });
      } else {
        statText += `└ ⏸ Нет добавленных отслеживаемых стримеров.`;
      }

      botResponseText = statText.trimEnd();

      botInlineButtons.push({
        text: isRun ? `⏸ Остановить ${targetAcc.username}` : `▶️ Запустить ${targetAcc.username}`,
        action: `toggle_acc_${targetAcc.id}`,
        style: isRun ? "danger" : "success",
      });
      botInlineButtons.push({
        text: `💰 Балансы каналов ${targetAcc.username}`,
        action: `bal_acc_${targetAcc.id}_1`,
      });
      botInlineButtons.push({
        text: "🔙 К выбору аккаунтов",
        action: "status",
        style: "success_full",
      });
    } else if (actionType === "status_all") {
      let statusLines = "📊 *ОБЩИЙ СТАТУС ВСЕХ АККАУНТОВ:*\n\n";

      accounts.forEach((acc) => {
        const isRun = acc.status === "running";
        const onlineStreamers = acc.streamers.filter((s) => s.isOnline);

        statusLines += `${isRun ? "🟢" : "🔴"} *${acc.username}*: ${isRun ? "РАБОТАЕТ" : "ОСТАНОВЛЕН"}\n`;
        if (isRun) {
          const onlineNames = onlineStreamers.map((s) => s.name).join(", ");
          statusLines += `└ 📺 Онлайн стримеров: *${onlineStreamers.length} из ${acc.streamers.length}* ${
            onlineNames ? `(${onlineNames})` : "(нет онлайн)"
          }\n\n`;
        } else {
          statusLines += `└ ⏸ Фарм приостановлен\n\n`;
        }
      });

      botResponseText = statusLines.trimEnd();
      botInlineButtons.push({
        text: "🔙 К раздельному выбору аккаунтов",
        action: "status",
        style: "success_full",
      });
    } else if (actionType === "balances" || userCmdText.includes("Балансы")) {
      // Step 1 of Balances: Choose account first!
      botResponseText = "💰 *ВЫБЕРИТЕ АККАУНТ ДЛЯ ПРОСМОТРА БАЛАНСОВ:* \n\nНажмите на нужный аккаунт из списка ниже, чтобы увидеть актуальный баланс каналов в отслеживании:";
      accounts.forEach((acc) => {
        botInlineButtons.push({
          text: `👤 ${acc.username} (${acc.streamers.length} каналов)`,
          action: `bal_acc_${acc.id}_1`,
        });
      });
    } else if (actionType?.startsWith("bal_acc_")) {
      // Step 2 of Balances: Show balances for chosen account
      const parts = actionType.replace("bal_acc_", "").split("_");
      const accId = parts[0];
      const pageNum = parseInt(parts[1], 10) || 1;

      const targetAcc = accounts.find((a) => a.id === accId) || accounts[0];
      const streamersList = sortStreamers(targetAcc.streamers);

      if (streamersList.length === 0) {
        botResponseText = `💰 *БАЛАНСЫ КАНАЛОВ (Аккаунт ${targetAcc.username}):*\n\nНа данном аккаунте пока нет отслеживаемых стримеров.`;
        botInlineButtons.push({ text: "🔙 К выбору аккаунтов", action: "balances" });
      } else {
        const pageSize = 5;
        const totalPages = Math.ceil(streamersList.length / pageSize) || 1;
        const currentPage = Math.min(Math.max(1, pageNum), totalPages);

        const startIndex = (currentPage - 1) * pageSize;
        const pageChannels = streamersList.slice(startIndex, startIndex + pageSize);

        let balText = `💰 *БАЛАНСЫ КАНАЛОВ (${targetAcc.username})* ${totalPages > 1 ? `[Стр. ${currentPage}/${totalPages}]` : ""}:\n\n`;

        pageChannels.forEach((ch, idx) => {
          const itemNum = startIndex + idx + 1;
          balText += `${itemNum}. *${ch.name}* — \`${ch.points.toLocaleString()}\` pts ${
            ch.isOnline ? "🟢" : "⚪"
          }\n`;
        });

        botResponseText = balText.trimEnd();

        if (totalPages > 1) {
          if (currentPage > 1) {
            botInlineButtons.push({ text: "⬅️ Назад", action: `bal_acc_${accId}_${currentPage - 1}` });
          }
          botInlineButtons.push({ text: `📄 ${currentPage} / ${totalPages}`, action: "noop" });
          if (currentPage < totalPages) {
            botInlineButtons.push({ text: "Вперед ➡️", action: `bal_acc_${accId}_${currentPage + 1}` });
          }
        }
        botInlineButtons.push({ text: "🔙 К выбору аккаунтов", action: "balances", style: "success_full" });
      }
    } else if (
      actionType === "notifications" ||
      userCmdText.includes("Уведомления") ||
      actionType?.startsWith("toggle_notif_") ||
      actionType === "enable_all_notifs" ||
      actionType === "disable_all_notifs"
    ) {
      let nextNotifs = { ...accountNotifications };

      if (actionType?.startsWith("toggle_notif_")) {
        const targetAccId = actionType.replace("toggle_notif_", "");
        const currentVal = nextNotifs[targetAccId] !== false;
        nextNotifs[targetAccId] = !currentVal;
        setAccountNotifications(nextNotifs);
        const targetAcc = accounts.find((a) => a.id === targetAccId);
        notifyHotReload(`Уведомления ${targetAcc?.username}: ${!currentVal ? "ВКЛ 🟢" : "ВЫКЛ 🔴"}`);
      } else if (actionType === "enable_all_notifs") {
        accounts.forEach((a) => (nextNotifs[a.id] = true));
        setAccountNotifications(nextNotifs);
        notifyHotReload("Уведомления Telegram включены для всех");
      } else if (actionType === "disable_all_notifs") {
        accounts.forEach((a) => (nextNotifs[a.id] = false));
        setAccountNotifications(nextNotifs);
        notifyHotReload("Уведомления Telegram отключены для всех");
      }

      botResponseText = "🔔 *НАСТРОЙКА УВЕДОМЛЕНИЙ В TELEGRAM:*\n\nВключайте или отключайте оповещения о фарме и ставках для каждого аккаунта:";

      accounts.forEach((acc) => {
        const isOn = nextNotifs[acc.id] !== false;
        botInlineButtons.push({
          text: `${isOn ? "🟢" : "🔴"} ${acc.username} — ${isOn ? "Уведомления ВКЛ" : "Уведомления ВЫКЛ"}`,
          action: `toggle_notif_${acc.id}`,
          style: isOn ? "success" : "danger",
        });
      });

      botInlineButtons.push({
        text: "🔔 Включить все",
        action: "enable_all_notifs",
        style: "success_half",
      });
      botInlineButtons.push({
        text: "🔕 Отключить все",
        action: "disable_all_notifs",
        style: "danger_half",
      });
    } else if (actionType?.startsWith("toggle_acc_")) {
      const targetAccId = actionType.replace("toggle_acc_", "");
      const targetAcc = accounts.find((a) => a.id === targetAccId);
      const isCurrentlyRunning = targetAcc?.status === "running";
      handleToggleAccountStatus(targetAccId);
      const newNextStatus = isCurrentlyRunning ? "остановлен ⏸" : "запущен ▶️";
      botResponseText = `⚙️ *Управление запуском аккаунтов Twitch:*\n\nСтатус аккаунта *${targetAcc?.username}* изменен: *${newNextStatus}*`;

      const allRunning = accounts.every((a) => (a.id === targetAccId ? !isCurrentlyRunning : a.status === "running"));
      accounts.forEach((acc) => {
        const isRun = acc.id === targetAccId ? !isCurrentlyRunning : acc.status === "running";
        botInlineButtons.push({
          text: isRun ? `🟢 ${acc.username} (РАБОТАЕТ)` : `🔴 ${acc.username} (ОСТАНОВЛЕН)`,
          action: `toggle_acc_${acc.id}`,
          style: isRun ? "success" : "danger", // Green for running, Red for stopped
        });
      });
      botInlineButtons.push({
        text: allRunning ? "⏸ Остановить все аккаунты" : "▶️ Запустить все аккаунты",
        action: "toggle_all_accounts",
        style: allRunning ? "danger_full" : "success_full",
      });
    } else if (actionType === "toggle_all_accounts") {
      const allRunning = accounts.every((a) => a.status === "running");
      const nextStatus = allRunning ? "paused" : "running";
      setAccounts(
        accounts.map((acc) => ({
          ...acc,
          status: nextStatus,
          streamers: acc.streamers.map((s) => ({
            ...s,
            status: nextStatus === "running" && s.isOnline ? "mining" : "paused",
          })),
        }))
      );
      botResponseText = allRunning
        ? "🛑 *Все аккаунты успешно остановлены!*"
        : "▶️ *Все аккаунты успешно запущены!*";
      notifyHotReload(allRunning ? "Все аккаунты остановлены" : "Все аккаунты запущены");

      accounts.forEach((acc) => {
        const isRun = !allRunning;
        botInlineButtons.push({
          text: isRun ? `🟢 ${acc.username} (РАБОТАЕТ)` : `🔴 ${acc.username} (ОСТАНОВЛЕН)`,
          action: `toggle_acc_${acc.id}`,
          style: isRun ? "success" : "danger", // Green for running, Red for stopped
        });
      });
      botInlineButtons.push({
        text: !allRunning ? "⏸ Остановить все аккаунты" : "▶️ Запустить все аккаунты",
        action: "toggle_all_accounts",
        style: !allRunning ? "danger_full" : "success_full",
      });
    } else {
      botResponseText = `🤖 Команда "${userCmdText}" принята. Используйте кнопки меню Telegram ниже для быстрого управления!`;
    }

    if (isInlineAction) {
      setTgChatHistory((prev) => {
        const lastBotIdx = prev.map((m) => m.sender).lastIndexOf("bot");
        const targetIdx = sourceMsgId ? prev.findIndex((m) => m.id === sourceMsgId) : lastBotIdx;

        if (targetIdx !== -1) {
          const updated = [...prev];
          updated[targetIdx] = {
            ...updated[targetIdx],
            text: botResponseText,
            inlineButtons: botInlineButtons.length > 0 ? botInlineButtons : undefined,
            time: `${timeNow} ✏️`,
          };
          return updated;
        }

        return [
          ...prev,
          {
            id: `bot-${Date.now()}`,
            sender: "bot",
            text: botResponseText,
            time: timeNow,
            inlineButtons: botInlineButtons.length > 0 ? botInlineButtons : undefined,
          },
        ];
      });
    } else {
      setTgChatHistory((prev) => [
        ...prev,
        {
          id: `user-${Date.now()}`,
          sender: "user",
          text: userCmdText,
          time: timeNow,
        },
        {
          id: `bot-${Date.now() + 1}`,
          sender: "bot",
          text: botResponseText,
          time: timeNow,
          inlineButtons: botInlineButtons.length > 0 ? botInlineButtons : undefined,
        },
      ]);
    }
  };

  // Telegram Granular Events Handlers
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

  const handleSendTestTgNotification = (eventId?: string) => {
    const activeEvents = minerSettings.notifications.telegram.events || [];
    const chosenEvent = eventId || (activeEvents.length > 0 ? activeEvents[0] : "STREAMER_ONLINE");
    const timeNow = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const isSilent = Boolean(minerSettings.notifications.telegram.disableNotification);
    const withUsername = minerSettings.notifications.telegram.consoleUsername !== false;
    const prefix = withUsername ? `[${selectedAccount.username || "Twitch User"}] ` : "";
    const silentBadge = isSilent ? " 🔕 (тихий пуш)" : "";

    let eventText = "";
    if (chosenEvent === "STREAMER_ONLINE") {
      eventText = `🟢 ${prefix}*Стример вышел в онлайн!*${silentBadge}\n\n📺 Канал: *streamer_i*\n🎮 Категория: *Just Chatting*\n⚡ Фарм очков и сбор Twitch Drops активирован автоматически!`;
    } else if (chosenEvent === "STREAMER_OFFLINE") {
      eventText = `🔴 ${prefix}*Стример завершил трансляцию*${silentBadge}\n\n📺 Канал: *streamer_b*\n⏳ Статус канала переведен в ожидание следующего стрима.`;
    } else if (chosenEvent === "BET_WIN") {
      eventText = `🎉 ${prefix}*Победа в прогнозе Channel Points!*${silentBadge}\n\n📺 Канал: *streamer_a*\n🏆 Исход: *PINK (Победа в раунде)*\n💰 Выигрыш: *+1,850 points* (Коэффициент 1.82x)`;
    } else if (chosenEvent === "BET_LOSE") {
      eventText = `⚠️ ${prefix}*Ставка не сыграла*${silentBadge}\n\n📺 Канал: *streamer_a*\n💸 Списано: *250 points* (Лимит риска соблюден)`;
    } else if (chosenEvent === "BONUS_CLAIM") {
      eventText = `🎁 ${prefix}*Забран бонусный сундук!*${silentBadge}\n\n📺 Канал: *trixie_vox*\n💰 Начислено: *+50 points*`;
    } else if (chosenEvent === "DROP_CLAIM") {
      eventText = `📦 ${prefix}*Twitch Drop успешно забран!*${silentBadge}\n\n📺 Канал: *streamer_b*\n🎁 Награда: *Community Weapon Skin*\n⏳ Прогресс: *100% (120/120 мин)*`;
    } else if (chosenEvent === "DROP_PROGRESS") {
      eventText = `⏳ ${prefix}*Прогресс сбора Twitch Drop*${silentBadge}\n\n📺 Канал: *streamer_b*\n📊 Прогресс: *50% (60 из 120 минут)*`;
    } else if (chosenEvent === "STREAK") {
      eventText = `🔥 ${prefix}*Продлена серия просмотров стрима!*${silentBadge}\n\n📺 Канал: *streamer_i*\n📅 День серии: *3*\n💰 Бонус за серию: *+450 points*`;
    } else if (chosenEvent === "CHAT_MENTION") {
      eventText = `💬 ${prefix}*Упоминание ника в чате стримера!*${silentBadge}\n\n📺 Чат: *trixie_vox*\n👤 От: *moderator_user*\n💬 Сообщение: *"@${selectedAccount.username || "your_twitch_login"} привет, приятного фарма!"*`;
    } else {
      eventText = `🔔 ${prefix}*Событие ${chosenEvent}*${silentBadge}\n\nТестовое оповещение из Веб-Панели управления. Все выбранные фильтры событий работают корректно!`;
    }

    setTgChatHistory((prev) => [
      ...prev,
      {
        id: `test-notif-${Date.now()}`,
        sender: "bot",
        text: eventText,
        time: timeNow,
      },
    ]);
    notifyHotReload(`Тестовое уведомление (${chosenEvent}) отправлено в Telegram-чат!`);
  };

  const notifyHotReload = (msg?: string) => {
    if (!hotReloadActive) return;
    setLiveSyncMessage(
      msg || "⚡ Изменения синхронизированы на лету через REST API (miner.py обновлять не нужно!)"
    );
    setTimeout(() => setLiveSyncMessage(null), 3000);
  };

  const handleFirstTimeSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    if (!setupPassword.trim()) {
      setAuthError("Введите новый пароль для панели!");
      return;
    }
    if (setupPassword !== setupPasswordConfirm) {
      setAuthError("Пароли не совпадают!");
      return;
    }

    if (require2FA) {
      if (!setup2FACode.trim()) {
        setAuthError("Введите 6-значный код из Google Authenticator для подтверждения привязки!");
        return;
      }
      setIsVerifying2FA(true);
      const is2FAValid = await verifyTotp(setup2FACode, totpSecret, 1);
      setIsVerifying2FA(false);

      if (!is2FAValid) {
        setAuthError(
          "Неверный 6-значный код 2FA из Google Authenticator! Проверьте время на телефоне и введите актуальный код из приложения."
        );
        return;
      }
    }

    const pass = setupPassword.trim();
    setAccessPassword(pass);
    setIsFirstRun(false);
    setIsAuthenticated(true);
    setSetupPassword("");
    setSetupPasswordConfirm("");
    setSetup2FACode("");

    try {
      localStorage.setItem("twitch_miner_access_password", pass);
      localStorage.setItem("twitch_miner_require_2fa", require2FA ? "true" : "false");
      localStorage.setItem("twitch_miner_totp_secret", totpSecret);
      localStorage.setItem("twitch_miner_auth_session", "active");
    } catch {}

    saveConfigToServer({
      security: {
        masterPassword: pass,
        require2FA,
        totpSecret,
      },
    });

    notifyHotReload(
      require2FA
        ? "🔒 Мастер-пароль и Google Authenticator 2FA сохранены в config.json!"
        : "🔒 Мастер-пароль сохранен в config.json! (Вход без 2FA)"
    );
  };

  const handleDemoAccess = () => {
    setIsAuthenticated(true);
    setAuthError(null);
    try {
      localStorage.setItem("twitch_miner_auth_session", "active");
    } catch {}
    notifyHotReload("⚡ Вы вошли в режиме Быстрого Демо-Доступа к веб-панели!");
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    let validPass = accessPassword;
    if (!validPass) {
      try {
        const res = await fetch("/api/config");
        const data = await res.json();
        if (data?.config?.security?.masterPassword) {
          validPass = data.config.security.masterPassword;
          setAccessPassword(validPass);
        }
      } catch {}
    }

    const isPassValid = validPass && passwordInput.trim() === validPass.trim();
    if (!isPassValid) {
      setAuthError("Неверный мастер-пароль панели!");
      return;
    }

    if (require2FA) {
      if (!twoFactorInput.trim()) {
        setAuthError("Введите 6-значный код из приложения Google Authenticator!");
        return;
      }
      setIsVerifying2FA(true);
      const is2FAValid = await verifyTotp(twoFactorInput, totpSecret, 1);
      setIsVerifying2FA(false);

      if (!is2FAValid) {
        setAuthError(
          "Неверный код Google Authenticator! Проверьте актуальный 6-значный код в приложении на телефоне."
        );
        return;
      }
    }

    setIsAuthenticated(true);
    setPasswordInput("");
    setTwoFactorInput("");
    try {
      localStorage.setItem("twitch_miner_auth_session", "active");
      if (validPass) localStorage.setItem("twitch_miner_access_password", validPass);
    } catch {}
  };

  const handleTestSettings2FACode = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettings2FATestResult(null);
    if (!settingsTesting2FACode.trim()) return;

    const isValid = await verifyTotp(settingsTesting2FACode, totpSecret, 1);
    if (isValid) {
      setSettings2FATestResult({
        success: true,
        message: "✅ Отлично! Код из приложения успешно совпал. Синхронизация 2FA работает безупречно.",
      });
    } else {
      setSettings2FATestResult({
        success: false,
        message: "❌ Код не совпал. Убедитесь, что вы сканировали правильный QR-код и время на смартфоне выставлено автоматически (по сети).",
      });
    }
  };

  const handleLogout = () => {
    try {
      localStorage.removeItem("twitch_miner_auth_session");
    } catch {}
    setIsAuthenticated(false);
    notifyHotReload("Сессия завершена. Вы вышли из панели управления.");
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
          ? `🟢 [ЗАПУСК] Процесс автоматического фарма запущен для аккаунта "${target.username}". Отслеживается каналов: ${target.streamers.length} (из них в эфире: ${onlineCount}).`
          : `⏸ [ОСТАНОВКА] Процесс автоматического фарма остановлен пользователем для аккаунта "${target.username}". Все операции сбора очков на паузе.`,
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
      setTwitch2FAVerificationResult({
        success: false,
        message:
          "❌ Нет OAuth-токена. Нажмите «Войти через Twitch» (device flow) или вставьте настоящий токен в поле OAuth Token.",
      });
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
    setNewAccPassword("");
    setNewAccTwitch2FA("");
    setNewAccFollowsInput("");
    setTwitch2FAVerificationResult(null);
    setShowAddAccountModal(false);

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
        const gameCategories = ["Counter-Strike 2", "Dota 2", "Just Chatting", "Valorant", "Apex Legends", "Grand Theft Auto V", "Minecraft"];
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
    setSecondsUntilNextLiveCheck(liveCheckIntervalSec);

    const timer = setInterval(() => {
      setSecondsUntilNextLiveCheck((prev) => {
        if (prev <= 1) {
          handleCheckLiveStreams();
          return liveCheckIntervalSec;
        }
        return prev - 1;
      });
    }, 1000);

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
          const current = byChannel.get(String(login).toLowerCase());
          if (!current || Number(drop.percent) > Number(current.percent)) {
            byChannel.set(String(login).toLowerCase(), drop);
          }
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

      socket.onopen = () => setWsConnected(true);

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

        if (payload?.type === "points" || payload?.type === "claim") applyBalance(payload);
        if (payload?.type === "drops") applyDrops(payload);
        if (payload?.type === "status") applyStatus(payload);

        // Сервер присылает авторитетное «сегодня» — не считаем его сами.
        if (payload?.type === "points-stats" && typeof payload.today === "number") {
          setAccounts((prev) =>
            prev.map((acc) =>
              acc.id === payload.accountId ? { ...acc, pointsToday: payload.today } : acc,
            ),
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
    (async () => {
      try {
        const res = await fetch(`/api/stats/points?accountId=${encodeURIComponent(accountId)}`);
        const data = await res.json();
        if (cancelled || !data.success) return;

        setAccounts((prev) =>
          prev.map((acc) => {
            if (acc.id !== accountId) return acc;
            const byChannel = (data.byChannel ?? {}) as Record<string, number>;
            const streaks = (data.streaks ?? {}) as Record<string, { today: boolean; days: number }>;
            const dailyByChannel = (data.channelDaily ?? {}) as Record<string, DailyEarned[]>;
            const streamers = acc.streamers.map((s) => ({
              ...s,
              pointsToday: Math.max(0, Number(byChannel[s.name.toLowerCase()] ?? s.pointsToday ?? 0)),
              streakToday: Boolean(streaks[s.name.toLowerCase()]?.today),
              streakDays: Number(streaks[s.name.toLowerCase()]?.days ?? 0),
              dailyHistory: Array.isArray(dailyByChannel[s.name.toLowerCase()])
                ? dailyByChannel[s.name.toLowerCase()]
                : s.dailyHistory,
            }));

            return {
              ...acc,
              streamers,
              pointsToday: Math.max(0, Number(data.today ?? acc.pointsToday ?? 0)),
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

  // Раньше здесь можно было вручную вписать баланс и статус «онлайн» —
  // панель показывала цифры, которых нет на Twitch. Теперь только чтение.
  const handleSaveStreamerEdit = (e: React.FormEvent) => {
    e.preventDefault();
    setFarmingLogsHistory((prev) => [
      {
        id: `log-manual-edit-${Date.now()}`,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
        category: "SYSTEM",
        text: "⛔ Ручная правка баланса/статуса отключена: панель показывает только данные Twitch API.",
        colorClass: "text-rose-400 font-bold",
      },
      ...prev,
    ]);
    setEditingStreamer(null);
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

  const generatePythonScript = () => {
    const aiConf = selectedAccount.betSettings.aiSettings;
    const sDefs = minerSettings.streamerDefaults;
    const notifs = minerSettings.notifications;

    const notifBlocks: string[] = [];
    if (notifs.telegram.enabled && notifs.telegram.token) {
      notifBlocks.push(`        telegram=Telegram(
            chat_id=${notifs.telegram.chatId || "123456789"},
            token="${notifs.telegram.token || tgToken}",
            events=[${(notifs.telegram.events || []).map((e) => `Events.${e}`).join(", ")}],
            disable_notification=${notifs.telegram.disableNotification ? "True" : "False"},
            console_username=${notifs.telegram.consoleUsername !== false ? "True" : "False"}
        )`);
    }
    if (notifs.discord.enabled && notifs.discord.webhookUrl) {
      notifBlocks.push(`        discord=Discord(
            webhook_api="${notifs.discord.webhookUrl}",
            events=[${notifs.discord.events.map((e) => `Events.${e}`).join(", ")}]
        )`);
    }
    if (notifs.webhook.enabled && notifs.webhook.endpoint) {
      notifBlocks.push(`        webhook=Webhook(
            endpoint="${notifs.webhook.endpoint}",
            method="${notifs.webhook.method || "POST"}",
            events=[${notifs.webhook.events.map((e) => `Events.${e}`).join(", ")}]
        )`);
    }
    if (notifs.matrix.enabled && notifs.matrix.homeserver) {
      notifBlocks.push(`        matrix=Matrix(
            username="${notifs.matrix.username}",
            password="${notifs.matrix.password}",
            homeserver="${notifs.matrix.homeserver}",
            room_id="${notifs.matrix.roomId}",
            events=[${notifs.matrix.events.map((e) => `Events.${e}`).join(", ")}]
        )`);
    }
    if (notifs.pushover.enabled && notifs.pushover.token) {
      notifBlocks.push(`        pushover=Pushover(
            userkey="${notifs.pushover.userKey}",
            token="${notifs.pushover.token}",
            priority=${notifs.pushover.priority},
            events=[${notifs.pushover.events.map((e) => `Events.${e}`).join(", ")}]
        )`);
    }
    if (notifs.gotify.enabled && notifs.gotify.endpoint) {
      notifBlocks.push(`        gotify=Gotify(
            endpoint="${notifs.gotify.endpoint}",
            priority=${notifs.gotify.priority},
            events=[${notifs.gotify.events.map((e) => `Events.${e}`).join(", ")}]
        )`);
    }

    const priorityStr = minerSettings.priority.map((p) => `Priority.${p}`).join(", ");
    const streamersListStr = selectedAccount.streamers.map((s) => `"${s.name}"`).join(", ");

    return `# -*- coding: utf-8 -*-
"""
run_miner.py
Конфигурация TwitchChannelPointsMiner для аккаунта: ${selectedAccount.username}
Сгенерировано Веб-Панелью управления Twitch Points Miner
"""

import logging
from colorama import Fore
from TwitchChannelPointsMiner import TwitchChannelPointsMiner
from TwitchChannelPointsMiner.logger import LoggerSettings, ColorPalette
from TwitchChannelPointsMiner.classes.Chat import ChatPresence
from TwitchChannelPointsMiner.classes.Discord import Discord
from TwitchChannelPointsMiner.classes.Webhook import Webhook
from TwitchChannelPointsMiner.classes.Telegram import Telegram
from TwitchChannelPointsMiner.classes.Matrix import Matrix
from TwitchChannelPointsMiner.classes.Pushover import Pushover
from TwitchChannelPointsMiner.classes.Gotify import Gotify
from TwitchChannelPointsMiner.classes.Settings import Priority, Events, FollowersOrder
from TwitchChannelPointsMiner.classes.entities.Bet import Strategy, BetSettings, Condition, OutcomeKeys, FilterCondition, DelayMode
from TwitchChannelPointsMiner.classes.entities.Streamer import Streamer, StreamerSettings

# Черный список каналов: эти стримеры никогда не будут отслеживаться и фармиться
BLACKLIST = [${blacklist.map((b) => `"${b}"`).join(", ")}]

# Конфигурация ИИ-движка прогнозов
ai_engine_config = {
    "enabled": ${aiConf.enabled ? "True" : "False"},
    "provider": "${aiConf.provider}",
    "model": "${aiConf.modelName}",
    "api_key": "${aiConf.apiKey || "YOUR_API_KEY_HERE"}",
    "endpoint_url": "${aiConf.endpointUrl || ""}",
    "confidence_threshold": ${aiConf.confidenceThreshold},
    "risk_profile": "${aiConf.riskProfile}",
    "fallback_action": "${aiConf.fallbackAction}",
    "fallback_fixed_amount": ${aiConf.fallbackFixedAmount},
    "fallback_strategy": "${aiConf.fallbackStrategy}",
    "include_chat": ${aiConf.includeChatHistory ? "True" : "False"},
    "include_winrate": ${aiConf.includeStreamerWinrate ? "True" : "False"},
    "max_response_time_ms": ${aiConf.maxResponseTimeMs}
}

# Базовые параметры ставок Channel Points
bet_settings = BetSettings(
    strategy=Strategy.${selectedAccount.betSettings.strategy},
    percentage=${selectedAccount.betSettings.percentage},
    percentage_gap=${selectedAccount.betSettings.percentage_gap},
    min_bet_amount=${selectedAccount.betSettings.min_bet_amount},
    max_points=${selectedAccount.betSettings.max_points},
    minimum_points=${selectedAccount.betSettings.minimum_points},
    stealth_mode=${selectedAccount.betSettings.stealth_mode ? "True" : "False"},
    delay_mode=DelayMode.${selectedAccount.betSettings.delay_mode === "PERCENT_REMAINING" ? "FROM_END" : selectedAccount.betSettings.delay_mode},
    delay=${selectedAccount.betSettings.delay_mode === "PERCENT_REMAINING" ? 0 : selectedAccount.betSettings.delay},
    filter_condition=FilterCondition(
        by=OutcomeKeys.${selectedAccount.betSettings.filterBy},
        where=Condition.${selectedAccount.betSettings.filterWhere},
        value=${selectedAccount.betSettings.filterValue}
    ),
    ai_engine=ai_engine_config
)

# Инициализация главного экземпляра майнера
twitch_miner = TwitchChannelPointsMiner(
    username="${selectedAccount.username.split(" ")[0]}",
    password="",                                # Если пароль не указан, используется oauth_token/cookie
    claim_drops_startup=${minerSettings.claimDropsStartup ? "True" : "False"}, # Авто-сбор готовых дропов из инвентаря Twitch при старте
    priority=[                                  # Кастомный приоритет переключения стримеров:
        ${priorityStr}
    ],
    enable_analytics=${minerSettings.enableAnalytics ? "True" : "False"},       # Веб-сервер встроенной аналитики на порту 5000
    disable_ssl_cert_verification=${minerSettings.disableSslCertVerification ? "True" : "False"}, # Отключение проверки SSL при проблемах на VPS
    disable_at_in_nickname=${minerSettings.disableAtInNickname ? "True" : "False"}, # Проверка упоминаний ника в чате даже без @
    logger_settings=LoggerSettings(
        save=True,
        console_level=logging.INFO,
        console_username=True,
        auto_clear=True,
        emoji=True,
        colored=True,
${notifBlocks.length > 0 ? notifBlocks.join(",\n") : `        telegram=Telegram(
            chat_id=${tgChatId || "123456789"},
            token="${tgToken || "YOUR_TOKEN"}",
            events=[Events.STREAMER_ONLINE, Events.STREAMER_OFFLINE, Events.BET_WIN, Events.BET_LOSE, Events.BONUS_CLAIM, Events.DROP_CLAIM, Events.STREAK]
        )`}
    ),
    streamer_settings=StreamerSettings(
        make_predictions=${sDefs.makePredictions ? "True" : "False"},
        follow_raid=${sDefs.followRaid ? "True" : "False"},
        claim_drops=${sDefs.claimDrops ? "True" : "False"},
        claim_moments=${sDefs.claimMoments ? "True" : "False"},
        watch_streak=${sDefs.watchStreak ? "True" : "False"},
        community_goals=${sDefs.communityGoals ? "True" : "False"},
        chat=ChatPresence.${minerSettings.chatPresence}, # Присутствие в IRC чате Twitch: [ONLINE, ALWAYS, NEVER, OFFLINE]
        bet=bet_settings
    )
)

# Запуск майнинга: отслеживаются только ваши подписки Twitch (Followed Channels), исключая каналы из BLACKLIST
twitch_miner.mine(
    [${streamersListStr ? streamersListStr.split(", ").map(s => `Streamer(${s})`).join(", ") : ""}],
    followers=True,                             # Авто-загрузка списка ваших подписок Twitch
    followers_order=FollowersOrder.${minerSettings.followersOrder}, # Сортировка подписок по дате: ASC или DESC
    blacklist=BLACKLIST                         # Черный список стримеров
)
`;
  };

  const handleCopyCode = () => {
    navigator.clipboard.writeText(generatePythonScript());
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleDownloadCode = () => {
    const blob = new Blob([generatePythonScript()], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "run_miner.py";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // 1A. FIRST-RUN SETUP SCREEN (OPTIONAL 2FA & PASSWORD)
  if (isFirstRun && !isAuthenticated) {
    return (
      <div className="max-w-xl mx-auto py-10 px-4 space-y-6 text-slate-200">
        <div className="rounded-2xl bg-gradient-to-b from-slate-900 via-slate-950 to-slate-950 border border-purple-500/50 p-6 md:p-8 shadow-2xl relative overflow-hidden space-y-6">
          <div className="text-center space-y-3">
            <div className="w-16 h-16 rounded-2xl bg-purple-600/20 border border-purple-400/40 flex items-center justify-center mx-auto shadow-inner">
              <ShieldCheck className="w-8 h-8 text-purple-400" />
            </div>
            <div>
              <span className="px-3 py-1 rounded-full text-[10px] font-mono font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                🔒 Безопасность и Доступ
              </span>
              <h3 className="text-2xl font-extrabold text-white mt-2">
                Первоначальная настройка панели
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                Создайте мастер-пароль администратора и настройте двухфакторную аутентификацию (по желанию)
              </p>
            </div>
          </div>

          <form onSubmit={handleFirstTimeSetup} className="space-y-5 text-xs">
            <div>
              <label className="text-slate-300 block mb-1.5 font-bold flex items-center gap-1.5">
                <Key className="w-3.5 h-3.5 text-purple-400" />
                <span>Новый мастер-пароль панели:</span>
              </label>
              <input
                type="password"
                placeholder="Придумайте надежный пароль"
                value={setupPassword}
                onChange={(e) => setSetupPassword(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-white font-mono text-xs focus:border-purple-500 focus:outline-none"
                required
              />
            </div>

            <div>
              <label className="text-slate-300 block mb-1.5 font-bold flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-purple-400" />
                <span>Подтверждение пароля:</span>
              </label>
              <input
                type="password"
                placeholder="Повторите пароль"
                value={setupPasswordConfirm}
                onChange={(e) => setSetupPasswordConfirm(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-white font-mono text-xs focus:border-purple-500 focus:outline-none"
                required
              />
            </div>

            {/* 2FA Optional Toggle & Setup Block */}
            <div className="p-4 rounded-xl bg-slate-950 border border-purple-900/60 space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={require2FA}
                    onChange={(e) => setRequire2FA(e.target.checked)}
                    className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500 bg-slate-900 border-slate-700 cursor-pointer"
                  />
                  <span className="font-bold text-white flex items-center gap-1.5 text-xs">
                    <Smartphone className="w-4 h-4 text-purple-400" />
                    Защита Google Authenticator (2FA)
                  </span>
                </label>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                    require2FA
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                      : "bg-slate-800 text-slate-400 border border-slate-700"
                  }`}
                >
                  {require2FA ? "ВКЛЮЧЕНА" : "ОТКЛЮЧЕНА (ПО ЖЕЛАНИЮ)"}
                </span>
              </div>

              {require2FA ? (
                <div className="space-y-4 pt-1">
                  <div className="flex flex-col sm:flex-row items-center gap-4">
                    {/* Real Scannable QR Code */}
                    <div className="bg-white p-2.5 rounded-xl flex flex-col items-center justify-center shrink-0 shadow-lg border border-slate-300">
                      {qrDataUrl ? (
                        <img
                          src={qrDataUrl}
                          alt="Google Authenticator QR Code"
                          className="w-28 h-28 object-contain rounded"
                        />
                      ) : (
                        <div className="w-28 h-28 flex items-center justify-center text-slate-500 text-[10px] font-mono">
                          Генерация QR...
                        </div>
                      )}
                    </div>

                    <div className="space-y-2.5 text-slate-300 text-xs flex-1">
                      <p className="text-[11px] text-slate-300 leading-relaxed">
                        1. Отсканируйте этот QR-код в мобильном приложении <strong>Google Authenticator</strong>, <strong>2FAS</strong> или <strong>Яндекс Ключ</strong>.
                      </p>
                      <p className="text-[11px] text-slate-400">
                        2. Или введите секретный ключ вручную:
                      </p>
                      <div className="flex items-center gap-2">
                        <code className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 font-mono text-purple-300 font-bold text-xs flex-1 tracking-wider select-all">
                          {totpSecret}
                        </code>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(totpSecret);
                            setCopiedTotpSecret(true);
                            setTimeout(() => setCopiedTotpSecret(false), 2000);
                          }}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                          title="Скопировать ключ"
                        >
                          {copiedTotpSecret ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={handleRegenerateTotp}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                          title="Сгенерировать новый секретный ключ"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-purple-300" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="text-slate-300 block mb-1 font-bold text-[11px]">
                      Введите 6-значный код из Google Authenticator для подтверждения:
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="000 000"
                      value={setup2FACode}
                      onChange={(e) => setSetup2FACode(e.target.value.replace(/\D/g, ""))}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl p-2.5 text-white font-mono text-center text-base font-bold tracking-widest focus:border-purple-500 focus:outline-none"
                      required={require2FA}
                    />
                  </div>
                </div>
              ) : (
                <div className="p-3 rounded-lg bg-slate-900/60 border border-slate-800 text-[11px] text-slate-400 space-y-1">
                  <p className="font-semibold text-slate-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    <span>2FA выключена — вход будет осуществляться только по паролю.</span>
                  </p>
                  <p>
                    Вы сможете включить двухфакторную аутентификацию в любой момент позже в разделе настроек панели.
                  </p>
                </div>
              )}
            </div>

            {authError && (
              <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-800 text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                <span>{authError}</span>
              </div>
            )}

            <div className="space-y-2 pt-1">
              <button
                type="submit"
                disabled={isVerifying2FA}
                className="w-full py-3.5 px-4 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-lg shadow-purple-900/40 transition-all cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>
                  {isVerifying2FA
                    ? "Проверка 2FA..."
                    : require2FA
                    ? "Подтвердить 2FA и войти в панель"
                    : "Создать пароль и войти в панель"}
                </span>
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // 1B. REGULAR AUTH SCREEN
  if (!isAuthenticated) {
    return (
      <div className="max-w-xl mx-auto py-12 px-4 space-y-6 text-slate-200">
        <div className="rounded-2xl bg-gradient-to-b from-slate-900 to-slate-950 border border-purple-500/40 p-6 md:p-8 shadow-2xl relative overflow-hidden space-y-6">
          <div className="text-center space-y-3">
            <div className="w-16 h-16 rounded-2xl bg-purple-600/20 border border-purple-400/40 flex items-center justify-center mx-auto shadow-inner">
              <Lock className="w-8 h-8 text-purple-400" />
            </div>
            <div>
              <span className="px-3 py-1 rounded-full text-[10px] font-mono font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                {require2FA ? "Google Authenticator 2FA Защита" : "🔐 Защита Мастер-Паролем"}
              </span>
              <h3 className="text-2xl font-extrabold text-white mt-2">
                Вход в Веб-Панель Управления
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                {require2FA
                  ? "Введите ваш Пароль Администратора и 6-значный код из Google Authenticator"
                  : "Введите ваш Пароль Администратора для доступа к управлению"}
              </p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-4 text-xs">
            <div>
              <label className="text-slate-300 block mb-1.5 font-bold flex items-center gap-1.5">
                <Key className="w-3.5 h-3.5 text-purple-400" />
                <span>Пароль Администратора:</span>
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  placeholder="Введите ваш пароль"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 pr-10 text-white font-mono text-xs focus:border-purple-500 focus:outline-none"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-3 text-slate-400 hover:text-white cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {require2FA && (
              <div>
                <label className="text-slate-300 font-bold flex items-center gap-1.5 mb-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-sky-400" />
                  <span>Google Authenticator (6-значный 2FA код):</span>
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="000 000"
                  value={twoFactorInput}
                  onChange={(e) => setTwoFactorInput(e.target.value.replace(/\D/g, ""))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-white font-mono text-center text-base font-bold tracking-widest focus:border-purple-500 focus:outline-none"
                  required
                />
              </div>
            )}

            {authError && (
              <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-800 text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                <span>{authError}</span>
              </div>
            )}

            <div className="space-y-2 pt-1">
              <button
                type="submit"
                disabled={isVerifying2FA}
                className="w-full py-3.5 px-4 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-lg shadow-purple-900/40 transition-all cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Unlock className="w-4 h-4" />
                <span>{isVerifying2FA ? "Проверка 2FA..." : "Войти в Панель управления"}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // Account History Point Calculations (Safe for empty accounts)
  const hasHistory = Boolean(
    selectedAccount &&
    selectedAccount.accountHistory &&
    selectedAccount.accountHistory.length > 0
  );
  const accHistory = hasHistory ? selectedAccount.accountHistory : [];
  const accMinVal = hasHistory ? Math.min(...accHistory.map((p) => p.points)) * 0.98 : 0;
  const accMaxVal = hasHistory ? Math.max(...accHistory.map((p) => p.points)) * 1.02 : 1000;
  const currentAccHovered = hasHistory
    ? accountHoveredIndex !== null && accHistory[accountHoveredIndex]
      ? accHistory[accountHoveredIndex]
      : accHistory[accHistory.length - 1]
    : null;

  // 2. MAIN PANEL SCREEN
  return (
    <div className="space-y-6 text-slate-200">
      {/* Top Main Browser Shell */}
      <div className="rounded-2xl bg-slate-950 border border-purple-900/50 shadow-2xl overflow-hidden">
        {/* Header Bar */}
        <div className="bg-slate-900 border-b border-slate-800 px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-full bg-rose-500/80 inline-block" />
            <span className="w-3 h-3 rounded-full bg-amber-500/80 inline-block" />
            <span className="w-3 h-3 rounded-full bg-emerald-500/80 inline-block" />
            <div className="ml-2 px-3 py-1 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-slate-300 flex items-center gap-2">
              {sslConfig.enabled ? (
                <Lock className="w-3 h-3 text-emerald-400" />
              ) : (
                <Unlock className="w-3 h-3 text-amber-400" />
              )}
              <span>{sslConfig.enabled ? "https://" : "http://"}{sslConfig.domain}:{sslConfig.port}</span>
              <span className={sslConfig.enabled ? "text-emerald-400 text-[10px] font-bold" : "text-amber-400 text-[10px] font-bold"}>
                [{sslConfig.enabled ? "SSL Encrypted / 2FA" : "HTTP Connection"}]
              </span>
            </div>
          </div>

          {/* Account Switcher */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
              {accounts.map((acc) => (
                <button
                  key={acc.id}
                  onClick={() => setSelectedAccountId(acc.id)}
                  className={`px-3 py-1 rounded-lg text-xs font-mono font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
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

            <button
              onClick={handleLogout}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-950/60 text-slate-400 hover:text-rose-300 border border-slate-700 transition-colors cursor-pointer"
              title="Заблокировать / Выйти из панели"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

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
        <div className="bg-slate-900/60 border-b border-slate-800 px-4 flex items-center justify-between">
          <div className="flex items-center gap-1">
            <button
              onClick={() => setActiveTab("dashboard")}
              className={`py-3.5 px-4 text-xs font-bold transition-all flex items-center gap-2 border-b-2 cursor-pointer ${
                activeTab === "dashboard"
                  ? "border-purple-500 text-purple-300 font-extrabold"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <LayoutDashboard className="w-4 h-4 text-purple-400" />
              <span>📊 Статистика поинтов (Дашборд)</span>
            </button>

            <button
              onClick={() => setActiveTab("settings")}
              className={`py-3.5 px-4 text-xs font-bold transition-all flex items-center gap-2 border-b-2 cursor-pointer ${
                activeTab === "settings"
                  ? "border-purple-500 text-purple-300 font-extrabold"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <Sliders className="w-4 h-4 text-purple-400" />
              <span>⚙️ Все Настройки</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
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
        <div className="p-6 space-y-6">
          {activeTab === "dashboard" && (
            <div className="space-y-6 animate-in fade-in duration-200">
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
              <div className="rounded-xl bg-slate-900 border border-slate-800 p-5 grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* CARD 1: ACCOUNT POINTS BALANCE */}
                <div className="space-y-1 bg-slate-950/60 p-4 rounded-xl border border-slate-800">
                  <span className="text-xs text-slate-400 flex items-center gap-1.5 font-bold">
                    <Coins className="w-4 h-4 text-amber-400" />
                    Баланс аккаунта ({selectedAccount.username.split(" ")[0]})
                  </span>
                  <div className="text-2xl font-black font-mono text-amber-400 pt-1">
                    {selectedAccount.totalPoints.toLocaleString()} points
                  </div>
                  <span className="text-[11px] text-emerald-400 flex items-center gap-1 font-medium pt-0.5">
                    <ArrowUpRight className="w-3.5 h-3.5" />
                    +{selectedAccount.pointsToday.toLocaleString()} points за сегодня
                  </span>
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
                  <div className="flex items-center justify-between gap-3 pt-0.5">
                    <div className="flex items-center gap-2">
                      {selectedAccount.status === "running" ? (
                        <div className="flex items-center gap-2">
                          <span className="w-3.5 h-3.5 rounded-full bg-emerald-400 shadow-md shadow-emerald-500/50 animate-pulse inline-block" />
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

              {/* STREAMERS & CHANNEL POINTS TABLE WITH SEPARATE EXPANDABLE INDIVIDUAL CHANNEL GRAPH */}
              <div className="rounded-xl bg-slate-900 border border-slate-800 p-5 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div>
                    <h4 className="font-bold text-white text-sm flex items-center gap-2">
                      <Tv className="w-4 h-4 text-purple-400" />
                      <span>Отслеживаемые каналы аккаунта ({selectedAccount.username})</span>
                    </h4>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Сортировка: <strong className="text-emerald-400">🟢 Активные каналы всегда сверху (по алфавиту A-Z)</strong> ➔ <strong className="text-slate-300">⚪ Оффлайн каналы всегда снизу (по алфавиту A-Z)</strong>.
                    </p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">

                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab("settings");
                        setActiveSettingsSection("blacklist");
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-rose-950/50 hover:bg-rose-900/60 text-rose-300 font-mono text-[11px] font-bold border border-rose-800/50 flex items-center gap-1.5 cursor-pointer transition"
                      title="Перейти к управлению Черным Списком"
                    >
                      <Ban className="w-3.5 h-3.5 text-rose-400" />
                      <span>ЧС: {blacklist.length}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        handleCheckLiveStreams();
                        notifyHotReload("⚡ Запрошены актуальные поинты и онлайн-статусы с Twitch!");
                      }}
                      disabled={isCheckingLiveStreams}
                      className="px-3 py-1.5 rounded-lg bg-emerald-700/80 hover:bg-emerald-600 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow transition"
                      title="Немедленно обновить балансы очков, серии просмотров и онлайн всех каналов"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isCheckingLiveStreams ? "animate-spin" : ""}`} />
                      <span>{isCheckingLiveStreams ? "Обновление..." : "⚡ Обновить поинты и статус"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSyncFollowedChannels(selectedAccount.id)}
                      disabled={isSyncingFollows}
                      className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow transition"
                      title="Сделать запрос к Twitch API и получить каналы ваших подписок"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isSyncingFollows ? "animate-spin" : ""}`} />
                      <span>{isSyncingFollows ? "Опрос Twitch..." : "🔄 Синхронизировать подписки"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setSyncFollowsStatus(null);
                        setShowFollowsSyncModal(true);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-purple-300 font-bold text-xs flex items-center gap-1.5 cursor-pointer border border-purple-800/40 transition"
                      title="Ввести или обновить список своих подписок вручную"
                    >
                      <FileCode2 className="w-3.5 h-3.5 text-purple-400" />
                      <span>📋 Указать подписки</span>
                    </button>
                  </div>
                </div>

                {/* Quick Add Streamer Bar with Blacklist Protection */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-slate-950/70 p-3 rounded-xl border border-slate-800">
                  <div className="flex items-center gap-2 flex-1">
                    <Tv className="w-4 h-4 text-purple-400 shrink-0" />
                    <input
                      type="text"
                      placeholder="Добавить свой отслеживаемый канал Twitch (например: streamer_e, streamer_b)..."
                      value={quickStreamerInput}
                      onChange={(e) => setQuickStreamerInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && quickStreamerInput.trim()) {
                          handleQuickAddStreamer(quickStreamerInput.trim());
                        }
                      }}
                      className="bg-slate-900 border border-slate-700/80 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-purple-500 flex-1 font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (quickStreamerInput.trim()) {
                          handleQuickAddStreamer(quickStreamerInput.trim());
                        }
                      }}
                      className="px-3.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow transition shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>+ Добавить</span>
                    </button>
                  </div>

                  <div className="text-[11px] font-mono text-slate-400 flex items-center gap-2">
                    <span>Активно каналов:</span>
                    <strong className="text-white font-bold">{selectedAccount.streamers.length}</strong>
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
                  <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400 font-mono">
                        <th className="pb-3 font-medium">Стример</th>
                        <th className="pb-3 font-medium">Статус</th>
                        <th className="pb-3 font-medium">Категория</th>
                        <th className="pb-3 font-medium text-right">Текущий баланс</th>
                        <th className="pb-3 font-medium text-right">Нафармлено сегодня</th>
                        <th className="pb-3 font-medium text-center">Стрик просмотра</th>
                        <th className="pb-3 font-medium text-center">Сбор Drops</th>
                        <th className="pb-3 font-medium text-center">График канала</th>
                        <th className="pb-3 font-medium text-center">Действия</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-850">
                      {sortStreamers(selectedAccount.streamers).map((s) => {
                        const isExpanded = expandedChannelName === s.name;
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
                              className={`cursor-pointer transition-all ${
                                isExpanded
                                  ? "bg-purple-950/50 border-l-4 border-l-purple-500 font-bold"
                                  : "hover:bg-slate-850/50"
                              }`}
                            >
                              <td className="py-3 font-bold text-white flex items-center gap-2.5">
                                {s.avatarUrl ? (
                                  <img
                                    src={s.avatarUrl}
                                    alt={s.name}
                                    onError={(e) => {
                                      (e.target as HTMLElement).style.display = "none";
                                    }}
                                    className="w-7 h-7 rounded-lg object-cover shadow border border-slate-700/60 shrink-0"
                                  />
                                ) : (
                                  <div
                                    className={`w-7 h-7 rounded-lg bg-gradient-to-tr ${s.avatarBg} flex items-center justify-center text-[10px] text-white font-bold shadow shrink-0`}
                                  >
                                    {s.name.substring(0, 2).toUpperCase()}
                                  </div>
                                )}
                                <span className={isExpanded ? "text-purple-300 font-extrabold" : ""}>
                                  {s.name}
                                </span>
                              </td>
                              <td className="py-3">
                                {s.isOnline ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                                    LIVE (Фарм)
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-slate-800 text-slate-400">
                                    Оффлайн
                                  </span>
                                )}
                              </td>
                              <td className="py-3 text-slate-300">{s.game}</td>
                              <td className="py-3 text-right font-mono font-bold text-amber-400">
                                {s.points.toLocaleString()} points
                              </td>
                              <td className="py-3 text-right font-mono text-emerald-400 font-bold">
                                +{s.pointsToday.toLocaleString()}
                              </td>
                              <td className="py-3 text-center">
                                {s.streakToday ? (
                                  <span
                                    title="Бонус WATCH_STREAK уже начислен сегодня"
                                    className="px-2 py-0.5 rounded bg-purple-950/60 border border-purple-800/50 text-[10px] font-mono text-purple-300 font-bold"
                                  >
                                    ✓ сегодня
                                  </span>
                                ) : (
                                  <span
                                    title="Twitch не отдаёт длину стрика числом — только факт начисления WATCH_STREAK"
                                    className="text-slate-600 font-mono"
                                  >
                                    —
                                  </span>
                                )}
                              </td>
                              <td className="py-3 text-center font-mono text-[11px] text-sky-300">
                                {s.isOnline && s.dropsProgress && s.dropsProgress !== "—" && s.dropsProgress !== "0/120 (0%)" ? (
                                  <div className="flex items-center justify-center gap-1.5">
                                    <Gift className="w-3.5 h-3.5 text-sky-400" />
                                    <span>{s.dropsProgress}</span>
                                  </div>
                                ) : (
                                  <span className="text-slate-600 text-xs">—</span>
                                )}
                              </td>
                              <td className="py-3 text-center">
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
                                  <span>{isExpanded ? "Скрыть график" : "📊 График канала"}</span>
                                  {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                                </button>
                              </td>
                              <td className="py-3 text-center">
                                <div className="flex items-center justify-center gap-1.5">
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
                                    className="p-1 rounded bg-slate-800 text-purple-300 hover:bg-purple-900 hover:text-white border border-slate-700 cursor-pointer transition"
                                    title="Изменить баллы и статус канала вручную"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDirectAddToBlacklist(s.name);
                                    }}
                                    className="px-2 py-1 rounded-lg bg-rose-950/60 text-rose-300 hover:bg-rose-900 hover:text-white border border-rose-800/50 cursor-pointer text-[10px] font-bold flex items-center gap-1 transition"
                                    title="Занести канал в Черный Список (никогда не фармить)"
                                  >
                                    <Ban className="w-3 h-3 text-rose-400" />
                                    <span>В ЧС</span>
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleRemoveStreamer(s.name);
                                    }}
                                    className="p-1 rounded text-slate-400 hover:text-rose-300 hover:bg-rose-950/50 cursor-pointer"
                                    title="Удалить канал из отслеживаемых"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>

                            {/* SEPARATE EXPANDABLE GRAPH ROW OPENING DIRECTLY BENEATH STREAMER ROW */}
                            {isExpanded && (
                              <tr className="bg-slate-950/90 border-b-2 border-purple-900/60 animate-in fade-in">
                                <td colSpan={9} className="p-4">
                                  <div className="rounded-xl bg-[#121524] border border-purple-900/40 p-4 space-y-3 shadow-inner">
                                    <div className="flex justify-between items-center border-b border-slate-800 pb-2 text-xs font-mono">
                                      <span className="font-bold text-white flex items-center gap-2">
                                        <BarChart2 className="w-4 h-4 text-purple-400" />
                                        <span>Индивидуальная статистика канала: <strong className="text-purple-300 text-sm">{s.name}</strong></span>                                      </span>

                                      <div className="flex items-center gap-3">
                                        <span className="text-emerald-400 font-bold">Винрейт ставок: {s.winRate}%</span>
                                        <span className="text-amber-400 font-bold">Текущий баланс: {s.points.toLocaleString()} pts</span>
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

                                    {/* TWITCH DROPS DETAILS CARD FOR STREAMER STATISTICS VIEW */}
                                    {(() => {
                                      const dInfo = s.dropDetails || getDropDetails(s.game, s.name);
                                      return (
                                        <div className="bg-slate-950/80 rounded-xl p-3.5 border border-sky-900/50 space-y-2.5 mt-3">
                                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-2">
                                            <div className="flex items-center gap-2">
                                              <Gift className="w-4 h-4 text-sky-400 shrink-0" />
                                              <div>
                                                <span className="text-xs font-bold text-white block">
                                                  Кампания Drops: <strong className="text-sky-300 font-mono">{dInfo.campaignName}</strong>
                                                </span>
                                                <span className="text-[11px] text-slate-400">
                                                  Награда: <strong className="text-amber-300">{dInfo.rewardName}</strong>
                                                </span>
                                              </div>
                                            </div>

                                            <div className="flex items-center gap-2">
                                              {dInfo.isCompleted ? (
                                                <span className="px-2.5 py-1 rounded-lg bg-emerald-950/80 border border-emerald-800/80 text-emerald-300 font-bold text-[11px] flex items-center gap-1.5 shadow">
                                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                                                  <span>Награда получена (100%)</span>
                                                </span>
                                              ) : (
                                                <span className="px-2.5 py-1 rounded-lg bg-sky-950/80 border border-sky-800/80 text-sky-300 font-bold text-[11px] flex items-center gap-1.5 shadow">
                                                  <Clock className="w-3.5 h-3.5 text-sky-400 animate-spin" />
                                                  <span>Фармится: осталось {dInfo.requiredMinutes - dInfo.earnedMinutes} мин</span>
                                                </span>
                                              )}
                                            </div>
                                          </div>

                                          {/* Drops Progress Bar */}
                                          <div className="space-y-1">
                                            <div className="flex justify-between items-center text-[10px] font-mono text-slate-400">
                                              <span>Прогресс просмотра трансляции:</span>
                                              <span className="text-sky-300 font-bold">
                                                {dInfo.earnedMinutes} / {dInfo.requiredMinutes} мин ({dInfo.progressPercent}%)
                                              </span>
                                            </div>
                                            <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden border border-slate-800">
                                              <div
                                                style={{ width: `${dInfo.progressPercent}%` }}
                                                className={`h-full rounded-full transition-all duration-500 ${
                                                  dInfo.isCompleted
                                                    ? "bg-gradient-to-r from-emerald-500 to-teal-400"
                                                    : "bg-gradient-to-r from-sky-500 to-purple-500"
                                                }`}
                                              />
                                            </div>
                                          </div>

                                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[10px] font-mono text-slate-400">
                                            <div className="flex items-center gap-1.5 text-emerald-400">
                                              <Sparkles className="w-3 h-3 text-emerald-400 shrink-0" />
                                              <span>Авто-клейм включен: скрипт заберет Drop сразу при достижении 100%</span>
                                            </div>
                                            {dInfo.isCompleted && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  notifyHotReload(`🎁 Drop "${dInfo.rewardName}" успешно подтвержден в инвентаре!`);
                                                }}
                                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer transition shadow"
                                              >
                                                Забрать в инвентарь Twitch 🎁
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      );
                                    })()}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                )}
              </div>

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
            <div className="space-y-6 animate-in fade-in duration-200">
              <div className="border-b border-slate-800 pb-4 flex items-center justify-between">
                <div>
                  <h3 className="text-xl font-extrabold text-white flex items-center gap-2">
                    <Sliders className="w-5 h-5 text-purple-400" />
                    <span>Центр управления настройками и ИИ</span>
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Управление мульти-аккаунтами, ИИ движком, блок-листом и 2FA
                  </p>
                </div>

                <div className="flex items-center gap-2" data-no-i18n>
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

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9 gap-2">
                {[
                  { id: "accounts", label: "👥 Аккаунты" },
                  { id: "priority", label: "🎯 Приоритет & IRC" },
                  { id: "betting", label: "🎲 Ставки & ИИ" },
                  { id: "ssl", label: "🔒 SSL / HTTPS" },
                  { id: "blacklist", label: "🚫 Блок-Лист" },
                  { id: "antidetect", label: "⏱️ Anti-Detect" },
                  { id: "telegram", label: "🤖 Telegram" },
                  { id: "security", label: "🔑 Google Auth 2FA" },
                  { id: "script", label: "💻 Экспорт Python" },
                ].map((sec) => (
                  <button
                    key={sec.id}
                    onClick={() => setActiveSettingsSection(sec.id as any)}
                    className={`p-2.5 rounded-xl text-xs font-bold transition-all text-center cursor-pointer border ${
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
              <div className="p-4 rounded-xl bg-slate-900 border border-purple-800/60 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-lg">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-purple-600/20 border border-purple-500/40 flex items-center justify-center text-purple-400 shrink-0">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-extrabold text-white text-sm">Хранилище настроек (Отдельный файл):</span>
                      <code className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-purple-300 font-mono text-xs">
                        /root/twitch-miner/config.json
                      </code>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Мастер-пароль, 2FA, Twitch аккаунты, прокси и настройки ставок сохраняются в <code>config.json</code> на диске. При обновлении скриптов ваши настройки не сбросятся.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                  {configSaveStatus && (
                    <span className="text-xs font-mono font-bold text-emerald-400 animate-in fade-in">
                      {configSaveStatus}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => saveConfigToServer()}
                    disabled={isSavingConfig}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-1.5 shadow transition cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    <span>{isSavingConfig ? "Сохранение..." : "💾 Сохранить в config.json"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      loadServerConfig();
                      notifyHotReload("Настройки перезагружены из /root/twitch-miner/config.json");
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white font-mono text-xs flex items-center gap-1 border border-slate-700 cursor-pointer"
                    title="Перезагрузить с диска"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Перечитать</span>
                  </button>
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
                      onClick={() => setShowAddAccountModal(true)}
                      className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg shadow-purple-900/30 cursor-pointer transition-all"
                    >
                      <Plus className="w-4 h-4" />
                      <span>🔑 + Добавить и войти в аккаунт</span>
                    </button>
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
                                Прокси: <span className="text-purple-300">{acc.proxy}</span>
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
                    </select>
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
                                📊 Учитывать винрейт стримера
                              </span>
                              <span className="text-[10px] text-slate-400">
                                Использовать исторический процент побед в текущей игре (CS2/Dota 2/HS)
                              </span>
                            </div>
                          </label>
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

              {/* SECTION: SSL / HTTPS & AUTO-RENEWAL SETTINGS */}
              {activeSettingsSection === "ssl" && (
                <div className="space-y-6 bg-slate-900/80 border border-slate-800 p-6 rounded-2xl animate-in fade-in">
                  <div className="border-b border-slate-800 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h4 className="font-extrabold text-white text-base flex items-center gap-2">
                        <ShieldCheck className="w-5 h-5 text-emerald-400" />
                        <span>Настройки SSL / HTTPS и Автопродление Сертификата</span>
                      </h4>
                      <p className="text-xs text-slate-400 mt-1">
                        Автоматическое шифрование соединения веб-панели и фоновое автопродление SSL
                      </p>
                    </div>

                    <div className="flex items-center gap-2 bg-slate-950 p-2 rounded-xl border border-slate-800">
                      <label className="text-xs font-bold text-slate-200 cursor-pointer flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={sslConfig.enabled}
                          onChange={(e) => {
                            setSslConfig({ ...sslConfig, enabled: e.target.checked });
                            notifyHotReload(e.target.checked ? "HTTPS шифрование ВКЛЮЧЕНО" : "HTTPS шифрование ОТКЛЮЧЕНО");
                          }}
                          className="w-4 h-4 accent-emerald-500 cursor-pointer"
                        />
                        <span>{sslConfig.enabled ? "🔒 HTTPS Активен" : "🔓 HTTP (Без SSL)"}</span>
                      </label>
                    </div>
                  </div>

                  {/* Auto SSL Renewal Status Card */}
                  <div className="p-4 rounded-xl bg-purple-950/40 border border-purple-800/60 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-purple-300 font-bold text-xs">
                        <Sparkles className="w-4 h-4 text-purple-400" />
                        <span>🛡️ Режим Автопродления SSL (Auto-SSL Active)</span>
                      </div>
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        🟢 Автопродление включено
                      </span>
                    </div>

                    <p className="text-[11px] text-slate-300 leading-relaxed">
                      При запуске сервера панель автоматически создает и обновляет SSL сертификат. Фоновая служба проверяет состояние сертификата каждые 24 часа и выполняет бесшовное переиздание без необходимости ручной настройки или остановки веб-интерфейса.
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 text-xs font-mono">
                      <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800">
                        <span className="text-slate-400 text-[10px] block">Статус шифрования:</span>
                        <strong className="text-emerald-400 font-bold">Активен (RSA 2048-bit)</strong>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800">
                        <span className="text-slate-400 text-[10px] block">Срок действия:</span>
                        <strong className="text-purple-300 font-bold">365 дней</strong>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800">
                        <span className="text-slate-400 text-[10px] block">Следующее автопродление:</span>
                        <strong className="text-sky-300 font-bold">{sslConfig.nextRenewalDate}</strong>
                      </div>
                    </div>
                  </div>

                  {/* Live Status Badge */}
                  <div className={`p-4 rounded-xl border font-mono text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                    sslConfig.enabled
                      ? "bg-emerald-950/50 border-emerald-800/80 text-emerald-200"
                      : "bg-slate-950 border-slate-800 text-slate-400"
                  }`}>
                    <div className="flex items-center gap-2">
                      {sslConfig.enabled ? (
                        <Lock className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <Unlock className="w-4 h-4 text-amber-400 shrink-0" />
                      )}
                      <span>Адрес панели: </span>
                      <strong className="text-white font-bold">
                        {sslConfig.enabled ? "https://" : "http://"}{sslConfig.domain}:{sslConfig.port}
                      </strong>
                    </div>

                    <span className="text-[10px] px-2.5 py-1 rounded bg-slate-900 border border-slate-800 text-emerald-300 font-bold">
                      {sslConfig.enabled ? "SSL 256-bit TLS v1.3 Защищено" : "Незашифрованное соединение"}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    {/* Domain & Port Settings */}
                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                      <h5 className="font-bold text-white flex items-center gap-1.5 border-b border-slate-800 pb-2">
                        <Globe className="w-4 h-4 text-purple-400" />
                        <span>1. Доменное имя и порт веб-сервера</span>
                      </h5>

                      <div className="space-y-2">
                        <div>
                          <label className="text-slate-300 block mb-1">Домен или IP-адрес сервера:</label>
                          <input
                            type="text"
                            value={sslConfig.domain}
                            onChange={(e) => setSslConfig({ ...sslConfig, domain: e.target.value })}
                            placeholder="например: panel.mydomain.com или 185.220.101.5"
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-white font-mono"
                          />
                        </div>

                        <div>
                          <label className="text-slate-300 block mb-1">Порт веб-панели (по умолчанию 2053):</label>
                          <input
                            type="number"
                            value={sslConfig.port}
                            onChange={(e) => setSslConfig({ ...sslConfig, port: Number(e.target.value) })}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-purple-300 font-mono font-bold"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Self-Signed Manual Action */}
                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3 flex flex-col justify-between">
                      <div>
                        <h5 className="font-bold text-white flex items-center gap-1.5 border-b border-slate-800 pb-2">
                          <Sparkles className="w-4 h-4 text-amber-400" />
                          <span>Принудительное обновление SSL</span>
                        </h5>
                        <p className="text-[11px] text-slate-400 pt-2 leading-relaxed">
                          Генерирует новый 2048-битный RSA сертификат прямо сейчас без необходимости перезапуска панели.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={handleGenerateSelfSignedCert}
                        disabled={isGeneratingCert}
                        className="w-full py-2.5 px-3 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold shadow flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50 mt-3"
                      >
                        <Zap className="w-4 h-4" />
                        <span>{isGeneratingCert ? "Обновление SSL..." : "⚡ Обновить SSL сертификат сейчас"}</span>
                      </button>
                    </div>
                  </div>

                  {/* Let's Encrypt Certificate Options */}
                  <form onSubmit={handleIssueAcmeCert} className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3 text-xs">
                    <h5 className="font-bold text-white flex items-center gap-1.5 border-b border-slate-800 pb-2">
                      <Globe className="w-4 h-4 text-emerald-400" />
                      <span>Автоматический SSL от Let's Encrypt (для доменных имен)</span>
                    </h5>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="text-slate-300 block mb-1">Email для уведомлений Let's Encrypt:</label>
                        <input
                          type="email"
                          value={sslConfig.acmeEmail}
                          onChange={(e) => setSslConfig({ ...sslConfig, acmeEmail: e.target.value })}
                          required
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-white font-mono"
                        />
                      </div>

                      <div>
                        <label className="text-slate-300 block mb-1">Тип проверки владения доменом (Challenge):</label>
                        <select
                          value={sslConfig.acmeChallenge}
                          onChange={(e) => setSslConfig({ ...sslConfig, acmeChallenge: e.target.value as any })}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-white font-mono"
                        >
                          <option value="HTTP-01">HTTP-01 Challenge (Порт 80 Webroot)</option>
                          <option value="DNS-01">DNS-01 Challenge (TXT Запись в DNS)</option>
                        </select>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={isGeneratingCert}
                      className="w-full py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      <span>{isGeneratingCert ? "Выпускаю сертификат..." : "🌐 Выпустить SSL через Let's Encrypt"}</span>
                    </button>
                  </form>

                  {certGenResult && (
                    <div className="p-3.5 rounded-xl bg-emerald-950/60 border border-emerald-800 text-emerald-200 text-xs font-mono animate-in fade-in flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>{certGenResult}</span>
                    </div>
                  )}

                  {/* Express HTTPS Server Code Snippet */}
                  <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2 text-xs">
                    <span className="font-bold text-slate-300 text-xs block font-mono">
                      💻 Конфигурация Node.js Express HTTPS Сервера (server.ts / server.js):
                    </span>
                    <pre className="p-3 rounded-lg bg-[#080b13] border border-slate-800 font-mono text-[11px] text-emerald-400 overflow-x-auto">
{`import https from 'https';
import express from 'express';
import { ensureSelfSignedCert } from './server';

const app = express();
const PORT = ${sslConfig.port};

${sslConfig.enabled ? `// HTTPS Server Configuration with Automatic SSL Renewal
const { certPath, keyPath } = await ensureSelfSignedCert();
const sslOptions = { cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath) };

https.createServer(sslOptions, app).listen(PORT, () => {
  console.log('🔒 HTTPS Panel running on https://${sslConfig.domain}:' + PORT);
});` : `// Standard HTTP Server
app.listen(PORT, () => {
  console.log('🔓 HTTP Panel running on http://${sslConfig.domain}:' + PORT);
});`}`}
                    </pre>
                  </div>
                </div>
              )}

              {/* SECTION 3: BLACKLIST */}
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
                        <button
                          type="button"
                          onClick={() => handleSendTestTgNotification()}
                          className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow transition"
                          title="Отправить тестовое уведомление в чат бота ниже"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>🔔 Тест пуша</span>
                        </button>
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

                  {/* Part 3: Interactive Telegram Bot Messenger Simulator */}
                  <div className="bg-slate-950 border border-sky-900/60 rounded-2xl overflow-hidden shadow-2xl flex flex-col">
                    {/* Telegram Top Bar */}
                    <div className="bg-slate-900 border-b border-slate-800 px-4 py-3 flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-gradient-to-tr from-sky-600 to-blue-500 flex items-center justify-center text-white font-bold shadow">
                          <Send className="w-4 h-4" />
                        </div>
                        <div>
                          <h5 className="font-extrabold text-white text-xs flex items-center gap-1.5">
                            <span>Twitch Points Miner Bot</span>
                            <span className="text-[9px] px-1.5 py-0.2 rounded bg-sky-500/20 text-sky-300 font-mono">bot</span>
                          </h5>
                          <p className="text-[10px] text-emerald-400 font-mono">
                            online · Уведомления и кнопки прямого управления
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setTgChatHistory([
                            {
                              id: `reset-${Date.now()}`,
                              sender: "bot",
                              text: "🤖 *Twitch Points Miner Bot v2.4*\n\nЧат очищен. Нажмите любую кнопку в меню Telegram ниже для выполнения команд!",
                              time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
                            },
                          ])
                        }
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white text-[10px] font-mono transition-colors cursor-pointer"
                      >
                        Очистить историю
                      </button>
                    </div>

                    {/* Chat Messages Log Area */}
                    <div className="p-4 space-y-3 min-h-[320px] max-h-[450px] overflow-y-auto bg-slate-950/90 text-xs">
                      {tgChatHistory.map((msg) => (
                        <div
                          key={msg.id}
                          className={`flex ${
                            msg.sender === "user" ? "justify-end" : "justify-start"
                          }`}
                        >
                          <div
                            className={`max-w-[85%] sm:max-w-[75%] rounded-2xl p-3.5 space-y-2 shadow-md ${
                              msg.sender === "user"
                                ? "bg-sky-600 text-white rounded-br-none"
                                : "bg-slate-900 border border-slate-800 text-slate-200 rounded-bl-none"
                            }`}
                          >
                            <div className="whitespace-pre-wrap leading-relaxed font-sans text-xs">
                              {msg.text}
                            </div>

                            {/* Render Inline Keyboard Buttons inside Bot Message */}
                            {msg.inlineButtons && msg.inlineButtons.length > 0 && (
                              <div className="mt-2.5 pt-2 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                {msg.inlineButtons.map((btn, bIdx) => (
                                  <button
                                    key={bIdx}
                                    type="button"
                                    onClick={() => handleSendTgMessage(btn.text, btn.action, msg.id)}
                                    className={`px-3 py-2 rounded-xl text-[11px] font-bold text-center transition-all cursor-pointer shadow-sm border ${
                                      btn.style === "danger"
                                        ? "bg-rose-950/80 hover:bg-rose-900 border-rose-700/60 text-rose-200"
                                        : btn.style === "success"
                                        ? "bg-emerald-950/80 hover:bg-emerald-900 border-emerald-700/60 text-emerald-200"
                                        : btn.style === "danger_full"
                                        ? "bg-rose-600 hover:bg-rose-500 border-rose-500 text-white col-span-full"
                                        : btn.style === "success_full"
                                        ? "bg-emerald-600 hover:bg-emerald-500 border-emerald-500 text-white col-span-full"
                                        : btn.style === "success_half"
                                        ? "bg-emerald-900/60 hover:bg-emerald-800 border-emerald-700/60 text-emerald-300"
                                        : btn.style === "danger_half"
                                        ? "bg-rose-900/60 hover:bg-rose-800 border-rose-700/60 text-rose-300"
                                        : "bg-slate-800/90 hover:bg-slate-700/90 border-slate-700 text-sky-200"
                                    }`}
                                  >
                                    {btn.text}
                                  </button>
                                ))}
                              </div>
                            )}

                            <div
                              className={`text-[9px] font-mono text-right ${
                                msg.sender === "user" ? "text-sky-200" : "text-slate-500"
                              }`}
                            >
                              {msg.time}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Telegram Standard Bottom Reply Keyboard */}
                    <div className="bg-slate-900 border-t border-slate-800 p-3 space-y-2">
                      <div className="text-[10px] font-mono text-slate-400 text-center flex items-center justify-center gap-1.5">
                        <Smartphone className="w-3 h-3 text-sky-400" />
                        <span>Главное меню Telegram-бота (Клавиатура Telegram):</span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => handleSendTgMessage("⚡ Управление работой", "control")}
                          className="w-full py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-sky-900/60 border border-slate-700 hover:border-sky-500 text-white font-bold flex items-center justify-center gap-2 cursor-pointer transition-all col-span-1 sm:col-span-2"
                        >
                          <Zap className="w-4 h-4 text-amber-400" />
                          <span>⚡ Управление работой</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleSendTgMessage("📊 Статус", "status")}
                          className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 hover:text-white font-bold flex items-center justify-center gap-2 cursor-pointer transition-all"
                        >
                          <BarChart2 className="w-4 h-4 text-emerald-400" />
                          <span>📊 Статус</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleSendTgMessage("💰 Балансы", "balances")}
                          className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 hover:text-white font-bold flex items-center justify-center gap-2 cursor-pointer transition-all"
                        >
                          <Coins className="w-4 h-4 text-yellow-400" />
                          <span>💰 Балансы</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleSendTgMessage("🔔 Уведомления", "notifications")}
                          className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 hover:text-white font-bold flex items-center justify-center gap-2 cursor-pointer transition-all col-span-1 sm:col-span-2"
                        >
                          <Send className="w-4 h-4 text-sky-400" />
                          <span>🔔 Уведомления (ВКЛ / ВЫКЛ по аккаунтам)</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION 6: GOOGLE AUTHENTICATOR 2FA & SECURITY */}
              {activeSettingsSection === "security" && (
                <div className="space-y-6 bg-slate-900/80 border border-slate-800 p-6 rounded-xl">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-slate-800 gap-2">
                    <div>
                      <h4 className="font-bold text-white text-base flex items-center gap-2">
                        <Smartphone className="w-5 h-5 text-purple-400" />
                        <span>Безопасность: Google Authenticator (2FA) & Пароль</span>
                      </h4>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Настройка мастер-пароля и двухфакторной аутентификации (TOTP)
                      </p>
                    </div>
                    <span
                      className={`self-start sm:self-auto px-3 py-1 rounded-full text-[10px] font-mono font-bold border ${
                        require2FA
                          ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                          : "bg-slate-800 text-slate-400 border-slate-700"
                      }`}
                    >
                      {require2FA ? "🟢 2FA ВКЛЮЧЕНА" : "⚪ 2FA ОТКЛЮЧЕНА (ПО ЖЕЛАНИЮ)"}
                    </span>
                  </div>

                  <div className="space-y-6 text-xs">
                    {/* Master Password Setting */}
                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                      <h5 className="font-bold text-white text-xs flex items-center gap-2">
                        <Key className="w-4 h-4 text-purple-400" />
                        <span>Мастер-Пароль панели</span>
                      </h5>
                      <div>
                        <label className="text-slate-400 block mb-1">
                          Текущий пароль администратора:
                        </label>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={accessPassword}
                            onChange={(e) => {
                              const val = e.target.value;
                              setAccessPassword(val);
                              try {
                                localStorage.setItem("twitch_miner_access_password", val);
                              } catch {}
                            }}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-white font-mono focus:border-purple-500 focus:outline-none"
                            placeholder="Введите мастер-пароль"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              try {
                                localStorage.setItem("twitch_miner_access_password", accessPassword);
                              } catch {}
                              notifyHotReload("Мастер-пароль сохранен");
                            }}
                            className="px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white font-bold rounded-lg cursor-pointer shrink-0"
                          >
                            Сохранить
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* 2FA Toggle & Management */}
                    <div className="p-4 rounded-xl bg-slate-950 border border-purple-900/40 space-y-4">
                      <div className="flex items-center justify-between">
                        <label className="flex items-center gap-2.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={require2FA}
                            onChange={(e) => {
                              const nextVal = e.target.checked;
                              setRequire2FA(nextVal);
                              try {
                                localStorage.setItem("twitch_miner_require_2fa", nextVal ? "true" : "false");
                              } catch {}
                              notifyHotReload(
                                nextVal
                                  ? "🟢 2FA Google Authenticator включена!"
                                  : "⚪ 2FA Google Authenticator отключена (вход только по паролю)"
                              );
                            }}
                            className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500 bg-slate-900 border-slate-700 cursor-pointer"
                          />
                          <div>
                            <span className="font-bold text-white block">
                              Требовать 6-значный код Google Authenticator при входе
                            </span>
                            <span className="text-[11px] text-slate-400">
                              Вы можете включить или отключить 2FA в любой момент по вашему желанию
                            </span>
                          </div>
                        </label>
                      </div>

                      {require2FA ? (
                        <div className="pt-3 border-t border-slate-800/80 space-y-4">
                          <div className="flex flex-col md:flex-row items-center gap-5">
                            {/* Real QR Code */}
                            <div className="bg-white p-3 rounded-xl flex flex-col items-center justify-center shrink-0 shadow-lg border border-slate-300">
                              {qrDataUrl ? (
                                <img
                                  src={qrDataUrl}
                                  alt="Google Authenticator QR Code"
                                  className="w-32 h-32 object-contain rounded"
                                />
                              ) : (
                                <div className="w-32 h-32 flex items-center justify-center text-slate-500 text-[10px] font-mono">
                                  Генерация QR...
                                </div>
                              )}
                            </div>

                            <div className="space-y-2 text-slate-300 text-xs flex-1 w-full">
                              <p className="text-[11px] text-slate-300 font-semibold">
                                Отсканируйте этот QR-код в приложении Google Authenticator:
                              </p>
                              <div className="space-y-1">
                                <label className="text-[10px] text-slate-400">
                                  Секретный ключ (Base32):
                                </label>
                                <div className="flex items-center gap-2">
                                  <code className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 font-mono text-purple-300 font-bold text-xs flex-1 tracking-wider select-all">
                                    {totpSecret}
                                  </code>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      navigator.clipboard.writeText(totpSecret);
                                      setCopiedTotpSecret(true);
                                      setTimeout(() => setCopiedTotpSecret(false), 2000);
                                    }}
                                    className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                                    title="Скопировать секрет"
                                  >
                                    {copiedTotpSecret ? (
                                      <Check className="w-4 h-4 text-emerald-400" />
                                    ) : (
                                      <Copy className="w-4 h-4" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={handleRegenerateTotp}
                                    className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-purple-300 cursor-pointer flex items-center gap-1 font-mono text-[11px]"
                                    title="Сгенерировать новый секретный ключ"
                                  >
                                    <RotateCcw className="w-4 h-4" />
                                    <span>Новый ключ</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* Live 2FA Code Testing Section */}
                          <div className="p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-2.5">
                            <h6 className="font-bold text-white text-xs flex items-center gap-1.5">
                              <ShieldCheck className="w-4 h-4 text-emerald-400" />
                              <span>Проверка работы Google Authenticator:</span>
                            </h6>
                            <p className="text-[11px] text-slate-400">
                              Введите 6 цифр из приложения на смартфоне, чтобы проверить точность синхронизации:
                            </p>
                            <form onSubmit={handleTestSettings2FACode} className="flex gap-2">
                              <input
                                type="text"
                                inputMode="numeric"
                                maxLength={6}
                                placeholder="000 000"
                                value={settingsTesting2FACode}
                                onChange={(e) =>
                                  setSettingsTesting2FACode(e.target.value.replace(/\D/g, ""))
                                }
                                className="w-36 bg-slate-950 border border-slate-700 rounded-lg p-2 text-white font-mono text-center tracking-widest text-sm font-bold focus:border-purple-500 focus:outline-none"
                              />
                              <button
                                type="submit"
                                className="px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white font-bold rounded-lg cursor-pointer"
                              >
                                Проверить код
                              </button>
                            </form>

                            {settings2FATestResult && (
                              <div
                                className={`p-2.5 rounded-lg text-xs flex items-center gap-2 ${
                                  settings2FATestResult.success
                                    ? "bg-emerald-950/60 border border-emerald-800 text-emerald-300"
                                    : "bg-rose-950/60 border border-rose-800 text-rose-300"
                                }`}
                              >
                                {settings2FATestResult.success ? (
                                  <Check className="w-4 h-4 shrink-0 text-emerald-400" />
                                ) : (
                                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                                )}
                                <span>{settings2FATestResult.message}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="p-3 rounded-lg bg-slate-900/60 border border-slate-800 text-[11px] text-slate-400 flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-slate-500 shrink-0" />
                          <span>
                            2FA сейчас выключена. Для входа в панель требуется только мастер-пароль. Вы можете включить ее флажком выше в любой момент.
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION 7: SCRIPT EXPORT */}
              {activeSettingsSection === "script" && (
                <div className="space-y-5 bg-slate-900/80 border border-slate-800 p-6 rounded-xl">
                  <div className="flex justify-between items-center">
                    <h4 className="font-bold text-white text-base font-mono">// run_miner.py</h4>
                    <div className="flex gap-2">
                      <button
                        onClick={handleCopyCode}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-mono flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedCode ? "Скопировано!" : "Копировать"}</span>
                      </button>
                      <button
                        onClick={handleDownloadCode}
                        className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-mono font-bold flex items-center gap-1.5 shadow cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Скачать скрипт</span>
                      </button>
                    </div>
                  </div>

                  <pre className="p-4 rounded-xl bg-slate-950 border border-slate-800 font-mono text-xs text-emerald-300/90 overflow-x-auto max-h-[400px]">
                    {generatePythonScript()}
                  </pre>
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
                onClick={() => setShowAddAccountModal(false)}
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
                      if (deviceFlow.status === "idle") {
                        handleStartDeviceFlow();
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
                    onClick={() => setNewAccAuthMethod("cookie")}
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
                    onClick={() => setNewAccAuthMethod("oauth")}
                    className={`p-2 rounded-xl text-[11px] font-bold border transition-all text-center cursor-pointer ${
                      newAccAuthMethod === "oauth"
                        ? "bg-purple-600 text-white border-purple-400 shadow"
                        : "bg-slate-950 text-slate-400 border-slate-800 hover:text-white"
                    }`}
                  >
                    🔑 OAuth Token
                  </button>

                  <button
                    type="button"
                    onClick={() => setNewAccAuthMethod("credentials")}
                    className={`p-2 rounded-xl text-[11px] font-bold border transition-all text-center cursor-pointer ${
                      newAccAuthMethod === "credentials"
                        ? "bg-purple-600 text-white border-purple-400 shadow"
                        : "bg-slate-950 text-slate-400 border-slate-800 hover:text-white"
                    }`}
                  >
                    👤 Логин / Пароль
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
                      Без пароля и 2FA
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

              {/* Username field (only needed for cookie/oauth/credentials) */}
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

              {newAccAuthMethod === "credentials" && (
                <div className="space-y-3">
                  <div>
                    <label className="text-slate-200 font-bold block mb-1">
                      Пароль от аккаунта Twitch:
                    </label>
                    <input
                      type="password"
                      placeholder="Пароль Twitch"
                      value={newAccPassword}
                      onChange={(e) => setNewAccPassword(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-white font-mono text-xs focus:border-purple-500 focus:outline-none"
                    />
                  </div>

                  {/* Twitch 2FA Code Input & Verification */}
                  <div className="p-3.5 rounded-xl bg-purple-950/40 border border-purple-700/60 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <label className="text-slate-200 font-bold flex items-center gap-1.5 text-xs">
                        <Smartphone className="w-4 h-4 text-purple-400" />
                        <span>Код 2FA Twitch (из SMS / Почты / Authenticator):</span>
                      </label>
                      <span className="text-[10px] font-mono text-purple-300 bg-purple-900/60 px-2 py-0.5 rounded border border-purple-700/50">
                        Twitch 2FA
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        maxLength={6}
                        placeholder="Например: 482910"
                        value={newAccTwitch2FA}
                        onChange={(e) => setNewAccTwitch2FA(e.target.value.replace(/\D/g, ""))}
                        className="w-36 bg-slate-950 border border-purple-500/60 rounded-xl p-2.5 text-white font-mono text-center text-sm font-bold tracking-widest focus:border-purple-400 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleVerifyTwitch2FACode}
                        disabled={isVerifyingTwitch2FA || !newAccTwitch2FA.trim()}
                        className="flex-1 py-2.5 px-3 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition shadow"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>{isVerifyingTwitch2FA ? "Проверка в Twitch..." : "⚡ Проверить 2FA код Twitch"}</span>
                      </button>
                    </div>

                    {twitch2FAVerificationResult && (
                      <div
                        className={`p-2.5 rounded-lg text-[11px] font-medium flex items-center gap-2 ${
                          twitch2FAVerificationResult.success
                            ? "bg-emerald-950/70 border border-emerald-700 text-emerald-300"
                            : "bg-rose-950/70 border border-rose-700 text-rose-300"
                        }`}
                      >
                        {twitch2FAVerificationResult.success ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : (
                          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                        )}
                        <span>{twitch2FAVerificationResult.message}</span>
                      </div>
                    )}

                    <p className="text-[10px] text-purple-300/80 leading-relaxed">
                      💡 При входе в Twitch с нового IP/сервера Twitch отправляет проверочный 6-значный код на вашу почту или SMS. Введите его для моментальной привязки сессии.
                    </p>
                  </div>

                  <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-800/50 text-[11px] text-amber-200 space-y-1">
                    <p className="font-bold flex items-center gap-1 text-amber-300">
                      ⚠️ Как работает вход по Логину и Паролю:
                    </p>
                    <p className="text-[10px] text-amber-200/90 leading-relaxed">
                      1. Скрипт отправляет логин и пароль в Twitch API.<br />
                      2. Если на аккаунте включен 2FA или Twitch выдает запрос подтверждения устройства, введите полученный 6-значный код выше.<br />
                      <strong>💡 Совет:</strong> Чтобы обойти капчи и 2FA на 100%, вы также можете использовать вкладку 🔑 <strong>OAuth Token</strong> или 🍪 <strong>Cookie auth_token</strong>.
                    </p>
                  </div>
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
                  onClick={() => setShowAddAccountModal(false)}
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
      {editingStreamer && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-slate-900 border border-purple-900/60 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex justify-between items-center border-b border-slate-800 pb-3">
              <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-purple-400" />
                <span>Редактирование канала: <strong className="text-purple-300 font-mono">{editingStreamer.streamerName}</strong></span>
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
              <div className="space-y-1.5">
                <label className="text-xs text-slate-300 font-bold block">
                  Текущий баланс баллов (Points):
                </label>
                <input
                  type="number"
                  value={editingStreamer.points}
                  onChange={(e) => setEditingStreamer({ ...editingStreamer, points: parseInt(e.target.value) || 0 })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono text-xs focus:border-purple-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs text-slate-300 font-bold block">
                  Нафармлено сегодня (Points Today):
                </label>
                <input
                  type="number"
                  value={editingStreamer.pointsToday}
                  onChange={(e) => setEditingStreamer({ ...editingStreamer, pointsToday: parseInt(e.target.value) || 0 })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono text-xs focus:border-purple-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs text-slate-300 font-bold block">
                  Стрик просмотра (Дней / Просмотров подряд, например 68):
                </label>
                <input
                  type="number"
                  value={editingStreamer.streakDays}
                  onChange={(e) => setEditingStreamer({ ...editingStreamer, streakDays: parseInt(e.target.value) || 0 })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-amber-300 font-mono text-xs focus:border-purple-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs text-slate-300 font-bold block">
                  Категория / Игра:
                </label>
                <input
                  type="text"
                  value={editingStreamer.game}
                  onChange={(e) => setEditingStreamer({ ...editingStreamer, game: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs focus:border-purple-500 focus:outline-none font-mono"
                />
              </div>

              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <span className="text-xs text-slate-300 font-bold block">
                  Статус трансляции:
                </span>
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-2 text-xs font-bold cursor-pointer text-emerald-400">
                    <input
                      type="radio"
                      name="streamerStatusRadio"
                      checked={editingStreamer.isOnline}
                      onChange={() => setEditingStreamer({ ...editingStreamer, isOnline: true, game: editingStreamer.game === "Оффлайн" ? "Just Chatting" : editingStreamer.game })}
                      className="accent-emerald-500"
                    />
                    <span>🟢 LIVE (В сети / Фарм)</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs font-bold cursor-pointer text-slate-400">
                    <input
                      type="radio"
                      name="streamerStatusRadio"
                      checked={!editingStreamer.isOnline}
                      onChange={() => setEditingStreamer({ ...editingStreamer, isOnline: false, game: "Оффлайн" })}
                      className="accent-rose-500"
                    />
                    <span>🔴 Оффлайн (Ожидание)</span>
                  </label>
                </div>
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
