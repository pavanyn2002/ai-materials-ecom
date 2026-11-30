// Writes this service's OpenAPI document into @platform/contracts, where clients are generated
// from it. Run via `pnpm contracts:generate` at the repo root.
import { fileURLToPath } from 'node:url';
import { exportOpenApi } from '@platform/http';
import { buildApp, SERVICE_NAME } from '../src/app';
import { offlineDeps } from '../src/offline';

const target = fileURLToPath(
  new URL(`../../../packages/contracts/openapi/${SERVICE_NAME}.json`, import.meta.url),
);
const offline = await offlineDeps();
const app = await buildApp(offline.deps);
try {
  await exportOpenApi(app, target);
} finally {
  await app.close();
  await offline.close();
}
