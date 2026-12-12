import React, { useState } from "react";
import {
  Send,
  Sparkles,
  Check,
  Copy,
  Terminal,
  Play,
  RotateCcw,
} from "lucide-react";

export const TelegramNotificationHub: React.FC = () => {
  const [selectedEventType, setSelectedEventType] = useState<
    "watch" | "claim" | "raid" | "prediction_tcpm" | "ai_prediction" | "ai_skip"
  >("ai_prediction");

  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [botToken, setBotToken] = useState<string>("");
  const [chatId, setChatId] = useState<string>("");
  const [isSendingTest, setIsSendingTest] = useState<boolean>(false);
  const [testStatus, setTestStatus] = useState<string | null>(null);

  // Exact authentic TCPM Telegram message samples based on official screenshot format
  const messagesData = {
    ai_prediction: {
      tag: "📊 EventPrediction (Gemini AI)",
      body: `📊 EventPrediction (Gemini AI): viewer_example (23.47k points) - ТОП 1, ПОБЕДА, +100$, СУШИ СЮДА - Decision: 1: НЕТ (PINK) - Result: WIN, Gained: +85`,
      time: "23:33",
      desc: "Ставка ИИ с решением, исходом и начисленными поинтами",
    },
    ai_skip: {
      tag: "📊 EventPrediction (Gemini AI - SKIP)",
      body: `📊 EventPrediction (Gemini AI): streamer_one (2.04M points) - Приедет ли доставка за 30 минут? - Decision: SKIP (EV: -38.5%, Ловушка чата) - Result: SKIPPED, Gained: 0`,
      time: "23:40",
      desc: "ИИ пропустил невыгодную ставку с отрицательным EV",
    },
    prediction_tcpm: {
      tag: "📊 EventPrediction (Оригинал TCPM)",
      body: `📊 EventPrediction: viewer_example (23.54k points) - ТОП 1, ПОБЕДА, +100$, СУШИ СЮДА - Decision: 1: НЕТ (PINK) - Result: WIN, Gained: +72`,
      time: "23:53",
      desc: "Оригинальный формат оповещения ставки из скриншота",
    },
    drop_claim: {
      tag: "📦 Twitch Drops (Предмет забран)",
      body: `📦 Claim Mailbox (Mailbox) 120/120 (100%)`,
      time: "23:55",
      desc: "Автоматический забор предмета/дропа Twitch",
    },
    claim: {
      tag: "🚀 +50 CLAIM (Сундук бонуса)",
      body: `🚀 +50 → streamer_one (2.04M points) - Reason: CLAIM.`,
      time: "23:32",
      desc: "Забор бонуса +50 очков",
    },
    raid: {
      tag: "🚀 +250 RAID (Переход в рейд)",
      body: `🚀 +250 → streamer_two (884.64k points) - Reason: RAID.`,
      time: "23:35",
      desc: "Участие в рейде стримера +250 очков",
    },
    watch: {
      tag: "🚀 +10 WATCH (Просмотр 5 мин)",
      body: `🚀 +10 → streamer_three (3.1M points) - Reason: WATCH.`,
      time: "23:55",
      desc: "Базовое начисление за 5 минут просмотра",
    },
  };

  const currentMsg = messagesData[selectedEventType];

  const pythonTelegramCode = `"""
telegram_notifier.py
Форматировщик Telegram уведомлений Twitch-Channel-Points-Miner-v2 (TCPM)
Строго по формату официального снимка экрана.
"""

from TwitchChannelPointsMiner.classes.Telegram import Telegram

def format_tcpm_points_gain(amount: int, streamer: str, balance_formatted: str, reason: str) -> str:
    """Формат: 🚀 +10 → streamer_three (3.1M points) - Reason: WATCH."""
    return f"🚀 +{amount} → {streamer} ({balance_formatted} points) - Reason: {reason}."

def format_tcpm_drop_claim(item_name: str, campaign_name: str, progress: int, total: int) -> str:
    """Формат: 📦 Claim Mailbox (Mailbox) 120/120 (100%)"""
    pct = int((progress / total) * 100) if total > 0 else 100
    return f"📦 Claim {item_name} ({campaign_name}) {progress}/{total} ({pct}%)"

def format_tcpm_prediction_event(
    streamer: str,
    balance_formatted: str,
    title: str,
    choice_idx: int,
    choice_title: str,
    color: str,
    result: str,
    gained_points: int,
    is_gemini: bool = False
) -> str:
    """
    Формат из скриншота:
    📊 EventPrediction: viewer_example (23.47k points) - ТОП 1, ПОБЕДА, +100$, СУШИ СЮДА - Decision: 1: НЕТ (PINK) - Result: WIN, Gained: +85
    """
    gained_str = f"+{gained_points:,}" if gained_points > 0 else f"{gained_points:,}"
    prefix = "📊 EventPrediction (Gemini AI)" if is_gemini else "📊 EventPrediction"
    
    return (
        f"{prefix}: {streamer} ({balance_formatted} points) - "
        f"{title} - Decision: {choice_idx}: {choice_title} ({color}) - "
        f"Result: {result}, Gained: {gained_str}"
    )

def create_telegram_notifier(token: str, chat_id: str):
    return Telegram(
        token=token,
        chat_id=chat_id,
        events=[
            "gain_drop", "gain_points", "claim_bonus", "raid_joined",
            "prediction_start", "prediction_win", "prediction_lose"
        ]
    )
`;

  const handleSendTestToTelegram = async () => {
    if (!botToken.trim() || !chatId.trim()) {
      setTestStatus("Введите Bot Token и Chat ID для теста!");
      return;
    }

    setIsSendingTest(true);
    setTestStatus(null);

    try {
      const url = `https://api.telegram.org/bot${botToken.trim()}/sendMessage`;
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId.trim(),
          text: currentMsg.body,
        }),
      });

      const data = await response.json();
      if (data.ok) {
        setTestStatus("✅ Сообщение в оригинальном формате TCPM успешно отправлено!");
      } else {
        setTestStatus(`❌ Ошибка Telegram: ${data.description || "Неверный токен или chat_id"}`);
      }
    } catch (e: any) {
      setTestStatus(`❌ Ошибка соединения: ${e.message}`);
    } finally {
      setIsSendingTest(false);
    }
  };

  const handleCopyCode = () => {
    navigator.clipboard.writeText(pythonTelegramCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Header Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-sky-950/60 via-slate-900 to-indigo-950/60 border border-sky-500/30 p-5 md:p-6 shadow-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-sky-500/20 border border-sky-400/40 flex items-center justify-center shrink-0">
            <Send className="w-6 h-6 text-sky-400" />
          </div>
          <div>
            <h3 className="text-xl font-bold text-white tracking-tight">
              Аутентичные Telegram оповещения TCPM
            </h3>
            <p className="text-xs text-slate-300 mt-0.5">
              Точный оригинальный формат с <code>TCPM: 🚀</code> и <code>📊 EventPrediction</code> (везде используется <code>points</code>)
            </p>
          </div>
        </div>

        <span className="px-3 py-1 rounded-full text-xs font-mono font-bold bg-sky-500/20 text-sky-300 border border-sky-500/40">
          Формат TCPM
        </span>
      </div>

      {/* Main Grid: Telegram Bubble Preview vs Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Message Type Selector & Interactive Telegram UI */}
        <div className="lg:col-span-7 space-y-4">
          {/* Event Selector Chips */}
          <div className="flex flex-wrap gap-2">
            {[
              { id: "ai_prediction", label: "📊 ИИ Ставка (Gemini)" },
              { id: "ai_skip", label: "🟡 Пропуск (SKIP)" },
              { id: "prediction_tcpm", label: "📊 Оф. EventPrediction" },
              { id: "drop_claim", label: "📦 Twitch Drops" },
              { id: "claim", label: "🚀 +50 CLAIM" },
              { id: "raid", label: "🚀 +250 RAID" },
              { id: "watch", label: "🚀 +10 WATCH" },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => {
                  setSelectedEventType(tab.id as any);
                  setTestStatus(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  selectedEventType === tab.id
                    ? "bg-sky-600 text-white font-bold shadow-md shadow-sky-900/30"
                    : "bg-slate-900 text-slate-400 border border-slate-800 hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Telegram Phone / Chat Bubble Mockup */}
          <div className="rounded-2xl bg-[#0f172a] border border-slate-800 p-5 shadow-2xl relative">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-sky-500 to-blue-600 flex items-center justify-center text-white font-bold text-xs shadow">
                  TG
                </div>
                <div>
                  <span className="text-xs font-bold text-white block">Twitch Points Miner Bot</span>
                  <span className="text-[10px] text-sky-400">онлайн • TCPM Notifier</span>
                </div>
              </div>
              <span className="text-[10px] text-slate-500 font-mono">Официальный формат</span>
            </div>

            {/* Telegram Message Bubble with Interactive Inline Keyboard */}
            <div className="bg-[#1e293b] rounded-2xl rounded-tl-sm p-4 border border-slate-750 max-w-xl shadow-lg space-y-3">
              <div className="font-bold text-sky-400 text-[11px] font-mono tracking-wide">
                {currentMsg.tag}
              </div>
              <div className="text-xs text-slate-200 font-mono leading-relaxed bg-slate-950 p-3 rounded-lg border border-slate-800/80 break-words">
                {currentMsg.body}
              </div>
              <div className="text-xs text-slate-400 font-sans">
                💡 {currentMsg.desc}
              </div>

              {/* Inline Keyboard Buttons Mockup */}
              <div className="pt-2 border-t border-slate-800 space-y-1.5">
                <span className="text-[10px] uppercase font-mono text-sky-400 block font-bold">
                  Интерактивные кнопки InlineKeyboard:
                </span>
                <div className="grid grid-cols-2 gap-1.5 font-mono text-xs">
                  <button
                    onClick={() => alert("Бот отправляет актуальный онлайн статус всех стримеров...")}
                    className="py-1.5 px-2 bg-[#2a384c] hover:bg-[#33445c] text-sky-300 font-bold rounded-lg border border-sky-500/30 transition-colors text-center cursor-pointer"
                  >
                    📊 Статус
                  </button>
                  <button
                    onClick={() => alert("Бот отправляет текущие балансы очков по аккаунтам...")}
                    className="py-1.5 px-2 bg-[#2a384c] hover:bg-[#33445c] text-amber-300 font-bold rounded-lg border border-amber-500/30 transition-colors text-center cursor-pointer"
                  >
                    💰 Балансы
                  </button>
                  <button
                    onClick={() => alert("Фарм приостановлен. Нажмите [▶ Старт] для продолжения.")}
                    className="py-1.5 px-2 bg-[#2a384c] hover:bg-[#33445c] text-rose-300 font-bold rounded-lg border border-rose-500/30 transition-colors text-center cursor-pointer"
                  >
                    ⏸ Пауза
                  </button>
                  <button
                    onClick={() => alert("Фарм возобновлен в режиме 24/7!")}
                    className="py-1.5 px-2 bg-[#2a384c] hover:bg-[#33445c] text-emerald-300 font-bold rounded-lg border border-emerald-500/30 transition-colors text-center cursor-pointer"
                  >
                    ▶ Возобновить
                  </button>
                  <button
                    onClick={() => alert("Запуск Gemini AI анализа для текущей ставки...")}
                    className="py-1.5 px-2 bg-[#2a384c] hover:bg-[#33445c] text-purple-300 font-bold rounded-lg border border-purple-500/30 transition-colors text-center cursor-pointer col-span-2"
                  >
                    🎯 Запустить ставку Gemini AI
                  </button>
                </div>
              </div>

              <div className="text-right text-[10px] text-slate-400 font-mono pt-1">
                {currentMsg.time} ✓✓
              </div>
            </div>
          </div>
        </div>

        {/* Right: Test Real Telegram Sending & Python Code */}
        <div className="lg:col-span-5 space-y-4">
          {/* Quick Telegram Test Box */}
          <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-5 space-y-3">
            <div className="flex items-center gap-2 text-white font-bold text-sm">
              <Send className="w-4 h-4 text-sky-400" />
              <span>Тестовая отправка сообщения</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Отправить выбранную строку TCPM прямо в ваш Telegram бот:
            </p>

            <div className="space-y-2 text-xs">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Bot Token:</label>
                <input
                  type="text"
                  placeholder="123456789:ABCdefGhI..."
                  value={botToken}
                  onChange={(e) => setBotToken(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-white font-mono text-xs"
                />
              </div>

              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Chat ID:</label>
                <input
                  type="text"
                  placeholder="987654321"
                  value={chatId}
                  onChange={(e) => setChatId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-white font-mono text-xs"
                />
              </div>
            </div>

            <button
              onClick={handleSendTestToTelegram}
              disabled={isSendingTest}
              className="w-full py-2.5 px-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-sky-900/30 transition-all cursor-pointer disabled:opacity-50"
            >
              {isSendingTest ? (
                <>
                  <RotateCcw className="w-3.5 h-3.5 animate-spin" />
                  <span>Отправка...</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-white" />
                  <span>Отправить сообщение TCPM</span>
                </>
              )}
            </button>

            {testStatus && (
              <div
                className={`p-2.5 rounded-lg text-xs leading-snug border ${
                  testStatus.startsWith("✅")
                    ? "bg-emerald-950/40 border-emerald-500/40 text-emerald-300"
                    : "bg-rose-950/40 border-rose-500/40 text-rose-300"
                }`}
              >
                {testStatus}
              </div>
            )}
          </div>

          {/* Code Snippet Box */}
          <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5 text-purple-400" />
                Python форматировщик TCPM
              </span>
              <button
                onClick={handleCopyCode}
                className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-mono flex items-center gap-1 cursor-pointer"
              >
                {copiedCode ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{copiedCode ? "Скопировано!" : "Копировать"}</span>
              </button>
            </div>

            <pre className="bg-slate-950 border border-slate-800 rounded-xl p-3 font-mono text-[11px] text-emerald-300/90 overflow-x-auto max-h-48 leading-relaxed">
              {pythonTelegramCode}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
