# PROTOTYPE (#17): what the client exposes for browser tests

Throwaway. Answers [#17](https://github.com/Hojou/joust-kidding/issues/17) for the verification map (#12); #18 (agent play-and-verify toolkit) builds on it.

## Run it

```sh
npm ci
npx playwright install --only-shell chromium   # once per machine, about 126 MB
npm run e2e:prototype --workspace=@game/client
```

The config starts its own game server on 3101 and Vite on 3100, so it never shares the server's single room with a dev server on 3000/3001. One test, about 7s, plus about 2s startup. Screenshots land in `packages/client/test-results/`.

In any dev build (`npm run dev`), open the console and run `__joust.state()`.

## What was built

| File | What |
| --- | --- |
| `src/testHook.prototype.ts` | `installTestHook(source)`: puts `window.__joust = { version: 1, state() }` on the page. |
| `src/main.ts` | Calls it behind `import.meta.env.DEV \|\| import.meta.env.VITE_TEST_HOOK === '1'`. Adds three bookkeeping fields (`combatCycle`, `lastResult`, `messageCount`) and `VITE_WS_PORT`. |
| `src/network.ts` | `status` getter: `connecting`, `open` or `closed`. |
| `index.html`, `src/ui/hud.ts` | `data-testid`s only. |
| `e2e/testHook.prototype.e2e.ts`, `playwright.prototype.config.ts` | The example test. |

## The hook's shape

`__joust.state()` returns a fresh `structuredClone` each call, so it's read-only by construction and serialisable through `page.evaluate`:

```ts
{
  version: 1,
  connection: 'connecting' | 'open' | 'closed',
  selfId: string | null,
  phase: 'waiting' | 'planning' | 'resolution' | 'round_over',
  combatCycle: number,
  timingPreset: 'normal' | 'blitz',
  outcomePlaying: boolean,          // Resolution Phase started and its outcome hasn't finished playing
  combatants: [{ id, name, kind: 'player'|'bot'|'dummy', isSelf, position, facing,
                 health, maxHealth, isAlive, stagger }],   // as drawn: lags the server during playback
  plan: { mode, action, direction, status, telegraph, locked } | null,  // PlanView from the Plan Machine
  lastOutcome: { combatCycle, callouts: OutcomeCallout[], events, winnerId } | null,
  messageCount: number,             // server messages handled; changes when state may have
}
```

Findings:
- **Expose what the player sees, plus one "settled" flag.** During outcome playback, the client's combatants deliberately lag the server (cues apply health at impact time). A test that waits for `lastOutcome.combatCycle === N && !outcomePlaying` asserts on settled state with no sleeps. That one flag is what makes the hook worth more than reading the HUD text.
- **`plan` is the Plan Machine's `PlanView` plus `locked`.** It already exists and is unit-tested, so the hook adds no new model.
- **`lastOutcome.callouts`** reuses `outcomeCallouts()`, so it matches the HUD exactly.
- **Ids bridge state and DOM.** The test reads the dummy's id from the hook and finds `roster-<id>` in the HUD.

## data-testid scheme

Kebab-case name for the thing; a domain id is appended verbatim, so tests can build ids from state: `action-${plan.action}`, `direction-${dir}`, `roster-${combatant.id}`.

| Area | Test ids |
| --- | --- |
| Phase card | `combat-cycle`, `phase-timer`, `phase` |
| Self card | `self-hp`, `self-status`, `ping` |
| Top buttons | `toggle-pace`, `add-dummy`, `add-bot`, `restart-round` |
| Roster | `roster`, `roster-<combatantId>` |
| Dock | `action-step`, `action-strike_fast`, `action-strike_heavy`, `action-block`, `action-cancel`, `direction-N/E/S/W`, `direction-none`, `plan-status` |
| Feedback | `outcome-callouts`, `outcome-callout` (each), `critical-alert`, `event-ticker` |

Test ids mark **what a test clicks or reads**. Assert on state through the hook, not by parsing the HUD's text. Selection is still a CSS class (`selected`, `active`); `aria-pressed` would be the accessible way to expose it, but that's a HUD change left to #64.

## Gating: measured production cost

Vite 6 production build of the client JS, measured against `main` at 798990b:

| Build | JS raw | JS gzip | `__joust` in bundle |
| --- | --- | --- | --- |
| `main` (baseline) | 534,626 B | 135,609 B | no |
| Gated, default build | 535,047 B (+421) | 135,703 B (+94) | no |
| Always on (`VITE_TEST_HOOK=1`) | 536,325 B (+1,699) | 136,158 B (+549) | yes |

The test ids add about 0.66 kB raw / 0.12 kB gzip to `index.html` in every build.

Findings:
- **The gate works with a plain static import.** The hook module has no import side effects, so Rollup drops it when the branch is constant-false. A dynamic `import()` isn't needed, and it would install the hook a tick late, which tests would then have to wait for.
- **Pitfall: `import.meta.env['VITE_X']` disables the gate.** Vite replaces only dot access, so bracket access left the whole hook in the "gated" build (+1.7 kB, and `__joust` shipped). Declare the variables in `ImportMetaEnv` (`src/vite-env.d.ts`) and use dot access. A real version should have a check that greps the production bundle for `__joust`.
- Always on costs about 0.4% gzip. Size isn't the deciding factor; exposure is: a public `__joust` in production lets anyone script a perfect bot (full Plan, telegraphs, enemy state).

## Commands or real UI

The prototype exposes **no commands**. The example drives the real HUD (`add-dummy`, `action-strike_fast`, `direction-E`). Every command the issue lists already has a button: select Action is the dock, add a bot is `add-bot`/`add-dummy`, start a Round is `restart-round`, and joining alone starts one. A command would skip the code that most often breaks (HUD to Plan Machine to `lock_in`).

Setup that the UI can't do (a fixed seed, fake time, a fixed spawn) belongs to the server's test seam (injectable clock and seeded random generator, standing decision 3 on #12), not to client commands.

## Other findings

- **The single server room blocks parallel browser tests.** With Playwright's default workers, four browsers joined one Round, and the dummy-beside-me assumption failed 4/5 times. The prototype sets `workers: 1`. Parallel e2e needs a room per test (e.g. a `?room=` id) or a server per worker.
- **A previous test's combatants can still be in the room** while the next test starts. The example only trusts combatants it added itself.
- **Real time dominates the run.** About 7s per test is the server's 2.5s Planning plus 2s Resolution windows, which `page.clock` can't speed up because the server owns time. The injectable server clock (#12 decision 3) is what would make this fast.
- `npm run check` still passes; the e2e test is outside it, as decision 7 on #12 says.
