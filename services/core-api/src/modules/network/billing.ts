// The Pro subscription at Payments (docs/design/pro-subscription.md §6): Network asks Payments to
// make and cancel a vendor's subscription to the aggregator's monthly plan, with core-api's service
// token (`payments:subscription:manage`). Payments bills, invoices and posts each charge itself and
// tells Network by its events.
import { createHash } from 'node:crypto';
import type { createPaymentsClient } from '@platform/contracts/clients/payments';
import { AppError } from '@platform/kernel';

/** Who the invoices are to, as Payments prints them (Rule 46). */
export interface BillingRecipient {
  name: string;
  gstin: string | null;
  /** Two-digit GST state code, or null when not known. */
  stateCode: string | null;
  address: string | null;
}

export interface BillingRequest {
  partyRef: string;
  taxablePaise: bigint;
  gstRateBps: number;
  gstPaise: bigint;
  /** The first charge (§3). */
  startAt: Date;
  recipient: BillingRecipient;
  /** A project's monthly workspace fee (project-billing.md §2); unset: the Pro plan. */
  projectFee?: { projectId: string; maxCharges: number } | undefined;
}

export interface BillingSubscription {
  id: string;
  status: string;
  /** The aggregator's page where the vendor authorises the mandate. */
  authUrl: string | null;
  startAt: Date;
}

export interface BillingGateway {
  /** Idempotent on `key`: the same key answers the same subscription. */
  create(input: BillingRequest, key: string): Promise<BillingSubscription>;
  /** No more charges; idempotent. */
  cancel(subscriptionId: string): Promise<void>;
}

/**
 * Payments' Idempotency-Key for a business's own key: a UUID from both, so two businesses using
 * one key never collide at Payments (which scopes keys to the caller, core-api).
 */
export function billingKey(orgId: string, key: string): string {
  const hex = createHash('sha256').update(`pro:${orgId}:${key}`).digest('hex');
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const paymentsDown = () =>
  new AppError('PAYMENTS_UNAVAILABLE', 503, 'Billing is unavailable just now; try again shortly.');

/** Payments over HTTP with core-api's service token. */
export function paymentsBillingGateway(
  payments: ReturnType<typeof createPaymentsClient>,
): BillingGateway {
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
    async create(input, key) {
      const res = await reach(() =>
        payments.POST('/v1/subscriptions', {
          params: { header: { 'idempotency-key': key } },
          body: {
            partyRef: input.partyRef as `org_${string}`,
            taxablePaise: input.taxablePaise.toString(),
            gstRateBps: input.gstRateBps,
            gstPaise: input.gstPaise.toString(),
            recipient: input.recipient,
            startAt: input.startAt.toISOString(),
            ...(input.projectFee
              ? {
                  purpose: 'project_fee' as const,
                  subjectRef: input.projectFee.projectId as `prj_${string}`,
                  maxCharges: input.projectFee.maxCharges,
                }
              : {}),
          },
        }),
      );
      if (!res.data) throw fail(res);
      return {
        id: res.data.id,
        status: res.data.status,
        authUrl: res.data.authUrl,
        startAt: new Date(res.data.startAt),
      };
    },
    async cancel(subscriptionId) {
      const res = await reach(() =>
        payments.POST('/v1/subscriptions/{subscriptionId}/cancel', {
          params: { path: { subscriptionId: subscriptionId as `bsu_${string}` } },
        }),
      );
      if (!res.data) throw fail(res);
    },
  };
}

/** Where PAYMENTS_URL is not set: subscribing fails as an outage would; the trial still works. */
export function unavailableBillingGateway(): BillingGateway {
  const down = async (): Promise<never> => {
    throw paymentsDown();
  };
  return { create: down, cancel: down };
}
