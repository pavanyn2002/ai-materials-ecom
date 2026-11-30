import { createLogger } from '@platform/kernel/logger';
import { sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { assertIdentifier } from './identifiers';

export interface ServiceDbOptions {
  /** Connection string for the service's own role (`<service>_rw`). */
  connectionString: string;
  schema: string;
  maxConnections?: number;
  /**
   * Told when the server ends a connection while it sits idle in the pool (a failover, a
   * restart); the pool drops it and opens another for the next query. Defaults to a warning in
   * the log.
   */
  onIdleError?: (error: Error) => void;
}

const warnIdleError = (schema: string) => {
  const logger = createLogger({ service: schema });
  // The code and message only: pg hangs the whole client on the error.
  return (error: Error & { code?: string }) =>
    logger.warn(
      { code: error.code, reason: error.message },
      'database connection ended while idle; the pool replaces it',
    );
};

export interface ServiceDb {
  readonly db: NodePgDatabase;
  readonly pool: pg.Pool;
  close(): Promise<void>;
}

export function createServiceDb(options: ServiceDbOptions): ServiceDb {
  assertIdentifier('schema', options.schema);
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    max: options.maxConnections ?? 10,
    // Waiting longer than this for a connection is an outage, not a queue: fail the request
    // rather than hang it.
    connectionTimeoutMillis: 10_000,
    // The role's default search_path is its own schema; set it explicitly as well.
    options: `-c search_path=${options.schema}`,
  });
  // Without a listener, pg raises an idle connection's end as an uncaught 'error' event, which
  // stops the process.
  pool.on('error', options.onIdleError ?? warnIdleError(options.schema));
  return { db: drizzle({ client: pool }), pool, close: () => pool.end() };
}

export interface MigrateOptions {
  schema: string;
  /** Folder produced by drizzle-kit (SQL files plus meta/_journal.json). */
  migrationsFolder: string;
}

/**
 * Applies pending drizzle-kit migrations in one transaction, as the service role. Drizzle's own
 * migrator runs CREATE SCHEMA, which needs a database-level privilege we do not grant; this
 * runner also takes an advisory lock so two deploy tasks cannot migrate at the same time.
 * Returns the number of migrations applied.
 */
export async function migrateService(db: NodePgDatabase, options: MigrateOptions): Promise<number> {
  assertIdentifier('schema', options.schema);
  const migrations = readMigrationFiles({ migrationsFolder: options.migrationsFolder });
  const journal = sql.raw(`"${options.schema}"."__drizzle_migrations"`);

  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`${options.schema}.migrations`}))`,
    );
    await tx.execute(
      sql`create table if not exists ${journal} (id serial primary key, hash text not null, created_at bigint)`,
    );
    const { rows } = await tx.execute<{ created_at: string }>(
      sql`select created_at from ${journal} order by created_at desc limit 1`,
    );
    const lastApplied = rows[0] ? Number(rows[0].created_at) : -1;

    let applied = 0;
    for (const migration of migrations) {
      if (migration.folderMillis <= lastApplied) continue;
      for (const statement of migration.sql) {
        if (statement.includes('"public".')) {
          throw new Error(
            `Migration ${migration.folderMillis} references the public schema. Generate migrations with the service's db:generate script, which strips it (ADR-0003).`,
          );
        }
        if (statement.trim()) await tx.execute(sql.raw(statement));
      }
      await tx.execute(
        sql`insert into ${journal} (hash, created_at) values (${migration.hash}, ${migration.folderMillis})`,
      );
      applied += 1;
    }
    return applied;
  });
}
