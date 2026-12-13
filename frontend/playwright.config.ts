import { defineConfig, devices } from '@playwright/test';

/**
 * E2E configuration.
 *
 * Required services (this config deliberately does NOT start them):
 *   1. FastAPI backend:  uvicorn src.main:app --host 127.0.0.1 --port 8000
 *   2. Vite dev server:  cd frontend && VITE_MARITIME_API_URL=http://127.0.0.1:8000 npm run dev -- --host 127.0.0.1 --port 5173
 *
 * Locally on Windows the installed Microsoft Edge is used by default.
 * On CI (or Linux) PW_CHANNEL is unset, so Playwright's bundled Chromium is used;
 * the workflow installs it with `npx playwright install --with-deps chromium`.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 0 : 1,
  timeout: 120_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5173',
    channel:
      process.env.PW_CHANNEL || (process.platform === 'win32' && !process.env.CI ? 'msedge' : undefined),
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
