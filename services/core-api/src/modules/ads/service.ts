// Sponsored placement's parts wired together (docs/design/sponsored-placement.md): campaigns and
// their live bids, clicks within budgets, and the monthly statements Payments invoices.
import type { Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Db } from '@platform/outbox';
import type { ApprovalGate } from '../customise';
import { shippedSettings, type SettingsReader } from '../settings';
import { createCampaigns, type AdsPorts } from './campaigns';
import { createClicks } from './clicks';
import { createStatements, type AdBuyer, type AdInvoiceGateway } from './statements';

export interface AdsDeps {
  db: Db;
  clock: Clock;
  ports: AdsPorts;
  /** `ADS_CLICK_KEY`, shared with Search; unset: no click is taken (ads off). */
  clickKey?: string | undefined;
  /** Payments' ad invoices; unset: statements wait. */
  invoices?: AdInvoiceGateway | undefined;
  /** A seller's registration for its ad invoice (R3-18: e-invoicing needs it); Network's. */
  buyers?: ((sellerOrgId: string) => Promise<AdBuyer | null>) | undefined;
  logger?: Logger | false | undefined;
  /** The register (D32's least bid, budgets, offers); unset (tools, tests): the shipped defaults. */
  settings?: SettingsReader | undefined;
  /** Approval policies (adaptability.md §6.2); none gate a campaign when not given. */
  approvals?: ApprovalGate | undefined;
}

export function createAds(deps: AdsDeps) {
  const { db, clock } = deps;
  return {
    campaigns: createCampaigns({
      db,
      clock,
      ports: deps.ports,
      settings: deps.settings ?? shippedSettings,
      approvals: deps.approvals,
    }),
    clicks: createClicks({ db, clock, clickKey: deps.clickKey }),
    statements: createStatements({
      db,
      clock,
      invoices: deps.invoices,
      buyers: deps.buyers,
      logger: deps.logger,
    }),
  };
}

export type Ads = ReturnType<typeof createAds>;
