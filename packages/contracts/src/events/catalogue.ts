// Catalogue events (core-api catalogue module, docs/design/catalogue.md §5). Ids only: the search
// indexer (R1-06) re-reads the product and drops a message older than the version it holds.
import { z } from 'zod';
import { defineEvent } from './define-event';

/** Any product write or transition. */
export const CatalogueProductChangedV1 = defineEvent(
  'catalogue.product.changed.v1',
  z.object({
    productId: z.string().startsWith('prd_'),
    categoryId: z.string().startsWith('cat_'),
    status: z.enum(['draft', 'active', 'archived']),
    version: z.number().int().positive(),
  }),
);

/** Any category write: name, schema, compliance or status. */
export const CatalogueCategoryChangedV1 = defineEvent(
  'catalogue.category.changed.v1',
  z.object({
    categoryId: z.string().startsWith('cat_'),
    status: z.enum(['active', 'archived']),
  }),
);
