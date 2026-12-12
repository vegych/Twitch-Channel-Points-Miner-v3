import React, { useState } from "react";
import {
  Terminal,
  Server,
  Copy,
  Check,
  Download,
  ShieldCheck,
  Cpu,
  KeyRound,
  ExternalLink,
  Layers,
  HelpCircle,
  FolderGit2,
  Lock,
  RefreshCw,
} from "lucide-react";

export const LinuxDeployGuide: React.FC = () => {
  const [deployMethod, setDeployMethod] = useState<"systemd" | "tmux" | "docker">("systemd");
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  // Config parameters for generated scripts
  const [serverUser, setServerUser] = useState<string>("root");
  const [installDir, setInstallDir] = useState<string>("/root/twitch-miner");
  const [analyticsPort, setAnalyticsPort] = useState<number>(3000);
  const [serverIp, setServerIp] = useState<string>("123.45.67.89");

  const copyToClipboard = (text: string, index: number) => {
    navigator.clipboard.writeText(text);
    setCopiedIndex(index);
    setTimeout(() => setCopiedIndex(null), 2000);
  };

  const getSystemdServiceCode = () => {
    return `[Unit]
Description=Twitch Channel Points Miner v2 + Gemini AI
After=network.target

[Service]
Type=simple
User=${serverUser}
WorkingDirectory=${installDir}
Environment="GEMINI_API_KEY=ваш_ключ_google_ai_studio"
Environment="PYTHONUNBUFFERED=1"
ExecStart=${installDir}/venv/bin/python3 ${installDir}/run_ultimate_miner.py
Restart=always
RestartSec=10
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target`;
  };

  const getDockerComposeCode = () => {
    return `version: '3.8'

services:
  twitch-miner-ai:
    build: .
    container_name: twitch_miner_ai
    restart: unless-stopped
    environment:
      - GEMINI_API_KEY=ваш_ключ_google_ai_studio
      - PYTHONUNBUFFERED=1
    ports:
      - "${analyticsPort}:${analyticsPort}"
    volumes:
      - ./data:/app/data
      - ./cookies.jar:/app/cookies.jar
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "3"`;
  };

  const getDockerfileCode = () => {
    return `FROM python:3.11-slim

WORKDIR /app

# Установка системных утилит
RUN apt-get update && apt-get install -y --no-install-recommends \\
    git build-essential curl && \\
    rm -rf /var/lib/apt/lists/*

# Копирование зависимостей и установка
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && \\
    pip install --no-cache-dir google-genai colorama

# Копирование исходного кода
COPY . .

CMD ["python3", "run_ultimate_miner.py"]`;
  };

  return (
    <div className="space-y-8 text-slate-200">
      {/* Top Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-slate-900 via-indigo-950/70 to-slate-900 border border-indigo-500/30 p-6 md:p-8 shadow-2xl relative overflow-hidden">
        <div className="flex flex-col md:flex-row items-start md:items-center gap-6 relative z-10">
          <div className="w-16 h-16 rounded-2xl bg-indigo-600/20 border border-indigo-400/40 flex items-center justify-center shrink-0 shadow-inner">
            <Server className="w-9 h-9 text-indigo-400" />
          </div>
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 mb-2">
              <Terminal className="w-3.5 h-3.5" />
              Руководство по Linux / VPS / Ubuntu / Debian
            </div>
            <h2 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight">
              Развертывание Twitch Miner AI на сервере 24/7
            </h2>
            <p className="mt-2 text-slate-300 text-sm md:text-base leading-relaxed max-w-4xl">
              Скрипт идеально подходит для работы на любом дешевом виртуальном сервере (VPS за 1-2$ в месяц или бесплатном Oracle Cloud / Raspberry Pi). Он потребляет менее 30 МБ оперативной памяти и практически 0% CPU. Ниже описаны проверенные способы запуска с автоматическим перезапуском при перезагрузке сервера.
            </p>
          </div>
        </div>
      </div>

      {/* Headless Auth Tip Box (Critical for Twitch on Linux) */}
      <div className="rounded-2xl bg-amber-950/20 border border-amber-500/40 p-6 space-y-4 shadow-lg">
        <div className="flex items-center gap-2.5 text-amber-300 font-bold text-base">
          <KeyRound className="w-5 h-5 text-amber-400" />
          <span>Критически важно: Авторизация Twitch на сервере без графического интерфейса (Headless)</span>
        </div>
        <p className="text-xs md:text-sm text-amber-200/90 leading-relaxed">
          На сервере Linux нет монитора и браузера, поэтому есть <strong>два надежных способа</strong> залогиниться:
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          {/* Method 1: CLI 2FA */}
          <div className="rounded-xl bg-slate-950/80 border border-amber-900/50 p-4 space-y-2">
            <span className="text-xs font-bold text-amber-400 block font-mono">
              Способ 1 (Самый простой): Логин и пароль в терминале
            </span>
            <p className="text-xs text-slate-300 leading-relaxed">
              При первом запуске скрипта майнер сам запросит в консоли код 2FA (приходит на почту или телефон). Вы просто вводите 6 цифр прямо в SSH-терминал. Бот сохраняет сессию в локальный файл cookies, и больше вводить пароль не потребуется!
            </p>
          </div>

          {/* Method 2: auth-token cookie */}
          <div className="rounded-xl bg-slate-950/80 border border-amber-900/50 p-4 space-y-2">
            <span className="text-xs font-bold text-amber-400 block font-mono">
              Способ 2 (100% обход капчи): Кука `auth-token`
            </span>
            <p className="text-xs text-slate-300 leading-relaxed">
              Откройте на домашнем ПК Twitch в браузере &rarr; нажмите <code>F12</code> &rarr; вкладка <strong>Application / Cookies</strong> &rarr; скопируйте значение куки <code className="text-purple-300 font-bold">auth-token</code>. Вставьте её в майнер: бот сразу заходит авторизованным без каких-либо смс и капч.
            </p>
          </div>
        </div>
      </div>

      {/* Interactive Deployment Method Selector */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-6 md:p-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <span className="text-xs font-mono text-purple-400 uppercase tracking-wider font-bold block mb-1">
              Выберите способ фонового запуска
            </span>
            <h3 className="text-lg md:text-xl font-bold text-white">
              Как вы хотите запускать скрипт на сервере?
            </h3>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setDeployMethod("systemd")}
              className={`px-3.5 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
                deployMethod === "systemd"
                  ? "bg-indigo-600 text-white shadow-lg shadow-indigo-900/30 font-bold"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              <span>1. Systemd Service (Рекомендуется)</span>
            </button>

            <button
              onClick={() => setDeployMethod("tmux")}
              className={`px-3.5 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
                deployMethod === "tmux"
                  ? "bg-indigo-600 text-white shadow-lg shadow-indigo-900/30 font-bold"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
            >
              <Terminal className="w-4 h-4" />
              <span>2. Tmux (Быстрый старт)</span>
            </button>

            <button
              onClick={() => setDeployMethod("docker")}
              className={`px-3.5 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
                deployMethod === "docker"
                  ? "bg-indigo-600 text-white shadow-lg shadow-indigo-900/30 font-bold"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
            >
              <Layers className="w-4 h-4" />
              <span>3. Docker Compose</span>
            </button>
          </div>
        </div>

        {/* Server Parameter Customizer */}
        <div className="rounded-xl bg-slate-950 border border-slate-800/80 p-4 space-y-3">
          <span className="text-xs font-bold text-slate-300 uppercase tracking-wider block">
            Параметры вашего сервера (подставляются в команды ниже):
          </span>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="text-slate-400 block mb-1">Пользователь Linux</label>
              <input
                type="text"
                value={serverUser}
                onChange={(e) => setServerUser(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
              />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">Путь к папке бота</label>
              <input
                type="text"
                value={installDir}
                onChange={(e) => setInstallDir(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
              />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">IP адрес сервера</label>
              <input
                type="text"
                value={serverIp}
                onChange={(e) => setServerIp(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
              />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">Порт веб-аналитики</label>
              <input
                type="number"
                value={analyticsPort}
                onChange={(e) => setAnalyticsPort(Number(e.target.value))}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
              />
            </div>
          </div>
        </div>

        {/* METHOD 1: SYSTEMD SERVICE */}
        {deployMethod === "systemd" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            <div className="space-y-2">
              <h4 className="font-bold text-white text-base flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-indigo-600 text-white text-xs flex items-center justify-center font-bold">1</span>
                <span>Загрузка файлов по SSH в {installDir} и установка зависимостей</span>
              </h4>
              <p className="text-xs text-slate-400">
                Скопируйте все файлы проекта по SSH (SCP/SFTP/FileZilla) прямо в папку <code className="text-purple-300 font-mono">{installDir}</code>, а затем выполните команды в терминале сервера:
              </p>
              <div className="relative group">
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 font-mono text-xs text-emerald-400 space-y-1 overflow-x-auto">
                  <div className="text-slate-500"># 1. Загрузка всех файлов с локального ПК на VPS (SCP / SFTP):</div>
                  <div className="text-purple-300"># scp -r ./* {serverUser}@{serverIp}:{installDir}/</div>
                  <div className="text-slate-500 pt-2"># 3. Обновляем пакеты и начисто ставим современный Node.js 20 LTS</div>
                  <div>apt update && apt install -y python3 python3-pip python3-venv curl screen git</div>
                  <div className="text-slate-500"># Удаляем старые системные пакеты Ubuntu во избежание конфликта dpkg (libnode-dev)</div>
                  <div>apt purge -y libnode-dev libnode72 nodejs npm && apt autoremove -y</div>
                  <div>curl -fsSL https://deb.nodesource.com/setup_20.x | bash -</div>
                  <div>apt install -y nodejs</div>
                  <div className="text-slate-500 pt-2"># 4. Настраиваем виртуальное окружение Python</div>
                  <div>python3 -m venv venv</div>
                  <div>source venv/bin/activate</div>
                  <div>pip install --upgrade pip</div>
                  <div>pip install requests websockets cryptography colorama python-telegram-bot pydantic google-genai openai</div>
                  <div className="text-slate-500 pt-2"># 5. Устанавливаем Node.js пакеты веб-панели и собираем</div>
                  <div>npm install --legacy-peer-deps</div>
                  <div>npm run build</div>
                </div>
                <button
                  onClick={() =>
                    copyToClipboard(
                      `cd ${installDir}\napt update && apt install -y python3 python3-pip python3-venv curl screen git\napt purge -y libnode-dev libnode72 nodejs npm 2>/dev/null || true\ncurl -fsSL https://deb.nodesource.com/setup_20.x | bash -\napt install -y nodejs || (dpkg -i --force-overwrite /var/cache/apt/archives/nodejs_20*.deb && apt-get -f install -y)\npython3 -m venv venv\nsource venv/bin/activate\npip install --upgrade pip\npip install requests websockets cryptography colorama python-telegram-bot pydantic google-genai openai\nnpm install --legacy-peer-deps\nnpm run build`,
                      1
                    )
                  }
                  className="absolute top-3 right-3 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center gap-1.5 cursor-pointer opacity-80 group-hover:opacity-100 transition-opacity"
                >
                  {copiedIndex === 1 ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedIndex === 1 ? "Скопировано!" : "Копировать"}</span>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="font-bold text-white text-base flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-indigo-600 text-white text-xs flex items-center justify-center font-bold">3</span>
                <span>Создание службы автозапуска Systemd</span>
              </h4>
              <p className="text-xs text-slate-400">
                Создайте файл службы <code className="text-purple-300 font-mono">/etc/systemd/system/twitch-miner.service</code>:
              </p>
              <div className="relative group">
                <pre className="bg-slate-950 border border-slate-800 rounded-xl p-4 font-mono text-xs text-purple-300 overflow-x-auto whitespace-pre">
                  {getSystemdServiceCode()}
                </pre>
                <button
                  onClick={() => copyToClipboard(getSystemdServiceCode(), 2)}
                  className="absolute top-3 right-3 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center gap-1.5 cursor-pointer opacity-80 group-hover:opacity-100 transition-opacity"
                >
                  {copiedIndex === 2 ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedIndex === 2 ? "Скопировано!" : "Копировать сервис"}</span>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="font-bold text-white text-base flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-indigo-600 text-white text-xs flex items-center justify-center font-bold">4</span>
                <span>Включение и запуск службы 24/7</span>
              </h4>
              <div className="relative group">
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 font-mono text-xs text-emerald-400 space-y-1 overflow-x-auto">
                  <div className="text-slate-500"># Перечитываем конфигурацию служб</div>
                  <div>sudo systemctl daemon-reload</div>
                  <div className="text-slate-500 pt-1"># Включаем автозапуск при перезагрузке сервера и стартуем сейчас</div>
                  <div>sudo systemctl enable --now twitch-miner</div>
                  <div className="text-slate-500 pt-1"># Проверяем статус работы службы</div>
                  <div>sudo systemctl status twitch-miner</div>
                  <div className="text-slate-500 pt-1"># Просмотр логов в реальном времени (live log stream):</div>
                  <div className="text-amber-300">journalctl -u twitch-miner -f</div>
                </div>
                <button
                  onClick={() =>
                    copyToClipboard(
                      "sudo systemctl daemon-reload\nsudo systemctl enable --now twitch-miner\nsudo systemctl status twitch-miner\njournalctl -u twitch-miner -f",
                      3
                    )
                  }
                  className="absolute top-3 right-3 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center gap-1.5 cursor-pointer opacity-80 group-hover:opacity-100 transition-opacity"
                >
                  {copiedIndex === 3 ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedIndex === 3 ? "Скопировано!" : "Копировать"}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* METHOD 2: TMUX */}
        {deployMethod === "tmux" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            <div className="space-y-2">
              <h4 className="font-bold text-white text-base">
                Быстрый запуск через утилиту Tmux (без создания служб)
              </h4>
              <p className="text-xs text-slate-400 leading-relaxed">
                <code>tmux</code> создает отдельную виртуальную сессию в терминале, которая продолжает работать, даже если вы закроете окно SSH и выключите свой компьютер.
              </p>

              <div className="relative group">
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 font-mono text-xs text-emerald-400 space-y-1.5 overflow-x-auto">
                  <div className="text-slate-500"># 1. Устанавливаем tmux</div>
                  <div>sudo apt install -y tmux</div>
                  <div className="text-slate-500 pt-1"># 2. Создаем новую сессию с именем 'miner'</div>
                  <div>tmux new -s miner</div>
                  <div className="text-slate-500 pt-1"># 3. Внутри сессии переходим в папку и активируем venv</div>
                  <div>cd {installDir} && source venv/bin/activate</div>
                  <div className="text-slate-500 pt-1"># 4. Задаем API ключ и запускаем майнер</div>
                  <div>export GEMINI_API_KEY="ваш_ключ"</div>
                  <div>python3 run_ultimate_miner.py</div>
                  <div className="text-slate-500 pt-2">
                    # 5. Чтобы отключиться от сессии (оставив бота работать 24/7):
                  </div>
                  <div className="text-amber-300">Нажмите комбинацию клавиш: Ctrl + B, затем отпустите и нажмите клавишу D</div>
                  <div className="text-slate-500 pt-2"># 6. Чтобы в любой момент вернуться и посмотреть логи:</div>
                  <div>tmux attach -t miner</div>
                </div>
                <button
                  onClick={() =>
                    copyToClipboard(
                      `sudo apt install -y tmux\ntmux new -s miner\ncd ${installDir} && source venv/bin/activate\nexport GEMINI_API_KEY="ваш_ключ"\npython3 run_ultimate_miner.py`,
                      4
                    )
                  }
                  className="absolute top-3 right-3 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center gap-1.5 cursor-pointer opacity-80 group-hover:opacity-100 transition-opacity"
                >
                  {copiedIndex === 4 ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedIndex === 4 ? "Скопировано!" : "Копировать"}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* METHOD 3: DOCKER COMPOSE */}
        {deployMethod === "docker" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            <div className="space-y-2">
              <h4 className="font-bold text-white text-base">Контейнеризация с Docker и Docker Compose</h4>
              <p className="text-xs text-slate-400">
                Создайте два файла в папке с ботом для полной изоляции и моментального перезапуска:
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <span className="text-xs font-mono font-bold text-purple-400 block mb-1">Dockerfile:</span>
                  <pre className="bg-slate-950 border border-slate-800 rounded-xl p-3 font-mono text-[11px] text-slate-300 overflow-x-auto">
                    {getDockerfileCode()}
                  </pre>
                </div>
                <div>
                  <span className="text-xs font-mono font-bold text-purple-400 block mb-1">docker-compose.yml:</span>
                  <pre className="bg-slate-950 border border-slate-800 rounded-xl p-3 font-mono text-[11px] text-slate-300 overflow-x-auto">
                    {getDockerComposeCode()}
                  </pre>
                </div>
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 font-mono text-xs text-emerald-400 space-y-1">
                <div className="text-slate-500"># Запуск контейнера в фоновом режиме (-d):</div>
                <div>docker compose up -d --build</div>
                <div className="text-slate-500 pt-1"># Просмотр логов:</div>
                <div>docker logs -f twitch_miner_ai</div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Accessing Web Analytics from Your PC (SSH Port Forwarding) */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-6 md:p-8 space-y-4">
        <div className="flex items-center gap-2 text-white font-bold text-base">
          <Lock className="w-5 h-5 text-emerald-400" />
          <span>Как безопасно открыть веб-аналитику ({analyticsPort}) на вашем домашнем ПК</span>
        </div>
        <p className="text-xs md:text-sm text-slate-300 leading-relaxed">
          Чтобы не открывать порт наружу всему интернету и защитить дашборд от сканеров, используйте безопасный <strong>SSH туннель</strong>. На вашем домашнем компьютере (Windows PowerShell или MacOS терминал) выполните одну команду:
        </p>

        <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 font-mono text-xs text-emerald-400 flex items-center justify-between gap-3">
          <code>ssh -L {analyticsPort}:127.0.0.1:{analyticsPort} {serverUser}@{serverIp}</code>
          <button
            onClick={() =>
              copyToClipboard(
                `ssh -L ${analyticsPort}:127.0.0.1:${analyticsPort} ${serverUser}@${serverIp}`,
                5
              )
            }
            className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs shrink-0 cursor-pointer"
          >
            {copiedIndex === 5 ? "Скопировано!" : "Копировать"}
          </button>
        </div>

        <p className="text-xs text-slate-400">
          После этого откройте браузер на вашем ПК и перейдите по адресу:{" "}
          <strong className="text-emerald-400 font-mono">http://localhost:{analyticsPort}</strong> — графики откроются прямо из вашего сервера!
        </p>
      </div>
    </div>
  );
};
