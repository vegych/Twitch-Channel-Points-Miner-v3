/**
 * Windows release: pkg → twitch-miner.exe + dist + docs → zip.
 * Требует Node.js 20+ и `npm install` (pkg — devDependency).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const out = path.join(root, 'release', 'windows');
const exe = path.join(out, 'twitch-miner.exe');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

console.log('[win] packaging server.cjs → twitch-miner.exe');
const pkgBin = path.join(root, 'node_modules', '@yao-pkg', 'pkg', 'lib-es5', 'bin.js');
execFileSync(
  process.execPath,
  [pkgBin, 'server.cjs', '--targets', 'node20-win-x64', `--output=${exe}`],
  { stdio: 'inherit', cwd: root },
);

const copy = (from, to = from) => {
  const src = path.join(root, from);
  const dst = path.join(out, to);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
};

copy('dist');
copy('scripts/env.windows.example', '.env.example');
copy('package.json');
copy('README.md');
copy('README.ru.md');

/** Windows exe не использует Mini App — убираем этот раздел из документации. */
function stripMiniAppDocs(file, replacements) {
  if (!fs.existsSync(file)) return;
  let text = fs.readFileSync(file, 'utf8');
  text = text.replace(/## Mini App[^\n]*\n[\s\S]*?(?=\n## )/i, '');
  for (const [from, to] of replacements) text = text.split(from).join(to);
  text = text
    .split('\n')
    .filter((line) => !/MINIAPP_URL|Mini App/.test(line))
    .join('\n');
  fs.writeFileSync(file, text);
}

stripMiniAppDocs(path.join(out, 'README.md'), [
  [
    '2FA is gone; the local panel opens without a password, and the Mini App authenticates through Telegram.',
    'The local panel opens without a password; Telegram only forwards logs.',
  ],
]);
stripMiniAppDocs(path.join(out, 'README.ru.md'), [
  [
    '2FA нет; локальная панель открывается без пароля, Mini App авторизуется через Telegram.',
    'Локальная панель открывается без пароля; Telegram только пересылает логи.',
  ],
]);

const zip = path.join(root, 'release', 'twitch-miner-windows-x64.zip');
fs.rmSync(zip, { force: true });
console.log('[win] creating zip');
execFileSync('tar', ['-a', '-c', '-f', zip, '-C', out, '.'], { stdio: 'inherit' });
console.log(`[win] done: ${zip}`);
