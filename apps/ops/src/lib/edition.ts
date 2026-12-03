// The edition in Ops (docs/design/editions.md §4.4, FE-03): which product this deployment is, read
// from core-api's public settings (`platform`), Combined whenever it cannot be read, so a failed
// read never hides a module (E4). A page of a module the edition leaves out is not found: the
// proxy checks each request against the table below, built from the modules' parts.
import {
  createEditionHolder,
  pathOn,
  readEdition,
  type EditionView,
  type PathParts,
} from '@platform/kernel';
import { MODULES } from '../modules';

export { readEdition as editionOf } from '@platform/kernel';

/**
 * The edition held for code that cannot wait (the proxy, the catalogue's tabs): read again in the
 * background once a minute, Combined until core-api first answers.
 */
export const heldEdition = createEditionHolder(() => readEdition(process.env.CORE_API_URL));

/**
 * Ops' pages by path prefix and their part: each module's own pages, and the pages inside a
 * module that belong elsewhere (editions-map.md web/Ops §1b). `null` keeps a page shared.
 */
export const OPS_PATH_PARTS: PathParts = [
  ...MODULES.flatMap((m) => (m.part ? [[m.href, m.part] as const] : [])),
  ['/commerce', 'commerce'],
  ['/marketplace/rentals', 'rentals'],
  // A project's materials list (editions.md §5 L11).
  ['/projects/*/materials', 'link.projectMaterials'],
  // Fixed-price work packages sit under the Catalogue's tabs (catalogue/tabs.tsx).
  ['/catalogue/packages', 'catalogue.services'],
  // The style quiz is shared (E-D6), though its pages sit under the Catalogue.
  ['/catalogue/style-images', null],
  ['/catalogue/style-terms', null],
  ['/queues/network/*/labour', 'labour'],
  ['/queues/network/brand-letters', 'commerce'],
  ['/queues/network/brands', 'commerce'],
  ['/queues/network/categories', 'commerce'],
  // The routes behind module pages, outside the modules' own paths: field mode's reports and the
  // dispatch board's candidates (field-mode.md, quick-jobs.md §5) are Projects'.
  ['/api/field', 'projects'],
  ['/api/quick-jobs', 'projects'],
];

/** Whether an Ops page is part of this edition: shared pages always are. */
export const opsPathOn = (view: EditionView, path: string): boolean =>
  pathOn(OPS_PATH_PARTS, view, path);
