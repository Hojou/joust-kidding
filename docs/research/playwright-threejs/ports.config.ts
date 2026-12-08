// Spike: free ports chosen once in the runner process and handed to workers through env.
// Playwright evaluates the config in the runner and again in every worker, so a port picked with
// Math.random or get-port at module scope would differ between them. Writing it to process.env
// first means workers (spawned with the runner's env) read the same value.
import { defineConfig } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');

/** Asks the OS for a free port synchronously (config files can't await at top level in CJS transpile). */
function freePort(): string {
  const script = "const s=require('net').createServer().listen(0,()=>{console.log(s.address().port);s.close()})";
  return execFileSync(process.execPath, ['-e', script]).toString().trim();
}

process.env.E2E_SERVER_PORT ??= freePort();
process.env.E2E_CLIENT_PORT ??= freePort();
const serverPort = process.env.E2E_SERVER_PORT;
const clientPort = process.env.E2E_CLIENT_PORT;
console.log(`[config pid ${process.pid}] server ${serverPort} client ${clientPort}`);

export default defineConfig({
  testDir: '.',
  testMatch: 'ports.spec.ts',
  workers: 2,
  use: { baseURL: `http://localhost:${clientPort}` },
  webServer: [
    {
      command: 'npx tsx --conditions=@game/source src/index.ts',
      cwd: path.join(repo, 'packages/server'),
      port: Number(serverPort),
      env: { PORT: serverPort },
    },
    {
      command: `npx vite --port ${clientPort} --strictPort`,
      cwd: path.join(repo, 'packages/client'),
      url: `http://localhost:${clientPort}`,
    },
  ],
});
