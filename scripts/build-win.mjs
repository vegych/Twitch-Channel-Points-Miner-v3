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
copy('.env.example');
copy('package.json');
copy('README.md');
copy('README.ru.md');

const zip = path.join(root, 'release', 'twitch-miner-windows-x64.zip');
fs.rmSync(zip, { force: true });
console.log('[win] creating zip');
execFileSync('tar', ['-a', '-c', '-f', zip, '-C', out, '.'], { stdio: 'inherit' });
console.log(`[win] done: ${zip}`);
