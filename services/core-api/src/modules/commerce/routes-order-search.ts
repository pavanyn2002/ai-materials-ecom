// A business's order search over HTTP (docs/design/purchasing.md §9.3). Its members read it
// (`org:purchases:read`). Organisation-scoped: the organisation in the path is the session's
// active organisation or the request is refused (403), so no query parameter names a business
// and another business's order, purchase order, site or supplier is never reached. Read only.
import { IsoDate, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { Id, When } from './dto';
import {
  ORDER_HOLD_REASONS,
  ORDER_SEARCH_MAX_PAGE,
  ORDER_SEARCH_PAGE,
  type OrderSearch,
  type OrderSearchRow,
} from './order-search';
import { ORDER_STATUSES } from './rules';

const READ = {
  auth: { permission: 'org:purchases:read', kinds: ['user'], orgScoped: true },
} as const;
const tags = ['purchase-orders'];
const DAY_MS = 86_400_000;

const OrgParams = z.object({ orgId: Id('org') });

const SearchQuery = z.strictObject({
  /** The business's site (procurement context). */
  siteId: Id('pcx').optional(),
  /** One status or several, comma-separated. */
  status: z
    .string()
    .max(200)
    .transform((s) => [...new Set(s.split(',').filter(Boolean))])
    .pipe(z.array(z.enum(ORDER_STATUSES)).min(1).max(ORDER_STATUSES.length))
    .optional(),
  /** When it was placed (days in India's time), both inclusive. */
  createdFrom: IsoDate.optional(),
  createdTo: IsoDate.optional(),
  /** The delivery date expected: the supplier's promise, else the date wanted. Both inclusive. */
  expectedFrom: IsoDate.optional(),
  expectedTo: IsoDate.optional(),
  supplierOrgId: Id('org').optional(),
  categoryId: z.string().trim().min(1).max(60).optional(),
  variantId: Id('var').optional(),
  /** Part of a line's description or SKU. */
  material: z.string().trim().min(2).max(100).optional(),
  /** Part of the purchase order's number, or an order's id exactly. */
  q: z.string().trim().min(2).max(60).optional(),
  cursor: z.string().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(ORDER_SEARCH_MAX_PAGE).default(ORDER_SEARCH_PAGE),
});

export const OrderSearchRowDto = z.object({
  orderId: z.string(),
  checkoutId: z.string(),
  /** Null for an order with no purchase order; the number null until the order is paid. */
  purchaseOrderId: z.string().nullable(),
  purchaseOrderNumber: z.string().nullable(),
  site: z.object({ id: z.string(), name: z.string() }).nullable(),
  supplier: z.object({ orgId: z.string(), legalName: z.string().nullable() }),
  status: z.enum(ORDER_STATUSES),
  lineCount: z.number().int(),
  /** The goods and the freight with GST (paise). */
  totalPaise: z.string(),
  createdAt: When,
  wantedBy: IsoDate.nullable(),
  promisedDate: IsoDate.nullable(),
  dispatchedAt: When.nullable(),
  deliveredAt: When.nullable(),
  /** Why the supplier's payout is held, with the invoice match's blocking findings; null when not. */
  hold: z.object({ reason: z.enum(ORDER_HOLD_REASONS), findings: z.array(z.string()) }).nullable(),
});

const rowOut = (row: OrderSearchRow): z.infer<typeof OrderSearchRowDto> => ({
  ...row,
  totalPaise: String(row.totalPaise),
  createdAt: row.createdAt.toISOString(),
  dispatchedAt: row.dispatchedAt?.toISOString() ?? null,
  deliveredAt: row.deliveredAt?.toISOString() ?? null,
});

/** The start of a day in India's time. */
const dayStart = (day: string) => new Date(`${day}T00:00:00+05:30`);

/** Days a filter may name: a year outside them is no order's, and no timestamp's either. */
const FIRST_DAY = '2000-01-01';
const LAST_DAY = '2999-12-31';
const dayInvalid = (day: string) =>
  new AppError('DATE_INVALID', 422, `${day} is not a day between ${FIRST_DAY} and ${LAST_DAY}.`);

const rangeInvalid = (field: string) =>
  new AppError('DATE_INVALID', 422, `${field}From is after ${field}To.`);

export function registerOrderSearchRoutes(app: ZodApp, deps: { orderSearch: OrderSearch }): void {
  app.get(
    '/v1/orgs/:orgId/orders/search',
    {
      config: READ,
      schema: {
        operationId: 'searchOrders',
        tags,
        params: OrgParams,
        /**
         * The business's orders, the latest placed first, a page at a time: `next` is the cursor
         * of the page after, null on the last. 400 `CURSOR_INVALID`; 422 `DATE_INVALID`.
         */
        querystring: SearchQuery,
        response: {
          200: z.object({ orders: z.array(OrderSearchRowDto), next: z.string().nullable() }),
        },
      },
    },
    async (request) => {
      const { status, createdFrom, createdTo, expectedFrom, expectedTo, ...rest } = request.query;
      for (const day of [createdFrom, createdTo, expectedFrom, expectedTo]) {
        if (day && (day < FIRST_DAY || day > LAST_DAY)) throw dayInvalid(day);
      }
      if (createdFrom && createdTo && createdFrom > createdTo) throw rangeInvalid('created');
      if (expectedFrom && expectedTo && expectedFrom > expectedTo) throw rangeInvalid('expected');
      const found = await deps.orderSearch.search(request.params.orgId, {
        ...rest,
        statuses: status,
        createdFrom: createdFrom ? dayStart(createdFrom) : undefined,
        createdBefore: createdTo ? new Date(dayStart(createdTo).getTime() + DAY_MS) : undefined,
        expectedFrom,
        expectedTo,
      });
      return { orders: found.orders.map(rowOut), next: found.next };
    },
  );
}
