import { getEventListeners } from 'node:events';
import { describe, expect, it } from 'vitest';
import {
  fanoutTransport,
  memoryTransport,
  pause,
  runUntilAborted,
  sqsRoutes,
  startEventRelay,
  startQueueConsumer,
} from '../src/index';

const envelope = (type: string) => ({ id: `evt_${type}`, type });

describe('fanoutTransport', () => {
  it('sends each event to every route whose prefix matches, and drops events nobody subscribes to', async () => {
    const comms = memoryTransport();
    const analytics = memoryTransport();
    const transport = fanoutTransport([
      { prefix: 'templates.', transport: comms },
      { prefix: 'identity.', transport: comms },
      { prefix: '', transport: analytics },
    ]);
    await transport.send(envelope('templates.version.published.v1'));
    await transport.send(envelope('identity.user.created.v1'));
    await transport.send(envelope('payments.hold.held.v1'));
    expect(comms.sent.map((e) => e.type)).toEqual([
      'templates.version.published.v1',
      'identity.user.created.v1',
    ]);
    expect(analytics.sent).toHaveLength(3);

    const none = fanoutTransport([{ prefix: 'templates.', transport: comms }]);
    await expect(none.send(envelope('payments.hold.held.v1'))).resolves.toBeUndefined();
  });

  it('fails the send when any subscriber fails, so the outbox retries', async () => {
    const transport = fanoutTransport([
      { prefix: '', transport: memoryTransport() },
      { prefix: '', transport: memoryTransport({ failTimes: 1 }) },
    ]);
    await expect(transport.send(envelope('x.y.z.v1'))).rejects.toThrow('transport down');
  });
});

describe('pause', () => {
  it('ends at once on an abort, and at once when the signal has already aborted', async () => {
    const controller = new AbortController();
    const waiting = pause(60_000, controller.signal);
    controller.abort();
    await expect(waiting).resolves.toBeUndefined();
    await expect(pause(60_000, controller.signal)).resolves.toBeUndefined();
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
  });
});

describe('runUntilAborted', () => {
  it('leaves no abort listener on the signal after a pause that ran its time', async () => {
    // The loops run for as long as the service does: a listener left by each idle pause piled up on
    // the one signal, and adding the next one walks all of them, until a service that had been up
    // for days spent a whole core doing so.
    const controller = new AbortController();
    let calls = 0;
    let left = -1;
    await runUntilAborted({
      signal: controller.signal,
      idleMs: 0,
      onError: () => {},
      work: async () => {
        calls += 1;
        if (calls === 50) {
          left = getEventListeners(controller.signal, 'abort').length;
          controller.abort();
        }
        return 0;
      },
    });
    expect(calls).toBe(50);
    expect(left).toBe(0);
  });

  it('runs work until aborted, pausing when there is nothing to do and reporting errors', async () => {
    const controller = new AbortController();
    const results = [3, 0, new Error('boom'), 1];
    const errors: unknown[] = [];
    let calls = 0;
    await runUntilAborted({
      signal: controller.signal,
      idleMs: 1,
      errorBackoffMs: 1,
      onError: (error) => errors.push(error),
      work: async () => {
        const next = results[calls];
        calls += 1;
        if (calls >= results.length) controller.abort();
        if (next instanceof Error) throw next;
        return next ?? 0;
      },
    });
    expect(calls).toBe(4);
    expect(errors).toEqual([new Error('boom')]);
  });
});

describe('sqsRoutes', () => {
  it('builds routes from the EVENT_ROUTES setting and rejects malformed ones', async () => {
    const { SQSClient } = await import('@aws-sdk/client-sqs');
    const client = new SQSClient({ region: 'ap-south-1' });
    expect(sqsRoutes(undefined, client)).toEqual([]);
    const routes = sqsRoutes(
      JSON.stringify([{ prefix: 'templates.', queueUrl: 'http://localhost:9324/queue/comms' }]),
      client,
    );
    expect(routes.map((r) => r.prefix)).toEqual(['templates.']);
    expect(() => sqsRoutes(JSON.stringify([{ prefix: 'x' }]), client)).toThrow();
    client.destroy();
  });
});

describe('starters', () => {
  it('do nothing without routes or a queue, and stop cleanly', async () => {
    const { SQSClient } = await import('@aws-sdk/client-sqs');
    const client = new SQSClient({ region: 'ap-south-1' });
    const relay = startEventRelay({ db: {} as never, routes: [], onError: () => {} });
    const consumer = startQueueConsumer({
      client,
      queueUrl: undefined,
      handle: async () => {},
      onError: () => {},
    });
    await expect(Promise.all([relay.stop(), consumer.stop()])).resolves.toBeDefined();
    client.destroy();
  });
});
