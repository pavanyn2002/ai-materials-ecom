// A site's stock (docs/design/site-inventory.md §6; TD-26): each line in the store with what is held
// for inspection, with crews, on the way, used, wasted and returned; the keeping form and its
// drafts not yet synced; issues still with crews; the latest movements, reversible once; transfers
// in and out with their forms; the site's custodians (owners name them); and the business's usable
// surplus at its other sites. Its members read it; its keepers keep it; core-api decides again.
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import Link from 'next/link';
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
import { SiteStockKeeper } from '../../../../../../components/account/site-stock-keeper';
import { CONTROL, cta, FIELD, HINT } from '../../../../../../components/ds/styles';
import { hasKey } from '../../../../../../i18n/catalogue';
import { tradeSiteStock } from '../../../../../../i18n/messages/trade-site-stock';
import { tradeOutsidePurchases } from '../../../../../../i18n/messages/trade-outside-purchases';
import { UNITS } from '../../../../../../lib/account/outside-purchases';
import { recordOpeningStock } from '../../outside/actions';
import { getT } from '../../../../../../i18n/server';
import { moment } from '../../../../../../lib/account/format';
import { identity, coreApi, requireCustomer } from '../../../../../../lib/account/session';
import {
  MAX_NOTE,
  mayKeepStock,
  SITE_ID,
  siteStockHref,
  stockHref,
} from '../../../../../../lib/account/site-stock';
import { boqOrgsOf } from '../../../boqs/org';
import {
  cancelStockTransfer,
  receiveStockTransfer,
  reverseStockMovement,
  saveCustodians,
  sendStockTransfer,
} from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeSiteStock);
  return { title: t('metaTitle') };
}

type Params = Promise<{ contextId: string }>;
type Search = Promise<{ for?: string; notice?: string; error?: string; opening?: string }>;

/** S8: movements a keeper may reverse (site-stock-rules.ts REVERSIBLE). */
const REVERSIBLE = new Set([
  'issue',
  'consumption',
  'crew_return',
  'waste',
  'count_gain',
  'count_loss',
]);

export default async function SiteStockAtSite({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ contextId }, search, t] = await Promise.all([
    params,
    searchParams,
    getT(tradeSiteStock),
  ]);
  if (!search.for || !SITE_ID.test(contextId)) notFound();
  const customer = await requireCustomer(siteStockHref(search.for, contextId));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const orgId = acting.id;
  const api = coreApi(customer.token);
  const site = { params: { path: { orgId, contextId } } };
  const at = { params: { path: { orgId } } };
  const [read, moves, sites, extra, team] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/site-stock/{contextId}', site),
    api.GET('/v1/orgs/{orgId}/site-stock/{contextId}/movements', site),
    api.GET('/v1/orgs/{orgId}/site-stock', at),
    api.GET('/v1/orgs/{orgId}/site-stock-surplus', {
      params: { path: { orgId }, query: { exceptContextId: contextId } },
    }),
    identity(customer.token).GET('/v1/orgs/{orgId}/members', at),
  ]);
  if (read.response.status === 404 || read.response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!read.data) throw new Error(`site stock failed with HTTP ${read.response.status}`);
  const v = read.data;
  const words = (prefix: 'error' | 'notice', code: string | undefined) => {
    if (!code) return undefined;
    const key = `${prefix}.${code}`;
    return hasKey(tradeSiteStock, key)
      ? t(key as never)
      : prefix === 'error'
        ? t('error.form')
        : undefined;
  };
  const told = words('notice', search.notice);
  const problem = words('error', search.error);
  const siteNames = new Map((sites.data?.sites ?? []).map((s) => [s.id, s.name]));
  const elsewhere = (sites.data?.sites ?? []).filter(
    (s) => s.id !== contextId && s.status === 'open',
  );
  const lineName = (balanceId: string) => {
    const b = v.balances.find((x) => x.id === balanceId);
    if (!b) return '';
    return b.lot ? `${b.name} · ${t('lot', { lot: b.lot })}` : b.name;
  };
  const inStore = v.balances.filter((b) => b.available > 0);
  const members = (team.data?.members ?? []).filter(
    (m): m is typeof m & { userId: string } => m.userId !== null && mayKeepStock(m.role),
  );
  const memberName = (userId: string) =>
    members.find((m) => m.userId === userId)?.displayName ?? t('unknownMember');
  const hiddenFields = (
    <>
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="contextId" value={contextId} />
    </>
  );
  const movements = moves.data?.movements ?? [];
  // FG-23 (off-platform-purchases.md O-R3): opening stock, for keepers who may correct the site.
  const to = await getT(tradeOutsidePurchases);
  const openingCode = search.opening;
  const openingSaid =
    openingCode === 'done'
      ? to('notice.opening')
      : openingCode
        ? to(
            (hasKey(tradeOutsidePurchases, `error.${openingCode}`)
              ? `error.${openingCode}`
              : 'error.GENERIC') as never,
          )
        : undefined;
  return (
    <AccountPage>
      <AccountHead
        back={{ href: stockHref(orgId), label: t('backToStock') }}
        eyebrow={t('eyebrow')}
        title={v.site.name}
        lede={t('heldHint')}
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      {v.site.status === 'closed' ? <StatusBadge label={t('closed')} tone="neutral" /> : null}

      <Panel id="stock" title={t('stockTitle')}>
        {v.balances.length === 0 ? (
          <Muted>{t('stockEmpty')}</Muted>
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {v.balances.map((b) => (
              <li key={b.id} className="flex min-w-0 flex-col gap-2 py-3">
                <span className="min-w-0 text-sm font-semibold break-words text-ink">
                  {b.name} · {b.lot ? t('lot', { lot: b.lot }) : t('noLot')}
                </span>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                  {(
                    [
                      ['fig.available', b.available],
                      ['fig.issued', b.issued],
                      ['fig.inTransit', b.inTransit],
                      ['fig.consumed', b.consumed],
                      ['fig.wasted', b.wasted],
                      ['fig.returned', b.returned],
                      ['fig.lost', b.lost],
                    ] as const
                  ).map(([key, n]) => (
                    <div key={key} className="flex min-w-0 flex-col">
                      <dt className="text-ink-muted">{t(key)}</dt>
                      <dd className="font-semibold text-ink">{n}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        )}
        {v.held.length > 0 ? (
          <ul aria-label={t('fig.held')} className="flex min-w-0 flex-col gap-1">
            {v.held.map((x) => (
              <li key={`${x.variantId}|${x.unit}`} className="text-sm text-ink">
                <StatusBadge label={t('fig.held')} tone="waiting" />{' '}
                {`${v.balances.find((b) => b.variantId === x.variantId)?.name ?? x.variantId}: ${x.quantity} ${x.unit}`}
              </li>
            ))}
          </ul>
        ) : null}
      </Panel>

      <Panel id="keep" title={t('keepTitle')} lede={v.mayKeep ? t('keepLede') : undefined}>
        {v.mayKeep && v.balances.length > 0 ? (
          <SiteStockKeeper
            orgId={orgId}
            contextId={contextId}
            userId={customer.userId}
            lines={v.balances.map((b) => ({
              id: b.id,
              name: b.name,
              lot: b.lot,
              available: b.available,
            }))}
            issues={v.issues.map((i) => ({
              id: i.id,
              balanceId: i.balanceId,
              crew: `${i.crew} · ${lineName(i.balanceId)}`,
              outstanding: i.outstanding,
            }))}
            mayCount={v.mayCorrect}
          />
        ) : (
          <Muted>{v.mayKeep ? t('stockEmpty') : t('readOnly')}</Muted>
        )}
        {v.mayKeep && !v.mayCorrect ? <Muted>{t('correctionsOwners')}</Muted> : null}
      </Panel>

      <Panel id="issues" title={t('issuesTitle')}>
        {v.issues.length === 0 ? (
          <Muted>{t('issuesEmpty')}</Muted>
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {v.issues.map((i) => (
              <li key={i.id} className="flex min-w-0 flex-col gap-1 py-3 text-sm text-ink">
                <span className="break-words">
                  {t('issueLine', {
                    crew: i.crew,
                    outstanding: i.outstanding,
                    quantity: i.quantity,
                    name: lineName(i.balanceId),
                    when: moment(i.occurredAt),
                  })}
                </span>
                {i.workPackage ? (
                  <span className="text-ink-muted">{t('issueWork', { work: i.workPackage })}</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel id="transfers" title={t('transfersTitle')}>
        {v.transfers.length === 0 ? <Muted>{t('transfersEmpty')}</Muted> : null}
        <ul className="flex min-w-0 flex-col divide-y divide-border">
          {v.transfers.map((x) => {
            const incoming = x.toContextId === contextId;
            const other = siteNames.get(incoming ? x.fromContextId : x.toContextId) ?? '';
            return (
              <li key={x.id} className="flex min-w-0 flex-col gap-2 py-3">
                <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
                  {incoming ? t('transferIn', { site: other }) : t('transferOut', { site: other })}
                  <StatusBadge
                    label={t(`transfer.${x.status}`)}
                    tone={x.status === 'in_transit' ? 'waiting' : 'neutral'}
                  />
                </span>
                <ul className="flex min-w-0 flex-col gap-1 text-sm text-ink">
                  {x.lines.map((l) => (
                    <li key={l.balanceId} className="break-words">
                      {l.received === null
                        ? t('transferLine', { name: l.name, sent: l.sent })
                        : t('transferArrived', {
                            name: l.name,
                            sent: l.sent,
                            received: l.received,
                          })}
                    </li>
                  ))}
                </ul>
                {v.mayKeep && incoming && x.status === 'in_transit' ? (
                  <form action={receiveStockTransfer} className={FORM}>
                    {hiddenFields}
                    <input type="hidden" name="transferId" value={x.id} />
                    <input type="hidden" name="lines" value={x.lines.length} />
                    <div className={FIELD_ROW}>
                      {x.lines.map((l, i) => (
                        <label key={l.balanceId} className={FIELD}>
                          <span>{t('receivedLabel', { name: l.name, sent: l.sent })}</span>
                          <input
                            className={CONTROL}
                            name={`received:${i}`}
                            inputMode="numeric"
                            defaultValue={l.sent}
                            required
                          />
                        </label>
                      ))}
                    </div>
                    <label className={FIELD}>
                      <span>{t('receiveNote')}</span>
                      <textarea className={CONTROL} name="note" rows={2} maxLength={MAX_NOTE} />
                    </label>
                    <button type="submit" className={`${cta('signal', 'sm')} self-start`}>
                      {t('receive')}
                    </button>
                  </form>
                ) : null}
                {v.mayKeep && !incoming && x.status === 'in_transit' ? (
                  <form action={cancelStockTransfer}>
                    {hiddenFields}
                    <input type="hidden" name="transferId" value={x.id} />
                    <button type="submit" className={cta('outline', 'sm')}>
                      {t('cancel')}
                    </button>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
        {v.mayKeep && inStore.length > 0 && elsewhere.length > 0 ? (
          <form action={sendStockTransfer} className={FORM}>
            <h3 className="font-heading text-base font-semibold text-ink">{t('sendTitle')}</h3>
            <p className={HINT}>{t('sendLede')}</p>
            {hiddenFields}
            <input type="hidden" name="attempt" value={randomUUID()} />
            <label className={FIELD}>
              <span>{t('toSiteLabel')}</span>
              <select className={CONTROL} name="toContextId" required>
                {elsewhere.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <div className={FIELD_ROW}>
              {inStore.map((b) => (
                <label key={b.id} className={FIELD}>
                  <span>{t('sendQuantity', { name: lineName(b.id), available: b.available })}</span>
                  <input className={CONTROL} name={`qty:${b.id}`} inputMode="numeric" />
                </label>
              ))}
            </div>
            <label className={FIELD}>
              <span>{t('noteLabel')}</span>
              <textarea className={CONTROL} name="note" rows={2} maxLength={MAX_NOTE} />
            </label>
            <button type="submit" className={`${cta('signal', 'sm')} self-start`}>
              {t('send')}
            </button>
          </form>
        ) : null}
      </Panel>

      <Panel id="movements" title={t('movementsTitle')}>
        {movements.length === 0 ? (
          <Muted>{t('movementsEmpty')}</Muted>
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {movements.slice(0, 50).map((x) => (
              <li key={x.id} className="flex min-w-0 flex-col gap-2 py-3 text-sm text-ink">
                <span className="flex flex-wrap items-center gap-2 break-words">
                  {t('movementLine', {
                    kind: t(`move.${x.kind}`),
                    quantity: x.quantity,
                    name: lineName(x.balanceId),
                    when: moment(x.occurredAt),
                  })}
                  {x.reversed ? <StatusBadge label={t('reversedMark')} tone="neutral" /> : null}
                </span>
                {v.mayCorrect && !x.reversed && REVERSIBLE.has(x.kind) ? (
                  <form action={reverseStockMovement} className="flex flex-wrap items-end gap-2">
                    {hiddenFields}
                    <input type="hidden" name="movementId" value={x.id} />
                    <input type="hidden" name="attempt" value={randomUUID()} />
                    <label className={FIELD}>
                      <span>{t('reverseReason')}</span>
                      <input
                        className={CONTROL}
                        name="reason"
                        minLength={3}
                        maxLength={500}
                        required
                      />
                    </label>
                    <button type="submit" className={cta('outline', 'sm')}>
                      {t('reverse')}
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel id="custodians" title={t('custodiansTitle')} lede={t('custodiansLede')}>
        <Muted>{v.custodianScope === 'assigned' ? t('custodiansScope') : t('custodiansAny')}</Muted>
        {v.custodians.length === 0 ? (
          <Muted>{t('custodiansNone')}</Muted>
        ) : (
          <ul className="flex min-w-0 flex-col gap-1 text-sm text-ink">
            {v.custodians.map((id) => (
              <li key={id}>{memberName(id)}</li>
            ))}
          </ul>
        )}
        {v.mayNameCustodians && members.length > 0 ? (
          <form action={saveCustodians} className={FORM}>
            {hiddenFields}
            <fieldset className="flex min-w-0 flex-col gap-2">
              {members.map((m) => (
                <label key={m.userId} className="flex items-center gap-2 text-sm text-ink">
                  <input
                    type="checkbox"
                    name="userId"
                    value={m.userId}
                    defaultChecked={v.custodians.includes(m.userId)}
                  />
                  {m.displayName ?? t('unknownMember')}
                </label>
              ))}
            </fieldset>
            <button type="submit" className={`${cta('outline', 'sm')} self-start`}>
              {t('custodiansSave')}
            </button>
          </form>
        ) : null}
      </Panel>

      <Panel id="surplus" title={t('surplusTitle')} lede={t('surplusLede')}>
        {(extra.data?.surplus ?? []).length === 0 ? (
          <Muted>{t('surplusEmpty')}</Muted>
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {(extra.data?.surplus ?? []).map((x) => (
              <li key={`${x.variantId}|${x.unit}`} className="flex min-w-0 flex-col gap-1 py-3">
                <span className="text-sm font-semibold break-words text-ink">
                  {t('surplusLine', { name: x.name, available: x.available, unit: x.unit })}
                </span>
                <span className="flex flex-wrap gap-3 text-sm text-ink-muted">
                  {x.sites.map((s) => (
                    <Link
                      key={s.contextId}
                      href={siteStockHref(orgId, s.contextId)}
                      className="underline"
                    >
                      {t('surplusSite', { site: s.name, available: s.available })}
                    </Link>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {v.mayCorrect ? (
        <Panel id="opening" title={to('openingTitle')} lede={to('openingLede')}>
          {openingSaid ? (
            <Notice tone={openingCode === 'done' ? 'success' : 'danger'}>{openingSaid}</Notice>
          ) : null}
          <form action={recordOpeningStock} className="flex min-w-0 flex-col gap-5">
            {hiddenFields}
            <input type="hidden" name="attempt" value={randomUUID()} />
            <label className={FIELD}>
              <span>{to('openingItemLabel')}</span>
              <input className={CONTROL} name="description" required maxLength={300} />
            </label>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <label className={FIELD}>
                <span>{to('unitLabel')}</span>
                <select className={CONTROL} name="unit" defaultValue="NOS">
                  {UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </label>
              <label className={FIELD}>
                <span>{to('openingQuantityLabel')}</span>
                <input className={CONTROL} name="quantity" inputMode="numeric" required />
              </label>
              <label className={FIELD}>
                <span>{to('openingLotLabel')}</span>
                <input className={CONTROL} name="lot" maxLength={60} />
              </label>
            </div>
            <label className={FIELD}>
              <span>{to('openingReasonLabel')}</span>
              <input className={CONTROL} name="reason" required minLength={3} maxLength={500} />
            </label>
            <button type="submit" className={`${cta('outline', 'md')} self-start`}>
              {to('openingButton')}
            </button>
          </form>
        </Panel>
      ) : null}
    </AccountPage>
  );
}
