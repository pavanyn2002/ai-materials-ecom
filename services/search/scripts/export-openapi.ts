// Writes the Search OpenAPI document into @platform/contracts (`pnpm contracts:generate`).
import { fileURLToPath } from 'node:url';
import { exportOpenApi } from '@platform/http';
import { AppError } from '@platform/kernel';
import { buildApp, SERVICE_NAME } from '../src/app';

const target = fileURLToPath(
  new URL(`../../../packages/contracts/openapi/${SERVICE_NAME}.json`, import.meta.url),
);
const unused = async (): Promise<never> => {
  throw new AppError('SEARCH_UNAVAILABLE', 503, 'Not wired when exporting the contract.');
};
const app = await buildApp({
  auth: { authenticate: async () => null },
  search: { query: unused, rebuild: unused, photo: unused },
});
try {
  await exportOpenApi(app, target);
} finally {
  await app.close();
}
