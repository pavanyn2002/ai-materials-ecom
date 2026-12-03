// What `pnpm load:setup` (scripts/load-setup.ts) hands each product's fixtures and gets back
// (docs/design/editions.md §7, §8): the products' parts live in `scripts/editions/`, so a product's
// tree cuts the other product's load scripts and keeps this kit.
import type { createCoreApiClient } from '../packages/contracts/src/clients/core-api/index';
import type { createIdentityClient } from '../packages/contracts/src/clients/identity/index';

export type CoreApi = ReturnType<typeof createCoreApiClient>;
export type Identity = ReturnType<typeof createIdentityClient>;

/** A day in India's calendar, `days` from today. */
export const dayFromToday = (days: number) =>
  new Date(Date.now() + 330 * 60_000 + days * 86_400_000).toISOString().slice(0, 10);

/** The services, sessions and smoke run's ids every product's fixtures start from. */
export interface LoadContext {
  identity: (token?: string) => Identity;
  coreApi: (token: string) => CoreApi;
  /** A cached session for `email` (signed in once by the code Identity mails). */
  session: (email: string) => Promise<string>;
  staff: CoreApi;
  customers: CoreApi[];
  vendorToken: string;
  vendorOrgId: string;
  sellerOrgId: string;
  payments: string;
  mockSecret: string;
  search: string;
  web: string;
  /** Where the photo for search by photo is written. */
  photoPath: string;
  categorySlugs: string[];
  /** Whether Projects is part of the edition (R3's multi-city traffic reads its packages). */
  projects: boolean;
}

/** One product's fixtures, merged into `.local/load/fixtures.json`, and a line saying what they are. */
export interface LoadPart {
  fixtures: Record<string, unknown>;
  /** Its part of FG-30's fixtures (`product` in the file, scripts/load/product.js). */
  product: Record<string, unknown>;
  summary: string;
}
