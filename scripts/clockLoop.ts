import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

let stopping = false;
process.on('SIGTERM', () => { stopping = true; });
process.on('SIGINT', () => { stopping = true; });

async function run() {
  while (!stopping) {
    const started = Date.now();
    await new Promise<void>((resolve) => {
      const child = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/runLeagueClock.ts', '--all'], { stdio: 'inherit' });
      child.on('error', () => { console.error('Clock process could not start.'); resolve(); });
      child.on('exit', (code) => { if (code) console.error('Clock exited with code', code); resolve(); });
    });
    if (!stopping) await wait(Math.max(1000, 60000 - (Date.now() - started)));
  }
}
void run();
