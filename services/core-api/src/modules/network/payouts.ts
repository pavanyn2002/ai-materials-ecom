// Payout accounts (docs/design/network.md §6, I7): a verified party's bank details go through
// Payments to the aggregator; this module keeps the account's status and last four digits only.
import type { createPaymentsClient } from '@platform/contracts/clients/payments';
import { AppError } from '@platform/kernel';
import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';
import { networkParties, type PayoutState } from './schema';
import { partyNotFound, SYSTEM, type Actor, type Party, type Store } from './store';

const REFRESH_BATCH = 50;

export type PayoutStatus = Exclude<PayoutState, 'none'>;

export interface PayoutAccountInput {
  email: string;
  phone?: string | undefined;
  bank: { accountNumber: string; ifsc: string; holderName: string };
}

/** What Payments needs to onboard a sub-merchant (ADR-0011); built from the verified party. */
export interface Onboarding extends PayoutAccountInput {
  partyRef: string;
  partyKind: 'vendor' | 'seller';
  businessType: string;
  legalName: string;
  pan: string;
  gstin?: string | undefined;
  gstClassification: 'registered' | 'unregistered';
}

export interface PayoutGateway {
  /** Payments returns the same account for the same details and 409 for different ones. */
  onboard(input: Onboarding): Promise<{ status: PayoutStatus; bankLast4: string }>;
  status(partyRef: string): Promise<PayoutStatus | null>;
  /**
   * The party's onboarded details changed: Payments pays its sub-merchant nothing new (SVC-17).
   * Idempotent; a party Payments has no account for has nothing to stop.
   */
  outdate(partyRef: string): Promise<void>;
  /** Payments closes the old sub-merchant at the aggregator and opens one with these details. */
  replace(input: Onboarding): Promise<{ status: PayoutStatus; bankLast4: string }>;
}

const paymentsDown = () =>
  new AppError('PAYMENTS_UNAVAILABLE', 503, 'Payouts are unavailable; try again shortly.');

/** Payments over HTTP with core-api's service token (payments:submerchant:create and :read). */
export function paymentsPayoutGateway(
  payments: ReturnType<typeof createPaymentsClient>,
): PayoutGateway {
  /** Payments' own refusals pass through; its outages and network failures become a 503. */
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
    async onboard(input) {
      const res = await reach(() =>
        payments.POST('/v1/sub-merchants', {
          body: { ...input, partyRef: input.partyRef as `org_${string}` } as never,
        }),
      );
      if (!res.data) throw fail(res);
      return { status: res.data.status as PayoutStatus, bankLast4: res.data.bankLast4 };
    },
    async status(partyRef) {
      const res = await reach(() =>
        payments.GET('/v1/sub-merchants/{partyRef}', { params: { path: { partyRef } } }),
      );
      if (res.response.status === 404) return null;
      if (!res.data) throw fail(res);
      return res.data.status as PayoutStatus;
    },
    async outdate(partyRef) {
      const res = await reach(() =>
        payments.POST('/v1/sub-merchants/{partyRef}/outdated', {
          params: { path: { partyRef: partyRef as `org_${string}` } },
        }),
      );
      if (res.response.status === 404) return;
      if (!res.data) throw fail(res);
    },
    async replace({ partyRef, ...details }) {
      const res = await reach(() =>
        payments.POST('/v1/sub-merchants/{partyRef}/replace', {
          params: { path: { partyRef: partyRef as `org_${string}` } },
          body: details as never,
        }),
      );
      if (!res.data) throw fail(res);
      return { status: res.data.status as PayoutStatus, bankLast4: res.data.bankLast4 };
    },
  };
}

/** Where PAYMENTS_URL is not set: no payout accounts open, and nothing is pending. */
export function unavailablePayoutGateway(): PayoutGateway {
  return {
    async onboard() {
      throw paymentsDown();
    },
    async status() {
      return null;
    },
    // No account was ever opened through it, so none is paid.
    async outdate() {},
    async replace() {
      throw paymentsDown();
    },
  };
}

export function createPayoutService(store: Store, gateway: PayoutGateway) {
  const { db, clock } = store;
  const aggregate = (orgId: string) => ({ type: 'network_party', id: orgId });

  /**
   * Tells Payments an `outdated` account's details changed, so it pays the old sub-merchant
   * nothing new (SVC-17). `payout_checked_at` stays null until Payments has it.
   */
  async function reportOutdated(orgId: string): Promise<void> {
    await gateway.outdate(orgId);
    await db
      .update(networkParties)
      .set({ payoutCheckedAt: clock.now() })
      .where(
        and(
          eq(networkParties.orgId, orgId),
          eq(networkParties.payoutStatus, 'outdated'),
          isNull(networkParties.payoutCheckedAt),
        ),
      );
  }

  return {
    /**
     * Right after a save makes the account `outdated`. Payments being down must not fail the
     * vendor's save: the account stays unreported and `refreshPayouts` tells Payments later.
     */
    async afterOutdated(party: Party): Promise<void> {
      if (party.payoutStatus !== 'outdated' || party.payoutCheckedAt !== null) return;
      await reportOutdated(party.orgId).catch(() => undefined);
    },

    /**
     * I7: the bank details are passed on, never stored; the account opens once verified. An
     * `outdated` account is replaced at Payments with the new business details while the party
     * is in review, as approval waits for it (SVC-17): Payments closes the old sub-merchant.
     */
    async openPayoutAccount(orgId: string, input: PayoutAccountInput, actor: Actor) {
      const party = await store.find(orgId);
      if (!party) throw partyNotFound();
      // A trade buyer is paid nothing (trade-accounts.md §1).
      if (party.kind === 'trade_buyer') {
        throw new AppError('PAYOUT_NOT_ALLOWED', 422, 'Trade buyers have no payout account.');
      }
      const again = party.payoutStatus === 'outdated';
      if (again && party.status !== 'in_review') {
        const message = 'Submit the changed application first; its payout account follows.';
        throw new AppError('PAYOUT_NOT_READY', 409, message);
      }
      if (!again && party.payoutStatus !== 'none') {
        const message = 'The payout account is already open; support changes bank details.';
        throw new AppError('PAYOUT_EXISTS', 409, message);
      }
      if (!again && party.status !== 'verified') {
        const message = 'The payout account opens once the application is verified.';
        throw new AppError('PAYOUT_NOT_READY', 409, message);
      }
      const onboarding: Onboarding = {
        partyRef: orgId,
        partyKind: party.kind,
        businessType: party.businessType,
        legalName: party.legalName,
        pan: party.pan,
        ...(party.gstin ? { gstin: party.gstin } : {}),
        gstClassification: party.gstClassification,
        email: input.email,
        ...(input.phone ? { phone: input.phone } : {}),
        bank: input.bank,
      };
      const account = again ? await gateway.replace(onboarding) : await gateway.onboard(onboarding);
      return db.transaction(async (tx) => {
        const locked = await store.lock(tx, orgId);
        if (locked.payoutStatus !== party.payoutStatus) {
          throw new AppError('CONFLICT', 409, 'The application changed meanwhile; try again.');
        }
        const now = clock.now();
        const [row] = await tx
          .update(networkParties)
          .set({
            payoutStatus: account.status,
            bankLast4: account.bankLast4,
            payoutCheckedAt: now,
            updatedAt: now,
          })
          .where(eq(networkParties.orgId, orgId))
          .returning();
        const action = again ? 'network.payout_account.reopened' : 'network.payout_account.opened';
        await store.audit(tx, actor, action, aggregate(orgId), account);
        return store.toParty(row!);
      });
    },

    /**
     * Picks up activation (or a request for clarification) at the aggregator, oldest check first.
     * An `outdated` account waits to be onboarded again, whatever Payments says of the old one;
     * first, Payments hears of any outdated account it has not been told of (SVC-17).
     */
    async refreshPayouts(): Promise<number> {
      const unreported = await db
        .select({ orgId: networkParties.orgId })
        .from(networkParties)
        .where(
          and(eq(networkParties.payoutStatus, 'outdated'), isNull(networkParties.payoutCheckedAt)),
        )
        .orderBy(asc(networkParties.updatedAt))
        .limit(REFRESH_BATCH);
      for (const { orgId } of unreported) await reportOutdated(orgId);

      const due = await db
        .select({ orgId: networkParties.orgId })
        .from(networkParties)
        .where(
          and(
            ne(networkParties.payoutStatus, 'none'),
            ne(networkParties.payoutStatus, 'activated'),
            ne(networkParties.payoutStatus, 'outdated'),
          ),
        )
        .orderBy(sql`${networkParties.payoutCheckedAt} asc nulls first`)
        .limit(REFRESH_BATCH);
      let changed = 0;
      for (const { orgId } of due) {
        const status = await gateway.status(orgId);
        changed += await db.transaction(async (tx) => {
          const party = await store.lock(tx, orgId);
          // Outdated since it was read: Payments' status is the old account's.
          if (party.payoutStatus === 'outdated') return 0;
          const now = clock.now();
          const moved = status !== null && status !== party.payoutStatus;
          await tx
            .update(networkParties)
            .set(
              moved
                ? { payoutStatus: status, payoutCheckedAt: now, updatedAt: now }
                : { payoutCheckedAt: now },
            )
            .where(eq(networkParties.orgId, orgId));
          if (!moved) return 0;
          const change = { from: party.payoutStatus, to: status };
          await store.audit(tx, SYSTEM, 'network.payout_account.updated', aggregate(orgId), change);
          return 1;
        });
      }
      return unreported.length + changed;
    },
  };
}
