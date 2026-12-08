// One rate agreement of a business (docs/design/rate-agreements.md A3 to A8, §6; TD-27): the
// version in force with what is used and left of each line and of the value, every version, the
// agreed prices beside the market at a site, its call-offs with the steps open to the member
// (ask approval, place and pay, cancel a draft), the form that drafts a call-off for a site, and
// ending it. Only the business's members reach it; core-api decides again who may do what.
// FS-02: for one who places, its next version proposed from the latest version's terms.
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  FIELD_ROW,
  FORM,
  Muted,
  Notice,
  Panel,
  StatusBadge,
} from '../../../../../../components/account/ds';
import { CONTROL, cta, FIELD, HINT } from '../../../../../../components/ds/styles';
import { hasKey } from '../../../../../../i18n/catalogue';
import { tradeSuppliers } from '../../../../../../i18n/messages/trade-suppliers';
import { getT } from '../../../../../../i18n/server';
import { AgreementTermsFields } from '../../../../../../components/account/agreement-terms-fields';
import { mayPrepare } from '../../../../../../lib/account/boq-owners';
import { day, moment, rupees } from '../../../../../../lib/account/format';
import {
  AGREEMENT_ID,
  agreementHref,
  agreementsHref,
  CALL_OFF_TONE,
  STANDING_TONE,
  termsDefaults,
  versionRows,
} from '../../../../../../lib/account/rate-agreements';
import { mayPlace } from '../../../../../../lib/account/saved-purchases';
import { coreApi, identity, requireCustomer } from '../../../../../../lib/account/session';
import { boqOrgsOf } from '../../../boqs/org';
import {
  amendAgreement,
  askCallOffApproval,
  cancelCallOff,
  draftCallOff,
  endAgreement,
  placeCallOff,
} from '../../suppliers/actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeSuppliers);
  return { title: t('detailMetaTitle') };
}

type Params = Promise<{ id: string }>;
type Search = Promise<{ for?: string; notice?: string; error?: string }>;

export default async function AgreementPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ id }, search, t] = await Promise.all([params, searchParams, getT(tradeSuppliers)]);
  if (!search.for || !AGREEMENT_ID.test(id)) notFound();
  const customer = await requireCustomer(agreementHref(search.for, id));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const api = coreApi(customer.token);
  const path = { orgId: acting.id, agreementId: id };
  const [read, callOffs, contexts, addresses] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/rate-agreements/{agreementId}', { params: { path } }),
    api.GET('/v1/orgs/{orgId}/rate-agreements/{agreementId}/call-offs', { params: { path } }),
    api.GET('/v1/orgs/{orgId}/procurement-contexts', { params: { path: { orgId: acting.id } } }),
    identity(customer.token).GET('/v1/orgs/{orgId}/addresses', {
      params: { path: { orgId: acting.id } },
    }),
  ]);
  if (read.response.status === 404 || read.response.status === 403) notFound();
  if (!read.data) throw new Error(`rate agreement failed with HTTP ${read.response.status}`);
  const agreement = read.data;
  const placeOf = new Map((addresses.data?.addresses ?? []).map((a) => [a.id, a]));
  const sites = (contexts.data?.contexts ?? []).filter(
    (c) => c.status === 'open' && c.siteAddressId && placeOf.has(c.siteAddressId),
  );
  const compare = sites[0]
    ? await api.GET('/v1/orgs/{orgId}/rate-agreements/{agreementId}/compare', {
        params: { path, query: { contextId: sites[0].id } },
      })
    : null;
  const notice = `notice.${search.notice ?? ''}`;
  const error = `error.${search.error ?? ''}`;
  const told = hasKey(tradeSuppliers, notice) ? t(notice) : undefined;
  const problem = search.error
    ? t(hasKey(tradeSuppliers, error) ? error : 'error.GENERIC')
    : undefined;
  const inForce = agreement.inForce;
  const usedOf = new Map(agreement.lines.map((l) => [l.lineNo, l]));
  const open = agreement.standing === 'active';
  const latest = agreement.versions.find((v) => v.version === agreement.latestVersion) ?? null;
  const nextDefaults = latest ? termsDefaults(latest.terms) : null;
  const hiddenStep = (callOffId?: string) => (
    <>
      <input type="hidden" name="orgId" value={acting.id} />
      <input type="hidden" name="agreementId" value={id} />
      {callOffId ? <input type="hidden" name="callOffId" value={callOffId} /> : null}
    </>
  );
  return (
    <AccountPage>
      <AccountHead
        back={{ href: agreementsHref(acting.id), label: t('agreementsTitle') }}
        eyebrow={agreement.partyName ?? t('eyebrow')}
        title={agreement.name}
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <StatusBadge
        label={t(`standing.${agreement.standing}`)}
        tone={STANDING_TONE[agreement.standing]}
      />
      <Panel
        id="terms"
        title={inForce ? t('inForceTitle', { version: inForce.version }) : t('noneInForce')}
      >
        {inForce ? (
          <ul className="flex flex-col gap-2 text-sm text-ink">
            <li>
              {t('validity', {
                from: day(inForce.terms.validFrom),
                until: day(inForce.terms.validUntil),
              })}
            </li>
            {inForce.terms.lines.map((line) => {
              const use = usedOf.get(line.lineNo);
              return (
                <li key={line.lineNo} className="flex flex-col gap-1">
                  <span>
                    {line.kind === 'offer'
                      ? t('lineOffer', {
                          n: line.lineNo,
                          price: rupees(line.unitPricePaise),
                          min: line.minQuantity,
                        })
                      : t('lineCategory', {
                          n: line.lineNo,
                          discount: line.discountBps / 100,
                          min: line.minQuantity,
                        })}
                  </span>
                  <Muted>
                    {line.kind === 'offer' && line.maxQuantity !== null
                      ? t('used', { used: use?.usedQuantity ?? 0, max: line.maxQuantity })
                      : t('usedNoMax', { used: use?.usedQuantity ?? 0 })}
                  </Muted>
                </li>
              );
            })}
            {inForce.terms.valueCeilingPaise ? (
              <li>
                {t('valueLine', {
                  used: rupees(agreement.usedValuePaise),
                  ceiling: rupees(inForce.terms.valueCeilingPaise),
                })}
              </li>
            ) : null}
            {inForce.terms.paymentTerms ? (
              <li>{t('paymentLine', { terms: inForce.terms.paymentTerms })}</li>
            ) : null}
          </ul>
        ) : null}
      </Panel>
      {compare?.data && compare.data.lines.length > 0 ? (
        <Panel id="compare" title={t('compareTitle')}>
          <ul className="flex flex-col gap-1 text-sm text-ink">
            {compare.data.lines.map((l) => (
              <li key={l.lineNo}>
                {t('compareLine', {
                  n: l.lineNo,
                  agreed: rupees(l.agreedUnitPaise),
                  list: l.listUnitPaise ? rupees(l.listUnitPaise) : t('compareNone'),
                  market: l.market ? rupees(l.market.unitPaise) : t('compareNone'),
                })}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      <Panel id="versions" title={t('versionsTitle')}>
        <ul className="flex flex-col gap-1 text-sm text-ink">
          {agreement.versions.map((v) => (
            <li key={v.version}>
              {t('versionLine', {
                version: v.version,
                status: t(`version.${v.status}`),
                when: moment(v.decidedAt ?? v.proposedAt),
              })}
            </li>
          ))}
        </ul>
      </Panel>
      <Panel id="call-offs" title={t('callOffsTitle')}>
        {(callOffs.data?.callOffs ?? []).length === 0 ? (
          <Muted>{t('callOffsEmpty')}</Muted>
        ) : (
          <ul className="flex flex-col gap-4">
            {(callOffs.data?.callOffs ?? []).map((c) => (
              <li key={c.id} className="flex flex-col gap-2 border-b border-border pb-4">
                <span className="flex flex-wrap items-center gap-3">
                  <StatusBadge label={t(`callOff.${c.status}`)} tone={CALL_OFF_TONE[c.status]} />
                  <span className="text-sm text-ink-muted">
                    {t('callOffMeta', { amount: rupees(c.amountPaise), when: moment(c.createdAt) })}
                  </span>
                </span>
                {c.status === 'draft' && open ? (
                  <span className="flex flex-wrap items-end gap-3">
                    {mayPrepare(acting) ? (
                      <form action={askCallOffApproval}>
                        {hiddenStep(c.id)}
                        <button type="submit" className={cta('outline', 'sm')}>
                          {t('askApproval')}
                        </button>
                      </form>
                    ) : null}
                    {mayPlace(acting) ? (
                      <form action={placeCallOff} className="flex flex-wrap items-end gap-2">
                        {hiddenStep(c.id)}
                        <input type="hidden" name="attempt" value={randomUUID()} />
                        <label className={FIELD}>
                          <span>{t('contactName')}</span>
                          <input className={CONTROL} name="contactName" required maxLength={100} />
                        </label>
                        <label className={FIELD}>
                          <span>{t('contactPhone')}</span>
                          <input
                            className={CONTROL}
                            name="contactPhone"
                            required
                            inputMode="numeric"
                            pattern="[6-9][0-9]{9}"
                          />
                        </label>
                        <button type="submit" className={cta('signal', 'sm')}>
                          {t('place')}
                        </button>
                      </form>
                    ) : null}
                    {mayPrepare(acting) ? (
                      <form action={cancelCallOff}>
                        {hiddenStep(c.id)}
                        <button type="submit" className={cta('outline', 'sm')}>
                          {t('cancelDraft')}
                        </button>
                      </form>
                    ) : null}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {open && inForce && mayPrepare(acting) ? (
        <Panel id="draft" title={t('draftTitle')} lede={t('draftLede')}>
          {sites.length === 0 ? (
            <Muted>{t('noSites')}</Muted>
          ) : (
            <form action={draftCallOff} className={FORM}>
              {hiddenStep()}
              <input
                type="hidden"
                name="lineNos"
                value={inForce.terms.lines.map((l) => l.lineNo).join(',')}
              />
              <label className={FIELD}>
                <span>{t('siteLabel')}</span>
                <select className={CONTROL} name="contextId" required>
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className={FIELD_ROW}>
                {inForce.terms.lines
                  .filter((l) => l.kind === 'offer')
                  .map((l) => (
                    <label key={l.lineNo} className={FIELD}>
                      <span>{t('qtyFor', { n: l.lineNo })}</span>
                      <input
                        className={CONTROL}
                        name={`qty_${l.lineNo}`}
                        type="number"
                        min={l.minQuantity}
                      />
                    </label>
                  ))}
              </div>
              <button type="submit" className={`${cta('signal', 'md')} self-start`}>
                {t('draft')}
              </button>
            </form>
          )}
        </Panel>
      ) : null}
      {mayPlace(acting) && agreement.status !== 'ended' && latest ? (
        <Panel id="new-version" title={t('versionTitle')} lede={t('versionLede')}>
          <form action={amendAgreement} className={FORM}>
            {hiddenStep()}
            <input type="hidden" name="basedOn" value={latest.version} />
            <input type="hidden" name="rows" value={versionRows(nextDefaults!)} />
            <AgreementTermsFields defaults={nextDefaults} rows={versionRows(nextDefaults!)} />
            <button type="submit" className={`${cta('signal', 'md')} self-start`}>
              {t('proposeVersion')}
            </button>
          </form>
        </Panel>
      ) : null}
      {mayPlace(acting) && agreement.status !== 'ended' ? (
        <form action={endAgreement} className="flex flex-col gap-2">
          {hiddenStep()}
          <span className={HINT}>{t('endHint')}</span>
          <button type="submit" className={`${cta('outline', 'md')} self-start`}>
            {t('endAgreement')}
          </button>
        </form>
      ) : null}
    </AccountPage>
  );
}
