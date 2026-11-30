import { PostgreSqlContainer } from '@testcontainers/postgresql';

export interface TestPostgres {
  /** Superuser connection string for provisioning and assertions. */
  readonly url: string;
  /** Connection string for the same database as another role. */
  urlFor(user: string, password: string): string;
  stop(): Promise<void>;
}

/** Starts a throwaway PostgreSQL 16 container (same major as local and RDS). */
export async function startPostgres(): Promise<TestPostgres> {
  const container = await new PostgreSqlContainer('postgres:16-alpine').start();
  const url = container.getConnectionUri();
  return {
    url,
    urlFor(user, password) {
      const target = new URL(url);
      target.username = encodeURIComponent(user);
      target.password = encodeURIComponent(password);
      return target.toString();
    },
    stop: async () => {
      await container.stop();
    },
  };
}
