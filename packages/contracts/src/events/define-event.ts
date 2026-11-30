import { z } from 'zod';

/** `<service>.<entity>.<action>.v<n>`, lowercase, e.g. `identity.user.created.v1`. */
const EVENT_TYPE = /^[a-z][a-z-]*(\.[a-z][a-z_]*){2,}\.v[1-9]\d*$/;

/**
 * What caused an event when no person's request did: an automation's action (docs/design/
 * adaptability.md §6.3, D-ADAPT-11). The automation's consumer never acts on an event that carries
 * it, so rules cannot loop; everyone else reads such an event as any other.
 */
export const EventCause = z
  .object({
    kind: z.literal('automation'),
    /** The automation's key. */
    rule: z.string().min(1).max(80),
    /** Its run (`aru_…`). */
    run: z.string().min(1).max(40),
  })
  .strict();
export type EventCause = z.infer<typeof EventCause>;

export interface EventDefinition<TType extends string, TData extends z.ZodObject> {
  readonly type: TType;
  readonly schema: z.ZodObject<{
    id: z.ZodString;
    type: z.ZodLiteral<TType>;
    occurredAt: z.ZodISODateTime;
    producer: z.ZodString;
    requestId: z.ZodOptional<z.ZodString>;
    traceparent: z.ZodOptional<z.ZodString>;
    tracestate: z.ZodOptional<z.ZodString>;
    causedBy: z.ZodOptional<typeof EventCause>;
    data: TData;
  }>;
}

export type EventOf<T extends EventDefinition<string, z.ZodObject>> = z.infer<T['schema']>;

/**
 * Declares a versioned event. The envelope is the same for every event; `data` is strict, so a
 * producer cannot add fields (and leak PII) without a new schema version.
 */
export function defineEvent<TType extends string, TData extends z.ZodObject>(
  type: TType,
  data: TData,
): EventDefinition<TType, TData> {
  if (!EVENT_TYPE.test(type)) {
    throw new Error(
      `Invalid event type "${type}": expected <service>.<entity>.<action>.v<n>, e.g. identity.user.created.v1`,
    );
  }
  return {
    type,
    schema: z.object({
      id: z.string().startsWith('evt_'),
      type: z.literal(type),
      occurredAt: z.iso.datetime(),
      producer: z.string().min(1),
      requestId: z.string().optional(),
      /** W3C trace context of the producing request, so traces continue across queues (R0-13). */
      traceparent: z.string().max(64).optional(),
      tracestate: z.string().max(512).optional(),
      causedBy: EventCause.optional(),
      data: data.strict() as TData,
    }),
  };
}
