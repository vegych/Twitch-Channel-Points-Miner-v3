import fs from 'node:fs';

for (const target of ['dist', 'server.mjs', 'server.cjs', 'release']) {
  fs.rmSync(new URL(`../${target}`, import.meta.url), { recursive: true, force: true });
}
console.log('cleaned dist, server bundles and release');
