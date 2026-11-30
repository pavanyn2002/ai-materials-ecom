// `pnpm start`: runs Workers (the analytics emitter and its HTTP intake).
import { startTelemetry, telemetryFromEnv } from '@platform/telemetry';
import { resolve } from 'node:path';
import { FirehoseClient } from '@aws-sdk/client-firehose';
import { SQSClient } from '@aws-sdk/client-sqs';
import { remoteAuthenticator, serviceTokenProvider } from '@platform/authz';
import { systemClock } from '@platform/kernel';
import { createLogger } from '@platform/kernel/logger';
import { startQueueConsumer } from '@platform/outbox';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { buildApp, ingestDomainEvent, SERVICE_NAME } from './app';
import { loadConfig } from './config';
import { handleMediaMessage, s3JobStore, type MediaRecorder } from './media';
import { chromiumPdf } from './pdf';
import {
  handleSegmentationMessage,
  segmentationOn,
  segmenterFor,
  type SurfaceRecorder,
} from './segmentation';
import { firehoseSink, jsonlSink } from './sinks';

const config = loadConfig();
const logger = createLogger({ service: SERVICE_NAME, level: config.LOG_LEVEL });
logger.info({ platformEdition: config.PLATFORM_EDITION }, 'deployment edition');
const telemetry = startTelemetry(telemetryFromEnv(SERVICE_NAME));
const serviceToken = serviceTokenProvider({
  identityUrl: config.IDENTITY_URL,
  clientId: config.WORKERS_CLIENT_ID,
  clientSecret: config.WORKERS_CLIENT_SECRET,
});
// loadConfig guarantees the stream name whenever Firehose is chosen.
const sink =
  config.ANALYTICS_SINK === 'firehose'
    ? firehoseSink({ client: new FirehoseClient({}), streamName: config.FIREHOSE_STREAM ?? '' })
    : jsonlSink(resolve(process.cwd(), '../..', config.ANALYTICS_DIR));

const app = await buildApp({
  clock: systemClock,
  auth: remoteAuthenticator({ identityUrl: config.IDENTITY_URL, serviceToken }),
  sink,
  logger,
});

const sqs = new SQSClient({});
const consumer = startQueueConsumer({
  client: sqs,
  queueUrl: config.ANALYTICS_QUEUE_URL,
  onError: (err) => logger.error({ err }, 'analytics ingest failed'),
  handle: async (raw) => {
    await ingestDomainEvent(sink, raw);
  },
});

// Media jobs (docs/design/media.md §5): results go back to core-api's internal routes.
const coreApi = createCoreApiClient({ baseUrl: config.CORE_API_URL ?? '', getToken: serviceToken });
const recorded = (what: string, res: { response: Response; error?: unknown }) => {
  if (!res.response.ok)
    throw new Error(`${what}: HTTP ${res.response.status} ${JSON.stringify(res.error)}`);
};
const recorder: MediaRecorder = {
  async variantsReady(mediaId, quality) {
    recorded(
      'record variants',
      await coreApi.POST('/internal/media/{mediaId}/variants', {
        params: { path: { mediaId } },
        // The route reads the measurements itself (listing-extraction.md §6): no declared body.
        ...(quality ? { body: { quality } as never } : {}),
      }),
    );
  },
  async documentRendered(mediaId, sha256) {
    recorded(
      'record rendered document',
      await coreApi.POST('/internal/documents/{mediaId}/rendered', {
        params: { path: { mediaId } },
        body: { sha256 },
      }),
    );
  },
};
// Surface finding on room photos (own-photo-visualiser.md §5); a room deleted meanwhile is done.
const surfaces: SurfaceRecorder = {
  async surfacesFound(roomId, found) {
    const res = await coreApi.POST('/internal/rooms/{roomId}/surfaces', {
      params: { path: { roomId } },
      body: { surfaces: found },
    });
    if (res.response.status === 404) return;
    recorded('record found surfaces', res);
  },
};
const segmenter = segmenterFor(config.SEGMENTATION_PROVIDER);
const segmenting = segmentationOn(config.PLATFORM_EDITION);
if (!segmenting) logger.info('room segmentation not started: not part of this edition');
const pdf = chromiumPdf();
const mediaStore = s3JobStore(config.MEDIA_BUCKET ?? '');
const mediaConsumer = startQueueConsumer({
  client: sqs,
  queueUrl: config.MEDIA_QUEUE_URL,
  onError: (err) => logger.error({ err }, 'media job failed'),
  handle: async (raw) => {
    if (
      segmenting &&
      (await handleSegmentationMessage({ store: mediaStore, segmenter, recorder: surfaces }, raw))
    ) {
      return;
    }
    await handleMediaMessage({ store: mediaStore, recorder, htmlToPdf: pdf.htmlToPdf }, raw);
  },
});

const shutdown = async (signal: string) => {
  logger.info({ signal }, 'shutting down');
  await app.close();
  await consumer.stop();
  await mediaConsumer.stop();
  await pdf.close();
  sqs.destroy();
  await telemetry.shutdown();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: '0.0.0.0', port: config.PORT });
