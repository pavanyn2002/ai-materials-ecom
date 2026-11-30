// A material checkout paid by the buyer's bank transfer (docs/design/material-bank-transfer.md T2,
// T5, T6, T12; plan TD-13): whether the cart may be paid so, and the checkout's transfer as its
// buyer sees it: the account read from Payments at request time and shown only once verified, the
// parts it pays, and the credits its account received with what became of each. Moves nothing;
// keeps nothing of the account.
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import type { SettingsReader } from '../settings';
import {
  closedAtPayments,
  transferStatus,
  verifyTransfer,
  type TransferAccount,
  type TransferStatus,
  type VerifyFailure,
} from './checkout-transfer-rules';
import {
  TRANSFER_ENABLED,
  TRANSFER_HOLD_STOCK,
  TRANSFER_MIN,
  TRANSFER_WINDOW_HOURS,
} from './checkout-transfer-settings';
import type { Checkouts } from './checkouts';
import type { Installations } from './installations';
import type { CheckoutPayments, TransferCredit } from './ports';
import type { Checkout } from './schema-marketplace';
import type { OrderStore } from './store';

/** What the cart's checkout page needs to offer a transfer (T2). */
export interface TransferAvailability {
  status: 'off' | 'ready';
  minPaise: bigint;
  windowHours: number;
  holdsStock: boolean;
}

/** One part a checkout's transfer pays: a seller order, or an installation (T6). */
export interface TransferPart {
  kind: 'order' | 'installation';
  orderId: string;
  /** The installation's quick job; null for a seller order. */
  jobId: string | null;
  /** The seller of an order's part; null for an installation (a professional's job). */
  sellerOrgId: string | null;
  /** What the buyer pays for it: its hold less {Brand}'s promotion. */
  amountPaise: bigint;
}

export interface CheckoutTransferView {
  checkoutId: string;
  status: TransferStatus;
  payPaise: bigint;
  closesAt: Date;
  holdsStock: boolean;
  /** Shown only while it waits and Payments' intent passed every check (T5). */
  account: TransferAccount | null;
  /** Why no account is shown while it waits; null otherwise. */
  problem: 'unverified' | null;
  parts: TransferPart[];
  credits: TransferCredit[];
}

const notFound = () => new AppError('NOT_FOUND', 404, 'No such order.');

export function createCheckoutTransfers(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: Pick<OrderStore, 'audit'>;
  checkouts: Pick<Checkouts, 'ofCustomer' | 'ordersOf'>;
  installations: Pick<Installations, 'jobsOf'>;
  checkoutPayments: Pick<CheckoutPayments, 'transferOf'>;
}) {
  const { db, clock, settings, store, checkouts, installations, checkoutPayments } = deps;

  /** T6: each seller order's part, then its installations', as the shares were opened. */
  async function partsOf(checkout: Checkout): Promise<TransferPart[]> {
    const orders = await checkouts.ordersOf(checkout.id);
    const jobs = await installations.jobsOf(orders.map((o) => o.id));
    return [
      ...orders.map((o): TransferPart => ({
        kind: 'order',
        orderId: o.id,
        jobId: null,
        sellerOrgId: o.sellerOrgId,
        amountPaise: o.amountPaise + o.freightPaise + o.freightGstPaise - o.contributionPaise,
      })),
      ...jobs.map((j): TransferPart => ({
        kind: 'installation',
        orderId: j.orderId,
        jobId: j.id,
        sellerOrgId: null,
        amountPaise: j.amountPaise,
      })),
    ];
  }

  async function unverified(checkout: Checkout, failed: VerifyFailure): Promise<void> {
    await db.transaction((tx) =>
      store.audit(
        tx,
        null,
        'commerce.checkout.transfer_unverified',
        { type: 'checkout', id: checkout.id },
        { intentId: checkout.intentId, failed },
      ),
    );
  }

  return {
    /** T2: whether the cart's checkout may be paid by transfer, for its business or the default. */
    availability(buyerOrgId: string | null): TransferAvailability {
      const now = clock.now();
      const scope = buyerOrgId ? `party:${buyerOrgId}` : undefined;
      return {
        status: settings.at(TRANSFER_ENABLED, now, scope) ? 'ready' : 'off',
        minPaise: BigInt(settings.at(TRANSFER_MIN, now, scope)),
        windowHours: settings.at(TRANSFER_WINDOW_HOURS, now, scope),
        holdsStock: settings.at(TRANSFER_HOLD_STOCK, now, scope),
      };
    },

    /**
     * T5, T6, T12: the customer's own checkout paid by transfer (another's, or one paid another
     * way, is 404). Payments is read now; down, 503, and nothing is shown.
     */
    async forCustomer(customerId: string, checkoutId: string): Promise<CheckoutTransferView> {
      const checkout = await checkouts.ofCustomer(customerId, checkoutId);
      if (checkout.payWith !== 'bank_transfer') throw notFound();
      const parts = await partsOf(checkout);
      const payPaise = parts.reduce((sum, p) => sum + p.amountPaise, 0n);
      const { intent, credits } = await checkoutPayments.transferOf(checkout.intentId);
      const status = transferStatus(checkout.status);
      let account: TransferAccount | null = null;
      let problem: CheckoutTransferView['problem'] = null;
      if (status === 'waiting' && checkout.expiresAt.getTime() > clock.now().getTime()) {
        const verified = verifyTransfer(
          { intentId: checkout.intentId, payPaise, expiresAt: checkout.expiresAt },
          intent,
        );
        if (verified.ok) account = verified.account;
        // Paid or expired at Payments a moment ago: closed, not unverified (T5).
        else if (verified.failed !== 'status' || !closedAtPayments(intent.status)) {
          problem = 'unverified';
          await unverified(checkout, verified.failed);
        }
      }
      return {
        checkoutId: checkout.id,
        status,
        payPaise,
        closesAt: checkout.expiresAt,
        holdsStock: settings.at(
          TRANSFER_HOLD_STOCK,
          checkout.createdAt,
          checkout.buyerOrgId ? `party:${checkout.buyerOrgId}` : undefined,
        ),
        account,
        problem,
        parts,
        credits,
      };
    },

    /** T12: what reached a transfer checkout's account, for Ops; null for another way to pay. */
    async forOps(checkout: Checkout): Promise<{ credits: TransferCredit[] } | null> {
      if (checkout.payWith !== 'bank_transfer') return null;
      const { credits } = await checkoutPayments.transferOf(checkout.intentId);
      return { credits };
    },
  };
}

export type CheckoutTransfers = ReturnType<typeof createCheckoutTransfers>;
