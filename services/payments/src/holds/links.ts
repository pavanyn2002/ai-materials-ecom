// Payment links for onboarded vendors' off-platform clients (invoices-and-tax.md §4, I6;
// compliance note §5.2). A paid link becomes an ordinary hold for the link's payee, through the
// same capture path as any order, so it is released with the same TDS, TCS and commission.
// Providers from the console (adaptability.md §8, R3-33): a link is made at the aggregator
// instance taking new work, for a payee with an activated account there, and its payment's intent
// keeps that instance.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { desc, eq } from 'drizzle-orm';
import { holds, paymentIntents, paymentLinks, subMerchants } from '../db/schema';
import { kindProviders, type KindProviders } from '../provider-instances';
import { openSubMerchantOn, unpayable } from '../releases/submerchants';
import type { PaymentProvider, ProviderEvent } from '../providers/types';
import { shippedLimits, type Limits } from '../limits';
import type { CaptureHandlers } from './capture';
import { audit, type Actor } from './shared';

export type PaymentLink = typeof paymentLinks.$inferSelect;
type LinkPaid = Extract<ProviderEvent, { type: 'payment_link.paid' }>;

export interface CreateLinkInput {
  payeeRef: string;
  amountPaise: bigint;
  purposeRef: string;
  description: string;
  /** `payments.links.default_days` when not given. */
  expiresInDays?: number | undefined;
}

export function createLinkService(deps: {
  db: Db;
  clock: Clock;
  provider: PaymentProvider;
  /** The aggregator's instances (adaptability.md §8); unset: the environment's alone. */
  providers?: KindProviders<PaymentProvider> | undefined;
  capture: CaptureHandlers;
  /** `payments.links.*` on core-api's register (configuration.md S3). */
  limits?: Limits | undefined;
}) {
  const { db, clock, provider } = deps;
  const providers = deps.providers ?? kindProviders('payments', provider, (p) => p.name);
  const limits = deps.limits ?? shippedLimits;

  return {
    /** I6: only for a payee whose sub-merchant account is activated; the link is bound to it. */
    async create(input: CreateLinkInput, actor: Actor): Promise<PaymentLink> {
      const most = await limits.number('payments.links.max_days');
      const days = input.expiresInDays ?? (await limits.number('payments.links.default_days'));
      if (days < 1 || days > most) {
        throw new AppError('LINK_EXPIRY_INVALID', 422, `A link lasts 1 to ${most} days.`);
      }
      const id = newId('pl');
      const at = providers.current({ key: id });
      if (!at) {
        throw new AppError('PROVIDER_UNAVAILABLE', 503, 'Payments are briefly unavailable. Retry.');
      }
      const [payee] = await db
        .select()
        .from(subMerchants)
        .where(openSubMerchantOn(input.payeeRef, at.instance));
      const refusal = unpayable(payee);
      if (refusal?.code === 'SUBMERCHANT_NOT_ACTIVE') {
        throw new AppError(
          'SUBMERCHANT_NOT_ACTIVE',
          409,
          'Links are only for vendors whose payout account is active.',
        );
      }
      // Its details changed (SVC-17): no new money for it until its new account is open.
      if (refusal) throw refusal;
      const now = clock.now();
      const expiresAt = new Date(now.getTime() + days * 86_400_000);
      const created = await at.provider.createPaymentLink({
        linkId: id,
        amountPaise: input.amountPaise,
        description: input.description,
        expiresAt,
      });
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(paymentLinks)
          .values({
            id,
            payeeRef: input.payeeRef,
            amountPaise: input.amountPaise,
            purposeRef: input.purposeRef,
            description: input.description,
            status: 'created',
            provider: at.provider.name,
            providerInstance: at.instance,
            providerLinkRef: created.providerLinkRef,
            shortUrl: created.shortUrl,
            expiresAt,
            createdBy: actor.ref,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        await audit(
          tx,
          actor,
          'payment_link.created',
          { type: 'payment_link', id },
          { payeeRef: input.payeeRef, amountPaise: input.amountPaise.toString() },
          clock,
        );
        return row as PaymentLink;
      });
    },

    /** A payee's links, newest first (pro-app.md §4). */
    listFor: (payeeRef: string, limit = 50): Promise<PaymentLink[]> =>
      db
        .select()
        .from(paymentLinks)
        .where(eq(paymentLinks.payeeRef, payeeRef))
        .orderBy(desc(paymentLinks.createdAt))
        .limit(limit),

    async get(id: string): Promise<PaymentLink> {
      const [row] = await db.select().from(paymentLinks).where(eq(paymentLinks.id, id));
      if (!row) throw new AppError('NOT_FOUND', 404, 'No such payment link.');
      return row;
    },

    /**
     * Opens the link's hold and hands the payment to the capture path (F1). A repeated delivery
     * finds the hold already open; the aggregator's own `payment.captured` for the same payment
     * is then a no-op in the capture path.
     */
    async onPaid(tx: Tx, event: LinkPaid, actor: Actor): Promise<string[]> {
      const [link] = await tx
        .select()
        .from(paymentLinks)
        .where(eq(paymentLinks.providerLinkRef, event.providerLinkRef))
        .for('update');
      if (!link) throw new AppError('NOT_FOUND', 404, `No payment link ${event.providerLinkRef}.`);
      if (link.holdId) return [];
      const now = clock.now();
      const holdId = newId('hold');
      const intentId = newId('pi');
      // The off-platform client has no account: the link stands in as the customer party.
      await tx.insert(holds).values({
        id: holdId,
        customerRef: link.id,
        purpose: 'payment_link',
        purposeRef: link.purposeRef,
        amountPaise: link.amountPaise,
        status: 'requested',
        paymentIntentId: intentId,
        createdAt: now,
        updatedAt: now,
      });
      await tx.insert(paymentIntents).values({
        id: intentId,
        customerRef: link.id,
        holdId,
        amountPaise: link.amountPaise,
        status: 'created',
        provider: link.provider,
        providerInstance: link.providerInstance,
        providerOrderRef: event.providerOrderRef,
        checkout: { provider: link.provider, paymentLink: link.shortUrl },
        expiresAt: link.expiresAt,
        idempotencyKey: `link:${link.id}`,
        requestHash: link.id,
        createdBy: actor.ref,
        createdAt: now,
        updatedAt: now,
      });
      await tx
        .update(paymentLinks)
        .set({ status: 'paid', holdId, updatedAt: now })
        .where(eq(paymentLinks.id, link.id));
      return deps.capture.onCaptured(
        tx,
        {
          type: 'payment.captured',
          providerOrderRef: event.providerOrderRef,
          providerPaymentRef: event.providerPaymentRef,
          amountPaise: event.amountPaise,
          method: event.method,
        },
        actor,
      );
    },

    /** The payee a link's hold must be released to, when the hold came from a link. */
    async payeeForHold(tx: Db | Tx, holdId: string): Promise<string | undefined> {
      const [link] = await tx
        .select({ payeeRef: paymentLinks.payeeRef })
        .from(paymentLinks)
        .where(eq(paymentLinks.holdId, holdId));
      return link?.payeeRef;
    },
  };
}

export type LinkService = ReturnType<typeof createLinkService>;
