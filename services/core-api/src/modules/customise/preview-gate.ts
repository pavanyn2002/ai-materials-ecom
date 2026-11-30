// A6 at activation (docs/design/adaptability.md §10.2; R3-37): the newest preview naming a draft,
// made at most 24 hours ago, found by the draft's key in `config_previews.draft_keys` (a GIN index).
// The settings register, the definition register (and so configuration packages) and Pricing's
// commission and fee rules call it, each in its own transaction, after their own permission checks.
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { desc, sql } from 'drizzle-orm';
import { assertPreviewFresh } from './preview-rules';
import { configPreviews } from './preview-schema';

/** The fresh preview of the draft with this key: its id; else 409 PREVIEW_REQUIRED / _STALE. */
export type PreviewGate = (exec: Db | Tx, key: string) => Promise<string>;

export function createPreviewGate(clock: Clock): PreviewGate {
  return async (exec, key) => {
    const [newest] = await exec
      .select({ id: configPreviews.id, requestedAt: configPreviews.requestedAt })
      .from(configPreviews)
      .where(sql`${configPreviews.draftKeys} @> array[${key}]::text[]`)
      .orderBy(desc(configPreviews.requestedAt), desc(configPreviews.id))
      .limit(1);
    return assertPreviewFresh(newest ?? null, clock.now(), key);
  };
}
