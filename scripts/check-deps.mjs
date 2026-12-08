// Fails fast when node_modules is missing or doesn't match package-lock.json,
// e.g. after a pull that changed dependencies without `npm ci`.
// Node built-ins only: this runs exactly when dependencies may be absent.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/** @param {string} path */
function readPackages(path) {
  try {
    return JSON.parse(readFileSync(root + path, 'utf8')).packages ?? {};
  } catch {
    return undefined;
  }
}

const wanted = readPackages('package-lock.json');
// npm rewrites this "hidden lockfile" on every install, listing exactly what is in node_modules.
const installed = readPackages('node_modules/.package-lock.json');

/** @type {string[]} */
const problems = [];
if (!wanted) {
  problems.push('package-lock.json is missing or unreadable');
} else if (!installed) {
  problems.push('node_modules is missing, or was not installed by npm (no node_modules/.package-lock.json)');
} else {
  for (const [path, entry] of Object.entries(wanted)) {
    if (!path.includes('node_modules/')) continue;
    const have = installed[path];
    if (!have) {
      // Optional packages for other platforms (e.g. @esbuild/linux-x64) are never installed here.
      if (!entry.optional) problems.push(`${path} is not installed`);
    } else if (have.version !== entry.version || have.resolved !== entry.resolved) {
      problems.push(`${path} is ${have.version ?? have.resolved}, package-lock.json wants ${entry.version ?? entry.resolved}`);
    }
  }
}

if (problems.length > 0) {
  const shown = problems.slice(0, 5).map((p) => `  - ${p}`);
  if (problems.length > 5) shown.push(`  - …and ${problems.length - 5} more`);
  console.error(`Dependencies are out of date. Run \`npm ci\` first.\n${shown.join('\n')}`);
  process.exit(1);
}
