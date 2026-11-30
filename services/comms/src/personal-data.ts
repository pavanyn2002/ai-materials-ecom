// Comms' part of a person's data rights (docs/design/data-rights.md §4.2, §6, the `comms` row).
// Export: the person's notifications and their deliveries, preferences, the marketing-consent copy,
// their browsers and the messages they wrote in threads; never another person's rows, an address
// hash, a provider's id or a browser's keys. Blocks erasure: nothing. Erasure, in one transaction:
// notification variables erased and the rows held a year as the message log (DPDP Rules r.8(3);
// the existing purges delete them); preferences, the consent copy and push subscriptions deleted;
// their thread messages' text replaced. A repeat erases nothing more and reports the same holds.
// TC-05: the person's consent records on SMS and WhatsApp are exported and deleted with their
// preferences (Identity keeps its own consent record); a number's STOP is the number's, not the
// person's, and stays, so marketing to that number stays stopped.
import {
  ERASED_TEXT,
  HOLD_REASONS,
  holdFor,
  logsUntil,
  safeRows,
  type ErasureBlocker,
  type ErasureOutcome,
  type PersonalDataExport,
} from '@platform/contracts/data-rights';
import { writeAudit } from '@platform/db-kit';
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq, isNotNull, ne, sql } from 'drizzle-orm';
import {
  channelDeliveries,
  consentRecords,
  conversationMessages,
  conversations,
  marketingConsents,
  notifications,
  preferences,
  pushSubscriptions,
} from './db/schema';

export const PERSONAL_DATA_PART = 'comms';

/** A browser's push service, without the path that identifies the browser. */
const originOf = (endpoint: string): string | null => {
  try {
    return new URL(endpoint).origin;
  } catch {
    return null;
  }
};

export function createPersonalData({ db, clock }: { db: Db; clock: Clock }) {
  const mine = (userId: string) => eq(notifications.recipientUserId, userId);

  return {
    /** The person's rows by kind, selected by their id alone (I2). */
    async export(userId: string): Promise<PersonalDataExport> {
      const [sent, deliveries, choices, consent, browsers, written, proofs] = await Promise.all([
        db
          .select({
            id: notifications.id,
            category: notifications.category,
            templateKey: notifications.templateKey,
            templateVersion: notifications.templateVersion,
            status: notifications.status,
            // The variables, until the 90-day purge or an erasure clears them.
            payload: notifications.payload,
            readAt: notifications.readAt,
            createdAt: notifications.createdAt,
          })
          .from(notifications)
          .where(mine(userId))
          .orderBy(asc(notifications.createdAt), asc(notifications.id)),
        db
          .select({
            id: channelDeliveries.id,
            notificationId: channelDeliveries.notificationId,
            channel: channelDeliveries.channel,
            status: channelDeliveries.status,
            sentAt: channelDeliveries.sentAt,
            deliveredAt: channelDeliveries.deliveredAt,
          })
          .from(channelDeliveries)
          .innerJoin(notifications, eq(channelDeliveries.notificationId, notifications.id))
          .where(mine(userId))
          .orderBy(asc(channelDeliveries.createdAt), asc(channelDeliveries.id)),
        db
          .select({
            category: preferences.category,
            channel: preferences.channel,
            enabled: preferences.enabled,
            updatedAt: preferences.updatedAt,
          })
          .from(preferences)
          .where(eq(preferences.userId, userId))
          .orderBy(asc(preferences.category), asc(preferences.channel)),
        db
          .select({
            granted: marketingConsents.granted,
            consentAt: marketingConsents.consentAt,
            updatedAt: marketingConsents.updatedAt,
          })
          .from(marketingConsents)
          .where(eq(marketingConsents.userId, userId)),
        db
          .select({
            id: pushSubscriptions.id,
            endpoint: pushSubscriptions.endpoint,
            // Which app, what the person's browser called itself, and the session that added it.
            app: pushSubscriptions.app,
            label: pushSubscriptions.label,
            sessionId: pushSubscriptions.sessionId,
            createdAt: pushSubscriptions.createdAt,
            lastUsedAt: pushSubscriptions.lastUsedAt,
          })
          .from(pushSubscriptions)
          .where(eq(pushSubscriptions.userId, userId))
          .orderBy(asc(pushSubscriptions.createdAt), asc(pushSubscriptions.id)),
        db
          .select({
            id: conversationMessages.id,
            conversationId: conversationMessages.conversationId,
            contextRef: conversations.contextRef,
            authorKind: conversationMessages.authorKind,
            body: conversationMessages.body,
            createdAt: conversationMessages.createdAt,
          })
          .from(conversationMessages)
          .innerJoin(conversations, eq(conversationMessages.conversationId, conversations.id))
          .where(eq(conversationMessages.authorRef, userId))
          .orderBy(asc(conversationMessages.createdAt), asc(conversationMessages.id)),
        db
          .select({
            id: consentRecords.id,
            channel: consentRecords.channel,
            category: consentRecords.category,
            action: consentRecords.action,
            source: consentRecords.source,
            noticeVersion: consentRecords.noticeVersion,
            occurredAt: consentRecords.occurredAt,
          })
          .from(consentRecords)
          .where(eq(consentRecords.userId, userId))
          .orderBy(asc(consentRecords.occurredAt), asc(consentRecords.id)),
      ]);
      return {
        part: PERSONAL_DATA_PART,
        records: {
          notifications: safeRows(sent),
          deliveries: safeRows(deliveries),
          preferences: safeRows(choices),
          marketingConsent: safeRows(consent),
          // The push service only: the full endpoint and the keys address this one browser.
          pushSubscriptions: safeRows(
            browsers.map(({ endpoint, ...browser }) => ({
              ...browser,
              endpointOrigin: originOf(endpoint),
            })),
          ),
          threadMessages: safeRows(written),
          consentRecords: safeRows(proofs),
        },
      };
    },

    /** Nothing in Comms is open business. */
    async blockers(_userId: string): Promise<ErasureBlocker[]> {
      return [];
    },

    /** Deletes, detaches and holds the person's rows; audited with counts only (I7). */
    erase(userId: string, { requestId }: { requestId: string }): Promise<ErasureOutcome> {
      return db.transaction(async (tx) => {
        const now = clock.now();
        const cleared = await tx
          .update(notifications)
          // SQL null, as the purge leaves it, not a JSON null.
          .set({ payload: sql`null`, updatedAt: now })
          .where(and(mine(userId), isNotNull(notifications.payload)))
          .returning({ id: notifications.id });
        const kept = await tx
          .select({ createdAt: notifications.createdAt })
          .from(notifications)
          .where(mine(userId));
        const choices = await tx
          .delete(preferences)
          .where(eq(preferences.userId, userId))
          .returning({ userId: preferences.userId });
        const consent = await tx
          .delete(marketingConsents)
          .where(eq(marketingConsents.userId, userId))
          .returning({ userId: marketingConsents.userId });
        const proofs = await tx
          .delete(consentRecords)
          .where(eq(consentRecords.userId, userId))
          .returning({ id: consentRecords.id });
        const browsers = await tx
          .delete(pushSubscriptions)
          .where(eq(pushSubscriptions.userId, userId))
          .returning({ id: pushSubscriptions.id });
        const written = await tx
          .update(conversationMessages)
          .set({ body: ERASED_TEXT })
          .where(
            and(
              eq(conversationMessages.authorRef, userId),
              ne(conversationMessages.body, ERASED_TEXT),
            ),
          )
          .returning({ id: conversationMessages.id });

        const outcome: ErasureOutcome = {
          part: PERSONAL_DATA_PART,
          deleted: {
            preferences: choices.length,
            marketingConsent: consent.length,
            pushSubscriptions: browsers.length,
            consentRecords: proofs.length,
          },
          detached: { notifications: cleared.length, threadMessages: written.length },
          held: holdFor(
            'message log',
            HOLD_REASONS.logs,
            kept.map((row) => row.createdAt),
            logsUntil,
          ),
        };
        await writeAudit(
          tx,
          {
            actor: { type: 'system' },
            action: 'recipient.personal_data.erased',
            aggregate: { type: 'user', id: userId },
            after: { deleted: outcome.deleted, detached: outcome.detached, held: outcome.held },
            requestId,
          },
          clock,
        );
        return outcome;
      });
    },
  };
}

export type PersonalData = ReturnType<typeof createPersonalData>;
