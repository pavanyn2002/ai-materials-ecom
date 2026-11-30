// `pnpm start`: runs Search (the query API and the indexer). It starts whether or not OpenSearch
// is up: queries answer 503 and the indexer waits until it is (docs/design/search.md §7).
import { startTelemetry, telemetryFromEnv } from '@platform/telemetry';
import { SQSClient } from '@aws-sdk/client-sqs';
import { remoteAuthenticator, serviceTokenProvider } from '@platform/authz';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { systemClock } from '@platform/kernel';
import { createLogger } from '@platform/kernel/logger';
import { buildApp, SERVICE_NAME } from './app';
import { loadConfig } from './config';
import { openSearchReady, startIndexing } from './consumer';
import { coreApiSource } from './documents';
import { createOpenSearch } from './opensearch';
import { productVectorsFrom } from './providers';
import { createSearch } from './search';
import { coreApiAdBids } from './sponsored';
import { coreApiSettingsRead, createSearchSettings } from './settings';

const config = loadConfig();
const logger = createLogger({ service: SERVICE_NAME, level: config.LOG_LEVEL });
// editions.md §2.1: Search serves the Materials product alone; a Projects deployment does not run it.
logger.info({ platformEdition: config.PLATFORM_EDITION }, 'deployment edition');
const telemetry = startTelemetry(telemetryFromEnv(SERVICE_NAME));
const serviceToken = serviceTokenProvider({
  identityUrl: config.IDENTITY_URL,
  clientId: config.SEARCH_CLIENT_ID,
  clientSecret: config.SEARCH_CLIENT_SECRET,
});
const coreApi = createCoreApiClient({ baseUrl: config.CORE_API_URL, getToken: serviceToken });

// The AWS domain needs SigV4 (owner): pass `sign` here and in rebuild.ts (see opensearch.ts).
const opensearch = createOpenSearch({ url: config.OPENSEARCH_URL });
// The register's windows, bands and synonyms (configuration.md S3): held 30 seconds, never waited on.
const settings = createSearchSettings({
  read: coreApiSettingsRead(coreApi),
  clock: systemClock,
  onError: (err) => logger.warn({ err }, 'search settings read failed; last values kept'),
});
const search = createSearch({
  opensearch,
  alias: config.SEARCH_INDEX_ALIAS,
  source: coreApiSource(coreApi),
  clock: systemClock,
  settings,
  // Image vectors and search by photo (visual-search.md §6); off unless configured.
  vectors: productVectorsFrom(config, (err, productIds) =>
    logger.warn({ err, productIds }, 'image vectors not computed; a later event or rebuild will'),
  ),
  // Never the photo itself: the provider's error, or OpenSearch's refusal with its reasons (V1).
  onPhotoError: (err) => logger.warn({ err }, 'photo search failed'),
  // Sponsored results from core-api's live bids (sponsored-placement.md §4); off without the key.
  ads: config.ADS_CLICK_KEY
    ? {
        bids: coreApiAdBids(coreApi),
        key: config.ADS_CLICK_KEY,
        onError: (err) => logger.warn({ err }, 'sponsored results skipped'),
      }
    : undefined,
});

const app = await buildApp({
  auth: remoteAuthenticator({ identityUrl: config.IDENTITY_URL, serviceToken }),
  search,
  logger,
});

const sqs = new SQSClient({});
const indexing = startIndexing({
  client: sqs,
  queueUrl: config.SEARCH_EVENTS_QUEUE_URL,
  ready: openSearchReady(search.index, logger),
  handle: (raw) => search.indexer.handle(raw),
  onError: (err) => logger.error({ err }, 'indexing failed'),
});

const shutdown = async (signal: string) => {
  logger.info({ signal }, 'shutting down');
  await app.close();
  await indexing.stop();
  sqs.destroy();
  await telemetry.shutdown();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: '0.0.0.0', port: config.PORT });
