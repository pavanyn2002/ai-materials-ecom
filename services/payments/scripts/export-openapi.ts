// Writes the Payments OpenAPI document into @platform/contracts (`pnpm contracts:generate`).
import { fileURLToPath } from 'node:url';
import { createServiceDb } from '@platform/db-kit';
import { exportOpenApi } from '@platform/http';
import { systemClock } from '@platform/kernel';
import { buildApp, SERVICE_NAME } from '../src/app';
import { unavailableSettings } from '../src/settings';
import { MockProvider } from '../src/providers/mock';

const target = fileURLToPath(
  new URL(`../../../packages/contracts/openapi/${SERVICE_NAME}.json`, import.meta.url),
);
// Nothing connects: the app is built only to read its routes.
const offline = createServiceDb({
  connectionString: 'postgres://offline@127.0.0.1:9/offline',
  schema: 'payments',
});
const app = await buildApp({
  db: offline.db,
  clock: systemClock,
  auth: { authenticate: async () => null },
  provider: new MockProvider('offline-export-only-secret'),
  settings: unavailableSettings,
  keys: {
    dataKey: Buffer.alloc(32).toString('base64'),
    hmacKey: Buffer.alloc(32).toString('base64'),
  },
});
try {
  await exportOpenApi(app, target);
} finally {
  await app.close();
  await offline.close();
}
