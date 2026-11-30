// OTP login (identity.md §4.1): first login creates the user, its verified contact and the
// account and transactional consents; every login creates a session. The service is for adults
// (DPDP Rules 2025 r.10; dpdp-loose-ends.md A1): a code that would create an account is refused
// unless the person declares they are 18 or over, and the account consent keeps the declaration.
import { UserCreatedV1 } from '@platform/contracts';
import { PRIVACY_NOTICE_VERSION } from '@platform/contracts/policies';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { ContactKind } from '../contact';
import type { IdentityCrypto } from '../crypto';
import { consents, identities, memberships, organisations, users } from '../db/schema';
import {
  challengeError,
  contactOrThrow,
  type Challenge,
  type Challenges,
  type CheckOutcome,
  type IssuedChallenge,
  type RequestContext,
} from './challenges';
import type { SessionService } from './sessions';
import { shippedIdentitySettings, type IdentitySettings } from '../settings';

export { DEFAULT_OTP_POLICY, type OtpPolicy, type RequestContext } from './challenges';

/**
 * The privacy notice's shipped version (compliance.md K1); consent rows record the register's
 * `policy.privacy.version` in force (configuration.md S3), this until it has one.
 */
export const NOTICE_VERSION = PRIVACY_NOTICE_VERSION;

/**
 * A1: refused before anything is written, inside the code's transaction, so the code stays good
 * and the person may send it again with the declaration.
 */
export const adultDeclarationRequired = () =>
  new AppError(
    'ADULT_DECLARATION_REQUIRED',
    422,
    'This service is for adults. Confirm you are 18 or over to create an account.',
  );

export interface LoginResult {
  sessionToken: string;
  expiresAt: Date;
  user: { id: string; displayName: string | null };
  organisations: { id: string; kind: string; displayName: string; role: string }[];
  activeOrgId: string | null;
}

interface Deps {
  db: Db;
  crypto: IdentityCrypto;
  clock: Clock;
  challenges: Challenges;
  sessions: SessionService;
  /** `policy.privacy.version` on core-api's register (configuration.md S3). */
  settings?: IdentitySettings | undefined;
}

export function createOtpService({
  db,
  crypto,
  clock,
  challenges,
  sessions,
  settings = shippedIdentitySettings,
}: Deps) {
  async function findOrCreateUser(
    tx: Tx,
    challenge: Challenge,
    now: Date,
    context: RequestContext & { adultDeclared: boolean },
  ) {
    const [existing] = await tx
      .select({ user: users })
      .from(identities)
      .innerJoin(users, eq(users.id, identities.userId))
      .where(and(eq(identities.valueHash, challenge.valueHash), isNotNull(identities.verifiedAt)));
    if (existing) return existing.user;
    // A1: throwing rolls the transaction back, the code's use with it.
    if (!context.adultDeclared) throw adultDeclarationRequired();

    const userId = newId('usr');
    const [user] = await tx
      .insert(users)
      .values({ id: userId, createdAt: now, updatedAt: now, lastActiveAt: now })
      .returning();
    await tx.insert(identities).values({
      id: newId('idn'),
      userId,
      kind: challenge.identityKind,
      valueEnc: challenge.valueEnc,
      valueHash: challenge.valueHash,
      verifiedAt: now,
      isPrimary: true,
      createdAt: now,
    });
    const noticeVersion = await settings.textAt('policy.privacy.version', now);
    await tx.insert(consents).values(
      (['account', 'transactional'] as const).map((purpose) => ({
        id: newId('cns'),
        userId,
        purpose,
        noticeVersion,
        givenAt: now,
        channel: 'otp_login',
        ipHash: challenge.ipHash,
        // A1: the account consent keeps the declaration of age.
        adultDeclaredAt: purpose === 'account' ? now : null,
      })),
    );
    const requestId = context.requestId ? { requestId: context.requestId } : {};
    await enqueueEvent(
      tx,
      UserCreatedV1,
      {
        data: {
          userId,
          signupMethod: challenge.identityKind === 'phone' ? 'phone_otp' : 'email_otp',
        },
        producer: 'identity',
        ...requestId,
      },
      clock,
    );
    await writeAudit(
      tx,
      {
        actor: { type: 'user', id: userId },
        action: 'user.created',
        aggregate: { type: 'user', id: userId },
        after: { kind: challenge.identityKind },
        ...requestId,
      },
      clock,
    );
    return user as typeof users.$inferSelect;
  }

  type Outcome =
    | Exclude<CheckOutcome, { kind: 'ok' }>
    | { kind: 'suspended' }
    | { kind: 'ok'; result: LoginResult };

  return {
    request(
      input: { kind: ContactKind; value: string; purpose: 'login' },
      context: RequestContext,
    ): Promise<IssuedChallenge> {
      const normalised = contactOrThrow(input.kind, input.value);
      return challenges.issue({ kind: input.kind, normalised, purpose: 'login' }, context);
    },

    async verify(
      input: { challengeId: string; code: string; adultDeclared?: boolean | undefined },
      context: RequestContext,
    ): Promise<LoginResult> {
      const now = clock.now();
      const { adultDeclared = false, ...code } = input;
      const outcome = await db.transaction(async (tx): Promise<Outcome> => {
        const checked = await challenges.check(tx, { ...code, purpose: 'login' });
        if (checked.kind !== 'ok') return checked;

        const user = await findOrCreateUser(tx, checked.challenge, now, {
          ...context,
          adultDeclared,
        });
        if (user.status !== 'active') return { kind: 'suspended' };
        await tx.update(users).set({ lastActiveAt: now }).where(eq(users.id, user.id));

        const orgs = await tx
          .select({
            id: organisations.id,
            kind: organisations.kind,
            displayName: organisations.displayName,
            role: memberships.role,
          })
          .from(memberships)
          .innerJoin(organisations, eq(organisations.id, memberships.orgId))
          .where(
            and(
              eq(memberships.userId, user.id),
              eq(memberships.status, 'active'),
              eq(organisations.status, 'active'),
            ),
          );
        const activeOrgId = orgs.length === 1 ? (orgs[0]?.id ?? null) : null;
        const session = await sessions.create(tx, {
          userId: user.id,
          kind: 'user',
          activeOrgId,
          ipHash: crypto.lookupHash(`ip:${context.ip}`),
          ...(context.userAgent ? { userAgent: context.userAgent } : {}),
          ...(context.requestId ? { requestId: context.requestId } : {}),
        });
        return {
          kind: 'ok',
          result: {
            sessionToken: session.token,
            expiresAt: session.expiresAt,
            user: { id: user.id, displayName: user.displayName },
            organisations: orgs,
            activeOrgId,
          },
        };
      });

      if (outcome.kind === 'ok') return outcome.result;
      if (outcome.kind === 'suspended') {
        throw new AppError('ACCOUNT_SUSPENDED', 403, 'This account is suspended. Contact support.');
      }
      throw challengeError(outcome);
    },
  };
}

export type OtpService = ReturnType<typeof createOtpService>;
