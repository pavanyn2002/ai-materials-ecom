// Server-only logger (`@platform/kernel/logger`). Apps must not import this subpath.
// PII and secrets are redacted at source (PRD §16, compliance note §5.7).
import { pino, type DestinationStream, type Logger } from 'pino';
import { MASK, SENSITIVE_KEYS } from './pii';
import { scrubError } from './safe-error';

const REDACT_PATHS = SENSITIVE_KEYS.flatMap((key) => [
  key,
  `*.${key}`,
  `*.*.${key}`,
  `*.*.*.${key}`,
]);

export interface LoggerOptions {
  service: string;
  level?: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  /** Defaults to stdout. Tests pass a stream to inspect output. */
  destination?: DestinationStream;
}

export type { Logger };

/**
 * Errors lose their database values before they are written (safe-error.ts). The cause is
 * written as an object too, so a database error's code and constraint survive.
 */
function errSerializer(error: unknown, depth = 0): unknown {
  const safe = scrubError(error);
  if (!(safe instanceof Error)) return safe;
  const out = pino.stdSerializers.err(safe) as unknown as Record<string, unknown>;
  return safe.cause instanceof Error && depth < 3
    ? { ...out, cause: errSerializer(safe.cause, depth + 1) }
    : out;
}
const serializeErr = (error: unknown) => errSerializer(error);

export function createLogger({ service, level = 'info', destination }: LoggerOptions): Logger {
  const options = {
    level,
    base: { service },
    redact: { paths: REDACT_PATHS, censor: MASK },
    serializers: { err: serializeErr, error: serializeErr },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label: string) => ({ level: label }) },
  };
  return destination ? pino(options, destination) : pino(options);
}

/**
 * Logs one CloudWatch Embedded Metric Format record (plan R0-13): CloudWatch turns the log
 * line into a metric with no agent or SDK. Dimensions are low-cardinality labels only. A metric
 * with dimensions is also published without them (R1-52), so an alarm on the metric's name sees
 * the total; otherwise it reads a series that never gets data.
 */
export function emitMetric(
  logger: Pick<Logger, 'info'> | { info(obj: object, msg: string): void },
  metric: {
    namespace: string;
    name: string;
    value?: number;
    unit?: 'Count' | 'Seconds' | 'Milliseconds';
    dimensions?: Record<string, string>;
  },
  at: Date = new Date(),
): void {
  const dimensions = metric.dimensions ?? {};
  const keys = Object.keys(dimensions);
  logger.info(
    {
      _aws: {
        Timestamp: at.getTime(),
        CloudWatchMetrics: [
          {
            Namespace: metric.namespace,
            Dimensions: keys.length > 0 ? [keys, []] : [[]],
            Metrics: [{ Name: metric.name, Unit: metric.unit ?? 'Count' }],
          },
        ],
      },
      ...dimensions,
      [metric.name]: metric.value ?? 1,
    },
    `metric ${metric.name}`,
  );
}

/**
 * A purge that did not run because core-api did not confirm its retention (configuration.md §10
 * S3): a warning and a `RetentionPurgeSkipped` metric on every skipped run, so an alarm sees purges
 * held up by a stalled core-api or by a key it does not know (a version apart).
 */
export function reportPurgeSkipped(
  logger: Pick<Logger, 'warn' | 'info'>,
  purge: { namespace: string; key: string },
  at: Date = new Date(),
): void {
  logger.warn({ key: purge.key }, 'retention not confirmed by core-api; purge skipped');
  emitMetric(
    logger,
    {
      namespace: purge.namespace,
      name: 'RetentionPurgeSkipped',
      dimensions: { key: purge.key },
    },
    at,
  );
}
