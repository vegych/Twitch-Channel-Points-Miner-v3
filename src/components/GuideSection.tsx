import React from "react";
import { KeyRound, Terminal, FolderTree, PlayCircle, ShieldCheck, HelpCircle, AlertTriangle } from "lucide-react";

export const GuideSection: React.FC = () => {
  return (
    <div className="space-y-8 text-slate-200">
      {/* Title */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-6 md:p-8 space-y-3">
        <span className="text-xs font-mono text-purple-400 uppercase tracking-wider font-bold">
          Пошаговая инструкция установки
        </span>
        <h3 className="text-xl md:text-2xl font-bold text-white">
          Как подключить ИИ к вашему Twitch-Channel-Points-Miner-v2 за 5 минут
        </h3>
        <p className="text-xs md:text-sm text-slate-400 leading-relaxed max-w-3xl">
          Вам не нужно переписывать весь майнер или лезть в закрытые классы библиотеки. Интеграция строится через отдельный подключаемый файл стратегии и хук в <code className="text-purple-300 font-mono">run.py</code>.
        </p>
      </div>

      {/* Step by Step Cards */}
      <div className="space-y-4">
        {/* Step 1 */}
        <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-5 flex flex-col md:flex-row gap-5 items-start">
          <div className="w-10 h-10 rounded-xl bg-purple-600/20 border border-purple-500/40 text-purple-400 flex items-center justify-center font-bold shrink-0">
            1
          </div>
          <div className="space-y-2 flex-1">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-purple-400" />
              <h4 className="font-bold text-white text-base">Получите бесплатный API ключ Gemini</h4>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Перейдите в <strong className="text-white">Google AI Studio</strong> (aistudio.google.com) и нажмите <strong className="text-white">Get API Key</strong>. Бесплатный тарифный план (Free Tier) предоставляет достаточный лимит запросов в минуту (до 15 RPM), чего с головой хватает для сотен стримов одновременно.
            </p>
          </div>
        </div>

        {/* Step 2 */}
        <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-5 flex flex-col md:flex-row gap-5 items-start">
          <div className="w-10 h-10 rounded-xl bg-purple-600/20 border border-purple-500/40 text-purple-400 flex items-center justify-center font-bold shrink-0">
            2
          </div>
          <div className="space-y-2 flex-1">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-purple-400" />
              <h4 className="font-bold text-white text-base">Установите библиотеки в виртуальное окружение майнера</h4>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Откройте терминал в папке с вашим майнером и установите официальный SDK Google GenAI:
            </p>
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-3 font-mono text-xs text-emerald-400">
              pip install google-genai colorama
            </div>
          </div>
        </div>

        {/* Step 3 */}
        <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-5 flex flex-col md:flex-row gap-5 items-start">
          <div className="w-10 h-10 rounded-xl bg-purple-600/20 border border-purple-500/40 text-purple-400 flex items-center justify-center font-bold shrink-0">
            3
          </div>
          <div className="space-y-2 flex-1">
            <div className="flex items-center gap-2">
              <FolderTree className="w-4 h-4 text-purple-400" />
              <h4 className="font-bold text-white text-base">Добавьте файл ai_prediction_strategy.py</h4>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Скачайте сгенерированный файл из вкладки <strong>«Код и файлы»</strong> и положите его в корень репозитория, рядом с вашим <code className="text-purple-300 font-mono">run.py</code>.
            </p>
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-2.5 font-mono text-[11px] text-slate-400">
              Twitch-Channel-Points-Miner-v2/<br />
              ├── TwitchChannelPointsMiner/<br />
              ├── <strong>ai_prediction_strategy.py</strong>  <span className="text-emerald-400">&larr; положить сюда</span><br />
              ├── <strong>run.py</strong><br />
              └── requirements.txt
            </div>
          </div>
        </div>

        {/* Step 4 */}
        <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-5 flex flex-col md:flex-row gap-5 items-start">
          <div className="w-10 h-10 rounded-xl bg-purple-600/20 border border-purple-500/40 text-purple-400 flex items-center justify-center font-bold shrink-0">
            4
          </div>
          <div className="space-y-2 flex-1">
            <div className="flex items-center gap-2">
              <PlayCircle className="w-4 h-4 text-purple-400" />
              <h4 className="font-bold text-white text-base">Задайте API ключ и запустите майнер</h4>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Задайте переменную окружения и запустите бота привычным способом:
            </p>
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-3 font-mono text-xs text-slate-300 space-y-1">
              <div className="text-slate-500"># Windows:</div>
              <div>set GEMINI_API_KEY="AIzaSy..."</div>
              <div>python run.py</div>
              <div className="text-slate-500 pt-1"># Linux / MacOS:</div>
              <div>export GEMINI_API_KEY="AIzaSy..." && python3 run.py</div>
            </div>
          </div>
        </div>
      </div>

      {/* FAQ & Safe Practices */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-6 md:p-8 space-y-5">
        <div className="flex items-center gap-2 text-white font-bold text-lg">
          <HelpCircle className="w-5 h-5 text-purple-400" />
          <span>Часто задаваемые вопросы (FAQ)</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <h5 className="font-semibold text-white text-sm">
              Успеет ли ИИ ответить до закрытия ставки (таймаут)?
            </h5>
            <p className="text-xs text-slate-400 leading-relaxed">
              Да! На Twitch окно предсказания обычно длится от 60 до 120 секунд. Модель <strong className="text-purple-300">gemini-2.5-flash</strong> возвращает ответ в среднем за <strong>0.6 – 1.1 секунды</strong>. В коде также предусмотрен жесткий таймаут (4 секунды): если интернет залагал, бот не зависнет, а сделает фоллбэк.
            </p>
          </div>

          <div className="space-y-2">
            <h5 className="font-semibold text-white text-sm">
              Банят ли на Twitch за использование ИИ в ставках?
            </h5>
            <p className="text-xs text-slate-400 leading-relaxed">
              Для серверов Twitch ставка выглядит абсолютно так же, как ставка обычного человека или стандартного майнера (GraphQL запрос <code className="text-purple-300 font-mono">MakePrediction</code>). Сервер Twitch не имеет доступа к тому, как вы выбрали исход — мозгом или Gemini. Главное — не отправлять ставки за 0.01 сек после старта (наш скрипт делает реалистичную задержку).
            </p>
          </div>

          <div className="space-y-2">
            <h5 className="font-semibold text-white text-sm">
              Что если стример играет в неизвестную инди-игру?
            </h5>
            <p className="text-xs text-slate-400 leading-relaxed">
              Gemini обучена на огромном пласте интернета и понимает правила даже нишевых игр. Если данных о конкретной механике нет, ИИ оценивает формулировку вопроса на здравый смысл и баланс коэффициентов, либо безопасно возвращает <strong>SKIP</strong>.
            </p>
          </div>

          <div className="space-y-2">
            <h5 className="font-semibold text-white text-sm">
              Сколько стоит использование Gemini API?
            </h5>
            <p className="text-xs text-slate-400 leading-relaxed">
              На бесплатном тарифе (Free Tier) в Google AI Studio модель Flash бесплатна (в пределах лимитов 15 запросов в минуту). Для Twitch майнера даже 1 запрос в минуту — это уже редкое событие (ставки открываются раз в 15-40 минут на стрим). То есть для вас это <strong>100% бесплатно</strong>.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
