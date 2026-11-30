// A buyer's returns in one list, editing an unpaid personal order and the payment receipt over
// HTTP (docs/design/buyer-extras.md §4; FG-13). The signed-in buyer acts on their own checkouts
// only; another's looks absent (404).
import { idempotent, storedResult } from '@platform/db-kit';
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  Paise,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import { CHECKOUT_EDITED, type CheckoutRecoveryService } from './checkout-recovery';
import { EDIT_BLOCKERS, EDIT_MAX_QUANTITY, editedLines } from './checkout-edit-rules';
import { RETURN_KINDS, RETURN_OUTCOMES, RETURN_REASONS, RETURN_STATUSES } from './checkout-rules';
import type { Checkouts } from './checkouts';
import type { BuyerExtras } from './buyer-extras';
import { actorOf, Id, When } from './dto';
import { PaymentDto, type MarketplaceViews } from './marketplace-dto';
import { RECEIPTS_PER_HOUR } from './payment-settings';
import { memberOrgIds } from './routes-marketplace';
import { commerceCartLines, commerceCheckouts } from './schema-marketplace';
import { and, inArray } from 'drizzle-orm';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const tags = ['marketplace'];
const CheckoutParams = z.object({ id: Id('chk') });

const perPerson = (prefix: string) => (request: FastifyRequest) => {
  const principal = request.principal as { userId?: string } | null;
  return principal?.userId ? `${prefix}:${principal.userId}` : request.ip;
};

export const BuyerReturnDto = z.object({
  id: z.string(),
  kind: z.enum(RETURN_KINDS),
  status: z.enum(RETURN_STATUSES),
  reason: z.enum(RETURN_REASONS),
  outcome: z.enum(RETURN_OUTCOMES),
  refundPaise: Paise,
  /** How many units it returns or credits, over its lines. */
  units: z.number().int(),
  orderId: z.string(),
  checkoutId: z.string(),
  sellerName: z.string(),
  createdAt: When,
});

const EditViewDto = z.object({
  editable: z.boolean(),
  reason: z.enum(EDIT_BLOCKERS).nullable().describe('Why it cannot be edited; null when it can'),
  lines: z.array(
    z.object({
      orderId: z.string(),
      lineNo: z.number().int(),
      sellerName: z.string(),
      description: z.string(),
      quantity: z.number().int(),
      unitPricePaise: Paise,
      totalPaise: Paise,
    }),
  ),
});

const EditBody = z.object({
  lines: z
    .array(
      z.object({
        orderId: Id('mto'),
        lineNo: z.number().int().min(1),
        quantity: z.number().int().min(0).max(EDIT_MAX_QUANTITY),
      }),
    )
    .min(1)
    .max(500),
});

export function registerDirectLeftoverRoutes(
  app: ZodApp,
  deps: {
    db: Db;
    clock: Clock;
    leftovers: BuyerExtras;
    checkouts: Pick<
      Checkouts,
      'ofCustomer' | 'ordersOf' | 'prepareEdited' | 'commit' | 'abandon' | 'get'
    >;
    recovery: Pick<CheckoutRecoveryService, 'abandon'>;
    views: Pick<MarketplaceViews, 'checkoutOut'>;
    settings: SettingsReader;
    checkoutsPerHour?: number | undefined;
  },
): void {
  const { db, clock, leftovers, checkouts, recovery, views, settings } = deps;

  app.get(
    '/v1/returns',
    {
      config: USER,
      schema: {
        operationId: 'myReturns',
        tags,
        response: { 200: z.object({ returns: z.array(BuyerReturnDto) }) },
      },
    },
    async (request) => ({
      returns: (await leftovers.buyerReturns(actorOf(request).id)).map((r) => ({
        id: r.ret.id,
        kind: r.ret.kind,
        status: r.ret.status,
        reason: r.ret.reason,
        outcome: r.ret.outcome,
        refundPaise: String(r.ret.refundPaise),
        units: r.units,
        orderId: r.ret.orderId,
        checkoutId: r.checkoutId ?? '',
        sellerName: r.sellerName,
        createdAt: r.ret.createdAt.toISOString(),
      })),
    }),
  );

  app.get(
    '/v1/checkouts/:id/edit',
    {
      config: USER,
      schema: {
        operationId: 'myCheckoutEdit',
        tags,
        params: CheckoutParams,
        response: { 200: EditViewDto },
      },
    },
    async (request) => {
      const checkout = await checkouts.ofCustomer(actorOf(request).id, request.params.id);
      const view = await leftovers.editView(checkout);
      return {
        editable: view.editable,
        reason: view.reason,
        lines: view.lines.map((l) => ({
          orderId: l.orderId,
          lineNo: l.lineNo,
          sellerName: l.sellerName,
          description: l.description,
          quantity: l.quantity,
          unitPricePaise: String(l.unitPricePaise),
          totalPaise: String(l.totalPaise),
        })),
      };
    },
  );

  app.post(
    '/v1/checkouts/:id/edit',
    {
      config: {
        ...USER,
        rateLimit: {
          max: deps.checkoutsPerHour ?? 30,
          timeWindow: '1 hour',
          keyGenerator: perPerson('checkout'),
        },
      },
      schema: {
        operationId: 'editMyCheckout',
        tags,
        params: CheckoutParams,
        headers: IdempotencyHeaders,
        /**
         * DL2–DL4: the checkout's lines with their new quantities (0 drops one); the unpaid
         * checkout is given up and the edited lines priced again as a new checkout. 409
         * `CHECKOUT_NOT_EDITABLE` (`reason`); 422 `EDIT_INVALID` (`problem`); and any refusal a
         * checkout gives.
         */
        body: EditBody,
        response: { 201: PaymentDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const scope = `editCheckout:${actor.id}:${request.params.id}`;
      const key = idempotencyKeyOf(request);
      const replayed = await storedResult<z.infer<typeof PaymentDto>>(db, {
        scope,
        key,
        request: request.body,
      });
      if (replayed) return reply.code(201).send(replayed.body);
      const checkout = await checkouts.ofCustomer(actor.id, request.params.id);
      const view = await leftovers.editView(checkout);
      if (!view.editable) {
        throw new AppError('CHECKOUT_NOT_EDITABLE', 409, 'This order cannot be changed.', {
          reason: view.reason,
        });
      }
      const outcome = editedLines(view.lines, request.body.lines);
      if (!outcome.ok) {
        throw new AppError('EDIT_INVALID', 422, 'Check the changes to the order.', {
          problem: outcome.problem,
        });
      }
      // D2: the unpaid checkout is given up first (its intent closed, its stock released).
      await recovery.abandon(checkout, actor, CHECKOUT_EDITED);
      const prepared = await checkouts.prepareEdited(
        checkout,
        outcome.wanted,
        actor,
        memberOrgIds(request),
      );
      try {
        const result = await idempotent(
          db,
          { scope, key, request: request.body, clock },
          async (tx) => {
            const committed = await checkouts.commit(tx, prepared, actor);
            const [replacing] = await tx
              .update(commerceCheckouts)
              .set({ replacesCheckoutId: checkout.id })
              .where(eq(commerceCheckouts.id, committed.checkout.id))
              .returning();
            // DL5: a dropped line leaves the cart too.
            if (outcome.dropped.length > 0) {
              await tx
                .delete(commerceCartLines)
                .where(
                  and(
                    eq(commerceCartLines.customerId, checkout.customerId),
                    inArray(commerceCartLines.variantId, outcome.dropped),
                  ),
                );
            }
            return {
              status: 201,
              body: {
                checkout: await views.checkoutOut(replacing!, committed.orders, false),
                intentId: prepared.intent.intentId,
                expiresAt: prepared.intent.expiresAt.toISOString(),
                payment: prepared.intent.checkout,
              },
            };
          },
        );
        if (result.replayed) await checkouts.abandon(prepared);
        return reply.code(201).send(result.body);
      } catch (error) {
        await checkouts.abandon(prepared);
        // DL4: another edit of the same checkout won the race; this one holds nothing.
        const cause = ((error as { cause?: unknown }).cause ?? error) as {
          code?: string;
          constraint?: string;
        };
        if (cause.code === '23505' && cause.constraint === 'commerce_checkouts_replaces_uq') {
          throw new AppError('CHECKOUT_NOT_EDITABLE', 409, 'This order was changed already.', {
            reason: 'lapsed',
          });
        }
        throw error;
      }
    },
  );

  app.post(
    '/v1/checkouts/:id/receipt',
    {
      config: {
        ...USER,
        rateLimit: {
          max: () => settings.at(RECEIPTS_PER_HOUR),
          timeWindow: '1 hour',
          keyGenerator: perPerson('receipt'),
        },
      },
      schema: {
        operationId: 'requestMyPaymentReceipt',
        tags,
        params: CheckoutParams,
        /** DL6: the PDF's media id (`GET /v1/media/:mediaId` links it once rendered); 409 `NOTHING_PAID`. */
        response: { 201: z.object({ mediaId: z.string() }) },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const checkout = await checkouts.ofCustomer(actor.id, request.params.id);
      return reply.code(201).send({ mediaId: await leftovers.receipt(checkout, actor) });
    },
  );
}
