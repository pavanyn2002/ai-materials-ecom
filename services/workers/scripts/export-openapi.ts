// Writes the Workers OpenAPI document into @platform/contracts (`pnpm contracts:generate`).
import { fileURLToPath } from 'node:url';
import { exportOpenApi } from '@platform/http';
import { systemClock } from '@platform/kernel';
import { buildApp, SERVICE_NAME } from '../src/app';

const target = fileURLToPath(
  new URL(`../../../packages/contracts/openapi/${SERVICE_NAME}.json`, import.meta.url),
);
const app = await buildApp({
  clock: systemClock,
  auth: { authenticate: async () => null },
  sink: { write: async () => undefined },
});
try {
  await exportOpenApi(app, target);
} finally {
  await app.close();
}
