// Workers: the analytics emitter (plan R0-10). Domain events arrive from the analytics queue and
// explicit app events through POST /v1/events; both become @platform/analytics envelopes and go
// to the sink. Later R0/R1 jobs that outgrow their services move here too. App events may not use
// a name a domain event produces (the KPIs count those), name an organisation the caller is not
// in, or arrive faster than the per-caller limit (SVC-11).
import {
  assertNoPii,
  fromDomainEvent,
  isDomainEventName,
  PiiRejected,
  track,
} from '@platform/analytics';
import { requirePrincipal, type AuthzOptions, type Principal } from '@platform/authz';
import { parseEvent } from '@platform/contracts';
import { createApp, type ZodApp } from '@platform/http';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { z } from 'zod';
import type { Sink } from './sinks';

export const SERVICE_NAME = 'workers';

export interface WorkersDeps {
  clock: Clock;
  auth: AuthzOptions;
  sink: Sink;
  logger?: Logger | false;
}

/** Handles one queue message: a domain event to count, or one Analytics ignores. */
export async function ingestDomainEvent(sink: Sink, raw: unknown): Promise<'written' | 'ignored'> {
  const parsed = parseEvent(raw);
  // An unknown or malformed message is a producer bug; throwing sends it to the DLQ.
  if (!parsed.ok) throw new Error(`${parsed.error}: ${String(parsed.type)}`);
  const event = fromDomainEvent(parsed.event);
  if (!event) return 'ignored';
  await sink.write([event]);
  return 'written';
}

const Scalar = z.union([z.string().max(200), z.number(), z.boolean(), z.null()]);
const MAX_PROPS = 20;
/** Requests per caller per minute, each of up to 50 events. */
export const EVENTS_PER_MINUTE = 60;

type Person = Exclude<Principal, { kind: 'service' }>;

/** Refuses a reserved name, or an organisation the caller is not a member of. */
function assertAllowed(principal: Person, input: { event: string; org?: string | undefined }) {
  if (isDomainEventName(input.event)) {
    throw new AppError(
      'EVENT_RESERVED',
      422,
      `"${input.event}" comes from domain events only; apps cannot send it.`,
      { event: input.event },
    );
  }
  const member =
    principal.kind === 'user' && principal.memberships.some((m) => m.orgId === input.org);
  if (input.org !== undefined && !member) {
    throw new AppError('FORBIDDEN', 403, 'You are not a member of that organisation.');
  }
}

export async function buildApp(deps: WorkersDeps): Promise<ZodApp> {
  return createApp(
    { service: SERVICE_NAME, title: 'Workers', logger: deps.logger ?? false, auth: deps.auth },
    (app) => {
      app.post(
        '/v1/events',
        {
          config: {
            auth: { authenticated: true, kinds: ['user', 'staff'] },
            rateLimit: {
              max: EVENTS_PER_MINUTE,
              timeWindow: '1 minute',
              // Per person, not per address: auth has run, so the principal is known.
              keyGenerator: (request) => {
                const principal = request.principal;
                return principal && principal.kind !== 'service'
                  ? `user:${principal.userId}`
                  : `ip:${request.ip}`;
              },
            },
          },
          schema: {
            operationId: 'trackEvents',
            tags: ['analytics'],
            body: z.object({
              events: z
                .array(
                  z.object({
                    event: z.string().regex(/^[a-z][a-z0-9_]{2,63}$/),
                    org: z.string().max(64).optional(),
                    props: z
                      .record(z.string().max(64), Scalar)
                      .refine((props) => Object.keys(props).length <= MAX_PROPS, {
                        message: `at most ${MAX_PROPS} props`,
                      })
                      .default({}),
                  }),
                )
                .min(1)
                .max(50),
            }),
            response: { 202: z.object({ accepted: z.number().int() }) },
          },
        },
        async (request, reply) => {
          const principal = requirePrincipal(request) as Person;
          const actor = { type: principal.kind, id: principal.userId };
          const events = request.body.events.map((input) => {
            assertAllowed(principal, input);
            try {
              assertNoPii(input.props);
            } catch (error) {
              if (error instanceof PiiRejected) {
                throw new AppError('PII_REJECTED', 422, error.message, { field: error.field });
              }
              throw error;
            }
            return track({
              id: newId('evt'),
              event: input.event,
              actor,
              org: input.org ?? null,
              props: input.props,
              at: deps.clock.now(),
              requestId: request.id,
            });
          });
          await deps.sink.write(events);
          return reply.code(202).send({ accepted: events.length });
        },
      );
    },
  );
}
