// Workers booted as `pnpm start` boots it (server.ts): the environment to buildApp and the HTTP
// intake, the analytics consumer writing a domain event to the lake, the media consumer making a
// photo's variants, a room photo's surfaces and (where Chromium exists) a PDF, each recorded at
// core-api with the service's own token, and a clean shutdown on SIGTERM. The queue and the object
// store are the local stack's own images (docker-compose.yml), started here with Testcontainers;
// Identity and core-api are a small fake that records what workers sends.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  CreateQueueCommand,
  GetQueueAttributesCommand,
  SendMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** The same images as docker-compose.yml's `elasticmq` and `localstack` services. */
const ELASTICMQ_IMAGE = 'softwaremill/elasticmq-native:1.6.11';
const LOCALSTACK_IMAGE = 'localstack/localstack:4.9';
const BUCKET = 'brand-media';
const SERVICE_TOKEN = 'svc-token-workers';
const CREDENTIALS = { accessKeyId: 'test', secretAccessKey: 'test' };
const REGION = 'ap-south-1';

const PHOTO_ID = 'med_01M4T00000000000000000B00T';
const PHOTO_KEY = `private/site_photo/2026/10/${PHOTO_ID}`;
const ROOM_ID = 'orm_01M4T00000000000000000B00T';
const ROOM_PHOTO_ID = 'med_01M4T00000000000000000RM1A';
const ROOM_PHOTO_KEY = `private/room_photo/2026/10/${ROOM_PHOTO_ID}.medium.webp`;
const GONE_ROOM_ID = 'orm_01M4T00000000000000000G0NE';
const DOC_ID = 'med_01M4T000000000000000000D0C';
const DOC_KEY = `private/generated_pdf/2026/10/${DOC_ID}`;

const hasChromium = (() => {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();

let sent = 0;
const envelope = (type: string, data: Record<string, unknown>) => ({
  id: `evt_01M4TB00T${String((sent += 1)).padStart(17, '0')}`,
  type,
  occurredAt: '2026-10-29T06:00:00.000Z',
  producer: 'core-api',
  data,
});

interface Recorded {
  method: string;
  path: string;
  authorization: string | undefined;
  body: unknown;
}

/** Identity's service-token route and core-api's internal media routes, recording each call. */
function fakePlatform(): { server: Server; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const read = async (req: IncomingMessage) => {
    let text = '';
    for await (const chunk of req) text += String(chunk);
    return text ? (JSON.parse(text) as unknown) : undefined;
  };
  const server = createServer(async (req, res) => {
    const body = await read(req);
    const path = req.url ?? '';
    calls.push({ method: req.method ?? '', path, authorization: req.headers.authorization, body });
    res.setHeader('content-type', 'application/json');
    if (path === '/internal/service-token') {
      res.end(JSON.stringify({ accessToken: SERVICE_TOKEN, tokenType: 'Bearer', expiresIn: 900 }));
      return;
    }
    if (path === `/internal/rooms/${GONE_ROOM_ID}/surfaces`) {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'No such room.' } }));
      return;
    }
    if (/^\/internal\/(media|documents|rooms)\//.test(path)) {
      res.end('{}');
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
  return { server, calls };
}

const listen = (server: Server) =>
  new Promise<number>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)),
  );

async function freePort(): Promise<number> {
  const probe = createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/** Polls until `check` returns a value, or fails after `ms`. */
async function eventually<T>(what: string, check: () => Promise<T | undefined>, ms = 60_000) {
  const until = Date.now() + ms;
  for (;;) {
    const value = await check().catch(() => undefined);
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function startElasticMq(): Promise<StartedTestContainer> {
  return new GenericContainer(ELASTICMQ_IMAGE)
    .withExposedPorts(9324)
    .withWaitStrategy(Wait.forListeningPorts())
    .withStartupTimeout(120_000)
    .start();
}

async function startLocalStack(): Promise<StartedTestContainer> {
  return new GenericContainer(LOCALSTACK_IMAGE)
    .withEnvironment({ SERVICES: 's3' })
    .withExposedPorts(4566)
    .withWaitStrategy(
      Wait.forHttp('/_localstack/health', 4566).forResponsePredicate((body) =>
        /"s3": "(available|running)"/.test(body),
      ),
    )
    .withStartupTimeout(240_000)
    .start();
}

const endpointOf = (container: StartedTestContainer, port: number) =>
  `http://${container.getHost()}:${container.getMappedPort(port)}`;

describe('workers server (pnpm start)', () => {
  let elasticmq: StartedTestContainer;
  let localstack: StartedTestContainer;
  let platform: ReturnType<typeof fakePlatform>;
  let sqs: SQSClient;
  let s3: S3Client;
  let analyticsDir: string;
  let analyticsQueue: string;
  let mediaQueue: string;
  let workersUrl: string;
  let sigterm: (() => void) | undefined;
  const added: { signal: NodeJS.Signals; listener: (...args: unknown[]) => void }[] = [];
  const savedEnv = { ...process.env };
  let exited: Promise<number | string | null | undefined>;

  beforeAll(async () => {
    [elasticmq, localstack] = await Promise.all([startElasticMq(), startLocalStack()]);
    const sqsEndpoint = endpointOf(elasticmq, 9324);
    const s3Endpoint = endpointOf(localstack, 4566);
    sqs = new SQSClient({ endpoint: sqsEndpoint, region: REGION, credentials: CREDENTIALS });
    s3 = new S3Client({
      endpoint: s3Endpoint,
      region: REGION,
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      credentials: CREDENTIALS,
    });
    // ElasticMQ names its own host in a queue's URL: keep the path, reach it at the mapped port.
    const queue = async (name: string) => {
      const made = await sqs.send(new CreateQueueCommand({ QueueName: name }));
      return new URL(new URL(made.QueueUrl ?? '').pathname, sqsEndpoint).toString();
    };
    analyticsQueue = await queue('analytics-events');
    mediaQueue = await queue('media-jobs');
    await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));

    platform = fakePlatform();
    const platformUrl = `http://127.0.0.1:${await listen(platform.server)}`;
    analyticsDir = mkdtempSync(join(tmpdir(), 'workers-boot-'));
    const port = await freePort();
    workersUrl = `http://127.0.0.1:${port}`;

    for (const name of ['OTEL_EXPORTER_OTLP_ENDPOINT', 'SENTRY_DSN', 'FIREHOSE_STREAM']) {
      delete process.env[name];
    }
    Object.assign(process.env, {
      NODE_ENV: 'test',
      PORT: String(port),
      LOG_LEVEL: 'silent',
      IDENTITY_URL: platformUrl,
      WORKERS_CLIENT_ID: 'workers',
      WORKERS_CLIENT_SECRET: 'workers-client-secret-for-tests',
      ANALYTICS_SINK: 'jsonl',
      // Absolute, so server.ts's resolve() from the repository root keeps it.
      ANALYTICS_DIR: analyticsDir,
      ANALYTICS_QUEUE_URL: analyticsQueue,
      MEDIA_QUEUE_URL: mediaQueue,
      MEDIA_BUCKET: BUCKET,
      CORE_API_URL: platformUrl,
      // Combined, as before editions (E4), whatever the tree's default: room segmentation is on.
      PLATFORM_EDITION: 'combined',
      SEGMENTATION_PROVIDER: 'mock',
      AWS_REGION: REGION,
      AWS_ACCESS_KEY_ID: CREDENTIALS.accessKeyId,
      AWS_SECRET_ACCESS_KEY: CREDENTIALS.secretAccessKey,
      AWS_ENDPOINT_URL_SQS: sqsEndpoint,
      AWS_ENDPOINT_URL_S3: s3Endpoint,
    });

    // server.ts ends the process once shut down: here that only resolves `exited`.
    let resolveExit: (code: number | string | null | undefined) => void = () => undefined;
    exited = new Promise((resolve) => (resolveExit = resolve));
    vi.spyOn(process, 'exit').mockImplementation(((code?: number | string | null) => {
      resolveExit(code);
    }) as typeof process.exit);

    const before = new Map(
      (['SIGTERM', 'SIGINT'] as const).map((s) => [s, new Set(process.listeners(s))]),
    );
    await import('../src/server');
    for (const signal of ['SIGTERM', 'SIGINT'] as const) {
      for (const listener of process.listeners(signal)) {
        if (!before.get(signal)?.has(listener)) {
          added.push({ signal, listener: listener as (...args: unknown[]) => void });
          if (signal === 'SIGTERM') sigterm = listener as () => void;
        }
      }
    }
  }, 300_000);

  afterAll(async () => {
    for (const { signal, listener } of added) process.removeListener(signal, listener);
    vi.restoreAllMocks();
    process.env = savedEnv;
    platform?.server.close();
    sqs?.destroy();
    s3?.destroy();
    if (analyticsDir) rmSync(analyticsDir, { recursive: true, force: true });
    await Promise.all([elasticmq?.stop(), localstack?.stop()]);
  }, 120_000);

  const send = (queueUrl: string, message: unknown) =>
    sqs.send(new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: JSON.stringify(message) }));

  const callTo = (path: string) =>
    eventually(path, async () => platform.calls.find((call) => call.path === path));

  it('listens on the configured port and refuses a caller without a session', async () => {
    const health = await fetch(`${workersUrl}/v1/health`);
    expect(health.status).toBe(200);
    const anonymous = await fetch(`${workersUrl}/v1/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ events: [{ event: 'page_viewed', props: {} }] }),
    });
    expect(anonymous.status).toBe(401);
  });

  it('writes a domain event from the analytics queue to the lake', async () => {
    const signIn = envelope('identity.session.created.v1', {
      sessionId: 'ses_boot',
      userId: 'usr_boot',
      kind: 'staff',
    });
    await send(analyticsQueue, signIn);
    const file = join(analyticsDir, 'events', 'dt=2026-10-29', 'events.jsonl');
    const written = await eventually('the analytics line', async () =>
      existsSync(file) ? readFileSync(file, 'utf8') : undefined,
    );
    expect(JSON.parse(written.trim())).toMatchObject({
      id: signIn.id,
      event: 'staff_signed_in',
      actor: { type: 'staff', id: 'usr_boot' },
    });
  });

  it('makes a photo’s variants in the bucket and records them at core-api', async () => {
    const photo = await sharp({
      create: { width: 1600, height: 1200, channels: 3, background: { r: 200, g: 120, b: 40 } },
    })
      .jpeg()
      .toBuffer();
    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: PHOTO_KEY,
        Body: photo,
        ContentType: 'image/jpeg',
      }),
    );
    const variantKeys = { thumb: `${PHOTO_KEY}.thumb.webp`, medium: `${PHOTO_KEY}.medium.webp` };
    await send(
      mediaQueue,
      envelope('media.object.uploaded.v1', {
        mediaId: PHOTO_ID,
        purpose: 'site_photo',
        contentType: 'image/jpeg',
        storageKey: PHOTO_KEY,
        variantKeys,
      }),
    );

    const recorded = await callTo(`/internal/media/${PHOTO_ID}/variants`);
    expect(recorded.method).toBe('POST');
    expect(recorded.authorization).toBe(`Bearer ${SERVICE_TOKEN}`);
    expect(recorded.body).toMatchObject({ quality: { width: 1600, height: 1200 } });
    for (const key of Object.values(variantKeys)) {
      const head = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
      expect(head.ContentType).toBe('image/webp');
    }
    // The service token came from Identity once, with workers' own client.
    const tokens = platform.calls.filter((call) => call.path === '/internal/service-token');
    expect(tokens[0]?.body).toEqual({
      clientId: 'workers',
      clientSecret: 'workers-client-secret-for-tests',
    });
  });

  it('records a room photo’s surfaces, and a room deleted meanwhile is done', async () => {
    const room = await sharp({
      create: { width: 640, height: 480, channels: 3, background: { r: 230, g: 230, b: 225 } },
    })
      .webp()
      .toBuffer();
    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: ROOM_PHOTO_KEY,
        Body: room,
        ContentType: 'image/webp',
      }),
    );
    for (const roomId of [ROOM_ID, GONE_ROOM_ID]) {
      await send(
        mediaQueue,
        envelope('media.segmentation.requested.v1', {
          roomId,
          mediaId: ROOM_PHOTO_ID,
          imageKey: ROOM_PHOTO_KEY,
        }),
      );
    }
    const found = await callTo(`/internal/rooms/${ROOM_ID}/surfaces`);
    expect(found.authorization).toBe(`Bearer ${SERVICE_TOKEN}`);
    expect(found.body).toMatchObject({ surfaces: expect.any(Array) });
    await callTo(`/internal/rooms/${GONE_ROOM_ID}/surfaces`);
    // The 404 is not a failure: the message leaves the queue rather than going round again.
    await eventually('the media queue to empty', async () => {
      const { Attributes } = await sqs.send(
        new GetQueueAttributesCommand({
          QueueUrl: mediaQueue,
          AttributeNames: ['ApproximateNumberOfMessages', 'ApproximateNumberOfMessagesNotVisible'],
        }),
      );
      const left =
        Number(Attributes?.ApproximateNumberOfMessages ?? 1) +
        Number(Attributes?.ApproximateNumberOfMessagesNotVisible ?? 1);
      return left === 0 ? true : undefined;
    });
  });

  it.runIf(hasChromium)(
    'renders a requested PDF with Chromium and records its hash',
    { timeout: 120_000 },
    async () => {
      const htmlKey = `${DOC_KEY}.html`;
      await s3.send(
        new PutObjectCommand({
          Bucket: BUCKET,
          Key: htmlKey,
          Body: '<html><body><h1>Invoice</h1></body></html>',
          ContentType: 'text/html',
        }),
      );
      await send(
        mediaQueue,
        envelope('media.document.requested.v1', {
          mediaId: DOC_ID,
          storageKey: DOC_KEY,
          htmlKey,
        }),
      );
      const recorded = await callTo(`/internal/documents/${DOC_ID}/rendered`);
      const stored = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: DOC_KEY }));
      const pdf = await stored.Body!.transformToByteArray();
      expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-');
      expect((recorded.body as { sha256: string }).sha256).toMatch(/^[0-9a-f]{64}$/);
    },
  );

  it('shuts down cleanly on SIGTERM', { timeout: 60_000 }, async () => {
    expect(sigterm).toBeTypeOf('function');
    sigterm?.();
    expect(await exited).toBe(0);
    await expect(fetch(`${workersUrl}/v1/health`)).rejects.toThrow();
    // The consumers have stopped: an event sent now never reaches the lake. (ElasticMQ may still
    // hand it to the poll the shutdown abandoned, so the queue's count says nothing.)
    await send(
      analyticsQueue,
      envelope('identity.session.created.v1', {
        sessionId: 'ses_after',
        userId: 'usr_after',
        kind: 'staff',
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const lake = readFileSync(
      join(analyticsDir, 'events', 'dt=2026-10-29', 'events.jsonl'),
      'utf8',
    );
    expect(lake).toContain('usr_boot');
    expect(lake).not.toContain('usr_after');
  });
});
