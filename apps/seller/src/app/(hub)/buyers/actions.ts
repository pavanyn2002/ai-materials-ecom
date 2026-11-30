'use server';
// A business's own supplier (rate-agreements.md A1, A3; TD-27): join a business with the code it
// gave, end a link, confirm or reject the version of an agreement waiting, end an agreement.
// Owners only, as bids are (they hold `org:offers:manage`); core-api decides again.
import { redirect } from 'next/navigation';
import { errorCode } from '../../../lib/messages';
import { withQuery } from '../../../lib/paths';
import { coreApi, requireOwner } from '../../../lib/session';

const LINK_ID = /^csl_[0-9A-HJKMNP-TV-Z]{26}$/;
const AGREEMENT_ID = /^rag_[0-9A-HJKMNP-TV-Z]{26}$/;
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const back = (page: string, params: { notice?: string; error?: string }): never =>
  redirect(withQuery(page, params));

export async function joinBuyer(form: FormData) {
  const seller = await requireOwner('/buyers');
  const code = text(form, 'code');
  if (code.length < 12 || code.length > 20) back('/buyers', { error: 'code' });
  const { error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/buyer-links/accept', {
    params: { path: { orgId: seller.org.id } },
    body: { code },
  });
  if (error) back('/buyers', { error: errorCode(error) });
  back('/buyers', { notice: 'joined' });
}

export async function endBuyer(form: FormData) {
  const linkId = text(form, 'linkId');
  if (!LINK_ID.test(linkId)) back('/buyers', { error: 'form' });
  const seller = await requireOwner('/buyers');
  const { error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/buyer-links/{linkId}/end', {
    params: { path: { orgId: seller.org.id, linkId } },
  });
  if (error) back('/buyers', { error: errorCode(error) });
  back('/buyers', { notice: 'ended' });
}

export async function decideAgreement(form: FormData) {
  const agreementId = text(form, 'agreementId');
  const version = Number(text(form, 'version'));
  const decision = text(form, 'decision');
  if (
    !AGREEMENT_ID.test(agreementId) ||
    !Number.isInteger(version) ||
    version < 1 ||
    (decision !== 'confirm' && decision !== 'reject')
  ) {
    back('/agreements', { error: 'form' });
  }
  const page = `/agreements/${agreementId}`;
  const seller = await requireOwner(page);
  const { error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/supplier-agreements/{agreementId}/versions/{version}/decision',
    {
      params: { path: { orgId: seller.org.id, agreementId, version } },
      body: { decision: decision as 'confirm' | 'reject' },
    },
  );
  if (error) back(page, { error: errorCode(error) });
  back(page, { notice: decision === 'confirm' ? 'confirmed' : 'rejected' });
}

export async function endAgreement(form: FormData) {
  const agreementId = text(form, 'agreementId');
  if (!AGREEMENT_ID.test(agreementId)) back('/agreements', { error: 'form' });
  const page = `/agreements/${agreementId}`;
  const seller = await requireOwner(page);
  const { error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/supplier-agreements/{agreementId}/end',
    { params: { path: { orgId: seller.org.id, agreementId } } },
  );
  if (error) back(page, { error: errorCode(error) });
  back(page, { notice: 'ended' });
}
