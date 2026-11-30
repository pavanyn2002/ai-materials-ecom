// pnpm service-client:create --name payments --permissions sessions:introspect,ledger:entry:create
// Prints the client id and secret once. Store the secret in the calling service's secrets.
import { createServiceDb } from '@platform/db-kit';
import { systemClock } from '@platform/kernel';
import { SERVICE_NAME } from './app';
import { createServiceClientRecord } from './auth/service-clients';
import { loadConfig } from './config';

const arg = (flag: string) => {
  const index = process.argv.indexOf(flag);
  return index > -1 ? process.argv[index + 1] : undefined;
};
const name = arg('--name');
const permissions = (arg('--permissions') ?? '').split(',').filter(Boolean);
if (!name || permissions.length === 0) {
  process.stderr.write('usage: pnpm service-client:create --name <name> --permissions <a,b,...>\n');
  process.exit(2);
}

const config = loadConfig();
const service = createServiceDb({ connectionString: config.DATABASE_URL, schema: SERVICE_NAME });
try {
  const created = await createServiceClientRecord(service.db, { name, permissions }, systemClock);
  process.stdout.write(`${JSON.stringify(created)}\n`);
} finally {
  await service.close();
}
