import { describe, expect, it } from 'vitest';
import {
  fanoutTransport,
  memoryTransport,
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

describe('runUntilAborted', () => {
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
