// The counter's settings (docs/design/adaptability.md §7, D-ADAPT-13): how many lines one bill
// holds. The registry's range is the company's; the database keeps only the ceiling.
import { defineSetting, int } from '../settings';
import { BILL_LINES_CEILING, MAX_BILL_LINES } from './rules';

export const POS_MAX_BILL_LINES = defineSetting({
  key: 'pos.bills.max_lines',
  type: int({ min: 1, max: BILL_LINES_CEILING }),
  unit: 'count',
  default: MAX_BILL_LINES,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'config:manage',
  scopes: ['default'],
  public: true,
  group: 'Sellers › Counter (POS)',
  label: 'Lines per counter bill',
  help: `The most lines one counter bill holds, checked at the time it was rung up; at most ${BILL_LINES_CEILING}.`,
});

export const posLimitSettings = [POS_MAX_BILL_LINES] as const;
