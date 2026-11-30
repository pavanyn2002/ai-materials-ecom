// The edition in Payments (docs/design/editions.md §4.3): each single product refuses the other's
// hold purposes, custody and features with FEATURE_OFF (403), naming the part, and keeps its own;
// Combined refuses nothing (E4: every other test here runs in Combined).
import { randomUUID } from 'node:crypto';
import type { Edition } from '@platform/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import type { HoldPurpose } from '../src/db/schema';
import { assertIntentOn, PURPOSE_PARTS, routePart } from '../src/edition';
import { createServices } from '../src/services';
import { CUSTOMER, startHarness, type Harness } from './harness';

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

const ALL_PURPOSES = Object.keys(PURPOSE_PARTS) as HoldPurpose[];
const HOLD = 'hld_01M4T00000000000000000ED01';

/** Runs `use` against Payments built for this edition, as server.ts builds it. */
async function inEdition(edition: Edition, use: (app: Harness['app']) => Promise<void>) {
  const deps = { ...h.deps, edition };
  const app = await buildApp(deps, createServices(deps));
  try {
    await use(app);
  } finally {
    await app.close();
  }
}

const call = (
  app: Harness['app'],
  method: 'GET' | 'POST',
  url: string,
  token: string,
  payload?: Record<string, unknown>,
) =>
  app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${token}`, 'idempotency-key': randomUUID() },
    ...(payload ? { payload } : {}),
  });

const intent = (app: Harness['app'], body: Record<string, unknown>) =>
  call(app, 'POST', '/v1/payment-intents', 'svc-commerce', {
    customerRef: CUSTOMER,
    amountPaise: '50000',
    ...body,
  });

function expectOff(res: { statusCode: number; json: () => unknown }, part: string) {
  expect(res.statusCode).toBe(403);
  expect((res.json() as { error: unknown }).error).toMatchObject({
    code: 'FEATURE_OFF',
    details: { part },
  });
}

describe('what each edition refuses (unit)', () => {
  it('refuses nothing in Combined', () => {
    for (const purpose of ALL_PURPOSES) {
      expect(() => assertIntentOn('combined', { purpose })).not.toThrow();
    }
    for (const method of ['bank_escrow', 'supplier_credit', 'bank_transfer', 'checkout']) {
      expect(() => assertIntentOn('combined', { purpose: 'order', method })).not.toThrow();
    }
  });

  it('keeps each product’s purposes and refuses the other’s', () => {
    const on = (edition: Edition) =>
      ALL_PURPOSES.filter((purpose) => {
        try {
          assertIntentOn(edition, { purpose });
          return true;
        } catch {
          return false;
        }
      });
    expect(on('materials')).toEqual(['order']);
    expect(on('projects').sort()).toEqual(
      [
        'design_fee',
        'enquiry_booking',
        'inspection',
        'milestone',
        'payment_link',
        'quick_job',
      ].sort(),
    );
    expect(() =>
      assertIntentOn('projects', { purpose: 'milestone', method: 'bank_escrow' }),
    ).not.toThrow();
    expect(() =>
      assertIntentOn('materials', { purpose: 'order', method: 'bank_escrow' }),
    ).toThrow();
    expect(() =>
      assertIntentOn('projects', { purpose: 'quick_job', method: 'supplier_credit' }),
    ).toThrow();
    expect(() =>
      assertIntentOn('projects', { purpose: 'quick_job', method: 'bank_transfer' }),
    ).not.toThrow();
  });

  it('names the part of each product’s routes and none of the shared base', () => {
    expect(routePart('GET', '/v1/escrow/statements/:statementId')).toBe('projects');
    expect(routePart('POST', '/v1/subscriptions/:subscriptionId/cancel')).toBe('network.pro');
    expect(routePart('POST', '/v1/wage-payouts')).toBe('labour');
    expect(routePart('POST', '/v1/payment-links')).toBe('toolkit');
    expect(routePart('GET', '/v1/payment-links')).toBeNull();
    expect(routePart('POST', '/v1/holds/:holdId/top-ups')).toBe('commerce');
    expect(routePart('GET', '/v1/ad-invoices')).toBe('ads');
    for (const shared of [
      '/v1/payment-intents',
      // The EMI calculator's plans (editions.md E-D7).
      '/v1/checkout-options',
      '/v1/holds/:holdId',
      '/v1/holds/:holdId/refund',
      '/v1/invoices',
      '/v1/ledger/export',
      '/v1/tax/gstr8',
      '/v1/health',
    ]) {
      expect(routePart('POST', shared)).toBeNull();
      expect(routePart('GET', shared)).toBeNull();
    }
  });
});

describe('a Materials deployment (editions.md §4.3)', () => {
  it('refuses Projects’ holds, escrow, Pro billing, wage payouts and payment links', async () => {
    await inEdition('materials', async (app) => {
      expectOff(await intent(app, { purpose: 'milestone', purposeRef: 'pms_1' }), 'projects');
      expectOff(await intent(app, { purpose: 'design_fee', purposeRef: 'dfm_1' }), 'design');
      expectOff(
        await intent(app, { purpose: 'enquiry_booking', purposeRef: 'enq_1' }),
        'enquiries',
      );
      // An installation's quick job on a store checkout is a link, off with Projects (§5 L1).
      expectOff(
        await intent(app, {
          purpose: 'order',
          purposeRef: 'chk_1',
          shares: [
            { purposeRef: 'ord_1', amountPaise: '40000' },
            { purposeRef: 'qjb_1', amountPaise: '10000', purpose: 'quick_job' },
          ],
        }),
        'projects',
      );
      expectOff(await call(app, 'GET', '/v1/escrow/statements', 'finance-1'), 'projects');
      expectOff(await call(app, 'POST', '/v1/subscriptions', 'svc-core-api', {}), 'network.pro');
      expectOff(await call(app, 'POST', '/v1/wage-payouts', 'svc-wages', {}), 'labour');
      expectOff(await call(app, 'POST', '/v1/payment-links', 'svc-core-api', {}), 'toolkit');

      const order = await intent(app, { purpose: 'order', purposeRef: 'ord_materials' });
      expect(order.statusCode, order.body).toBe(201);
      expect((await call(app, 'GET', '/v1/checkout-options', 'svc-commerce')).statusCode).not.toBe(
        403,
      );
    });
  });
});

describe('a Projects deployment (editions.md §4.3)', () => {
  it('refuses orders, supplier credit, top-ups, transfer credits, goods and ad invoices', async () => {
    await inEdition('projects', async (app) => {
      expectOff(await intent(app, { purpose: 'order', purposeRef: 'ord_1' }), 'commerce');
      expectOff(
        await call(app, 'POST', `/v1/holds/${HOLD}/top-ups`, 'svc-commerce', {}),
        'commerce',
      );
      expectOff(
        await call(
          app,
          'GET',
          '/v1/payment-intents/pi_01M4T00000000000000000ED01/credits',
          'svc-commerce',
        ),
        'commerce',
      );
      expectOff(
        await call(
          app,
          'POST',
          '/v1/payment-intents/pi_01M4T00000000000000000ED01/supplier-credit/settle',
          'svc-commerce',
        ),
        'commerce',
      );
      expectOff(
        await call(app, 'POST', `/v1/holds/${HOLD}/supply-invoice`, 'svc-commerce', {}),
        'commerce',
      );
      expectOff(await call(app, 'POST', '/v1/ad-invoices', 'svc-commerce', {}), 'ads');

      const job = await intent(app, { purpose: 'quick_job', purposeRef: 'qjb_projects' });
      expect(job.statusCode, job.body).toBe(201);
      const milestone = await intent(app, { purpose: 'milestone', purposeRef: 'pms_projects' });
      expect(milestone.statusCode, milestone.body).toBe(201);
    });
  });

  it("answers the EMI calculator's plans and pay-later, without the store's bank offers (E-D7)", async () => {
    await inEdition('projects', async (app) => {
      const res = await call(app, 'GET', '/v1/checkout-options', 'svc-commerce');
      expect(res.statusCode, res.body).toBe(200);
      const options = res.json() as { emiPlans: unknown[]; payLater: unknown[]; offers: unknown[] };
      expect(options.emiPlans.length).toBeGreaterThan(0);
      expect(options.payLater.length).toBeGreaterThan(0);
      expect(options.offers).toEqual([]);
    });
    // Combined keeps the offers (E4).
    const combined = await call(h.app, 'GET', '/v1/checkout-options', 'svc-commerce');
    expect((combined.json() as { offers: unknown[] }).offers.length).toBeGreaterThan(0);
  });
});
