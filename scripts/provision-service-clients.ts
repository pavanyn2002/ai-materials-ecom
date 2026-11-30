// Creates or rotates each platform service's Identity client and writes its id and secret
// straight into that service's secret, so the secret never appears in task logs (R0-11,
// infra/docs/bootstrap.md, rotate-secrets.md). Runs as the `tools` ECS task after Identity's
// migrations. The old secret stops working at once: force a deployment of the service after.
// Where a `smoke` secret exists (staging), the smoke suite's client is one more (R0-16).
// Usage: tsx scripts/provision-service-clients.ts [service ...]   (default: every client)
import { systemClock } from '../packages/kernel/src';
import { createServiceDb } from '../packages/db-kit/src';
import {
  PLATFORM_CLIENTS,
  rotateServiceClient,
  SMOKE_CLIENT,
} from '../services/identity/src/auth/service-clients';
import { mergeSecret, readSecret, secretMap, selected } from './aws-secrets';

/** Every service's secret, e.g. {"core-api": "<secret arn>"}. */
const SECRETS = secretMap('SERVICE_SECRETS');
const CLIENTS: Record<string, readonly string[]> = {
  ...PLATFORM_CLIENTS,
  ...(SECRETS.smoke ? { smoke: SMOKE_CLIENT } : {}),
};
const names = selected(Object.keys(CLIENTS));

const { DATABASE_URL } = await readSecret(SECRETS.identity ?? '');
if (!DATABASE_URL)
  throw new Error("Identity's secret has no DATABASE_URL: provision the database first");
const identity = createServiceDb({ connectionString: DATABASE_URL, schema: 'identity' });

try {
  for (const name of names) {
    const secretId = SECRETS[name];
    if (!secretId) throw new Error(`No secret for ${name}`);
    const permissions = CLIENTS[name] ?? [];
    const client = await rotateServiceClient(identity.db, { name, permissions }, systemClock);
    const prefix = name.replaceAll('-', '_').toUpperCase();
    await mergeSecret(secretId, {
      [`${prefix}_CLIENT_ID`]: client.clientId,
      [`${prefix}_CLIENT_SECRET`]: client.clientSecret,
    });
    process.stdout.write(`${name}: client ${client.clientId} written to its secret\n`);
  }
} finally {
  await identity.close();
}
