// The GSTIN lookup (docs/design/gst-services.md §3): a signed-in person fills an application from
// the GST records; a malformed GSTIN, a stranger and an unreachable provider are refused.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const lookup = (gstin: string, token = 'org-owner') =>
  h.client(token).GET('/v1/gst/gstins/{gstin}', { params: { path: { gstin } } });

describe('GSTIN lookup', () => {
  it('fills the legal name, trade name, address and state of an active GSTIN', async () => {
    const res = await lookup('29ABCPE1234F1Z5');
    expect(res.data, JSON.stringify(res.error)).toMatchObject({
      gstin: '29ABCPE1234F1Z5',
      status: 'active',
      legalName: expect.stringContaining('ABCPE'),
      tradeName: expect.any(String),
      address: { city: 'Bengaluru', state: 'KA', pincode: '560058' },
      stateCode: '29',
    });
  });

  it('says which GSTINs cannot be used', async () => {
    expect((await lookup('29ABCPE9999F1Z5')).data?.status).toBe('cancelled');
    expect((await lookup('29ABCPE8888F1Z5')).data?.status).toBe('suspended');
    expect((await lookup('29ABCPE0000F1Z5')).data).toMatchObject({
      status: 'not_found',
      legalName: null,
      address: null,
    });
  });

  it('refuses a malformed GSTIN, a stranger, and answers 503 when the records are down', async () => {
    expect((await lookup('29ABCPE1234F1Z')).response.status).toBe(400);
    const stranger = await h
      .client()
      .GET('/v1/gst/gstins/{gstin}', { params: { path: { gstin: '29ABCPE1234F1Z5' } } });
    expect(stranger.response.status).toBe(401);
    h.gst.down = true;
    const down = await lookup('29ABCPE1234F1Z5');
    expect(down.response.status).toBe(503);
    expect(down.error?.error.code).toBe('GST_SERVICES_UNAVAILABLE');
  });

  it('allows each person 30 lookups an hour, whoever else looks (R2-70, AFT-1)', async () => {
    // A person no earlier test looked up as (the limiter's window outlives a test).
    for (let i = 0; i < 30; i += 1) {
      expect((await lookup('29ABCPE1234F1Z5', 'household-owner')).response.status).toBe(200);
    }
    expect((await lookup('29ABCPE1234F1Z5', 'household-owner')).response.status).toBe(429);
    // Another person (from the same server address) still has theirs.
    expect((await lookup('29ABCPE1234F1Z5', 'staff-ops')).response.status).toBe(200);
  });
});
