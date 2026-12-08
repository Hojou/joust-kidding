"""List and extract agent session transcripts from Claude Code and Antigravity.

Usage (Python 3.9+, stdlib only; run with -I):
  python -I docs/agents/session-transcripts.py list [WORKSPACE_SUBSTRING]
  python -I docs/agents/session-transcripts.py extract ID_PREFIX [ID_PREFIX ...] --out DIR

`list` prints one session per line: harness, id, last-modified, size, workspace, title.
`extract` writes DIR/<harness>-<id8>.txt per session, one line per event, long text truncated
with "…[+N]". See session-logs.md for where each harness stores its logs.
"""

import argparse
import datetime
import glob
import json
import os
import re
import sqlite3
import sys

HOME = os.path.expanduser("~")
CLAUDE_PROJECTS = os.path.join(HOME, ".claude", "projects")
AGY_ROOTS = [os.path.join(HOME, ".gemini", d) for d in ("antigravity-cli", "antigravity")]


def trunc(s, n):
    s = str(s)
    return s if len(s) <= n else s[:n] + f"…[+{len(s) - n}]"


def ro(path):
    return sqlite3.connect(f"file:{path}?mode=ro", uri=True)


def claude_sessions():
    for path in glob.glob(os.path.join(CLAUDE_PROJECTS, "*", "*.jsonl")):
        yield {
            "harness": "claude",
            "id": os.path.basename(path)[:-6],
            "path": path,
            "mtime": os.path.getmtime(path),
            "size": os.path.getsize(path),
            # The folder name is the workspace path with every non-alphanumeric char as '-'.
            "workspace": os.path.basename(os.path.dirname(path)),
            "title": "",
        }


def agy_sessions():
    seen = set()
    for root in AGY_ROOTS:
        summaries = os.path.join(root, "conversation_summaries.db")
        meta = {}
        if os.path.exists(summaries):
            for cid, title, ws in ro(summaries).execute(
                "select conversation_id, title, workspace_uris from conversation_summaries"
            ):
                meta[cid] = (title, ws)
        for path in glob.glob(os.path.join(root, "conversations", "*.db")):
            cid = os.path.basename(path)[:-3]
            if cid in seen:
                continue
            seen.add(cid)
            title, ws = meta.get(cid, ("", ""))
            yield {
                "harness": "agy",
                "id": cid,
                "path": path,
                "mtime": os.path.getmtime(path),
                "size": os.path.getsize(path),
                "workspace": ws,
                "title": title,
            }


def all_sessions():
    return sorted([*claude_sessions(), *agy_sessions()], key=lambda s: s["mtime"])


def norm(s):
    return re.sub(r"[^a-z0-9]", "-", s.lower())


def cmd_list(args):
    needle = norm(args.workspace or "")
    for s in all_sessions():
        if needle and needle not in norm(s["workspace"]):
            continue
        when = datetime.datetime.fromtimestamp(s["mtime"]).strftime("%Y-%m-%d %H:%M")
        ws = re.sub(r'^\["?|"?\]$|file:///', "", s["workspace"])[-60:]
        print(f"{s['harness']:6} {s['id']} {when} {s['size'] // 1024:>6}K  {ws}  {s['title'][:50]}")


def claude_lines(path):
    for line in open(path, encoding="utf-8"):
        try:
            e = json.loads(line)
        except ValueError:
            continue
        content = (e.get("message") or {}).get("content")
        if e.get("type") == "user":
            if isinstance(content, str):
                yield "USER: " + trunc(content, 3000)
                continue
            for b in content or []:
                if b.get("type") == "text":
                    yield "USER: " + trunc(b["text"], 3000)
                elif b.get("type") == "tool_result":
                    r = b.get("content")
                    if not isinstance(r, str):
                        r = " ".join(x.get("text", "") for x in r or [] if isinstance(x, dict))
                    tag = "RESULT[ERR]" if b.get("is_error") else "RESULT"
                    yield f"{tag}: ({len(r)} chars) " + trunc(r, 600)
        elif e.get("type") == "assistant":
            for b in content or []:
                if b.get("type") == "text":
                    yield "AGENT: " + trunc(b["text"], 2000)
                elif b.get("type") == "tool_use":
                    yield f"TOOL {b['name']}: " + trunc(json.dumps(b["input"], ensure_ascii=False), 700)


def agy_lines(path):
    # step_payload is an undocumented protobuf; printable runs recover tool names,
    # JSON arguments, outputs and prose well enough for a retrospective.
    for idx, step_type, payload in ro(path).execute(
        "select idx, step_type, step_payload from steps order by idx"
    ):
        runs = re.findall(rb"[\x20-\x7e\x80-\xff\n\t]{8,}", payload or b"")
        text = [r.decode("utf-8", "replace") for r in runs]
        text = [t for t in text if not re.fullmatch(r'[\w\-!$"]{0,40}', t.strip())]
        yield f"[step {idx} type {step_type} {len(payload or b'')}B] " + trunc(" ¦ ".join(text), 1500)


def cmd_extract(args):
    os.makedirs(args.out, exist_ok=True)
    sessions = all_sessions()
    for prefix in args.ids:
        matches = [s for s in sessions if s["id"].startswith(prefix)]
        if len(matches) != 1:
            print(f"{prefix}: {len(matches)} matches, need exactly 1", file=sys.stderr)
            continue
        s = matches[0]
        lines = claude_lines(s["path"]) if s["harness"] == "claude" else agy_lines(s["path"])
        out = os.path.join(args.out, f"{s['harness']}-{s['id'][:8]}.txt")
        with open(out, "w", encoding="utf-8") as f:
            f.write("\n".join(lines))
        print(f"{out}  ({os.path.getsize(out) // 1024}K)")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    pl = sub.add_parser("list")
    pl.add_argument("workspace", nargs="?")
    pl.set_defaults(fn=cmd_list)
    pe = sub.add_parser("extract")
    pe.add_argument("ids", nargs="+")
    pe.add_argument("--out", required=True)
    pe.set_defaults(fn=cmd_extract)
    args = p.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
