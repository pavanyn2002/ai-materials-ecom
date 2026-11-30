// The links between the products in a single edition (editions.md §5, FE-04, backend side;
// editions-map.md backend §2): each port that reaches the other product answers as if that product
// held nothing, or refuses with `FEATURE_OFF`, when the edition leaves it out. In Combined every
// port is the one it always was (E4). Each product's stubs are its `-off` file's (editions/), the
// stubs of a link beside the product that reads it.
import {
  AppError,
  DEFAULT_EDITION,
  partOn,
  type Edition,
  type EditionPart,
} from '@platform/kernel';
import type { CoreApiDeps, CoreModules } from './app';
import type { BothLinks } from './editions/links';

/** This deployment's edition: unset is Combined. */
export const editionOf = (deps: Pick<CoreApiDeps, 'platformEdition'>): Edition =>
  deps.platformEdition ?? DEFAULT_EDITION;

/** Whether a part is on for this deployment. */
export const isOn = (deps: Pick<CoreApiDeps, 'platformEdition'>, part: EditionPart): boolean =>
  partOn(editionOf(deps), part);

/** The refusal a port of an absent part answers, as `assertPartOn` words it. */
export const featureOff = (part: EditionPart): AppError =>
  new AppError('FEATURE_OFF', 403, 'This is not part of this product.', { part });

/**
 * The links between the products (editions.md §5): built in Combined only, so read where both are
 * on, through a link part's or the other product's guard.
 */
export function bothOf(m: CoreModules): BothLinks {
  if (!m.both) throw new Error('The links between the products are built only with both of them.');
  return m.both;
}
