// A business's dues to its MSME suppliers on the web (docs/design/msme-payments.md MP5, §6; FG-03):
// the page's link, the dues split into those past their day and those still to pay with what is
// owed, each due's words for its day and for where it stands for income tax (s.43B(h)), and every
// message in Hindi and Kannada as drafts.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DueItem } from '../src/components/account/msme-dues';
import { translator } from '../src/i18n/catalogue';
import { tradeMsmeDues } from '../src/i18n/messages/trade-msme-dues';
import { tradeSupplierCredit } from '../src/i18n/messages/trade-supplier-credit';
import {
  DEDUCTION_KEYS,
  dueLineKey,
  msmeDuesHref,
  splitDues,
  totalOwed,
  type MsmeDue,
} from '../src/lib/account/msme-dues';

const ID = (prefix: string, n = 1) => `${prefix}_${String(n).padStart(26, '0')}`;

const due = (overrides: Partial<MsmeDue> = {}): MsmeDue => ({
  accountId: ID('cca'),
  entryId: ID('cce'),
  orderId: ID('mto'),
  supplierOrgId: ID('org', 2),
  buyerOrgId: ID('org', 3),
  counterpartyName: 'Sharma Traders',
  udyamNumber: 'UDYAM-KA-01-0012345',
  writtenAgreement: false,
  termsDays: 15,
  owedPaise: '250000',
  deliveredOn: '2026-11-01',
  dueOn: '2026-11-16',
  standing: 'not_due',
  daysPastDue: 0,
  deduction: 'in_time',
  purchaseYear: '2026-27',
  yearEndsOn: '2027-03-31',
  ...overrides,
});

describe('the MSME dues (MP5)', () => {
  it('links the business’s page', () => {
    expect(msmeDuesHref(ID('org', 3))).toBe(`/account/purchases/credit/msme?for=${ID('org', 3)}`);
  });

  it('puts those past their day apart, keeping the order sent, and adds up what is owed', () => {
    const a = due({ entryId: ID('cce', 1), standing: 'overdue', owedPaise: '100' });
    const b = due({ entryId: ID('cce', 2), standing: 'due', owedPaise: '200' });
    const c = due({ entryId: ID('cce', 3), standing: 'disputed', owedPaise: '300' });
    const d = due({ entryId: ID('cce', 4), standing: 'overdue', owedPaise: '400' });
    const { late, toPay } = splitDues([a, b, c, d]);
    expect(late.map((x) => x.entryId)).toEqual([a.entryId, d.entryId]);
    expect(toPay.map((x) => x.entryId)).toEqual([b.entryId, c.entryId]);
    expect(totalOwed([a, b, c, d])).toBe(1000n);
    expect(totalOwed(late)).toBe(500n);
  });

  it('words each standing and each tax position', () => {
    expect(dueLineKey({ standing: 'overdue' })).toBe('line.overdue');
    expect(dueLineKey({ standing: 'due' })).toBe('line.dueToday');
    expect(dueLineKey({ standing: 'disputed' })).toBe('line.disputed');
    expect(dueLineKey({ standing: 'not_due' })).toBe('line.due');
    expect(Object.keys(DEDUCTION_KEYS).sort()).toEqual(['in_time', 'late', 'moved']);
  });
});

describe('one due on the page', () => {
  it('says when to pay and that paying by then keeps it in the year it was bought', () => {
    const html = renderToStaticMarkup(<DueItem due={due()} />);
    expect(html).toContain('Sharma Traders');
    expect(html).toContain('2,500');
    expect(html).toContain('Pay by');
    expect(html).toContain('15 days to pay');
    expect(html).toContain('an expense of 2026-27');
    expect(html).toContain('data-deduction="in_time"');
  });

  it('says how late it is, and that unpaid past 31 March it moves to the year it is paid', () => {
    const late = renderToStaticMarkup(
      <DueItem
        due={due({
          standing: 'overdue',
          daysPastDue: 12,
          deduction: 'late',
          writtenAgreement: true,
        })}
      />,
    );
    expect(late).toContain('12 days past');
    expect(late).toContain('agreed in writing');
    expect(late).toContain('can still be an expense of 2026-27');
    const moved = renderToStaticMarkup(
      <DueItem due={due({ standing: 'overdue', daysPastDue: 140, deduction: 'moved' })} />,
    );
    expect(moved).toContain('only of the year you pay it');
  });
});

describe('the words in each language', () => {
  it('has every MSME message in Hindi and Kannada, as drafts', () => {
    const en = Object.keys(tradeMsmeDues.en).sort();
    expect(Object.keys(tradeMsmeDues.hi).sort()).toEqual(en);
    expect(Object.keys(tradeMsmeDues.kn).sort()).toEqual(en);
    const hi = translator('hi', tradeMsmeDues);
    expect(hi('tax.moved', { year: '2026-27' })).toContain('2026-27');
    const credit = translator('kn', tradeSupplierCredit);
    expect(credit('termsWritten', { supplier: 'S', business: 'B' })).toContain('S');
  });
});
