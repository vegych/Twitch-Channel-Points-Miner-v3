/**
 * Скачивает nodejs-mobile для Android и раскладывает libnode в android/app/libnode.
 * Нужен только для сборки APK; в git бинарник не хранится.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const VERSION = '18.20.4';
const root = process.cwd();
const target = path.join(root, 'android', 'app', 'libnode');
const lib = path.join(target, 'bin', 'arm64-v8a', 'libnode.so');

if (fs.existsSync(lib)) {
  console.log(`[android] libnode уже есть: ${lib}`);
  process.exit(0);
}

const cache = path.join(root, '.cache');
fs.mkdirSync(cache, { recursive: true });
const zip = path.join(cache, `nodejs-mobile-v${VERSION}-android.zip`);

if (!fs.existsSync(zip)) {
  const url = `https://github.com/nodejs-mobile/nodejs-mobile/releases/download/v${VERSION}/nodejs-mobile-v${VERSION}-android.zip`;
  console.log(`[android] скачиваю ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
}

const extract = path.join(cache, `nodejs-mobile-${VERSION}`);
fs.rmSync(extract, { recursive: true, force: true });
fs.mkdirSync(extract, { recursive: true });
console.log('[android] распаковываю libnode');
execFileSync('tar', ['-xf', zip, '-C', extract], { stdio: 'inherit' });

fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(path.join(target, 'bin', 'arm64-v8a'), { recursive: true });
fs.cpSync(path.join(extract, 'bin', 'arm64-v8a'), path.join(target, 'bin', 'arm64-v8a'), {
  recursive: true,
});
fs.cpSync(path.join(extract, 'include'), path.join(target, 'include'), { recursive: true });
console.log(`[android] готово: ${lib}`);
