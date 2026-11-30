// The smoke suite leaves the stack ready: the catalogue's tiling service (which the service pages
// name) and the demo vendor's organisation. It is safe to run again. Skip it with E2E_SKIP_SMOKE=1
// when it has just run.
// The smoke run takes the edition from PLATFORM_EDITION (or EDITION, else the stack's): its
// shared steps and those of the edition's products (docs/design/editions.md §7).
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export default function globalSetup() {
  if (!existsSync(new URL('../../../.local/env.json', import.meta.url))) {
    throw new Error('No .local/env.json: run `docker compose up -d` then `pnpm db:reset`.');
  }
  if (process.env.E2E_SKIP_SMOKE) return;
  execSync('pnpm smoke', {
    cwd: fileURLToPath(new URL('../../..', import.meta.url)),
    stdio: 'inherit',
  });
}
