'use server';
// Tally (docs/design/seller-api.md §6): owners name their Tally company's ledgers, and apply a
// stock summary import once (its preview goes through /api/integrations/tally/import, whose size
// limit is its own).
import { redirect } from 'next/navigation';
import { errorCode } from '../../../../lib/messages';
import { withQuery } from '../../../../lib/paths';
import { coreApi, requireOwner, requireSeller } from '../../../../lib/session';
import type { ImportState } from './import-state';

const PAGE = '/integrations/tally';
const IMPORT_ID = /^tim_[0-9A-HJKMNP-TV-Z]{26}$/;
const LEDGER_KEYS = [
  'marketplace',
  'marketplaceSales',
  'counterSales',
  'outputCgst',
  'outputSgst',
  'outputIgst',
  'cash',
  'upi',
  'card',
  'counterCredit',
  'commission',
  'inputGstFees',
  'tdsReceivable',
  'tcsReceivable',
  'bank',
] as const;

export async function saveTallySettings(form: FormData) {
  const seller = await requireOwner(PAGE);
  const ledgers = Object.fromEntries(
    LEDGER_KEYS.map((key) => [key, String(form.get(`ledger.${key}`) ?? '').trim()]),
  ) as Record<(typeof LEDGER_KEYS)[number], string>;
  if (Object.values(ledgers).some((name) => !name || name.length > 100)) {
    redirect(withQuery(PAGE, { error: 'form' }));
  }
  const companyName = String(form.get('companyName') ?? '').trim();
  const res = await coreApi(seller.token).PUT('/v1/orgs/{orgId}/tally/settings', {
    params: { path: { orgId: seller.org.id } },
    body: { companyName: companyName || null, ledgers },
  });
  if (res.error) redirect(withQuery(PAGE, { error: errorCode(res.error) }));
  redirect(withQuery(PAGE, { notice: 'tally_saved' }));
}

const refused = (error: string): ImportState => ({ error, preview: null });

/** K5: the preview applied once, each row through Commerce's save. */
export async function applyImport(_previous: ImportState, form: FormData): Promise<ImportState> {
  const seller = await requireSeller(PAGE);
  if (!seller.isOwner) return refused('owners_only');
  const importId = String(form.get('importId') ?? '');
  if (!IMPORT_ID.test(importId)) return refused('form');
  const res = await coreApi(seller.token).POST('/v1/orgs/{orgId}/tally/imports/{importId}/apply', {
    params: { path: { orgId: seller.org.id, importId } },
  });
  if (!res.data) return refused(errorCode(res.error));
  return { error: null, preview: res.data };
}
