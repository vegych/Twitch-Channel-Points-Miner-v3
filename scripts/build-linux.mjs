/**
 * Linux release: pkg → self-contained `twitch-miner` + dist + installer → tar.gz.
 * Node.js на сервере не требуется.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const out = path.join(root, 'release', 'linux');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const bin = path.join(out, 'twitch-miner');
console.log('[linux] packaging server.cjs → twitch-miner (node20-linux-x64)');
const pkgBin = path.join(root, 'node_modules', '@yao-pkg', 'pkg', 'lib-es5', 'bin.js');
execFileSync(
  process.execPath,
  [pkgBin, 'server.cjs', '--targets', 'node20-linux-x64', `--output=${bin}`],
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
// Для самообновления по кнопке из Telegram: node-версия сервера и lock-файл.
copy('server.mjs');
copy('server.cjs');
copy('package-lock.json');
copy('README.md');
copy('README.ru.md');
copy('scripts/install.sh', 'install.sh');
copy('scripts/tunnel.sh', 'tunnel.sh');
copy('scripts/cloudflare_setup.py', 'cloudflare_setup.py');
copy('scripts/import-analytics.py', 'import-analytics.py');

const tar = path.join(root, 'release', 'TCPM-v3-linux-x64.tar.gz');
fs.rmSync(tar, { force: true });
console.log('[linux] creating tar.gz');
execFileSync('tar', ['-czf', tar, '-C', out, '.'], { stdio: 'inherit' });
console.log(`[linux] done: ${tar}`);
