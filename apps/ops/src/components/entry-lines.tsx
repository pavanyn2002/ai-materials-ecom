// A manual journal entry's lines as Finance reads them: account, party, debit or credit. Amounts
// arrive signed (+ debit, − credit) in paise. In the admin's look (TF-UI-30): the kit's
// TableScroll, a `data-ds` root, so it sits in a rebuilt page and a legacy one alike.
import { Fragment } from 'react';
import { rupees } from '../lib/money';
import { CODE } from './ds';
import { TableScroll } from './kit';

/** A code that wraps only after an underscore, never mid-word (`pa_fees_<wbr>expense`). */
function AccountCode({ code }: { code: string }) {
  const parts = code.split('_');
  return (
    <code className={CODE.replace('break-all', 'break-normal')}>
      {parts.map((part, index) => (
        <Fragment key={index}>
          {part}
          {index < parts.length - 1 ? (
            <>
              _<wbr />
            </>
          ) : null}
        </Fragment>
      ))}
    </code>
  );
}

export interface EntryLineView {
  account: string;
  /** The account's name from the chart, when the page read it; else its code is shown. */
  accountName?: string | undefined;
  partyRef?: string | undefined;
  amountPaise: string;
}

export function EntryLines({ lines, caption }: { lines: EntryLineView[]; caption: string }) {
  return (
    <TableScroll label={caption} className="rounded-container border border-border bg-surface">
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Account</th>
            <th scope="col">Party</th>
            <th scope="col" data-align="end">
              Debit
            </th>
            <th scope="col" data-align="end">
              Credit
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => {
            const credit = line.amountPaise.startsWith('-');
            const amount = rupees(credit ? line.amountPaise.slice(1) : line.amountPaise);
            return (
              <tr key={`${line.account}-${index}`}>
                <td>
                  {line.accountName ? (
                    <span title={line.account}>{line.accountName}</span>
                  ) : (
                    <AccountCode code={line.account} />
                  )}
                </td>
                <td>{line.partyRef ? <code className={CODE}>{line.partyRef}</code> : '—'}</td>
                <td data-align="end">{credit ? '' : amount}</td>
                <td data-align="end">{credit ? amount : ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}
