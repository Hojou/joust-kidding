// Spike config for issue #15. Run from this folder: `npx playwright test`.
// It starts the real game server (tsx, no watch) and the Vite dev server from the repo's packages.
import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');

export default defineConfig({
  testDir: '.',
  testMatch: 'spike.spec.ts',
  // One game server holds one room: tests that join players must not run in parallel against it.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1280, height: 720 },
  },
  projects: [
    // Default: Playwright's chromium-headless-shell in headless mode.
    { name: 'shell', use: { ...devices['Desktop Chrome'] } },
    // Opt-in "new headless": the full Chromium build running headless.
    { name: 'new-headless', use: { ...devices['Desktop Chrome'], channel: 'chromium' } },
    // Same as `shell` at a quarter of the pixels, to see how software-rendering cost scales.
    { name: 'shell-small', use: { ...devices['Desktop Chrome'], viewport: { width: 640, height: 360 } } },
  ],
  webServer: [
    {
      // No `watch`: a test run wants one stable process, and tsx watch restarts on file changes.
      command: 'npx tsx --conditions=@game/source src/index.ts',
      cwd: path.join(repo, 'packages/server'),
      port: 3001,
      env: { PORT: '3001' },
      reuseExistingServer: !process.env.CI,
      stdout: 'pipe',
      timeout: 30_000,
    },
    {
      command: 'npx vite --port 3000 --strictPort',
      cwd: path.join(repo, 'packages/client'),
      url: 'http://localhost:3000',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
