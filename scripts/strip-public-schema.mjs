// drizzle-kit qualifies foreign keys with "public"., but service tables live in the service's own
// schema through the role's search_path (ADR-0003). Strip the qualifier from generated SQL.
// Usage: node scripts/strip-public-schema.mjs <migrations-dir>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node scripts/strip-public-schema.mjs <migrations-dir>');
  process.exit(2);
}
for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql'))) {
  const path = join(dir, file);
  const sql = readFileSync(path, 'utf8');
  const stripped = sql.replaceAll('"public".', '');
  if (stripped !== sql) {
    writeFileSync(path, stripped);
    console.info(`stripped "public". from ${file}`);
  }
}
