import { fileURLToPath } from 'node:url';
import { UserCreatedV1 } from '@platform/contracts';
import {
  createServiceDb,
  migrateService,
  provisionService,
  type ServiceDb,
} from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { startPostgres, type TestPostgres } from '@platform/testing';
import {
  activeSpanContext,
  InMemorySpanExporter,
  startTelemetry,
  withSpan,
} from '@platform/telemetry';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { consumeEvent, enqueueEvent } from '../src/index';

const exporter = new InMemorySpanExporter();
const telemetry = startTelemetry({ service: 'outbox-test', exporter });
let postgres: TestPostgres;
let service: ServiceDb;

beforeAll(async () => {
  postgres = await startPostgres();
  const admin = new pg.Pool({ connectionString: postgres.url });
  await provisionService(admin, { service: 'identity', password: 'pw' });
  await admin.end();
  service = createServiceDb({
    connectionString: postgres.urlFor('identity_rw', 'pw'),
    schema: 'identity',
  });
  await migrateService(service.db, {
    schema: 'identity',
    migrationsFolder: fileURLToPath(new URL('./fixtures/migrations', import.meta.url)),
  });
}, 120_000);
afterAll(async () => {
  await service?.close();
  await postgres?.stop();
  await telemetry.shutdown();
  // Stopping a container takes longer than the default 10 s on a busy shared runner.
}, 60_000);

describe('traces across the outbox (R0-13)', () => {
  it('stamps the producing span on the event and continues it in the consumer', async () => {
    const { envelope, request } = await withSpan('POST /v1/auth/otp/verify', async (span) => ({
      request: span.spanContext(),
      envelope: await enqueueEvent(service.db, UserCreatedV1, {
        data: { userId: newId('usr'), signupMethod: 'phone_otp' },
        producer: 'identity',
      }),
    }));
    expect(envelope.traceparent).toBe(`00-${request.traceId}-${request.spanId}-01`);

    // The relay sends the stored envelope as-is; the consumer receives the same JSON.
    let handledIn: string | undefined;
    await consumeEvent(service.db, {
      consumer: 'comms',
      raw: JSON.parse(JSON.stringify(envelope)),
      handle: async () => {
        handledIn = activeSpanContext()?.traceId;
      },
    });
    const consumer = exporter
      .getFinishedSpans()
      .find((s) => s.name === 'consume identity.user.created.v1');
    expect(consumer?.spanContext().traceId).toBe(request.traceId);
    expect(consumer?.parentSpanContext?.spanId).toBe(request.spanId);
    expect(consumer?.attributes['messaging.consumer.group.name']).toBe('comms');
    expect(handledIn).toBe(request.traceId);
  });

  it('leaves events untouched outside a trace', async () => {
    const envelope = await enqueueEvent(service.db, UserCreatedV1, {
      data: { userId: newId('usr'), signupMethod: 'phone_otp' },
      producer: 'identity',
    });
    expect(envelope).not.toHaveProperty('traceparent');
  });
});
