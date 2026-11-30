import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FirehoseClient, PutRecordBatchCommand } from '@aws-sdk/client-firehose';
import type { AnalyticsEvent } from '@platform/analytics';
import type { Principal } from '@platform/authz';
import { fakeClock } from '@platform/testing';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, EVENTS_PER_MINUTE, ingestDomainEvent } from '../src/app';
import { loadConfig } from '../src/config';
import { firehoseSink, jsonlSink } from '../src/sinks';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'analytics-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const lines = (day: string) =>
  readFileSync(join(dir, 'events', `dt=${day}`, 'events.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as AnalyticsEvent);

const signIn = {
  id: 'evt_01M4T0000000000000000000E1',
  type: 'identity.session.created.v1',
  occurredAt: '2026-10-13T06:00:00.000Z',
  producer: 'identity',
  data: { sessionId: 'ses_1', userId: 'usr_1', kind: 'staff' },
};

describe('domain events to the lake', () => {
  it('writes a staff sign-in to the day partition (R0-10 local Verify)', async () => {
    expect(await ingestDomainEvent(jsonlSink(dir), signIn)).toBe('written');
    expect(lines('2026-10-13')).toEqual([
      {
        id: signIn.id,
        event: 'staff_signed_in',
        actor: { type: 'staff', id: 'usr_1' },
        org: null,
        props: {},
        at: signIn.occurredAt,
        requestId: null,
      },
    ]);
  });

  it('ignores events Analytics does not count and rejects malformed ones', async () => {
    const held = {
      ...signIn,
      type: 'payments.hold.held.v1',
      data: { holdId: 'hold_1', purpose: 'order', purposeRef: 'o' },
    };
    expect(await ingestDomainEvent(jsonlSink(dir), held)).toBe('ignored');
    await expect(ingestDomainEvent(jsonlSink(dir), { type: 'nope' })).rejects.toThrow(
      /UNKNOWN_EVENT_TYPE/,
    );
  });
});

describe('POST /v1/events', () => {
  const staff: Principal = {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000000STAF1',
    sessionId: 'ses_1',
    roles: ['ops'],
    permissions: [],
  };
  const MY_ORG = 'org_01M4T0000000000000000ORGA1';
  const USER_ID = 'usr_01M4T00000000000000000USER1';
  const user: Principal = {
    kind: 'user',
    userId: USER_ID,
    sessionId: 'ses_2',
    memberships: [{ orgId: MY_ORG, kind: 'vendor', role: 'owner' }],
    permissions: [],
  };
  const service: Principal = { kind: 'service', clientId: 'svc_1', permissions: [] };
  const principals: Record<string, Principal> = { staff, user, service };
  const app = async () =>
    buildApp({
      clock: fakeClock(new Date('2026-10-14T00:00:00.000Z')),
      auth: { authenticate: async (token) => principals[token] ?? null },
      sink: jsonlSink(dir),
    });
  const send = (
    instance: Awaited<ReturnType<typeof app>>,
    body: unknown,
    token: string | null = 'staff',
  ) =>
    instance.inject({
      method: 'POST',
      url: '/v1/events',
      headers: token ? { authorization: `Bearer ${token}` } : {},
      payload: body as object,
    });
  const post = async (body: unknown, token: string | null = 'staff') => {
    const instance = await app();
    const res = await send(instance, body, token);
    await instance.close();
    return res;
  };
  const written = () => {
    try {
      return lines('2026-10-14');
    } catch {
      return [];
    }
  };

  it('records explicit app events with the caller as actor', async () => {
    const res = await post({
      events: [{ event: 'queue_opened', props: { queue: 'reconciliation' } }],
    });
    expect(res.statusCode).toBe(202);
    expect(lines('2026-10-14')[0]).toMatchObject({
      event: 'queue_opened',
      actor: { type: 'staff', id: staff.userId },
      props: { queue: 'reconciliation' },
    });
  });

  it('refuses personal data and anonymous callers', async () => {
    const pii = await post({
      events: [{ event: 'note_added', props: { text: 'call 9876543210' } }],
    });
    expect(pii.statusCode).toBe(422);
    expect(pii.json()).toMatchObject({ error: { code: 'PII_REJECTED' } });
    expect((await post({ events: [{ event: 'queue_opened' }] }, null)).statusCode).toBe(401);
  });

  it('refuses names only domain events produce, so KPIs cannot be forged (SVC-11)', async () => {
    for (const event of ['payment_captured', 'contract_signed', 'lead_created']) {
      const res = await post(
        { events: [{ event: 'queue_opened' }, { event, props: { amount_paise: 1e12 } }] },
        'user',
      );
      expect(res.statusCode, event).toBe(422);
      expect(res.json()).toMatchObject({
        error: { code: 'EVENT_RESERVED', details: { event } },
      });
    }
    expect(written()).toEqual([]);
  });

  it('takes an organisation only from the caller’s own memberships (SVC-11)', async () => {
    const mine = MY_ORG;
    const other = await post(
      { events: [{ event: 'quote_viewed', org: 'org_01M4T0000000000000000ORGB1' }] },
      'user',
    );
    expect(other.statusCode).toBe(403);
    expect(other.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
    expect(
      (await post({ events: [{ event: 'queue_opened', org: mine }] }, 'staff')).statusCode,
    ).toBe(403);
    expect(written()).toEqual([]);
    const ok = await post({ events: [{ event: 'quote_viewed', org: mine }] }, 'user');
    expect(ok.statusCode).toBe(202);
    expect(written()[0]).toMatchObject({ org: mine, actor: { type: 'user', id: USER_ID } });
  });

  it('is for people only, with at most 20 props each (SVC-11)', async () => {
    expect((await post({ events: [{ event: 'queue_opened' }] }, 'service')).statusCode).toBe(403);
    const props = Object.fromEntries(Array.from({ length: 21 }, (_, n) => [`p${n}`, n]));
    expect((await post({ events: [{ event: 'queue_opened', props }] })).statusCode).toBe(400);
  });

  it('limits how often one caller may send (SVC-11)', async () => {
    const instance = await app();
    const statuses: number[] = [];
    for (let n = 0; n <= EVENTS_PER_MINUTE; n += 1) {
      statuses.push((await send(instance, { events: [{ event: 'queue_opened' }] })).statusCode);
    }
    // Another caller has their own allowance.
    const other = await send(instance, { events: [{ event: 'queue_opened' }] }, 'user');
    await instance.close();
    expect(statuses.slice(0, EVENTS_PER_MINUTE).every((status) => status === 202)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    expect(other.statusCode).toBe(202);
  });
});

describe('Firehose sink', () => {
  const firehose = mockClient(FirehoseClient);
  afterEach(() => firehose.reset());
  const event = (n: number): AnalyticsEvent => ({
    id: `e${n}`,
    event: 'x_happened',
    actor: { type: 'system', id: null },
    org: null,
    props: {},
    at: '2026-10-13T00:00:00.000Z',
    requestId: null,
  });

  it('batches by 500 and retries only the records that failed', async () => {
    firehose
      .on(PutRecordBatchCommand)
      .resolvesOnce({ FailedPutCount: 1, RequestResponses: [{ ErrorCode: 'Throttled' }, {}] })
      .resolves({ FailedPutCount: 0, RequestResponses: [] });
    const sink = firehoseSink({ client: new FirehoseClient({}), streamName: 'events' });
    await sink.write(Array.from({ length: 502 }, (_, n) => event(n)));
    const calls = firehose.commandCalls(PutRecordBatchCommand);
    expect(calls.map((c) => c.args[0].input.Records?.length)).toEqual([500, 1, 2]);
    expect(new TextDecoder().decode(calls[0]?.args[0].input.Records?.[0]?.Data)).toMatch(/\n$/);
  });

  it('throws when Firehose keeps refusing', async () => {
    firehose
      .on(PutRecordBatchCommand)
      .resolves({ FailedPutCount: 1, RequestResponses: [{ ErrorCode: 'x' }] });
    const sink = firehoseSink({ client: new FirehoseClient({}), streamName: 'events' });
    await expect(sink.write([event(1)])).rejects.toThrow(/refused 1/);
  });
});

describe('config', () => {
  const env = {
    IDENTITY_URL: 'http://identity.internal',
    WORKERS_CLIENT_ID: 'svc_1',
    WORKERS_CLIENT_SECRET: 'x'.repeat(32),
  };
  it('writes files locally and needs Firehose in production', () => {
    expect(loadConfig(env).ANALYTICS_SINK).toBe('jsonl');
    expect(() => loadConfig({ ...env, ANALYTICS_SINK: 'firehose' })).toThrow(/FIREHOSE_STREAM/);
    expect(() => loadConfig({ ...env, NODE_ENV: 'production' })).toThrow(/ANALYTICS_SINK/);
    expect(
      loadConfig({
        ...env,
        NODE_ENV: 'production',
        ANALYTICS_SINK: 'firehose',
        FIREHOSE_STREAM: 's',
      }).FIREHOSE_STREAM,
    ).toBe('s');
  });
});
