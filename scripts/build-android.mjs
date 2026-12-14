/**
 * Сборка Android APK из корня проекта.
 *
 * Требования: JDK 17, Android SDK 34, NDK 26.1.10909125, CMake 3.22.1.
 * Использование:
 *   node scripts/build-android.mjs           # debug APK
 *   node scripts/build-android.mjs --release # release APK (debug key, пока нет keystore)
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const android = path.join(root, 'android');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = String(pkg.version ?? '0.0.0');
const release = process.argv.includes('--release');
const task = release ? 'assembleRelease' : 'assembleDebug';

if (!fs.existsSync(path.join(root, 'server.cjs')) || !fs.existsSync(path.join(root, 'dist', 'index.html'))) {
  console.log('[android] нет server.cjs/dist — собираю проект');
  execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], {
    cwd: root,
    stdio: 'inherit',
  });
}

if (!fs.existsSync(path.join(android, 'app', 'libnode', 'bin', 'arm64-v8a', 'libnode.so'))) {
  execFileSync(process.execPath, [path.join(root, 'scripts', 'fetch-nodejs-mobile.mjs')], {
    cwd: root,
    stdio: 'inherit',
  });
}

const javaHome = process.env.JAVA_HOME;
if (!javaHome || !fs.existsSync(path.join(javaHome, 'bin', 'java.exe'))) {
  console.error('[android] JAVA_HOME не задан или не содержит bin/java.exe');
  process.exit(1);
}

const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!sdk) {
  console.error('[android] задайте ANDROID_HOME (Android SDK)');
  process.exit(1);
}

const env = { ...process.env, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk };
const java = path.join(javaHome, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
console.log(`[android] ${task} v${version}`);
execFileSync(
  java,
  [
    '-classpath',
    path.join('gradle', 'wrapper', 'gradle-wrapper.jar'),
    'org.gradle.wrapper.GradleWrapperMain',
    '--no-daemon',
    task,
  ],
  { cwd: android, stdio: 'inherit', env },
);

const apk = path.join(
  android,
  'app',
  'build',
  'outputs',
  'apk',
  release ? 'release' : 'debug',
  release ? 'app-release.apk' : 'app-debug.apk',
);
if (!fs.existsSync(apk)) {
  console.error(`[android] APK не найден: ${apk}`);
  process.exit(1);
}

const outDir = path.join(root, 'release');
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, `twitch-miner-android-${version}${release ? '' : '-debug'}.apk`);
fs.copyFileSync(apk, out);
console.log(`[android] готово: ${out} (${(fs.statSync(out).size / 1024 / 1024).toFixed(1)} MB)`);
