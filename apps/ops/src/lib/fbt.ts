// Frequently bought together as Ops read it (docs/design/recommendations.md §4, RC2–RC4): the
// numbers behind a product's rail, each pair with how many baskets held both and how many held
// this product, from the latest nightly run and its window. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import type { ProductSummary } from './catalogue';
import { calendarDay, moment } from './orders';

export type FbtAnswer =
  CoreApiPaths['/admin/growth/fbt']['get']['responses'][200]['content']['application/json'];
export type FbtRun = NonNullable<FbtAnswer['run']>;

export interface FbtRow {
  productId: string;
  /** Its catalogue title, or its id when it has left the catalogue. */
  title: string;
  together: number;
  baskets: number;
  /** "40%": of the baskets holding this product, how many held the other too. */
  share: string;
}

/** The pairs in core-api's order (RC3), named from the catalogue where they still are. */
export function fbtRows(
  pairs: FbtAnswer['pairs'],
  found: ReadonlyMap<string, Pick<ProductSummary, 'title'>>,
): FbtRow[] {
  return pairs.map((p) => ({
    productId: p.productId,
    title: found.get(p.productId)?.title ?? p.productId,
    together: p.together,
    baskets: p.baskets,
    share: p.baskets > 0 ? `${Math.round((p.together / p.baskets) * 100)}%` : '—',
  }));
}

const DAY_MS = 86_400_000;

/**
 * The run in words: its window's first and last day (the window ends before `windowTo`, RC4) and
 * when it finished, in IST.
 */
export function runText(run: FbtRun): string {
  const last = new Date(Date.parse(`${run.windowTo}T00:00:00Z`) - DAY_MS)
    .toISOString()
    .slice(0, 10);
  const baskets = new Intl.NumberFormat('en-IN').format(run.baskets);
  return (
    `Deliveries ${calendarDay(run.windowFrom)} to ${calendarDay(last)}: ` +
    `${baskets} ${run.baskets === 1 ? 'basket' : 'baskets'}, counted ${moment(run.finishedAt)}.`
  );
}
