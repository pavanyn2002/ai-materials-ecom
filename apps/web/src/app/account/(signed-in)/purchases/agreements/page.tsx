// A business's rate agreements with its own suppliers (docs/design/rate-agreements.md A3, A4,
// §6; TD-27): each with its supplier, where it stands today and the version in force; for members
// who place, the form that proposes one to a supplier that joined (offer lines from the
// supplier's quote, prices per unit before GST). The business is the one in the link (`for`).
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  FIELD_ROW,
  FORM,
  Muted,
  Notice,
  Panel,
  StatusBadge,
} from '../../../../../components/account/ds';
import { AgreementTermsFields } from '../../../../../components/account/agreement-terms-fields';
import { CONTROL, cta, FIELD } from '../../../../../components/ds/styles';
import { hasKey } from '../../../../../i18n/catalogue';
import { tradeSuppliers } from '../../../../../i18n/messages/trade-suppliers';
import { getT } from '../../../../../i18n/server';
import { day } from '../../../../../lib/account/format';
import {
  agreementHref,
  agreementsHref,
  STANDING_TONE,
  suppliersHref,
} from '../../../../../lib/account/rate-agreements';
import { mayPlace } from '../../../../../lib/account/saved-purchases';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';
import { proposeAgreement } from '../suppliers/actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeSuppliers);
  return { title: t('agreementsTitle') };
}

type Search = Promise<{ for?: string; notice?: string; error?: string }>;

const hidden = (chunks: ReactNode) => <span className="sr-only">{chunks}</span>;

export default async function AgreementsPage({ searchParams }: { searchParams: Search }) {
  const [search, t] = await Promise.all([searchParams, getT(tradeSuppliers)]);
  if (!search.for) notFound();
  const customer = await requireCustomer(agreementsHref(search.for));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const api = coreApi(customer.token);
  const at = { params: { path: { orgId: acting.id } } };
  const [list, links] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/rate-agreements', at),
    api.GET('/v1/orgs/{orgId}/suppliers', at),
  ]);
  if (list.response.status === 403 || list.response.status === 404) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!list.data) throw new Error(`rate agreements failed with HTTP ${list.response.status}`);
  const error = `error.${search.error ?? ''}`;
  const problem = search.error
    ? t(hasKey(tradeSuppliers, error) ? error : 'error.GENERIC')
    : undefined;
  const joined = (links.data?.suppliers ?? []).filter((s) => s.status === 'active');
  const { agreements } = list.data;
  return (
    <AccountPage>
      <AccountHead
        back={{ href: suppliersHref(acting.id), label: t('suppliersLink') }}
        eyebrow={t('eyebrow')}
        title={t('agreementsTitle')}
        lede={t('agreementsLede', { business: acting.displayName })}
      />
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      {agreements.length === 0 ? (
        <EmptyState title={t('agreementsEmpty')}>{t('agreementsEmptyText')}</EmptyState>
      ) : (
        <ul
          data-ds
          aria-label={t('agreementsTitle')}
          className="flex min-w-0 flex-col divide-y divide-border rounded-container border border-border bg-surface"
        >
          {agreements.map((a) => (
            <li
              key={a.id}
              className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-5 py-4"
            >
              <span className="flex min-w-0 flex-col gap-1">
                <span className="min-w-0 font-semibold break-words text-ink">{a.name}</span>
                <span className="text-sm break-words text-ink-muted">
                  {a.inForce
                    ? t('agreementMeta', {
                        supplier: a.partyName ?? '',
                        version: a.inForce.version,
                        until: day(a.inForce.terms.validUntil),
                      })
                    : t('agreementMetaNone', { supplier: a.partyName ?? '' })}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-3">
                <StatusBadge label={t(`standing.${a.standing}`)} tone={STANDING_TONE[a.standing]} />
                <Link href={agreementHref(acting.id, a.id)} className={cta('outline', 'sm')}>
                  {t.rich('open', { name: a.name, hidden })}
                </Link>
              </span>
            </li>
          ))}
        </ul>
      )}
      {mayPlace(acting) ? (
        <Panel id="propose" title={t('proposeTitle')} lede={t('proposeLede')}>
          {joined.length === 0 ? (
            <Muted>{t('noSuppliers')}</Muted>
          ) : (
            <form action={proposeAgreement} className={FORM}>
              <input type="hidden" name="orgId" value={acting.id} />
              <div className={FIELD_ROW}>
                <label className={FIELD}>
                  <span>{t('supplierLabel')}</span>
                  <select className={CONTROL} name="linkId" required>
                    {joined.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.supplierName ?? s.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={FIELD}>
                  <span>{t('nameLabel')}</span>
                  <input className={CONTROL} name="name" required maxLength={80} />
                </label>
              </div>
              <AgreementTermsFields />
              <button type="submit" className={`${cta('signal', 'md')} self-start`}>
                {t('propose')}
              </button>
            </form>
          )}
        </Panel>
      ) : null}
    </AccountPage>
  );
}
