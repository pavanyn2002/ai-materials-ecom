'use server';
// The owner accepts or withdraws the written authority for the platform to issue its tax invoices,
// and declares its turnover band (docs/design/seller-invoicing.md §5; FG-06). Owners only; each
// calls core-api as the seller and comes back to the page it was sent from with a code.
import { redirect } from 'next/navigation';
import { bandFrom, INVOICING_PATH } from '../../../lib/invoicing';
import { errorCode, type NoticeCode } from '../../../lib/messages';
import { withQuery } from '../../../lib/paths';
import { coreApi, requireOwner } from '../../../lib/session';

/** The pages the forms are on: the business's invoicing, or onboarding. */
const PAGES = [INVOICING_PATH, '/onboarding'] as const;

async function context(form: FormData) {
  const from = String(form.get('from') ?? '');
  const page = (PAGES as readonly string[]).includes(from) ? from : INVOICING_PATH;
  const seller = await requireOwner(page);
  const back = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(`${withQuery(page, params)}#invoicing-authority`);
  return { api: coreApi(seller.token), orgId: seller.org.id, back };
}

const SHA256 = /^[0-9a-f]{64}$/;
const VERSION = /^[0-9]{4}-[0-9]{2}-v[1-9][0-9]{0,3}$/;

export async function acceptAuthority(form: FormData) {
  const { api, orgId, back } = await context(form);
  const version = String(form.get('version') ?? '');
  const textSha256 = String(form.get('textSha256') ?? '');
  if (form.get('confirm') !== 'on' || !VERSION.test(version) || !SHA256.test(textSha256)) {
    return back({ error: 'form' });
  }
  const res = await api.POST('/v1/orgs/{orgId}/network/invoicing-authority', {
    params: { path: { orgId } },
    body: { version, textSha256, accept: true },
  });
  return res.data ? back({ notice: 'authority_accepted' }) : back({ error: errorCode(res.error) });
}

export async function revokeAuthority(form: FormData) {
  const { api, orgId, back } = await context(form);
  if (form.get('confirm') !== 'on') return back({ error: 'form' });
  const reason = String(form.get('reason') ?? '').trim();
  if (reason.length > 500) return back({ error: 'form' });
  const res = await api.POST('/v1/orgs/{orgId}/network/invoicing-authority/revoke', {
    params: { path: { orgId } },
    body: { confirm: true, ...(reason ? { reason } : {}) },
  });
  return res.data ? back({ notice: 'authority_revoked' }) : back({ error: errorCode(res.error) });
}

export async function declareBand(form: FormData) {
  const { api, orgId, back } = await context(form);
  const turnoverBand = bandFrom(form);
  if (!turnoverBand) return back({ error: 'form' });
  const res = await api.PUT('/v1/orgs/{orgId}/network/einvoicing', {
    params: { path: { orgId } },
    body: { turnoverBand },
  });
  return res.data ? back({ notice: 'band_declared' }) : back({ error: errorCode(res.error) });
}
