'use server';
// The seller's offers from a file (offers.md §4; offers-marketing-screens.md): checked as a dry
// run or applied, row by row, through core-api's organisation-scoped sync (`org:offers:manage`),
// which checks every row again, applies each valid one and audits every change. Owners only, as
// Seller Hub's other offer changes.
import { revalidatePath } from 'next/cache';
import { errorCode, errorText } from '../../../../lib/messages';
import { MAX_SYNC_BYTES, syncSummary, type SyncState } from '../../../../lib/offer-sync';
import { coreApi, requireOwner } from '../../../../lib/session';

const PAGE = '/offers/sync';

const failed = (message: string, dryRun: boolean): SyncState => ({
  ok: false,
  dryRun,
  message,
  results: [],
});

/** Checks (a dry run) or applies the seller's file; the per-row report comes back either way. */
export async function syncOffers(_previous: SyncState | null, form: FormData): Promise<SyncState> {
  const csv = String(form.get('csv') ?? '');
  const dryRun = String(form.get('mode') ?? '') !== 'apply';
  if (!csv.trim()) return failed('Paste the file or read it first.', dryRun);
  if (csv.length > MAX_SYNC_BYTES)
    return failed('That file is larger than 256 KB; split it.', dryRun);
  const seller = await requireOwner(PAGE);
  const { data, error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/offers/sync', {
    params: { path: { orgId: seller.org.id } },
    body: { csv, dryRun },
  });
  if (error || !data) {
    // A file core-api cannot read as a whole says why, in its own words.
    const details = (error as { error?: { details?: { problems?: { message: string }[] } } })?.error
      ?.details;
    const why = details?.problems?.map((p) => p.message).join(' ');
    const text = errorText(errorCode(error))!;
    return failed(why ? `${text} ${why}` : text, dryRun);
  }
  if (!dryRun) revalidatePath('/offers');
  return {
    ok: data.results.every((r) => r.outcome !== 'failed'),
    dryRun,
    message: syncSummary(data.results, dryRun),
    results: data.results,
  };
}
