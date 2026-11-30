// @platform/telemetry (plan R0-13): tracing and error reporting for services. Libraries create
// spans with @opentelemetry/api, which does nothing until a service calls startTelemetry; this
// package wires the SDK, the exporter and Sentry once per process.
import {
  context,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
  type Span,
} from '@opentelemetry/api';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { AWSXRayIdGenerator } from '@opentelemetry/id-generator-aws-xray';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchSpanProcessor,
  SimpleSpanProcessor,
  type SpanExporter,
} from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import { scrubError, scrubErrorText } from '@platform/kernel';
import * as Sentry from '@sentry/node';

export interface TelemetryOptions {
  service: string;
  /** The git sha CI deploys; tags traces and Sentry events. */
  release?: string | undefined;
  environment?: string | undefined;
  /** OTLP/HTTP collector, e.g. the ADOT sidecar in ECS or Jaeger locally. */
  otlpEndpoint?: string | undefined;
  sentryDsn?: string | undefined;
  /** Tests pass an in-memory exporter; spans are then exported synchronously. */
  exporter?: SpanExporter | undefined;
}

export interface Telemetry {
  shutdown(): Promise<void>;
}

let sentryOn = false;

/** Reads the usual variables: OTEL_EXPORTER_OTLP_ENDPOINT, SENTRY_DSN, SENTRY_RELEASE, APP_ENV. */
export const telemetryFromEnv = (
  service: string,
  env: Record<string, string | undefined> = process.env,
): TelemetryOptions => ({
  service,
  release: env.SENTRY_RELEASE,
  environment: env.APP_ENV ?? env.NODE_ENV,
  otlpEndpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
  sentryDsn: env.SENTRY_DSN,
});

/** Call first in a service's entrypoint. Without an endpoint or DSN it changes nothing. */
export function startTelemetry(options: TelemetryOptions): Telemetry {
  let provider: NodeTracerProvider | undefined;
  const exporter =
    options.exporter ??
    (options.otlpEndpoint
      ? new OTLPTraceExporter({ url: `${options.otlpEndpoint.replace(/\/$/, '')}/v1/traces` })
      : undefined);
  if (exporter) {
    provider = new NodeTracerProvider({
      resource: resourceFromAttributes({
        [ATTR_SERVICE_NAME]: options.service,
        [ATTR_SERVICE_VERSION]: options.release ?? 'local',
        'deployment.environment.name': options.environment ?? 'development',
      }),
      // X-Ray-compatible ids are also valid W3C ids, so one format works locally and in AWS.
      idGenerator: new AWSXRayIdGenerator(),
      spanProcessors: [
        options.exporter ? new SimpleSpanProcessor(exporter) : new BatchSpanProcessor(exporter),
      ],
    });
    provider.register();
    // Outgoing fetch (service clients, provider APIs) gets client spans and a traceparent.
    registerInstrumentations({ instrumentations: [new UndiciInstrumentation()] });
  }
  if (options.sentryDsn) {
    Sentry.init({
      dsn: options.sentryDsn,
      release: options.release,
      environment: options.environment,
      // Errors only: tracing is ours (above); Sentry must not install a second OTel setup.
      enableOpenTelemetrySetup: false,
      tracesSampleRate: 0,
      // Nothing personal leaves with an error report (§5.10): no users, cookies, headers,
      // bodies, query strings, database values, queue payloads or local variables.
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        databaseQueryData: false,
        queues: false,
        stackFrameVariables: false,
      },
      // Errors Sentry catches on its own (unhandled rejections) skip reportError; their text
      // loses Drizzle's parameter list here too.
      beforeSend(event) {
        for (const value of event.exception?.values ?? []) {
          if (value.value) value.value = scrubErrorText(value.value);
        }
        return event;
      },
    });
    sentryOn = true;
  }
  return {
    async shutdown() {
      await provider?.shutdown();
      if (sentryOn) await Sentry.close(2_000);
    },
  };
}

/** Reports an unexpected error to Sentry (when configured) and marks the active span failed. */
/** Traces and error reports never carry database values (kernel safe-error.ts). */
const safeException = (error: unknown): Error =>
  error instanceof Error ? scrubError(error) : new Error(String(error));

export function reportError(error: unknown, extra: Record<string, unknown> = {}): void {
  const span = trace.getActiveSpan();
  if (span) {
    span.recordException(safeException(error));
    span.setStatus({ code: SpanStatusCode.ERROR });
  }
  if (sentryOn) Sentry.captureException(scrubError(error), { extra });
}

const tracer = () => trace.getTracer('@platform/telemetry');

/** W3C trace context of the active span, for carrying across a queue; empty when none. */
export function currentTraceContext(): { traceparent?: string; tracestate?: string } {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return {
    ...(carrier.traceparent ? { traceparent: carrier.traceparent } : {}),
    ...(carrier.tracestate ? { tracestate: carrier.tracestate } : {}),
  };
}

/** Runs `work` in a consumer span that continues the producer's trace. */
export async function withConsumerSpan<T>(
  name: string,
  carrier: { traceparent?: string | undefined; tracestate?: string | undefined },
  work: (span: Span) => Promise<T>,
): Promise<T> {
  const parent = propagation.extract(context.active(), carrier);
  const span = tracer().startSpan(name, { kind: SpanKind.CONSUMER }, parent);
  try {
    return await context.with(trace.setSpan(parent, span), () => work(span));
  } catch (error) {
    span.recordException(safeException(error));
    span.setStatus({ code: SpanStatusCode.ERROR });
    throw error;
  } finally {
    span.end();
  }
}

/** Runs `work` in a span of its own (jobs, tests); errors mark the span and rethrow. */
export async function withSpan<T>(name: string, work: (span: Span) => Promise<T>): Promise<T> {
  const span = tracer().startSpan(name);
  try {
    return await context.with(trace.setSpan(context.active(), span), () => work(span));
  } catch (error) {
    span.recordException(safeException(error));
    span.setStatus({ code: SpanStatusCode.ERROR });
    throw error;
  } finally {
    span.end();
  }
}

/** The active span's ids, for tests and log correlation. */
export const activeSpanContext = () => trace.getActiveSpan()?.spanContext();

// Packages without their own OpenTelemetry dependency (which would split drizzle-orm's peer
// resolution) test their spans through these.
export { InMemorySpanExporter, type ReadableSpan } from '@opentelemetry/sdk-trace-base';
