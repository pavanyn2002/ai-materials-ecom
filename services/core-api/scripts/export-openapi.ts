// Writes core-api's OpenAPI document into @platform/contracts. Run via `pnpm contracts:generate`.
import { fileURLToPath } from 'node:url';
import { createServiceDb } from '@platform/db-kit';
import { exportOpenApi } from '@platform/http';
import { systemClock } from '@platform/kernel';
import {
  buildApp,
  createCoreCustomise,
  createCoreSettings,
  DB_SCHEMA,
  SERVICE_NAME,
} from '../src/app';
import { memoryMediaStore } from '../src/modules/media';
import { mockVerificationProvider, unavailablePayoutGateway } from '../src/modules/network';
import { unavailableMilestonePayments } from '../src/modules/payments-client';
import { mockVideoMeetings } from '../src/modules/scheduling';

const target = fileURLToPath(
  new URL(`../../../packages/contracts/openapi/${SERVICE_NAME}.json`, import.meta.url),
);
// Nothing connects: the app is built only to read its routes.
const offline = createServiceDb({
  connectionString: 'postgres://offline@127.0.0.1:9/offline',
  schema: DB_SCHEMA,
});
// Never started: no route is called.
const settings = createCoreSettings({ db: offline.db, clock: systemClock });
const app = await buildApp({
  db: offline.db,
  clock: systemClock,
  settings,
  customise: createCoreCustomise({ db: offline.db, clock: systemClock, settings }),
  auth: { authenticate: async () => null },
  addresses: async () => [],
  mediaStore: memoryMediaStore(),
  verification: mockVerificationProvider(),
  payouts: unavailablePayoutGateway(),
  milestonePayments: unavailableMilestonePayments(),
  video: mockVideoMeetings('http://localhost:3000'),
  crm: {
    dataKey: Buffer.alloc(32).toString('base64'),
    hmacKey: Buffer.alloc(32).toString('base64'),
    conversations: { get: async () => Promise.reject(new Error('offline')) },
  },
});
try {
  await exportOpenApi(app, target);
} finally {
  await app.close();
  await offline.close();
}
