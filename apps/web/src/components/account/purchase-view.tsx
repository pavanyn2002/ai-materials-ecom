// A business's saved purchase as its members read it (docs/design/purchasing.md §7; TD-04), in
// the site's look: what its preparer changed since the revision before, each line with its price
// when saved and at the site now, the seller that changed or the reason nothing can be bought, the
// BOQ rows it carries and why one was left out; and the steps open to the member looking (its
// preparer saves it again and hands it on, one who places takes it or sends it back). Server
// rendered; the forms post to the purchases' actions.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  giveBackPurchase,
  handOnPurchase,
  revisePurchase,
  takePurchase,
  withdrawPurchase,
} from '../../app/account/(signed-in)/purchases/actions';
import { hasKey } from '../../i18n/catalogue';
import { tradePurchases } from '../../i18n/messages/trade-purchases';
import { serverT } from '../../i18n/server';
import { rupees } from '../../lib/account/format';
import {
  MAX_PURCHASE_NOTE,
  PURCHASE_TONE,
  type PurchaseActions,
  type PurchaseStatus,
} from '../../lib/account/saved-purchases';
import type { PurchaseLineView, PurchaseView } from '../../lib/account/types';
import { CONTROL, cta, FIELD, HINT } from '../ds/styles';
import { FORM, INLINE_LINK, Muted, Panel, StatusBadge } from './ds';

/** A purchase's state in words, with its tone. */
export function PurchaseStatusBadge({ status }: { status: PurchaseStatus }) {
  const t = serverT(tradePurchases);
  return <StatusBadge label={t(`status.${status}`)} tone={PURCHASE_TONE[status]} />;
}

/** What the preparer changed since the revision before; nothing for a first revision. */
export function PurchaseChanges({ changes }: { changes: PurchaseView['changes'] }) {
  const t = serverT(tradePurchases);
  if (changes.length === 0) return null;
  return (
    <Panel id="changes" title={t('changesTitle')}>
      <ul className="flex min-w-0 list-disc flex-col gap-1 pl-5 text-sm text-ink">
        {changes.map((c) => (
          <li key={`${c.variantId}:${c.change}`} className="break-words">
            {t(`change.${c.change}`, {
              item: c.title ?? t('unknownItem'),
              from: c.from ?? 0,
              to: c.to ?? 0,
            })}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Why a line cannot be bought at the site, in words; any reason we have no words for, plainly. */
function problemText(problem: string): string {
  const t = serverT(tradePurchases);
  const key = `problem.${problem}`;
  return hasKey(tradePurchases, key) ? t(key) : t('problem.other');
}

function PurchaseLine({ line }: { line: PurchaseLineView }) {
  const t = serverT(tradePurchases);
  const title = line.title ?? t('unknownItem');
  const { offer } = line;
  return (
    <li className="flex min-w-0 flex-col gap-1 py-3">
      <span className="min-w-0 font-medium break-words text-ink">
        {line.productSlug ? (
          <Link href={`/products/${line.productSlug}`} className={INLINE_LINK}>
            {title}
          </Link>
        ) : (
          title
        )}{' '}
        · {t('units', { n: line.quantity })}
      </span>
      <ul className="flex min-w-0 flex-col gap-0.5 text-sm text-ink-muted">
        {line.savedUnitPaise ? (
          <li>{t('savedPrice', { amount: rupees(line.savedUnitPaise) })}</li>
        ) : null}
        {offer ? (
          <li className="text-ink">
            {t('nowPrice', { amount: rupees(offer.pricePaise) })}
            {line.priceChange ? ` · ${t(`price.${line.priceChange}`)}` : null}
          </li>
        ) : null}
        {offer?.freightPaise ? (
          <li>{t('freight', { amount: rupees(offer.freightPaise) })}</li>
        ) : null}
        {line.sellerChanged ? <li className="text-ink">{t('sellerChanged')}</li> : null}
        {line.problem ? (
          <li data-tone="problem" className="font-semibold text-ink">
            {problemText(line.problem)}
          </li>
        ) : null}
        {line.rows.map((row) => {
          const label = t('rowLabel', { n: row.rowNo, quantity: row.quantity });
          return (
            <li key={`${row.boqId}:${row.rowNo}`} className={cn(row.problem && 'text-ink')}>
              {row.problem ? t('rowLeft', { row: label, why: t(`row.${row.problem}`) }) : label}
            </li>
          );
        })}
      </ul>
    </li>
  );
}

/** Every line, in the order it was saved, priced at the site now. */
export function PurchaseLines({ lines }: { lines: PurchaseView['lines'] }) {
  const t = serverT(tradePurchases);
  return (
    <Panel id="lines" title={t('linesTitle')} lede={t('linesHint')}>
      <ul aria-label={t('linesTitle')} className="flex min-w-0 flex-col divide-y divide-border">
        {lines.map((line) => (
          <PurchaseLine key={line.variantId} line={line} />
        ))}
      </ul>
    </Panel>
  );
}

/** The fields every step's form carries: the business, the purchase and the revision shown. */
function StepFields({ orgId, purchase }: { orgId: string; purchase: PurchaseView }) {
  return (
    <>
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="purchaseId" value={purchase.id} />
      <input type="hidden" name="revision" value={purchase.revision} />
    </>
  );
}

const START = 'self-start';

/**
 * The steps open to the member looking: core-api decides each again. `attempts` are this page's
 * own ids for the two steps that must happen once (a take, a new revision).
 */
export function PurchaseSteps({
  orgId,
  purchase,
  actions,
  attempts,
}: {
  orgId: string;
  purchase: PurchaseView;
  actions: PurchaseActions;
  attempts: { take: string; revise: string };
}) {
  const t = serverT(tradePurchases);
  const fields: ReactNode = <StepFields orgId={orgId} purchase={purchase} />;
  return (
    <>
      {actions.take ? (
        <Panel id="take" title={t('takeTitle')} lede={t('takeHint')} tone="raised">
          <form action={takePurchase} className={FORM}>
            {fields}
            <input type="hidden" name="attempt" value={attempts.take} />
            <button type="submit" className={cn(cta('signal', 'lg'), START)}>
              {t('take')}
            </button>
          </form>
          {actions.giveBack ? (
            <form action={giveBackPurchase} className={FORM}>
              {fields}
              <label className={FIELD}>
                <span>{t('giveBackLabel')}</span>
                <textarea
                  className={CONTROL}
                  name="note"
                  rows={2}
                  required
                  maxLength={MAX_PURCHASE_NOTE}
                />
              </label>
              <button type="submit" className={cn(cta('outline', 'md'), START)}>
                {t('giveBack')}
              </button>
            </form>
          ) : null}
        </Panel>
      ) : null}
      {actions.handOn ? (
        <Panel id="hand-on" title={t('handOnTitle')} lede={t('handOnHint')} tone="raised">
          <form action={handOnPurchase} className={FORM}>
            {fields}
            <button type="submit" className={cn(cta('signal', 'lg'), START)}>
              {t('handOn')}
            </button>
          </form>
        </Panel>
      ) : null}
      {actions.revise ? (
        <Panel id="revise" title={t('reviseTitle')}>
          <form action={revisePurchase} className={FORM}>
            {fields}
            <input type="hidden" name="attempt" value={attempts.revise} />
            <label className={FIELD}>
              <span>{t('reviseNoteLabel')}</span>
              <textarea className={CONTROL} name="note" rows={2} maxLength={MAX_PURCHASE_NOTE} />
            </label>
            <p className={HINT}>{t('reviseHint')}</p>
            <button type="submit" className={cn(cta('outline', 'md'), START)}>
              {t('revise')}
            </button>
          </form>
        </Panel>
      ) : null}
      {actions.withdraw ? (
        <form action={withdrawPurchase}>
          {fields}
          <button type="submit" className={cta('ghost', 'md')}>
            {t('withdraw')}
          </button>
        </form>
      ) : null}
    </>
  );
}

/** A line of text in a member's own words (a note, a reason), under its heading. */
export function PurchaseNote({ id, title, text }: { id: string; title: string; text: string }) {
  return (
    <Panel id={id} title={title}>
      <Muted className="break-words whitespace-pre-line text-ink">{text}</Muted>
    </Panel>
  );
}
