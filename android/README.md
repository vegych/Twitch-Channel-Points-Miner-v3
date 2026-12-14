# Twitch Miner для Android

Это **самостоятельная** версия майнера: внутри APK работает Node-сервер,
а интерфейс открывается в WebView на `127.0.0.1:3000`. ПК и внешний сервер
не нужны. Telegram используется только для пересылки логов.

## Что внутри

- `libnode.so` (nodejs-mobile, Node 18.20.4) для `arm64-v8a`.
- `server.cjs` + `dist` — тот же движок и интерфейс, что в ПК-версии.
- `MinerService` — foreground service, wake lock и Wi-Fi lock.
- Данные лежат в `files/data`: `config.json`, `.env`, `points.json`,
  `bets.json`, `channel-history.json`, `logs.json`.
- Код лежит в `files/miner` и обновляется вместе с APK, данные сохраняются.

## Требования для сборки

- Node.js 20+ и `npm install` в корне проекта.
- JDK 17.
- Android SDK 34, NDK `26.1.10909125`, CMake `3.22.1`.
- Скачать `libnode`:

```bash
node scripts/fetch-nodejs-mobile.mjs
```

## Сборка

```bash
npm run build
node scripts/fetch-nodejs-mobile.mjs

cd android
# Windows PowerShell:
$env:JAVA_HOME="C:\path\to\jdk-17"
$env:ANDROID_HOME="$env:LOCALAPPDATA\Android\Sdk"
java -classpath gradle\wrapper\gradle-wrapper.jar org.gradle.wrapper.GradleWrapperMain assembleDebug
```

APK: `android/app/build/outputs/apk/debug/app-debug.apk`.

Или из корня:

```bash
node scripts/build-android.mjs
```

## Установка

1. Разрешите установку из неизвестных источников.
2. Установите APK.
3. При первом запуске разрешите уведомления и отключите оптимизацию батареи.
4. Добавьте Twitch-аккаунт в локальном интерфейсе.
5. Telegram-логи: меню → «Настройка Telegram», затем полностью закройте и
   откройте приложение.

## Важно

- Приложение постоянно использует сеть, Wi-Fi и WebSocket. Телефон должен
  лежать на зарядке; расход батареи и трафика будет выше обычного.
- Не запускайте одновременно ПК-версию и Android-версию с одним Twitch-аккаунтом
  и одним Telegram-ботом.
- Android может убивать фоновые процессы на некоторых прошивках. Держите
  приложение в исключениях оптимизации батареи.
- Это POC-сборка. Перед публикацией в GitHub Releases нужно настроить
  постоянный release-keystore, иначе обновления не установятся поверх старой версии.
