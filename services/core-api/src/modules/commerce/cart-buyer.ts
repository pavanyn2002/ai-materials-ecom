// Whom a cart is bought for (docs/design/trade-accounts.md §2, T1): the customer themselves, or a
// verified business they belong to. The choice is stored; whether it still holds is checked on
// every read and again at checkout, since the customer may leave the business or Ops may suspend
// it. Membership comes from the caller's session (Identity), verification from Network.
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import type { TradeBuyer, TradePricing } from './ports';
import { commerceCartBuyers } from './schema-marketplace';

/** Why a chosen business no longer prices the cart (§7). */
export type BuyerNotice = 'not_a_member' | 'not_verified';

export interface CartBuyer {
  /** The business chosen, or null for the customer themselves. */
  orgId: string | null;
  /** The business the cart is priced for now; null when it is the customer's own. */
  buyer: TradeBuyer | null;
  /** Set when the chosen business no longer holds: the cart prices at list until chosen again. */
  notice: BuyerNotice | null;
}

const notMember = () =>
  new AppError('NOT_A_MEMBER', 403, 'You can buy only for a business you belong to.');
const notVerified = () =>
  new AppError('BUYER_NOT_VERIFIED', 422, 'This business is not verified for trade buying.');

export function createCartBuyers(deps: { db: Db; clock: Clock; trade: TradePricing }) {
  const { db, clock, trade } = deps;

  async function chosen(customerId: string): Promise<string | null> {
    const [row] = await db
      .select({ orgId: commerceCartBuyers.orgId })
      .from(commerceCartBuyers)
      .where(eq(commerceCartBuyers.customerId, customerId));
    return row?.orgId ?? null;
  }

  /** The chosen business checked now (T1). */
  async function check(orgId: string, memberOrgIds: readonly string[]): Promise<CartBuyer> {
    if (!memberOrgIds.includes(orgId)) return { orgId, buyer: null, notice: 'not_a_member' };
    const [buyer] = await trade.buyers([orgId]);
    return buyer ? { orgId, buyer, notice: null } : { orgId, buyer: null, notice: 'not_verified' };
  }

  return {
    /** The businesses this customer may buy for: their verified trade buyers and vendors (Q3). */
    options: (memberOrgIds: readonly string[]) => trade.buyers(memberOrgIds),

    /** The cart's buyer now; a choice that no longer holds says why and prices at list. */
    async current(customerId: string, memberOrgIds: readonly string[]): Promise<CartBuyer> {
      const orgId = await chosen(customerId);
      return orgId ? check(orgId, memberOrgIds) : { orgId: null, buyer: null, notice: null };
    },

    /** Buy for a business, or for oneself with null; refused for one that does not hold. */
    async choose(
      customerId: string,
      orgId: string | null,
      memberOrgIds: readonly string[],
    ): Promise<CartBuyer> {
      if (orgId === null) {
        await db.delete(commerceCartBuyers).where(eq(commerceCartBuyers.customerId, customerId));
        return { orgId: null, buyer: null, notice: null };
      }
      const result = await check(orgId, memberOrgIds);
      if (result.notice === 'not_a_member') throw notMember();
      if (result.notice === 'not_verified') throw notVerified();
      const updatedAt = clock.now();
      await db
        .insert(commerceCartBuyers)
        .values({ customerId, orgId, updatedAt })
        .onConflictDoUpdate({ target: commerceCartBuyers.customerId, set: { orgId, updatedAt } });
      return result;
    },

    /** T1 at checkout: the chosen business checked again; refused when it no longer holds. */
    async forCheckout(
      customerId: string,
      memberOrgIds: readonly string[],
    ): Promise<TradeBuyer | null> {
      const orgId = await chosen(customerId);
      if (!orgId) return null;
      const result = await check(orgId, memberOrgIds);
      if (result.notice === 'not_a_member') throw notMember();
      if (result.notice === 'not_verified') throw notVerified();
      return result.buyer;
    },
  };
}

export type CartBuyers = ReturnType<typeof createCartBuyers>;
