// A deposit at checkout and the balance later over HTTP (docs/design/partial-payments.md §4;
// plan TD-16): whether the cart may be placed with a deposit and on what terms, and the
// payment of an order's balance by the checkout's own customer (another's is 404). The balance
// itself is read in the order's payment view (routes-payments.ts).
import { IdempotencyHeaders, Paise, type ZodApp } from '@platform/http';
import { z } from 'zod';
import type { CartBuyers } from './cart-buyer';
import { BALANCE_DUE_RULES } from './deposit-rules';
import { actorOf, Id, When } from './dto';
import type { OrderBalances } from './order-balances';
import { memberOrgIds } from './routes-marketplace';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const tags = ['marketplace'];

export function registerDepositRoutes(
  app: ZodApp,
  deps: { balances: OrderBalances; buyers: Pick<CartBuyers, 'current'> },
): void {
  const { balances, buyers } = deps;

  app.get(
    '/v1/cart/deposit',
    {
      config: USER,
      schema: {
        operationId: 'myCartDeposit',
        tags,
        response: {
          200: z.object({
            status: z.enum(['off', 'ready']),
            percentBps: z.number().int(),
            minPercentBps: z.number().int(),
            maxPercentBps: z.number().int(),
            /** A supplier order costing less is paid whole (D2). */
            minOrderPaise: Paise,
            balanceDue: z.enum(BALANCE_DUE_RULES),
            /** The days to pay the balance once it is owed, under that rule (D3). */
            balanceDays: z.number().int(),
          }),
        },
      },
    },
    // D1: for the business the cart is bought for, else the default.
    async (request) => {
      const { buyer } = await buyers.current(actorOf(request).id, memberOrgIds(request));
      const at = balances.availability(buyer?.orgId ?? null);
      return { ...at, minOrderPaise: String(at.minOrderPaise) };
    },
  );

  app.post(
    '/v1/checkouts/:id/orders/:orderId/balance/pay',
    {
      config: USER,
      schema: {
        operationId: 'payOrderBalance',
        tags,
        headers: IdempotencyHeaders,
        params: z.object({ id: Id('chk'), orderId: Id('mto') }),
        response: {
          200: z.object({
            intentId: z.string(),
            balancePaise: Paise,
            expiresAt: When,
            /** What the payment page needs, from the aggregator through Payments. */
            payment: z.record(z.string(), z.unknown()),
          }),
        },
      },
    },
    // D4, D5: opened or replayed; Payments keeps one payment of a balance open at a time, so the
    // header's key only marks the request (the attempt's own key is the order's).
    async (request) => {
      const actor = actorOf(request);
      const opened = await balances.pay(actor.id, request.params.id, request.params.orderId, actor);
      return {
        intentId: opened.intentId,
        balancePaise: String(opened.balancePaise),
        expiresAt: opened.expiresAt.toISOString(),
        payment: opened.payment,
      };
    },
  );
}
