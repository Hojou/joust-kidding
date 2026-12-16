// PROTOTYPE (#17), throwaway: runs the example browser test against the dev server.
// It starts its own game server and Vite on ports 3101/3100, so it never shares the single
// server room with a dev server you (or another agent) already have open on 3000/3001.
import { defineConfig } from '@playwright/test';

const root = new URL('../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  timeout: 30_000,
  // The game server has a single room, so parallel tests would fight in the same Round.
  workers: 1,
  use: {
    baseURL: 'http://localhost:3100',
    viewport: { width: 1280, height: 720 },
    screenshot: 'on',
  },
  webServer: [
    {
      command: 'npm --workspace=@game/server run dev',
      cwd: root,
      env: { PORT: '3101' },
      port: 3101,
      reuseExistingServer: false,
    },
    {
      command: 'npx vite --port 3100 --strictPort',
      env: { VITE_WS_PORT: '3101' },
      url: 'http://localhost:3100',
      reuseExistingServer: false,
    },
  ],
});
