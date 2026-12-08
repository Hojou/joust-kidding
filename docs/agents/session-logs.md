# Agent session logs

Agents in this repo run in Claude Code and Antigravity, inside Orca worktrees. Each harness keeps its own logs. Read both when a task needs past sessions, e.g. a `/retro`.

## Extracting transcripts

`session-transcripts.py` (next to this file, Python stdlib) reads both harnesses and writes one plain-text transcript per session:

```sh
python -I docs/agents/session-transcripts.py list joust-kidding
python -I docs/agents/session-transcripts.py extract <id-prefix> [<id-prefix> ...] --out <scratch-dir>
```

Put `--out` in a scratch directory outside the repo. Transcripts run from a few KB up to ~500 KB, so Grep them or split them across subagents instead of reading them whole.

## Where each harness stores logs

- **Claude Code**: `~/.claude/projects/<workspace-path-slug>/<session-id>.jsonl`, one JSON event per line. The slug is the workspace path with every non-alphanumeric character replaced by `-`. Subagent transcripts sit in `<session-id>/subagents/`.
- **Antigravity**: `~/.gemini/antigravity-cli/` (CLI) and `~/.gemini/antigravity/` (IDE).
  - `conversation_summaries.db` maps each conversation to its title and `workspace_uris`.
  - `conversations/<id>.db` holds the transcript: SQLite table `steps`, column `step_payload`, an undocumented protobuf. The extractor recovers its printable strings, which keeps tool names, arguments, output and prose.
  - The system prompt, with the rules and skill list Antigravity injected, sits in table `gen_metadata`.
  - A conversation can lose its `.db` and keep only `annotations/<id>.pbtxt`, in which case there is no transcript to read.

## Sessions that look like noise

Orca starts a short session whenever it creates a worktree, asking the agent to name the branch. These show up as 2–4 step Antigravity sessions or one-turn Claude sessions, created at the same second as the worktree. They carry no work.
