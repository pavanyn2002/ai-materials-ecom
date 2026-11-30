// Step-up and contact changes (identity.md §4.6): changing a phone or email needs a fresh code on
// an existing contact (step-up, valid ten minutes) and then a code on the new contact.
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import type { ContactKind } from '../contact';
import type { IdentityCrypto } from '../crypto';
import { identities, sessions } from '../db/schema';
import { maskContact } from '../mask';
import {
  challengeError,
  contactOrThrow,
  type Challenges,
  type CheckOutcome,
  type RequestContext,
} from './challenges';

export const STEP_UP_WINDOW_MS = 10 * 60_000;

interface Deps {
  db: Db;
  crypto: IdentityCrypto;
  clock: Clock;
  challenges: Challenges;
}

interface Caller {
  userId: string;
  sessionId: string;
  requestId?: string;
}

const isUniqueViolation = (error: unknown): boolean =>
  (error as { code?: string; cause?: { code?: string } }).cause?.code === '23505' ||
  (error as { code?: string }).code === '23505';

export function createContactService({ db, crypto, clock, challenges }: Deps) {
  const verifiedIdentities = (userId: string) =>
    db
      .select()
      .from(identities)
      .where(and(eq(identities.userId, userId), isNotNull(identities.verifiedAt)))
      .orderBy(asc(identities.createdAt));

  async function requireStepUp(caller: Caller) {
    const [session] = await db
      .select({ stepUpAt: sessions.stepUpAt })
      .from(sessions)
      .where(and(eq(sessions.id, caller.sessionId), eq(sessions.userId, caller.userId)));
    const at = session?.stepUpAt;
    if (!at || clock.now().getTime() - at.getTime() > STEP_UP_WINDOW_MS) {
      throw new AppError(
        'STEP_UP_REQUIRED',
        403,
        'Confirm with a code sent to your current contact first.',
      );
    }
  }

  async function audit(caller: Caller, action: string, identityId: string, after?: unknown) {
    await writeAudit(
      db,
      {
        actor: { type: 'user', id: caller.userId },
        action,
        aggregate: { type: 'identity', id: identityId },
        ...(after === undefined ? {} : { after }),
        ...(caller.requestId ? { requestId: caller.requestId } : {}),
      },
      clock,
    );
  }

  return {
    /** Sends a step-up code to the primary contact. */
    async stepUpStart(caller: Caller, context: RequestContext) {
      const contacts = await verifiedIdentities(caller.userId);
      const target = contacts.find((identity) => identity.isPrimary) ?? contacts[0];
      if (!target) throw new AppError('NOT_FOUND', 404, 'No verified contact to confirm with.');
      const normalised = crypto.decrypt(target.valueEnc);
      const issued = await challenges.issue(
        { kind: target.kind, normalised, purpose: 'step_up', userId: caller.userId },
        context,
      );
      return { ...issued, sentTo: maskContact(target.kind, normalised) };
    },

    async stepUpVerify(caller: Caller, input: { challengeId: string; code: string }) {
      const now = clock.now();
      const outcome = await db.transaction(async (tx): Promise<CheckOutcome> => {
        const checked = await challenges.check(tx, {
          ...input,
          purpose: 'step_up',
          userId: caller.userId,
        });
        if (checked.kind === 'ok') {
          await tx.update(sessions).set({ stepUpAt: now }).where(eq(sessions.id, caller.sessionId));
        }
        return checked;
      });
      if (outcome.kind !== 'ok') throw challengeError(outcome);
      return { stepUpUntil: new Date(now.getTime() + STEP_UP_WINDOW_MS) };
    },

    /** Sends a verification code to a new contact (after step-up). */
    async addStart(
      caller: Caller,
      input: { kind: ContactKind; value: string; replace: boolean },
      context: RequestContext,
    ) {
      await requireStepUp(caller);
      const normalised = contactOrThrow(input.kind, input.value);
      const [taken] = await db
        .select({ id: identities.id })
        .from(identities)
        .where(
          and(
            eq(identities.valueHash, challenges.valueHash(input.kind, normalised)),
            isNotNull(identities.verifiedAt),
          ),
        );
      if (taken)
        throw new AppError('IDENTITY_IN_USE', 409, `That ${input.kind} is already in use.`);
      return challenges.issue(
        {
          kind: input.kind,
          normalised,
          purpose: 'verify_identity',
          userId: caller.userId,
          replaceExisting: input.replace,
        },
        context,
      );
    },

    async addVerify(caller: Caller, input: { challengeId: string; code: string }) {
      const now = clock.now();
      const identityId = newId('idn');
      type Outcome = Exclude<CheckOutcome, { kind: 'ok' }> | { kind: 'ok'; replaced: number };
      let outcome: Outcome;
      try {
        outcome = await db.transaction(async (tx): Promise<Outcome> => {
          const checked = await challenges.check(tx, {
            ...input,
            purpose: 'verify_identity',
            userId: caller.userId,
          });
          if (checked.kind !== 'ok') return checked;
          const { challenge } = checked;
          const sameKind = await tx
            .select()
            .from(identities)
            .where(
              and(
                eq(identities.userId, caller.userId),
                eq(identities.kind, challenge.identityKind),
              ),
            );
          const replaced = challenge.replaceExisting ? sameKind : [];
          const others = await tx
            .select()
            .from(identities)
            .where(eq(identities.userId, caller.userId));
          const keepsPrimary = others.some(
            (i) => i.isPrimary && !replaced.some((r) => r.id === i.id),
          );
          for (const old of replaced) await tx.delete(identities).where(eq(identities.id, old.id));
          await tx.insert(identities).values({
            id: identityId,
            userId: caller.userId,
            kind: challenge.identityKind,
            valueEnc: challenge.valueEnc,
            valueHash: challenge.valueHash,
            verifiedAt: now,
            isPrimary: !keepsPrimary,
            createdAt: now,
          });
          return { kind: 'ok', replaced: replaced.length };
        });
      } catch (error) {
        if (isUniqueViolation(error))
          throw new AppError('IDENTITY_IN_USE', 409, 'That contact is already in use.');
        throw error;
      }
      if (outcome.kind !== 'ok') throw challengeError(outcome);
      await audit(
        caller,
        outcome.replaced > 0 ? 'identity.replaced' : 'identity.added',
        identityId,
      );
      return { identityId };
    },

    async remove(caller: Caller, identityId: string) {
      await requireStepUp(caller);
      const contacts = await verifiedIdentities(caller.userId);
      const target = contacts.find((identity) => identity.id === identityId);
      if (!target) throw new AppError('NOT_FOUND', 404, 'Contact not found.');
      if (contacts.length <= 1)
        throw new AppError('LAST_IDENTITY', 409, 'You must keep at least one contact.');
      await db.transaction(async (tx) => {
        await tx.delete(identities).where(eq(identities.id, identityId));
        const next = contacts.find((identity) => identity.id !== identityId);
        if (target.isPrimary && next) {
          await tx.update(identities).set({ isPrimary: true }).where(eq(identities.id, next.id));
        }
      });
      await audit(caller, 'identity.removed', identityId);
    },
  };
}

export type ContactService = ReturnType<typeof createContactService>;
