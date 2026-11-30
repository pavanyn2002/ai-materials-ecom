// `pnpm db:migrate --service=payments` (plan §8): one service's migrations with its local env.
import { spawnSync } from 'node:child_process';

const service = process.argv.find((arg) => arg.startsWith('--service='))?.split('=')[1];
if (!service) {
  console.error('usage: pnpm db:migrate --service=<identity|payments|comms|core-api>');
  process.exit(2);
}
const result = spawnSync(
  'node',
  ['scripts/with-env.mjs', service, 'pnpm', '--filter', `@svc/${service}`, 'db:migrate'],
  { stdio: 'inherit', shell: process.platform === 'win32' },
);
process.exit(result.status ?? 1);
