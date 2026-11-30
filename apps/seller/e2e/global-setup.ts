// The local stack must have been reset with Seller Hub's environment (`pnpm db:reset` writes it to
// .local/env.json); say so plainly rather than failing on the first page.
import { existsSync, readFileSync } from 'node:fs';

export default function globalSetup() {
  const file = new URL('../../../.local/env.json', import.meta.url);
  if (!existsSync(file)) {
    throw new Error('No .local/env.json: run `docker compose up -d` then `pnpm db:reset`.');
  }
  const env = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  if (!env['seller']) {
    throw new Error('.local/env.json has no seller entry: run `pnpm db:reset` again.');
  }
}
