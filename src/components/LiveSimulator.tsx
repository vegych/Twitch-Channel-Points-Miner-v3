import React, { useState } from "react";
import { PRESET_PREDICTIONS } from "../data/presets";
import { PredictionPreset, AIAnalysisResult } from "../types";
import {
  Sparkles,
  Play,
  RotateCcw,
  TrendingUp,
  AlertTriangle,
  CheckCircle,
  HelpCircle,
  Clock,
  Coins,
  Shield,
  Code2,
  Terminal,
} from "lucide-react";

export const LiveSimulator: React.FC = () => {
  const [selectedPresetId, setSelectedPresetId] = useState<string>(PRESET_PREDICTIONS[0].id);
  const [isCustom, setIsCustom] = useState<boolean>(false);

  // Custom scenario state
  const [customStreamer, setCustomStreamer] = useState("streamer_demo");
  const [customGame, setCustomGame] = useState("Counter-Strike 2");
  const [customTitle, setCustomTitle] = useState("Выиграет ли следующий раунд 1v2?");
  const [customContext, setCustomContext] = useState("Счет 11:12, экономический раунд у соперников, у стримера хорошее настроение.");
  const [opt1Title, setOpt1Title] = useState("Да");
  const [opt1Points, setOpt1Points] = useState(1500000);
  const [opt2Title, setOpt2Title] = useState("Нет");
  const [opt2Points, setOpt2Points] = useState(850000);

  // User bankroll settings
  const [userPoints, setUserPoints] = useState<number>(75000);
  const [riskProfile, setRiskProfile] = useState<"conservative" | "balanced" | "aggressive">("balanced");
  const [betStrategy, setBetStrategy] = useState<"kelly" | "fixed_percentage" | "fixed_points">("kelly");

  // AI execution state
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [analysisResult, setAnalysisResult] = useState<AIAnalysisResult | null>(null);
  const [showPromptInspector, setShowPromptInspector] = useState<boolean>(false);

  // Compute current active scenario
  const currentPreset = PRESET_PREDICTIONS.find((p) => p.id === selectedPresetId) || PRESET_PREDICTIONS[0];

  const totalCustomPool = (opt1Points || 0) + (opt2Points || 0);
  const customOdds1 = totalCustomPool > 0 && opt1Points > 0 ? totalCustomPool / opt1Points : 2.0;
  const customOdds2 = totalCustomPool > 0 && opt2Points > 0 ? totalCustomPool / opt2Points : 2.0;

  const activePrediction: PredictionPreset = isCustom
    ? {
        id: "custom",
        streamer: customStreamer,
        game: customGame,
        title: customTitle,
        context: customContext,
        outcomes: [
          {
            id: "opt-1",
            title: opt1Title,
            totalPoints: opt1Points,
            usersCount: 1200,
            odds: Number(customOdds1.toFixed(2)),
            color: "#38bdf8",
          },
          {
            id: "opt-2",
            title: opt2Title,
            totalPoints: opt2Points,
            usersCount: 750,
            odds: Number(customOdds2.toFixed(2)),
            color: "#f43f5e",
          },
        ],
        timeRemainingSeconds: 60,
      }
    : currentPreset;

  const totalPool = activePrediction.outcomes.reduce((acc, o) => acc + o.totalPoints, 0);

  const handleRunAiAnalysis = async () => {
    setLoading(true);
    setError(null);
    setAnalysisResult(null);

    try {
      const response = await fetch("/api/predict", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          streamer: activePrediction.streamer,
          game: activePrediction.game,
          title: activePrediction.title,
          outcomes: activePrediction.outcomes,
          streamerContext: activePrediction.context,
          userPoints,
          riskProfile,
          betStrategy,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Не удалось получить ответ от AI");
      }

      setAnalysisResult(data.analysis);
    } catch (err: any) {
      setError(err?.message || "Произошла ошибка при анализе ставки");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header and Preset Selector */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/90 border border-slate-800 p-5 rounded-2xl">
        <div>
          <div className="flex items-center gap-2 text-purple-400 text-xs font-mono mb-1 uppercase tracking-wider">
            <Sparkles className="w-3.5 h-3.5" />
            Интерактивный симулятор ставок
          </div>
          <h3 className="text-xl font-bold text-white">Тестирование AI-логики в реальном времени</h3>
          <p className="text-xs text-slate-400 mt-1">
            Выберите реальный сценарий со стрима или задайте свой собственный, чтобы увидеть решение модели Gemini
          </p>
        </div>

        {/* Preset Selector */}
        <div className="flex flex-wrap items-center gap-2">
          {PRESET_PREDICTIONS.map((preset) => (
            <button
              key={preset.id}
              onClick={() => {
                setSelectedPresetId(preset.id);
                setIsCustom(false);
                setAnalysisResult(null);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                !isCustom && selectedPresetId === preset.id
                  ? "bg-purple-600 text-white shadow-lg shadow-purple-600/30"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
            >
              {preset.game}
            </button>
          ))}
          <button
            onClick={() => {
              setIsCustom(true);
              setAnalysisResult(null);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              isCustom
                ? "bg-purple-600 text-white shadow-lg shadow-purple-600/30"
                : "bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            ✏️ Свой сценарий
          </button>
        </div>
      </div>

      {/* Main Grid: Twitch Card vs AI Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Col: Twitch Prediction Card (Simulated UI) */}
        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-2xl bg-slate-950 border border-purple-900/40 shadow-xl overflow-hidden relative">
            {/* Twitch Card Header */}
            <div className="bg-gradient-to-r from-purple-900/40 via-purple-950/20 to-slate-950 border-b border-purple-800/30 px-5 py-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-[#9146FF] flex items-center justify-center font-bold text-white text-sm shadow">
                  Tw
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white text-sm">{activePrediction.streamer}</span>
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    <span className="text-[11px] font-mono text-purple-300 bg-purple-950/60 px-2 py-0.5 rounded border border-purple-800/40">
                      {activePrediction.game}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                    <Clock className="w-3 h-3 text-amber-400" />
                    <span>Осталось времени: ~{activePrediction.timeRemainingSeconds} сек</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-xs font-mono text-amber-300 bg-amber-950/40 border border-amber-800/40 px-2.5 py-1 rounded-md">
                <Coins className="w-3.5 h-3.5" />
                <span>Пул: {totalPool.toLocaleString()} points</span>
              </div>
            </div>

            {/* Prediction Body */}
            <div className="p-5 space-y-5">
              {/* Question */}
              <div>
                <span className="text-[10px] font-mono uppercase tracking-wider text-purple-400 font-bold block mb-1">
                  Вопрос предсказания Twitch
                </span>
                <h4 className="text-lg md:text-xl font-bold text-white leading-snug">
                  {activePrediction.title}
                </h4>
                <p className="text-xs text-slate-400 mt-2 italic bg-slate-900/80 p-2.5 rounded-lg border border-slate-800">
                  <span className="text-purple-300 font-semibold not-italic">Контекст стрима: </span>
                  {activePrediction.context}
                </p>
              </div>

              {/* Outcomes Bars */}
              <div className="space-y-3">
                {activePrediction.outcomes.map((outcome, idx) => {
                  const percent = totalPool > 0 ? (outcome.totalPoints / totalPool) * 100 : 50;
                  const isAiSelected = analysisResult?.decision === "BET" && analysisResult.selectedOutcomeId === outcome.id;

                  return (
                    <div
                      key={outcome.id}
                      className={`relative overflow-hidden rounded-xl border p-4 transition-all ${
                        isAiSelected
                          ? "border-emerald-500 bg-emerald-950/20 shadow-lg shadow-emerald-900/20 ring-1 ring-emerald-500/50"
                          : "border-slate-800 bg-slate-900/60"
                      }`}
                    >
                      {/* Background fill based on percent */}
                      <div
                        className="absolute inset-0 opacity-15 pointer-events-none transition-all duration-700"
                        style={{
                          width: `${percent}%`,
                          backgroundColor: idx === 0 ? "#38bdf8" : "#f43f5e",
                        }}
                      />

                      <div className="relative z-10 flex items-center justify-between">
                        <div>
                          <div className="flex items-center gap-2">
                            <span
                              className={`w-2.5 h-2.5 rounded-full`}
                              style={{ backgroundColor: idx === 0 ? "#38bdf8" : "#f43f5e" }}
                            />
                            <span className="font-bold text-white text-sm md:text-base">
                              {outcome.title}
                            </span>
                            {isAiSelected && (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 animate-pulse">
                                AI ВЫБОР
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-400 mt-1 flex items-center gap-3">
                            <span>{outcome.totalPoints.toLocaleString()} баллов ({percent.toFixed(1)}%)</span>
                            <span>•</span>
                            <span>{outcome.usersCount} голосов</span>
                          </div>
                        </div>

                        <div className="text-right">
                          <span className="text-xs text-slate-400 block font-mono">Выплата</span>
                          <span className="text-lg md:text-xl font-mono font-extrabold text-amber-400">
                            {outcome.odds.toFixed(2)}x
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Custom Input Form (if selected) */}
            {isCustom && (
              <div className="p-5 border-t border-slate-800 bg-slate-900/80 space-y-3">
                <span className="text-xs font-bold text-purple-300 uppercase tracking-wider block">
                  Параметры своего сценария
                </span>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-400">Стример</label>
                    <input
                      type="text"
                      value={customStreamer}
                      onChange={(e) => setCustomStreamer(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Игра / Категория</label>
                    <input
                      type="text"
                      value={customGame}
                      onChange={(e) => setCustomGame(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-[11px] text-slate-400">Вопрос ставки</label>
                  <input
                    type="text"
                    value={customTitle}
                    onChange={(e) => setCustomTitle(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400">Контекст (ситуация в игре, состояние стримера)</label>
                  <input
                    type="text"
                    value={customContext}
                    onChange={(e) => setCustomContext(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-400">Исход 1 (Название и очки)</label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={opt1Title}
                        onChange={(e) => setOpt1Title(e.target.value)}
                        className="w-1/2 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white"
                      />
                      <input
                        type="number"
                        value={opt1Points}
                        onChange={(e) => setOpt1Points(Number(e.target.value))}
                        className="w-1/2 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white font-mono"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Исход 2 (Название и очки)</label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={opt2Title}
                        onChange={(e) => setOpt2Title(e.target.value)}
                        className="w-1/2 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white"
                      />
                      <input
                        type="number"
                        value={opt2Points}
                        onChange={(e) => setOpt2Points(Number(e.target.value))}
                        className="w-1/2 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white font-mono"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Col: Bankroll Settings & AI Trigger */}
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <span className="text-xs font-mono uppercase tracking-wider text-purple-400 font-bold flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5" />
                Настройки риск-менеджмента
              </span>
              <span className="text-[11px] text-slate-400 font-mono">Параметры бота</span>
            </div>

            {/* Bankroll slider */}
            <div>
              <div className="flex justify-between items-center text-xs mb-1.5">
                <span className="text-slate-300">Ваш баланс баллов:</span>
                <span className="font-mono font-bold text-amber-400">{userPoints.toLocaleString()} points</span>
              </div>
              <input
                type="range"
                min={5000}
                max={500000}
                step={5000}
                value={userPoints}
                onChange={(e) => setUserPoints(Number(e.target.value))}
                className="w-full accent-purple-500 bg-slate-800 h-2 rounded-lg cursor-pointer"
              />
            </div>

            {/* Risk Profile */}
            <div>
              <label className="text-xs text-slate-300 block mb-1.5">Профиль риска (Risk Tolerance):</label>
              <div className="grid grid-cols-3 gap-2">
                {(["conservative", "balanced", "aggressive"] as const).map((r) => (
                  <button
                    key={r}
                    onClick={() => setRiskProfile(r)}
                    className={`py-1.5 px-2 rounded-lg text-xs font-medium capitalize transition-all ${
                      riskProfile === r
                        ? "bg-purple-600/30 text-purple-300 border border-purple-500 font-bold"
                        : "bg-slate-950 text-slate-400 border border-slate-800 hover:bg-slate-800"
                    }`}
                  >
                    {r === "conservative" ? "Консерватив" : r === "balanced" ? "Баланс" : "Агрессив"}
                  </button>
                ))}
              </div>
            </div>

            {/* Bet Sizing Method */}
            <div>
              <label className="text-xs text-slate-300 block mb-1.5">Метод сайзинга ставки:</label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: "kelly", label: "Формула Келли" },
                  { id: "fixed_percentage", label: "5% от банка" },
                  { id: "fixed_points", label: "Фикс 2,500 points" },
                ].map((s) => (
                  <button
                    key={s.id}
                    onClick={() => setBetStrategy(s.id as any)}
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-medium transition-all ${
                      betStrategy === s.id
                        ? "bg-indigo-600/30 text-indigo-300 border border-indigo-500 font-bold"
                        : "bg-slate-950 text-slate-400 border border-slate-800 hover:bg-slate-800"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Run Button */}
            <div className="pt-2">
              <button
                onClick={handleRunAiAnalysis}
                disabled={loading}
                className="w-full py-3.5 px-4 rounded-xl font-bold text-sm bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-600 hover:from-purple-500 hover:to-indigo-500 text-white shadow-xl shadow-purple-900/30 transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {loading ? (
                  <>
                    <RotateCcw className="w-4 h-4 animate-spin" />
                    <span>Gemini анализирует коэффициенты и мету...</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-white" />
                    <span>Запустить AI-анализ ставки</span>
                  </>
                )}
              </button>
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* AI Decision Result Box */}
      {analysisResult && (
        <div className="rounded-2xl bg-gradient-to-b from-slate-900 to-slate-950 border border-purple-500/40 p-6 md:p-8 space-y-6 shadow-2xl animate-in fade-in duration-300">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-5">
            <div className="flex items-center gap-3">
              <div
                className={`w-12 h-12 rounded-xl flex items-center justify-center font-bold text-lg shadow-inner ${
                  analysisResult.decision === "BET"
                    ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40"
                    : "bg-amber-500/20 text-amber-400 border border-amber-500/40"
                }`}
              >
                {analysisResult.decision === "BET" ? (
                  <CheckCircle className="w-6 h-6" />
                ) : (
                  <AlertTriangle className="w-6 h-6" />
                )}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold uppercase tracking-wider ${
                      analysisResult.decision === "BET"
                        ? "bg-emerald-500 text-slate-950"
                        : "bg-amber-500 text-slate-950"
                    }`}
                  >
                    РЕШЕНИЕ: {analysisResult.decision === "BET" ? "СТАВИТЬ" : "ПРОПУСТИТЬ (SKIP)"}
                  </span>
                  <span className="text-xs font-mono text-slate-400">
                    Уверенность AI: {analysisResult.confidenceScore}%
                  </span>
                </div>
                <h4 className="text-lg md:text-xl font-bold text-white mt-1">
                  {analysisResult.decision === "BET"
                    ? `Выбран исход: «${analysisResult.selectedOutcomeTitle}»`
                    : "Риск не оправдан (+EV отсутствует)"}
                </h4>
              </div>
            </div>

            {/* Sizing & EV Badges */}
            <div className="flex items-center gap-3">
              <div className="bg-slate-900 border border-slate-800 rounded-xl px-4 py-2 text-right">
                <span className="text-[11px] text-slate-400 block font-mono">Рекомендуемая ставка</span>
                <span className="text-base font-extrabold text-amber-400 font-mono">
                  {analysisResult.decision === "BET"
                    ? `${analysisResult.recommendedPoints.toLocaleString()} points`
                    : "0 points"}
                </span>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-xl px-4 py-2 text-right">
                <span className="text-[11px] text-slate-400 block font-mono">Мат. ожидание (EV)</span>
                <span
                  className={`text-base font-extrabold font-mono ${
                    analysisResult.expectedValue >= 0 ? "text-emerald-400" : "text-rose-400"
                  }`}
                >
                  {analysisResult.expectedValue >= 0 ? "+" : ""}
                  {(analysisResult.expectedValue * 100).toFixed(1)}%
                </span>
              </div>
            </div>
          </div>

          {/* Reasoning & Key Factors */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="md:col-span-2 space-y-4">
              <div>
                <span className="text-xs font-mono text-purple-400 uppercase font-bold block mb-1">
                  Аналитическое обоснование Gemini Flash
                </span>
                <p className="text-sm md:text-base text-slate-200 leading-relaxed bg-slate-950/60 p-4 rounded-xl border border-slate-800">
                  {analysisResult.reasoningSummary}
                </p>
              </div>

              <div>
                <span className="text-xs font-mono text-slate-400 uppercase font-bold block mb-2">
                  Ключевые факторы решения
                </span>
                <div className="grid grid-cols-1 gap-2">
                  {analysisResult.keyFactors.map((factor, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-2.5 text-xs text-slate-300 bg-slate-900/60 px-3 py-2 rounded-lg border border-slate-800/80"
                    >
                      <span className="text-purple-400 font-mono mt-0.5 font-bold">#{idx + 1}</span>
                      <span>{factor}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-4">
              {/* Risk warning */}
              <div className="rounded-xl bg-amber-950/20 border border-amber-900/40 p-4 space-y-2">
                <div className="flex items-center gap-2 text-amber-400 text-xs font-bold uppercase tracking-wider">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Фактор риска / Ловушка чата</span>
                </div>
                <p className="text-xs text-amber-200/90 leading-relaxed">
                  {analysisResult.riskWarning}
                </p>
              </div>

              {/* Estimated Probability */}
              <div className="rounded-xl bg-slate-900 border border-slate-800 p-4 space-y-2">
                <span className="text-xs text-slate-400 block font-mono">Оценка реальной вероятности (P)</span>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-black text-purple-400 font-mono">
                    {(analysisResult.estimatedWinProbability * 100).toFixed(1)}%
                  </span>
                  <span className="text-xs text-slate-400">
                    {analysisResult.decision === "BET" ? "шанс выигрыша" : "шанс фаворита"}
                  </span>
                </div>
                <div className="w-full bg-slate-950 h-2 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-purple-500 rounded-full"
                    style={{ width: `${analysisResult.estimatedWinProbability * 100}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Toggle Prompt Inspector */}
          <div className="pt-2 border-t border-slate-800 flex justify-between items-center">
            <button
              onClick={() => setShowPromptInspector(!showPromptInspector)}
              className="text-xs text-purple-400 hover:text-purple-300 font-mono flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>{showPromptInspector ? "Скрыть JSON / Промпт запроса" : "Посмотреть сырой промпт для Gemini"}</span>
            </button>
            <span className="text-[11px] font-mono text-slate-500">model: gemini-3.8-flash</span>
          </div>

          {showPromptInspector && (
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 font-mono text-xs text-slate-300 overflow-x-auto space-y-2">
              <span className="text-[10px] text-purple-400 block font-bold">// Формат запроса, отправляемого из Python в API:</span>
              <pre className="text-emerald-400">{JSON.stringify(analysisResult, null, 2)}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
