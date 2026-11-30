// Returns and credits on the buyer's order page (docs/design/returns.md; plan TD-11): the
// credit form's reader stays within what core-api said can be credited, core-api's refusals map
// to the page's notices, and the panel shows only when there is something to show.
import { describe, expect, it } from 'vitest';
import {
  creditableLines,
  noticeOfReturnCode,
  returnsNotice,
  shortfallFrom,
  showsReturns,
  type OrderReturnsView,
} from '../src/lib/account/returns';

const line = (lineNo: number, creditable: number, returnable = 0) => ({
  lineNo,
  ordered: 10,
  atSite: 10 - creditable,
  missing: creditable,
  returned: 0,
  credited: 0,
  claimed: 0,
  refunded: 0,
  returnable,
  creditable,
});

const view = (
  lines: ReturnType<typeof line>[],
): Pick<OrderReturnsView, 'returnable' | 'returns'> => ({
  returnable: lines,
  returns: [],
});

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe('the credit form (R2)', () => {
  it('reads each line within what can be credited, and nothing else', () => {
    const v = view([line(1, 4), line(2, 0, 6)]);
    expect(shortfallFrom(form({ credit_1: '3' }), v)).toEqual([{ lineNo: 1, quantity: 3 }]);
    expect(shortfallFrom(form({ credit_1: '5' }), v)).toBeNull();
    expect(shortfallFrom(form({ credit_1: '-1' }), v)).toBeNull();
    expect(shortfallFrom(form({ credit_1: '1.5' }), v)).toBeNull();
    expect(shortfallFrom(form({ credit_2: '1' }), v)).toBeNull();
    expect(shortfallFrom(form({ credit_1: '0' }), v)).toBeNull();
    expect(shortfallFrom(form({}), v)).toBeNull();
    expect(creditableLines(v).map((l) => l.lineNo)).toEqual([1]);
  });

  it('maps core-api’s refusals to the page’s notices', () => {
    expect(noticeOfReturnCode('RETURN_QUANTITY_INVALID')).toBe('invalid');
    expect(noticeOfReturnCode('RETURN_LIMIT')).toBe('limit');
    expect(noticeOfReturnCode('RETURN_CHANGED')).toBe('changed');
    expect(noticeOfReturnCode('ORDER_RELEASED')).toBe('released');
    expect(noticeOfReturnCode('SOMETHING_ELSE')).toBe('failed');
    expect(returnsNotice('credited')).toBe('credited');
    expect(returnsNotice('<script>')).toBeNull();
  });

  it('shows the panel only with a return or something to credit', () => {
    expect(showsReturns(view([line(1, 0, 10)]))).toBe(false);
    expect(showsReturns(view([line(1, 2)]))).toBe(true);
  });
});
