import { trace } from '@opentelemetry/api';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace-base';
import { currentTraceContext, startTelemetry } from '@platform/telemetry';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type ZodApp } from '../src/index';

const exporter = new InMemorySpanExporter();
const telemetry = startTelemetry({ service: 'sample', exporter });
const PUBLIC = { auth: { public: true } } as const;
let app: ZodApp;

beforeAll(async () => {
  app = await createApp(
    { service: 'sample', title: 'Sample', logger: false, auth: { authenticate: async () => null } },
    (api) => {
      // What a handler enqueues or calls sees the request's span as its parent.
      api.get('/v1/things/:id', { config: PUBLIC, schema: { operationId: 'thing' } }, async () => ({
        carried: currentTraceContext().traceparent ?? null,
        active: trace.getActiveSpan()?.spanContext().spanId ?? null,
      }));
      api.get('/v1/boom', { config: PUBLIC, schema: { operationId: 'boom' } }, async () => {
        throw new Error('broken');
      });
    },
  );
});
afterAll(async () => {
  await app.close();
  await telemetry.shutdown();
});
beforeEach(() => exporter.reset());

const TRACE = '0af7651916cd43dd8448eb211c80319c';
const PARENT = 'b7ad6b7169203331';

describe('server spans', () => {
  it("continue the caller's trace and wrap the handler", async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/things/42',
      headers: { traceparent: `00-${TRACE}-${PARENT}-01` },
    });
    const [span] = exporter.getFinishedSpans();
    expect(span?.name).toBe('GET /v1/things/:id');
    expect(span?.spanContext().traceId).toBe(TRACE);
    expect(span?.parentSpanContext?.spanId).toBe(PARENT);
    expect(span?.attributes).toMatchObject({
      'http.route': '/v1/things/:id',
      'http.response.status_code': 200,
      'service.name': 'sample',
    });
    expect(res.json()).toEqual({
      carried: `00-${TRACE}-${span?.spanContext().spanId}-01`,
      active: span?.spanContext().spanId,
    });
  });

  it('start a new trace without a caller, and mark server errors', async () => {
    await app.inject({ method: 'GET', url: '/v1/boom' });
    const [span] = exporter.getFinishedSpans();
    expect(span?.parentSpanContext).toBeUndefined();
    expect(span?.status.code).toBe(2);
    expect(span?.events.map((e) => e.name)).toContain('exception');
  });
});
