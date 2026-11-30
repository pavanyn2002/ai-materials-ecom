// The Payments-backed payout gateway (docs/design/network.md §6): Payments' refusals pass through,
// its outages and network failures become 503, and a missing account reads as none.
import { createPaymentsClient } from '@platform/contracts/clients/payments';
import { describe, expect, it } from 'vitest';
import {
  paymentsPayoutGateway,
  unavailablePayoutGateway,
  type Onboarding,
} from '../src/modules/network';

const ORG = 'org_01M4T00000000000000000000A';
const onboarding: Onboarding = {
  partyRef: ORG,
  partyKind: 'vendor',
  businessType: 'proprietorship',
  legalName: 'Ravi Kumar',
  pan: 'ABCPE1234F',
  gstClassification: 'unregistered',
  email: 'accounts@ravi.example',
  bank: { accountNumber: '000123456789', ifsc: 'HDFC0001234', holderName: 'Ravi Kumar' },
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const account = {
  partyRef: ORG,
  partyKind: 'vendor',
  status: 'created',
  providerAccountRef: 'acc_1',
  bankLast4: '6789',
  gstClassification: 'unregistered',
  gstin: null,
  activatedAt: null,
  createdAt: '2026-10-14T06:00:00.000Z',
};

function gateway(respond: (request: Request) => Response | Promise<Response>) {
  const seen: Request[] = [];
  const payments = createPaymentsClient({
    baseUrl: 'http://payments.test',
    getToken: () => 'service-token',
    fetch: async (request: Request) => {
      seen.push(request);
      return respond(request);
    },
  });
  return { gateway: paymentsPayoutGateway(payments), seen };
}

describe('the Payments payout gateway', () => {
  it('onboards with the service token and reads the status back', async () => {
    const { gateway: g, seen } = gateway((request) =>
      request.method === 'POST'
        ? json(201, account)
        : json(200, { ...account, status: 'activated' }),
    );
    expect(await g.onboard(onboarding)).toEqual({ status: 'created', bankLast4: '6789' });
    expect(await g.status(ORG)).toBe('activated');
    expect(seen[0]?.headers.get('authorization')).toBe('Bearer service-token');
    expect(await seen[0]?.clone().json()).toMatchObject({ partyRef: ORG, pan: 'ABCPE1234F' });
  });

  it("passes Payments' refusals through and turns outages into 503", async () => {
    const refused = gateway(() =>
      json(409, { error: { code: 'SUBMERCHANT_EXISTS', message: 'Different details.' } }),
    );
    await expect(refused.gateway.onboard(onboarding)).rejects.toMatchObject({
      code: 'SUBMERCHANT_EXISTS',
      status: 409,
    });
    const down = gateway(() =>
      json(503, { error: { code: 'PROVIDER_UNAVAILABLE', message: 'x' } }),
    );
    await expect(down.gateway.onboard(onboarding)).rejects.toMatchObject({
      code: 'PAYMENTS_UNAVAILABLE',
      status: 503,
    });
    const unreachable = gateway(() => {
      throw new TypeError('fetch failed');
    });
    await expect(unreachable.gateway.status(ORG)).rejects.toMatchObject({
      code: 'PAYMENTS_UNAVAILABLE',
    });
    const missing = gateway(() => json(404, { error: { code: 'NOT_FOUND', message: 'x' } }));
    expect(await missing.gateway.status(ORG)).toBeNull();
  });

  it('marks a changed party outdated and replaces its sub-merchant (SVC-17)', async () => {
    const { gateway: g, seen } = gateway((request) =>
      request.url.endsWith('/outdated')
        ? json(200, { ...account, outdatedAt: '2026-10-14T06:00:00.000Z' })
        : json(200, { ...account, providerAccountRef: 'acc_2', bankLast4: '8777' }),
    );
    await g.outdate(ORG);
    const changed = {
      ...onboarding,
      legalName: 'Ravi Kumar Constructions',
      bank: { ...onboarding.bank, accountNumber: '000999888777' },
    };
    expect(await g.replace(changed)).toEqual({ status: 'created', bankLast4: '8777' });
    expect(seen.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      `POST /v1/sub-merchants/${ORG}/outdated`,
      `POST /v1/sub-merchants/${ORG}/replace`,
    ]);
    const body = (await seen[1]?.clone().json()) as Record<string, unknown>;
    expect(body).toMatchObject({ legalName: 'Ravi Kumar Constructions', pan: 'ABCPE1234F' });
    expect(body).not.toHaveProperty('partyRef');

    // A party Payments never onboarded has nothing to stop; its refusals pass through.
    const missing = gateway(() => json(404, { error: { code: 'NOT_FOUND', message: 'x' } }));
    await expect(missing.gateway.outdate(ORG)).resolves.toBeUndefined();
    const down = gateway(() =>
      json(503, { error: { code: 'PROVIDER_UNAVAILABLE', message: 'x' } }),
    );
    await expect(down.gateway.outdate(ORG)).rejects.toMatchObject({ code: 'PAYMENTS_UNAVAILABLE' });
    await expect(down.gateway.replace(changed)).rejects.toMatchObject({
      code: 'PAYMENTS_UNAVAILABLE',
    });
  });

  it('is unavailable where Payments is not configured', async () => {
    const none = unavailablePayoutGateway();
    await expect(none.onboard(onboarding)).rejects.toMatchObject({ code: 'PAYMENTS_UNAVAILABLE' });
    await expect(none.replace(onboarding)).rejects.toMatchObject({ code: 'PAYMENTS_UNAVAILABLE' });
    await expect(none.outdate(ORG)).resolves.toBeUndefined();
    expect(await none.status(ORG)).toBeNull();
  });
});
