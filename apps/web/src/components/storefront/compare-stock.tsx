// The compare page's Stock row (docs/design/storefront.md §10a, offers.md §3.1, plan TD-08b):
// each column's winner's stock as its buy box says it, a stale or uncounted one in the caution
// colour with its words; none at all when Commerce said nothing of stock (an older Commerce).
// `data-slot="compare-stock"` is its hook. In the site's look (TF-UI-40): a row of the TableBox.
import { TABLE, cn } from '@brand/site-ui';
import type { Availability } from '../../lib/storefront/buy-box';

/** One column's stock: its words, and the state they say (none without a winner). */
export interface StockCell {
  stock: string | null;
  state?: Availability['state'] | undefined;
}

export function CompareStockRow({ label, cells }: { label: string; cells: readonly StockCell[] }) {
  if (!cells.some(({ stock }) => stock !== null)) return null;
  return (
    <tr data-slot="compare-stock">
      <th scope="row" className={TABLE.rowHead}>
        {label}
      </th>
      {cells.map(({ stock, state }, index) => (
        <td
          key={index}
          data-state={state}
          className={cn(TABLE.td, state && state !== 'confirmed' && 'text-warning-fg')}
        >
          {stock ?? '—'}
        </td>
      ))}
    </tr>
  );
}
