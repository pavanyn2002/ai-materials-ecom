// The smoke suite leaves the stack ready for a project: the demo vendor verified with a payout
// account, the tiling service with Bengaluru rates, and a platform quote template. It is safe to
// run again. Skip it with E2E_SKIP_SMOKE=1 when it has just run.
// The smoke run takes the edition from PLATFORM_EDITION (or EDITION, else the stack's): its
// shared steps and those of the edition's products (docs/design/editions.md §7).
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export default function globalSetup() {
  if (process.env.E2E_SKIP_SMOKE) return;
  execSync('pnpm smoke', {
    cwd: fileURLToPath(new URL('../../..', import.meta.url)),
    stdio: 'inherit',
  });
}
