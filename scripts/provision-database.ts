// Creates each service's database role and schema in AWS, or rotates its password when run again
// (R0-11, infra/docs/bootstrap.md, rotate-secrets.md). Runs as the one-off `tools` ECS task, the
// only task allowed to read the master secret. Per service it:
//   1. sets a fresh random password on <schema>_rw (db-kit's provisionService),
//   2. writes {username, password} to <env>/db/<schema>_rw, which RDS Proxy authenticates with,
//   3. merges DATABASE_URL (through the proxy, TLS verified) into the service's own secret.
// Services pick the new URL up on their next deployment: force one after a rotation.
// Usage: tsx scripts/provision-database.ts [service ...]   (default: every service with a database)
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { provisionService, roleFor } from '../packages/db-kit/src/provision';
import { mergeSecret, readSecret, required, secretMap, selected, writeSecret } from './aws-secrets';

const ENV_NAME = required('ENV_NAME');
const PROXY = required('DB_PROXY_ENDPOINT');
const MASTER_SECRET = required('DB_MASTER_SECRET_ARN');
/** Services with a database, e.g. {"core-api": "<secret arn>"}; the schema is the name with `_`. */
const SERVICE_SECRETS = secretMap('DB_SERVICE_SECRETS');
const DATABASE = process.env.DB_NAME ?? 'app';
// shortcut: plain connections only for a local database, used to check this script against
// LocalStack; every AWS connection verifies the proxy's certificate.
const LOCAL = /^(localhost|127\.0\.0\.1)(:|$)/.test(PROXY);
const [HOST, PORT = '5432'] = PROXY.split(':') as [string, string?];

const databaseUrl = (role: string, password: string): string =>
  `postgres://${role}:${encodeURIComponent(password)}@${HOST}:${PORT}/${DATABASE}` +
  (LOCAL ? '' : '?sslmode=verify-full');

const services = selected(Object.keys(SERVICE_SECRETS));
const master = await readSecret(MASTER_SECRET);
if (!master.username || !master.password) throw new Error('The master secret has no credentials');
const admin = new pg.Pool({
  host: HOST,
  port: Number(PORT),
  database: DATABASE,
  user: master.username,
  password: master.password,
  ssl: LOCAL ? false : { rejectUnauthorized: true },
  max: 1,
});

try {
  for (const service of services) {
    const role = roleFor(service.replaceAll('-', '_'));
    const password = randomBytes(24).toString('base64url');
    await provisionService(admin, { service: service.replaceAll('-', '_'), password });
    await writeSecret(`${ENV_NAME}/db/${role}`, { username: role, password });
    await mergeSecret(SERVICE_SECRETS[service] ?? '', {
      DATABASE_URL: databaseUrl(role, password),
    });
    process.stdout.write(`${service}: role ${role} ready, credentials written\n`);
  }
} finally {
  await admin.end();
}
