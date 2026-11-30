// Payments' ad invoices (docs/design/sponsored-placement.md §6) with core-api's service token:
// issued once per statement, and read back with what the seller's payouts have recovered.
// Payments' refusals keep their code; an outage is a 503 and the statement waits.
import type { createPaymentsClient } from '@platform/contracts/clients/payments';
import { AppError } from '@platform/kernel';
import type { AdInvoiceGateway } from './statements';

const paymentsDown = () =>
  new AppError('PAYMENTS_UNAVAILABLE', 503, 'Payments are unavailable; try again shortly.');

export function paymentsAdInvoices(
  payments: ReturnType<typeof createPaymentsClient>,
): AdInvoiceGateway {
  const fail = (res: { response: Response; error?: unknown }) => {
    const error = (res.error as { error?: { code?: string; message?: string } } | undefined)?.error;
    if (res.response.status >= 500 || !error?.code) return paymentsDown();
    return new AppError(error.code, res.response.status, error.message ?? 'Payments refused.');
  };
  const reach = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call();
    } catch {
      throw paymentsDown();
    }
  };
  return {
    async issue(request) {
      const res = await reach(() =>
        payments.POST('/v1/ad-invoices', {
          body: {
            ...request,
            taxablePaise: request.taxablePaise.toString(),
            gstPaise: request.gstPaise.toString(),
          },
        }),
      );
      if (!res.data) throw fail(res);
      return { invoiceId: res.data.adInvoice.invoiceId, number: res.data.adInvoice.number };
    },
    async standing(statementRefs) {
      const res = await reach(() =>
        payments.GET('/v1/ad-invoices', {
          params: { query: { statementRefs: statementRefs.join(',') } },
        }),
      );
      if (!res.data) throw fail(res);
      return new Map(
        res.data.adInvoices.map((i) => [
          i.statementRef,
          { recoveredPaise: BigInt(i.recoveredPaise), status: i.status },
        ]),
      );
    },
  };
}

/** Without Payments configured: statements wait (§9). */
export const unavailableAdInvoices = (): AdInvoiceGateway => ({
  issue: () => Promise.reject(paymentsDown()),
  standing: () => Promise.reject(paymentsDown()),
});
