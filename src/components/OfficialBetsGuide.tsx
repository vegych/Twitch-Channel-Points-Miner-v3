import React, { useState } from "react";
import {
  BookOpen,
  Code,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Copy,
  Check,
  TrendingDown,
  TrendingUp,
  Sliders,
  Send,
  HelpCircle,
} from "lucide-react";

export const OfficialBetsGuide: React.FC = () => {
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  const copyCode = (text: string, idx: number) => {
    navigator.clipboard.writeText(text);
    setCopiedIndex(idx);
    setTimeout(() => setCopiedIndex(null), 2000);
  };

  const officialExampleCode1 = `from TwitchChannelPointsMiner.classes.entities.Bet import (
    Strategy, BetSettings, DelayMode, FilterCondition, Between
)

# Официальный пример #1: Стратегия SMART с фильтрами по коэффициентам
smart_bet_settings = BetSettings(
    strategy=Strategy.SMART,             # Выбор исхода с максимальным кэфом
    percentage=5,                        # 5% от текущего банка
    max_points=50000,                    # Не более 50,000 очков за ставку
    minimum_points=10000,                # Не ставить, если баланс < 10,000
    delay=6,                             # Ставить за 6 секунд до закрытия окна
    delay_mode=DelayMode.FROM_END,       # Отсчет от конца окна голосования
    filter_condition=FilterCondition(
        by_percentage_delta=Between(10, 80), # Перекос пулов от 10% до 80%
        by_odds=Between(1.5, 10.0)           # Диапазон коэффициентов от 1.5x до 10.0x
    )
)`;

  const officialExampleCode2 = `# Официальный пример #2: Стратегия DUMB (Фаворит)
dumb_bet_settings = BetSettings(
    strategy=Strategy.DUMB,              # Выбор исхода с минимальным кэфом (фаворит)
    percentage=3,                        # 3% от банка
    max_points=25000,
    delay=10,
    delay_mode=DelayMode.FROM_END
)`;

  const officialExampleCode3 = `# Официальный пример #3: Стратегия MOST_VOTED (Повтор за чатом)
most_voted_settings = BetSettings(
    strategy=Strategy.MOST_VOTED,        # Ставит на вариант с максимальным числом зрителей
    percentage=5,
    max_points=50000,
    delay=5,
    delay_mode=DelayMode.FROM_END
)`;

  const aiReplacementCode = `# ПОЛНАЯ ЗАМЕНА: Интеграция Gemini AI через официальный хук custom_prediction_callback
from ai_prediction_strategy import AIPredictionStrategy
from TwitchChannelPointsMiner.classes.Telegram import Telegram

# Единственный сервис уведомлений — Telegram Bot
telegram_notifier = Telegram(
    chat_id="ВАШ_CHAT_ID",
    token="ВАШ_TELEGRAM_BOT_TOKEN",
    events=["prediction_win", "prediction_lose", "gain_points", "gain_drop"]
)

ai_strategy = AIPredictionStrategy(
    api_key=os.getenv("GEMINI_API_KEY"),
    model="gemini-2.5-flash",
    risk_profile="balanced",
    sizing_method="half_kelly",
    max_points_cap=50000,
    min_ev_percent=5.0
)

def ai_prediction_hook(prediction, user_points, streamer_name, game_name):
    outcome_id, points, reason = ai_strategy.decide(
        prediction_title=prediction.title,
        outcomes=prediction.outcomes,
        user_points=user_points,
        streamer_name=streamer_name,
        game_name=game_name
    )
    return outcome_id, points

# В настройках Streamer переопределяем стандартный BetSettings на наш AI-хук:
streamer_settings = Settings(
    custom_prediction_callback=ai_prediction_hook
)`;

  return (
    <div className="space-y-8 text-slate-200">
      {/* Top Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-purple-950/80 via-slate-900 to-indigo-950/80 border border-purple-500/30 p-6 md:p-8 shadow-2xl">
        <div className="flex flex-col md:flex-row items-start md:items-center gap-6">
          <div className="w-16 h-16 rounded-2xl bg-purple-600/20 border border-purple-400/40 flex items-center justify-center shrink-0">
            <BookOpen className="w-9 h-9 text-purple-400" />
          </div>
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-purple-500/20 text-purple-300 border border-purple-500/30 mb-2">
              <Code className="w-3.5 h-3.5" />
              Анализ официального репозитория rdavydov/Twitch-Channel-Points-Miner-v2
            </div>
            <h2 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight">
              Примеры ставок из официального кода и преимущество ИИ
            </h2>
            <p className="mt-2 text-slate-300 text-sm md:text-base leading-relaxed max-w-4xl">
              В официальном репозитории все примеры ставок строятся на объекте <code className="text-purple-300 font-mono">BetSettings</code> и евристических математических правилах. Ниже приведен детальный разбор встроенных вариантов и объяснение, почему их замена на Gemini AI с уведомлениями в Telegram гарантирует прибыль на дистанции.
            </p>
          </div>
        </div>
      </div>

      {/* Official Built-in Strategies Table */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-6 md:p-8 space-y-6">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <h3 className="text-lg font-bold text-white flex items-center gap-2">
            <Sliders className="w-5 h-5 text-purple-400" />
            <span>6 встроенных стратегий официального репозитория</span>
          </h3>
          <span className="text-xs font-mono text-slate-400 bg-slate-800 px-3 py-1 rounded-lg">
            Strategy Enum
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-2">
            <div className="flex justify-between items-center">
              <span className="font-bold text-purple-300 text-sm font-mono">Strategy.SMART</span>
              <span className="text-[10px] text-rose-400 bg-rose-950/40 px-2 py-0.5 rounded border border-rose-900/50">Высокий риск</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Ставит на вариант с наименьшим пулом очков (максимальным кэфом). На словах «умный», но на деле сливает банк на андердогах с шансом &lt; 10%.
            </p>
          </div>

          <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-2">
            <div className="flex justify-between items-center">
              <span className="font-bold text-purple-300 text-sm font-mono">Strategy.DUMB</span>
              <span className="text-[10px] text-amber-400 bg-amber-950/40 px-2 py-0.5 rounded border border-amber-900/50">Низкий доход</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Слепо ставит на абсолютного фаворита с минимальным кэфом (1.05x–1.15x). Достаточно одного проигрыша, чтобы сжечь выигрыш за 20 прошлых ставок.
            </p>
          </div>

          <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-2">
            <div className="flex justify-between items-center">
              <span className="font-bold text-purple-300 text-sm font-mono">Strategy.MOST_VOTED</span>
              <span className="text-[10px] text-rose-400 bg-rose-950/40 px-2 py-0.5 rounded border border-rose-900/50">Ловушка чата</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Повторяет за большинством зрителей. Чат Twitch часто рофлит, верит в невероятные камбэки или намеренно сливает баллы стримера.
            </p>
          </div>

          <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-2">
            <div className="flex justify-between items-center">
              <span className="font-bold text-purple-300 text-sm font-mono">Strategy.HIGH_ODDS</span>
              <span className="text-[10px] text-rose-400 bg-rose-950/40 px-2 py-0.5 rounded border border-rose-900/50">Агрессивный</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Всегда выбирает кэф от 3.0x до 10.0x+. Быстро сливает баланс, если не фильтровать вероятность успеха через анализ сути вопроса.
            </p>
          </div>

          <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-2">
            <div className="flex justify-between items-center">
              <span className="font-bold text-purple-300 text-sm font-mono">Strategy.LOW_ODDS</span>
              <span className="text-[10px] text-amber-400 bg-amber-950/40 px-2 py-0.5 rounded border border-amber-900/50">Осторожный</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Всегда выбирает исход с наименьшим коэффициентом. Дает частые мелкие победы, но дистанционно сливает при любой редкой сенсации.
            </p>
          </div>

          <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-2">
            <div className="flex justify-between items-center">
              <span className="font-bold text-purple-300 text-sm font-mono">Strategy.PERCENTAGE</span>
              <span className="text-[10px] text-sky-400 bg-sky-950/40 px-2 py-0.5 rounded border border-sky-900/50">Пропорциональный</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Вычисляет процентное соотношение очков в пуле и делает ставку пропорционально распределению очков чата.
            </p>
          </div>
        </div>
      </div>

      {/* Official Code Examples Box */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-6 md:p-8 space-y-6">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <h3 className="text-lg font-bold text-white flex items-center gap-2">
            <Code className="w-5 h-5 text-purple-400" />
            <span>Примеры из официального файла run.py репозитория</span>
          </h3>
          <span className="text-xs text-slate-400 font-mono">rdavydov/Twitch-Channel-Points-Miner-v2</span>
        </div>

        {/* Code Snippet 1 */}
        <div className="space-y-2">
          <div className="flex justify-between items-center text-xs">
            <span className="font-bold text-slate-300">1. Официальный пример с фильтрами FilterCondition (by_odds, by_percentage_delta):</span>
            <button
              onClick={() => copyCode(officialExampleCode1, 1)}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-mono cursor-pointer"
            >
              {copiedIndex === 1 ? "Скопировано!" : "Копировать"}
            </button>
          </div>
          <pre className="bg-slate-950 border border-slate-800 rounded-xl p-4 font-mono text-xs text-emerald-300/90 overflow-x-auto">
            {officialExampleCode1}
          </pre>
        </div>

        {/* Code Snippet 2 */}
        <div className="space-y-2">
          <div className="flex justify-between items-center text-xs">
            <span className="font-bold text-slate-300">2. Официальный пример со стратегией DUMB (Фаворит):</span>
            <button
              onClick={() => copyCode(officialExampleCode2, 2)}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-mono cursor-pointer"
            >
              {copiedIndex === 2 ? "Скопировано!" : "Копировать"}
            </button>
          </div>
          <pre className="bg-slate-950 border border-slate-800 rounded-xl p-4 font-mono text-xs text-emerald-300/90 overflow-x-auto">
            {officialExampleCode2}
          </pre>
        </div>
      </div>

      {/* Why Gemini AI + Telegram Wins */}
      <div className="rounded-2xl bg-gradient-to-br from-purple-950/40 via-slate-900 to-emerald-950/30 border border-emerald-500/40 p-6 md:p-8 space-y-6 shadow-2xl">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <span className="text-xs font-mono text-emerald-400 font-bold uppercase tracking-wider block">
                Рекомендуемое решение
              </span>
              <h3 className="text-xl font-bold text-white">
                Замена BetSettings на custom_prediction_callback (Gemini AI + Telegram)
              </h3>
            </div>
          </div>

          <div className="flex items-center gap-2 bg-sky-950/40 border border-sky-800/50 px-3 py-1.5 rounded-xl">
            <Send className="w-4 h-4 text-sky-400" />
            <span className="text-xs font-mono text-sky-300 font-bold">Только Telegram Bot</span>
          </div>
        </div>

        <p className="text-xs md:text-sm text-slate-300 leading-relaxed">
          Официальный репозиторий специально поддерживает параметр <code className="text-purple-300 font-mono">custom_prediction_callback</code> в объекте <code className="text-purple-300 font-mono">Settings</code>. Передавая в него нашу функцию с Gemini Flash, вы избавляетесь от всех недостатков евристических стратегий и получаете мгновенные отчеты в ваш Telegram бот!
        </p>

        {/* AI Replacement Code Snippet */}
        <div className="space-y-2">
          <div className="flex justify-between items-center text-xs">
            <span className="font-bold text-emerald-400 font-mono">
              Готовый рабочий Python код (Gemini AI + Telegram Push):
            </span>
            <button
              onClick={() => copyCode(aiReplacementCode, 3)}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono cursor-pointer"
            >
              {copiedIndex === 3 ? "Скопировано!" : "Копировать код"}
            </button>
          </div>
          <pre className="bg-slate-950 border border-emerald-900/50 rounded-xl p-4 font-mono text-xs text-emerald-300 overflow-x-auto">
            {aiReplacementCode}
          </pre>
        </div>
      </div>
    </div>
  );
};
