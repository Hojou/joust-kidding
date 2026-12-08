# Playwright e2e for a Three.js WebGL client: primary-source findings

Docs-only companion to the hands-on spike in `docs/research/playwright-threejs/`. Every claim links to its source. "Source reading" means I read the Playwright code myself; no doc page states it.

## Versions checked (2026-12-06)

- Latest Playwright release: **v1.65.2** (Dec 1), marked Latest. https://github.com/microsoft/playwright/releases
- The 1.65 release notes give Chromium 158.0.8127.18. https://playwright.dev/docs/release-notes
- The CI and Docker docs still show image `mcr.microsoft.com/playwright:v1.64.1-noble`, so the docs lag one minor version. https://playwright.dev/docs/docker
- Supported platforms: Node 22/24/26, Windows 11+ / Server 2019+ / WSL, Ubuntu 22.04/24.04/26.04. https://playwright.dev/docs/intro
- three.js reference: r170.

---

## 1. WebGL in headless Chromium

**Default headless mode is the headless shell, not new headless.**
- Since 1.57, Playwright runs Chrome for Testing builds: "Headed mode uses `chrome`; headless mode uses `chrome-headless-shell`." On Arm64 Linux it still uses Chromium. https://playwright.dev/docs/release-notes (1.57)
- Without a `channel`, the launcher selects `options.headless ? 'chromium-headless-shell' : 'chromium'` (source reading, `getExecutableName`). https://raw.githubusercontent.com/microsoft/playwright/main/packages/playwright-core/src/server/chromium/chromium.ts
- To use new headless, which is the real Chrome browser, set `channel: 'chromium'`. https://playwright.dev/docs/browsers and https://playwright.dev/docs/release-notes (1.49)
- Issue #33566 explains the 1.49 change and warns that "GPU/WebGL availability, features and performance will vary" between the modes. https://github.com/microsoft/playwright/issues/33566
- Install flags:
  - `--only-shell` skips the full Chromium (for headless-only CI).
  - `--no-shell` skips the headless shell (if you use `channel: 'chromium'`).
  - Source: https://playwright.dev/docs/browsers

**SwiftShader / WebGL fallback in Chromium.**
- Chromium has deprecated automatic fallback to SwiftShader-backed WebGL: "WebGL context creation will soon fail instead of falling back to SwiftShader." https://chromium.googlesource.com/chromium/src/+/main/docs/gpu/swiftshader.md
- Opting back in requires `--enable-unsafe-swiftshader`, which comes with lower security guarantees. During the deprecation period the flag also silences the console warning. Same source.
- The same doc says SwiftShader is useful for testing on headless or GPU-less systems, but only with the opt-in. Same source.
- Switches listed in that doc:
  - SwANGLE as the GL driver: `--use-gl=angle --use-angle=swiftshader`
  - Unsafe WebGL fallback: `--use-gl=angle --use-angle=swiftshader-webgl --enable-unsafe-swiftshader`
  - Source: https://chromium.googlesource.com/chromium/src/+/main/docs/gpu/swiftshader.md
- Timeline from the blink-dev "Intent to Remove: SwiftShader Fallback" thread:
  - The deprecation (with a console warning) began in Chrome 130.
  - Estimated removal was Desktop 137.
  - API owners pushed back in Feb 2025, and the thread shows no final approval.
  - Source: https://groups.google.com/a/chromium.org/g/blink-dev/c/yhFguWS_3pM
- Flag definitions in Chromium source:
  - `enable-unsafe-swiftshader`: "Allow usage of SwiftShader for WebGL."
  - `use-gl` and `use-angle` select the GL implementation and the ANGLE backend. `swiftshader` and `swiftshader-webgl` are valid ANGLE names.
  - Source: https://chromium.googlesource.com/chromium/src/+/main/ui/gl/gl_switches.cc
  - `ignore-gpu-blocklist`: "Ignores GPU blocklist." https://chromium.googlesource.com/chromium/src/+/main/gpu/config/gpu_switches.cc
- Chrome's own blog says "By default, Headless Chrome disables GPU". Its flags for real-GPU Linux machines (`--use-angle=vulkan` and others) target GPU hosts, not GitHub runners. https://developer.chrome.com/blog/supercharge-web-ai-testing

**Playwright already passes `--enable-unsafe-swiftshader` (key finding).**
- On current `main`, `--enable-unsafe-swiftshader` sits in the shared `chromiumSwitches` list with no platform or headless condition. The comment cites crbug 40277080. https://raw.githubusercontent.com/microsoft/playwright/main/packages/playwright-core/src/server/chromium/chromiumSwitches.ts
- History, from reading the source at each tag:

  | Version | Flag behaviour | Source |
  |---|---|---|
  | v1.50.0 | Absent | https://raw.githubusercontent.com/microsoft/playwright/v1.50.0/packages/playwright-core/src/server/chromium/chromium.ts |
  | v1.57.0 | macOS only | https://raw.githubusercontent.com/microsoft/playwright/v1.57.0/packages/playwright-core/src/server/chromium/chromium.ts |
  | v1.58.0, v1.60.0, v1.64.0 | Unconditional in `chromium.ts` | https://raw.githubusercontent.com/microsoft/playwright/v1.58.0/packages/playwright-core/src/server/chromium/chromium.ts |

- PR #43615 (Oct 24 2026) moved the flag into `chromiumSwitches` so Electron and others get it too. A bot comment on the PR says desktop Chromium switches are preserved. https://github.com/microsoft/playwright/pull/43615
- A Mac-only removal was tried and then reverted once Chromium 146 fixed the root cause. https://github.com/microsoft/playwright/issues/38476 and https://github.com/microsoft/playwright/pull/39359
- Implication: on Playwright 1.58 or later, software WebGL via SwiftShader should be available in headless Chromium on GPU-less Linux runners without extra args. Your spike should confirm this, for example by checking `gl.getParameter(gl.RENDERER)` or the WebGL context creation result. No doc page states it; it is inferred from the source.
- Playwright adds `--use-angle` / `--use-gl` only in older versions, and only on macOS headless. v1.50 sets `--use-angle` on darwin for the default/headless-shell channel. https://raw.githubusercontent.com/microsoft/playwright/v1.50.0/packages/playwright-core/src/server/chromium/chromium.ts
- Known issues:
  - I found no open Playwright issue specific to WebGL on headless Linux CI.
  - Release notes 1.47 mention WebKit WebGL misbehaving on GitHub Actions `macos-13`. https://playwright.dev/docs/release-notes
  - GitHub's issue search for "swiftshader" lists mostly closed or merged items. https://github.com/microsoft/playwright/issues?q=swiftshader
- Runner hardware: standard `ubuntu-latest` (Ubuntu 24.04) has no GPU. Public repos get 4 vCPU / 16 GB; private repos get 2 vCPU / 8 GB. https://docs.github.com/en/actions/reference/runners/github-hosted-runners

## 2. `webServer` config

Source for all options in this section unless noted: https://playwright.dev/docs/test-webserver

- **Arrays:** "can be launched simultaneously by providing an array of `webServer` configurations." The docs example runs a Frontend on :3000 and a Backend on :3333, each with `name`, `url`, `timeout` and `reuseExistingServer: !process.env.CI`.
- **`url` vs `port`:**
  - `port` is "**Deprecated**. Use `url` instead."
  - `url` counts as ready on status 2xx, 3xx, 400, 401, 402 or 403.
  - A WebSocket-only server (our `ws` on 3001) does not answer plain HTTP GET with such a status unless it has an HTTP handler. Use `wait` for it, or keep the deprecated `port`, which only checks that the port accepts connections.
- **`wait` (since 1.57):**
  - Accepts `{ stdout?: RegExp, stderr?: RegExp }`. Named capture groups are stored in env, for example `/Listening on port (?<my_server_port>\d+)/` sets `process.env['MY_SERVER_PORT']`.
  - If both `url` and `wait` are set, either condition is enough.
  - Release note: https://playwright.dev/docs/release-notes (1.57)
  - The implementation uppercases group names into `process.env` (source reading). https://raw.githubusercontent.com/microsoft/playwright/main/packages/playwright/src/plugins/webServerPlugin.ts
- **`reuseExistingServer`:**
  - `true` reuses a server already on the `url`/`port`.
  - `false` throws if a server is already there.
  - The usual setting is `!process.env.CI`.
- **`env`:** inherits `process.env` and adds `PLAYWRIGHT_TEST=1`.
- **`cwd`:** defaults to the config file's directory.
- **`timeout`:** default 60000 ms.
- **`stdout` / `stderr`:** `stdout` defaults to `'ignore'`; `stderr` defaults to `'pipe'`. Use `name` to prefix log lines.
- **`gracefulShutdown`:**
  - If unset, "the process group is forcefully `SIGKILL`ed".
  - `{ signal: 'SIGTERM' | 'SIGINT', timeout }` sends the signal first, then SIGKILL.
  - "Windows doesn't support `SIGTERM` and `SIGINT` signals, so this option is ignored on Windows."
- **How processes are killed (source reading):**
  - The command is spawned with `shell: true` and `detached: process.platform !== 'win32'`.
  - POSIX: `process.kill(-pid, 'SIGKILL')` kills the process group.
  - Windows: `taskkill /pid <pid> /T /F` kills the process tree.
  - Sources: https://raw.githubusercontent.com/microsoft/playwright/main/packages/utils/processLauncher.ts and https://raw.githubusercontent.com/microsoft/playwright/main/packages/playwright/src/plugins/webServerPlugin.ts
- **Known orphan problem on Windows:**
  - A 2026 comment on #14794 (Windows 11, PW 1.57) reports a `pnpm → cmd.exe → cross-env → node next dev → node start-server.js` chain where the deepest `node` survived and caused `EADDRINUSE` later.
  - The commenter used a `globalTeardown` that runs `taskkill /T /F` on port owners. Playwright made no fix on that thread.
  - https://github.com/microsoft/playwright/issues/14794
  - Advice: avoid deep `npm run` → `tsx` wrapper chains in `webServer.command` on Windows. Prefer invoking `node`/`tsx` and `vite` binaries directly, or check that the port is free afterwards. This is inferred, not documented.
- **Free ports:** the docs describe no free-port picker. The closest documented mechanism is `wait` capture groups: start the server on port 0, print the port, and read it from `process.env`. https://playwright.dev/docs/test-webserver
  - Caveat: `baseURL` in the config is evaluated before servers start, so a dynamic port must be read at test or fixture time. This is inferred; verify in the spike.

## 3. Multiple browser contexts in one test

- "Playwright can create multiple browser contexts within a single scenario. This is useful when you want to test for multi-user functionality, like a chat." The example uses `test('admin and user', async ({ browser }) => { const adminContext = await browser.newContext(); ... })`. https://playwright.dev/docs/browser-contexts
- Contexts are "completely isolated, even when running in a single browser". Each has its own storage and cookies. Same source.
- Under "Explicit Context Creation and Option Inheritance", the docs say: "every browser context created through the Playwright instance used by the test runner ... inherits context options from the `use` section". Explicit options win. https://playwright.dev/docs/test-use-options
- For manual contexts, "make sure to await browserContext.close()". Videos are saved only when the context closes. https://playwright.dev/docs/videos
- The `browser` fixture is shared across tests; the `context` and `page` fixtures are isolated per test. https://playwright.dev/docs/test-fixtures

## 4. Artifacts, console capture, reporting, billing

**`screenshot`** (default `'off'`), from https://playwright.dev/docs/api/class-testoptions:
- Modes: `'on'`, `'only-on-failure'`, `'on-first-failure'`.
- Object form: `{ mode, fullPage, omitBackground }`.

**`trace`** (default `'off'`), same source:
- Modes: `'on'`, `'on-first-retry'`, `'on-all-retries'`, `'retain-on-failure'`, `'retain-on-first-failure'`, `'retain-on-failure-and-retries'` (added 1.59).
- Object form: `{ mode, attachments, screenshots, snapshots, sources }`.
- Since 1.61, traces include WebSocket requests. https://playwright.dev/docs/release-notes

**`video`** (default `'off'`):
- Since 1.61 it supports the same modes as `trace`. https://playwright.dev/docs/release-notes
- Object form: `{ mode, size }`, with `fps` defaulting to 25. https://playwright.dev/docs/api/class-testoptions
- Since 1.64, Chromium videos are encoded as VP9 and support a custom fps. https://playwright.dev/docs/release-notes

**`testInfo.attach(name, { body | path, contentType })`**, from https://playwright.dev/docs/api/class-testinfo:
- Use either `body` or `path`, not both.
- It copies files to a place reporters can reach.
- `testInfo.outputPath()` gives a safe per-test path.

**Console and page errors**, from https://playwright.dev/docs/api/class-page:
- `page.on('console', msg => …)` fires for console API calls.
- `page.on('pageerror', err => …)` fires on "an uncaught exception … within the page".
- `page.on('crash')` also exists.
- Since 1.56, `page.consoleMessages()` and `page.pageErrors()` return up to 200 recent entries. Since 1.59 they take a `filter: 'all' | 'since-navigation'` option.

**HTML reporter**, from https://playwright.dev/docs/test-reporters:
- Writes to `playwright-report/` by default.
- `open` is one of `always`, `never` or `on-failure` (default), or set `PLAYWRIGHT_HTML_OPEN`.
- Default reporters are `list` locally and `dot` on CI.
- The `github` reporter adds failure annotations, but the docs advise against it with matrix strategies.

**Uploading artifacts:**
- The official workflow uses `actions/upload-artifact@v5` with `if: ${{ !cancelled() }}`, `name: playwright-report`, `path: playwright-report/` and `retention-days: 30`. https://playwright.dev/docs/ci-intro
- To view the report, download the zip, then run `npx playwright show-report <dir>`. Opening it directly "does not work as expected as you need a web server". Same source.
- upload-artifact is now at **v7**. Artifacts are immutable since v4. A duplicate name fails unless `overwrite: true`. `retention-days` defaults to the repository setting, with a maximum of 90. https://github.com/actions/upload-artifact

**Actions billing**, from https://docs.github.com/en/billing/concepts/product-billing/github-actions:
- "The use of standard GitHub-hosted runners is free: In public repositories".
- Private repos get a monthly dollar allowance, not a minute count: Free $12, Pro/Team $18, Enterprise Cloud $300 (about 50,000 Linux 2-core minutes).
- Linux rates: 2-core x64 $0.006/min, 1-core $0.002/min.
- Included artifact storage: Free 500 MB, Pro 1 GB, Team 2 GB.

## 5. CI install

- Official GitHub Actions workflow, from https://playwright.dev/docs/ci-intro and https://playwright.dev/docs/ci:
  - Runs on `ubuntu-latest`.
  - Steps: `actions/checkout@v6`, `actions/setup-node@v6` (`lts/*`), `npm ci`, `npx playwright install --with-deps`, `npx playwright test`, then upload-artifact.
  - The docs workflow installs all default browsers. `npx playwright install --with-deps chromium` limits it to one browser, and `--with-deps` installs OS dependencies too. https://playwright.dev/docs/browsers
- Caching: "Caching browser binaries is not recommended, since the amount of time it takes to restore the cache is comparable to the time it takes to download the binaries." https://playwright.dev/docs/ci
- Workers: "We recommend setting workers to "1" in CI environments to prioritize stability and reproducibility." https://playwright.dev/docs/ci
- Headless is the default. Headed runs on Linux need `xvfb-run`, which the Docker image and the GitHub Action image already include. https://playwright.dev/docs/ci
- Browser cache location on Linux: `~/.cache/ms-playwright`. https://playwright.dev/docs/browsers
- Docker image, from https://playwright.dev/docs/docker:
  - `mcr.microsoft.com/playwright:v1.64.1-noble` includes the browsers and OS dependencies, but not the Playwright npm package.
  - The image version must match the package version, or Playwright "will be unable to locate browser executables".
  - Recommended run flags: `--init` and `--ipc=host`.
- Windows: "For Windows or macOS agents, no additional configuration is required". https://playwright.dev/docs/ci
- Git Bash:
  - The docs don't mention it. https://playwright.dev/docs/intro
  - Issue #27996 (`npx playwright test` found no tests in Git Bash, likely a duplicate Playwright install or path resolution) was closed as "non-actionable from Playwright side". https://github.com/microsoft/playwright/issues/27996
  - The inline `VAR=x npx playwright test` form works in Git Bash but not in PowerShell. https://github.com/microsoft/playwright/issues/14209

## 6. `page.clock`

**What is faked.** The docs list `Date`, `Temporal.Now`, `setTimeout`/`clearTimeout`, `setInterval`/`clearInterval`, `requestAnimationFrame`/`cancelAnimationFrame`, `requestIdleCallback`/`cancelIdleCallback`, `performance`, and `Event.timeStamp`. https://playwright.dev/docs/clock

The source also replaces `Intl` and `AbortSignal` (source reading). https://raw.githubusercontent.com/microsoft/playwright/main/packages/injected/src/clock.ts

**So yes, it controls both `requestAnimationFrame` and `performance.now`.** Both matter for three.js r170:
- `Clock.now()` returns `performance.now()`. https://raw.githubusercontent.com/mrdoob/three.js/r170/src/core/Clock.js
- `Timer` uses `performance.now()` and resets on `visibilitychange`. https://raw.githubusercontent.com/mrdoob/three.js/r170/examples/jsm/misc/Timer.js
- `WebGLAnimation` calls `context.requestAnimationFrame(...)` on the global object it was given. https://raw.githubusercontent.com/mrdoob/three.js/r170/src/renderers/webgl/WebGLAnimation.js

**How the fakes behave** (source reading, https://raw.githubusercontent.com/microsoft/playwright/main/packages/injected/src/clock.ts):
- Fake `performance.now()` returns the clock's tick counter. Ticks start at 0 on install.
- Fake rAF is a timer aligned to the next 16 ms tick (`16 - ticks % 16`). Its callback receives the fake ticks.
- In running (real-time) mode, a native `setTimeout` drives the fakes. Wake-ups are capped at 100 ms, but a frame due sooner fires at its due time. Frames therefore follow ~16 ms wall-clock cadence, not vsync.
- When paused (`pauseAt`), no rAF or timers fire until `runFor`, `fastForward` or `resume`.

**Any clock call installs the fakes, including `setFixedTime` and `setSystemTime`** (source reading):
- `setFixedTime`, `setSystemTime`, `install` and `resume` all call `_installIfNeeded()`.
- That registers an init script (for future documents) and evaluates it in existing frames.
- The injected `inject()` replaces the globals and starts the clock in real-time mode.
- Source: https://raw.githubusercontent.com/microsoft/playwright/main/packages/playwright-core/src/server/clock.ts
- Consequence: even `setFixedTime` swaps out rAF and `performance`.

**Methods**, from https://playwright.dev/docs/api/class-clock:

| Method | Behaviour |
|---|---|
| `install({ time? })` | Installs the fakes for the whole BrowserContext. |
| `fastForward(ticks)` | "Advance the clock by jumping forward in time. Only fires due timers at most once." |
| `runFor(ticks)` | "Advance the clock, firing all the time-related callbacks." Use this to step N frames deterministically. |
| `pauseAt(time)` | Jumps forward and pauses; no timers fire until told. Docs: "install the clock before navigating the page and set it to a time slightly before the intended test time." |
| `resume()` | Resumes the clock. |
| `setFixedTime(time)` | Fixes `Date.now`/`new Date()` but "keeps all the timers running". |
| `setSystemTime(time)` | Sets the wall time without firing timers. |

**Ordering caveat:** "the call _MUST_ occur before any other clock related calls … Calling these methods out of order will result in undefined behavior". The docs' examples call `install` before `page.goto`. https://playwright.dev/docs/clock

Because the fakes are an init script, installing before navigation means page scripts never capture the native functions. Installing after load still patches globals in existing frames. However, timers the page created earlier with the native functions stay native: the docs example of `setInterval` → `install` → `clearInterval` breaks for this reason. https://playwright.dev/docs/clock

**WebSocket timing:**
- The injected clock source does not reference `WebSocket`, `fetch` or XHR. Network I/O and message delivery run in real time. https://raw.githubusercontent.com/microsoft/playwright/main/packages/injected/src/clock.ts
- Client-side timers (heartbeats, reconnect backoff, interpolation driven by `performance.now`) are faked and stop under `pauseAt`.
- The Node `ws` server is unaffected; the clock is browser-only and scoped to the BrowserContext. https://playwright.dev/docs/api/class-clock
- Issue #31924: a reporter traced broken clicks in a Vue app to the fake `performance.now()` (1.45.3, still failing on 1.47-alpha). A maintainer could not reproduce it, and I did not confirm how it was resolved. https://github.com/microsoft/playwright/issues/31924
