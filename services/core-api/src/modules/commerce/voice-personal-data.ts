// Voice confirmations in a person's data rights (docs/design/voice-support.md §4; data-rights.md
// §6; plan TD-25). A confirmation holds the person's id, the product and quantity they
// confirmed and what the draft had heard; no words they said. Exported with their commerce data
// and deleted on erasure (only the person uses it; the cart line it set goes with their cart).
import type { Db, Tx } from '@platform/outbox';
import { asc, eq } from 'drizzle-orm';
import { commerceVoiceConfirmations, type VoiceConfirmation } from './schema-voice';

/** The lines the person confirmed from voice drafts, oldest first. */
export const voiceConfirmationsOf = (db: Db | Tx, userId: string): Promise<VoiceConfirmation[]> =>
  db
    .select()
    .from(commerceVoiceConfirmations)
    .where(eq(commerceVoiceConfirmations.customerId, userId))
    .orderBy(asc(commerceVoiceConfirmations.confirmedAt), asc(commerceVoiceConfirmations.id));

/** Erasure: their confirmations are deleted; how many there were. */
export async function deleteVoiceConfirmations(tx: Tx, userId: string): Promise<number> {
  const gone = await tx
    .delete(commerceVoiceConfirmations)
    .where(eq(commerceVoiceConfirmations.customerId, userId))
    .returning({ id: commerceVoiceConfirmations.id });
  return gone.length;
}
