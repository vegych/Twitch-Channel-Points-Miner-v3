import React, { useState } from "react";
import { Calculator, Percent, TrendingUp, ShieldCheck, HelpCircle, AlertOctagon } from "lucide-react";

export const StrategyExplainer: React.FC = () => {
  // Calculator state
  const [calcProbability, setCalcProbability] = useState<number>(65); // 65%
  const [calcOdds, setCalcOdds] = useState<number>(1.85); // 1.85x
  const [calcBalance, setCalcBalance] = useState<number>(100000); // 100,000 pts

  // Math
  const p = calcProbability / 100.0;
  const b = calcOdds - 1.0;
  const ev = p * calcOdds - 1.0; // Expected Value
  const evPercent = ev * 100.0;

  // Kelly Formula: f* = (b*p - q) / b, where q = 1 - p
  const q = 1.0 - p;
  const fullKelly = b > 0 ? (b * p - q) / b : 0;
  const halfKelly = Math.max(fullKelly * 0.5, 0);

  const recommendedHalfKellyPts = Math.min(
    Math.max(Math.round(calcBalance * Math.min(halfKelly, 0.2)), 0),
    calcBalance
  );

  return (
    <div className="space-y-8 text-slate-200">
      {/* Introduction Banner */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-6 md:p-8 space-y-4">
        <div className="flex items-center gap-2 text-purple-400 text-xs font-mono uppercase tracking-wider">
          <Calculator className="w-4 h-4" />
          <span>Математика ставок на Twitch</span>
        </div>
        <h3 className="text-xl md:text-2xl font-bold text-white">
          Почему 90% ботов сливают баллы и как ИИ меняет правила игры
        </h3>
        <p className="text-sm text-slate-300 leading-relaxed max-w-4xl">
          Ставки на баллы канала на Twitch работают по принципу <strong>Пари-Мютюэль (Totalisator)</strong>: итоговый коэффициент не фиксирован заранее букмекером, а зависит исключительно от соотношения очков, которые поставил чат. Чат стримера подвержен эмоциям, троллингу и вере в чудеса. ИИ ищет расхождение между реальной вероятностью события и тем, что думает чат.
        </p>
      </div>

      {/* Interactive EV & Kelly Calculator */}
      <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-slate-950 to-purple-950/40 border border-purple-500/30 p-6 md:p-8 space-y-6 shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md text-xs font-semibold bg-purple-500/20 text-purple-300 border border-purple-500/40 mb-1">
              <Percent className="w-3.5 h-3.5" />
              Интерактивный калькулятор EV и Келли
            </div>
            <h4 className="text-lg font-bold text-white">
              Проверьте ставку на математическое ожидание (+EV)
            </h4>
          </div>
          <span className="text-xs font-mono text-slate-400 bg-slate-800/80 px-3 py-1.5 rounded-lg border border-slate-700">
            Формула: EV = (P × Odds) − 1
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Slider 1: Estimated Win Probability */}
          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-slate-300 font-medium">Реальный шанс победы (P):</span>
              <span className="font-mono font-bold text-purple-400">{calcProbability}%</span>
            </div>
            <input
              type="range"
              min={1}
              max={99}
              value={calcProbability}
              onChange={(e) => setCalcProbability(Number(e.target.value))}
              className="w-full accent-purple-500 bg-slate-800 h-2 rounded-lg cursor-pointer"
            />
            <span className="text-[11px] text-slate-500 block">
              Оценивается ИИ на основе меты игры, счета и скилла стримера
            </span>
          </div>

          {/* Slider 2: Twitch Odds */}
          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-slate-300 font-medium">Коэффициент чата на Twitch:</span>
              <span className="font-mono font-bold text-amber-400">{calcOdds.toFixed(2)}x</span>
            </div>
            <input
              type="range"
              min={1.05}
              max={10.0}
              step={0.05}
              value={calcOdds}
              onChange={(e) => setCalcOdds(Number(e.target.value))}
              className="w-full accent-amber-500 bg-slate-800 h-2 rounded-lg cursor-pointer"
            />
            <span className="text-[11px] text-slate-500 block">
              Равен: (Общий пул очков) ÷ (Пул очков выбранного исхода)
            </span>
          </div>

          {/* Slider 3: Balance */}
          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-slate-300 font-medium">Баланс очков:</span>
              <span className="font-mono font-bold text-emerald-400">{calcBalance.toLocaleString()} pts</span>
            </div>
            <input
              type="range"
              min={10000}
              max={1000000}
              step={10000}
              value={calcBalance}
              onChange={(e) => setCalcBalance(Number(e.target.value))}
              className="w-full accent-emerald-500 bg-slate-800 h-2 rounded-lg cursor-pointer"
            />
            <span className="text-[11px] text-slate-500 block">
              Используется для безопасного сайзинга по формуле Half-Kelly
            </span>
          </div>
        </div>

        {/* Calculated Result Card */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-slate-800">
          {/* EV Box */}
          <div
            className={`rounded-xl p-4 border flex flex-col justify-between ${
              evPercent > 0
                ? "bg-emerald-950/20 border-emerald-500/40 text-emerald-300"
                : "bg-rose-950/20 border-rose-500/40 text-rose-300"
            }`}
          >
            <div>
              <span className="text-xs font-mono uppercase tracking-wider block mb-1">
                Математическое ожидание (EV)
              </span>
              <div className="text-3xl font-extrabold font-mono">
                {evPercent > 0 ? "+" : ""}
                {evPercent.toFixed(1)}%
              </div>
            </div>
            <span className="text-xs mt-3 opacity-90">
              {evPercent > 0
                ? "✓ Выгодная ставка: приносит прибыль на дистанции"
                : "✕ Минусовая ставка: на дистанции приведет к сливу"}
            </span>
          </div>

          {/* Decision Box */}
          <div className="rounded-xl p-4 border border-slate-800 bg-slate-900/60 flex flex-col justify-between">
            <div>
              <span className="text-xs font-mono uppercase tracking-wider text-slate-400 block mb-1">
                Решение бота
              </span>
              <div
                className={`text-2xl font-extrabold ${
                  evPercent > 0 ? "text-emerald-400" : "text-amber-400"
                }`}
              >
                {evPercent > 0 ? "ДЕЛАЕМ СТАВКУ (BET)" : "ПРОПУСК (SKIP)"}
              </div>
            </div>
            <span className="text-xs text-slate-400 mt-3">
              {evPercent > 0
                ? `Преимущество над чатом: ${(p * 100 - (1 / calcOdds) * 100).toFixed(1)}%`
                : "Чат оценил исход точнее или переоценил андердога"}
            </span>
          </div>

          {/* Half Kelly Box */}
          <div className="rounded-xl p-4 border border-purple-900/40 bg-purple-950/20 flex flex-col justify-between">
            <div>
              <span className="text-xs font-mono uppercase tracking-wider text-purple-300 block mb-1">
                Размер ставки (Half-Kelly)
              </span>
              <div className="text-2xl md:text-3xl font-extrabold font-mono text-purple-300">
                {evPercent > 0 ? `${recommendedHalfKellyPts.toLocaleString()} pts` : "0 pts"}
              </div>
            </div>
            <span className="text-xs text-purple-300/80 mt-3 font-mono">
              {evPercent > 0 ? `${((recommendedHalfKellyPts / calcBalance) * 100).toFixed(1)}% от банка` : "0% банка"}
            </span>
          </div>
        </div>
      </div>

      {/* 3 Golden Rules of Twitch Betting */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-5 space-y-3">
          <div className="w-9 h-9 rounded-lg bg-purple-500/20 text-purple-400 flex items-center justify-center font-bold">
            1
          </div>
          <h5 className="font-bold text-white text-base">Тайминг ставки (За 10-15 сек)</h5>
          <p className="text-xs text-slate-400 leading-relaxed">
            Никогда не ставьте в первую секунду открытия ставки! В первые 30 секунд коэффициенты скачут дико. Наш скрипт делает задержку (delay = 45-90 сек) и отправляет запрос в Gemini прямо перед закрытием пула, когда коэффициенты стабилизировались.
          </p>
        </div>

        <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-5 space-y-3">
          <div className="w-9 h-9 rounded-lg bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold">
            2
          </div>
          <h5 className="font-bold text-white text-base">Ловушки стримеров (Bait)</h5>
          <p className="text-xs text-slate-400 leading-relaxed">
            Стримеры часто создают ставки ради контента и троллинга: например "Сделает ли ноускоп 360?". Чат с азартом ставит на "Да", создавая искусственный коэффициент 1.15 на "Нет". ИИ мгновенно вычисляет эту аномалию и забирает легкие баллы.
          </p>
        </div>

        <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-5 space-y-3">
          <div className="w-9 h-9 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold">
            3
          </div>
          <h5 className="font-bold text-white text-base">Критерий Half-Kelly</h5>
          <p className="text-xs text-slate-400 leading-relaxed">
            Полноценный критерий Келли может рекомендовать поставить 35% банка при высокой уверенности. Но серия из 2-3 неожиданных поражений убьет баланс. Half-Kelly (половина формулы) математически гарантирует максимальный рост капитала при минимальной просадке.
          </p>
        </div>
      </div>
    </div>
  );
};
