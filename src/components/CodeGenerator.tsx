import React, { useState } from "react";
import { Copy, Check, Download, FileCode, Sliders, Terminal, Sparkles, AlertCircle } from "lucide-react";

export const CodeGenerator: React.FC = () => {
  const [activeTab, setActiveTab] = useState<"strategy" | "run_py" | "env">("strategy");
  const [copied, setCopied] = useState<boolean>(false);

  // Config toggles
  const [modelName, setModelName] = useState<string>("gemini-2.5-flash");
  const [riskTolerance, setRiskTolerance] = useState<string>("balanced");
  const [sizingMethod, setSizingMethod] = useState<string>("half_kelly");
  const [maxPointsCap, setMaxPointsCap] = useState<number>(25000);
  const [minEvThreshold, setMinEvThreshold] = useState<number>(5);
  const [timeoutSec, setTimeoutSec] = useState<number>(4);
  const [fallbackStrategy, setFallbackStrategy] = useState<string>("SKIP");

  const generateStrategyCode = () => {
    return `"""
ai_prediction_strategy.py
Интеллектуальный модуль ставок на базе Google Gemini API для Twitch-Channel-Points-Miner-v2.

Установка зависимостей:
    pip install google-genai colorama

Использование:
    from ai_prediction_strategy import AIPredictionStrategy
"""

import os
import json
import logging
from typing import Optional, Dict, Any, Tuple
from colorama import Fore, Style, init

init(autoreset=True)
logger = logging.getLogger("TwitchChannelPointsMiner")

# Попытка импорта официального SDK Google GenAI
try:
    from google import genai
    from google.genai import types
    GENAI_AVAILABLE = True
except ImportError:
    GENAI_AVAILABLE = False
    logger.warning("[AI PREDICTOR] 'google-genai' не установлен. Запустите: pip install google-genai")


class AIPredictionStrategy:
    """
    Стратегия умных ставок с использованием Google Gemini API.
    Оценивает вероятности исходов, фильтрует ловушки чата и ставит только при +EV.
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        model: str = "${modelName}",
        risk_profile: str = "${riskTolerance}",  # 'conservative', 'balanced', 'aggressive'
        sizing_method: str = "${sizingMethod}",  # 'half_kelly', 'full_kelly', 'fixed_percentage'
        max_points_cap: int = ${maxPointsCap},
        min_ev_percent: float = ${minEvThreshold}.0,
        timeout_seconds: int = ${timeoutSec},
        fallback_to: str = "${fallbackStrategy}",  # 'SKIP', 'SMART'
    ):
        self.api_key = api_key or os.getenv("GEMINI_API_KEY")
        if not self.api_key:
            logger.error("[AI PREDICTOR] ОШИБКА: Не задан GEMINI_API_KEY! Задайте его в переменной окружения или передайте в конструктор.")

        self.model = model
        self.risk_profile = risk_profile
        self.sizing_method = sizing_method
        self.max_points_cap = max_points_cap
        self.min_ev_percent = min_ev_percent
        self.timeout_seconds = timeout_seconds
        self.fallback_to = fallback_to

        self.client = None
        if GENAI_AVAILABLE and self.api_key:
            self.client = genai.Client(api_key=self.api_key)

    def decide(
        self,
        prediction_title: str,
        outcomes: list,
        user_points: int,
        streamer_name: str = "",
        game_name: str = ""
    ) -> Tuple[Optional[str], int, str]:
        """
        Главный метод принятия решения.
        Возвращает кортеж: (outcome_id, points_to_bet, reason_text)
        Если решение не ставить: возвращает (None, 0, reason_text)
        """
        if not self.client or len(outcomes) < 2:
            return self._handle_fallback(outcomes, user_points, "AI клиент не инициализирован")

        total_pool = sum(o.total_points for o in outcomes) or 1
        outcomes_info = []

        for idx, o in enumerate(outcomes):
            pool_pct = (o.total_points / total_pool) * 100
            odds = total_pool / o.total_points if o.total_points > 0 else 2.0
            outcomes_info.append(
                f"Исход {idx+1} [ID: {o.id}]: '{o.title}', Коэффициент: {odds:.2f}x, "
                f"Пул чата: {o.total_points} очков ({pool_pct:.1f}%), Участников: {o.total_users}"
            )

        prompt = f"""Ты — аналитический ИИ для автоматических ставок баллов канала на Twitch.
Проанализируй ставку в прямом эфире стримера:
- Стример: {streamer_name or 'Twitch Streamer'}
- Игра/Категория: {game_name or 'Общая игра'}
- Вопрос ставки: "{prediction_title}"
- Текущий баланс пользователя: {user_points} баллов
- Профиль риска: {self.risk_profile}

Доступные исходы и коэффициенты чата:
{chr(10).join(outcomes_info)}

Твоя задача:
1. Оценить истинную вероятность (P от 0.0 до 1.0) каждого исхода без учета хайпа/рофлов чата.
2. Рассчитать Expected Value (EV = P * odds - 1). Ставь ТОЛЬКО если EV >= {self.min_ev_percent / 100.0}.
3. Если EV отрицательно или риск слишком велик, верни action "SKIP".
4. Ответь СТРОГО в формате валидного JSON.

Пример ответа:
{{
    "decision": "BET",  // или "SKIP"
    "selected_outcome_id": "{outcomes[0].id}",
    "estimated_prob": 0.65,
    "expected_value_percent": 18.5,
    "confidence": 85,
    "reasoning": "Чат переоценил андердога из-за завышенного кэфа, стример играет стабильно."
}}"""

        try:
            print(f"{Fore.MAGENTA}[AI PREDICTOR]{Style.RESET_ALL} Анализирую ставку: '{prediction_title}' через {self.model}...")

            response = self.client.models.generate_content(
                model=self.model,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    temperature=0.3,  # Низкая температура для строгой логики
                ),
            )

            result = json.loads(response.text)
            decision = result.get("decision", "SKIP").upper()

            if decision == "BET" and result.get("selected_outcome_id"):
                selected_id = str(result["selected_outcome_id"])
                p = float(result.get("estimated_prob", 0.5))
                reason = result.get("reasoning", "Выбран AI")

                # Найдем выбранный исход для расчета кэфа
                chosen_outcome = next((o for o in outcomes if str(o.id) == selected_id), outcomes[0])
                odds = total_pool / chosen_outcome.total_points if chosen_outcome.total_points > 0 else 2.0

                # Расчет размера ставки
                bet_amount = self._calculate_bet_size(user_points, p, odds)

                print(
                    f"{Fore.GREEN}[AI PREDICTOR] РЕШЕНИЕ: СТАВИТЬ!{Style.RESET_ALL}\\n"
                    f"  ├─ Исход: {chosen_outcome.title} (ID: {selected_id})\\n"
                    f"  ├─ Кэф: {odds:.2f}x | Оценка шанса: {p*100:.1f}% | EV: +{result.get('expected_value_percent', 0):.1f}%\\n"
                    f"  ├─ Ставка: {Fore.YELLOW}{bet_amount:,} pts{Style.RESET_ALL} ({bet_amount / user_points * 100:.1f}% банка)\\n"
                    f"  └─ Анализ: {reason}"
                )
                return selected_id, bet_amount, reason
            else:
                reason = result.get("reasoning", "Низкое или отрицательное EV")
                print(f"{Fore.YELLOW}[AI PREDICTOR] РЕШЕНИЕ: ПРОПУСК (SKIP){Style.RESET_ALL}. Причина: {reason}")
                return None, 0, reason

        except Exception as e:
            logger.error(f"[AI PREDICTOR] Ошибка запроса к Gemini: {e}")
            return self._handle_fallback(outcomes, user_points, str(e))

    def _calculate_bet_size(self, balance: int, win_prob: float, odds: float) -> int:
        """
        Расчет размера ставки по критерию Келли или проценту.
        b = odds - 1 (чистый выигрыш на 1 единицу ставки)
        Kelly f* = (b*p - q) / b, где q = 1 - p
        """
        b = max(odds - 1.0, 0.01)
        q = 1.0 - win_prob
        kelly = (b * win_prob - q) / b

        if kelly <= 0:
            return 0

        if self.sizing_method == "half_kelly":
            fraction = kelly * 0.5  # Half-Kelly для максимальной безопасности
        elif self.sizing_method == "full_kelly":
            fraction = min(kelly, 0.25)
        else:
            fraction = 0.05  # Фиксированные 5%

        # Ограничения безопасности
        fraction = min(fraction, 0.20)  # Не более 20% от баланса за раз
        points = int(balance * fraction)
        points = min(points, self.max_points_cap)
        return max(points, 10)

    def _handle_fallback(self, outcomes: list, balance: int, err_msg: str):
        if self.fallback_to == "SMART":
            # Выбор исхода с максимальным кэфом (стандартное поведение SMART)
            chosen = max(outcomes, key=lambda x: x.odds if hasattr(x, 'odds') else x.total_points)
            pts = min(int(balance * 0.05), self.max_points_cap)
            return chosen.id, pts, f"Фоллбэк SMART: {err_msg}"
        return None, 0, f"Пропуск по фоллбэку: {err_msg}"
`;
  };

  const generateRunPyCode = () => {
    return `"""
Пример интеграции в ваш run.py для Twitch-Channel-Points-Miner-v2

Инструкция:
1. Поместите ai_prediction_strategy.py в корневую папку майнера рядом с run.py.
2. В терминале установите: pip install google-genai
3. Установите ваш API ключ: export GEMINI_API_KEY="ваш_ключ" (или пропишите в коде)
"""

import os
from TwitchChannelPointsMiner import TwitchChannelPointsMiner
from TwitchChannelPointsMiner.classes.Chat import ChatPresence
from TwitchChannelPointsMiner.classes.entities.Bet import Strategy, FilterCondition
from TwitchChannelPointsMiner.classes.Settings import Settings, Priority
from TwitchChannelPointsMiner.classes.entities.Streamer import Streamer

# Импортируем наш AI-модуль
from ai_prediction_strategy import AIPredictionStrategy

# Инициализируем AI-стратегию
ai_strategy = AIPredictionStrategy(
    api_key=os.getenv("GEMINI_API_KEY"),  # Получите ключ в Google AI Studio
    model="${modelName}",
    risk_profile="${riskTolerance}",
    sizing_method="${sizingMethod}",
    max_points_cap=${maxPointsCap},
    min_ev_percent=${minEvThreshold}.0,
)

# Функция-хук для перехвата ставки майнера
def custom_ai_prediction_handler(prediction, user_points, streamer_name, game_name):
    outcome_id, points, reason = ai_strategy.decide(
        prediction_title=prediction.title,
        outcomes=prediction.outcomes,
        user_points=user_points,
        streamer_name=streamer_name,
        game_name=game_name
    )
    return outcome_id, points

# Настройка и запуск майнера
twitch_miner = TwitchChannelPointsMiner(
    username="ваш_логин_твич",
    password="ваш_пароль_или_токен",
    claim_moments=True,
    enable_analytics=True
)

twitch_miner.mine(
    [
        Streamer(
            "streamer_demo",
            settings=Settings(
                chat=ChatPresence.ONLINE,
                # Включаем модуль ставок с пользовательским хуком
                custom_prediction_callback=custom_ai_prediction_handler
            )
        ),
        Streamer("streamer_b"),
        Streamer("streamer_c")
    ]
)
`;
  };

  const generateEnvCode = () => {
    return `# Задайте переменную окружения перед запуском майнера:
# Windows (cmd):
set GEMINI_API_KEY="AIzaSy..."

# Windows (PowerShell):
$env:GEMINI_API_KEY="AIzaSy..."

# Linux / MacOS / Docker:
export GEMINI_API_KEY="AIzaSy..."

# Или в файле .env в корне проекта:
GEMINI_API_KEY="AIzaSy..."
AI_MODEL="${modelName}"
AI_RISK_PROFILE="${riskTolerance}"
`;
  };

  const getCode = () => {
    if (activeTab === "strategy") return generateStrategyCode();
    if (activeTab === "run_py") return generateRunPyCode();
    return generateEnvCode();
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(getCode());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    const filename =
      activeTab === "strategy"
        ? "ai_prediction_strategy.py"
        : activeTab === "run_py"
        ? "run_with_ai.py"
        : ".env.example";
    const blob = new Blob([getCode()], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Settings Customizer Bar */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-purple-400" />
            <h4 className="text-sm font-bold text-white uppercase tracking-wider">
              Конфигуратор скрипта под ваши цели
            </h4>
          </div>
          <span className="text-xs text-slate-400 font-mono">Генератор кода</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Модель ИИ</label>
            <select
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
            >
              <option value="gemini-2.5-flash">Gemini 2.5 Flash (Быстрая)</option>
              <option value="gemini-1.5-flash">Gemini 1.5 Flash</option>
              <option value="gemini-2.0-flash">Gemini 2.0 Flash</option>
            </select>
          </div>

          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Профиль риска</label>
            <select
              value={riskTolerance}
              onChange={(e) => setRiskTolerance(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
            >
              <option value="conservative">Консервативный</option>
              <option value="balanced">Сбалансированный</option>
              <option value="aggressive">Агрессивный</option>
            </select>
          </div>

          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Сайзинг ставки</label>
            <select
              value={sizingMethod}
              onChange={(e) => setSizingMethod(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
            >
              <option value="half_kelly">Half-Kelly (Рекомендуется)</option>
              <option value="full_kelly">Full Kelly</option>
              <option value="fixed_percentage">Фикс 5% банка</option>
            </select>
          </div>

          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Мин. порог EV</label>
            <select
              value={minEvThreshold}
              onChange={(e) => setMinEvThreshold(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
            >
              <option value={3}>+3% EV (Много ставок)</option>
              <option value={5}>+5% EV (Оптимально)</option>
              <option value={10}>+10% EV (Только жирные)</option>
            </select>
          </div>

          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Макс. ставка (pts)</label>
            <input
              type="number"
              value={maxPointsCap}
              onChange={(e) => setMaxPointsCap(Number(e.target.value))}
              step={5000}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono"
            />
          </div>

          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Фоллбэк при сбое</label>
            <select
              value={fallbackStrategy}
              onChange={(e) => setFallbackStrategy(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
            >
              <option value="SKIP">SKIP (Пропустить)</option>
              <option value="SMART">SMART (Бот)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Code Viewer Box */}
      <div className="rounded-2xl bg-slate-950 border border-slate-800 overflow-hidden shadow-2xl">
        {/* Tab Header */}
        <div className="bg-slate-900 border-b border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setActiveTab("strategy")}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono font-medium transition-all flex items-center gap-1.5 ${
                activeTab === "strategy"
                  ? "bg-purple-600 text-white shadow"
                  : "bg-slate-800/80 text-slate-300 hover:bg-slate-700"
              }`}
            >
              <FileCode className="w-3.5 h-3.5" />
              ai_prediction_strategy.py
            </button>

            <button
              onClick={() => setActiveTab("run_py")}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono font-medium transition-all flex items-center gap-1.5 ${
                activeTab === "run_py"
                  ? "bg-purple-600 text-white shadow"
                  : "bg-slate-800/80 text-slate-300 hover:bg-slate-700"
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
              run_example.py
            </button>

            <button
              onClick={() => setActiveTab("env")}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono font-medium transition-all flex items-center gap-1.5 ${
                activeTab === "env"
                  ? "bg-purple-600 text-white shadow"
                  : "bg-slate-800/80 text-slate-300 hover:bg-slate-700"
              }`}
            >
              <span>🔑</span>
              .env / Переменные
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleCopy}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-400">Скопировано!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Копировать код</span>
                </>
              )}
            </button>

            <button
              onClick={handleDownload}
              className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-medium flex items-center gap-1.5 transition-colors shadow cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Скачать файл</span>
            </button>
          </div>
        </div>

        {/* Code Content */}
        <div className="p-4 md:p-6 overflow-x-auto max-h-[600px] font-mono text-xs text-slate-300 leading-relaxed bg-slate-950">
          <pre className="text-emerald-300/90 whitespace-pre">
            {getCode()}
          </pre>
        </div>
      </div>
    </div>
  );
};
