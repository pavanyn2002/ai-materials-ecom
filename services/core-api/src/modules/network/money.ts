// A vendor's money as Pro shows it (docs/design/pro-app.md §4, V8): the month's statement,
// invoices and payment links, read from Payments with core-api's service token. Network gates
// them: the organisation must be a party, and only a verified one creates payment links.
import type { createPaymentsClient, PaymentsPaths } from '@platform/contracts/clients/payments';
import { AppError } from '@platform/kernel';
import { partyNotFound, type Actor, type Store } from './store';

type Ok<P extends keyof PaymentsPaths, M extends 'get' | 'post'> = PaymentsPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : PaymentsPaths[P][M] extends { responses: { 201: { content: { 'application/json': infer T } } } }
    ? T
    : never;

export type Statement = Ok<'/v1/parties/{partyRef}/statement', 'get'>;
/** A seller's GST month (seller-hub.md §9 Q9): its supplies, credit notes, HSN summary and TCS. */
export type GstReport = Ok<'/v1/parties/{partyRef}/gst-report', 'get'>;
export type Invoice = Ok<'/v1/invoices', 'get'>['invoices'][number];
export type PaymentLink = Ok<'/v1/payment-links/{linkId}', 'get'>;

export interface LinkInput {
  amountPaise: string;
  description: string;
  /** The vendor's own reference for the job, e.g. the client's name or an invoice number. */
  reference: string;
  /** Payments' `payments.links.default_days` when left out (configuration.md S3). */
  expiresInDays?: number | undefined;
}

/** Payments' payee reads and links for one organisation. */
export interface MoneyGateway {
  statement(partyRef: string, month: string): Promise<Statement>;
  gstReport(partyRef: string, month: string): Promise<GstReport>;
  invoices(partyRef: string): Promise<Invoice[]>;
  links(partyRef: string): Promise<PaymentLink[]>;
  createLink(partyRef: string, input: LinkInput): Promise<PaymentLink>;
}

const paymentsDown = () =>
  new AppError('PAYMENTS_UNAVAILABLE', 503, 'Money is unavailable just now; try again shortly.');

/** Payments over HTTP with core-api's service token (payments:payee:read, :invoice:read, :link:create). */
export function paymentsMoneyGateway(
  payments: ReturnType<typeof createPaymentsClient>,
): MoneyGateway {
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
    async statement(partyRef, month) {
      const res = await reach(() =>
        payments.GET('/v1/parties/{partyRef}/statement', {
          params: { path: { partyRef }, query: { month } },
        }),
      );
      if (!res.data) throw fail(res);
      return res.data;
    },
    async gstReport(partyRef, month) {
      const res = await reach(() =>
        payments.GET('/v1/parties/{partyRef}/gst-report', {
          params: { path: { partyRef }, query: { month } },
        }),
      );
      if (!res.data) throw fail(res);
      return res.data;
    },
    async invoices(partyRef) {
      const res = await reach(() =>
        payments.GET('/v1/invoices', { params: { query: { payeeRef: partyRef } } }),
      );
      if (!res.data) throw fail(res);
      return res.data.invoices;
    },
    async links(partyRef) {
      const res = await reach(() =>
        payments.GET('/v1/payment-links', {
          params: { query: { payeeRef: partyRef as `org_${string}` } },
        }),
      );
      if (!res.data) throw fail(res);
      return res.data.links;
    },
    async createLink(partyRef, input) {
      const res = await reach(() =>
        payments.POST('/v1/payment-links', {
          body: {
            payeeRef: partyRef as `org_${string}`,
            amountPaise: input.amountPaise,
            purposeRef: input.reference,
            description: input.description,
            ...(input.expiresInDays === undefined ? {} : { expiresInDays: input.expiresInDays }),
          },
        }),
      );
      if (!res.data) throw fail(res);
      return res.data;
    },
  };
}

/** Where PAYMENTS_URL is not set: money reads fail as an outage would. */
export function unavailableMoneyGateway(): MoneyGateway {
  const down = async (): Promise<never> => {
    throw paymentsDown();
  };
  return { statement: down, gstReport: down, invoices: down, links: down, createLink: down };
}

export function createMoneyService(store: Store, gateway: MoneyGateway) {
  /** V8: only an organisation that applied has money here. */
  async function partyOf(orgId: string) {
    const party = await store.find(orgId);
    if (!party) throw partyNotFound();
    return party;
  }

  return {
    async statement(orgId: string, month: string) {
      await partyOf(orgId);
      return gateway.statement(orgId, month);
    },

    async gstReport(orgId: string, month: string) {
      await partyOf(orgId);
      return gateway.gstReport(orgId, month);
    },

    async invoices(orgId: string) {
      await partyOf(orgId);
      return gateway.invoices(orgId);
    },

    async paymentLinks(orgId: string) {
      await partyOf(orgId);
      return gateway.links(orgId);
    },

    /** V8 and compliance §5.2: a verified party; Payments checks the payout account is active. */
    async createPaymentLink(orgId: string, input: LinkInput, actor: Actor) {
      // `tkl_…` names the toolkit's own links (toolkit.md K8) and `ebk_…` an enquiry booking's
      // (adaptability.md §5.2): a plain link may not pose as either, or its payment would count.
      if (/^\s*(tkl|ebk)_/i.test(input.reference)) {
        throw new AppError('REFERENCE_INVALID', 422, 'That reference is reserved; use another.');
      }
      const party = await partyOf(orgId);
      if (party.status !== 'verified') {
        throw new AppError('NOT_VERIFIED', 409, 'Payment links are for verified vendors.');
      }
      const link = await gateway.createLink(orgId, input);
      // Who in the organisation asked for it; Payments audits the link itself.
      await store.db.transaction((tx) =>
        store.audit(
          tx,
          actor,
          'network.payment_link.created',
          { type: 'network_party', id: orgId },
          { linkId: link.id, amountPaise: input.amountPaise },
        ),
      );
      return link;
    },
  };
}
