// Runs after `payload migrate:create` (see package.json): Payload writes migrations with value
// imports of types and unused arguments, which the workspace's strict TypeScript and lint
// refuse. The SQL itself is left alone.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const dir = new URL('../src/migrations/', import.meta.url);
for (const name of readdirSync(dir).filter((f) => /^\d{8}_\d{6}_.+\.ts$/.test(f))) {
  const file = new URL(name, dir);
  const source = readFileSync(file, 'utf8');
  const tidy = source
    .replace(
      "import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'",
      "import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'",
    )
    .replaceAll('{ db, payload, req }', '{ db }');
  if (tidy !== source) writeFileSync(file, tidy);
}
