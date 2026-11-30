// Shared steps for hold tests: open an intent as Commerce, fund it with a capture webhook.
import { randomUUID } from 'node:crypto';
import type { PaymentsPaths } from '@platform/contracts/clients/payments';
import { asc } from 'drizzle-orm';
import { outboxEvents } from '../src/db/schema';
import { balanceOf } from '../src/ledger/journal';
import { CUSTOMER, type Harness } from './harness';

export async function openIntent(
  h: Harness,
  options: { amountPaise?: bigint; purposeRef?: string; key?: string } = {},
) {
  const res = await h.client('svc-commerce').POST('/v1/payment-intents', {
    params: { header: { 'idempotency-key': options.key ?? randomUUID() } },
    body: {
      customerRef: CUSTOMER,
      purpose: 'order',
      purposeRef: options.purposeRef ?? 'ord_1',
      amountPaise: (options.amountPaise ?? 1_180_000n).toString(),
    },
  });
  if (!res.data) throw new Error(`intent failed: ${JSON.stringify(res.error)}`);
  return res.data;
}

let payments = 0;

/** Opens an intent and captures it in full; returns the funded hold's ids. */
export async function fundedHold(h: Harness, amountPaise = 1_180_000n) {
  const { intent, hold } = await openIntent(h, { amountPaise });
  payments += 1;
  const providerPaymentRef = `pay_test_${payments}`;
  const sent = await h.webhook({
    type: 'payment.captured',
    providerOrderRef: intent.providerOrderRef,
    providerPaymentRef,
    amountPaise: amountPaise.toString(),
    method: 'upi',
  });
  if (sent.outcome !== 'processed') throw new Error(`capture not processed: ${sent.outcome}`);
  return { intent, hold, providerPaymentRef };
}

export const refundHold = (
  h: Harness,
  token: string,
  holdId: string,
  amountPaise: bigint,
  key: string = randomUUID(),
) =>
  h.client(token).POST('/v1/holds/{holdId}/refund', {
    params: { path: { holdId }, header: { 'idempotency-key': key } },
    body: { amountPaise: amountPaise.toString(), reason: 'Order cancelled' },
  });

export const balance = (h: Harness, account: string, partyRef?: string) =>
  balanceOf(h.service.db, { account, partyRef });

export async function eventTypes(h: Harness): Promise<string[]> {
  const rows = await h.service.db
    .select({ type: outboxEvents.type })
    .from(outboxEvents)
    .orderBy(asc(outboxEvents.createdAt), asc(outboxEvents.id));
  return rows.map((r) => r.type);
}

export const VENDOR = 'org_01M4T0000000000000000VEND1';
export const VENDOR_9_5 = 'org_01M4T0000000000000000VEND2';

export const kyc = (partyRef: string, gstClassification: 'registered' | 'unregistered') => ({
  partyRef,
  partyKind: 'vendor' as const,
  businessType: 'proprietorship' as const,
  legalName: 'Sharma Interiors',
  pan: 'ABCDE1234F',
  gstClassification,
  ...(gstClassification === 'registered' ? { gstin: '29ABCDE1234F1Z5' } : {}),
  email: 'accounts@sharma.example',
  bank: { accountNumber: '000123456789', ifsc: 'HDFC0001234', holderName: 'Sharma Interiors' },
});

/** Onboards a payee through Vendor Network and has the aggregator activate it. */
export async function activePayee(
  h: Harness,
  partyRef = VENDOR,
  gstClassification: 'registered' | 'unregistered' = 'registered',
) {
  const res = await h.client('svc-vendor-network').POST('/v1/sub-merchants', {
    body: kyc(partyRef, gstClassification),
  });
  if (!res.data) throw new Error(`onboarding failed: ${JSON.stringify(res.error)}`);
  const account = h.provider.accounts.get(partyRef);
  await h.webhook({
    type: 'submerchant.updated',
    providerAccountRef: account?.providerAccountRef as string,
    status: 'activated',
  });
  return account?.providerAccountRef as string;
}

/** The worked example in payments-ledger.md §5: vendor payable ₹1,05,600. */
export const WORKED = {
  payeeRef: VENDOR,
  payeeKind: 'vendor',
  gstClassification: 'registered',
  supplyPaise: '11800000',
  supplyTaxablePaise: '10000000',
  tdsPaise: '10000',
  tcsIgstPaise: '50000',
  commissionPaise: '1000000',
  commissionGstPaise: '180000',
} as const;

/** Finance retries a failed payout: one person asks, a second approves (SVC-8). */
export async function retryPayout(h: Harness, payoutId: string) {
  const at = { params: { path: { payoutId } } };
  const asked = await h.client('finance-1').POST('/v1/payouts/{payoutId}/retry', at);
  if (asked.error) return asked;
  return h.client('finance-2').POST('/v1/payouts/{payoutId}/retry/approve', at);
}

export type ReleaseBody =
  PaymentsPaths['/v1/holds/{holdId}/release']['post']['requestBody']['content']['application/json'];

export const releaseHold = (h: Harness, token: string, holdId: string, body: ReleaseBody) =>
  h.client(token).POST('/v1/holds/{holdId}/release', { params: { path: { holdId } }, body });
