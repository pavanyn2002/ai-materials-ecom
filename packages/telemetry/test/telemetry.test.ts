import { context, trace } from '@opentelemetry/api';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace-base';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  activeSpanContext,
  currentTraceContext,
  reportError,
  startTelemetry,
  telemetryFromEnv,
  withConsumerSpan,
  withSpan,
} from '../src/index';

const exporter = new InMemorySpanExporter();
const telemetry = startTelemetry({ service: 'sample', release: 'abc123', exporter });
afterAll(() => telemetry.shutdown());
beforeEach(() => exporter.reset());

describe('trace context across a queue', () => {
  it('carries nothing outside a span and the traceparent inside one', async () => {
    expect(currentTraceContext()).toEqual({});
    const span = trace.getTracer('test').startSpan('request');
    const carried = context.with(trace.setSpan(context.active(), span), currentTraceContext);
    span.end();
    expect(carried.traceparent).toMatch(
      new RegExp(`^00-${span.spanContext().traceId}-${span.spanContext().spanId}-01$`),
    );
  });

  it('continues the producer trace in a consumer span, and marks failures', async () => {
    const producer = trace.getTracer('test').startSpan('produce');
    const carrier = context.with(trace.setSpan(context.active(), producer), currentTraceContext);
    producer.end();
    await withConsumerSpan('consume x', carrier, async () => 'ok');
    await expect(
      withConsumerSpan('consume y', carrier, async () => {
        throw new Error('handler failed');
      }),
    ).rejects.toThrow('handler failed');
    const spans = exporter.getFinishedSpans().filter((s) => s.name.startsWith('consume'));
    expect(spans.map((s) => s.spanContext().traceId)).toEqual([
      producer.spanContext().traceId,
      producer.spanContext().traceId,
    ]);
    expect(spans[0]?.parentSpanContext?.spanId).toBe(producer.spanContext().spanId);
    expect(spans[1]?.status.code).toBe(2);
    expect(spans[0]?.resource.attributes['service.version']).toBe('abc123');
  });

  it('records a reported error on the active span', () => {
    const span = trace.getTracer('test').startSpan('work');
    context.with(trace.setSpan(context.active(), span), () => reportError(new Error('boom')));
    span.end();
    const [done] = exporter.getFinishedSpans();
    expect(done?.events.map((e) => e.name)).toContain('exception');
  });
});

describe('job spans', () => {
  it('make the span active for the work and record failures', async () => {
    const seen = await withSpan('job ok', async () => activeSpanContext()?.spanId);
    await expect(
      withSpan('job failing', async () => {
        throw new Error('job broke');
      }),
    ).rejects.toThrow('job broke');
    const [ok, failing] = exporter.getFinishedSpans();
    expect(ok?.spanContext().spanId).toBe(seen);
    expect(failing?.status.code).toBe(2);
    expect(activeSpanContext()).toBeUndefined();
  });
});

describe('configuration', () => {
  it('reads the standard variables', () => {
    expect(
      telemetryFromEnv('payments', {
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318',
        SENTRY_DSN: 'https://k@o.ingest.sentry.io/1',
        SENTRY_RELEASE: 'sha',
        APP_ENV: 'staging',
      }),
    ).toEqual({
      service: 'payments',
      otlpEndpoint: 'http://collector:4318',
      sentryDsn: 'https://k@o.ingest.sentry.io/1',
      release: 'sha',
      environment: 'staging',
    });
  });

  it('does nothing without an endpoint or DSN', async () => {
    await startTelemetry({ service: 'quiet' }).shutdown();
  });

  it('starts an OTLP exporter and Sentry when configured', async () => {
    // Port 9 refuses connections, so nothing leaves the machine.
    const started = startTelemetry({
      service: 'configured',
      otlpEndpoint: 'http://127.0.0.1:9/',
      sentryDsn: 'http://public@127.0.0.1:9/1',
      environment: 'test',
    });
    reportError(new Error('reported'), { requestId: 'req_1' });
    await started.shutdown();
  });
});
