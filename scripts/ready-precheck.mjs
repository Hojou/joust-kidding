// Picks the oldest issue an agent may start on by itself, for the Orca automation
// "Pick up ready-for-agent issues". Exits 0 when there is one and 1 when there isn't.
// The automation runs the copy in the main clone, so a change is live once it is
// merged and pulled.
//
//   node scripts/ready-precheck.mjs [--json] [--max-open-prs <n>]
import { execFileSync } from 'node:child_process';

const REPO = 'Hojou/joust-kidding';
const READY_LABEL = 'ready-for-agent';
const CLAIM_LABEL = 'agent:in-progress';
const BLOCKED_LABELS = new Set([
  CLAIM_LABEL,
  'needs-triage',
  'needs-info',
  'ready-for-human',
  'wontfix',
]);
const DEFAULT_MAX_OPEN_PRS = 2;

function parseArgs(argv) {
  let json = false;
  let maxOpenPrsRaw = process.env.MAX_OPEN_PRS;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      json = true;
    } else if (arg === '--max-open-prs') {
      i += 1;
      if (i >= argv.length) {
        throw new Error('Missing value for --max-open-prs');
      }
      maxOpenPrsRaw = argv[i];
    } else if (arg.startsWith('--max-open-prs=')) {
      maxOpenPrsRaw = arg.slice('--max-open-prs='.length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  let maxOpenPrs = DEFAULT_MAX_OPEN_PRS;
  if (maxOpenPrsRaw !== undefined && maxOpenPrsRaw !== '') {
    const parsed = Number(maxOpenPrsRaw);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new Error(`Invalid max open PRs value: ${maxOpenPrsRaw}`);
    }
    maxOpenPrs = parsed;
  }

  return { json, maxOpenPrs };
}

function runGh(args) {
  return execFileSync('gh', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function runGhJson(args) {
  const output = runGh(args);
  return output === '' ? [] : JSON.parse(output);
}

function collectLinkedIssues(openPrs) {
  const linked = new Set();
  const keywordRegex = /(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi;
  const titleParenRegex = /\(#(\d+)\)/g;
  const branchRegex = /(?:^|\/)(\d+)-/;

  for (const pr of openPrs) {
    for (const ref of pr.closingIssuesReferences ?? []) {
      if (typeof ref?.number === 'number') {
        linked.add(ref.number);
      }
    }

    for (const text of [pr.body ?? '', pr.title ?? '']) {
      for (const match of text.matchAll(keywordRegex)) {
        linked.add(Number(match[1]));
      }
    }

    for (const match of (pr.title ?? '').matchAll(titleParenRegex)) {
      linked.add(Number(match[1]));
    }

    const branchMatch = (pr.headRefName ?? '').match(branchRegex);
    if (branchMatch) {
      linked.add(Number(branchMatch[1]));
    }
  }

  return linked;
}

function getNativeOpenBlockerCount(issueNumber) {
  const raw = runGh([
    'api',
    `repos/${REPO}/issues/${issueNumber}`,
    '--jq',
    '.issue_dependencies_summary.blocked_by',
  ]);
  if (raw === '' || raw === 'null') {
    return 0;
  }
  const count = Number(raw);
  if (!Number.isFinite(count)) {
    throw new Error(`Unexpected blocked_by count for #${issueNumber}: ${raw}`);
  }
  return count;
}

function getOpenBodyBlockers(body, stateCache) {
  const lineMatch = (body ?? '').match(/^Blocked by:\s*(.+)$/im);
  if (!lineMatch) {
    return [];
  }

  const openBlockers = [];
  for (const match of lineMatch[1].matchAll(/#(\d+)/g)) {
    const blockerNumber = Number(match[1]);
    let state = stateCache.get(blockerNumber);
    if (state === undefined) {
      state = runGh([
        'api',
        `repos/${REPO}/issues/${blockerNumber}`,
        '--jq',
        '.state',
      ]).toUpperCase();
      stateCache.set(blockerNumber, state);
    }
    if (state === 'OPEN') {
      openBlockers.push(blockerNumber);
    }
  }

  return openBlockers;
}

function formatResult(result, asJson) {
  if (asJson) {
    return JSON.stringify(result, null, 2);
  }
  return result.reason;
}

function main() {
  const { json, maxOpenPrs } = parseArgs(process.argv.slice(2));

  const openPrs = runGhJson([
    'pr',
    'list',
    '--repo',
    REPO,
    '--state',
    'open',
    '--limit',
    '50',
    '--json',
    'number,title,headRefName,body,closingIssuesReferences',
  ]);

  const openPrCount = openPrs.length;
  if (openPrCount >= maxOpenPrs) {
    const result = {
      ready: false,
      reason: `Skip: ${openPrCount} open PR(s) reached WIP cap (${maxOpenPrs})`,
      openPrCount,
      maxOpenPrs,
      eligible: null,
      skipped: [],
    };
    console.log(formatResult(result, json));
    process.exit(1);
  }

  const linkedIssues = collectLinkedIssues(openPrs);

  const issues = runGhJson([
    'issue',
    'list',
    '--repo',
    REPO,
    '--state',
    'open',
    '--label',
    READY_LABEL,
    '--limit',
    '50',
    '--json',
    'number,title,body,labels,assignees',
  ]);

  issues.sort((a, b) => a.number - b.number);

  const skipped = [];
  const blockerStateCache = new Map();
  let selected = null;

  for (const issue of issues) {
    const labelNames = (issue.labels ?? []).map((label) => label.name);
    const blockingLabels = labelNames.filter(
      (name) => BLOCKED_LABELS.has(name) || name.startsWith('wayfinder:'),
    );
    if (blockingLabels.length > 0) {
      skipped.push({
        number: issue.number,
        title: issue.title,
        reason: `blocked label(s): ${blockingLabels.join(', ')}`,
      });
      continue;
    }

    if ((issue.assignees ?? []).length > 0) {
      skipped.push({
        number: issue.number,
        title: issue.title,
        reason: `already assigned to ${issue.assignees.map((a) => a.login).join(', ')}`,
      });
      continue;
    }

    if (linkedIssues.has(issue.number)) {
      skipped.push({
        number: issue.number,
        title: issue.title,
        reason: 'already referenced by an open PR',
      });
      continue;
    }

    const nativeBlockers = getNativeOpenBlockerCount(issue.number);
    if (nativeBlockers > 0) {
      skipped.push({
        number: issue.number,
        title: issue.title,
        reason: `has ${nativeBlockers} open native blocker(s)`,
      });
      continue;
    }

    const bodyBlockers = getOpenBodyBlockers(issue.body, blockerStateCache);
    if (bodyBlockers.length > 0) {
      skipped.push({
        number: issue.number,
        title: issue.title,
        reason: `blocked by open issue(s) ${bodyBlockers.map((n) => `#${n}`).join(', ')}`,
      });
      continue;
    }

    selected = {
      number: issue.number,
      title: issue.title,
    };
    break;
  }

  if (selected) {
    const result = {
      ready: true,
      reason: `Ready: #${selected.number} ${selected.title}`,
      openPrCount,
      maxOpenPrs,
      eligible: selected,
      skipped,
    };
    console.log(formatResult(result, json));
    process.exit(0);
  }

  const result = {
    ready: false,
    reason: `Skip: no eligible ${READY_LABEL} issues (checked ${issues.length})`,
    openPrCount,
    maxOpenPrs,
    eligible: null,
    skipped,
  };
  console.log(formatResult(result, json));
  process.exit(1);
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  const stderr =
    error instanceof Error && 'stderr' in error && typeof error.stderr === 'string'
      ? `\n${error.stderr.trim()}`
      : '';
  console.error(`Precheck failed: ${message}${stderr}`);
  process.exit(1);
}
