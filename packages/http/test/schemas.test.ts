import { stateMachine } from '@platform/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp, IsoDate, Paise, PositivePaise, SignedPaise, type ZodApp } from '../src/index';

const accepts = (schema: z.ZodType, value: string) => schema.safeParse(value).success;

describe('Paise', () => {
  it('takes whole paise as digits up to 15 long', () => {
    for (const ok of ['0', '1', '9900', '999999999999999']) expect(accepts(Paise, ok)).toBe(true);
  });

  it('refuses a sign, a fraction, a leading zero, spaces and more than 15 digits', () => {
    for (const bad of ['-1', '1.5', '01', ' 1', '', '1e3', '1000000000000000']) {
      expect(accepts(Paise, bad)).toBe(false);
    }
  });

  it('has a positive form without zero', () => {
    expect(accepts(PositivePaise, '1')).toBe(true);
    expect(accepts(PositivePaise, '0')).toBe(false);
    expect(accepts(PositivePaise, '-5')).toBe(false);
  });

  it('has a signed form for amounts that may be owed back', () => {
    for (const ok of ['0', '-1', '250', '-999999999999999']) {
      expect(accepts(SignedPaise, ok)).toBe(true);
    }
    for (const bad of ['-0', '+1', '-01', '1.0']) expect(accepts(SignedPaise, bad)).toBe(false);
  });
});

describe('IsoDate', () => {
  it('takes a calendar day that exists, and nothing else', () => {
    expect(accepts(IsoDate, '2026-10-29')).toBe(true);
    for (const bad of ['2026-13-01', '2026-02-30', '29-10-2026', '2026-10-29T00:00:00Z']) {
      expect(accepts(IsoDate, bad)).toBe(false);
    }
  });
});

describe('a response typed from a state machine', () => {
  const DOOR = stateMachine<'open' | 'shut'>('door', { open: ['shut'], shut: ['open'] });
  let app: ZodApp;

  beforeAll(async () => {
    const auth = { authenticate: async () => null };
    app = await createApp({ service: 'sample', title: 'Sample', logger: false, auth }, (api) => {
      for (const [path, status] of [
        ['/v1/door', 'open'],
        ['/v1/door-ajar', 'ajar'],
      ] as const) {
        api.get(
          path,
          {
            config: { auth: { public: true } },
            schema: {
              operationId: path === '/v1/door' ? 'door' : 'doorAjar',
              response: { 200: z.object({ status: z.enum(DOOR.states), dueOn: IsoDate }) },
            },
          },
          async () => ({ status: status as 'open', dueOn: '2026-10-29' }),
        );
      }
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('documents the machine’s states as the enum', () => {
    const doc = app.swagger() as {
      paths: Record<string, { get: { responses: Record<string, unknown> } }>;
    };
    const ok = doc.paths['/v1/door']?.get.responses['200'] as {
      content: { 'application/json': { schema: { properties: { status: { enum: string[] } } } } };
    };
    expect(ok.content['application/json'].schema.properties.status.enum).toEqual(['open', 'shut']);
  });

  it('serves a known state', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/door' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'open', dueOn: '2026-10-29' });
  });

  it('fails a response carrying a state the machine does not have (INTERNAL, 500)', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/door-ajar' });
    expect(res.statusCode).toBe(500);
    expect(res.json().error.code).toBe('INTERNAL');
  });
});
