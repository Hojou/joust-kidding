// Typechecks every package in packages/ in parallel and prints each distinct error once.
// client and server check shared from source (`@game/source`), so running tsc per package
// would print every error in shared once per package.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { uniqueDiagnostics } from './diagnostics.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
// typescript's `exports` hides bin/, so locate it from package.json.
const tsc = createRequire(import.meta.url).resolve('typescript/package.json').replace(/package\.json$/, 'bin/tsc');

const projects = readdirSync(root + 'packages')
  .filter((name) => existsSync(`${root}packages/${name}/tsconfig.json`))
  .map((name) => `packages/${name}`);

/**
 * Runs tsc from the repo root, so every package prints the same path for a file.
 * @param {string} project
 * @returns {Promise<{ code: number | null, output: string }>}
 */
function check(project) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [tsc, '-p', project, '--pretty', 'false'], { cwd: root });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => (output += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk) => (output += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output }));
  });
}

const results = await Promise.all(projects.map(async (project) => ({ project, ...(await check(project)) })));
const diagnostics = uniqueDiagnostics(results.map((r) => r.output));
for (const diagnostic of diagnostics) console.log(diagnostic);

const failed = results.filter((r) => r.code !== 0).map((r) => r.project);
if (failed.length > 0) {
  const count = diagnostics.length === 1 ? '1 error' : `${diagnostics.length} errors`;
  console.error(`\nTypecheck failed in ${failed.join(', ')}: ${count}, each listed once.`);
  process.exit(1);
}
