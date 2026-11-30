// Aftersales' part in a person's data rights (docs/design/data-rights.md §6; warranties.md §2,
// amc-plans.md §2).
// Export: their warranties, their service requests (never the vendor's proof photos or the Ops
// colleague who took one) and their maintenance plans.
// Erasure:
// - warranties: detach, their documents (own uploads, which Media deletes) dropped. Not deleted:
//   every warranty is registered from an order line, a project or a quick job, and the daily
//   reconciliation would register a deleted one again (W1 keeps the row as the marker); their
//   service requests point to them; the address id names only an Identity address it erases;
// - service requests: hold, 3 years from filing (a warranty claim is a consumer complaint that can
//   be pursued that long); the description becomes "[erased]" and their photos are dropped; the
//   vendor's and seller's words (decline reason, resolution) stay;
// - maintenance plans: a lapsed one (never paid) is deleted; the rest are held 8 years as tax
//   records (the price, the payment, the site's state for GST); a reason they gave when cancelling
//   becomes "[erased]". Amounts never change.
// Blocks erasure: a service request still open (not resolved, closed or withdrawn), and an active
// plan whose year has not ended (its visits are paid into holds; cancelling refunds the unused).
import {
  complaintsUntil,
  ERASED_TEXT,
  HOLD_REASONS,
  holdFor,
  safeRows,
  statutoryUntil,
  type ErasureBlocker,
  type PersonalRecords,
} from '@platform/contracts/data-rights';
import { istDate, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, gte, isNotNull, ne, notInArray, or, sql } from 'drizzle-orm';
import type { PersonalDataPart, PartErasure } from '../privacy';
import { aftersalesAmcSubscriptions as plans } from './amc-schema';
import { REQUEST_ENDED } from './request-rules';
import {
  aftersalesServiceRequests as requests,
  aftersalesWarranties as warranties,
} from './schema';

/** Consumer complaints and grievances are kept three years after they were raised. */
const COMPLAINTS_HOLD = HOLD_REASONS.consumer;

async function exportOf(db: Db, userId: string): Promise<PersonalRecords> {
  const wallet = await db
    .select()
    .from(warranties)
    .where(eq(warranties.customerId, userId))
    .orderBy(asc(warranties.createdAt));
  const filed = await db
    .select()
    .from(requests)
    .where(eq(requests.customerId, userId))
    .orderBy(asc(requests.createdAt));
  const bought = await db
    .select()
    .from(plans)
    .where(eq(plans.customerId, userId))
    .orderBy(asc(plans.createdAt));
  return {
    warranties: safeRows(wallet),
    service_requests: safeRows(
      filed.map(({ proofPhotoIds: _proof, assigneeId: _assignee, ...row }) => row),
    ),
    maintenance_plans: safeRows(bought),
  };
}

async function eraseRequests(tx: Tx, userId: string) {
  const detached = await tx
    .update(requests)
    .set({ description: ERASED_TEXT, photoIds: [] })
    .where(
      and(
        eq(requests.customerId, userId),
        or(ne(requests.description, ERASED_TEXT), sql`cardinality(${requests.photoIds}) > 0`),
      ),
    )
    .returning({ id: requests.id });
  const kept = await tx
    .select({ createdAt: requests.createdAt })
    .from(requests)
    .where(eq(requests.customerId, userId));
  return {
    detached: detached.length,
    held: holdFor(
      'service requests',
      COMPLAINTS_HOLD,
      kept.map((r) => r.createdAt),
      complaintsUntil,
    ),
  };
}

async function erasePlans(tx: Tx, userId: string) {
  const lapsed = await tx
    .delete(plans)
    .where(and(eq(plans.customerId, userId), eq(plans.status, 'lapsed')))
    .returning({ id: plans.id });
  const reasons = await tx
    .update(plans)
    .set({ cancelReason: ERASED_TEXT })
    .where(
      and(
        eq(plans.customerId, userId),
        eq(plans.cancelledBy, 'customer'),
        isNotNull(plans.cancelReason),
        ne(plans.cancelReason, ERASED_TEXT),
      ),
    )
    .returning({ id: plans.id });
  const kept = await tx
    .select({ createdAt: plans.createdAt })
    .from(plans)
    .where(eq(plans.customerId, userId));
  return {
    deleted: lapsed.length,
    detached: reasons.length,
    held: holdFor(
      'maintenance plans',
      HOLD_REASONS.tax,
      kept.map((p) => p.createdAt),
      statutoryUntil,
    ),
  };
}

export function aftersalesPersonalData(deps: { db: Db; clock: Clock }): PersonalDataPart {
  const { db, clock } = deps;

  return {
    name: 'core-api.aftersales',

    export: (userId) => exportOf(db, userId),

    async blockers(userId): Promise<ErasureBlocker[]> {
      const open = await db
        .select({ id: requests.id })
        .from(requests)
        .where(
          and(eq(requests.customerId, userId), notInArray(requests.status, [...REQUEST_ENDED])),
        );
      const running = await db
        .select({ id: plans.id })
        .from(plans)
        .where(
          and(
            eq(plans.customerId, userId),
            eq(plans.status, 'active'),
            gte(plans.endsOn, istDate(clock.now())),
          ),
        );
      return [
        ...open.map((r) => ({
          kind: 'service_request',
          ref: r.id,
          reason: 'An open service request: let it finish or withdraw it first.',
        })),
        ...running.map((p) => ({
          kind: 'maintenance_plan',
          ref: p.id,
          reason: 'An active maintenance plan: cancel it (unused visits refunded) or let it end.',
        })),
      ];
    },

    erase(userId) {
      return db.transaction(async (tx): Promise<PartErasure> => {
        const wallet = await tx
          .update(warranties)
          .set({ documentIds: [] })
          .where(
            and(eq(warranties.customerId, userId), sql`cardinality(${warranties.documentIds}) > 0`),
          )
          .returning({ id: warranties.id });
        const filed = await eraseRequests(tx, userId);
        const bought = await erasePlans(tx, userId);
        return {
          deleted: { 'maintenance plans': bought.deleted },
          detached: {
            warranties: wallet.length,
            'service requests': filed.detached,
            'maintenance plans': bought.detached,
          },
          held: [...filed.held, ...bought.held],
        };
      });
    },
  };
}
