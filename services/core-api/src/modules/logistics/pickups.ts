// Pickup codes (docs/design/pickup-otp.md P1–P6): the carrier's driver shows a code for one
// booking and the seller's staff enter it; only then are the goods collected (`booked` →
// `picked_up`) and the carrier's held updates applied. The code reaches the platform once, from
// the carrier, and is kept only as its digest; wrong entries are counted in a transaction that
// commits before the refusal.
import { ShipmentPickedUpV1 } from '@platform/contracts';
import { AppError, istDate, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import {
  PICKUP_CODE,
  PICKUP_CODE_MAX_ATTEMPTS,
  PICKUP_CODE_MAX_ISSUES,
  pickupCodeDigest,
  pickupCodeExpiry,
  pickupCodeMatches,
  pickupView,
} from './pickup-rules';
import type { CarrierOf, LogisticsProvider } from './provider';
import { carrier } from './quotes';
import { SHIPMENT } from './rules';
import type { Shipment } from './schema';
import { eventBase, shipmentNotFound, type Actor, type ShipmentStore } from './store';
import type { Tracking } from './tracking';

const refusal = (code: string, message: string, details?: Record<string, unknown>) =>
  new AppError(code, code === 'PICKUP_CODE_INVALID' ? 422 : 409, message, details);
const notRequired = () =>
  refusal('PICKUP_CODE_NOT_REQUIRED', 'This pickup is not handed over against a code.');
const alreadyConfirmed = () =>
  refusal('PICKUP_ALREADY_CONFIRMED', 'The pickup was already confirmed with its code.');
const expired = () =>
  refusal('PICKUP_CODE_EXPIRED', 'This pickup code has expired: ask the carrier for a new one.');
const locked = () =>
  refusal(
    'PICKUP_CODE_LOCKED',
    'Too many wrong codes: ask the carrier for a new one for the driver.',
  );

/**
 * P2: asks the carrier for a booking's code and keeps only its digest. The code itself goes no
 * further than this function.
 */
export async function issueCode(input: {
  provider: LogisticsProvider;
  key: string;
  shipmentId: string;
  providerRef: string;
  issue: number;
  expiresAt: Date;
}): Promise<{ digest: string; expiresAt: Date }> {
  const { code } = await carrier(() =>
    input.provider.issuePickupCode({
      providerRef: input.providerRef,
      shipmentId: input.shipmentId,
      issue: input.issue,
      expiresAt: input.expiresAt,
    }),
  );
  if (!PICKUP_CODE.test(code)) {
    throw new AppError(
      'PROVIDER_REJECTED',
      502,
      'The carrier gave a pickup code that is not valid.',
    );
  }
  return {
    digest: pickupCodeDigest(input.key, input.shipmentId, input.issue, code),
    expiresAt: input.expiresAt,
  };
}

export function createPickups(deps: {
  db: Db;
  clock: Clock;
  /** The carrier that booked the shipment (§8: pinned). */
  carrierOf: CarrierOf;
  store: ShipmentStore;
  tracking: Tracking;
  key: string;
}) {
  const { db, clock, carrierOf, store, tracking, key } = deps;

  /** A pickup waiting for its code, or the refusal for why it is not. */
  function assertWaiting(s: Shipment) {
    if (!s.pickupCodeRequired) throw notRequired();
    if (s.pickupConfirmedAt) throw alreadyConfirmed();
    if (s.status !== 'booked') SHIPMENT.assert(s.status, 'picked_up');
  }

  type Outcome = { refuse: AppError } | { shipment: Shipment; replay: boolean };

  return {
    /** The pickup as routes show it. */
    view: (s: Shipment) => pickupView(s, clock.now()),

    /** A seller's own shipment; another seller's is not found. */
    async ofSeller(orgId: string, id: string): Promise<Shipment> {
      const shipment = await store.get(id);
      if (shipment.sellerOrgId !== orgId) throw shipmentNotFound();
      return shipment;
    },

    /**
     * P1–P5: the driver's code, entered by the seller's staff (or Ops for them). Right, unexpired
     * and not locked: the goods are collected and the carrier's held updates applied (P6).
     */
    async confirm(id: string, code: string, actor: Actor): Promise<Shipment> {
      const outcome = await db.transaction(async (tx): Promise<Outcome> => {
        const s = await store.lock(tx, id);
        if (!s.pickupCodeRequired) return { refuse: notRequired() };
        if (s.pickupConfirmedAt) {
          // P5: the same code again is a replay; another code is not.
          return pickupCodeMatches(key, s, code)
            ? { shipment: s, replay: true }
            : { refuse: alreadyConfirmed() };
        }
        if (s.status !== 'booked') SHIPMENT.assert(s.status, 'picked_up');
        const now = clock.now();
        if (s.pickupCodeLockedAt) return { refuse: locked() };
        if (!s.pickupCodeExpiresAt || s.pickupCodeExpiresAt.getTime() <= now.getTime()) {
          return { refuse: expired() };
        }
        if (!pickupCodeMatches(key, s, code)) {
          const attempts = s.pickupCodeAttempts + 1;
          const isLocked = attempts >= PICKUP_CODE_MAX_ATTEMPTS;
          await store.patch(
            tx,
            s,
            actor,
            'logistics.shipment.pickup_code_refused',
            { pickupCodeAttempts: attempts, pickupCodeLockedAt: isLocked ? now : null },
            { issue: s.pickupCodeIssue, attempt: attempts, locked: isLocked },
          );
          return {
            refuse: isLocked
              ? locked()
              : refusal('PICKUP_CODE_INVALID', 'That is not the driver’s pickup code.', {
                  attemptsLeft: PICKUP_CODE_MAX_ATTEMPTS - attempts,
                }),
          };
        }
        const row = await store.move(
          tx,
          s,
          'picked_up',
          actor,
          { pickupConfirmedAt: now, pickupConfirmedBy: actor.id, pickedUpAt: s.pickedUpAt ?? now },
          { via: 'pickup_code', issue: s.pickupCodeIssue },
        );
        await store.publish(
          tx,
          ShipmentPickedUpV1,
          { ...eventBase(row), at: now.toISOString() },
          actor.requestId,
        );
        return { shipment: row, replay: false };
      });
      // The refusal after the commit, so a wrong attempt is counted (P5).
      if ('refuse' in outcome) throw outcome.refuse;
      if (outcome.replay) return outcome.shipment;
      // The pickup is confirmed and committed: a failure applying the held updates must not answer
      // it as an error. They stay pending and the retry job applies them in order (§7).
      await tracking.applyHeld(id).catch(() => undefined);
      return store.get(id);
    },

    /**
     * P4: the carrier gives the driver a new code (the next issue), with fresh attempts and a new
     * expiry; at most `PICKUP_CODE_MAX_ISSUES` per shipment.
     */
    async reissue(id: string, actor: Actor): Promise<Shipment> {
      const shipment = await store.get(id);
      assertWaiting(shipment);
      if (shipment.pickupCodeIssue >= PICKUP_CODE_MAX_ISSUES) {
        throw refusal(
          'PICKUP_CODE_LIMIT',
          'This pickup has had all its codes: Ops cancel it and book again.',
        );
      }
      const issue = shipment.pickupCodeIssue + 1;
      const expiresAt = pickupCodeExpiry(shipment.pickupDate, istDate(clock.now()));
      const code = await issueCode({
        provider: carrierOf(shipment),
        key,
        shipmentId: shipment.id,
        providerRef: shipment.providerRef!,
        issue,
        expiresAt,
      });
      return db.transaction(async (tx) => {
        const current = await store.lock(tx, id);
        assertWaiting(current);
        // Another request stored this issue (the carrier answers one issue with one code).
        if (current.pickupCodeIssue >= issue) return current;
        return store.patch(
          tx,
          current,
          actor,
          'logistics.shipment.pickup_code_issued',
          {
            pickupCodeDigest: code.digest,
            pickupCodeIssue: issue,
            pickupCodeExpiresAt: expiresAt,
            pickupCodeAttempts: 0,
            pickupCodeLockedAt: null,
          },
          { issue, expiresAt: expiresAt.toISOString() },
        );
      });
    },
  };
}

export type Pickups = ReturnType<typeof createPickups>;
