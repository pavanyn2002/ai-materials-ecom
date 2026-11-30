// Consent records (DPDP, compliance note §5.7). Account and transactional consent come with
// sign-up and end with account closure; marketing and analytics can be given and withdrawn.
import { ConsentRecordedV1 } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { newId, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db } from '@platform/outbox';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { shippedIdentitySettings, type IdentitySettings } from './settings';
import { consents } from './db/schema';

export const CONSENT_PURPOSES = [
  'account',
  'analytics',
  'marketing',
  'personalisation',
  'transactional',
] as const;
// Personalisation lets boards and orders shape the style profile (docs/design/style-quiz.md ST3).
export const OPTIONAL_PURPOSES = ['analytics', 'marketing', 'personalisation'] as const;
export type OptionalPurpose = (typeof OPTIONAL_PURPOSES)[number];

export function createConsentService({
  db,
  clock,
  settings = shippedIdentitySettings,
}: {
  db: Db;
  clock: Clock;
  /** `policy.privacy.version` on core-api's register (configuration.md S3). */
  settings?: IdentitySettings | undefined;
}) {
  return {
    /** The current state of every purpose, in a stable order. */
    async list(userId: string) {
      const rows = await db
        .select()
        .from(consents)
        .where(eq(consents.userId, userId))
        .orderBy(desc(consents.givenAt));
      return CONSENT_PURPOSES.map((purpose) => {
        const latest = rows.find((row) => row.purpose === purpose);
        return {
          purpose,
          granted: Boolean(latest && !latest.withdrawnAt),
          noticeVersion: latest?.noticeVersion ?? null,
          givenAt: latest?.givenAt ?? null,
          withdrawnAt: latest?.withdrawnAt ?? null,
        };
      });
    },

    /**
     * The account consent in force: the notice a person acts under when they ask for their data
     * or its erasure (dpdp-loose-ends.md A3). The newest not withdrawn; null when there is none
     * (an account seeded before consent records).
     */
    async accountConsent(userId: string) {
      const [row] = await db
        .select({
          id: consents.id,
          noticeVersion: consents.noticeVersion,
          givenAt: consents.givenAt,
        })
        .from(consents)
        .where(
          and(
            eq(consents.userId, userId),
            eq(consents.purpose, 'account'),
            isNull(consents.withdrawnAt),
          ),
        )
        .orderBy(desc(consents.givenAt), desc(consents.id))
        .limit(1);
      return row ?? null;
    },

    async record(
      userId: string,
      input: { purpose: OptionalPurpose; granted: boolean },
      context: { ipHash: string; requestId?: string },
    ) {
      const now = clock.now();
      const noticeVersion = await settings.textAt('policy.privacy.version', now);
      await db.transaction(async (tx) => {
        if (input.granted) {
          await tx.insert(consents).values({
            id: newId('cns'),
            userId,
            purpose: input.purpose,
            noticeVersion,
            givenAt: now,
            channel: 'preferences',
            ipHash: context.ipHash,
          });
        } else {
          await tx
            .update(consents)
            .set({ withdrawnAt: now })
            .where(
              and(
                eq(consents.userId, userId),
                eq(consents.purpose, input.purpose),
                isNull(consents.withdrawnAt),
              ),
            );
        }
        const request = context.requestId ? { requestId: context.requestId } : {};
        await enqueueEvent(
          tx,
          ConsentRecordedV1,
          {
            data: { userId, purpose: input.purpose, granted: input.granted },
            producer: 'identity',
            ...request,
          },
          clock,
        );
        await writeAudit(
          tx,
          {
            actor: { type: 'user', id: userId },
            action: input.granted ? 'consent.given' : 'consent.withdrawn',
            aggregate: { type: 'user', id: userId },
            after: { purpose: input.purpose },
            ...request,
          },
          clock,
        );
      });
    },
  };
}

export type ConsentService = ReturnType<typeof createConsentService>;
