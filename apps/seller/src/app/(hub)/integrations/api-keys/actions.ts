'use server';
// API keys (docs/design/seller-api.md §4.1, Q1): owners make, rotate and revoke them. Identity
// answers a key's token once, at make or rotate; it lives only in this answer (K1).
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { NOT_ISSUED, scopesFrom, type IssuedState } from '../../../../lib/integrations';
import { errorCode } from '../../../../lib/messages';
import { withQuery } from '../../../../lib/paths';
import { identity, requireOwner, requireSeller } from '../../../../lib/session';

const PAGE = '/integrations/api-keys';
const KEY_ID = /^sak_[0-9A-HJKMNP-TV-Z]{26}$/;

export async function issueKey(_previous: IssuedState, form: FormData): Promise<IssuedState> {
  const seller = await requireSeller(PAGE);
  if (String(form.get('orgId') ?? '') !== seller.org.id)
    return { ...NOT_ISSUED, error: 'ORG_CHANGED' };
  if (!seller.isOwner) return { ...NOT_ISSUED, error: 'owners_only' };
  const orgId = seller.org.id;
  const keyId = String(form.get('keyId') ?? '');
  if (form.get('mode') === 'rotate') {
    if (!KEY_ID.test(keyId)) return { ...NOT_ISSUED, error: 'form' };
    const res = await identity(seller.token).POST('/v1/orgs/{orgId}/api-keys/{keyId}/rotate', {
      params: { path: { orgId, keyId } },
    });
    if (!res.data) return { ...NOT_ISSUED, error: errorCode(res.error) };
    revalidatePath(PAGE);
    return { error: null, secret: res.data.token, id: res.data.key.id };
  }
  const name = String(form.get('name') ?? '').trim();
  const scopes = scopesFrom(form);
  if (!name || name.length > 60) return { ...NOT_ISSUED, error: 'form' };
  if (scopes.length === 0) return { ...NOT_ISSUED, error: 'scopes_none' };
  const res = await identity(seller.token).POST('/v1/orgs/{orgId}/api-keys', {
    params: { path: { orgId } },
    body: { name, scopes },
  });
  if (!res.data) return { ...NOT_ISSUED, error: errorCode(res.error) };
  revalidatePath(PAGE);
  return { error: null, secret: res.data.token, id: res.data.key.id };
}

export async function revokeKey(form: FormData) {
  const seller = await requireOwner(PAGE);
  const keyId = String(form.get('keyId') ?? '');
  if (!KEY_ID.test(keyId)) redirect(withQuery(PAGE, { error: 'form' }));
  const res = await identity(seller.token).POST('/v1/orgs/{orgId}/api-keys/{keyId}/revoke', {
    params: { path: { orgId: seller.org.id, keyId } },
  });
  if (res.error) redirect(withQuery(PAGE, { error: errorCode(res.error) }));
  redirect(withQuery(PAGE, { notice: 'key_revoked' }));
}
