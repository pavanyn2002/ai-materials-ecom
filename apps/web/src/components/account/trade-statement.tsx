// A trade business's monthly statement (docs/design/trade-extras.md E2, Q2), in the site's look
// (TF-UI-40): its totals first (ui-direction.md §1: the amount before anything else), then each
// goods invoice and credit note of the IST month with its order and labels, then the month by
// client. Credit notes subtract.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import { day, rupees } from '../../lib/account/format';
import {
  gstOf,
  monthText,
  signedAmounts,
  type StatementDocument,
  type TradeStatement,
} from '../../lib/account/trade-extras';
import { tradeStatement } from '../../i18n/messages/trade-statement';
import { serverT } from '../../i18n/server';
import { Breakdown, EmptyState, INLINE_LINK, Muted, Panel, TABLE, TableBox } from './ds';

function StatementRow({ doc: d }: { doc: StatementDocument }) {
  const t = serverT(tradeStatement);
  const amounts = signedAmounts(d);
  return (
    <tr data-kind={d.kind}>
      <th scope="row" className={TABLE.rowHead}>
        {d.kind === 'credit_note'
          ? t('creditNote', { number: d.number })
          : d.kind === 'debit_note'
            ? t('debitNote', { number: d.number })
            : t('taxInvoice', { number: d.number })}
        <span className="block text-xs font-normal text-ink-muted">
          {t.rich('documentFacts', {
            seller: d.sellerName,
            date: day(d.issuedAt),
            link: (chunks) => (
              <Link href={`/account/orders/${d.checkoutId}`} className={INLINE_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </span>
      </th>
      <td className={TABLE.td}>
        {[d.clientLabel, d.projectLabel].filter(Boolean).join(' · ') || t('notLabelled')}
      </td>
      <td className={cn(TABLE.td, TABLE.num)}>{rupees(amounts.taxablePaise)}</td>
      <td className={cn(TABLE.td, TABLE.num)}>{rupees(amounts.gstPaise)}</td>
      <td className={cn(TABLE.td, TABLE.num)}>{rupees(amounts.totalPaise)}</td>
    </tr>
  );
}

/** A table's head cell: a column's name, right-aligned when it holds amounts. */
function Col({ amount = false, children }: { amount?: boolean; children: string }) {
  return (
    <th scope="col" className={cn(TABLE.th, amount && TABLE.num)}>
      {children}
    </th>
  );
}

function Documents({ statement, month }: { statement: TradeStatement; month: string }) {
  const say = serverT(tradeStatement);
  const caption = say('issuedIn', { month });
  return (
    <Panel id="statement-documents" title={say('documentsTitle')}>
      <TableBox label={caption}>
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>{caption}</caption>
          <thead>
            <tr>
              <Col>{say('document')}</Col>
              <Col>{say('clientAndProject')}</Col>
              <Col amount>{say('beforeGst')}</Col>
              <Col amount>{say('gst')}</Col>
              <Col amount>{say('amount')}</Col>
            </tr>
          </thead>
          <tbody>
            {statement.documents.map((d) => (
              <StatementRow key={d.invoiceId} doc={d} />
            ))}
          </tbody>
        </table>
      </TableBox>
    </Panel>
  );
}

function ByClient({ statement }: { statement: TradeStatement }) {
  const say = serverT(tradeStatement);
  const caption = say('byClientCaption');
  return (
    <Panel id="statement-clients" title={say('byClientTitle')}>
      <TableBox label={caption}>
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>{caption}</caption>
          <thead>
            <tr>
              <Col>{say('client')}</Col>
              <Col amount>{say('documents')}</Col>
              <Col amount>{say('beforeGst')}</Col>
              <Col amount>{say('total')}</Col>
            </tr>
          </thead>
          <tbody>
            {statement.byClient.map((c) => (
              <tr key={c.client ?? ''}>
                <th scope="row" className={TABLE.rowHead}>
                  {c.client ?? say('notLabelled')}
                </th>
                <td className={cn(TABLE.td, TABLE.num)}>{c.documents}</td>
                <td className={cn(TABLE.td, TABLE.num)}>{rupees(c.totals.taxablePaise)}</td>
                <td className={cn(TABLE.td, TABLE.num)}>{rupees(c.totals.totalPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
    </Panel>
  );
}

/**
 * FG-23 (off-platform-purchases.md O-V1): outside suppliers' confirmed invoices and credit notes
 * of the month, marked as outside and summed apart; never added to the platform's totals.
 */
function Outside({ statement }: { statement: TradeStatement }) {
  const say = serverT(tradeStatement);
  const { documents, totals } = statement.outside;
  if (documents.length === 0) return null;
  return (
    <Panel id="statement-outside" title={say('outsideTitle')} lede={say('outsideNote')}>
      <ul className="flex flex-col gap-2 text-sm text-ink">
        {documents.map((d) => (
          <li key={d.documentId} data-kind={d.kind}>
            {say('outsideRow', {
              kind:
                d.kind === 'credit_note'
                  ? say('creditNote', { number: d.number })
                  : say('taxInvoice', { number: d.number }),
              supplier: d.supplierName,
              date: day(d.issuedOn),
              amount: rupees(d.totalPaise),
            })}
          </li>
        ))}
      </ul>
      <Breakdown
        framed
        slot="statement-outside-totals"
        rows={[
          { key: 'taxable', label: say('beforeGst'), value: rupees(totals.taxablePaise) },
          { key: 'gst', label: say('gst'), value: rupees(totals.gstPaise) },
          { key: 'total', label: say('total'), value: rupees(totals.totalPaise) },
        ]}
      />
    </Panel>
  );
}

export function StatementView({ statement }: { statement: TradeStatement }) {
  const say = serverT(tradeStatement);
  const t = statement.totals;
  const month = monthText(statement.month);
  if (statement.documents.length === 0) {
    return (
      <>
        <EmptyState title={say('nothingTitle', { month })}>
          {say.rich('nothingText', {
            link: (chunks) => (
              <Link href="/products" className={INLINE_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </EmptyState>
        <Outside statement={statement} />
      </>
    );
  }
  return (
    <>
      <Panel id="statement-totals" title={say('totalTitle', { month })}>
        <Breakdown
          framed
          slot="statement-totals"
          rows={[
            { key: 'taxable', label: say('beforeGst'), value: rupees(t.taxablePaise) },
            { key: 'gst', label: say('gst'), value: rupees(gstOf(t)) },
            { key: 'total', label: say('total'), value: rupees(t.totalPaise) },
          ]}
        />
        <Muted>{say('documentsNote', { n: statement.documents.length })}</Muted>
      </Panel>
      <Documents statement={statement} month={month} />
      <ByClient statement={statement} />
      <Outside statement={statement} />
    </>
  );
}
