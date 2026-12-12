# 🚀 Руководство по установке и развертыванию Twitch Miner & Web Panel

Данная документация описывает процесс заливки файлов по **SSH (SFTP/SCP/Rsync)** на Linux сервер в папку `/root/twitch-miner/`, установку зависимостей, настройку автозапуска и SSL-сертификата.

---

## 📋 Основной сценарий развертывания

Все файлы проекта передаются напрямую по SSH на ваш сервер в директорию:
```bash
/root/twitch-miner/
```

---

## 🐧 Часть 1. Развертывание на Linux (Ubuntu / Debian / CentOS)

### 1️⃣ Передача файлов на сервер по SSH

Выберите удобный способ загрузки файлов из вашей локальной системы в `/root/twitch-miner/`:

#### Способ A. Через консоль SCP / Rsync (Linux / macOS / Windows PowerShell):
```bash
# Использование SCP:
scp -r ./* root@IP_ВАШЕГО_СЕРВЕРА:/root/twitch-miner/

# Или использование Rsync (рекомендуется — сохраняет config.json и certs нетронутыми!):
rsync -avz --exclude 'node_modules' --exclude 'venv' --exclude '.git' --exclude 'config.json' --exclude 'certs' ./ root@IP_ВАШЕГО_СЕРВЕРА:/root/twitch-miner/
```

#### Способ B. Через SFTP клиент (FileZilla / WinSCP / Cyberduck):
1. Откройте **FileZilla** или **WinSCP**.
2. Введите параметры подключения:
   - **Хост**: `IP_ВАШЕГО_СЕРВЕРА` (порт `22`)
   - **Пользователь**: `root`
   - **Пароль** или **SSH-ключ**
3. Перейдите в каталог `/root/` и создайте папку `twitch-miner`.
4. Перетащите все файлы проекта в `/root/twitch-miner/`.

#### Способ C. Через VS Code Remote - SSH:
1. Установите расширение **Remote - SSH** в VS Code.
2. Подключитесь к `root@IP_ВАШЕГО_СЕРВЕРА`.
3. Откройте папку `/root/twitch-miner/` и скопируйте файлы проекта прямо в редакторе.

---

### 2️⃣ Установка зависимостей на сервере

Подключитесь к серверу по SSH:
```bash
ssh root@IP_ВАШЕГО_СЕРВЕРА
```

Перейдите в рабочую директорию:
```bash
cd /root/twitch-miner
```

Установите необходимые пакеты Python 3, Node.js и системные утилиты:
```bash
# Обновление пакетов и установка базовых утилит
apt update && apt upgrade -y
apt install -y python3 python3-pip python3-venv curl screen git rsync

# ВАЖНО: Удаление старых конфликтующих пакетов Ubuntu (libnode-dev / nodejs 12)
apt remove -y --purge libnode-dev libnode72 nodejs npm 2>/dev/null || true

# Установка современного Node.js 20+ LTS
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs || dpkg -i --force-overwrite /var/cache/apt/archives/nodejs_20*.deb && apt-get -f install -y

# Проверка версии Node (должна быть v20.x или новее)
node -v

# 1. Настройка виртуального окружения Python
python3 -m venv venv
source venv/bin/activate
pip install --upgrade pip
pip install requests websockets cryptography colorama python-telegram-bot pydantic google-genai openai

# 2. Установка Node.js зависимостей и сборка веб-панели
# Очистка старых модулей и поврежденного кэша npm (исправляет баг edgesOut в npm)
rm -rf node_modules package-lock.json
npm cache clean --force

# Установка зависимостей с флагом --legacy-peer-deps:
npm install --legacy-peer-deps

# Сборка фронтенда
npm run build
```

---

### 3️⃣ Автоматический HTTPS / SSL (в стиле 3x-ui Auto-SSL)

При первом запуске сервера веб-панели (`npx tsx server.ts` или `npm run dev`) система **автоматически сгенерирует самоподписанный SSL-сертификат** и настроит автопродление каждые 30 дней.
- Сертификат сохраняется в `/root/twitch-miner/certs/cert.pem`
- Приватный ключ сохраняется в `/root/twitch-miner/certs/key.pem`
- Панель доступна по защищенному протоколу: **`https://IP_ВАШЕГО_СЕРВЕРА:3443`** и по обычному: **`http://IP_ВАШЕГО_СЕРВЕРА:3000`**

---

### 4️⃣ Запуск сервера (Быстрый запуск или Служба 24/7)

> **⚠️ Важное примечание по Node.js:**
> Поскольку файл сервера написан на TypeScript (`server.ts`), обычная команда `node server.ts` выдает ошибку `ERR_UNKNOWN_FILE_EXTENSION`.
> Запускайте через `npx tsx server.ts` (или скомпилируйте в чистый JS).

#### Вариант 1. Быстрый прямой запуск (в консоли или screen)
```bash
# Прямой запуск через tsx:
npx tsx server.ts

# Или через npm script:
npm run dev
```

#### Вариант 2. Компиляция в нативный JavaScript (server.mjs)
Если вы хотите запускать стандартным `node`:
```bash
# Быстрая сборка в чистый ESM JS (занимает 0.1 сек):
npx esbuild server.ts --bundle --platform=node --format=esm --outfile=server.mjs --packages=external

# Запуск стандартным Node.js:
node server.mjs
```

---

### 5️⃣ Настройка фонового автозапуска 24/7 через systemd (Рекомендуется)

Создайте файл службы:
```bash
nano /etc/systemd/system/twitch-miner.service
```

Вставьте конфигурацию:
```ini
[Unit]
Description=Twitch Points Miner & Web Panel Service
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=/root/twitch-miner
Environment="NODE_ENV=production"
Environment="PORT=3000"
Environment="HTTPS_PORT=3443"
ExecStart=/root/twitch-miner/node_modules/.bin/tsx /root/twitch-miner/server.ts
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Активируйте и запустите службу:
```bash
# Перезагружаем конфигурацию служб
systemctl daemon-reload

# Включаем автозапуск и запускаем сейчас
systemctl enable --now twitch-miner

# Проверяем статус работы
systemctl status twitch-miner

# Просмотр логов в реальном времени:
journalctl -u twitch-miner -f
```

#### Вариант B. Запуск через PM2 (Node Process Manager)

```bash
# Установка PM2 глобально
npm install -g pm2

# Запуск приложения из /root/twitch-miner
cd /root/twitch-miner
pm2 start server.ts --name twitch-miner --Interpreter tsx

# Настройка автозапуска при перезагрузке сервера
pm2 startup
pm2 save
```

#### Вариант C. Быстрый запуск в фоновой сессии `screen`

```bash
# Создаем сессию с именем miner
screen -S miner

# Переходим в папку и запускаем
cd /root/twitch-miner
source venv/bin/activate
npm run dev

# Чтобы свернуть экран и оставить работать в фоне:
# Нажмите сочетание клавиш: Ctrl+A, затем клавишу D (Detach)

# Чтобы вернуться к консоли позже:
screen -r miner
```

---

## 🪟 Часть 2. Локальный запуск на Windows (для отладки)

Если требуется протестировать панель или скрипт локально на ПК с Windows перед заливкой на сервер:

1. Скопируйте папку проекта в любой каталог, например `C:\twitch-miner`.
2. Откройте Командную строку (cmd) или PowerShell в папке проекта:
   ```powershell
   cd C:\twitch-miner
   ```
3. Установите зависимости и запустите dev-сервер:
   ```powershell
   # Python venv
   python -m venv venv
   .\venv\Scripts\activate
   pip install -r requirements.txt

   # Node.js
   npm install
   npm run dev
   ```
4. Откройте браузер по адресу `http://localhost:3000`.

---

## 🔒 Безопасность, Пароль и Google Authenticator (2FA)

1. **Мастер-Пароль**: При самом первом входе в панель создается ваш персональный мастер-пароль администратора.
2. **2FA Google Authenticator (По желанию)**:
   - Защита двухфакторной аутентификацией является **полностью опциональной**.
   - При первой регистрации вы можете оставить 2FA выключенной или включить флажком.
   - При включении отображается **реальный сканируемый QR-код** (для Google Authenticator, 2FAS, Яндекс Ключ, Aegis) и секретный Base32 ключ.
   - Проверка осуществляется по строгому стандарту **RFC 6238 TOTP** с допуском расхождения часов ±30 сек.
   - В разделе **Все настройки -> Google Auth 2FA** можно в любой момент включить/отключить 2FA, сгенерировать новый ключ и протестировать работу кода прямо в панели.
3. **SSL / HTTPS**: Все соединения шифруются сертификатом с автоматическим фоновым продлением.

---

## 📁 Отдельный постоянный файл конфигурации `config.json`

Чтобы при заливке обновлений кода ваши настройки, мастер-пароль, статус 2FA и аккаунты Twitch **никогда не сбрасывались**, все параметры хранятся в едином независимом файле на сервере:
```bash
/root/twitch-miner/config.json
```

### Что сохраняется в `config.json`:
- `security.masterPassword` — хэш/пароль администратора веб-панели
- `security.require2FA` — включена ли защита Google Authenticator (true/false)
- `security.totpSecret` — секретный Base32 ключ TOTP
- `accounts` — все добавленные аккаунты Twitch (логины, OAuth токены, прокси, стримеры, статистика)
- `antiDetect` — настройки задержек, спуфинга отпечатков TLS/Canvas, Humanizer
- `telegram` — токен бота, chat ID, флаги inline-кнопок
- `ssl` — статус HTTPS, домен, порт
- `blacklist` — каналы в блок-листе

> **Важно:** Файл `config.json` добавлен в `.gitignore`. При использовании команды `rsync` с ключом `--exclude 'config.json'` ваши персональные настройки на сервере остаются неприкосновенными.

---

## 🔄 Как обновлять файлы и перезапускать панель (Быстрая инструкция)

Когда вы вносите правки или скачиваете новую версию:

### Шаг 1. Загрузите файлы на сервер (исключая `config.json`):
```bash
rsync -avz --exclude 'node_modules' --exclude 'venv' --exclude '.git' --exclude 'config.json' --exclude 'certs' ./ root@IP_ВАШЕГО_СЕРВЕРА:/root/twitch-miner/
```

### Шаг 2. Подключитесь по SSH и соберите фронтенд:
```bash
ssh root@IP_ВАШЕГО_СЕРВЕРА
cd /root/twitch-miner
npm run build
```

### Шаг 3. Перезапустите процесс:
- **Если работает через systemd (служба):**
  ```bash
  systemctl restart twitch-miner
  # Проверить статус:
  systemctl status twitch-miner
  ```
- **Если работает через PM2:**
  ```bash
  pm2 restart twitch-miner
  ```
- **Если работает через `screen`:**
  ```bash
  screen -r miner
  # Нажмите Ctrl+C, затем снова выполните:
  npx tsx server.ts
  # Нажмите Ctrl+A, затем D чтобы свернуть экран
  ```

Все ваши аккаунты, пароль администратора и настройки автоматически загрузятся из `config.json`!

---

## 🔑 Вход в Twitch по Логину/Паролю и подтверждение 2FA

При добавлении аккаунта Twitch через **"Логин / Пароль"**:
1. Откройте модальное окно **"+ Добавить и войти в аккаунт"** и выберите **👤 Логин / Пароль**.
2. Введите ваш **Логин Twitch** и **Пароль**.
3. Если на вашем Twitch-аккаунте включена двухфакторная аутентификация или Twitch зафиксировал вход с нового IP-адреса сервера, на ваш телефон (SMS), Email или приложение Authenticator поступит **6-значный проверочный код**.
4. Введите полученный код в поле **"Код 2FA Twitch"** и нажмите кнопку **⚡ Проверить 2FA код Twitch**.
5. Панель отправит проверочный запрос в Twitch API, получит официальный сессионный OAuth-токен и сразу начнет фарминг без разрывов соединения!
6. Аккаунт моментально сохранится в `/root/twitch-miner/config.json`.

