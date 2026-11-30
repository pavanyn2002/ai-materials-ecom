'use server';
// A seller's locations and its offers' file sync, for Ops (docs/design/offers.md §4): checked here
// first; core-api checks again, applies each valid row and audits every change.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { errorCode, errorText, withQuery } from '../../../../lib/messages';
import {
  MAX_SYNC_BYTES,
  parseLocation,
  syncSummary,
  type SyncOutcome,
} from '../../../../lib/offers';
import { ORG_ID } from '../../../../lib/price-list';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const PAGE = '/commerce/offers';
const LOCATION_ID = /^slo_[0-9A-HJKMNP-TV-Z]{26}$/;
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

async function manager() {
  const staff = await requireStaff();
  return can(staff, 'commerce:manage') ? staff : null;
}

export async function addLocation(form: FormData) {
  const sellerOrgId = text(form, 'sellerOrgId');
  if (!ORG_ID.test(sellerOrgId)) redirect(withQuery(PAGE, { error: 'form' }));
  const back = (params: Record<string, string>): never =>
    redirect(`${withQuery(PAGE, { sellerOrgId, ...params })}#locations`);
  const staff = await manager();
  if (!staff) back({ error: 'forbidden' });
  const parsed = parseLocation({
    code: text(form, 'code'),
    name: text(form, 'name'),
    line1: text(form, 'line1'),
    line2: text(form, 'line2'),
    city: text(form, 'city'),
    stateCode: text(form, 'stateCode'),
    pincode: text(form, 'pincode'),
  });
  if (!parsed.ok) back({ error: 'location' });
  else {
    const { error } = await coreApi(staff!.token).POST('/admin/commerce/locations', {
      body: { sellerOrgId, ...parsed.location },
    });
    if (error) back({ error: errorCode(error) });
  }
  revalidatePath(PAGE);
  back({ notice: 'location_saved' });
}

export async function setLocationStatus(form: FormData) {
  const sellerOrgId = text(form, 'sellerOrgId');
  const locationId = text(form, 'locationId');
  const status = text(form, 'status');
  if (!ORG_ID.test(sellerOrgId) || !LOCATION_ID.test(locationId)) {
    redirect(withQuery(PAGE, { error: 'form' }));
  }
  const back = (params: Record<string, string>): never =>
    redirect(`${withQuery(PAGE, { sellerOrgId, ...params })}#locations`);
  if (status !== 'active' && status !== 'closed') back({ error: 'form' });
  const staff = await manager();
  if (!staff) back({ error: 'forbidden' });
  const { error } = await coreApi(staff!.token).PUT('/admin/commerce/locations/{locationId}', {
    params: { path: { locationId } },
    body: { status: status as 'active' | 'closed' },
  });
  if (error) back({ error: errorCode(error) });
  revalidatePath(PAGE);
  back({ notice: status === 'closed' ? 'location_closed' : 'location_reopened' });
}

export interface SyncRowResult {
  line: number;
  sku: string;
  locationCode: string;
  outcome: SyncOutcome;
  problems: { field: string; code: string; message: string }[];
}

export interface SyncState {
  ok: boolean;
  dryRun: boolean;
  message: string;
  results: SyncRowResult[];
}

const failed = (message: string, dryRun: boolean): SyncState => ({
  ok: false,
  dryRun,
  message,
  results: [],
});

/** Checks (a dry run) or applies a seller's file; the per-row report comes back either way. */
export async function syncOffers(_previous: SyncState | null, form: FormData): Promise<SyncState> {
  const sellerOrgId = text(form, 'sellerOrgId');
  const csv = String(form.get('csv') ?? '');
  const dryRun = text(form, 'mode') !== 'apply';
  if (!ORG_ID.test(sellerOrgId)) return failed(errorText('form')!, dryRun);
  if (!csv.trim()) return failed('Paste the file or read it first.', dryRun);
  if (csv.length > MAX_SYNC_BYTES)
    return failed('That file is larger than 256 KB; split it.', dryRun);
  const staff = await manager();
  if (!staff) return failed(errorText('forbidden')!, dryRun);
  const { data, error } = await coreApi(staff.token).POST('/admin/commerce/offers/sync', {
    body: { sellerOrgId, csv, dryRun },
  });
  if (error || !data) {
    const code = errorCode(error);
    // A file core-api cannot read as a whole says why, in its own words.
    const details = (error as { error?: { details?: { problems?: { message: string }[] } } })?.error
      ?.details;
    const why = details?.problems?.map((p) => p.message).join(' ');
    return failed(why ? `${errorText(code)} ${why}` : errorText(code)!, dryRun);
  }
  if (!dryRun) revalidatePath(PAGE);
  return {
    ok: data.results.every((r) => r.outcome !== 'failed'),
    dryRun,
    message: syncSummary(data.results, dryRun),
    results: data.results,
  };
}
