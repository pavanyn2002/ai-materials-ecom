// A business's approval policy (docs/design/purchasing.md §8, P10; TD-05): what it asks of the
// business's purchases, in words, for every member; and for an owner the form that saves its next
// version: whether approval is asked and from what amount, whether a member may approve their own
// request, how far a price may rise after approval, and which other members approve, up to what
// amount and for which sites. core-api checks all of it again. In the site's look.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  Choice,
  FIELD_ROW,
  FORM,
  GROUP,
  GROUP_LEGEND,
  Muted,
  Notice,
  Panel,
} from '../../../../../components/account/ds';
import { CONTROL, cta, FIELD, HINT } from '../../../../../components/ds/styles';
import { tradeApprovals } from '../../../../../i18n/messages/trade-approvals';
import { getLocale, getT } from '../../../../../i18n/server';
import { boqErrorText } from '../../../../../lib/account/boqs';
import { moment, rupees } from '../../../../../lib/account/format';
import { noticeText } from '../../../../../lib/account/messages';
import {
  approvalsHref,
  bpsToPercent,
  keepsPolicy,
  paiseToRupees,
  policyHref,
} from '../../../../../lib/account/purchase-approvals';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';
import { savePolicy } from '../approvals/actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeApprovals);
  return { title: t('policyMetaTitle') };
}

type Search = Promise<{ for?: string; notice?: string; error?: string }>;

export default async function PolicyPage({ searchParams }: { searchParams: Search }) {
  const [search, locale, t] = await Promise.all([searchParams, getLocale(), getT(tradeApprovals)]);
  if (!search.for) notFound();
  const customer = await requireCustomer(policyHref(search.for));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const api = coreApi(customer.token);
  const at = { params: { path: { orgId: acting.id } } };
  const [read, contexts] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/purchase-policy', at),
    api.GET('/v1/orgs/{orgId}/procurement-contexts', at),
  ]);
  if (read.response.status === 404 || read.response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!read.data) throw new Error(`purchase policy failed with HTTP ${read.response.status}`);
  const policy = read.data;
  const told = noticeText(search.notice, locale);
  const problem = search.error ? boqErrorText(search.error, locale) : undefined;
  const sites = (contexts.data?.contexts ?? []).filter((c) => c.status === 'open');
  const named = new Map(policy.approvers.map((a) => [a.userId, a]));
  // Owners approve by their role: the policy names the others.
  const others = policy.members.filter((m) => m.role !== 'owner');
  const inForce =
    policy.version === 0
      ? t('policyNone')
      : policy.enabled
        ? t('policyOn', { amount: rupees(policy.approvalFromPaise) })
        : t('policyOff');
  return (
    <AccountPage>
      <AccountHead
        back={{ href: approvalsHref(acting.id), label: t('title') }}
        eyebrow={t('eyebrow')}
        title={t('policyTitle')}
        lede={t('policyLede', { business: acting.displayName })}
        meta={
          policy.savedAt
            ? t('policyVersion', { version: policy.version, when: moment(policy.savedAt) })
            : undefined
        }
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <Panel id="in-force" title={t('policyTitle')}>
        <ul className="flex min-w-0 list-disc flex-col gap-1 pl-5 text-sm text-ink">
          <li>{inForce}</li>
          {policy.version > 0 && policy.enabled ? (
            <>
              <li>{t(policy.selfApproval ? 'policySelf.yes' : 'policySelf.no')}</li>
              <li>
                {policy.priceToleranceBps > 0
                  ? t('policyTolerance', { percent: bpsToPercent(policy.priceToleranceBps) })
                  : t('policyToleranceNone')}
              </li>
              <li>{t('policyApprovers', { n: policy.approvers.length })}</li>
            </>
          ) : null}
        </ul>
      </Panel>
      {keepsPolicy(acting) ? (
        <Panel id="change" title={t('formTitle')}>
          <form action={savePolicy} className={FORM}>
            <input type="hidden" name="orgId" value={acting.id} />
            <input type="hidden" name="version" value={policy.version} />
            <Choice type="checkbox" name="enabled" value="on" defaultChecked={policy.enabled}>
              {t('enabledLabel')}
            </Choice>
            <div className={FIELD_ROW}>
              <label className={FIELD}>
                <span>{t('fromLabel')}</span>
                <input
                  className={CONTROL}
                  name="approvalFrom"
                  inputMode="decimal"
                  autoComplete="off"
                  defaultValue={paiseToRupees(policy.approvalFromPaise)}
                />
                <span className={HINT}>{t('fromHint')}</span>
              </label>
              <label className={FIELD}>
                <span>{t('toleranceLabel')}</span>
                <input
                  className={CONTROL}
                  name="priceTolerance"
                  inputMode="decimal"
                  autoComplete="off"
                  defaultValue={bpsToPercent(policy.priceToleranceBps)}
                />
                <span className={HINT}>{t('toleranceHint')}</span>
              </label>
            </div>
            <Choice
              type="checkbox"
              name="selfApproval"
              value="on"
              defaultChecked={policy.selfApproval}
            >
              {t('selfLabel')}
            </Choice>
            <fieldset className={GROUP}>
              <legend className={GROUP_LEGEND}>{t('approversLegend')}</legend>
              {others.length === 0 ? <Muted>{t('approversNone')}</Muted> : null}
              {others.map((m) => {
                const name = m.displayName ?? t('memberUnnamed');
                const now = named.get(m.userId);
                return (
                  <div key={m.userId} className="flex min-w-0 flex-col gap-3 py-2">
                    <input type="hidden" name="members" value={m.userId} />
                    <Choice
                      type="checkbox"
                      name={`approver:${m.userId}`}
                      value="on"
                      defaultChecked={now !== undefined}
                    >
                      {t('approverLabel', { name })}
                    </Choice>
                    <div className={FIELD_ROW}>
                      <label className={FIELD}>
                        <span>{t('limitLabel', { name })}</span>
                        <input
                          className={CONTROL}
                          name={`limit:${m.userId}`}
                          inputMode="decimal"
                          autoComplete="off"
                          defaultValue={now?.limitPaise ? paiseToRupees(now.limitPaise) : ''}
                        />
                        <span className={HINT}>{t('limitHint')}</span>
                      </label>
                      {sites.length > 0 ? (
                        <label className={FIELD}>
                          <span>{t('sitesLabel', { name })}</span>
                          <select
                            className={CONTROL}
                            name={`sites:${m.userId}`}
                            multiple
                            size={Math.min(sites.length, 4)}
                            defaultValue={now?.contextIds ?? []}
                          >
                            {sites.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                          <span className={HINT}>{t('sitesHint')}</span>
                        </label>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </fieldset>
            <button type="submit" className={`${cta('signal', 'md')} self-start`}>
              {t('savePolicy')}
            </button>
          </form>
        </Panel>
      ) : (
        <Muted>{t('policyReadOnly')}</Muted>
      )}
    </AccountPage>
  );
}
