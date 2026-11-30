// Missing-product requests (docs/design/buyer-extras.md DL11; FG-13): a signed-in person asks
// Ops to add a product; Ops answer it once, added (naming the product) or declined (with a note).
// The person's words are never logged nor put in an audit row: rows carry ids and states.
import { AppError, newId } from '@platform/kernel';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import {
  cleanText,
  PRODUCT_REQUEST,
  safeLink,
  type ProductRequestDecision,
} from './product-request-rules';
import { catalogueProductRequests, catalogueProducts, type ProductRequestStatus } from './schema';
import { PRODUCT_REQUESTS_OPEN } from './settings';
import { notFound, type Actor, type Store } from './store';

export type ProductRequest = typeof catalogueProductRequests.$inferSelect;

export interface ProductRequestInput {
  name: string;
  brand?: string | null | undefined;
  categoryId?: string | null | undefined;
  description?: string | null | undefined;
  link?: string | null | undefined;
}

const audited = (id: string) => ({ type: 'catalogue_product_request', id });

export function createProductRequests(store: Store, settings: SettingsReader | undefined) {
  const { db, clock } = store;
  const maxOpen = () => settings?.at(PRODUCT_REQUESTS_OPEN) ?? PRODUCT_REQUESTS_OPEN.default;

  return {
    /** The person's own requests, newest first, with the added product's page. */
    async mine(customerId: string) {
      return db
        .select({ request: catalogueProductRequests, productSlug: catalogueProducts.slug })
        .from(catalogueProductRequests)
        .leftJoin(catalogueProducts, eq(catalogueProducts.id, catalogueProductRequests.productId))
        .where(eq(catalogueProductRequests.customerId, customerId))
        .orderBy(desc(catalogueProductRequests.createdAt), desc(catalogueProductRequests.id))
        .limit(100);
    },

    /** DL11: a person asks; at most `max_open` open at once. */
    async ask(customerId: string, input: ProductRequestInput, actor: Actor) {
      const link = safeLink(input.link);
      if (link === 'invalid') {
        throw new AppError('LINK_INVALID', 422, 'Give an https link, or none.');
      }
      const categoryId = input.categoryId ?? null;
      if (categoryId) {
        const tree = await store.tree();
        const category = tree.byId.get(categoryId);
        if (!category || category.status !== 'active' || tree.childrenOf(categoryId).length > 0) {
          throw new AppError('CATEGORY_NOT_FOUND', 422, 'Choose a category from the list.');
        }
      }
      return db.transaction(async (tx) => {
        // One writer a person at a time, so the limit holds.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`catalogue.product_request:${customerId}`}))`,
        );
        const [{ open } = { open: 0 }] = await tx
          .select({ open: sql<number>`count(*)::int` })
          .from(catalogueProductRequests)
          .where(
            and(
              eq(catalogueProductRequests.customerId, customerId),
              eq(catalogueProductRequests.status, 'open'),
            ),
          );
        if (open >= maxOpen()) {
          throw new AppError(
            'REQUEST_LIMIT',
            409,
            'You have as many requests waiting as allowed; we answer them soon.',
          );
        }
        const [row] = await tx
          .insert(catalogueProductRequests)
          .values({
            id: newId('mpq'),
            customerId,
            name: cleanText(input.name)!,
            brand: cleanText(input.brand),
            categoryId,
            description: input.description?.trim() || null,
            link,
            status: 'open',
            createdAt: clock.now(),
          })
          .returning();
        await store.audit(tx, actor, 'catalogue.product_request.asked', audited(row!.id), {
          categoryId,
        });
        return row!;
      });
    },

    /** Ops' queue: by status (open by default), oldest first. */
    queue: (status: ProductRequestStatus | undefined) =>
      db
        .select({ request: catalogueProductRequests, productSlug: catalogueProducts.slug })
        .from(catalogueProductRequests)
        .leftJoin(catalogueProducts, eq(catalogueProducts.id, catalogueProductRequests.productId))
        .where(eq(catalogueProductRequests.status, status ?? 'open'))
        .orderBy(asc(catalogueProductRequests.createdAt), asc(catalogueProductRequests.id))
        .limit(200),

    /** DL11: Ops answer once. */
    async decide(
      requestId: string,
      input:
        | { decision: Extract<ProductRequestDecision, 'added'>; productId: string }
        | { decision: Extract<ProductRequestDecision, 'declined'>; note: string },
      actor: Actor,
    ) {
      return db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(catalogueProductRequests)
          .where(eq(catalogueProductRequests.id, requestId))
          .for('update');
        if (!current) throw notFound('request');
        if (current.status !== 'open') {
          throw new AppError('REQUEST_ANSWERED', 409, 'This request is already answered.');
        }
        PRODUCT_REQUEST.assert(current.status, input.decision);
        if (input.decision === 'added') {
          const [product] = await tx
            .select({ id: catalogueProducts.id })
            .from(catalogueProducts)
            .where(eq(catalogueProducts.id, input.productId));
          if (!product) throw new AppError('PRODUCT_NOT_FOUND', 422, 'No such product.');
        }
        const [row] = await tx
          .update(catalogueProductRequests)
          .set({
            status: input.decision,
            productId: input.decision === 'added' ? input.productId : null,
            decisionNote: input.decision === 'declined' ? input.note : null,
            decidedBy: actor.userId,
            decidedAt: clock.now(),
          })
          .where(eq(catalogueProductRequests.id, requestId))
          .returning();
        await store.audit(tx, actor, 'catalogue.product_request.decided', audited(requestId), {
          to: input.decision,
          ...(input.decision === 'added' ? { productId: input.productId } : {}),
        });
        return row!;
      });
    },
  };
}

export type ProductRequests = ReturnType<typeof createProductRequests>;
