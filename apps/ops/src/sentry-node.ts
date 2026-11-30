// Sentry for the Ops server (Node runtime only); loaded by src/instrumentation.ts.
import * as Sentry from '@sentry/node';

export const enabled = Boolean(process.env.SENTRY_DSN);

if (enabled) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    release: process.env.SENTRY_RELEASE,
    environment: process.env.APP_ENV,
    enableOpenTelemetrySetup: false,
    tracesSampleRate: 0,
    // Nothing personal leaves with an error report (§5.10).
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
  });
}

export function capture(error: unknown, extra: Record<string, unknown>): void {
  if (enabled) Sentry.captureException(error, { extra });
}
