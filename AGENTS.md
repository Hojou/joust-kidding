# Joust Kidding

Instructions for coding agents working in this repo (Antigravity, Claude Code, Codex, Cursor, and others).

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues on Hojou/joust-kidding (via the `gh` CLI). See `docs/agents/issue-tracker.md`; before starting an issue, claim it as its **Picking and claiming work** section says.

### Triage labels

Default vocabulary: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Style

Before making or changing a model, picture, map, camera or light, read `docs/style.md`: approved pictures, sizes, colours, and the large map the game is heading for.

## Starting in a worktree

A worktree can lack dependencies, even though Orca installs them through `orca.yaml`, and may branch from a stale base. Before changing code:

1. `git fetch origin`, then `git merge-base --is-ancestor origin/main HEAD`. If it fails, merge `origin/main` first.
2. Run `node scripts/check-deps.mjs`. If it fails, run `npm ci`. Run TypeScript through `npm run typecheck`; `npx tsc` without dependencies installs an unrelated npm package named `tsc`.

## Validating changes

Your change is done when `npm run check` passes at the repo root (typecheck of every package including `shared/tests`, then type-aware oxlint, then tests). `npm run typecheck` prints each distinct error once, even though client and server also check shared's source. CI (`.github/workflows/check.yml`) runs `npm run check` and `npm run build` on every pull request.

`@game/shared` resolves to its TypeScript source through the `@game/source` export condition in typecheck, `vite` and `tsx` dev. You never need to build `shared` to check or run the other packages. Only `npm run build` and `npm start` use `shared/dist`. Each package's `tsconfig.json` is the check config; `tsconfig.build.json` emits.

Lint rules live in `.oxlintrc.json`. When you turn a rule on, fix its existing violations in the same change. Every `oxlint-disable` comment states its reason.
