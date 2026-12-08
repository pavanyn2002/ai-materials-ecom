// One-time code challenges shared by login, step-up and contact verification (ADR-0004):
// six digits, five minutes, five attempts, only the newest code per contact is valid, and the
// cooldown and per-contact and per-IP limits are counted in Postgres.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { normaliseContact, type ContactKind } from '../contact';
import { otpCode, type IdentityCrypto } from '../crypto';
import { otpChallenges } from '../db/schema';
import type { Messenger } from '../messenger';

export interface OtpPolicy {
  ttlMs: number;
  maxAttempts: number;
  resendCooldownMs: number;
  perIdentity: { max: number; windowMs: number };
  perIp: { max: number; windowMs: number };
}

export const DEFAULT_OTP_POLICY: OtpPolicy = {
  ttlMs: 5 * 60_000,
  maxAttempts: 5,
  resendCooldownMs: 30_000,
  perIdentity: { max: 5, windowMs: 15 * 60_000 },
  perIp: { max: 20, windowMs: 3_600_000 },
};

export type ChallengePurpose = 'login' | 'verify_identity' | 'step_up';
export type Challenge = typeof otpChallenges.$inferSelect;

export interface RequestContext {
  ip: string;
  userAgent?: string;
  requestId?: string;
}

export interface IssuedChallenge {
  challengeId: string;
  expiresAt: Date;
  resendAfterSeconds: number;
}

export type CheckOutcome =
  | { kind: 'ok'; challenge: Challenge }
  | { kind: 'invalid'; attemptsLeft?: number }
  | { kind: 'expired' }
  | { kind: 'locked' };

/** The error to send for a failed check. */
export function challengeError(outcome: Exclude<CheckOutcome, { kind: 'ok' }>): AppError {
  switch (outcome.kind) {
    case 'invalid':
      return new AppError(
        'OTP_INVALID',
        400,
        'That code is not right.',
        outcome.attemptsLeft === undefined ? undefined : { attemptsLeft: outcome.attemptsLeft },
      );
    case 'expired':
      return new AppError('OTP_EXPIRED', 400, 'That code has expired. Ask for a new one.');
    case 'locked':
      return new AppError('OTP_LOCKED', 423, 'Too many wrong codes. Ask for a new one.');
  }
}

/** Normalised contact, or CONTACT_INVALID (400). */
export function contactOrThrow(kind: ContactKind, value: string): string {
  const normalised = normaliseContact(kind, value);
  if (!normalised) {
    throw new AppError(
      'CONTACT_INVALID',
      400,
      `That ${kind === 'phone' ? 'number' : 'email'} is not valid.`,
    );
  }
  return normalised;
}

const rateLimited = (retryAfterMs: number) =>
  new AppError('OTP_RATE_LIMITED', 429, 'Too many codes requested. Try again shortly.', {
    retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
  });

/**
 * Staging only (config refuses it elsewhere): contacts whose code is fixed and never sent, so the
 * staging smoke suite can sign in (R0-16). Limits and expiry still apply.
 */
export interface OtpTestContacts {
  /** Normalised values, e.g. `+919990000001`. */
  values: ReadonlySet<string>;
  code: string;
}

interface Deps {
  db: Db;
  crypto: IdentityCrypto;
  clock: Clock;
  messenger: Messenger;
  policy: OtpPolicy;
  testContacts?: OtpTestContacts;
}

export function createChallenges({ db, crypto, clock, messenger, policy, testContacts }: Deps) {
  /** Number of challenges in the window and when the oldest one leaves it. */
  async function windowUsage(
    tx: Tx,
    column: typeof otpChallenges.valueHash | typeof otpChallenges.ipHash,
    hash: string,
    windowMs: number,
    now: Date,
  ) {
    const since = new Date(now.getTime() - windowMs);
    const rows = await tx
      .select({ createdAt: otpChallenges.createdAt })
      .from(otpChallenges)
      .where(and(eq(column, hash), gt(otpChallenges.createdAt, since)))
      .orderBy(asc(otpChallenges.createdAt));
    const oldest = rows[0]?.createdAt;
    return { used: rows.length, freesAt: oldest ? oldest.getTime() + windowMs : now.getTime() };
  }

  return {
    valueHash: (kind: ContactKind, normalised: string) =>
      crypto.lookupHash(`${kind}:${normalised}`),

    /** Applies the limits, stores a new challenge (voiding older ones) and sends the code. */
    async issue(
      input: {
        kind: ContactKind;
        normalised: string;
        purpose: ChallengePurpose;
        userId?: string;
        replaceExisting?: boolean;
      },
      context: RequestContext,
    ): Promise<IssuedChallenge> {
      const now = clock.now();
      const valueHash = crypto.lookupHash(`${input.kind}:${input.normalised}`);
      const ipHash = crypto.lookupHash(`ip:${context.ip}`);

      const challengeId = newId('otp');
      const isTest = testContacts?.values.has(input.normalised) ?? false;
      const code = isTest && testContacts ? testContacts.code : otpCode();
      const expiresAt = new Date(now.getTime() + policy.ttlMs);
      await db.transaction(async (tx) => {
        // Requests for one contact, then for one address, take turns: the limits below and the
        // "only the newest code" rule hold even when several arrive at once. A request that
        // waited sees the one before it and is refused by the cooldown.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`otp:${valueHash}`}))`);
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`otp:${ipHash}`}))`);
        const [latest] = await tx
          .select({ createdAt: otpChallenges.createdAt })
          .from(otpChallenges)
          .where(eq(otpChallenges.valueHash, valueHash))
          .orderBy(desc(otpChallenges.createdAt))
          .limit(1);
        const sinceLatest = latest ? now.getTime() - latest.createdAt.getTime() : Infinity;
        if (sinceLatest < policy.resendCooldownMs)
          throw rateLimited(policy.resendCooldownMs - sinceLatest);

        for (const [column, hash, limit] of [
          [otpChallenges.valueHash, valueHash, policy.perIdentity],
          [otpChallenges.ipHash, ipHash, policy.perIp],
        ] as const) {
          const usage = await windowUsage(tx, column, hash, limit.windowMs, now);
          if (usage.used >= limit.max) throw rateLimited(usage.freesAt - now.getTime());
        }

        // Only the newest code for a contact is valid.
        await tx
          .update(otpChallenges)
          .set({ consumedAt: now })
          .where(and(eq(otpChallenges.valueHash, valueHash), isNull(otpChallenges.consumedAt)));
        await tx.insert(otpChallenges).values({
          id: challengeId,
          identityKind: input.kind,
          valueHash,
          valueEnc: crypto.encrypt(input.normalised),
          purpose: input.purpose,
          userId: input.userId ?? null,
          replaceExisting: input.replaceExisting ?? false,
          codeDigest: crypto.otpDigest(challengeId, code),
          maxAttempts: policy.maxAttempts,
          expiresAt,
          ipHash,
          userAgentHash: context.userAgent ? crypto.lookupHash(`ua:${context.userAgent}`) : null,
          createdAt: now,
        });
      });

      if (isTest)
        return { challengeId, expiresAt, resendAfterSeconds: policy.resendCooldownMs / 1000 };
      try {
        await messenger.sendOtp({
          kind: input.kind,
          to: input.normalised,
          code,
          purpose: input.purpose,
        });
      } catch {
        await db
          .update(otpChallenges)
          .set({ consumedAt: now })
          .where(eq(otpChallenges.id, challengeId));
        throw new AppError('OTP_DELIVERY_FAILED', 503, 'We could not send the code. Try again.');
      }
      return { challengeId, expiresAt, resendAfterSeconds: policy.resendCooldownMs / 1000 };
    },

    /**
     * Checks a code inside the caller's transaction and consumes the challenge on success. Failed
     * attempts are written too, so callers must return the outcome and throw after commit.
     * `userId`, when given, must match the user the challenge was issued to.
     */
    async check(
      tx: Tx,
      input: { challengeId: string; code: string; purpose: ChallengePurpose; userId?: string },
    ): Promise<CheckOutcome> {
      const now = clock.now();
      const [challenge] = await tx
        .select()
        .from(otpChallenges)
        .where(eq(otpChallenges.id, input.challengeId))
        .for('update');
      if (
        !challenge ||
        challenge.consumedAt ||
        challenge.purpose !== input.purpose ||
        (input.userId !== undefined && challenge.userId !== input.userId)
      ) {
        return { kind: 'invalid' };
      }
      if (challenge.lockedAt) return { kind: 'locked' };
      if (challenge.expiresAt <= now) return { kind: 'expired' };

      if (!crypto.otpMatches(challenge.id, input.code, challenge.codeDigest)) {
        const attempts = challenge.attempts + 1;
        const locked = attempts >= challenge.maxAttempts;
        await tx
          .update(otpChallenges)
          .set({ attempts, lockedAt: locked ? now : null })
          .where(eq(otpChallenges.id, challenge.id));
        return locked
          ? { kind: 'locked' }
          : { kind: 'invalid', attemptsLeft: challenge.maxAttempts - attempts };
      }
      await tx
        .update(otpChallenges)
        .set({ consumedAt: now })
        .where(eq(otpChallenges.id, challenge.id));
      return { kind: 'ok', challenge };
    },
  };
}

export type Challenges = ReturnType<typeof createChallenges>;
