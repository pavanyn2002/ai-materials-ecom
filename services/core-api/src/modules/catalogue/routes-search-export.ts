// The search indexer's read of the catalogue (docs/design/search.md §4): findable products as
// search documents, by id or a page. For the search service's client only (`catalogue:export`).
import { AppError } from '@platform/kernel';
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import { CategoryId, ProductId } from './dto';
import type { CatalogueService } from './service';
import { EXPORT_LIMIT } from './search-export';

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
/** Comma-separated product ids, at most EXPORT_LIMIT. */
const Ids = z
  .string()
  .regex(new RegExp(`^prd_${ULID}(,prd_${ULID})*$`), 'comma-separated product ids')
  .refine((ids) => ids.split(',').length <= EXPORT_LIMIT, `at most ${EXPORT_LIMIT} ids`);

const FacetValue = z.union([z.string(), z.number(), z.boolean()]);

const SearchDocument = z.object({
  id: z.string(),
  slug: z.string(),
  version: z.number().int(),
  title: z.string(),
  brand: z.string(),
  description: z.string(),
  category: z.object({ id: z.string(), slug: z.string(), name: z.string() }),
  /** Root first. */
  categoryPath: z.array(z.string()),
  categoryNames: z.array(z.string()),
  facets: z.record(z.string(), z.array(FacetValue)),
  skus: z.array(z.string()),
  image: z
    .object({
      id: z.string(),
      url: z.string(),
      thumb: z.string().nullable(),
      medium: z.string().nullable(),
    })
    .nullable(),
  publishedAt: z.iso.datetime().nullable(),
});

export function registerCatalogueSearchExportRoutes(
  app: ZodApp,
  catalogue: CatalogueService,
): void {
  app.get(
    '/internal/catalogue/search-documents',
    {
      config: { auth: { permission: 'catalogue:export', kinds: ['service'] } },
      schema: {
        operationId: 'exportSearchDocuments',
        tags: ['internal'],
        querystring: z.object({
          /** These products: documents for the findable ones, `gone` for the rest. */
          ids: Ids.optional(),
          /** Otherwise a page of findable products in id order, after this id. */
          after: ProductId.optional(),
          limit: z.coerce.number().int().min(1).max(EXPORT_LIMIT).default(EXPORT_LIMIT),
          /** Only products at or below this category (a category event re-reads them). */
          categoryId: CategoryId.optional(),
        }),
        response: {
          200: z.object({
            documents: z.array(SearchDocument),
            gone: z.array(z.object({ id: z.string(), version: z.number().int().nullable() })),
            next: z.string().nullable(),
          }),
        },
      },
    },
    async (request) => {
      const { ids, after, limit, categoryId } = request.query;
      if (ids === undefined) {
        return catalogue.searchExport.page({
          limit,
          ...(after ? { after } : {}),
          ...(categoryId ? { categoryId } : {}),
        });
      }
      if (after !== undefined || categoryId !== undefined) {
        throw new AppError('BAD_REQUEST', 400, 'Ask by ids or by page, not both.');
      }
      return catalogue.searchExport.byIds(ids.split(','));
    },
  );
}
