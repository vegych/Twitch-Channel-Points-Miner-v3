/**
 * Самообновление Linux-сервера по кнопке из Telegram.
 *
 * Скачивает Linux-архив релиза (TCPM-v3-linux-x64.tar.gz), проверяет SHA256
 * по SHA256SUMS.txt (если он есть в релизе), распаковывает во временный каталог
 * и атомарно заменяет server.mjs, server.cjs, package.json и dist/.
 * Конфиги, .env, базы и сертификаты не трогаются — они лежат рядом и остаются.
 *
 * Перед заменой делаем бэкап в backups/update-<old>-to-<new>-<ts>/; при сбое
 * (например, npm install новых зависимостей) откатываемся на него.
 * Перезапуск процесса делает вызывающая сторона (systemd Restart=always).
 */

import { createHash } from 'node:crypto';
import { promises as fs, existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fetchWithProxy } from './proxy';
import { isNewerVersion, readAppVersion } from './updates';

const REPO = 'vegych/Twitch-Channel-Points-Miner-v3';
const MAX_ARCHIVE_BYTES = 300 * 1024 * 1024;

export interface InstallUpdateResult {
  ok: boolean;
  message: string;
  /** Нужно перезапустить процесс, чтобы изменения вступили в силу. */
  restart?: boolean;
}

async function fetchJson(url: string, chain: Array<string | null>): Promise<any> {
  const res = await fetchWithProxy(
    url,
    {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'TCPM-v3',
      },
      signal: AbortSignal.timeout(25_000),
    },
    chain,
  );
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  return res.json();
}

async function fetchText(url: string, chain: Array<string | null>): Promise<string> {
  const res = await fetchWithProxy(
    url,
    { headers: { 'User-Agent': 'TCPM-v3' }, signal: AbortSignal.timeout(25_000) },
    chain,
  );
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  return res.text();
}

async function downloadToFile(
  url: string,
  dest: string,
  chain: Array<string | null>,
): Promise<string> {
  const res = await fetchWithProxy(
    url,
    { headers: { 'User-Agent': 'TCPM-v3' }, signal: AbortSignal.timeout(180_000) },
    chain,
  );
  if (!res.ok) throw new Error(`Скачивание архива: GitHub ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length === 0) throw new Error('Скачался пустой архив');
  if (buffer.length > MAX_ARCHIVE_BYTES) throw new Error('Архив обновления слишком большой');
  await fs.writeFile(dest, buffer);
  return createHash('sha256').update(buffer).digest('hex');
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await fs.stat(file)).isFile();
  } catch {
    return false;
  }
}

export async function installReleaseUpdate(
  root: string,
  tagRaw: string,
  proxyChain?: () => Array<string | null>,
): Promise<InstallUpdateResult> {
  const tag = String(tagRaw ?? '').replace(/^v/i, '').trim();
  if (!/^\d+\.\d+\.\d+/.test(tag)) return { ok: false, message: 'Некорректная версия релиза' };
  if (process.platform !== 'linux') {
    return { ok: false, message: 'Автообновление доступно только для Linux-сервера' };
  }

  const current = readAppVersion(root);
  if (!isNewerVersion(tag, current)) {
    return { ok: true, message: `Уже установлена актуальная версия v${current}` };
  }

  const chain = proxyChain?.() ?? [];
  let tempDir = '';

  try {
    const release = await fetchJson(
      `https://api.github.com/repos/${REPO}/releases/tags/v${encodeURIComponent(tag)}`,
      chain,
    );
    const releaseTag = String(release?.tag_name ?? '').replace(/^v/i, '');
    if (releaseTag !== tag) throw new Error('GitHub вернул другой тег релиза');
    if (release?.draft || release?.prerelease) throw new Error('Релиз помечен как черновик или пререлиз');

    const assets: any[] = Array.isArray(release?.assets) ? release.assets : [];
    const archive = assets.find((asset) =>
      /TCPM-v3-linux-x64.*\.tar\.gz$/i.test(String(asset?.name ?? '')),
    );
    if (!archive?.browser_download_url) {
      throw new Error('В релизе нет Linux-архива TCPM-v3-linux-x64.tar.gz');
    }
    const archiveName = String(archive.name);
    const sumsAsset = assets.find((asset) => /SHA256SUMS/i.test(String(asset?.name ?? '')));

    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tcpm-update-'));
    const archivePath = path.join(tempDir, archiveName);
    const actualHash = await downloadToFile(String(archive.browser_download_url), archivePath, chain);

    if (sumsAsset?.browser_download_url) {
      const sumsText = await fetchText(String(sumsAsset.browser_download_url), chain);
      const line = sumsText
        .split(/\r?\n/)
        .find((item) => item.trim().toLowerCase().endsWith(archiveName.toLowerCase()));
      const expected = line?.trim().split(/\s+/)[0]?.toLowerCase();
      if (expected && /^[a-f0-9]{64}$/.test(expected) && expected !== actualHash) {
        throw new Error('SHA256 архива не совпал с SHA256SUMS.txt');
      }
    }

    const extractDir = path.join(tempDir, 'extract');
    await fs.mkdir(extractDir, { recursive: true });
    const tar = spawnSync('tar', ['-xzf', archivePath, '-C', extractDir], {
      encoding: 'utf8',
      timeout: 120_000,
    });
    if (tar.status !== 0) {
      const detail = String(tar.stderr || tar.error?.message || 'ошибка tar').trim().slice(0, 200);
      throw new Error(`Не удалось распаковать архив: ${detail}`);
    }

    if (!(await isFile(path.join(extractDir, 'server.mjs')))) {
      throw new Error(
        'В архиве нет server.mjs — один раз обновитесь вручную из релиза, дальше кнопка заработает',
      );
    }
    if (!(await isFile(path.join(extractDir, 'package.json')))) {
      throw new Error('В архиве нет package.json');
    }
    if (!(await isFile(path.join(extractDir, 'dist', 'index.html')))) {
      throw new Error('В архиве нет dist/index.html');
    }

    // Бэкап текущих файлов перед заменой.
    const backupDir = path.join(
      root,
      'backups',
      `update-${current}-to-${tag}-${Date.now()}`,
    );
    await fs.mkdir(backupDir, { recursive: true });
    for (const name of ['server.mjs', 'server.cjs', 'package.json', 'dist']) {
      try {
        await fs.cp(path.join(root, name), path.join(backupDir, name), { recursive: true });
      } catch {
        // файла может не быть в старой сборке
      }
    }

    let depsChanged = false;
    try {
      const oldPkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
      const newPkg = JSON.parse(readFileSync(path.join(extractDir, 'package.json'), 'utf8'));
      depsChanged =
        JSON.stringify(oldPkg.dependencies ?? {}) !== JSON.stringify(newPkg.dependencies ?? {});
    } catch {
      depsChanged = true;
    }

    const installFile = async (name: string): Promise<void> => {
      const source = path.join(extractDir, name);
      if (!(await isFile(source))) return;
      const tmp = path.join(root, `${name}.new`);
      await fs.copyFile(source, tmp);
      await fs.rename(tmp, path.join(root, name));
    };

    try {
      await installFile('server.mjs');
      await installFile('server.cjs');
      await installFile('package.json');

      const distNew = path.join(root, 'dist.new');
      const distOld = path.join(root, 'dist.old');
      await fs.rm(distNew, { recursive: true, force: true });
      await fs.rm(distOld, { recursive: true, force: true });
      await fs.cp(path.join(extractDir, 'dist'), distNew, { recursive: true });
      try {
        await fs.rename(path.join(root, 'dist'), distOld);
      } catch {
        // старого dist не было
      }
      await fs.rename(distNew, path.join(root, 'dist'));
      await fs.rm(distOld, { recursive: true, force: true });

      if (depsChanged) {
        const npm = spawnSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], {
          cwd: root,
          encoding: 'utf8',
          timeout: 180_000,
        });
        if (npm.status !== 0) {
          const detail = String(npm.stderr || npm.error?.message || 'ошибка npm').trim().slice(0, 200);
          throw new Error(`npm install не прошёл: ${detail}`);
        }
      }
    } catch (err) {
      // Откат на бэкап, чтобы не оставить сервер в полусобранном состоянии.
      for (const name of ['server.mjs', 'server.cjs', 'package.json', 'dist']) {
        const source = path.join(backupDir, name);
        if (!existsSync(source)) continue;
        try {
          await fs.rm(path.join(root, name), { recursive: true, force: true });
          await fs.cp(source, path.join(root, name), { recursive: true });
        } catch {
          // стараемся восстановить максимум
        }
      }
      throw err;
    }

    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    tempDir = '';
    return { ok: true, message: `✅ Обновление до v${tag} установлено`, restart: true };
  } catch (err) {
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    return { ok: false, message: `❌ Не удалось обновить: ${(err as Error).message}` };
  }
}
