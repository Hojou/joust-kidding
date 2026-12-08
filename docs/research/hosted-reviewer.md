# Which hosted reviewer should run review lenses on pull requests?

Research for issue #14 (map #12). Researched 2026-12-06 against first-party docs. Versions seen: `anthropics/claude-code-action` v1 (latest patch v1.0.296, 2026-12-05), `openai/codex-action` v1.14. Copilot, Codex cloud, Claude Code Review and CodeRabbit are hosted services with no version number, so the docs read on that date are what counts.

## Recommendation

**Use `anthropics/claude-code-action@v1` in our own workflow, with one matrix job per lens.**

- Each lens is its own job, so each gets its own check run. Each lens can be made blocking on its own by adding its check to the required status checks. Being advisory or blocking is a step in our workflow, not a vendor setting.
- The workflow reads the lens ruleset from the **base** commit, so a PR can't weaken the rules it is reviewed by. The same file is passed to Claude with `--append-system-prompt-file`.
- Locally, the same ruleset files and the same runner instructions go to the same engine (Claude Code: `claude -p` or a skill). So local and CI reviews differ only in where they post.
- Cost is pay-per-token on an API key, and we set the caps: `--max-budget-usd` per lens, `--max-turns`, `timeout-minutes`, `concurrency`, and a Console workspace spend limit. Standard runners are free on this public repo.

**Runner-up: CodeRabbit custom pre-merge checks.** They are the closest off-the-shelf match. There is one Markdown file per check under `.coderabbit/pre-merge-checks/`. Each check is its own Check Run, with `mode: warning` for advisory and `mode: error` for blocking. Checks can read linked issues, and they are free for public repos. We are not choosing it for four reasons:

- The local run would use a different engine, because the CodeRabbit CLI isn't documented to run pre-merge checks.
- Checks run in a read-only sandbox that can't run the tests.
- The docs don't say which branch the check definitions are read from.
- The instruction format is vendor-specific.

**Not recommended:**

- **GitHub Copilot code review.** It reads its instructions from the PR's **head** branch, so a PR can rewrite its own review rules. It has no per-lens separation, and it needs a paid Copilot plan.
- **OpenAI Codex cloud review.** It runs one review driven by `AGENTS.md`, flags P0/P1 only, has no check run, and needs a ChatGPT plan because API keys don't get it.
- **Claude Code Review (managed).** It needs a Team/Enterprise plan, gives one combined check run, and has no per-lens blocking.

## Comparison

| | claude-code-action (own workflow) | Claude Code Review (managed) | Codex cloud review | `openai/codex-action` (own workflow) | Copilot code review | CodeRabbit pre-merge checks |
|---|---|---|---|---|---|---|
| Several independent lenses | Yes: matrix jobs, or `--agents` subagents in one job | No: one review. `REVIEW.md` can `@include` up to 8 root files | No: one review per trigger | Yes: matrix jobs | No: one review. Path-scoped instructions are by glob, not by lens | Yes: one Markdown file per check |
| Ruleset from repo Markdown | Yes, any path. We choose the ref | `REVIEW.md` + includes, from base/default branch | `AGENTS.md` "Code Review Rules" section | Yes, `prompt-file` | `.github/copilot-instructions.md` and `.github/instructions/*.instructions.md`, **from head branch** | `.coderabbit/pre-merge-checks/*.md` (branch not documented) |
| Reads linked issue | Yes, with `gh issue view` allowed | Not documented | Not documented | Yes, if we give it `gh` | Only via MCP | Yes |
| Surfacing | Inline comments, PR comments, step summary, job check run, `structured_output` | Inline comments, summary, "Claude Code Review" check run | A GitHub review, P0/P1 only | Final message only. We post it | Comment review | Check Run per check, or a Walkthrough table |
| Advisory → blocking | Per lens: we fail the job on findings and require its check | Doesn't block by itself. Feeds "Claude Approvals" | No | Per lens, as with the Claude action | Doesn't count toward approvals by default | `warning` → `error`, then require the check |
| Auth | API key, OAuth token (subscription), OIDC federation, Bedrock/Vertex/Foundry | Claude org Team/Enterprise + GitHub App | ChatGPT plan + GitHub connection. API keys excluded | `OPENAI_API_KEY` / Azure | Copilot licence or org billing | CodeRabbit GitHub App |
| Fork PRs | Skipped by default (`allow_fork_prs: false`). GitHub also withholds secrets | Skipped automatically | Not documented | GitHub withholds secrets | Not documented | Not documented |
| Cost at our size | About $0.3–0.7 per lens run on Sonnet-class models (estimate below). Runners free | Token-billed usage credits. No flat price | Plan usage limits / credits | API tokens | About $0.25 (Lite) / $1.50 (Balanced) / $10 (Max) average per review | Free for public repos (OSS tier, rate-limited) |
| Cost caps | `--max-budget-usd`, `--max-turns`, timeout, concurrency, Console workspace limit | Org monthly Code Review limit | Plan limits | Workflow + API limits | Org billing setting | Rate limits |
| Triggers | Any workflow event: PR open/sync, label, comment, schedule | Once after creation / every push / manual `@claude review` | `@codex review`, or automatic | Any workflow event | Ruleset: once, or on new pushes, drafts optional | Every review run |
| Same engine locally | Yes: Claude Code with the same files | Partly: local `/code-review` reads `CLAUDE.md` but **not** `REVIEW.md` | Codex CLI, but no shared lens files | Yes: Codex CLI | No | No: CLI does review, not pre-merge checks |

## Answers to the ticket's questions

### 1. Several independent lenses, each reading a ruleset file and the linked issue

**claude-code-action.**

- **Automation mode.** Any workflow that sets `prompt` runs in automation mode: "when the workflow provides a `prompt` input, Claude runs without waiting for a mention" ([GitHub Actions docs][cc-gha]).
- **Running the lenses.** A matrix over lenses gives fully separate runs, each with its own prompt, context and check run. Inside one job, the CLI also accepts `--agents` JSON to define subagents ([CLI reference][cc-cli]). The matrix is better here because each lens needs its own status.
- **Passing the ruleset.** `claude_args` takes any CLI flag ([GitHub Actions docs][cc-gha]). This includes `--append-system-prompt-file` ("Load additional system prompt text from a file and append to the default prompt", [CLI reference][cc-cli]). The lens ruleset is passed that way.
- **Reading the linked issue.** The action can read it with `gh issue view` once that is granted in `--allowedTools` (pattern from [solutions.md][cc-solutions]).
- **Which branch the config comes from.** On PRs the action restores `.claude/`, `CLAUDE.md`, `AGENTS.md` and a few more paths from the base branch. Everything else stays at the PR head ([security.md][cc-security], "Which files come from the base branch on pull requests"). So a ruleset kept at e.g. `docs/review/lenses/*.md` would be **PR-controlled** unless the workflow reads it from the base SHA itself. The example below does that.

**Claude Code Review (managed).**

- **Pipeline.** "Several agents examine the diff and the surrounding code in parallel", followed by verify, rank and post steps. Those agents are Anthropic's, not ours ([Code Review][cc-review]).
- **Customising.** Customisation is one `REVIEW.md`, which can `@include` at most eight files at the repo root. It is read from the base/default branch, "never from the pull request's own changes" ([Customize][cc-review-custom]).
- **Lenses.** It produces one review and one check run. There are no per-lens results.

**Codex cloud review.**

- **Rules.** It reads `AGENTS.md` files, with custom rules in a `## Code Review Rules` section. It flags "only P0 and P1 issues" ([Codex GitHub docs][codex-gh]).
- **Lenses.** There is one review per trigger. A one-off focus is possible by typing it into the comment (`@codex review for …`), but nothing runs per lens automatically.
- **Workflow alternative.** `openai/codex-action` supports `prompt-file` and a matrix like the Claude action. It only returns a `final-message`, and we have to post it ourselves ([codex-action README][codex-action]).

**Copilot code review.**

- **Instruction files.** Repository-wide instructions live in `.github/copilot-instructions.md`. Path-specific ones live in `.github/instructions/NAME.instructions.md` with `applyTo` globs, and can opt out of review with `excludeAgent: "code-review"` ([repository instructions][gh-instr]). These are scoped by path, not by lens.
- **Head branch.** "Copilot reads repository custom instructions, agent instructions, and agent skills from the head branch" ([Copilot code review concepts][gh-ccr]).
- **Linked issues.** It reads issue context only through configured MCP servers.

**CodeRabbit.**

- **Check files.** Custom checks are Markdown files in `.coderabbit/pre-merge-checks/`. YAML front matter sets `id`, `name`, `paths`, `exclude`, `enabled`, `mode` and `report`, and the body (≤ 10,000 chars) holds the instructions ([custom checks][cr-custom]).
- **Context.** A check sees the "PR title, description, linked issues, and review discussion".
- **Limits.** Checks cannot "run test suites … execute repository code" ([custom checks][cr-custom]).

### 2. How findings are surfaced, and advisory now, blocking later

**claude-code-action.**

- **Inline comments.** These come through `mcp__github_inline_comment__create_inline_comment` with `confirmed: true`. By default, unconfirmed inline comments are buffered and classified before posting (`classify_inline_comments`, [action.yml][cc-action-yml]).
- **PR comments.** Claude posts these with `gh pr comment`.
- **Step summary.** "Claude Code Report" goes to the step summary (`display_report`).
- **Structured verdict.** A validated JSON verdict comes back via `--json-schema` → `steps.<id>.outputs.structured_output` ([usage.md][cc-usage]).
- **Check run.** The job itself is the check run.
- **Advisory → blocking.** This is ours to control. Advisory means the gate step never fails. Blocking means it fails when the structured output reports blocking findings, and the job's check is added to required status checks.
- **Caveat (see "Surprises").** When the action skips a run, such as a fork PR or a bot author not allowed, "the step succeeds without Claude's outputs, so a required check that only runs the action passes without a review" ([security.md][cc-security]). A blocking gate must treat empty output as a failure.

**Claude Code Review (managed).** It posts inline comments ranked by severity, a summary, and a check run named "Claude Code Review". "By itself, a review doesn't approve or block the pull request." It can feed a Claude Approvals policy ([Code Review][cc-review]).

**Codex cloud review.** It posts "a standard GitHub code review". The docs mention no check run. Code review rules "don't replace tests, branch protections, or required approvals" ([Codex GitHub docs][codex-gh]).

**Copilot code review.** "By default, Copilot's reviews do not count toward required approvals". With Copilot approvals turned on, it can submit an approving review ([Copilot code review concepts][gh-ccr]). It doesn't give a per-lens fail status.

**CodeRabbit.**

- **Modes.** `off`, `warning` ("don't block merges", the default) and `error`.
- **Where results go.** With `report: platform`, each check publishes its own GitHub Check Run with conclusion `success`, `neutral` (failed in warning mode) or `failure` (failed in error mode).
- **Blocking.** It blocks only once you add that check as a required status check ([pre-merge checks][cr-pmc]).

### 3. Auth, secrets, forks and permissions

**claude-code-action.**

- **Auth options** ([GitHub Actions docs][cc-gha]):
  - `ANTHROPIC_API_KEY` (Console)
  - `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`, which bills the subscription
  - workload identity federation (`anthropic_federation_rule_id` + `anthropic_organization_id`, needs `id-token: write`), with no static secret
  - Bedrock / Vertex / Foundry over OIDC
- **GitHub identity.** By default the action authenticates as the Claude GitHub App. The app's install grants a broad shared permission set; the action itself uses Contents, Issues and Pull requests. You can pass `github_token` instead of using the app ([GitHub Actions docs][cc-gha]).
- **Job permissions** (per the official review example): `contents: read`, `pull-requests: read|write`, `issues: read`, `id-token: write`. Use `pull-requests: write` to post comments.
- **Who can trigger.** The triggering actor must have write access. Bot actors are rejected unless listed in `allowed_bots`. On `pull_request`, "a bot's activity does not vouch for the pull request. Before a run starts, its author must also have write access or be an allowed bot" ([security.md][cc-security]).
  - **This matters for agent-agnostic review.** If any agent opens PRs as a GitHub App bot rather than as the repo owner, list that bot in `allowed_bots`, or its PRs get no review.
- **Untrusted authors.** For bot or non-write authors, `restrict_untrusted_prs` denies package managers, test runners and shells. That is fine for a read-only reviewer.
- **Forks.**
  - `allow_fork_prs` defaults to `false`, and fork PRs are skipped before checkout ([action.yml][cc-action-yml], [security.md][cc-security]).
  - Separately, "On public repositories, GitHub withholds secrets from runs triggered by fork pull requests" ([GitHub Actions docs][cc-gha]).
  - In this repo every agent pushes branches to the repo itself, so forks are out of scope. Don't switch to `pull_request_target`.

**Claude Code Review.** Needs a Claude Team/Enterprise org and the Claude GitHub App. Automatic reviews skip drafts and forks ([Code Review][cc-review]).

**Codex cloud review.** Needs a ChatGPT plan with the GitHub connection. Push/admin permission is needed to configure automatic reviews ([Codex GitHub docs][codex-gh]). The pricing page lists "No cloud-based features (GitHub code review, Slack, etc.)" for API-key use ([Codex pricing][codex-pricing]).

**Copilot code review.** Needs Copilot Business/Enterprise for an org, or Pro/Pro+/Max for personal automatic review. It is not in Copilot Free ([Copilot code review concepts][gh-ccr]).

**CodeRabbit.** Needs its GitHub App. Check Runs need the Checks write permission, otherwise results fall back to the Walkthrough ([custom checks][cr-custom]).

### 4. Cost per PR at this repo's size, and how to cap it

**Repo size.** About 9.7k tracked lines outside `.agents/`. Recent merged PRs changed 3–17 files and 30–550 added lines.

**claude-code-action.** It costs API tokens plus runner minutes. "The use of standard GitHub-hosted runners is free" for public repositories ([GitHub billing][gh-billing]).

The table shows list prices per MTok for input / output / cache hit ([pricing][claude-pricing]):

| Model | Input | Output | Cache hit |
|---|---|---|---|
| Sonnet 5.5 | $2 | $10 | $0.10 |
| Sonnet 5 | $2 | $10 | $0.20 |
| Opus 5.5 | $4 | $20 | $0.20 |

**Per-lens estimate (ours, not a vendor figure).** Assume a lens run reads about 60k fresh tokens (diff, ruleset, issue, a few files) plus about 300k cached re-reads, and writes about 20k output tokens including thinking:

- **Sonnet 5.5:** 60k × $2 ≈ $0.12, plus 300k × $0.10 ≈ $0.03, plus 20k × $10 ≈ $0.20. That is about **$0.35 per lens**, roughly **$1 per PR push for three lenses**.
- **Opus 5.5:** about double, so roughly **$2 per PR push**.

Measure real figures from the first runs (the action's execution file and Console cost page) before relying on these.

**Caps:**

- `--max-budget-usd` per lens. It stops the run "once estimated spend … reaches this amount". Subagent spend counts, and spend can overshoot, so leave headroom ([CLI reference][cc-cli]).
- `--max-turns` ([CLI reference][cc-cli]).
- Job `timeout-minutes` and `concurrency` with `cancel-in-progress` ([GitHub Actions docs][cc-gha], "Manage costs").
- A Console workspace spend limit ([costs][cc-costs]).
- A cheaper `--model` per lens.
- Skipping drafts.

**Claude Code Review.**

- **Pricing.** "No flat per-review price". It is billed on tokens through usage credits.
- **Caps.** An org-wide monthly Code Review spend limit. Reviews are skipped when it runs out.
- **Cost drivers.** Review level (Quick/Standard/Deep) and push frequency ([costs][cc-review-costs]).

**Copilot code review.** "On average, a review costs an estimated $0.25 USD with Lite, $1.50 USD with Balanced, and $10 USD with Max", billed in AI credits ([Copilot code review concepts][gh-ccr]).

**Codex cloud review.** Counts against ChatGPT plan usage / credits. The docs give no per-review figure ([Codex pricing][codex-pricing]).

**CodeRabbit.**

- **Price.** "Open-source projects receive Team features with no paid subscription required".
- **Rate limits.** OSS has its own tier, 1–10 PR reviews per developer per hour depending on the repo ([plans][cr-plans]).
- **Paid plans.** Team is $60 (or $48 annual) per developer per month, and overage is $0.25 per reviewed file ([pricing][cr-pricing]).

### 5. Triggers

**claude-code-action.** Any workflow event. The official review example uses `pull_request: [opened, synchronize, ready_for_review, reopened]` ([GitHub Actions docs][cc-gha]). Label triggers (`pull_request: labeled` + `if:`) and comment triggers (`issue_comment` + `if: contains(..., '@claude')`) also work.

We recommend `opened, synchronize, ready_for_review, reopened`, skipping drafts, with `cancel-in-progress` per PR and lens, so a fast push stream pays only for the last push. If cost bites, drop `synchronize` and add a `review` label trigger.

**Claude Code Review.** "Once after PR creation", "After every push" (the default for added repos), or "Manual (@claude review)". `@claude review always` subscribes a PR to push reviews ([costs][cc-review-costs]).

**Codex cloud review.** `@codex review` comment, or automatic per its "Review trigger" setting ([Codex GitHub docs][codex-gh]).

**Copilot code review.** A branch ruleset "Automatically request Copilot code review", with optional "Review new pushes" and "Review draft pull requests". Without push review, "Copilot will only review the pull request once" ([configure automatic review][gh-auto]).

### 6. Can the same ruleset files drive a local run?

**claude-code-action: yes, exactly.** CI is Claude Code running headless. Locally, the same two files (shared runner instructions plus the lens ruleset) go to the same engine:

- either `claude -p --append-system-prompt-file <runner+lens> "<same prompt>"`,
- or a project skill that reads those files and spawns one subagent per lens, as `.agents/skills/code-review` already does for its two axes.

**Avoiding drift.** The only thing that changes between local and CI is the output sink: posting to the PR versus printing locally. Keep the shared procedure in a repo file, not in the workflow YAML. Then a ruleset edit changes both at once.

**Other agents (Codex, Cursor and so on).** They can read the same Markdown files locally. Their verdicts will differ from Claude's, which is a reason to keep the CI reviewer as the single source of truth for the gate.

**Others:**

- **Claude Code Review:** the docs say outright that the service and local `/code-review` "read different files": local reads `CLAUDE.md` and **not** `REVIEW.md` ([Customize][cc-review-custom]).
- **Copilot and CodeRabbit:** neither has a documented local run of the same custom checks.

## Minimal example workflow

The paths are placeholders. Where the ruleset files live is for the spec to decide, but note the base-ref read.

```yaml
# .github/workflows/review-lenses.yml
name: Review lenses

on:
  pull_request:
    types: [opened, synchronize, ready_for_review, reopened]

permissions:
  contents: read
  pull-requests: write   # inline + PR comments
  issues: read           # read the linked issue
  id-token: write        # Claude GitHub App auth (default)

jobs:
  lens:
    if: ${{ !github.event.pull_request.draft }}
    strategy:
      fail-fast: false
      matrix:
        lens: [spec, architecture-domain, tests-correctness]
    name: review / ${{ matrix.lens }}          # one check run per lens
    runs-on: ubuntu-latest
    timeout-minutes: 15
    concurrency:
      group: review-${{ github.event.pull_request.number }}-${{ matrix.lens }}
      cancel-in-progress: true
    env:
      BLOCKING_LENSES: ""                      # e.g. "spec" once it has proven low-noise
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 1

      # Take the ruleset from the BASE commit so a PR can't weaken its own review.
      - name: Load lens ruleset from base
        env:
          BASE_SHA: ${{ github.event.pull_request.base.sha }}
          LENS: ${{ matrix.lens }}
        run: |
          git fetch --no-tags --depth=1 origin "$BASE_SHA"
          {
            git show "$BASE_SHA:docs/review/lens-runner.md"
            echo
            git show "$BASE_SHA:docs/review/lenses/$LENS.md"
          } > "$RUNNER_TEMP/lens.md"

      - name: Run lens
        id: review
        uses: anthropics/claude-code-action@v1     # pin to a commit SHA in practice
        with:
          anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
          # allowed_bots: "<agent-bot>[bot]"       # if an agent opens PRs as a GitHub App
          prompt: |
            REPO: ${{ github.repository }}
            PR NUMBER: ${{ github.event.pull_request.number }}
            LENS: ${{ matrix.lens }}

            Run the review lens defined in your system prompt against this PR.
            Read the PR (`gh pr view`, `gh pr diff`) and the issue it links (`gh issue view`).
            Post each finding as an inline comment (confirmed: true), then one
            `gh pr comment` headed "Review lens: ${{ matrix.lens }}" with the summary.
          claude_args: |
            --model sonnet
            --max-turns 30
            --max-budget-usd 1.50
            --append-system-prompt-file ${{ runner.temp }}/lens.md
            --allowedTools "mcp__github_inline_comment__create_inline_comment,Bash(gh pr view:*),Bash(gh pr diff:*),Bash(gh pr comment:*),Bash(gh issue view:*)"
            --json-schema '{"type":"object","properties":{"blocking_findings":{"type":"integer"},"summary":{"type":"string"}},"required":["blocking_findings","summary"]}'

      - name: Gate (advisory unless lens is listed as blocking)
        if: always()
        env:
          OUT: ${{ steps.review.outputs.structured_output }}
          LENS: ${{ matrix.lens }}
        run: |
          blocking=false
          case " $BLOCKING_LENSES " in *" $LENS "*) blocking=true ;; esac
          if [ -z "$OUT" ]; then
            echo "::warning::lens $LENS produced no verdict (skipped or failed)"
            $blocking && exit 1 || exit 0     # a skipped run must not pass a blocking gate
          fi
          n=$(echo "$OUT" | jq -r '.blocking_findings')
          echo "$OUT" | jq -r '.summary' >> "$GITHUB_STEP_SUMMARY"
          if [ "$n" -gt 0 ] && $blocking; then
            echo "::error::$n blocking finding(s) from lens $LENS"; exit 1
          fi
```

**Promoting a lens.** Add its name to `BLOCKING_LENSES`, and add `review / <lens>` to the required status checks on `main`.

**Local parity.** A local script or skill does the same file concatenation from `docs/review/` and runs `claude -p --append-system-prompt-file … --max-budget-usd …` with the same prompt, minus the posting instructions.

## Surprises

- **A skipped run passes a required check.** If the action skips a run (fork PR, disallowed bot author), "the step succeeds without Claude's outputs, so a required check that only runs the action passes without a review" ([security.md][cc-security]). Any blocking gate has to treat missing output as a failure.
- **Bot-authored PRs aren't reviewed by default.** The Claude action checks the **PR author**, not only the actor: "its author must also have write access or be an allowed bot". If an agent opens PRs as an app bot, those PRs are skipped until it is listed in `allowed_bots`. This bears directly on the "whoever authored it" requirement.
- **Copilot reads instructions from the PR's head branch,** so a PR can edit the rules it is reviewed by. The Claude managed Code Review reads `REVIEW.md` only from the base/default branch, and only honours some instructions when that branch is protected.
- **The Claude action restores `.claude/`, `CLAUDE.md` and `AGENTS.md` from the base branch,** but not arbitrary paths like `docs/review/`. Hence the explicit `git show $BASE_SHA:…` in the example.
- **Anthropic's own local `/code-review` doesn't read `REVIEW.md`.** So Anthropic's managed service and local command can drift by design.
- **CodeRabbit's Markdown-per-check model closely matches decision 9 (one Markdown file per lens),** and it is free for public repos. It is a credible fallback if the API cost or upkeep of our own workflow becomes a problem.

## Sources

- `cc-gha`: <https://code.claude.com/docs/en/github-actions> — Claude Code GitHub Actions (setup, auth, review example, triggers, cost guidance)
- `cc-security`: <https://github.com/anthropics/claude-code-action/blob/main/docs/security.md> — access control, forks, base-branch config restore, skipped runs
- `cc-usage`: <https://github.com/anthropics/claude-code-action/blob/main/docs/usage.md> — inputs, permission mode, structured outputs
- `cc-solutions`: <https://github.com/anthropics/claude-code-action/blob/main/docs/solutions.md> — automatic PR review and checklist patterns
- `cc-action-yml`: <https://github.com/anthropics/claude-code-action/blob/main/action.yml> — full input list (`allow_fork_prs`, `allowed_bots`, `classify_inline_comments`, outputs)
- `cc-cli`: <https://code.claude.com/docs/en/cli-reference> — `--max-budget-usd`, `--max-turns`, `--agents`, `--append-system-prompt-file`, `--json-schema`
- `cc-costs`: <https://code.claude.com/docs/en/costs> — spend controls
- `cc-review`: <https://code.claude.com/docs/en/code-review> — managed Claude Code Review
- `cc-review-custom`: <https://code.claude.com/docs/en/code-review-customize> — `REVIEW.md`, includes, branch read
- `cc-review-costs`: <https://code.claude.com/docs/en/code-review-costs> — billing, spend limit, review-run settings
- `claude-pricing`: <https://platform.claude.com/docs/en/about-claude/pricing> — model token prices
- `codex-gh`: <https://learn.chatgpt.com/docs/third-party/github> (redirect target of developers.openai.com/codex/integrations/github) — Codex GitHub code review
- `codex-pricing`: <https://developers.openai.com/codex/pricing> — plan access, API-key exclusion of GitHub review
- `codex-action`: <https://github.com/openai/codex-action> — `openai/codex-action` README (v1.14)
- `gh-ccr`: <https://docs.github.com/en/copilot/concepts/agents/code-review> — Copilot code review (plans, cost, head-branch instructions, approvals)
- `gh-auto`: <https://docs.github.com/en/copilot/how-tos/use-copilot-agents/request-a-code-review/configure-automatic-review> — automatic review rulesets
- `gh-instr`: <https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions> — instruction files, `applyTo`, `excludeAgent`
- `gh-billing`: <https://docs.github.com/en/billing/concepts/product-billing/github-actions> — free standard runners on public repos
- `cr-pmc`: <https://docs.coderabbit.ai/pr-reviews/pre-merge-checks> — modes, Check Runs, blocking
- `cr-custom`: <https://docs.coderabbit.ai/pr-reviews/custom-checks> — Markdown check files, context, limits
- `cr-plans`: <https://docs.coderabbit.ai/management/plans> — OSS tier
- `cr-pricing`: <https://www.coderabbit.ai/pricing> — paid plan prices and overage

[cc-gha]: https://code.claude.com/docs/en/github-actions
[cc-security]: https://github.com/anthropics/claude-code-action/blob/main/docs/security.md
[cc-usage]: https://github.com/anthropics/claude-code-action/blob/main/docs/usage.md
[cc-solutions]: https://github.com/anthropics/claude-code-action/blob/main/docs/solutions.md
[cc-action-yml]: https://github.com/anthropics/claude-code-action/blob/main/action.yml
[cc-cli]: https://code.claude.com/docs/en/cli-reference
[cc-costs]: https://code.claude.com/docs/en/costs
[cc-review]: https://code.claude.com/docs/en/code-review
[cc-review-custom]: https://code.claude.com/docs/en/code-review-customize
[cc-review-costs]: https://code.claude.com/docs/en/code-review-costs
[claude-pricing]: https://platform.claude.com/docs/en/about-claude/pricing
[codex-gh]: https://learn.chatgpt.com/docs/third-party/github
[codex-pricing]: https://developers.openai.com/codex/pricing
[codex-action]: https://github.com/openai/codex-action
[gh-ccr]: https://docs.github.com/en/copilot/concepts/agents/code-review
[gh-auto]: https://docs.github.com/en/copilot/how-tos/use-copilot-agents/request-a-code-review/configure-automatic-review
[gh-instr]: https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions
[gh-billing]: https://docs.github.com/en/billing/concepts/product-billing/github-actions
[cr-pmc]: https://docs.coderabbit.ai/pr-reviews/pre-merge-checks
[cr-custom]: https://docs.coderabbit.ai/pr-reviews/custom-checks
[cr-plans]: https://docs.coderabbit.ai/management/plans
[cr-pricing]: https://www.coderabbit.ai/pricing
