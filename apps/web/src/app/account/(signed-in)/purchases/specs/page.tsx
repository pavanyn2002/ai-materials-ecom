// A business's sample and specification approvals (docs/design/goods-receiving.md R9; plan
// TD-10): each request with its revision, specification, batch and where it stands; for one who
// approves, a pending request's decision. While a request waits, the bulk of that product does not
// leave its supplier. The business is the one in the link (`for`). Only its members reach it.
// FS-02: one who prepares the business's purchases withdraws a request still waiting.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  Actions,
  EmptyState,
  FORM,
  Notice,
  Panel,
} from '../../../../../components/account/ds';
import { CONTROL, FIELD, cta } from '../../../../../components/ds/styles';
import { accountReceiving } from '../../../../../i18n/messages/account-receiving';
import { getT } from '../../../../../i18n/server';
import { day } from '../../../../../lib/account/format';
import { mayPrepare } from '../../../../../lib/account/boq-owners';
import { mayInspect, type SpecApprovalView } from '../../../../../lib/account/receiving';
import { purchasesHref } from '../../../../../lib/account/saved-purchases';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';
import { decideSpec, withdrawSpec } from './actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountReceiving);
  return { title: t('specsMetaTitle') };
}

const STATUS_KEY = {
  pending: 'statusPending',
  approved: 'statusApproved',
  rejected: 'statusRejected',
  revision_required: 'statusRevision',
  withdrawn: 'statusWithdrawn',
} as const satisfies Record<SpecApprovalView['status'], string>;

export default async function SpecApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<{ for?: string; spec?: string }>;
}) {
  const [search, t] = await Promise.all([searchParams, getT(accountReceiving)]);
  if (!search.for) notFound();
  const customer = await requireCustomer('/account/purchases');
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const { data, response } = await coreApi(customer.token).GET('/v1/orgs/{orgId}/spec-approvals', {
    params: { path: { orgId: acting.id } },
  });
  if (response.status === 404 || response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!data) throw new Error(`spec approvals failed with HTTP ${response.status}`);
  const decides = mayInspect(acting.role);
  const withdraws = mayPrepare(acting);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: purchasesHref(acting.id), label: t('specsEyebrow') }}
        eyebrow={t('specsEyebrow')}
        title={t('specsTitle')}
        lede={t('specsLede')}
      />
      {search.spec === 'decided' ? <Notice tone="success">{t('specDecided')}</Notice> : null}
      {search.spec === 'failed' ? <Notice tone="danger">{t('specFailed')}</Notice> : null}
      {search.spec === 'withdrawn' ? <Notice tone="success">{t('specWithdrawn')}</Notice> : null}
      {search.spec === 'withdrawFailed' ? (
        <Notice tone="danger">{t('specWithdrawFailed')}</Notice>
      ) : null}
      {data.approvals.length === 0 ? (
        <EmptyState title={t('specsNone')}>{t('specsLede')}</EmptyState>
      ) : (
        data.approvals.map((a) => (
          <Panel
            key={a.id}
            id={a.id}
            title={`${t('specRevision', { revision: a.specRevision })} · ${t(STATUS_KEY[a.status])}`}
          >
            <p className="text-sm break-words text-ink">{a.specification}</p>
            {a.batch ? (
              <p className="text-sm text-ink-muted">{t('specBatch', { batch: a.batch })}</p>
            ) : null}
            <p className="text-sm text-ink-muted">{day(a.requestedAt)}</p>
            {a.decisionNote ? <p className="text-sm text-ink">{a.decisionNote}</p> : null}
            {decides && a.status === 'pending' ? (
              <form action={decideSpec} className={FORM}>
                <input type="hidden" name="orgId" value={acting.id} />
                <input type="hidden" name="approvalId" value={a.id} />
                <label className={FIELD}>
                  <span>{t('decisionNote')}</span>
                  <input className={CONTROL} name="note" maxLength={500} />
                </label>
                <Actions>
                  <button
                    type="submit"
                    name="decision"
                    value="approved"
                    className={cta('brand', 'sm')}
                  >
                    {t('approve')}
                  </button>
                  <button
                    type="submit"
                    name="decision"
                    value="revision_required"
                    className={cta('outline', 'sm')}
                  >
                    {t('reviseSpec')}
                  </button>
                  <button
                    type="submit"
                    name="decision"
                    value="rejected"
                    className={cta('outline', 'sm')}
                  >
                    {t('rejectSpec')}
                  </button>
                </Actions>
              </form>
            ) : null}
            {withdraws && a.status === 'pending' ? (
              <form action={withdrawSpec}>
                <input type="hidden" name="orgId" value={acting.id} />
                <input type="hidden" name="approvalId" value={a.id} />
                <button type="submit" className={cta('ghost', 'sm')}>
                  {t('withdrawSpec')}
                </button>
              </form>
            ) : null}
          </Panel>
        ))
      )}
    </AccountPage>
  );
}
