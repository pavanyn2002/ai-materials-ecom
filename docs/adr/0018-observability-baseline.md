# ADR-0018: Observability baseline

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-13) |
| **Plan / design refs** | `R0_IMPLEMENTATION_PLAN.md` R0-13, §5.5, §5.10; ADR-0008, ADR-0013, ADR-0016 |

## Context

R0-13 asks for four things:
- one trace that follows a request through services and queues;
- error reporting tagged with the release;
- dashboards per service;
- alarms on latency, 5xx, DLQ depth, outbox lag, OTP failure spikes and trial-balance failure.

Most of the dashboards and alarms are CloudWatch resources (R0-11). The code has to produce the signals they read.

## Decision

**Tracing is OpenTelemetry, wired once in `@platform/telemetry`.**
- Libraries use only `@opentelemetry/api`, which does nothing until a service calls `startTelemetry`.
- The SDK exports OTLP/HTTP: to the ADOT collector sidecar in ECS (which forwards to X-Ray), and to Jaeger locally.
- Trace ids come from the X-Ray id generator. Those ids are also valid W3C ids, so one format works in both places.
- Outgoing `fetch` (service clients, aggregator APIs) is instrumented through undici's diagnostics channel. This works under ESM without loader hooks.

**Server spans in `@platform/http`.**
- One `SERVER` span per request continues an incoming `traceparent`.
- The handler runs inside it, so calls it makes and events it enqueues join the same trace.
- Spans are named by route, not by URL, so ids never land in span names.
- A 5xx marks the span failed and records the exception.

**Traces cross queues inside the envelope.**
- The event envelope gains optional `traceparent` and `tracestate`, and `enqueueEvent` stamps them.
- `consumeEvent` runs the handler in a `CONSUMER` span that continues the producer's trace.
- No outbox migration was needed, because the envelope is already stored whole.
- **Dependency rule:** `@platform/outbox` does not depend on OpenTelemetry directly. Doing so split drizzle-orm's peer resolution into two incompatible copies. It goes through `@platform/telemetry`, which also exports `withSpan` and the in-memory exporter for tests.

**Errors go to Sentry, errors only.**
- Services: `startTelemetry` initialises `@sentry/node` when `SENTRY_DSN` is set, with:
  - the release from `SENTRY_RELEASE`, which CI sets to the git sha (R0-12);
  - no Sentry tracing or OpenTelemetry setup, so ours is the only tracer;
  - every data-collection option off: user info, cookies, headers, bodies, query strings, database values, queue payloads, stack-frame variables (§5.10).
- `@platform/http` reports unexpected errors and deliberate 5xx errors.
- **Ops:** reports server-side errors through Next's `onRequestError`. The Sentry module loads only in the Node runtime, so the edge bundle stays clean. Browser error reporting waits for R1, because it needs a CSP `connect-src` change.

**Metrics are CloudWatch embedded-metric log lines** (`emitMetric`, now with units). No agent and no SDK are needed:

| Metric | Source |
|---|---|
| `platform/outbox OutboxLagSeconds` | Every relay, at most once a minute, per service |
| `platform/identity OtpVerifyFailed` | By failure code |
| `platform/payments TrialBalanceFailed` | |
| `platform/comms DeliveryFailed` | ADR-0013 |

p95 latency and the 5xx rate come from ALB target metrics. DLQ depth comes from SQS. Neither needs code.

**Local check.** Jaeger runs in Compose, and `pnpm db:reset` points every service at it.

## Alternatives considered

| Option | Why not |
|---|---|
| OpenTelemetry auto-instrumentation via `--import` loader hooks | Fragile under tsx and ESM, and patches far more than R0 needs; explicit server spans plus undici cover the R0 paths |
| Trace context in SQS message attributes | Needs changes in the relay, every transport and the consumer loop; the envelope already travels intact |
| Sentry's own tracing | Two tracers fighting over context; X-Ray is the platform's trace store |
| CloudWatch agent or SDK for metrics | EMF lines need neither and work the same locally (as logs) |

## Verification

- **`@platform/telemetry` (7 tests):** carried context, consumer continuation and failure, error recording, job spans, configuration, and the configured exporter and Sentry. 100% of lines.
- **`@platform/http` (2 tracing tests):** a request with `traceparent` gets a server span in that trace, and its handler sees the span; an untraced request starts a trace, and a 5xx is marked with its exception.
- **`@platform/outbox` (2 tracing tests):** an event enqueued in a span carries its `traceparent`; consuming it continues the same trace with the consumer named; untraced events carry nothing.
- **Local stack, with Jaeger:**
  - after `pnpm smoke`, Jaeger listed all five services;
  - a Payments webhook request and the Communications consumer of the event it produced shared one trace (the event hop);
  - Communications' `fetch` to Identity's `/internal/recipients` showed as a client span with Identity's server span as its child (the HTTP hop).

## Consequences

- R0-11 provisions the ADOT sidecar, X-Ray access, CloudWatch dashboards per service, and these alarms, routed to the owner's email in staging:

  | Alarm | Fires on |
  |---|---|
  | p95 latency | ALB metric |
  | 5xx rate | ALB metric |
  | DLQ depth | Above 0 on any DLQ |
  | `OutboxLagSeconds` | Above 300 |
  | `OtpVerifyFailed` | Spike against baseline |
  | `TrialBalanceFailed` | 1 or more |
  | `DeliveryFailed` | Above 0 |

- The staging Verify (a forced DLQ message alarms within 5 minutes; one trace from identity to comms through an event) runs after R0-11 and R0-12.
- New code that crosses a process boundary uses `fetch`, which is traced, or the outbox, which is traced, and so stays inside the trace.
