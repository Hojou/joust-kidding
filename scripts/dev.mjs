import { spawn, spawnSync } from 'node:child_process';

function resolveNpmSpawn(args) {
  const npmExec = process.env.npm_execpath;
  if (npmExec && /\.(c|m)?js$/i.test(npmExec)) {
    return { command: process.execPath, args: [npmExec, ...args] };
  }
  if (process.platform === 'win32') {
    const comspec = process.env.ComSpec || process.env.COMSPEC || 'cmd.exe';
    return { command: comspec, args: ['/d', '/s', '/c', 'npm', ...args] };
  }
  return { command: 'npm', args };
}

// Ensure @game/shared dist/ is built before starting server and client watchers
const sharedBuild = resolveNpmSpawn(['--workspace=@game/shared', 'run', 'build']);
const buildResult = spawnSync(sharedBuild.command, sharedBuild.args, {
  stdio: ['ignore', 'inherit', 'inherit'],
});
if (buildResult.error) {
  console.error('[dev] Failed to build @game/shared:', buildResult.error);
  process.exit(1);
}
if (buildResult.status !== 0) {
  process.exit(buildResult.status ?? 1);
}

const commands = [
  { name: 'server', args: ['--workspace=@game/server', 'run', 'dev'] },
  { name: 'client', args: ['--workspace=@game/client', 'run', 'dev'] },
];

const children = commands.map(({ name, args }) => {
  const spec = resolveNpmSpawn(args);
  const child = spawn(spec.command, spec.args, {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout?.pipe(process.stdout, { end: false });
  child.stderr?.pipe(process.stderr, { end: false });

  child.on('error', (err) => {
    console.error(`[dev:${name}] failed to start:`, err);
    shutdown(1);
  });

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    if (signal) {
      console.log(`[dev:${name}] exited via signal ${signal}`);
    } else if (code !== null && code !== 0) {
      console.error(`[dev:${name}] exited with code ${code}`);
      shutdown(code);
    }
  });

  return child;
});

let shuttingDown = false;
function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  for (const child of children) {
    if (child.pid && !child.killed && child.exitCode === null) {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
          stdio: 'ignore',
        });
      } else {
        child.kill('SIGTERM');
      }
    }
  }
  process.exit(exitCode);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
process.on('SIGHUP', () => shutdown(0));
