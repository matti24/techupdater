import { spawn } from 'node:child_process';

// Runs API server (with --watch) and Vite dev server side by side; works on Windows and Unix.
const win = process.platform === 'win32';
const procs = [
  spawn(process.execPath, ['--watch', '--env-file-if-exists=.env', 'server/index.ts'], { stdio: 'inherit' }),
  spawn(win ? 'npx.cmd' : 'npx', ['vite', '--config', 'web/vite.config.ts'], { stdio: 'inherit', shell: win }),
];
const stop = () => {
  for (const p of procs) p.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const p of procs) p.on('exit', (code) => code && stop());
