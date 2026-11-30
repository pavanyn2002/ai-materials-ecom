// `pnpm --filter @svc/search rebuild`: builds a new product index from core-api's export, swaps
// it in behind the alias and deletes the old one (docs/design/search.md S3). Safe while the
// service runs: the indexer writes to the new index too until the swap.
import { serviceTokenProvider } from '@platform/authz';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { systemClock } from '@platform/kernel';
import { loadConfig } from './config';
import { coreApiSource } from './documents';
import { createOpenSearch } from './opensearch';
import { productVectorsFrom } from './providers';
import { createSearch } from './search';
import { coreApiSettingsRead, createSearchSettings } from './settings';

const config = loadConfig();
const serviceToken = serviceTokenProvider({
  identityUrl: config.IDENTITY_URL,
  clientId: config.SEARCH_CLIENT_ID,
  clientSecret: config.SEARCH_CLIENT_SECRET,
});
const coreApi = createCoreApiClient({ baseUrl: config.CORE_API_URL, getToken: serviceToken });
const search = createSearch({
  // The AWS domain needs SigV4 (owner): pass `sign` here too (see opensearch.ts).
  opensearch: createOpenSearch({ url: config.OPENSEARCH_URL }),
  alias: config.SEARCH_INDEX_ALIAS,
  source: coreApiSource(coreApi),
  clock: systemClock,
  // The new index takes the register's synonyms (configuration.md S3), read afresh; when core-api
  // cannot answer, the rebuild stops before changing anything and exits 1 (below).
  settings: createSearchSettings({ read: coreApiSettingsRead(coreApi), clock: systemClock }),
  // Every product's image vector is computed afresh (visual-search.md §5); failures are listed.
  vectors: productVectorsFrom(config, (error, productIds) =>
    process.stderr.write(`No image vector for ${productIds.join(', ')}: ${String(error)}\n`),
  ),
});

try {
  const result = await search.rebuild();
  const removed = result.removedIndexes.join(', ') || 'none';
  process.stdout.write(
    `Rebuilt ${config.SEARCH_INDEX_ALIAS}: ${result.documents} products in ${result.index}; removed ${removed}.\n`,
  );
} catch (error) {
  process.stderr.write(`Rebuild failed: ${(error as Error).message}\n`);
  process.exit(1);
}
