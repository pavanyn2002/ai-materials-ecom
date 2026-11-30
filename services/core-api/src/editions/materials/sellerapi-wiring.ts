// The seller API, webhooks and Tally (docs/design/seller-api.md). Wired by the composition root
// (app.ts, R3-41); moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { createSellerApi, registerSellerApi } from '../../modules/sellerapi';
import { sellerApiPorts } from './sellerapi-ports';
import type { Wiring } from '../../module-bag';

/** What sellerApiCore adds to the module bag. */
export interface SellerApiCoreModules {
  sellerApi: ReturnType<typeof createSellerApi>;
}

export function sellerApiCore({ deps, m }: Wiring): SellerApiCoreModules {
  // The seller API, webhooks and Tally (docs/design/seller-api.md §6): Commerce's offers and
  // orders, the counter's bills and Payments' statement.
  const sellerApi = createSellerApi({
    db: deps.db,
    clock: deps.clock,
    dataKey: deps.crm.dataKey,
    ports: sellerApiPorts({
      db: deps.db,
      commerce: m.commerce,
      commercePorts: m.commerceDeps.ports,
      catalogue: m.catalogue,
      money: deps.money,
    }),
    transport: deps.webhooks?.transport,
    insecureHosts: deps.webhooks?.insecureHosts,
    random: deps.webhooks?.random,
    requestsPerMinute: deps.webhooks?.requestsPerMinute,
  });
  return {
    sellerApi,
  };
}

export function sellerApiRoutes(app: ZodApp, { m }: Wiring): void {
  // The seller API, webhooks and Tally (docs/design/seller-api.md §4, R2-51).
  registerSellerApi(app, m.sellerApi);
}
