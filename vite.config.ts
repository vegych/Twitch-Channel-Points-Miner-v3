import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { createRequire } from 'module';
import {defineConfig} from 'vite';

const require = createRequire(import.meta.url);
const pkg = require('./package.json');

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {
        // Панель пишет состояние в корень проекта (config.json, points.json,
        // logs.json, bets.json). Без ignore Vite видит изменение файла и делает
        // полную перезагрузку страницы — из-за этого сбрасывался активный таб.
        ignored: [
          '**/config.json',
          '**/config.json.bak',
          '**/points.json',
          '**/bets.json',
          '**/logs.json',
          '**/certs/**',
          '**/cookies/**',
          '**/data/**',
          '**/*.tmp',
        ],
      },
    },
  };
});
