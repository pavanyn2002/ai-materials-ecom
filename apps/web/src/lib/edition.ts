// The edition (docs/design/editions.md §4.4, FE-03): which product this deployment is, Combined,
// Materials or Projects, and each part's state, read from core-api's public settings (`platform`)
// with the values, so it is cached as they are (60 seconds). When core-api cannot answer, or
// answers something that is not an edition, the site is Combined: a failed read never hides a
// page (E4). The site hides what the edition leaves out; core-api refuses it either way.
import {
  COMBINED_VIEW,
  editionFrom,
  partOfPath as tablePart,
  pathOn as tablePathOn,
  type EditionPart,
  type EditionView,
  type PathParts,
} from '@platform/kernel';
import { cache } from 'react';
import { env } from './config';
import { publicAnswer } from './public-settings';
import type { Fetch } from './fetch';

export { createEditionHolder, editionFrom, type EditionView } from '@platform/kernel';

/** Combined: every part on, as before editions. */
export const COMBINED: EditionView = COMBINED_VIEW;

/** The edition in force; Combined when core-api cannot answer in time. */
export async function editionOf(
  coreApiUrl: string,
  fetchImpl: Fetch = fetch,
): Promise<EditionView> {
  return editionFrom((await publicAnswer(coreApiUrl, fetchImpl)).platform);
}

/** The edition in force, read once per request (Combined outside one, or unconfigured). */
export const edition = cache(async (): Promise<EditionView> => {
  try {
    return await editionOf(env().CORE_API_URL);
  } catch {
    return COMBINED;
  }
});

/** Whether a part is on in this deployment's edition. */
export async function partOn(part: EditionPart): Promise<boolean> {
  return (await edition()).parts[part];
}

// ---- Which part each page belongs to (editions-map.md web §1a) --------------------------------

/**
 * The site's pages by path prefix and the part each belongs to; `*` stands for one segment. The
 * longest matching prefix decides; a path matching none is shared. The `[city]` pages, which have
 * no prefix of their own, check `catalogue.services` themselves.
 */
export const PATH_PARTS: PathParts = [
  // Projects (editions.md §2.1).
  ['/services', 'catalogue.services'],
  ['/quick-jobs', 'projects'],
  ['/estimate', 'catalogue.services'],
  ['/cost-guides', 'catalogue.services'],
  ['/projects', 'projects'],
  ['/pros', 'network.pro'],
  ['/q', 'toolkit'],
  ['/sign', 'projects'],
  ['/pay/mock/link', 'toolkit'],
  ['/#how', 'projects'],
  ['/account/projects', 'projects'],
  ['/account/design', 'design'],
  ['/account/jobs', 'projects'],
  ['/account/join', 'projects'],
  ['/account/amc', 'aftersales.amc'],
  ['/account/enquiries', 'enquiries'],
  // Materials.
  ['/products', 'catalogue.products'],
  ['/categories', 'catalogue.products'],
  ['/collections', 'catalogue.products'],
  ['/compare', 'catalogue.products'],
  ['/search', 'catalogue.products'],
  ['/guides', 'catalogue.products'],
  ['/cart', 'commerce'],
  ['/c', 'commerce'],
  ['/trade', 'commerce'],
  ['/boards', 'boards'],
  ['/b', 'boards'],
  ['/account/orders', 'commerce'],
  ['/account/checkout', 'commerce'],
  ['/account/reorders', 'commerce'],
  ['/account/returns', 'commerce'],
  ['/account/shared-carts', 'commerce'],
  ['/account/boqs', 'commerce'],
  ['/account/rfqs', 'commerce'],
  ['/account/purchases', 'commerce'],
  ['/account/purchase-order', 'commerce'],
  ['/account/price-watch', 'commerce'],
  ['/account/product-requests', 'commerce'],
  ['/account/trade', 'commerce'],
  ['/account/supply', 'commerce'],
  ['/account/voice', 'commerce'],
  // Asking about one's own orders (voice-support.md, TD-25) answers from the store's orders.
  ['/account/support/ask', 'commerce'],
  // The shop's route handlers (the proxy leaves /api alone; core-api refuses what they call):
  // listed so a cut drops them.
  ['/api/uploads/gstr2b', 'commerce'],
  ['/api/uploads/boq-source', 'commerce'],
  ['/api/uploads/supplier-document', 'commerce'],
  ['/api/search/photo', 'catalogue.products'],
  ['/api/ads', 'ads'],
  ['/api/visualiser', 'rooms'],
  ['/account/boards', 'boards'],
  ['/account/rentals', 'rentals'],
  ['/account/addresses/*/site', 'logistics'],
  // Links: a project's materials and their orders (editions.md §5 L11, E-D10).
  ['/account/projects/*/materials', 'link.projectMaterials'],
  ['/account/materials-orders', 'link.projectMaterials'],
];

/** The part a path belongs to, or null for a shared page. */
export const partOfPath = (path: string): EditionPart | null => tablePart(PATH_PARTS, path);

/** Whether a page is part of this edition: shared pages always are. */
export const pathOn = (view: EditionView, path: string): boolean =>
  tablePathOn(PATH_PARTS, view, path);

/** Where "Your account" lands: the projects, or the orders where Projects is off. */
export const accountHome = (view: EditionView): string =>
  view.parts.projects ? '/account/projects' : '/account/orders';
