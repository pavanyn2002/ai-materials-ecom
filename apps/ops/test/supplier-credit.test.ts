// A supplier's own credit beside an order's money in Ops (docs/design/supplier-credit.md §6, D15;
// TD-17): every account state and entry standing has its words and a tone, and the order's entry
// and the account read as one line each.
import { describe, expect, it } from 'vitest';
import {
  accountLine,
  ACCOUNT_STATE,
  entryLine,
  STANDING,
  type CreditDetail,
} from '../src/lib/supplier-credit';

describe('supplier credit in Ops', () => {
  it('names every account state and entry standing', () => {
    expect(Object.keys(ACCOUNT_STATE).sort()).toEqual(['active', 'closed', 'paused']);
    expect(Object.keys(STANDING).sort()).toEqual(
      ['disputed', 'due', 'not_due', 'overdue', 'paid', 'reversed'].sort(),
    );
  });

  it('reads the order’s entry: on credit, paid, given back, owed and its due day', () => {
    const entry = {
      amountPaise: '2128720',
      paidPaise: '100000',
      reversedPaise: '28720',
      owedPaise: '2000000',
      dueOn: '2026-11-19',
      deliveredOn: '2026-10-20',
    };
    expect(entryLine(entry)).toBe(
      '₹21,287.20 on credit · ₹1,000.00 paid · ₹287.20 given back · ₹20,000.00 owed · due 2026-11-19',
    );
    expect(
      entryLine({ ...entry, paidPaise: '0', reversedPaise: '0', dueOn: null, deliveredOn: null }),
    ).toBe('₹21,287.20 on credit · ₹20,000.00 owed · due day set at delivery');
  });

  it('reads the account in a line', () => {
    const account = {
      limitPaise: '50000000',
      exposurePaise: '2000000',
      availablePaise: '48000000',
      overduePaise: '0',
      termsDays: 30,
      accepted: true,
    } as CreditDetail['account'];
    expect(accountLine(account)).toBe(
      'Limit ₹5,00,000.00 · owed ₹20,000.00 · available ₹4,80,000.00 · overdue ₹0.00 · 30 days · terms accepted',
    );
  });
});
