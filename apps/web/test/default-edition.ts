// The edition the tests render with: the fallback view, which is Combined here and the product in
// a product's tree (the cut rewrites DEFAULT_EDITION). Tests of the frame, the proxy and the pages
// take their example pages from it, so a product's tree runs them on its own pages.
import { accountHome, COMBINED, pathOn } from '../src/lib/edition';

/** Whether the default edition serves a page (shared pages always). */
export const served = (path: string): boolean => pathOn(COMBINED, path);

/** A page of the default edition with its own link in the frame: the services, else the shop. */
export const FRAME_PAGE = served('/services')
  ? ({ path: '/services', key: 'navServices' } as const)
  : ({ path: '/products', key: 'navMaterials' } as const);

/** Where "Your account" lands in the default edition. */
export const ACCOUNT_HOME = accountHome(COMBINED);
