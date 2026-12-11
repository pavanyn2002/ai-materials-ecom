// GST services without a database (docs/design/gst-services.md): the mock's e-way bills (one
// number per key, valid a day, refused while it is down), the provider that stands in where none
// is configured, the adapter the provider registry ships, and the lookup route's two failures:
// the records down is a 503 a person can retry; anything else is not passed off as one.
import type { AuthzOptions, Principal } from '@platform/authz';
import { createApp, type ZodApp } from '@platform/http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  GST_ADAPTERS,
  GstServicesUnavailableError,
  mockGstServices,
  registerGstRoutes,
  unavailableGstServices,
  type EwayBillRequest,
  type GstServices,
} from '../src/modules/gst';

const NOW = new Date('2026-12-11T06:00:00.000Z');
const DAY_MS = 24 * 3_600_000;
const GSTIN_OK = '29ABCPE1234F1Z5';

const bill = (key: string): EwayBillRequest =>
  ({
    key,
    invoice: {
      number: 'INV-1',
      date: '2026-12-11',
      supplierGstin: GSTIN_OK,
      recipientGstin: null,
      lines: [],
      cgstPaise: 0n,
      sgstPaise: 0n,
      igstPaise: 0n,
    },
    fromPincode: '560058',
    toPincode: '560001',
    vehicleNumber: 'KA01AB1234',
  }) as unknown as EwayBillRequest;

describe('the mock GST services', () => {
  it('gives one e-way bill number per key, valid for a day from its clock', async () => {
    const mock = mockGstServices({ now: () => NOW });

    const first = await mock.generateEwayBill(bill('con_1'));
    const again = await mock.generateEwayBill(bill('con_1'));
    const other = await mock.generateEwayBill(bill('con_2'));

    expect(first.number).toMatch(/^\d{12}$/);
    expect(again.number).toBe(first.number);
    expect(other.number).not.toBe(first.number);
    expect(first.validUntil).toEqual(new Date(NOW.getTime() + DAY_MS));
    expect(mock.calls).toBe(3);
    expect([...mock.bills]).toEqual([
      ['con_1', first.number],
      ['con_2', other.number],
    ]);
  });

  it('uses the time now when it is given no clock', async () => {
    const before = Date.now();
    const { validUntil } = await mockGstServices().generateEwayBill(bill('con_1'));
    expect(validUntil.getTime()).toBeGreaterThanOrEqual(before + DAY_MS);
    expect(validUntil.getTime()).toBeLessThanOrEqual(Date.now() + DAY_MS);
  });

  it('refuses both calls while it is down, and counts no bill', async () => {
    const mock = mockGstServices({ now: () => NOW });
    mock.down = true;

    await expect(mock.generateEwayBill(bill('con_1'))).rejects.toBeInstanceOf(
      GstServicesUnavailableError,
    );
    await expect(mock.lookupGstin(GSTIN_OK)).rejects.toBeInstanceOf(GstServicesUnavailableError);
    expect(mock.calls).toBe(0);
    expect(mock.bills.size).toBe(0);
  });
});

describe('where no GST provider is configured', () => {
  it('refuses every call as unavailable, to be tried again', async () => {
    const none = unavailableGstServices();
    expect(none.name).toBe('unavailable');
    await expect(none.lookupGstin(GSTIN_OK)).rejects.toBeInstanceOf(GstServicesUnavailableError);
    await expect(none.generateEwayBill(bill('con_1'))).rejects.toThrow(
      'No GST services provider is configured.',
    );
  });
});

describe('the GST adapter this release ships', () => {
  it('is the mock alone: no secrets, no webhooks, never for production', async () => {
    expect(GST_ADAPTERS).toHaveLength(1);
    const [adapter] = GST_ADAPTERS;
    expect(adapter).toMatchObject({
      kind: 'gst_lookup',
      name: 'mock',
      production: false,
      webhooks: false,
      secretNames: [],
      capabilities: ['gstin_lookup', 'eway_bills'],
    });
    expect(adapter!.configSchema.safeParse({}).success).toBe(true);
    expect(adapter!.configSchema.safeParse({ url: 'https://example.test' }).success).toBe(false);

    const made = adapter!.create({ clock: { now: () => NOW } } as never);
    expect(made.name).toBe('mock');
    expect((await made.generateEwayBill(bill('con_1'))).validUntil).toEqual(
      new Date(NOW.getTime() + DAY_MS),
    );
    await expect(adapter!.test({} as never)).resolves.toBeUndefined();
  });
});

describe('GET /v1/gst/gstins/:gstin when the records fail', () => {
  const person: Principal = {
    kind: 'user',
    userId: 'usr_1',
    sessionId: 'ses_1',
    memberships: [],
    permissions: [],
  };
  const auth: AuthzOptions = {
    authenticate: async (token) => (token === 'person-token' ? person : null),
  };
  let failure: Error | null = null;
  const gst: GstServices = {
    name: 'scripted',
    async lookupGstin() {
      if (failure) throw failure;
      return {
        status: 'not_found',
        legalName: null,
        tradeName: null,
        address: null,
        stateCode: null,
      };
    },
    generateEwayBill: unavailableGstServices().generateEwayBill,
  };
  let app: ZodApp;

  beforeAll(async () => {
    app = await createApp({ service: 'core-api', title: 'GST', logger: false, auth }, (api) =>
      registerGstRoutes(api, gst),
    );
    await app.ready();
  });
  afterAll(() => app.close());

  const lookup = (token?: string) =>
    app.inject({
      method: 'GET',
      url: `/v1/gst/gstins/${GSTIN_OK}`,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });

  it('answers with the record and the GSTIN asked for', async () => {
    failure = null;
    const res = await lookup('person-token');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ gstin: GSTIN_OK, status: 'not_found', legalName: null });
  });

  it('is a 503 to try again when the provider is down, and nobody’s without a session', async () => {
    failure = new GstServicesUnavailableError();
    const res = await lookup('person-token');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ error: { code: 'GST_SERVICES_UNAVAILABLE' } });
    expect((await lookup()).statusCode).toBe(401);
  });

  it('does not pass any other failure off as an outage, nor show what it said', async () => {
    failure = new Error('column "gstin" does not exist');
    const res = await lookup('person-token');
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('column');
    expect(res.json().error.code).not.toBe('GST_SERVICES_UNAVAILABLE');
  });
});
