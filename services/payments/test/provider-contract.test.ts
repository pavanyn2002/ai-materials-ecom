// One contract every aggregator adapter must meet (payments-ledger.md §7). It runs against the
// mock always, and against Razorpay test mode when RAZORPAY_TEST_KEY_ID and
// RAZORPAY_TEST_KEY_SECRET are set (a CI secret); otherwise that half is skipped.
import { describe, expect, it } from 'vitest';
import { MockProvider } from '../src/providers/mock';
import { RazorpayProvider } from '../src/providers/razorpay';
import type { PaymentProvider } from '../src/providers/types';

function contract(name: string, make: () => PaymentProvider, enabled: boolean) {
  describe.skipIf(!enabled)(`${name} meets the provider contract`, () => {
    it('opens an order the customer can pay', async () => {
      const provider = make();
      const order = await provider.createOrder({
        intentId: `pi_contract_${Date.now()}`,
        amountPaise: 10_000n,
        customerRef: 'usr_contract',
      });
      expect(order.providerOrderRef).toBeTruthy();
      expect(order.checkout.provider).toBe(provider.name);
    });

    it('refuses an unsigned webhook before parsing it', () => {
      const result = make().verifyWebhook(Buffer.from('{"not":"signed"}'), {}, new Date());
      expect(result.valid).toBe(false);
    });

    it('returns a settlement report for a day with nothing settled', async () => {
      const lines = await make().fetchSettlementReport('2020-01-01');
      expect(Array.isArray(lines)).toBe(true);
    });
  });
}

contract('MockProvider', () => new MockProvider('contract-test-secret-0000'), true);

const keyId = process.env.RAZORPAY_TEST_KEY_ID;
const keySecret = process.env.RAZORPAY_TEST_KEY_SECRET;
contract(
  'RazorpayProvider (test mode)',
  () =>
    new RazorpayProvider({
      keyId: keyId ?? '',
      keySecret: keySecret ?? '',
      webhookSecret: process.env.RAZORPAY_TEST_WEBHOOK_SECRET ?? 'unused-in-contract-0000',
    }),
  Boolean(keyId && keySecret),
);
