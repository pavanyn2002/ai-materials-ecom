// A material checkout paid by the buyer's bank transfer over HTTP (docs/design/material-bank-
// transfer.md §4; plan TD-13): whether the cart may be paid so, and the checkout's transfer for
// its own customer only (another's is 404): the account verified against Payments now, the parts
// it pays and what its account received. Nothing here moves money.
import { Paise, type ZodApp } from '@platform/http';
import { z } from 'zod';
import type { CartBuyers } from './cart-buyer';
import type { CheckoutTransfers } from './checkout-transfer';
import { actorOf, Id, When } from './dto';
import { TRANSFER_CREDIT_OUTCOMES, type TransferCredit } from './ports';
import { memberOrgIds } from './routes-marketplace';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const tags = ['marketplace'];

/** A credit to the account and the return of what it did not apply (T12). */
export const TransferCreditDto = z.object({
  id: z.string(),
  amountPaise: Paise,
  appliedPaise: Paise,
  outcome: z.enum(TRANSFER_CREDIT_OUTCOMES),
  receivedAt: When,
  /** The sending bank's reference (UTR), where reported (FG-12, money-edges.md M3). */
  utr: z.string().nullable(),
  refund: z
    .object({
      id: z.string(),
      status: z
        .string()
        .describe(
          "Payments' refund state (requested, instructed, completed, failed, …), as Payments reports it",
        ),
      amountPaise: Paise,
      failureCode: z.string().nullable(),
      completedAt: When.nullable(),
    })
    .nullable(),
});

export const transferCreditOut = (c: TransferCredit): z.infer<typeof TransferCreditDto> => ({
  id: c.id,
  amountPaise: String(c.amountPaise),
  appliedPaise: String(c.appliedPaise),
  outcome: c.outcome,
  receivedAt: c.receivedAt.toISOString(),
  utr: c.utr,
  refund: c.refund
    ? {
        id: c.refund.id,
        status: c.refund.status,
        amountPaise: String(c.refund.amountPaise),
        failureCode: c.refund.failureCode,
        completedAt: c.refund.completedAt?.toISOString() ?? null,
      }
    : null,
});

const CheckoutTransferDto = z.object({
  checkoutId: z.string(),
  /** waiting (the account open), paid, or lapsed (closed unpaid or given up). */
  status: z.enum(['waiting', 'paid', 'lapsed']),
  /** What the buyer sends: its parts' sum. */
  payPaise: Paise,
  /** When the account closes; the price and (with `holdsStock`) the goods are kept until then. */
  closesAt: When,
  holdsStock: z.boolean(),
  /** Only while it waits, and only once Payments' intent passed every check (T5). */
  account: z
    .object({
      beneficiaryName: z.string(),
      accountNumber: z.string(),
      ifsc: z.string(),
      upiId: z.string().nullable(),
      upiQr: z.string().nullable(),
    })
    .nullable(),
  /** `unverified`: no account is shown and the buyer must not send money (T5). */
  problem: z.enum(['unverified']).nullable(),
  parts: z.array(
    z.object({
      kind: z.enum(['order', 'installation']),
      orderId: z.string(),
      jobId: z.string().nullable(),
      sellerOrgId: z.string().nullable(),
      amountPaise: Paise,
    }),
  ),
  credits: z.array(TransferCreditDto),
});

export function registerCheckoutTransferRoutes(
  app: ZodApp,
  deps: { transfers: CheckoutTransfers; buyers: Pick<CartBuyers, 'current'> },
): void {
  const { transfers, buyers } = deps;

  app.get(
    '/v1/cart/bank-transfer',
    {
      config: USER,
      schema: {
        operationId: 'myCartBankTransfer',
        tags,
        response: {
          200: z.object({
            status: z.enum(['off', 'ready']),
            minPaise: Paise,
            windowHours: z.number().int(),
            holdsStock: z.boolean(),
          }),
        },
      },
    },
    // T2: for the business the cart is bought for, else the default.
    async (request) => {
      const { buyer } = await buyers.current(actorOf(request).id, memberOrgIds(request));
      const at = transfers.availability(buyer?.orgId ?? null);
      return { ...at, minPaise: String(at.minPaise) };
    },
  );

  app.get(
    '/v1/checkouts/:id/bank-transfer',
    {
      config: USER,
      schema: {
        operationId: 'myCheckoutBankTransfer',
        tags,
        params: z.object({ id: Id('chk') }),
        response: { 200: CheckoutTransferDto },
      },
    },
    async (request) => {
      const view = await transfers.forCustomer(actorOf(request).id, request.params.id);
      return {
        checkoutId: view.checkoutId,
        status: view.status,
        payPaise: String(view.payPaise),
        closesAt: view.closesAt.toISOString(),
        holdsStock: view.holdsStock,
        account: view.account,
        problem: view.problem,
        parts: view.parts.map((p) => ({ ...p, amountPaise: String(p.amountPaise) })),
        credits: view.credits.map(transferCreditOut),
      };
    },
  );
}
