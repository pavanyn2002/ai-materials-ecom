// Restock (docs/design/restock-suggestions.md §6; plan TD-22): how many units of each tracked
// product to order now, worked out from the seller's own sales, stock, holds and what is coming
// by a fixed formula, with every figure in words; the products not suggested and why; and the
// seller's draft purchases, which a person edits and marks placed once they have ordered from
// their own supplier. The platform orders nothing. Owners start and change drafts; members see
// everything and change nothing.
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import {
  Badge,
  CELL_MAIN,
  CELL_SUB,
  Done,
  EmptyState,
  FIELD_ROW,
  FORM,
  Field,
  Figures,
  HUB_CONTROL,
  HubHead,
  ListCard,
  Muted,
  NotDone,
  Page,
  Panel,
  SUMMARY_CTA,
  Surface,
  TABLE,
  TableBox,
  cn,
  hubCta,
  type BadgeProps,
} from '../../../components/ds';
import { restockDrafts, restockSuggestions } from '../../../lib/api';
import { count, moment } from '../../../lib/format';
import { errorText, noticeText } from '../../../lib/messages';
import {
  LINES_MAX,
  NOTE_MAX,
  REFERENCE_MAX,
  STATUS_WORDS,
  SUPPLIER_NAME_MAX,
  VERDICT_WORDS,
  assumptions,
  draftTotal,
  explain,
  productOf,
  stockLeft,
  suggestionRows,
  unitsField,
  type SuggestionRow,
} from '../../../lib/restock';
import { requireSeller } from '../../../lib/session';
import type { RestockDraftView, RestockView } from '../../../lib/types';
import { closeDraft, discardDraft, placeDraft, saveDraft, startDraft } from './actions';

export const metadata: Metadata = { title: 'Restock' };

type Search = Promise<Record<string, string | undefined>>;
type Needs = Pick<RestockView, 'minHistoryDays' | 'minSaleDays'>;

const TONE: Record<RestockDraftView['status'], NonNullable<BadgeProps['tone']>> = {
  draft: 'info',
  placed: 'success',
  closed: 'neutral',
  discarded: 'neutral',
};

const NOTHING_ORDERED =
  'Nothing here orders anything: a draft is your own list. Order from your supplier as you do today, then mark the draft placed.';

function ProductCell({ row }: { row: Pick<SuggestionRow, 'product' | 'sku' | 'place'> }) {
  return (
    <>
      <span className={CELL_MAIN}>{row.product}</span>
      <span className={CELL_SUB}>{[row.sku, row.place].filter(Boolean).join(' · ')}</span>
    </>
  );
}

/** RS1: the figures a suggestion came from, a sentence a line. */
function Why({ lines }: { lines: readonly string[] }) {
  return (
    <ul className="flex flex-col gap-1">
      {lines.map((line) => (
        <li key={line} className={CELL_SUB}>
          {line}
        </li>
      ))}
    </ul>
  );
}

function WordsFields({ draft }: { draft?: RestockDraftView }) {
  return (
    <>
      <div className={FIELD_ROW}>
        <Field label="Supplier (optional)" hint="Whom you order from.">
          <input
            name="supplierName"
            maxLength={SUPPLIER_NAME_MAX}
            defaultValue={draft?.supplierName ?? ''}
            autoComplete="off"
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="Reference (optional)" hint="Your purchase order number.">
          <input
            name="reference"
            maxLength={REFERENCE_MAX}
            defaultValue={draft?.reference ?? ''}
            autoComplete="off"
            className={HUB_CONTROL}
          />
        </Field>
      </div>
      <Field label="Note (optional)">
        <textarea
          name="note"
          maxLength={NOTE_MAX}
          rows={2}
          defaultValue={draft?.note ?? ''}
          className={cn(HUB_CONTROL, 'min-h-16')}
        />
      </Field>
    </>
  );
}

/** "To order": each suggestion with its figures; owners tick, change the units and start a draft. */
function ToOrder({
  rows,
  owner,
  needs,
}: {
  rows: readonly SuggestionRow[];
  owner: boolean;
  needs: Needs;
}) {
  const label = 'To order';
  const table = (
    <ListCard>
      <TableBox label={label}>
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>{label}</caption>
          <thead>
            <tr>
              {owner ? (
                <th scope="col" className={TABLE.th}>
                  Add
                </th>
              ) : null}
              <th scope="col" className={TABLE.th}>
                Product
              </th>
              <th scope="col" className={cn(TABLE.th, 'text-right')}>
                {owner ? 'Units to order' : 'Suggested'}
              </th>
              <th scope="col" className={TABLE.th}>
                How it was worked out
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const s = row.suggestion;
              const left = stockLeft(s.basis);
              return (
                <tr key={s.offerId} id={s.offerId}>
                  {owner ? (
                    <td className={TABLE.td}>
                      <input
                        type="checkbox"
                        name="pick"
                        value={s.offerId}
                        defaultChecked={s.drafted === 0 && index < LINES_MAX}
                        aria-label={`Add ${row.product} to the draft`}
                      />
                    </td>
                  ) : null}
                  <td className={cn(TABLE.td, 'min-w-48')}>
                    <ProductCell row={row} />
                    {left ? <span className={CELL_SUB}>{left}</span> : null}
                    {s.drafted > 0 ? (
                      <span className={CELL_SUB}>{`${count(s.drafted)} already on a draft`}</span>
                    ) : null}
                  </td>
                  <td className={cn(TABLE.td, TABLE.num)}>
                    {owner ? (
                      <input
                        name={unitsField(s.offerId)}
                        inputMode="numeric"
                        defaultValue={String(s.suggested)}
                        aria-label={`Units of ${row.product} to order; ${count(s.suggested)} suggested`}
                        className={cn(HUB_CONTROL, 'w-28 text-right')}
                      />
                    ) : (
                      count(s.suggested)
                    )}
                    {owner ? (
                      <span className={CELL_SUB}>{`Suggested ${count(s.suggested)}`}</span>
                    ) : null}
                  </td>
                  <td className={cn(TABLE.td, 'min-w-72')}>
                    <Why lines={explain(s, needs)} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableBox>
    </ListCard>
  );
  if (!owner) return <div id="to-order">{table}</div>;
  return (
    <form id="to-order" action={startDraft} className={FORM}>
      <input type="hidden" name="idempotencyKey" value={randomUUID()} />
      {table}
      <Panel id="start" title="Start a draft from the ticked products">
        <div className={FORM}>
          <WordsFields />
          <Muted>{NOTHING_ORDERED}</Muted>
          <div>
            <button type="submit" className={hubCta('brand')}>
              Start a draft
            </button>
          </div>
        </div>
      </Panel>
    </form>
  );
}

/** The tracked products nothing is suggested for, each with why. */
function NotSuggested({ rows, needs }: { rows: readonly SuggestionRow[]; needs: Needs }) {
  const label = 'Not suggested';
  return (
    <details>
      <summary className={SUMMARY_CTA}>{`${label} (${count(rows.length)})`}</summary>
      <div className="mt-3">
        <ListCard>
          <TableBox label={label}>
            <table className={TABLE.table}>
              <caption className={TABLE.caption}>{label}</caption>
              <thead>
                <tr>
                  <th scope="col" className={TABLE.th}>
                    Product
                  </th>
                  <th scope="col" className={TABLE.th}>
                    Why
                  </th>
                  <th scope="col" className={TABLE.th}>
                    The figures
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.suggestion.offerId}>
                    <td className={cn(TABLE.td, 'min-w-48')}>
                      <ProductCell row={row} />
                    </td>
                    <td className={TABLE.td}>
                      <Badge tone="neutral">{VERDICT_WORDS[row.suggestion.verdict]}</Badge>
                    </td>
                    <td className={cn(TABLE.td, 'min-w-72')}>
                      <Why lines={explain(row.suggestion, needs)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableBox>
        </ListCard>
      </div>
    </details>
  );
}

function DraftId({ draft }: { draft: RestockDraftView }) {
  return <input type="hidden" name="draftId" value={draft.id} />;
}

/** What an owner can do with a draft or a placed one. */
function DraftActions({ draft }: { draft: RestockDraftView }) {
  if (draft.status !== 'draft' && draft.status !== 'placed') return null;
  return (
    <div className="flex flex-wrap items-start gap-3">
      {draft.status === 'draft' ? (
        <details>
          <summary className={SUMMARY_CTA}>Mark as placed</summary>
          <form action={placeDraft} className={cn(FORM, 'mt-3')}>
            <DraftId draft={draft} />
            <Field
              label="Reference (optional)"
              hint="Your purchase order number. Save your changes first."
            >
              <input
                name="reference"
                maxLength={REFERENCE_MAX}
                defaultValue={draft.reference ?? ''}
                autoComplete="off"
                className={HUB_CONTROL}
              />
            </Field>
            <Muted>
              Use this once you have ordered from your supplier yourself. The units then count as
              coming in the suggestions until you close the draft.
            </Muted>
            <button type="submit" className={cn(hubCta('brand', 'sm'), 'self-start')}>
              I have placed this order
            </button>
          </form>
        </details>
      ) : (
        <form action={closeDraft}>
          <DraftId draft={draft} />
          <button type="submit" className={hubCta('brand', 'sm')}>
            Close: the goods came
          </button>
        </form>
      )}
      <form action={discardDraft}>
        <DraftId draft={draft} />
        <button type="submit" className={hubCta('outline', 'sm')}>
          Discard
        </button>
      </form>
    </div>
  );
}

function DraftLines({ draft, editable }: { draft: RestockDraftView; editable: boolean }) {
  const label = 'Products on this draft';
  return (
    <TableBox label={label}>
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>{label}</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Product
            </th>
            <th scope="col" className={cn(TABLE.th, 'text-right')}>
              Units
            </th>
            <th scope="col" className={cn(TABLE.th, 'text-right')}>
              Suggested then
            </th>
          </tr>
        </thead>
        <tbody>
          {draft.lines.map((line) => {
            const product = productOf(line);
            return (
              <tr key={line.offerId}>
                <td className={cn(TABLE.td, 'min-w-48')}>
                  <ProductCell row={product} />
                </td>
                <td className={cn(TABLE.td, TABLE.num)}>
                  {editable ? (
                    <>
                      <input type="hidden" name="offerId" value={line.offerId} />
                      <input
                        name={unitsField(line.offerId)}
                        inputMode="numeric"
                        defaultValue={String(line.quantity)}
                        aria-label={`Units of ${product.product}; blank takes it off the draft`}
                        className={cn(HUB_CONTROL, 'w-28 text-right')}
                      />
                    </>
                  ) : (
                    count(line.quantity)
                  )}
                </td>
                <td className={cn(TABLE.td, TABLE.num)}>
                  {count(line.suggested)}
                  <span className={CELL_SUB}>{VERDICT_WORDS[line.verdict]}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableBox>
  );
}

function Draft({ draft, owner }: { draft: RestockDraftView; owner: boolean }) {
  const editable = owner && draft.status === 'draft';
  const when = draft.discarded
    ? `Discarded ${moment(draft.discarded.at)}`
    : draft.closed
      ? `Closed ${moment(draft.closed.at)}`
      : draft.placed
        ? `Placed ${moment(draft.placed.at)}`
        : `Started ${moment(draft.createdAt)}`;
  const head = (
    <div className="flex flex-wrap items-center gap-2">
      <Badge tone={TONE[draft.status]}>{STATUS_WORDS[draft.status]}</Badge>
      <span className={CELL_MAIN}>{draft.supplierName ?? 'No supplier named'}</span>
      <span className={CELL_SUB}>{`${draftTotal(draft)} · ${when}`}</span>
    </div>
  );
  return (
    <Surface>
      <div id={draft.id} className={FORM}>
        {head}
        {editable ? (
          <form action={saveDraft} className={FORM}>
            <DraftId draft={draft} />
            <input type="hidden" name="version" value={String(draft.version)} />
            <DraftLines draft={draft} editable />
            <WordsFields draft={draft} />
            <Muted>Leave a product’s units blank to take it off the draft.</Muted>
            <div>
              <button type="submit" className={hubCta('outline', 'sm')}>
                Save changes
              </button>
            </div>
          </form>
        ) : (
          <>
            <DraftLines draft={draft} editable={false} />
            {draft.reference ? <Muted>{`Reference: ${draft.reference}`}</Muted> : null}
            {draft.note ? <Muted>{draft.note}</Muted> : null}
          </>
        )}
        {owner ? <DraftActions draft={draft} /> : null}
      </div>
    </Surface>
  );
}

export default async function RestockPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/restock');
  const [view, drafts] = await Promise.all([restockSuggestions(seller), restockDrafts(seller)]);
  const { toOrder, rest } = suggestionRows(view.suggestions);
  const owner = seller.isOwner;
  const open = drafts.filter((d) => d.status === 'draft' || d.status === 'placed');

  return (
    <Page>
      <HubHead
        title="Restock"
        lede="What to order from your own supplier, worked out from your sales and stock with every figure shown, and your draft purchases. We never order anything for you."
      />
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />

      {view.enabled ? (
        <>
          <Figures
            label="Your restock"
            items={[
              { key: 'order', label: 'Products to order', value: count(toOrder.length) },
              {
                key: 'units',
                label: 'Units suggested',
                value: count(toOrder.reduce((n, r) => n + r.suggestion.suggested, 0)),
              },
              { key: 'drafts', label: 'Open drafts', value: count(open.length) },
            ]}
          />
          <Surface>
            <p className="text-sm leading-relaxed text-ink">{assumptions(view)}</p>
            {view.truncated ? (
              <Muted>
                You have more tracked products than we weigh at once: the first 500 are shown.
              </Muted>
            ) : null}
          </Surface>
          {toOrder.length > 0 ? (
            <ToOrder rows={toOrder} owner={owner} needs={view} />
          ) : (
            <EmptyState title="Nothing to order now">
              A product shows here when what you have and what is coming would not last a delivery
              and your safety stock.
            </EmptyState>
          )}
          {rest.length > 0 ? <NotSuggested rows={rest} needs={view} /> : null}
        </>
      ) : (
        <Surface>
          <p className="text-sm leading-relaxed text-ink">
            Restock suggestions are not switched on for your business. They work out what to order
            from your tracked stock and sales: ask seller support to switch them on. Drafts you
            already started can still be finished.
          </p>
        </Surface>
      )}

      {drafts.length > 0 ? (
        <section id="drafts" aria-label="Draft purchases" className={FORM}>
          <h2 className="text-base font-semibold text-ink">Draft purchases</h2>
          <Muted>{NOTHING_ORDERED}</Muted>
          {drafts.map((draft) => (
            <Draft key={draft.id} draft={draft} owner={owner} />
          ))}
        </section>
      ) : null}
    </Page>
  );
}
