// The local stack's settings for scripts (R0-14): host ports from the root .env (gitignored), which
// docker compose also reads, the usual ports otherwise; and the Postgres superuser URL, which
// scripts that write to the database accept only for a local host.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

const dotenv: Record<string, string> = existsSync(`${ROOT}/.env`)
  ? Object.fromEntries(
      readFileSync(`${ROOT}/.env`, 'utf8')
        .split(/\r?\n/)
        .filter((line) => /^[A-Z][A-Z0-9_]*=/.test(line))
        .map((line) => [
          line.slice(0, line.indexOf('=')),
          line.slice(line.indexOf('=') + 1).trim(),
        ]),
    )
  : {};

/** A value from the root .env, if it sets one. */
export const setting = (name: string): string | undefined => dotenv[name];

export const port = (name: string, fallback: number): number =>
  Number(process.env[name] ?? dotenv[name] ?? fallback);

/** The local Postgres as its superuser; exits when ADMIN_DATABASE_URL names another host. */
export function localAdminUrl(script: string): string {
  const url =
    process.env.ADMIN_DATABASE_URL ??
    `postgres://postgres:postgres@localhost:${port('POSTGRES_PORT', 5432)}/app`;
  const { hostname } = new URL(url);
  if (!['localhost', '127.0.0.1'].includes(hostname)) {
    process.stderr.write(`${script} only runs against a local database, not ${hostname}.\n`);
    process.exit(2);
  }
  return url;
}
