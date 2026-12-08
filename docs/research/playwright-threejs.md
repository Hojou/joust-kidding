# Can Playwright drive the Three.js client headless, locally and in CI?

Research for issue #15 (map #12). Date: 2026-12-06.

**Answer: yes, with caveats.** Playwright 1.65.2 drove the real client (Vite 6 + three 0.170) against the real `ws` game server, headless, with no extra Chromium flags. It worked on GitHub Actions `ubuntu-latest` and locally on Windows 11, from both PowerShell and Git Bash. WebGL 2 rendered through SwiftShader, two browser contexts played in the same Round, and `page.clock` froze and advanced the client's rAF and `performance.now`. Before this becomes a suite, three things need fixing:

1. The client hardcodes WebSocket port `3001`.
2. The server keeps one shared room, so state leaks between tests.
3. Software WebGL is slow on CI, so `page.clock.runFor` gets expensive.

Sources:
- **Hands-on spike:** [`playwright-threejs/`](playwright-threejs/), with its CI workflow [`playwright-spike.yml`](https://github.com/Hojou/joust-kidding/blob/367858f/.github/workflows/playwright-spike.yml) (ran only on the research branch; not kept in `main`).
- **Cited primary-source notes:** [`playwright-threejs-sources.md`](playwright-threejs-sources.md). Claims below marked *(docs)* are cited there; claims marked *(spike)* were measured.

## Measurements

The spike runs three tests in three projects:
- `shell`: the default headless shell.
- `new-headless`: `channel: 'chromium'`.
- `shell-small`: the headless shell at a 640×360 viewport.

| | Windows 11 local (AMD iGPU) | GitHub `ubuntu-latest` (public repo, 4 vCPU) |
|---|---|---|
| WebGL renderer, `shell` | `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)` | same SwiftShader string |
| WebGL renderer, `new-headless` | `ANGLE (AMD … Direct3D11)`: **real GPU** | SwiftShader (no GPU on runner) |
| rAF fps at 1280×720 (shadows + AA) | 60 (shell), 75 (new-headless) | **10–19** |
| rAF fps at 640×360 | 60 | **52** |
| Page load to canvas visible | 0.3–1.2 s | 0.6–1.3 s |
| Two contexts both joined | 0.4–0.7 s | 1.7–3.0 s |
| `page.clock.runFor(2s)`: 125 fake frames, each a WebGL render | 0.9 s (shell), 0.03 s (GPU) | **5.6–6.2 s** at 720p, 2.1 s at 360p |
| `page.clock.runFor(10s)` | 4.3 s (shell) | **> 30 s: test timed out** |
| `page.clock.fastForward(60s)` | 2 ms | 3–54 ms |
| `playwright install chromium` | 98 s download; 452 MB full Chromium + 287 MB headless shell | 19–27 s **including `--with-deps`** |
| Whole spike job (setup, `npm ci`, install, 9 tests, upload) | 33 s for 9 tests | 66–98 s wall; public repo, so free |
| HTML report artifact | — | 1.5 MB green (18 screenshots); 12.5 MB with 2 failures (traces kept) |

On 1.65.2, the browser Playwright actually downloaded is Chrome for Testing **159.0.8154.6**. The 1.65 release notes say Chromium 158.

## Answers per bullet

### 1. Does WebGL work headless? How fast and stable?

**Yes, with no flags.**
- Since 1.58, Playwright passes `--enable-unsafe-swiftshader` unconditionally *(docs: source reading of `chromiumSwitches.ts`)*. That flag keeps SwiftShader WebGL alive despite Chrome's deprecation of the automatic fallback *(docs: Chromium `swiftshader.md`)*.
- The spike confirmed it on both OSes. `canvas.getContext('webgl2')` returned three.js's context, `isContextLost()` was false, the centre pixel read inside a rAF callback was the board (not the background), and the screenshots show the full scene.
- Do not add `--use-gl`, `--use-angle` or `--ignore-gpu-blocklist`; none were needed.

**Use the default headless shell, not `channel: 'chromium'`.**
- The headless shell renders through SwiftShader everywhere, so local Windows and CI use the same renderer.
- New headless picked up the real GPU on Windows (D3D11) but fell back to SwiftShader on the runner. Local runs would then disagree with CI.
- In CI, install with `--only-shell` to skip the 452 MB full Chromium *(docs: `playwright.dev/docs/browsers`)*.

**Speed is the real constraint.**
- At 1280×720 with PCF soft shadows and antialias, SwiftShader on a 4-vCPU runner manages 10–19 fps. At 640×360 it manages 52.
- Assertions use the test hook, not pixels, so e2e should run at a small viewport such as 640×360.
- A test-mode switch that turns off shadows and antialias would help further. It is optional.

**Stability:** across 3 CI runs and 3 local runs, no WebGL context was lost and no browser crashed. The two-player test asserts that neither page logged a console error or page error, and it passed every time. The only CI failures came from the clock test itself: a too-tight `pauseAt` margin, then a `runFor` timeout.

### 2. `webServer` for the game server and Vite; fixed or free ports?

**An array of two `webServer` entries works.**
- The spike starts `npx tsx --conditions=@game/source src/index.ts` (cwd `packages/server`, no `watch`) and `npx vite --port 3000 --strictPort` (cwd `packages/client`).
- Use `url` for both. The game server's HTTP handler answers any GET with 200 JSON, so `url: 'http://localhost:3001'` counts as ready. `port` is deprecated *(docs)*.

**Shutdown on Windows:**
- Playwright kills the tree with `taskkill /T /F` *(docs: source reading)*. After every local run, nothing was left listening on 3000 or 3001.
- Issue #14794 reports deep wrapper chains (`pnpm → cross-env → node …`) leaving orphans on Windows. Call `tsx` and `vite` directly; don't call `npm run dev`.
- `gracefulShutdown` is ignored on Windows *(docs)*.

**Fixed ports are fine for CI, which has one job and one checkout.** Free ports are needed locally once several agent worktrees run e2e at the same time. With fixed ports and `reuseExistingServer: true`, a second worktree would **silently reuse the first worktree's servers** and test the wrong code.

**Free ports work, with two caveats (spike: [`ports.config.ts`](playwright-threejs/ports.config.ts)):**
- **Playwright evaluates the config again in every worker process**: the runner and the worker logged different pids. A port picked at module scope would differ between them. Write it to `process.env` with `??=` in the config: workers inherit the runner's env, so they see the same ports. Verified.
- **The client ignores the port.** `packages/client/src/main.ts` builds `ws://${location.hostname}:3001`, so with Vite on 54042 and the server on 54041 the page still dialled `ws://localhost:3001/`. The client needs a server-URL override. A query param (`/?server=ws://localhost:54041`) is the simplest, and it also serves the `npm run play` helper. An alternative is `import.meta.env.VITE_SERVER_PORT` passed through the Vite `webServer.env`. This is a small client change and belongs in the implementation issues.

### 3. Several browser contexts in one test, two players in the same Round

**Works.** Use `browser.newContext()` twice in one test *(docs: "multi-user functionality")*. Explicit contexts inherit the config's `use` options *(docs)*.
- In the spike, both contexts joined, the HUD dropped "(Solo)", player A locked in a fast strike, and both pages reached "RESOLVING COMBAT..." on the server's real 3 s Planning window.
- Close the contexts explicitly. Videos are only written on `context.close()` *(docs)*.

**Gotcha: the server has one global room (`arena-main`), and it outlives tests.**
- One screenshot shows Turn 5 with three fighters: a player left over from the previous test was still in the room.
- Tests must not share that room. Options, cheapest first:
  - A room id per test, passed in the same query param as the server URL.
  - A test-only reset message.
  - A worker-scoped fixture that starts a fresh server on a free port per worker.
- Until then, run e2e with `workers: 1`. The docs also recommend 1 worker on CI.

### 4. Screenshots, console errors and traces as artifacts; CI cost

**Screenshots and console errors:**
- `testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })` puts evidence screenshots into the HTML report.
- Collect errors with `page.on('console')` (type `error`) and `page.on('pageerror')`, and attach them as JSON. Since 1.56 there is also `page.consoleMessages()` / `page.pageErrors()` *(docs)*.
- Asserting the error list is empty is a cheap, useful check. The spike does this.

**Traces:** `trace: 'retain-on-failure'` kept traces only for the failing tests. Since 1.61, traces include WebSocket frames *(docs)*, which is valuable for protocol debugging.

**Artifact upload:**
- Use `actions/upload-artifact@v7` with `if: ${{ !cancelled() }}` on `playwright-report/`.
- A green report with 18 screenshots was 1.5 MB. A report with 2 failures and their traces was 12.5 MB.
- View it with `npx playwright show-report <dir>`. Opening the file directly doesn't work *(docs)*.

**Cost:** the repo is public, so standard runners are free *(docs)*. If it went private, Linux 2-core costs $0.006/min, so a ~1.5 min job is about $0.01 per run *(docs)*. Private repos also get 2 vCPU instead of 4, which would make SwiftShader even slower.

### 5. Installing the browser in CI; Windows with Git Bash

**CI install:**
- `npx playwright install --with-deps --only-shell chromium` installs the browser and its OS dependencies. `--with-deps` plus the download took 19–27 s on `ubuntu-latest`.
- Don't cache browsers. The docs say restoring the cache takes about as long as downloading.
- The Docker image (`mcr.microsoft.com/playwright:vX-noble`) is an alternative, but its tag must match the npm version exactly *(docs)*. Not worth it here.

**Windows and Git Bash:**
- Both shells worked locally. The free-port spike ran from Git Bash.
- `PLAYWRIGHT_BROWSERS_PATH=... npx playwright test` works in Git Bash, not in PowerShell *(docs: #14209)*.
- Expect a harmless Node warning from each spawned server: `NO_COLOR is ignored due to FORCE_COLOR`.

### 6. Can `page.clock` fast-forward the client in step with a fast-forwarded server?

**Partly. It controls everything time-based in the client, but nothing on the network.**
- `page.clock` fakes `requestAnimationFrame`, `performance.now`, `Date` and all timers *(docs)*. That covers the HUD timer, the `board.update(now)` pulse, `setTimeout`s in resolution playback, and the 2 s reconnect timer in `network.ts`.
- The spike proved the core of it. After `pauseAt`, the HUD timer text stayed frozen for 1 s of wall time. `runFor(2000)` advanced `performance.now` and `Date.now` by the exact amount and fired 125 rAF callbacks.
- WebSocket I/O is never faked *(docs)*, so server messages still arrive in real time. The fake clock only lives in the browser.

**Choose the method by cost:**
- `fastForward(ms)` jumps and fires each due timer at most once. It cost 2–54 ms for 60 s, so it is the tool for keeping in step with a fast-forwarded server.
- `runFor(ms)` fires every 16 ms rAF, and in this client each rAF is a full WebGL render. On CI SwiftShader that is roughly 45 ms per fake frame at 720p and 17 ms at 360p. `runFor(10_000)` blew the 30 s test timeout.
- Use `runFor` only for short windows where every frame matters, for example letting a 260 ms step animation finish.

**Practical shape:**
- **Lockstep is not needed for most e2e.** Phases come from the server (`phase_change`, `state_sync`). The client's clock only drives the smooth timer and the playback of `resolution_results`.
- With an injected fake clock on the server (map decision 3), the test advances the server, waits for the client's test hook to report the new phase, then calls `page.clock.fastForward` to drain playback timers.
- If the clock is **paused**, the client's resolution playback and its reconnect timer **stall**. Never leave a page paused while waiting on the server.

**Gotchas:**
- Call `page.clock.install()` before `page.goto` *(docs)*.
- Every clock call installs the fakes, including `setFixedTime` and `setSystemTime` *(docs: source reading)*.
- `pauseAt(t)` throws `Cannot fast-forward to the past` if `t` is already behind the page's clock. On slow CI, a 100 ms margin was not enough.
- While running unpaused, faked rAF ticks on a 16 ms timer, not vsync.

## Minimal config sketch

This sketch assumes the client accepts `?server=` and `?room=` (not yet implemented), and that e2e lives in its own workspace or folder.

```ts
// playwright.config.ts
import { defineConfig, devices } from '@playwright/test';
import { execFileSync } from 'node:child_process';

// The config is evaluated in the runner and again in every worker: pick ports once, share them through env.
const freePort = () =>
  execFileSync(process.execPath, ['-e',
    "const s=require('net').createServer().listen(0,()=>{console.log(s.address().port);s.close()})",
  ]).toString().trim();
process.env.E2E_SERVER_PORT ??= process.env.CI ? '3001' : freePort();
process.env.E2E_CLIENT_PORT ??= process.env.CI ? '3000' : freePort();
const serverPort = process.env.E2E_SERVER_PORT;
const clientPort = process.env.E2E_CLIENT_PORT;

export default defineConfig({
  testDir: './e2e',
  workers: 1, // one shared game room until rooms are per test
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['dot'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://localhost:${clientPort}`,
    viewport: { width: 640, height: 360 }, // SwiftShader cost scales with pixels; assertions use the test hook
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      name: 'server',
      command: 'npx tsx --conditions=@game/source src/index.ts', // not `npm run dev`: no watch, no wrapper chain
      cwd: 'packages/server',
      url: `http://localhost:${serverPort}`, // the HTTP handler answers 200
      env: { PORT: serverPort },
      reuseExistingServer: false, // never silently test another worktree's server
    },
    {
      name: 'client',
      command: `npx vite --port ${clientPort} --strictPort`,
      cwd: 'packages/client',
      url: `http://localhost:${clientPort}`,
      reuseExistingServer: false,
    },
  ],
});
```

Tests open `/?server=ws://localhost:${process.env.E2E_SERVER_PORT}&room=${testInfo.testId}`.

CI job, separate from `check` (map decision 7):

```yaml
  e2e:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with: { node-version-file: .nvmrc, cache: npm }
      - run: npm ci
      - run: npx playwright install --with-deps --only-shell chromium
      - run: npm run e2e
      - uses: actions/upload-artifact@v7
        if: ${{ !cancelled() }}
        with: { name: playwright-report, path: playwright-report/, retention-days: 14 }
```

## Gotchas, in one list

1. **WebSocket port hardcoded to 3001** in `packages/client/src/main.ts`. Free ports and parallel worktrees need a server-URL override.
2. **One global room on the server.** State leaks between tests and between projects. Use a room per test, a reset message, or a server per worker.
3. **`reuseExistingServer: true` plus fixed ports** lets one worktree's run silently use another worktree's servers.
4. **The config runs in every worker.** Random ports must go through `process.env`.
5. **SwiftShader on CI runs at 10–19 fps at 720p** with shadows and AA. Use a 640×360 viewport.
6. **`page.clock.runFor` renders every fake frame.** Prefer `fastForward`, and never leave the clock paused while the client waits on the server or its reconnect timer.
7. **`pauseAt` needs headroom.** The target must be ahead of the page's clock.
8. **The headless shell and new headless choose different GPUs on Windows.** Stay on the default headless shell for consistency.
9. **Use `url`, not the deprecated `port`, for `webServer`.** Start `tsx` and `vite` directly to avoid Windows orphan processes.
