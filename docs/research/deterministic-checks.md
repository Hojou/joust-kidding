# Deterministic checks beyond typecheck and oxlint

Research for [#13](https://github.com/Hojou/joust-kidding/issues/13), part of the verification-pipeline map [#12](https://github.com/Hojou/joust-kidding/issues/12).

**Question:** which deterministic checks are worth adding, and do they work with TypeScript 7 (native), oxlint 1.x with tsgolint, and vitest 2?

**Measured on:** `main` at `ee613a9` (~4.1k lines of TS), Windows 11, Node 24.11. Tool versions: `typescript@7.0.2`, `oxlint@1.96.0`, `oxlint-tsgolint@7.0.x`, `vitest@2.1.9`. Every candidate was installed with `npm i --no-save` or run through `npx`, and its config lived in temporary files that were deleted afterwards. Nothing in this branch changes tool config.

**Baseline:** `npm run check` takes **3.4 s** end to end (typecheck 1.6 s, lint 1.1 s, test 1.7 s). That leaves about 6.5 s of headroom under the ~10 s budget from map decision 7.

## Recommendations

| Candidate | Verdict | Cost in `check` | Key reason |
|---|---|---|---|
| vitest plugin rules (`no-focused-tests`, `no-disabled-tests`, `expect-expect`, `no-commented-out-tests`, `valid-expect`, `no-standalone-expect`, `no-conditional-expect`) | **adopt, gate** | ~0 s, same oxlint pass | 0 hits on the repo today, and every rule fired on a fixture. This is the lint half of the tamper guard. |
| `unicorn/no-abusive-eslint-disable` + `--report-unused-disable-directives` | **adopt, gate** | ~0 s | Catches blanket `oxlint-disable` and stale disables. 0 hits today. |
| Import boundaries via oxlint `no-restricted-imports` + `import/no-nodejs-modules` in `overrides` | **adopt, gate** | ~0 s | Blocked `ws`, `three`, `node:*` and `../server/**` in `shared`, and `@game/server` and `../server/**` in `client`. 0 hits on real code. |
| `"lib": ["ES2022"]` in `packages/shared/tsconfig.json` | **adopt, gate** | 0 s | **Gap found:** `shared` currently type-checks `document`/`window` because the default `lib` includes DOM. |
| Node globals in `shared/src` (`process`, `Buffer` and similar) | **adopt, gate** (`no-restricted-globals` override) | ~0 s | **Gap found:** the tests in the same tsconfig pull in `@types/node` through vitest, so `process` type-checks in `shared/src` even with `lib` fixed. |
| Reasonless-disable grep (`oxlint-disable` / `eslint-disable` with no `-- reason`) | **adopt, gate** (tiny script) | <0.1 s | No oxlint rule requires a description. The `-- reason` syntax itself parses correctly. |
| knip 6 | **adopt, gate** | ~1.8 s | It is oxc-based with no `typescript` dependency, so it is TS7-safe. With zero config it reports 1 false positive. With `includeEntryExports` it finds 8 genuinely unused `shared` exports. |
| oxfmt `--check` | **adopt, gate**, after a one-time reformat commit | ~1.1 s, mostly npx/node startup; the formatter itself takes 10 ms | Same toolchain as oxlint and no TS dependency. It is still **beta (0.81)**, and all 30 files differ under its defaults. |
| Prettier `--check` | reject, in favour of oxfmt | ~1.5 s | Works, but it adds a second toolchain for the same result. |
| Biome format | reject | ~1.3 s | It duplicates oxlint as a full toolchain. |
| dependency-cruiser | **reject** | n/a | **TS7 incompatible:** it supports TS `>=7.1.0`, but not 7.0.x. Without a usable TS it silently cruises 0 `.ts` modules and reports green. |
| TS project references for boundaries | defer | n/a | oxlint covers the boundary more cheaply. Revisit only if build times matter. |
| Coverage thresholds (`@vitest/coverage-v8@2.1.9`) on `shared/src/engine` | **adopt, gate**, as a ratchet at the current floor | +0.7 s | Engine coverage today: 79 % lines, 81 % branches. The v2 provider is the less accurate `v8-to-istanbul` one. |
| fast-check + `@fast-check/vitest@0.3.0` | **adopt**, in `check`, with a fixed seed | ~0.15 s for 2,000 runs | Works on vitest 2 when pinned to 0.3.0, because 0.4+ needs vitest ^4.1. A throwaway invariant test passed. |
| Stryker (vitest runner) | **defer to nightly or a label-triggered CI job; not per-PR** | 11 s full, 2 s incremental | **TS7 incompatible out of the box:** the core crashes on `ts.parseConfigFileTextToJson`. It works with the `tsconfigFile` workaround. Engine mutation score is 48 %. Skip the TS checker. |
| More oxlint categories | **flag only**: `suspicious` (7 hits) and `perf` (14) as one-off cleanup; reject `pedantic`, `style`, `restriction` and `nursery` wholesale | ~0 s | Detail below. Pick individual rules, not whole categories. |
| Complexity limits (`complexity`, `max-depth`, `max-lines-per-function`) | defer, or flag-only | ~0 s | 4 complexity hits, including `resolveTurn` at 60. Gating would force a big engine refactor now. |
| Deleted tests / removed assertions / config edits | **adopt, flag** (diff script in CI) | CI only | No maintained tool covers this. `vitest list --json` plus `git diff` is enough. |

## Evidence

### TypeScript 7 has no classic JS API (the root cause of most incompatibilities)

- In `typescript@7.0.2`, `require('typescript')` resolves to `lib/version.cjs`, which exports only `version` and `versionMajorMinor` (checked locally with `Object.keys(require('typescript'))`). The other entry points are `typescript/unstable/{sync,async,ast,fs,proto}`.
- The TS team says 7.0 "does not ship with an API", and a new, different one is expected in 7.1: [Announcing TypeScript 7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/).
- The official escape hatch is the `@typescript/typescript6` package, aliased as `typescript`, with TS7 installed as `@typescript/native` (same post). We don't need it if we avoid the tools that use the API, which is the recommendation here.

### Formatter

- **oxfmt 0.81.0** has been beta since February 2026 ([oxfmt beta announcement](https://oxc.rs/blog/2026-02-24-oxfmt-beta)). It claims about 99 % Prettier output compatibility and offers `--check` ([formatter usage](https://oxc.rs/docs/guide/usage/formatter.html)).
  - Measured: `oxfmt --check packages` reports 30/30 files and "Finished in 10ms". Wall time is ~1.1 s, most of it npx startup.
- **Prettier 3.10.2** `--check`: 30/30 files flagged, ~1.5 s warm.
- **Biome 2.6.10** `format`: 29 files flagged, ~1.3 s warm ([biomejs.dev](https://biomejs.dev/)).
- The repo has never been formatted, so every option needs a one-time reformat commit. The code uses single quotes in all 16 files that have imports, so the config needs at least `singleQuote: true`.
- Choose oxfmt because it shares oxlint's toolchain. Its beta status is the main risk. If it misbehaves, Prettier is a drop-in fallback, since oxfmt targets Prettier's output.

### knip

- knip 6 replaced the TypeScript backend with `oxc-parser` and `oxc-resolver` ([knip v6 blog](https://knip.dev/blog/knip-v6)). The npm metadata for 6.53.0 has no `typescript` dependency, so it is TS7-safe.
  - It dropped the `classMembers` check, which needed the TS LanguageService.
- It auto-enabled the Vite, Vitest, tsx, Oxlint, TypeScript and GitHub Actions plugins per workspace ([monorepos](https://knip.dev/features/monorepos-and-workspaces), [vitest plugin](https://knip.dev/reference/plugins/vitest)).
- Zero-config results:
  - The only finding was 1 false positive, `.agents/skills/setup-ts-deep-modules/dependency-cruiser.config.cjs`. Fix it with `ignore: [".agents/**"]`.
  - A probe export added to `server/src/bot.ts` was reported, so unused-export detection works.
  - A probe export in `shared` was **not** reported, because `shared/src/index.ts` re-exports everything and package entry exports are exempt by default.
- With `--include-entry-exports`, knip finds 6 unused exports and 2 unused exported types in `shared`: `HEAVY_STRIKE_ACTION`, `BLOCK_ACTION`, `CLASSES`, `DIRECTION_VECTORS`, `manhattanDistance`, `getDirectionBetween`, `GameConfig` and `ResolutionEventType`. All workspaces are private, so setting `includeEntryExports: true` is right.
- Runtime: 1.8 s warm (6.3 s on the first npx run, including the download).

### Import boundaries

I tested this temporary `.oxlintrc.json` fragment with fixture files. The rules are documented in [no-restricted-imports](https://oxc.rs/docs/guide/usage/linter/rules/eslint/no-restricted-imports.html), [no-nodejs-modules](https://oxc.rs/docs/guide/usage/linter/rules/import/no-nodejs-modules.html) and the [overrides reference](https://oxc.rs/docs/guide/usage/linter/config-file-reference.html):

```jsonc
"overrides": [
  { "files": ["packages/shared/**"], "rules": {
      "import/no-nodejs-modules": "error",
      "eslint/no-restricted-imports": ["error", {
        "paths": [{ "name": "ws" }, { "name": "three" }],
        "patterns": [{ "group": ["node:*", "three/*", "@game/server", "@game/client", "**/server/**", "**/client/**"] }] }] } },
  { "files": ["packages/client/**"], "rules": {
      "eslint/no-restricted-imports": ["error", {
        "patterns": [{ "group": ["@game/server", "@game/server/*", "**/server/**"] }] }] } }
]
```

- Every fixture import was flagged with the custom message. Real code: 0 hits.
- `import/no-cycle`: 0 hits.
- **Imports can't catch DOM or Node globals.** I checked this with `tsc` on a temporary file in `shared/src`:
  - `document.title` and `window.innerWidth` type-check today, because `shared` has no `lib` and the default includes DOM. Adding `"lib": ["ES2022"]` makes both errors.
  - `process.cwd()` still type-checks even with `lib: ["ES2022"]`, because `tests/**` is in the same program and vitest's types reference `@types/node`. It only fails in a src-only program.
  - Fix it with an oxlint `no-restricted-globals` override on `packages/shared/src/**`, covering `process`, `Buffer`, `require`, `__dirname`, `setTimeout`, `setInterval`, `window` and `document`. Splitting `shared/tests` into its own tsconfig would also work, but costs more config.
- **dependency-cruiser 18.9.0:** `depcruise --info` lists the supported TS range as `>=2.0.0 <7.0.0||>=7.1.0 <8.0.0`, so 7.0.x is excluded.
  - `depcruise --no-config packages` printed "no dependency violations found (0 modules, 0 dependencies cruised)". That is a **silent false green**.
  - See [issue #1069](https://github.com/sverweij/dependency-cruiser/issues/1069) and the [v18.8.0 release notes](https://github.com/sverweij/dependency-cruiser/releases/tag/v18.8.0).

### Coverage

- `@vitest/coverage-v8@2.1.9` has an exact peer dependency of `vitest: 2.1.9`, so the two must be pinned together.
- `coverage.thresholds` supports global, per-file and glob keys, plus `autoUpdate` to ratchet ([vitest v2 config](https://v2.vitest.dev/config/)).
- Measured with `--coverage.include='src/**'`: the run went from 1.7 s to 2.4 s.

  | Scope | Lines | Branches | Functions |
  |---|---|---|---|
  | `src/engine` | 79.3 % | 81.0 % | 75 % |
  | `resolution.ts` | 82 % | 80.8 % | |
  | `grid.ts` | 54.8 % | | |
- Caveat: v2's V8 provider uses `v8-to-istanbul`. Vitest 4 replaced it with AST-based remapping because of false positives ([v4 migration](https://v4.vitest.dev/guide/migration)).
  - Set the threshold slightly below the current numbers and let `autoUpdate` raise it, or tighten after a vitest upgrade.

### Property-based testing

- Current versions are `fast-check@4.11.0` and `@fast-check/vitest@0.6.1`, but **`@fast-check/vitest` ≥0.4.0 requires vitest ^4.1**. 0.3.0 is the last release with peer `^1||^2||^3||^4`.
- A throwaway `test.prop` with 2,000 runs and `seed: 42` passed in 131 ms. It checked that random two-combatant turns keep both combatants in bounds, never on the same tile, and with health never rising.
- Set a fixed seed (through `fc.configureGlobal` in a setup file, or per property) so `check` stays deterministic. A failure reports its seed for replay ([fast-check + vitest](https://fast-check.dev/docs/tutorials/setting-up-your-test-environment/property-based-testing-with-vitest/)).

### Mutation testing (Stryker 10.1.1)

- `@stryker-mutator/vitest-runner` has peer `vitest >=2.0.0`, so it is fine ([vitest runner docs](https://stryker-mutator.io/docs/stryker-js/vitest-runner/)).
- **Stryker core crashes on TS7:** `TypeError: ts.parseConfigFileTextToJson is not a function`. This comes from its tsconfig preprocessor, even without the TS checker.
  - The issues are open: [stryker-js#6110](https://github.com/stryker-mutator/stryker-js/issues/6110) and [#6111](https://github.com/stryker-mutator/stryker-js/issues/6111).
  - Workaround (verified): set `"tsconfigFile"` to a path that doesn't exist, which skips the preprocessor.
- `@stryker-mutator/typescript-checker` crashes the same way.
  - Its experimental native mode ([PR #6099](https://github.com/stryker-mutator/stryker-js/pull/6099)) still needs TS6 installed as `typescript`, and is reported as about 4x slower ([#6112](https://github.com/stryker-mutator/stryker-js/issues/6112)).
  - Skip the checker.
- Results on `shared/src/engine` with `concurrency: 8` and `perTest` coverage:
  - Full run: 424 mutants in 11 s. Mutation score 48.4 % (65.9 % of covered code): 205 killed, 106 survived, 113 with no coverage.
  - Incremental rerun with no changes: 2 s of mutation work, 4.3 s wall ([incremental docs](https://stryker-mutator.io/docs/stryker-js/incremental/)).
- Verdict: a full run alone exceeds the 10 s budget, and the runtime will grow with the engine. Run it nightly or on a label or engine-path trigger as a separate CI job, flag-only.
  - Once the score is raised, it could gate on `thresholds.break`.
  - The surviving mutants are good input for the Tests & Correctness review lens.

### oxlint categories and rules (hit counts on this repo)

Each category was enabled alone, with type-aware linting, and run against the current config's plugins (`typescript`, `oxc`, `eslint`). The category meanings come from `oxlint --help`.

| Category | Hits | Breakdown | Verdict |
|---|---|---|---|
| `suspicious` | 7 | 5 `no-unsafe-type-assertion` (three.js `Material` casts, one `EventTarget` cast), 1 `no-unnecessary-type-conversion`, 1 `no-new` | Enable: fix or cast-guard the 7, then gate |
| `perf` | 14 | all `no-await-in-loop` in `client/src/main.ts`, an intentional sequential resolution animation | Reject, or enable with a reasoned disable |
| `pedantic` | 226 | 74 `prefer-readonly-parameter-types`, 46 `strict-boolean-expressions`, 45 `no-inline-comments`, 23 `max-lines-per-function`… | Reject the category; maybe cherry-pick `no-promise-executor-return` (6) and `strict-void-return` (6) |
| `style` | 1,674 | 697 `no-magic-numbers`, 307 `id-length`, 272 `one-var`… | Reject; leave style to the formatter |
| `restriction` | 252 | 78 `explicit-function-return-type`, 43 `no-optional-chaining`… | Reject the category; cherry-pick `typescript/no-non-null-assertion` (7) if wanted |
| `nursery` | 106 | 101 `no-undef` false positives | Reject (unstable) |

Complexity limits at their default thresholds:

| Rule | Hits | Worst offenders |
|---|---|---|
| `max-lines-per-function` (50) | 23 | |
| `complexity` (20) | 4 | `resolveTurn` 60, `playResolutionSequence` 45, `pollGamepad` 42, a HUD function 21 |
| `max-depth` (4) | 2 | |

Gating on these would force large refactors of the engine core. Defer them, or set them high enough to only stop things getting worse (for example `complexity: 60`).

Turning on `vitest`, `import`, `promise` and `node` plugin correctness rules adds 0 hits on the current code.

### Tamper guard building blocks

| Signal | Covered by | Gate or flag |
|---|---|---|
| `.only` | `vitest/no-focused-tests` (verified on `describe.only` and `test.only`) | gate |
| `.skip` | `vitest/no-disabled-tests` (verified on `it.skip`). `it.todo` is not flagged. | gate. Map decision 8 says flag; making it a lint error means any legitimate skip needs a reasoned disable, which the reason grep then enforces. Coordinator's call. |
| Test with no assertions | `vitest/expect-expect` (verified) | gate |
| Commented-out test | `vitest/no-commented-out-tests` (verified) | gate |
| Blanket `oxlint-disable` | `unicorn/no-abusive-eslint-disable` (verified) | gate |
| Stale disable | `--report-unused-disable-directives` (verified) | gate |
| `oxlint-disable` with no reason | **no rule**. Port requested in [oxc#17021](https://github.com/oxc-project/oxc/issues/17021). Needs a grep script over tracked `*.ts`, roughly `oxlint-disable[^\n]*$` without `--\s*\S`, plus `eslint-disable` because oxlint honours it too. The `-- reason` suffix itself parses correctly: `// oxlint-disable-next-line no-debugger -- why` suppressed the error. | gate |
| `@ts-ignore` / `@ts-expect-error` with no reason | `typescript/ban-ts-comment` with `allow-with-description` (0 hits today) | gate |
| Deleted tests | diff script: compare `vitest list --json` test names on the PR base and head (works on vitest 2.1.9) | flag |
| Removed assertions | diff script: count removed `expect(` lines minus added ones in `*.test.ts` | flag |
| Edits to `.oxlintrc.json`, `tsconfig*.json`, vitest/knip/oxfmt config, coverage thresholds, `package.json` scripts | path filter on the PR diff | flag |

- Vitest's `allowOnly` already defaults to `!process.env.CI`, so `.only` fails in CI even without lint. The lint rule also catches it locally.
- Prior art: [testomatio/check-tests](https://github.com/testomatio/check-tests) is a GitHub Action that diffs tests added, removed and skipped. It bundles its own TS 4 parser.
  - It is a heavier dependency than a ~50-line script, and the script can also count assertions.
  - Flag deleted tests rather than failing on them: about 91 % of deleted tests in a large study were legitimately obsolete ([MSR '25](https://hifromajay.github.io/papers/msr25.pdf)).

## Projected `check` budget

| Step | Today | With the adopted gates |
|---|---|---|
| typecheck | 1.6 s | 1.6 s |
| oxlint (extra rules, same pass) | 1.1 s | ~1.1 s |
| tests (+ coverage, + property tests) | 1.7 s | ~2.6 s |
| knip | n/a | ~1.8 s |
| oxfmt `--check` | n/a | ~0.5–1.1 s |
| reasonless-disable grep | n/a | <0.1 s |
| **Total, sequential** | **3.4 s** | **~7–8 s** |

- This fits the ~10 s budget, but the simulation tests from map decision 7 will need what is left.
- If it gets tight, run knip and oxfmt in parallel with typecheck, since they share no state.
- Stryker and the diff-based flags stay out of `check` and run in CI only.

## Upgrade note (not in scope, but it affects several pins)

- vitest is at **5.1.2**; the repo is on 2.1.9. Staying on 2 means pinning `@vitest/coverage-v8@2.1.9` and `@fast-check/vitest@0.3.0`, and keeping the less accurate v2 coverage remapping.
- A vitest upgrade (needs Vite ≥6.4 and Node ≥22.12, per the [migration guide](https://vitest.dev/guide/migration.html)) is worth its own ticket before the coverage gate becomes strict.
- TS 7.1 is in RC with a new API. It would unblock dependency-cruiser, but nothing recommended here depends on it.
