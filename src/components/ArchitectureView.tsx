import React from "react";
import { CheckCircle2, ArrowRight, BrainCircuit, Terminal, Cpu, ShieldAlert, Sparkles, Layers } from "lucide-react";

export const ArchitectureView: React.FC = () => {
  return (
    <div className="space-y-8 text-slate-200">
      {/* Top Banner Answer */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-purple-950/80 via-slate-900 to-indigo-950/80 border border-purple-500/30 p-6 md:p-8 shadow-2xl">
        <div className="absolute top-0 right-0 -mr-16 -mt-16 w-64 h-64 bg-purple-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="flex flex-col md:flex-row items-start md:items-center gap-6 relative z-10">
          <div className="w-16 h-16 rounded-2xl bg-purple-600/20 border border-purple-400/40 flex items-center justify-center shrink-0 shadow-inner">
            <BrainCircuit className="w-9 h-9 text-purple-400 animate-pulse" />
          </div>
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 mb-2">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Ответ: ДА, на 100% возможно и очень эффективно
            </div>
            <h2 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight">
              Интеграция ИИ в Twitch-Channel-Points-Miner-v2
            </h2>
            <p className="mt-2 text-slate-300 text-sm md:text-base leading-relaxed max-w-3xl">
              Скрипт <code className="text-purple-300 font-mono bg-purple-950/60 px-1.5 py-0.5 rounded">rdavydov/Twitch-Channel-Points-Miner-v2</code> перехватывает события открытия ставок через WebSocket PubSub Twitch. Стандартные стратегии бота (SMART, HIGH_ODDS, MOST_VOTED) не понимают смысла вопроса и игры стримера. Подключив API ключ (Gemini Flash), вы превращаете слепого кликера в умного аналитика с оценкой матожидания (+EV).
            </p>
          </div>
        </div>
      </div>

      {/* Visual Pipeline Flow */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-6 md:p-8 space-y-6">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <Layers className="w-5 h-5 text-purple-400" />
            <h3 className="text-lg font-bold text-white">Как устроен конвейер ставки с ИИ</h3>
          </div>
          <span className="text-xs font-mono text-purple-400 bg-purple-950/60 border border-purple-800/50 px-2.5 py-1 rounded-lg">
            Архитектура хука
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 relative">
          {/* Step 1 */}
          <div className="rounded-xl bg-slate-950/80 border border-slate-800/80 p-5 flex flex-col justify-between hover:border-purple-500/40 transition-colors">
            <div>
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-bold">1. СОБЫТИЕ</span>
                <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-ping" />
              </div>
              <h4 className="font-semibold text-white text-sm mb-1">Twitch PubSub / EventSub</h4>
              <p className="text-xs text-slate-400 leading-relaxed">
                Стример запускает Prediction. Майнер получает JSON: название ("Выиграет ли клатч?"), варианты исходов, пулы очков и таймер (60-120 сек).
              </p>
            </div>
            <div className="mt-4 pt-3 border-t border-slate-800/60 font-mono text-[11px] text-cyan-400">
              predict-window-open
            </div>
          </div>

          {/* Arrow 1 */}
          <div className="hidden md:flex absolute left-[24%] top-1/2 -translate-y-1/2 -translate-x-1/2 z-10 text-slate-600">
            <ArrowRight className="w-5 h-5 text-purple-400" />
          </div>

          {/* Step 2 */}
          <div className="rounded-xl bg-slate-950/80 border border-slate-800/80 p-5 flex flex-col justify-between hover:border-purple-500/40 transition-colors">
            <div>
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-mono px-2 py-0.5 rounded bg-purple-900/40 text-purple-300 font-bold">2. ХУК В PYTHON</span>
                <Terminal className="w-4 h-4 text-purple-400" />
              </div>
              <h4 className="font-semibold text-white text-sm mb-1">AI Prediction Strategy</h4>
              <p className="text-xs text-slate-400 leading-relaxed">
                Вместо слепого выбора майнер вызывает наш модуль <code className="text-purple-300">ai_prediction_strategy.py</code>. Он собирает мета-данные: стример, игра, коэффициенты чата.
              </p>
            </div>
            <div className="mt-4 pt-3 border-t border-slate-800/60 font-mono text-[11px] text-purple-400">
              decide_bet(prediction, bank)
            </div>
          </div>

          {/* Arrow 2 */}
          <div className="hidden md:flex absolute left-[49%] top-1/2 -translate-y-1/2 -translate-x-1/2 z-10 text-slate-600">
            <ArrowRight className="w-5 h-5 text-purple-400" />
          </div>

          {/* Step 3 */}
          <div className="rounded-xl bg-purple-950/30 border border-purple-500/40 p-5 flex flex-col justify-between shadow-lg shadow-purple-950/30">
            <div>
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-mono px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 font-bold">3. GEMINI API</span>
                <Cpu className="w-4 h-4 text-purple-300" />
              </div>
              <h4 className="font-semibold text-white text-sm mb-1">Анализ вероятности и EV</h4>
              <p className="text-xs text-slate-300 leading-relaxed">
                ИИ рассчитывает реальный шанс успеха (P), отделяя его от эмоционального перекоса чата. Считается формула Келли: если EV &gt; 0 — ставим, иначе — SKIP.
              </p>
            </div>
            <div className="mt-4 pt-3 border-t border-purple-500/30 font-mono text-[11px] text-emerald-400 flex items-center justify-between">
              <span>gemini-3.8-flash</span>
              <span className="text-xs">⚡ &lt;1.2 сек</span>
            </div>
          </div>

          {/* Arrow 3 */}
          <div className="hidden md:flex absolute left-[74%] top-1/2 -translate-y-1/2 -translate-x-1/2 z-10 text-slate-600">
            <ArrowRight className="w-5 h-5 text-purple-400" />
          </div>

          {/* Step 4 */}
          <div className="rounded-xl bg-slate-950/80 border border-slate-800/80 p-5 flex flex-col justify-between hover:border-emerald-500/40 transition-colors">
            <div>
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-mono px-2 py-0.5 rounded bg-emerald-950/40 text-emerald-300 font-bold">4. ДЕЙСТВИЕ</span>
                <Sparkles className="w-4 h-4 text-emerald-400" />
              </div>
              <h4 className="font-semibold text-white text-sm mb-1">Отправка в Twitch API</h4>
              <p className="text-xs text-slate-400 leading-relaxed">
                Майнер отправляет точный GraphQL-запрос ставки на выбранный ID исхода с оптимальным количеством очков. Результат пишется в консоль со статистикой.
              </p>
            </div>
            <div className="mt-4 pt-3 border-t border-slate-800/60 font-mono text-[11px] text-emerald-400">
              bet(outcome_id, points)
            </div>
          </div>
        </div>
      </div>

      {/* Comparison: Built-in vs AI */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-rose-950/15 border border-rose-900/40 p-6 space-y-4">
          <div className="flex items-center gap-2 text-rose-400 font-bold text-base">
            <ShieldAlert className="w-5 h-5" />
            Проблема встроенных стратегий майнера
          </div>
          <ul className="space-y-2.5 text-xs md:text-sm text-slate-300">
            <li className="flex items-start gap-2">
              <span className="text-rose-400 font-mono mt-0.5">✕</span>
              <span><strong>Strategy.SMART</strong> просто ставит на исход с максимальным коэффициентом — на дистанции это ведет к постоянным проигрышам на андердогах.</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-rose-400 font-mono mt-0.5">✕</span>
              <span><strong>Strategy.MOST_VOTED</strong> слепо повторяет за чатом, а чат на твиче часто рофлит, верит в невероятные камбэки или намеренно сливает баллы.</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-rose-400 font-mono mt-0.5">✕</span>
              <span>Бот не понимает контекст: "Сделает ли эйс в пистолетке?" — шанс 2%, но майнер видит кэф 6x и может слить весь банк!</span>
            </li>
          </ul>
        </div>

        <div className="rounded-2xl bg-emerald-950/15 border border-emerald-900/40 p-6 space-y-4">
          <div className="flex items-center gap-2 text-emerald-400 font-bold text-base">
            <Sparkles className="w-5 h-5" />
            Преимущества AI-модели (Gemini API)
          </div>
          <ul className="space-y-2.5 text-xs md:text-sm text-slate-300">
            <li className="flex items-start gap-2">
              <span className="text-emerald-400 font-mono mt-0.5">✓</span>
              <span><strong>Понимание игры и меты:</strong> Модель знает специфику CS2, Dota 2, Valorant, сложность спидранов и оценивает реалистичность вопроса.</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-emerald-400 font-mono mt-0.5">✓</span>
              <span><strong>Математический фильтр (+EV):</strong> Если ставка невыгодна по теории вероятностей, бот пропускает ставку (SKIP) и сохраняет баллы.</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-emerald-400 font-mono mt-0.5">✓</span>
              <span><strong>Критерий Келли:</strong> Размер ставки подстраивается под математическое преимущество, предотвращая слив банка при серии неудач.</span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
};
