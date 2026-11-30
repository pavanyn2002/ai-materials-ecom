// The gateway's store in Postgres. A quota unit is taken by one statement that inserts the day's
// row or adds to it only while it is under the quota, so concurrent calls never pass it (G1).
import type { AiStore } from '@platform/ai';
import type { Db } from '@platform/outbox';
import { and, eq, gt, sql } from 'drizzle-orm';
import { aiCalls, aiPurposeSettings, aiQuotaUsage } from './schema';

export function postgresAiStore(db: Db): AiStore {
  return {
    async settings(purpose) {
      const [row] = await db
        .select({ enabled: aiPurposeSettings.enabled, dailyQuota: aiPurposeSettings.dailyQuota })
        .from(aiPurposeSettings)
        .where(eq(aiPurposeSettings.purpose, purpose));
      return row ?? null;
    },
    async consume(purpose, orgKey, day, quota) {
      if (quota <= 0) return false;
      const taken = await db
        .insert(aiQuotaUsage)
        .values({ purpose, orgKey, day, used: 1 })
        .onConflictDoUpdate({
          target: [aiQuotaUsage.purpose, aiQuotaUsage.orgKey, aiQuotaUsage.day],
          set: { used: sql`${aiQuotaUsage.used} + 1` },
          setWhere: sql`${aiQuotaUsage.used} < ${quota}`,
        })
        .returning({ used: aiQuotaUsage.used });
      return taken.length === 1;
    },
    async giveBack(purpose, orgKey, day) {
      const row = and(
        eq(aiQuotaUsage.purpose, purpose),
        eq(aiQuotaUsage.orgKey, orgKey),
        eq(aiQuotaUsage.day, day),
      );
      // The last unit removes the row, which never holds zero.
      const lowered = await db
        .update(aiQuotaUsage)
        .set({ used: sql`${aiQuotaUsage.used} - 1` })
        .where(and(row, gt(aiQuotaUsage.used, 1)));
      if (!lowered.rowCount)
        await db.delete(aiQuotaUsage).where(and(row, eq(aiQuotaUsage.used, 1)));
    },
    async log(entry) {
      await db.insert(aiCalls).values({
        id: entry.id,
        purpose: entry.purpose,
        promptVersion: entry.promptVersion,
        provider: entry.provider,
        model: entry.model,
        orgKey: entry.orgKey,
        actorRef: entry.actorRef,
        subjectRef: entry.subjectRef,
        outcome: entry.outcome,
        inputTokens: entry.inputTokens,
        outputTokens: entry.outputTokens,
        latencyMs: entry.latencyMs,
        createdAt: entry.at,
      });
    },
  };
}
