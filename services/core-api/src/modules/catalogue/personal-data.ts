// Catalogue's part in a person's data rights (docs/design/data-rights.md §6; buyer-extras.md DL11).
// The catalogue itself is the platform's; the one thing here that is a person's is what they asked
// Ops to add: a missing-product request, in their own words.
// Export: their requests (name, brand, category, description, link) and Ops' answer, never who
// answered; and the package prices they asked for themselves (package, city, quantity, total).
// Erasure: delete. A request is used only by the person and by Ops to answer it; a product added
// for one stays, and the audit rows carry ids and states only. A package quote is kept: it is
// insert-only, a contract may rest on it, and it names the person only by id. Blocks nothing.
import { safeRows, type PersonalRecords } from '@platform/contracts/data-rights';
import type { Db } from '@platform/outbox';
import { and, asc, eq } from 'drizzle-orm';
import type { PersonalDataPart } from '../privacy';
import { cataloguePackageQuotes, catalogueProductRequests } from './schema';

export function cataloguePersonalData(deps: { db: Db }): PersonalDataPart {
  const { db } = deps;
  const theirs = (userId: string) => eq(catalogueProductRequests.customerId, userId);
  return {
    name: 'core-api.catalogue',

    async export(userId): Promise<PersonalRecords> {
      const requests = await db
        .select({
          id: catalogueProductRequests.id,
          name: catalogueProductRequests.name,
          brand: catalogueProductRequests.brand,
          categoryId: catalogueProductRequests.categoryId,
          description: catalogueProductRequests.description,
          link: catalogueProductRequests.link,
          status: catalogueProductRequests.status,
          productId: catalogueProductRequests.productId,
          decisionNote: catalogueProductRequests.decisionNote,
          decidedAt: catalogueProductRequests.decidedAt,
          createdAt: catalogueProductRequests.createdAt,
        })
        .from(catalogueProductRequests)
        .where(theirs(userId))
        .orderBy(asc(catalogueProductRequests.createdAt), asc(catalogueProductRequests.id));
      const quotes = await db
        .select({
          id: cataloguePackageQuotes.id,
          packageId: cataloguePackageQuotes.packageId,
          packageVersion: cataloguePackageQuotes.packageVersion,
          city: cataloguePackageQuotes.city,
          quantity: cataloguePackageQuotes.quantity,
          totalPaise: cataloguePackageQuotes.totalPaise,
          validUntil: cataloguePackageQuotes.validUntil,
          createdAt: cataloguePackageQuotes.createdAt,
        })
        .from(cataloguePackageQuotes)
        .where(
          and(
            eq(cataloguePackageQuotes.subjectKind, 'user'),
            eq(cataloguePackageQuotes.subjectRef, userId),
          ),
        )
        .orderBy(asc(cataloguePackageQuotes.createdAt), asc(cataloguePackageQuotes.id));
      return { productRequests: safeRows(requests), packageQuotes: safeRows(quotes) };
    },

    blockers: async () => [],

    async erase(userId) {
      const deleted = await db
        .delete(catalogueProductRequests)
        .where(theirs(userId))
        .returning({ id: catalogueProductRequests.id });
      return { deleted: { productRequests: deleted.length }, detached: {}, held: [] };
    },
  };
}
