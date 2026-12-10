// Background loops every service runs: relay its outbox and consume its queue. Locally and in
// dev, events fan out to subscriber queues by type prefix; in AWS, EventBridge does the routing.
import type { SQSClient } from '@aws-sdk/client-sqs';
import { z } from 'zod';
import { oldestPendingSeconds, relayOutbox, type Db, type EventTransport } from './outbox';
import { pollSqsOnce, sqsTransport } from './transports';

export interface Route {
  /** Event type prefix, e.g. `templates.`; empty matches every event. */
  prefix: string;
  transport: EventTransport;
}

/** Sends each event to every matching route. An event with no subscriber is simply dropped. */
export function fanoutTransport(routes: readonly Route[]): EventTransport {
  return {
    async send(envelope) {
      const targets = routes.filter((route) => envelope.type.startsWith(route.prefix));
      await Promise.all(targets.map((route) => route.transport.send(envelope)));
    },
  };
}

/**
 * Waits `ms`, or until the signal aborts. The abort listener is taken off again when the time runs
 * out: `once` removes it only on an abort, and a loop pauses on one signal for as long as its
 * service runs, so the listeners piled up (one a second for an idle relay) and adding each new one
 * walked all of them.
 */
export const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });

export interface LoopOptions {
  signal: AbortSignal;
  /** Returns how many items it handled; zero means wait `idleMs` before trying again. */
  work: () => Promise<number>;
  onError: (error: unknown) => void;
  idleMs?: number;
  errorBackoffMs?: number;
}

/** Runs `work` repeatedly until the signal aborts; never throws. */
export async function runUntilAborted(options: LoopOptions): Promise<void> {
  const { signal, work, onError, idleMs = 1_000, errorBackoffMs = 5_000 } = options;
  while (!signal.aborted) {
    try {
      const handled = await work();
      if (handled === 0) await pause(idleMs, signal);
    } catch (error) {
      // Aborting cancels in-flight work; that is shutdown, not a failure.
      if (signal.aborted) break;
      onError(error);
      await pause(errorBackoffMs, signal);
    }
  }
}

/** `EVENT_ROUTES`: JSON list of `{ "prefix": "templates.", "queueUrl": "http://…/queue/comms" }`. */
export const EventRoutes = z.array(z.object({ prefix: z.string(), queueUrl: z.url() }));

/** Builds SQS fan-out routes from the `EVENT_ROUTES` setting; empty when it is not set. */
export function sqsRoutes(json: string | undefined, client: SQSClient): Route[] {
  if (!json) return [];
  return EventRoutes.parse(JSON.parse(json)).map(({ prefix, queueUrl }) => ({
    prefix,
    transport: sqsTransport({ client, queueUrl }),
  }));
}

export interface Stoppable {
  stop(): Promise<void>;
}

/** Relays the service's outbox to `routes` until stopped. Does nothing when there are no routes. */
const LAG_EVERY_MS = 60_000;

/**
 * Events the relay gave up on after its last retry (R1-52). They leave the lag measure, so they
 * are reported through `onError`, which every service logs at error level.
 */
export class OutboxDeadEvents extends Error {
  constructor(readonly count: number) {
    super(`${count} outbox event(s) marked dead after their last failed send`);
    this.name = 'OutboxDeadEvents';
  }
}

export function startEventRelay(options: {
  db: Db;
  routes: readonly Route[];
  onError: (error: unknown) => void;
  /** Age in seconds of the oldest unsent event, at most once a minute (outbox lag alarm). */
  onLag?: (seconds: number) => void;
}): Stoppable {
  if (options.routes.length === 0) return { stop: async () => {} };
  const controller = new AbortController();
  const transport = fanoutTransport(options.routes);
  let lastLag = 0;
  const done = runUntilAborted({
    signal: controller.signal,
    onError: options.onError,
    work: async () => {
      const { published, dead } = await relayOutbox({ db: options.db, transport });
      if (dead > 0) options.onError(new OutboxDeadEvents(dead));
      if (options.onLag && Date.now() - lastLag >= LAG_EVERY_MS) {
        lastLag = Date.now();
        options.onLag(await oldestPendingSeconds(options.db));
      }
      return published;
    },
  });
  return {
    stop: async () => {
      controller.abort();
      await done;
    },
  };
}

/** Consumes a queue until stopped; `handle` gets each parsed message body. */
export function startQueueConsumer(options: {
  client: SQSClient;
  queueUrl: string | undefined;
  handle: (body: unknown) => Promise<void>;
  onError: (error: unknown) => void;
}): Stoppable {
  if (!options.queueUrl) return { stop: async () => {} };
  const controller = new AbortController();
  const queueUrl = options.queueUrl;
  const done = runUntilAborted({
    signal: controller.signal,
    onError: options.onError,
    idleMs: 0,
    work: async () =>
      (
        await pollSqsOnce({
          client: options.client,
          queueUrl,
          waitTimeSeconds: 10,
          signal: controller.signal,
          handle: options.handle,
          onError: (error) => options.onError(error),
        })
      ).received,
  });
  return {
    stop: async () => {
      controller.abort();
      await done;
    },
  };
}
