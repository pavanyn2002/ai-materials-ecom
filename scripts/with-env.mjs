// `node scripts/with-env.mjs <service> <command...>`: runs a command with that service's local
// environment from .local/env.json (written by `pnpm db:reset`). Local development only.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const [service, ...command] = process.argv.slice(2);
const file = new URL('../.local/env.json', import.meta.url);
let all;
try {
  all = JSON.parse(readFileSync(file, 'utf8'));
} catch {
  console.error('No .local/env.json yet. Run `docker compose up -d` then `pnpm db:reset`.');
  process.exit(2);
}
if (!service || !all[service] || command.length === 0) {
  console.error('usage: node scripts/with-env.mjs <service> <command...>');
  process.exit(2);
}
const child = spawn(command[0], command.slice(1), {
  env: { ...process.env, ...all[service] },
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
// On Windows the command runs under a shell, so stop the whole tree or servers outlive `pnpm dev`.
const stop = (signal) =>
  process.platform === 'win32'
    ? spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
    : child.kill(signal);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(signal));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
