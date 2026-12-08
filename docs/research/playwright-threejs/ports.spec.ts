// Spike: does the client reach a game server on a non-default port? (It can't today: main.ts hardcodes 3001.)
import { expect, test } from '@playwright/test';

for (const n of [1, 2]) {
  test(`worker sees the runner's ports (${n})`, async ({ page, baseURL }) => {
    console.log(`[worker pid ${process.pid}] baseURL ${baseURL} server ${process.env.E2E_SERVER_PORT}`);
    const wsUrls: string[] = [];
    page.on('websocket', (ws) => wsUrls.push(ws.url()));
    await page.goto('/');
    await expect(page.locator('#canvas-container canvas')).toBeVisible();
    await expect.poll(() => wsUrls.find((u) => u.includes(':3001') || u.includes(`:${process.env.E2E_SERVER_PORT}`))).toBeTruthy();
    console.log(`[worker pid ${process.pid}] client opened ${wsUrls.join(', ')}`);
  });
}
