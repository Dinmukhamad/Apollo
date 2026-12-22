import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

/* Настоящий API на учебной базе и собранный сайт. Нужны TEST_DATABASE_URL и Python с server/requirements.txt (см. web/README.md). */
const database = process.env.TEST_DATABASE_URL;
if (!database) throw new Error('Нет TEST_DATABASE_URL: нужна пустая учебная база.');
const python = process.env.PYTHON ?? 'python3';
export const API = 'http://127.0.0.1:8899';
const site = 'http://127.0.0.1:4173';
const local = '/opt/pw-browsers/chromium'; // браузер облачной среды; в CI ставится свой
const chromium = existsSync(local) ? { launchOptions: { executablePath: local } } : {};

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: 4,
  reporter: 'list',
  use: { baseURL: site, trace: 'off', actionTimeout: 10_000, serviceWorkers: 'block' }, // через sw.js запросы идут мимо page.route; его проверяет offline.spec.ts
  projects: [
    { name: 'computer', use: { ...devices['Desktop Chrome'], ...chromium } },
    { name: 'android-dark', use: { ...devices['Pixel 7'], ...chromium, colorScheme: 'dark' } },
    ...(process.env.CI ? [
      { name: 'iphone', use: { ...devices['iPhone 15'] } },
      { name: 'safari-dark', use: { ...devices['Desktop Safari'], colorScheme: 'dark' as const } },
    ] : []),
  ],
  webServer: [
    {
      command: `${python} -m uvicorn server.main:app --port 8899`, cwd: '..', url: `${API}/health/db`, reuseExistingServer: false,
      env: { DATABASE_URL: database, OPEN_REGISTRATION: '1', INVITE_CODE: 'old-site' },
    },
    { command: 'npm run build && npm run preview -- --host 127.0.0.1 --port 4173 --strictPort', url: site, env: { VITE_API_URL: API }, reuseExistingServer: false },
  ],
});
