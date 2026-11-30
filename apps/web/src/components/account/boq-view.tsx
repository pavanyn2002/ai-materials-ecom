// A buyer's BOQs as they render (docs/design/boq.md §4), in the site's look (TF-UI-40): the list,
// the templates to start from, "Make a BOQ" on a board, and the review: every row by room with its
// match in words (an AI match labelled until confirmed, B2), the product, the quantity as it goes
// in the cart with its working (B4), where it was read and what to review (B6, B7; TD-02), its
// corrections and its progress to an order (B8), a form per row and one to correct it (or, for a
// row the AI read from a PDF, to accept it as read: B9), the AI assist, the cart in batches with
// the rows waiting for the next (B5), and deleting. Server-rendered forms: nothing here needs
// scripts.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import {
  assistBoq,
  cartBoq,
  correctBoqRow,
  discardBoq,
  fixBoqRow,
  postBoq,
} from '../../app/account/(signed-in)/boqs/actions';
import { MAX_BOQ_NAME } from '../../lib/account/boq-file';
import type { BoqOwnerChoice } from '../../lib/account/boq-owners';
import { canAcceptDraft } from '../../lib/account/boq-pdf';
import { calendarDay, day, TONE_BADGE } from '../../lib/account/format';
import {
  awaitsReview,
  boqCounts,
  boqSource,
  boqStatus,
  byRoom,
  canAssist,
  canCart,
  conversionText,
  correctionText,
  matchLabel,
  MAX_BOQ_QUANTITY,
  needsConfirming,
  progressLabel,
  reviewTexts,
  rowText,
  skipText,
  sourceText,
  writtenText,
} from '../../lib/account/boqs';
import type { BoqRowView, BoqSummaryView, BoqTemplateView, BoqView } from '../../lib/account/types';
import { PROGRESS_TONE, purchaseOrderHref } from '../../lib/account/purchase-orders';
import { productPath } from '../../lib/storefront/paths';
import { substitutesHref } from '../../lib/account/assist';
import { tradeAssist } from '../../i18n/messages/trade-assist';
import { tradeBoqs } from '../../i18n/messages/trade-boqs';
import { tradePurchaseOrders } from '../../i18n/messages/trade-purchase-orders';
import { requestLocale, serverT } from '../../i18n/server';
import { CHECK_BOX, CONTROL, cta, FIELD, HINT } from '../ds/styles';
import { OwnerFields } from './boq-owner-fields';
import {
  Bullets,
  CHOICE,
  Disclosure,
  EmptyState,
  FIELD_ROW,
  FORM,
  GROUP,
  GROUP_LEGEND,
  INLINE_LINK,
  Muted,
  Panel,
  RecordList,
  SUBHEAD,
  StatusBadge,
  Surface,
} from './ds';

export const BoqStatus = ({ status }: { status: BoqView['status'] }) => (
  <StatusBadge {...boqStatus(status, requestLocale())} />
);

export function BoqList({ boqs }: { boqs: readonly BoqSummaryView[] }) {
  const t = serverT(tradeBoqs);
  const locale = requestLocale();
  if (boqs.length === 0) {
    return <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>;
  }
  return (
    <RecordList
      label={t('listLabel')}
      rows={boqs.map((boq) => {
        const status = boqStatus(boq.status, locale);
        const made = t('made', { date: day(boq.createdAt) });
        return {
          key: boq.id,
          // B11: a business's BOQ opens with its business made the session's again.
          href: boq.buyerOrgId
            ? `/account/boqs/${boq.id}?${new URLSearchParams({ for: boq.buyerOrgId }).toString()}`
            : `/account/boqs/${boq.id}`,
          title: boq.name,
          meta: `${boqSource(boq.source, locale)} · ${boqCounts(boq.counts, locale)} · ${made}`,
          status: { label: status.label, tone: TONE_BADGE[status.tone] },
        };
      })}
    />
  );
}

/** Platform templates, room by room (Q4); each made into a BOQ of its rows. */
export function BoqTemplates({
  templates,
  attempt,
  owner = null,
}: {
  templates: readonly BoqTemplateView[];
  /** A fresh Idempotency-Key per form. */
  attempt: () => string;
  /** B11: the business (and site) each is made for; none for the customer's own. */
  owner?: BoqOwnerChoice | null;
}) {
  const say = serverT(tradeBoqs);
  if (templates.length === 0) {
    return <Muted>{say('noTemplates')}</Muted>;
  }
  return (
    <ul
      data-ds
      aria-label={say('templatesLabel')}
      className="grid grid-cols-1 gap-4 sm:grid-cols-2"
    >
      {templates.map((t) => (
        <li
          key={t.key}
          className="flex min-w-0 flex-col items-start gap-3 rounded-container border border-border bg-surface p-4"
        >
          <h3 className={SUBHEAD}>{t.name}</h3>
          <Muted>
            {t.rooms.map((r) => say('roomRows', { room: r.room, n: r.rows.length })).join(' · ')}
          </Muted>
          <form action={postBoq} className="mt-auto">
            <input type="hidden" name="attempt" value={attempt()} />
            <OwnerFields owner={owner} />
            <input type="hidden" name="templateKey" value={t.key} />
            <input type="hidden" name="name" value={t.name.slice(0, MAX_BOQ_NAME)} />
            <button type="submit" className={cta('outline', 'sm')}>
              {say.rich('useTemplate', {
                name: t.name,
                hidden: (chunks) => <span className="sr-only">{chunks}</span>,
              })}
            </button>
          </form>
        </li>
      ))}
    </ul>
  );
}

/** On a board's page: its things as a BOQ, one row each. */
export function BoardBoqForm({
  board,
  attempt,
}: {
  board: { id: string; name: string };
  attempt: string;
}) {
  const t = serverT(tradeBoqs);
  return (
    <form data-ds action={postBoq} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="attempt" value={attempt} />
      <input type="hidden" name="boardId" value={board.id} />
      <input type="hidden" name="name" value={board.name.slice(0, MAX_BOQ_NAME)} />
      <button type="submit" className={cta('outline', 'sm')}>
        {t('makeBoq')}
      </button>
      <span className={HINT}>{` ${t('boardBoqHint')}`}</span>
    </form>
  );
}

/** The matched product first, then the other candidates. */
const choices = (row: BoqRowView) =>
  row.variant
    ? [row.variant, ...row.candidates.filter((c) => c.variantId !== row.variant!.variantId)]
    : row.candidates;

/** B6, B7, B8: where the row was read and as written, what to review, how far it has gone. */
function RowSource({ row, orgId }: { row: BoqRowView; orgId: string | null }) {
  const t = serverT(tradeBoqs);
  const to = serverT(tradePurchaseOrders);
  const locale = requestLocale();
  const where = sourceText(row, locale);
  const written = writtenText(row);
  const progress = progressLabel(row, locale);
  const review = reviewTexts(row, locale);
  return (
    <>
      {where ? (
        <Muted>
          {written ? t('readFromWritten', { where, written }) : t('readFrom', { where })}
          {row.source?.confidenceBps !== null && row.source?.confidenceBps !== undefined
            ? ` ${t('confidence', { pct: Math.round(row.source.confidenceBps / 100) })}`
            : ''}
        </Muted>
      ) : null}
      {review.length > 0 ? (
        <div role="note" aria-label={t('reviewLabel', { n: row.rowNo })}>
          <Bullets items={review} />
        </div>
      ) : null}
      {progress ? (
        <p className="flex flex-wrap items-center gap-2 text-ink">
          <StatusBadge {...progress} />
        </p>
      ) : null}
      {/* P18: the business's purchase order that bought the row, and where its goods stand. */}
      {row.order && orgId ? (
        <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-ink">
          <Link href={purchaseOrderHref(orgId, row.order.purchaseOrderId)} className={INLINE_LINK}>
            {to('headTitle', { number: row.order.number })}
          </Link>
          <StatusBadge
            label={to(`progress.${row.order.progress}`)}
            tone={PROGRESS_TONE[row.order.progress]}
          />
          {row.order.promisedDate ? (
            <span>{to('rowPromised', { date: calendarDay(row.order.promisedDate) })}</span>
          ) : null}
        </p>
      ) : null}
    </>
  );
}

function RowFacts({ row, orgId }: { row: BoqRowView; orgId: string | null }) {
  const t = serverT(tradeBoqs);
  const locale = requestLocale();
  const conversion = conversionText(row, locale);
  const variant = row.variant;
  return (
    <div className="flex min-w-0 flex-col gap-2 text-sm">
      <p className="flex flex-wrap items-center gap-2 text-ink">
        {rowText(row, locale)} · <StatusBadge {...matchLabel(row, locale)} />
      </p>
      <RowSource row={row} orgId={orgId} />
      {variant ? (
        <p className="[overflow-wrap:anywhere] text-ink">
          {t.rich(row.match.status === 'left_out' ? 'wasMatchedTo' : 'matchedTo', {
            title: variant.title,
            brand: variant.brand,
            sku: variant.sku,
            link: (chunks) => (
              <Link
                href={productPath(variant.productSlug, { sku: variant.sku })}
                className={INLINE_LINK}
              >
                {chunks}
              </Link>
            ),
          })}
        </p>
      ) : null}
      {conversion && row.match.status === 'matched' ? (
        <Muted>
          {t('inTheCart', { conversion, n: row.cartQuantity?.toLocaleString('en-IN') })}
        </Muted>
      ) : null}
      {row.match.status === 'unmatched' && choices(row).length === 0 ? (
        <Muted>
          {t.rich('noProduct', {
            link: (chunks) => (
              <Link
                href={`/search?q=${encodeURIComponent(row.item.slice(0, 100))}`}
                className={INLINE_LINK}
              >
                {chunks}
              </Link>
            ),
          })}
        </Muted>
      ) : null}
    </div>
  );
}

function RowChoices({ row, options }: { row: BoqRowView; options: ReturnType<typeof choices> }) {
  const t = serverT(tradeBoqs);
  const chosen = row.match.status === 'left_out' ? 'leave' : row.match.variantId;
  return (
    <div className="flex min-w-0 flex-col">
      {options.map((o) => (
        <label key={o.variantId} className={CHOICE}>
          <input
            className={CHECK_BOX}
            type="radio"
            name="choice"
            value={o.variantId}
            defaultChecked={o.variantId === chosen}
          />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {t('option', { title: o.title, brand: o.brand, sku: o.sku })}
          </span>
        </label>
      ))}
      <label className={CHOICE}>
        <input
          className={CHECK_BOX}
          type="radio"
          name="choice"
          value="leave"
          defaultChecked={chosen === 'leave'}
        />
        <span>{t('leaveOut')}</span>
      </label>
    </div>
  );
}

/**
 * B9: a row the AI read from the PDF, accepted as read: its values sent back unchanged, kept as a
 * correction that changed none; it is matched then.
 */
function AcceptDraft({ boq, row }: { boq: BoqView; row: BoqRowView }) {
  const t = serverT(tradeBoqs);
  const values = {
    item: row.item,
    quantity: row.quantity,
    unit: row.unit,
    size: row.size,
    room: row.room,
  };
  return (
    <form action={correctBoqRow} className={FORM}>
      <input type="hidden" name="boqId" value={boq.id} />
      <input type="hidden" name="rowNo" value={row.rowNo} />
      <input type="hidden" name="accept" value="1" />
      {Object.entries(values).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value ?? ''} />
      ))}
      <p className={HINT}>{t('acceptHint')}</p>
      <button type="submit" className={cn(cta('brand', 'sm'), 'self-start')}>
        {t.rich('acceptDraft', {
          n: row.rowNo,
          hidden: (chunks) => <span className="sr-only">{chunks}</span>,
        })}
      </button>
    </form>
  );
}

/** B7: the row's values as the buyer corrects them; each change is kept with its before. */
function RowCorrection({ boq, row }: { boq: BoqView; row: BoqRowView }) {
  const t = serverT(tradeBoqs);
  const locale = requestLocale();
  const field = (name: 'item' | 'size' | 'quantity' | 'unit' | 'room', value: string | null) => (
    <label className={FIELD}>
      <span>{t(`field.${name}`)}</span>
      <input
        className={CONTROL}
        name={name}
        defaultValue={value ?? ''}
        required={name === 'item' || name === 'quantity'}
        inputMode={name === 'quantity' ? 'decimal' : undefined}
      />
    </label>
  );
  return (
    <Disclosure
      summary={t('correctSummary', { n: row.rowNo })}
      open={awaitsReview(row) || undefined}
    >
      <div className="flex min-w-0 flex-col gap-4 p-5">
        {canAcceptDraft(row) ? <AcceptDraft boq={boq} row={row} /> : null}
        {row.corrections.length > 0 ? (
          <div className="flex min-w-0 flex-col gap-2">
            <h5 className={SUBHEAD}>{t('correctionsTitle')}</h5>
            <Bullets
              items={row.corrections.map((c) =>
                t('correctionAt', { date: day(c.correctedAt), change: correctionText(c, locale) }),
              )}
            />
          </div>
        ) : null}
        <form action={correctBoqRow} className={FORM}>
          <input type="hidden" name="boqId" value={boq.id} />
          <input type="hidden" name="rowNo" value={row.rowNo} />
          <p className={HINT}>{t('correctHint')}</p>
          {field('item', row.item)}
          <div className={FIELD_ROW}>
            {field('quantity', row.quantity)}
            {field('unit', row.unit)}
            {field('size', row.size)}
            {field('room', row.room)}
          </div>
          <button type="submit" className={cn(cta('outline', 'sm'), 'self-start')}>
            {t.rich('saveCorrection', {
              n: row.rowNo,
              hidden: (chunks) => <span className="sr-only">{chunks}</span>,
            })}
          </button>
        </form>
      </div>
    </Disclosure>
  );
}

function BoqRow({ boq, row }: { boq: BoqView; row: BoqRowView }) {
  const t = serverT(tradeBoqs);
  const heading = t('rowHeading', { n: row.rowNo, item: row.item });
  if (boq.status === 'discarded') {
    return (
      <section className={GROUP} aria-label={heading}>
        <h4 className={SUBHEAD}>{heading}</h4>
        <RowFacts row={row} orgId={boq.buyerOrgId} />
      </section>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <RowFixForm boq={boq} row={row} heading={heading} />
      <RowCorrection boq={boq} row={row} />
      {row.match.status === 'matched' && row.variant ? (
        // TD-20: the interchangeable products offered now, with their differences.
        <Link
          href={substitutesHref(boq.id, row.rowNo, boq.buyerOrgId)}
          className={`${INLINE_LINK} self-start text-sm`}
        >
          {serverT(tradeAssist)('seeSubstitutes')}
        </Link>
      ) : null}
    </div>
  );
}

function RowFixForm({ boq, row, heading }: { boq: BoqView; row: BoqRowView; heading: string }) {
  const t = serverT(tradeBoqs);
  const options = choices(row);
  return (
    <form action={fixBoqRow} className="min-w-0">
      <input type="hidden" name="boqId" value={boq.id} />
      <input type="hidden" name="rowNo" value={row.rowNo} />
      <fieldset className={GROUP}>
        <legend className={GROUP_LEGEND}>{heading}</legend>
        <RowFacts row={row} orgId={boq.buyerOrgId} />
        <RowChoices row={row} options={options} />
        {options.length > 0 ? (
          <label className={cn(FIELD, 'sm:max-w-xs')}>
            <span>
              {row.cartQuantity === null || row.cartQuantity === undefined
                ? t('quantityIfNotWorked')
                : t('quantityIfNot', { n: row.cartQuantity })}
            </span>
            <input
              className={CONTROL}
              name="quantity"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_BOQ_QUANTITY}
              step={1}
            />
          </label>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={cta('outline', 'sm')}>
            {t('saveRow', { n: row.rowNo })}
          </button>
          {needsConfirming(row) && row.match.variantId ? (
            <button
              type="submit"
              name="confirm"
              value={row.match.variantId}
              className={cta('brand', 'sm')}
            >
              {t.rich('confirmMatch', {
                n: row.rowNo,
                hidden: (chunks) => <span className="sr-only">{chunks}</span>,
              })}
            </button>
          ) : null}
        </div>
      </fieldset>
    </form>
  );
}

/** Every row, room by room; unmatched rows stay in place, never hidden (B1). */
export function BoqReview({ boq }: { boq: BoqView }) {
  return (
    <div data-ds className="flex min-w-0 flex-col gap-6">
      {byRoom(boq.rows, requestLocale()).map(({ room, rows }) => (
        <section key={room} aria-label={room} className="flex min-w-0 flex-col gap-3">
          <h3 className={SUBHEAD}>{room}</h3>
          {rows.map((row) => (
            <BoqRow key={row.rowNo} boq={boq} row={row} />
          ))}
        </section>
      ))}
    </div>
  );
}

/** The rows the cart refused on the last add, with why (B5). */
export function SkippedRows({
  boq,
  skipped,
}: {
  boq: Pick<BoqView, 'rows'>;
  skipped: readonly { rowNo: number; code: string }[];
}) {
  if (skipped.length === 0) return null;
  const t = serverT(tradeBoqs);
  const locale = requestLocale();
  const item = (rowNo: number) => boq.rows.find((r) => r.rowNo === rowNo)?.item;
  return (
    <Panel id="boq-skipped" title={t('notInCart')} tone="raised">
      <Bullets
        items={skipped.map((s) => {
          const named = item(s.rowNo);
          const why = skipText(s.code, locale);
          return named
            ? t('skippedRowItem', { n: s.rowNo, item: named, why })
            : t('skippedRow', { n: s.rowNo, why });
        })}
      />
      <p>
        <Link href="/cart" className={cta('outline', 'sm')}>
          {t('goToCart')}
        </Link>
      </p>
    </Panel>
  );
}

/**
 * B5: the rows waiting for room in the cart after the last add, with the cart's limit: the next
 * batch goes in after a checkout, and rows bought are not added again (B8).
 */
export function RemainingRows({
  boq,
  remaining,
  cartLimit,
}: {
  boq: Pick<BoqView, 'rows'>;
  remaining: readonly number[];
  cartLimit: number;
}) {
  if (remaining.length === 0) return null;
  const t = serverT(tradeBoqs);
  const item = (rowNo: number) => boq.rows.find((r) => r.rowNo === rowNo)?.item ?? '';
  return (
    <Panel
      id="boq-remaining"
      title={t('remainingTitle')}
      lede={t('remainingLede', { n: remaining.length, max: cartLimit })}
      tone="raised"
    >
      <Bullets items={remaining.map((n) => t('remainingRow', { n, item: item(n) }))} />
      <p>
        <Link href="/cart" className={cta('outline', 'sm')}>
          {t('goToCart')}
        </Link>
      </p>
    </Panel>
  );
}

/** B6: the file the BOQ was uploaded from, kept for its buyer, as a download. */
export function SourceFileLink({ boq }: { boq: Pick<BoqView, 'id' | 'sourceMediaId' | 'status'> }) {
  if (!boq.sourceMediaId || boq.status === 'discarded') return null;
  const t = serverT(tradeBoqs);
  return (
    <p data-ds className="text-sm">
      <a href={`/account/boqs/${boq.id}/file`} download className={INLINE_LINK}>
        {t('downloadFile')}
      </a>
    </p>
  );
}

/** The AI assist, the cart and deleting, while the BOQ is not deleted. */
export function BoqActions({ boq }: { boq: BoqView }) {
  if (boq.status === 'discarded') return null;
  const t = serverT(tradeBoqs);
  return (
    <Surface>
      {canAssist(boq) ? (
        <form action={assistBoq} className={FORM}>
          <input type="hidden" name="boqId" value={boq.id} />
          <p className={HINT}>{t('assistHint')}</p>
          <button type="submit" className={cn(cta('outline', 'md'), 'self-start')}>
            {t('assist')}
          </button>
        </form>
      ) : null}
      {canCart(boq) ? (
        <form action={cartBoq} className={FORM}>
          <input type="hidden" name="boqId" value={boq.id} />
          <p className={HINT}>{t('cartHint')}</p>
          <button type="submit" className={cn(cta('signal', 'lg'), 'self-start')}>
            {t('addToCart')}
          </button>
        </form>
      ) : null}
      <form action={discardBoq} className="border-t border-border pt-4">
        <input type="hidden" name="boqId" value={boq.id} />
        <button type="submit" className={cta('ghost', 'sm')}>
          {t('delete')}
        </button>
      </form>
    </Surface>
  );
}
