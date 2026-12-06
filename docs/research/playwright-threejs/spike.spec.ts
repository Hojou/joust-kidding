// Spike for issue #15: can Playwright drive the Three.js client headless?
// These are measurements, not the e2e suite. The real suite asserts on a test hook, never on pixels.
import { expect, test, type Page, type TestInfo } from '@playwright/test';

/** Collects console errors and uncaught page errors, then attaches them to the report. */
function watchErrors(page: Page, label: string) {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`[console.error] ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));
  return {
    errors,
    attach: (info: TestInfo) =>
      info.attach(`${label}-errors.json`, { body: JSON.stringify(errors, null, 2), contentType: 'application/json' }),
  };
}

async function evidence(page: Page, info: TestInfo, name: string) {
  await info.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

test('WebGL renders headless', async ({ page }, info) => {
  const watch = watchErrors(page, 'p1');
  const t0 = Date.now();
  await page.goto('/');
  await expect(page.locator('#canvas-container canvas')).toBeVisible();
  const loadMs = Date.now() - t0;

  const probe = await page.evaluate(async () => {
    const canvas = document.querySelector<HTMLCanvasElement>('#canvas-container canvas');
    if (!canvas) throw new Error('no canvas');
    // Returns the context three.js already created on this canvas.
    const gl = canvas.getContext('webgl2');
    if (!gl) return { webgl2: false };
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    const vendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);

    // Read pixels inside a rAF callback that runs after the app's render in the same frame,
    // before the drawing buffer is cleared for compositing.
    const pixel = await new Promise<number[]>((resolve) =>
      requestAnimationFrame(() => {
        const out = new Uint8Array(4);
        gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
        resolve([...out]);
      }),
    );

    // Frames per second over 2s of real time.
    const frames = await new Promise<number>((resolve) => {
      let n = 0;
      const start = performance.now();
      const tick = () => {
        n++;
        if (performance.now() - start < 2000) requestAnimationFrame(tick);
        else resolve(n / ((performance.now() - start) / 1000));
      };
      requestAnimationFrame(tick);
    });
    return { webgl2: true, renderer, vendor, pixel, fps: Math.round(frames), contextLost: gl.isContextLost() };
  });

  console.log(`[${info.project.name}] load ${loadMs}ms`, JSON.stringify(probe));
  await info.attach('webgl-probe.json', { body: JSON.stringify({ loadMs, ...probe }, null, 2), contentType: 'application/json' });
  await evidence(page, info, 'board.png');
  await watch.attach(info);

  expect(probe.webgl2).toBe(true);
  expect(probe.contextLost).toBe(false);
  // Background is 0x0f172a (15,23,42); the board sits in the centre, so the centre pixel differs.
  expect(probe.pixel).not.toEqual([15, 23, 42, 255]);
});

test('two browser contexts share one Round', async ({ browser }, info) => {
  const t0 = Date.now();
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  const watchA = watchErrors(a, 'playerA');
  const watchB = watchErrors(b, 'playerB');

  await a.goto('/');
  await b.goto('/');
  // With two combatants the HUD drops the "(Solo)" tag.
  await expect(a.locator('#turn-display')).not.toContainText('Solo');
  await expect(b.locator('#turn-display')).not.toContainText('Solo');
  const joinedMs = Date.now() - t0;

  await expect(a.locator('#phase-display')).toHaveText('PLANNING PHASE', { timeout: 10_000 });
  await a.locator('#slot-strike-fast').click();
  await expect(a.locator('#committed-badge')).toHaveClass(/active/);

  // The server resolves after its real 3s Planning window.
  await expect(a.locator('#phase-display')).toHaveText('RESOLVING COMBAT...', { timeout: 10_000 });
  await expect(b.locator('#phase-display')).toHaveText('RESOLVING COMBAT...', { timeout: 10_000 });
  await evidence(a, info, 'playerA-resolution.png');
  await evidence(b, info, 'playerB-resolution.png');
  const resolvedMs = Date.now() - t0;

  console.log(`[${info.project.name}] both joined ${joinedMs}ms, both in resolution ${resolvedMs}ms`);
  await watchA.attach(info);
  await watchB.attach(info);
  expect(watchA.errors).toEqual([]);
  expect(watchB.errors).toEqual([]);
  await ctxA.close();
  await ctxB.close();
});

test('page.clock controls the client timer', async ({ page }, info) => {
  const watch = watchErrors(page, 'p1');
  // Must be installed before any page script runs.
  await page.clock.install();
  await page.goto('/');
  await expect(page.locator('#phase-display')).toContainText('PLANNING', { timeout: 10_000 });

  const before = await page.evaluate(() => ({ perf: performance.now(), date: Date.now() }));

  // Pause: the HUD timer (driven by rAF + performance.now) must freeze.
  // pauseAt jumps forward to the target and pauses there; a target already in the page's past throws
  // ("Cannot fast-forward to the past"), which happened on slow CI with a +100ms margin.
  await page.clock.pauseAt(before.date + 1000);
  const frozen1 = await page.locator('#time-display').textContent();
  await page.waitForTimeout(1000);
  const frozen2 = await page.locator('#time-display').textContent();

  // runFor fires every timer and rAF callback in the window (one rAF per 16ms of fake time), and each
  // rAF renders a WebGL frame. On CI SwiftShader that cost made runFor(10s) exceed the 30s test timeout.
  const r0 = Date.now();
  const rafCount = await page.evaluate(() => {
    (window as unknown as { __raf: number }).__raf = 0;
    const tick = () => {
      (window as unknown as { __raf: number }).__raf++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return 0;
  });
  await page.clock.runFor(2_000);
  const runForWallMs = Date.now() - r0;
  const after = await page.evaluate(() => ({
    perf: performance.now(),
    date: Date.now(),
    raf: (window as unknown as { __raf: number }).__raf,
  }));

  const f0 = Date.now();
  await page.clock.fastForward(60_000);
  const fastForwardWallMs = Date.now() - f0;

  const result = {
    frozen1,
    frozen2,
    perfAdvancedMs: Math.round(after.perf - before.perf),
    dateAdvancedMs: after.date - before.date,
    rafCallbacksIn2sFake: after.raf - rafCount,
    runFor2sWallMs: runForWallMs,
    fastForward60sWallMs: fastForwardWallMs,
  };
  console.log(`[${info.project.name}] clock`, JSON.stringify(result));
  await info.attach('clock.json', { body: JSON.stringify(result, null, 2), contentType: 'application/json' });
  await evidence(page, info, 'after-clock.png');
  await watch.attach(info);

  expect(frozen1).toBe(frozen2);
  expect(after.perf - before.perf).toBeGreaterThanOrEqual(2_000);
});
