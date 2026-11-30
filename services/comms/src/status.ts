// Provider outcomes (design §5, §6): delivery receipts update deliveries; hard bounces and
// complaints suppress the address on that channel.
import { newId, type Clock, type ContactKind } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { addressHash, normaliseAddress } from './address';
import { channelDeliveries, suppressions, type ChannelKind } from './db/schema';

export interface ProviderStatus {
  channel: ChannelKind;
  address: string;
  status: 'delivered' | 'failed' | 'hard_bounce' | 'complaint';
  providerMessageId?: string;
  source: string;
  /**
   * Whose deliveries the receipt may touch (adaptability.md §8, R3-33): the instances whose events
   * come where it came, `null` for the environment's provider. Unset: any delivery, as before.
   */
  providerInstances?: readonly (string | null)[] | undefined;
}

/** Deliveries sent by one of these instances (`null`: the environment's provider). */
export function sentBy(instances: readonly (string | null)[]): SQL | undefined {
  const named = instances.filter((i): i is string => i !== null);
  const parts = [
    ...(instances.includes(null) ? [isNull(channelDeliveries.providerInstance)] : []),
    ...(named.length > 0 ? [inArray(channelDeliveries.providerInstance, named)] : []),
  ];
  // None at all: nothing matches.
  return parts.length === 0 ? sql`false` : or(...parts);
}

export const contactKindOf = (channel: ChannelKind): ContactKind =>
  channel === 'email' ? 'email' : 'phone';

export async function recordProviderStatus(
  db: Db,
  deps: { hmacKey: string },
  clock: Clock,
  input: ProviderStatus,
): Promise<void> {
  const now = clock.now();
  const kind = contactKindOf(input.channel);
  const hash = addressHash(deps.hmacKey, kind, normaliseAddress(kind, input.address));

  if (input.providerMessageId) {
    const status =
      input.status === 'delivered' ? 'delivered' : input.status === 'failed' ? 'failed' : 'bounced';
    await db
      .update(channelDeliveries)
      .set({ status, updatedAt: now, ...(status === 'delivered' ? { deliveredAt: now } : {}) })
      .where(
        and(
          eq(channelDeliveries.channel, input.channel),
          eq(channelDeliveries.providerMessageId, input.providerMessageId),
          input.providerInstances ? sentBy(input.providerInstances) : undefined,
        ),
      );
  }
  if (input.status === 'hard_bounce' || input.status === 'complaint') {
    await db
      .insert(suppressions)
      .values({
        id: newId('sup'),
        channel: input.channel,
        addressHash: hash,
        reason: input.status,
        source: input.source,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: [suppressions.channel, suppressions.addressHash],
        // A hard bounce is never downgraded: security email honours only hard bounces.
        set: {
          reason: sql`case when ${suppressions.reason} = 'hard_bounce' then 'hard_bounce' else excluded.reason end`,
          source: input.source,
          createdAt: now,
        },
      });
  }
}
