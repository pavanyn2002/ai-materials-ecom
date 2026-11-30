// pnpm db:generate --name <change> [--custom]  (run inside a service folder; --custom makes an
// empty migration for hand-written SQL such as triggers)
// Runs drizzle-kit generate, strips its "public". qualifier (ADR-0003, ADR-0004), then formats the
// snapshot and journal it wrote, as `pnpm lint` checks them.
import { execSync } from 'node:child_process';

const index = process.argv.indexOf('--name');
const name = index > -1 ? process.argv[index + 1] : undefined;
if (!name || !/^[a-z0-9_]+$/.test(name)) {
  console.error('usage: pnpm db:generate --name <lowercase_change_name>');
  process.exit(2);
}
const custom = process.argv.includes('--custom') ? ' --custom' : '';
execSync(`pnpm exec drizzle-kit generate --name ${name}${custom}`, { stdio: 'inherit' });
execSync('node ../../scripts/strip-public-schema.mjs migrations', { stdio: 'inherit' });
execSync('pnpm exec prettier --write --log-level warn migrations/meta', { stdio: 'inherit' });
