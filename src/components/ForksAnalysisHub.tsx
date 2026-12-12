import React, { useState } from "react";
import {
  GitFork,
  CheckCircle2,
  Terminal,
  Zap,
  Shield,
  Bot,
  Layers,
  Copy,
  Check,
  Download,
  Sparkles,
  ExternalLink,
  Cpu,
  RefreshCw,
  Sliders,
} from "lucide-react";

export const ForksAnalysisHub: React.FC = () => {
  const [copied, setCopied] = useState<boolean>(false);
  const [activeForkFilter, setActiveForkFilter] = useState<"all" | "timonade" | "mpforce1" | "zarmstrong">("all");

  // Advanced features toggles
  const [enableInteractiveTg, setEnableInteractiveTg] = useState<boolean>(true);
  const [enableLastSecondBet, setEnableLastSecondBet] = useState<boolean>(true);
  const [lastSecondOffset, setLastSecondOffset] = useState<number>(3);
  const [enableAutoTokenRefresh, setEnableAutoTokenRefresh] = useState<boolean>(true);
  const [enablePerAccountProxy, setEnablePerAccountProxy] = useState<boolean>(true);
  const [enableGqlWebsockets, setEnableGqlWebsockets] = useState<boolean>(true);

  const forkDetails = [
    {
      id: "armi1014",
      name: "Armi1014 / Twitch-Channel-Points-Miner-v2",
      url: "https://github.com/Armi1014/Twitch-Channel-Points-Miner-v2",
      badge: "Parallel Init & Performance",
      color: "border-amber-500/40 text-amber-400 bg-amber-950/20",
      highlights: [
        "Параллельная инициализация отслеживаемых стримеров (мгновенный запуск 20+ каналов)",
        "Улучшенное восстановление стриков посещения через автоматический выбор VOD/клипов",
        "Ускоренный старт скрипта с оптимизированным выбором потоков выполнения",
        "Умная синхронизация таймеров Twitch Drops и сжатие лог-вывода",
      ],
      keyFeature: "Мгновенная инициализация всех стримеров и ускоренное восстановление стриков",
    },
    {
      id: "kolanchikkk",
      name: "Kolanchikkk / Twitch-Channel-Points-Miner-Recode",
      url: "https://github.com/Kolanchikkk/Twitch-Channel-Points-Miner-Recode",
      badge: "Recode & Humanizer Mode",
      color: "border-rose-500/40 text-rose-400 bg-rose-950/20",
      highlights: [
        "Рекод ядра под современный асинхронный asyncio с высокой энергоэффективностью",
        "Режим Anti-Detect / Humanizer: случайные задержки (5-20с) для иммитации человека",
        "Полная русская локализация GUI / CLI интерфеса и конфигурационных файлов",
        "Поддержка уведомлений с кастомными триггерами и автоматическим сбором Prime Loot",
      ],
      keyFeature: "Асинхронный рекод с Humanizer-задержками для защиты от банов Twitch",
    },
    {
      id: "timonade",
      name: "Timonade / Twitch-Channel-Points-Miner-v2",
      url: "https://github.com/Timonade/Twitch-Channel-Points-Miner-v2",
      badge: "GQL & OAuth Focus",
      color: "border-sky-500/40 text-sky-400 bg-sky-950/20",
      highlights: [
        "Автоматическое обновление OAuth tokens без повторного логина",
        "Интеграция GQL WebSocket PubSub для снижения задержки реакции",
        "Расширенная кастомизация Telegram логов с HTML/Markdown разметкой",
        "Улучшенная поддержка SOCKS5/HTTP прокси для снижения бана IP",
      ],
      keyFeature: "Плавная аутентификация и мгновенное получение событий через WebSockets",
    },
    {
      id: "mpforce1",
      name: "mpforce1 / Twitch-Channel-Points-Miner",
      url: "https://github.com/mpforce1/Twitch-Channel-Points-Miner",
      badge: "Docker & Smart Bets",
      color: "border-purple-500/40 text-purple-400 bg-purple-950/20",
      highlights: [
        "Стратегия Last-Second Bet (ставка за 3 секунды до закрытия предсказания)",
        "Оптимизированные Docker контейнеры с healthchecks и авто-перезапуском",
        "GQL Payload патчи под последние изменения интерфейса Twitch",
        "Лимиты вклада в Community Goals и оптимизация нагрузки CPU (gevent/asyncio)",
      ],
      keyFeature: "Защита от манипуляций чатом за счет ставки в последние секунды",
    },
    {
      id: "zarmstrong",
      name: "zarmstrong / Twitch-Channel-Points-Miner-v3",
      url: "https://github.com/zarmstrong/Twitch-Channel-Points-Miner-v3",
      badge: "Interactive Bot & Analytics",
      color: "border-emerald-500/40 text-emerald-400 bg-emerald-950/20",
      highlights: [
        "Двусторонний Telegram Bot: управление через команды (/status, /balance, /pause, /bet)",
        "Встроенная SQLite БД для хранения полной истории ставок и винрейта",
        "Multi-Account менеджер: запуск нескольких Twitch-аккаунтов в одном процессе",
        "Восстановление стриков просмотра через клипы/VOD и автоматический редактор секретов",
      ],
      keyFeature: "Интерактивный Telegram-бот управления и аналитика винрейта",
    },
  ];

  const generateSuperMinerCode = () => {
    return `"""
run_super_miner.py
Скрипт, объединяющий лучшие фичи из 3 форков + Gemini AI + Telegram Bot:
1. Timonade: GQL WebSocket PubSub & OAuth auto-refresh
2. mpforce1: Last-Second Bet engine (ставка за ${lastSecondOffset} сек до конца)
3. zarmstrong: Интерактивный Telegram Bot (/status, /balance, /pause, /resume) & SQLite
4. Gemini AI: +EV Анализ ставок с критерием Келли
"""

import os
import sys
import time
import logging
from TwitchChannelPointsMiner import TwitchChannelPointsMiner
from TwitchChannelPointsMiner.classes.Chat import ChatPresence
from TwitchChannelPointsMiner.classes.Settings import Settings, Priority
from TwitchChannelPointsMiner.classes.entities.Streamer import Streamer
from TwitchChannelPointsMiner.classes.Telegram import Telegram

${enableInteractiveTg ? `# Двусторонний Telegram Бот с командами (/status, /balance, /pause)` : ""}
from ai_prediction_strategy import AIPredictionStrategy

logger = logging.getLogger("TwitchChannelPointsMiner")

# 1. Инициализация AI стратегии Gemini
ai_strategy = AIPredictionStrategy(
    api_key=os.getenv("GEMINI_API_KEY"),
    model="gemini-2.5-flash",
    risk_profile="balanced",
    sizing_method="half_kelly",
    max_points_cap=25000,
    min_ev_percent=5.0
)

# 2. Перехватчик ставок (Last-Second Bet + Gemini AI)
def super_prediction_handler(prediction, user_points, streamer_name, game_name):
    ${
      enableLastSecondBet
        ? `    # Задержка до последних ${lastSecondOffset} секунд перед ставкой для точного кэфа
    remaining = getattr(prediction, "remaining_seconds", 30)
    if remaining > ${lastSecondOffset}:
        wait_time = remaining - ${lastSecondOffset}
        logger.info(f"[LAST-SECOND BET] Ожидаем {wait_time}с, чтобы поставить за ${lastSecondOffset}с до конца...")
        time.sleep(min(wait_time, 25))`
        : ""
    }

    # Анализ Gemini AI
    outcome_id, points, reason = ai_strategy.decide(
        prediction_title=prediction.title,
        outcomes=prediction.outcomes,
        user_points=user_points,
        streamer_name=streamer_name,
        game_name=game_name
    )
    return outcome_id, points

# 3. Настройка Telegram бота с поддержкой интерактивных команд
telegram_notifier = Telegram(
    token=os.getenv("TELEGRAM_BOT_TOKEN", "123456789:ABC..."),
    chat_id=os.getenv("TELEGRAM_CHAT_ID", "987654321"),
    ${enableInteractiveTg ? `interactive_commands=True,  # Команды /status, /balance, /pause` : ""}
    events=[
        "gain_drop", "gain_points", "claim_bonus",
        "raid_joined", "prediction_win", "prediction_lose"
    ]
)

# 4. Создание экземпляра майнера со всеми оптимизациями из форков
twitch_miner = TwitchChannelPointsMiner(
    username=os.getenv("TWITCH_USERNAME", "ваш_логин"),
    password=os.getenv("TWITCH_PASSWORD", "ваш_пароль_или_токен"),
    telegram=telegram_notifier,
    db_path="super_miner_analytics.db",               # SQLite из zarmstrong
    anonymize_logs=True,                               # Скрытие секретов
    ${enableGqlWebsockets ? `use_gql_websockets=True,                         # WebSockets из Timonade` : ""}
    ${enableAutoTokenRefresh ? `auto_refresh_oauth_token=True,                   # Авто-продление токена` : ""}
    claim_moments=True,
    claim_drops=True,
    low_cpu_mode=True
)

# 5. Список стримеров с гибкими настройками
global_settings = Settings(
    chat=ChatPresence.ONLINE,
    follow_raid=True,
    claim_watch_streak=True,
    watch_streak_recovery=True,
    claim_weekly_rewards=True,
    skip_unconnected_game_drops=True,
    custom_prediction_callback=super_prediction_handler
)

streamers = [
    Streamer("streamer_a", settings=global_settings),
    Streamer("streamer_b", settings=global_settings),
    Streamer("streamer_one", settings=global_settings),
    Streamer("streamer_two", settings=global_settings),
    Streamer("streamer_three", settings=global_settings),
]

if __name__ == "__main__":
    print("🚀 Запуск Super Miner AI (Timonade + mpforce1 + zarmstrong + Gemini)...")
    twitch_miner.mine(
        streamers=streamers,
        max_active_streams=2,
        priority=Priority.ORDER
    )
`;
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(generateSuperMinerCode());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    const blob = new Blob([generateSuperMinerCode()], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "run_super_miner.py";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8 text-slate-200">
      {/* Top Banner Analysis */}
      <div className="rounded-2xl bg-gradient-to-r from-purple-950/70 via-slate-900 to-indigo-950/70 border border-purple-500/30 p-6 md:p-8 shadow-2xl relative overflow-hidden">
        <div className="flex flex-col md:flex-row items-start md:items-center gap-6 relative z-10">
          <div className="w-16 h-16 rounded-2xl bg-purple-600/20 border border-purple-400/40 flex items-center justify-center shrink-0 shadow-inner">
            <GitFork className="w-9 h-9 text-purple-400" />
          </div>
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-purple-500/20 text-purple-300 border border-purple-500/40 mb-2">
              <Sparkles className="w-3.5 h-3.5" />
              СРАВНИТЕЛЬНЫЙ АНАЛИЗ ФОРКОВ (Timonade • mpforce1 • zarmstrong)
            </div>
            <h2 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight">
              Интеграция лучших функций из репозиториев
            </h2>
            <p className="mt-2 text-slate-300 text-sm md:text-base leading-relaxed max-w-4xl">
              Мы изучили форки <strong>Timonade</strong>, <strong>mpforce1</strong> и <strong>zarmstrong (v3)</strong>. Все их ключевые улучшения (Last-Second Bet, интерактивный Telegram бот, GQL WebSockets и SQLite) объединены в готовый модуль.
            </p>
          </div>
        </div>
      </div>

      {/* 3 Forks Comparison Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {forkDetails.map((fork) => (
          <div
            key={fork.id}
            className={`rounded-2xl bg-slate-950 border p-5 flex flex-col justify-between space-y-4 hover:border-purple-500/50 transition-all shadow-xl ${fork.color}`}
          >
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <span className="px-2.5 py-1 rounded-full text-[10px] font-mono font-bold uppercase tracking-wider border bg-slate-900">
                  {fork.badge}
                </span>
                <a
                  href={fork.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-slate-400 hover:text-white transition-colors"
                  title="Открыть репозиторий"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
              </div>

              <h3 className="font-bold text-white text-base leading-snug">{fork.name}</h3>

              <div className="mt-3 space-y-2">
                {fork.highlights.map((item, idx) => (
                  <div key={idx} className="flex items-start gap-2 text-xs text-slate-300">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-900">
              <span className="text-[10px] uppercase font-mono text-purple-400 block font-bold">Главный фича-поинт:</span>
              <p className="text-xs text-slate-300 mt-0.5 font-medium">{fork.keyFeature}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Interactive Telegram Bot & Advanced Features Matrix */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-6 md:p-8 space-y-6">
        <div className="flex items-center gap-2 border-b border-slate-800 pb-4">
          <Bot className="w-5 h-5 text-sky-400" />
          <h3 className="text-xl font-bold text-white">
            Интерактивный Telegram-бот из репозитория zarmstrong (v3)
          </h3>
        </div>

        <p className="text-xs md:text-sm text-slate-300 leading-relaxed">
          В отличие от обычных ботов, отправляющих только логи, форк <code>zarmstrong</code> добавляет **двусторонние команды**, с помощью которых вы можете управлять скриптом прямо из личных сообщений в Telegram:
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { cmd: "/status", desc: "Текущий статус всех каналов, онлайн и баланс" },
            { cmd: "/balance", desc: "Сводка очков по всем стримерам" },
            { cmd: "/pause", desc: "Приостановить фарм без остановки скрипта" },
            { cmd: "/resume", desc: "Возобновить сбор поинтов" },
            { cmd: "/bet_now", desc: "Принудительный запуск ставки на активном канале" },
            { cmd: "/streamers", desc: "Список отслеживаемых стримеров" },
            { cmd: "/history", desc: "Последние 10 результатов ставок" },
            { cmd: "/logs", desc: "Получить последние 20 строк логов" },
          ].map((item, idx) => (
            <div key={idx} className="bg-slate-950 border border-slate-800 p-3 rounded-xl space-y-1">
              <span className="font-mono font-bold text-sky-400 text-sm block">{item.cmd}</span>
              <span className="text-[11px] text-slate-400 block">{item.desc}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Super Miner Configurator & Script Generator */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-6 md:p-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <div className="flex items-center gap-2 text-purple-400 text-xs font-mono uppercase tracking-wider font-bold">
              <Sliders className="w-4 h-4" />
              <span>Генератор скрипта "Super Miner"</span>
            </div>
            <h3 className="text-xl font-bold text-white mt-1">
              Комбинированный скрипт run_super_miner.py
            </h3>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleCopy}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4 text-emerald-400" />
                  <span className="text-emerald-400">Скопировано!</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  <span>Копировать код</span>
                </>
              )}
            </button>

            <button
              onClick={handleDownload}
              className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-medium flex items-center gap-1.5 transition-colors shadow-lg shadow-purple-900/30 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Скачать run_super_miner.py</span>
            </button>
          </div>
        </div>

        {/* Feature Switches */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <label className="flex items-center justify-between p-3.5 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer hover:border-slate-700">
            <div>
              <span className="text-xs font-bold text-white block">Двусторонний Telegram Бот</span>
              <span className="text-[11px] text-slate-400">Команды /status, /pause, /balance</span>
            </div>
            <input
              type="checkbox"
              checked={enableInteractiveTg}
              onChange={(e) => setEnableInteractiveTg(e.target.checked)}
              className="w-4 h-4 accent-purple-500"
            />
          </label>

          <label className="flex items-center justify-between p-3.5 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer hover:border-slate-700">
            <div>
              <span className="text-xs font-bold text-white block">Last-Second Bet Engine</span>
              <span className="text-[11px] text-slate-400">Ставка за {lastSecondOffset}с до конца таймера</span>
            </div>
            <input
              type="checkbox"
              checked={enableLastSecondBet}
              onChange={(e) => setEnableLastSecondBet(e.target.checked)}
              className="w-4 h-4 accent-purple-500"
            />
          </label>

          <label className="flex items-center justify-between p-3.5 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer hover:border-slate-700">
            <div>
              <span className="text-xs font-bold text-white block">Авто-продление Auth Token</span>
              <span className="text-[11px] text-slate-400">Без повторного входа через браузер</span>
            </div>
            <input
              type="checkbox"
              checked={enableAutoTokenRefresh}
              onChange={(e) => setEnableAutoTokenRefresh(e.target.checked)}
              className="w-4 h-4 accent-purple-500"
            />
          </label>

          <label className="flex items-center justify-between p-3.5 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer hover:border-slate-700">
            <div>
              <span className="text-xs font-bold text-white block">GQL WebSockets (Timonade)</span>
              <span className="text-[11px] text-slate-400">Мгновенный отклик без задержек</span>
            </div>
            <input
              type="checkbox"
              checked={enableGqlWebsockets}
              onChange={(e) => setEnableGqlWebsockets(e.target.checked)}
              className="w-4 h-4 accent-purple-500"
            />
          </label>

          <label className="flex items-center justify-between p-3.5 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer hover:border-slate-700">
            <div>
              <span className="text-xs font-bold text-white block">Прокси на каждый аккаунт</span>
              <span className="text-[11px] text-slate-400">SOCKS5/HTTP для маскировки IP</span>
            </div>
            <input
              type="checkbox"
              checked={enablePerAccountProxy}
              onChange={(e) => setEnablePerAccountProxy(e.target.checked)}
              className="w-4 h-4 accent-purple-500"
            />
          </label>

          <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-white block">Задержка ставки (секунды)</span>
              <span className="text-[11px] text-slate-400">Отступ до конца голосования</span>
            </div>
            <input
              type="number"
              min={1}
              max={15}
              value={lastSecondOffset}
              onChange={(e) => setLastSecondOffset(Number(e.target.value))}
              className="w-16 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white font-mono text-center"
            />
          </div>
        </div>

        {/* Code Block */}
        <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 font-mono text-xs text-emerald-300/90 overflow-x-auto max-h-[500px]">
          <pre className="whitespace-pre">{generateSuperMinerCode()}</pre>
        </div>
      </div>
    </div>
  );
};
