// Payments' ad invoices in memory (docs/design/sponsored-placement.md §6), for the harness: issued
// once per statement like Payments, with what each one has recovered from payouts set by a test.
import { AppError } from '@platform/kernel';
import type { AdInvoiceGateway, AdInvoiceRequest } from '../src/modules/ads';

/** `ADS_CLICK_KEY` in tests: what Search would sign with. */
export const ADS_CLICK_KEY = Buffer.alloc(32, 9).toString('base64');

type Standing = { recoveredPaise: bigint; status: 'open' | 'recovered' };

export function fakeAdInvoices() {
  const issued = new Map<string, AdInvoiceRequest & { invoiceId: string; number: string }>();
  const recovered = new Map<string, bigint>();
  const unavailable = () => new AppError('PAYMENTS_UNAVAILABLE', 503, 'Payments is down.');
  const fake = {
    issued,
    recovered,
    down: false,
    calls: 0,
    async issue(request: AdInvoiceRequest) {
      fake.calls += 1;
      if (fake.down) throw unavailable();
      const known = issued.get(request.statementRef);
      if (known) return { invoiceId: known.invoiceId, number: known.number };
      const n = issued.size + 1;
      const invoiceId = `inv_${String(n).padStart(26, '0')}`;
      const number = `PF/2627/${String(n).padStart(6, '0')}`;
      issued.set(request.statementRef, { ...request, invoiceId, number });
      return { invoiceId, number };
    },
    async standing(refs: readonly string[]) {
      if (fake.down) throw unavailable();
      const out = new Map<string, Standing>();
      for (const ref of refs) {
        const row = issued.get(ref);
        if (!row) continue;
        const paid = recovered.get(ref) ?? 0n;
        const total = row.taxablePaise + row.gstPaise;
        out.set(ref, { recoveredPaise: paid, status: paid === total ? 'recovered' : 'open' });
      }
      return out;
    },
    reset() {
      issued.clear();
      recovered.clear();
      fake.down = false;
      fake.calls = 0;
    },
  } satisfies AdInvoiceGateway & Record<string, unknown>;
  return fake;
}
