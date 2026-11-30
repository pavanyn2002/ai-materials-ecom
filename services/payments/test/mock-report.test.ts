// The mock aggregator's own settlement report for a local launch rehearsal (docs/rehearsals/;
// Payments' RECONCILE_TODAY): it reports each capture and each settled transfer it announced, on
// their IST day; without the option, and wherever a test puts a day's lines, it reports only those.
import { describe, expect, it } from 'vitest';
import { MockProvider } from '../src/providers/mock';

const SECRET = 'mock-report-secret-0000';
const AT = new Date('2026-10-13T06:00:00Z');
const DAY = '2026-10-13';

async function trade(provider: MockProvider) {
  const hook = provider.webhook(
    {
      type: 'payment.captured',
      providerOrderRef: 'order_1',
      providerPaymentRef: 'pay_1',
      amountPaise: '118000',
      method: 'upi',
    },
    { eventId: 'evt_1', at: AT },
  );
  provider.verifyWebhook(Buffer.from(hook.body), hook.headers, AT);
  const { providerTransferRef } = await provider.createTransfer({
    payoutId: 'po_1',
    attemptKey: 'po_1:1',
    linkedAccountRef: 'acc_1',
    amountPaise: 100000n,
  });
  const settled = provider.webhook(
    { type: 'transfer.settled', payoutId: 'po_1', providerTransferRef },
    { eventId: 'evt_2', at: AT },
  );
  provider.verifyWebhook(Buffer.from(settled.body), settled.headers, AT);
  return providerTransferRef;
}

describe('the mock aggregator’s own report (local rehearsals)', () => {
  it('reports each capture and each settled transfer announced, on their day', async () => {
    const provider = new MockProvider(SECRET, { keepsReport: true });
    // A transfer made but not settled is not reported.
    await provider.createTransfer({
      payoutId: 'po_2',
      attemptKey: 'po_2:1',
      linkedAccountRef: 'acc_1',
      amountPaise: 5000n,
    });
    const transfer = await trade(provider);
    const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    const lines = [
      ...(await provider.fetchSettlementReport(DAY)),
      ...(await provider.fetchSettlementReport(today)),
    ];
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'payment', providerRef: 'pay_1', amountPaise: 118000n }),
        expect.objectContaining({ type: 'transfer', providerRef: transfer, amountPaise: 100000n }),
      ]),
    );
    expect(lines).toHaveLength(2);
    // A test's own lines for a day stand instead.
    provider.reports.set(DAY, []);
    expect(await provider.fetchSettlementReport(DAY)).toEqual([]);
  });

  it('keeps nothing unless asked', async () => {
    const provider = new MockProvider(SECRET);
    await trade(provider);
    const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    expect(await provider.fetchSettlementReport(DAY)).toEqual([]);
    expect(await provider.fetchSettlementReport(today)).toEqual([]);
  });
});
