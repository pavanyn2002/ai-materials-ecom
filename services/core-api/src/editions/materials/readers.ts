// Materials' readers for the shared wirings (src/editions/readers.ts): each built from the code
// beside it that reads Materials' modules.
import type { Wiring } from '../../module-bag';
import type { MaterialsReaders } from '../readers';
import { materialsFinancing } from './financing-ports';
import { materialsGrowth } from './growth-ports';
import { materialsCatalogue, materialsMedia, materialsPricing } from './shared-ports';
import { sellerHubPorts } from './seller-hub-ports';
import { materialsTakedowns } from './takedown-ports';
import { materialsReviews } from './review-ports';
import { materialsPlaces } from './place-ports';
import { materialsApprovals } from './approval-ports';
import { previewCommerceEffects } from './preview-money-commerce';
import { unavailableOrderInvoices } from '../../modules/commerce';
import { materialsAftersales } from './aftersales-ports';

export function materialsReaders(w: Wiring): MaterialsReaders {
  return {
    financing: materialsFinancing(w),
    growth: materialsGrowth(w),
    catalogue: materialsCatalogue(w),
    media: materialsMedia(w),
    pricing: materialsPricing(w),
    takedowns: materialsTakedowns(w),
    reviews: materialsReviews(w.deps.db),
    places: materialsPlaces(w.deps.db),
    approvals: materialsApprovals({ ads: () => w.m.ads, commerce: () => w.m.commerce }),
    previews: { moneyEffects: previewCommerceEffects },
    aftersales: materialsAftersales({
      db: w.deps.db,
      media: w.m.media,
      invoices: w.deps.orderInvoices ?? unavailableOrderInvoices(),
      returns: () => w.m.commerce.returns,
    }),
    network: {
      tradeSpend: (orgId, since) => w.m.commerce.checkouts.tradeSpend(orgId, since),
      releasedTradeSpend: (orgId, since) => w.m.commerce.checkouts.releasedTradeSpend(orgId, since),
      sellerHub: sellerHubPorts({
        db: w.deps.db,
        clock: w.deps.clock,
        settings: w.deps.settings,
        catalogue: w.m.catalogue,
        commerce: w.m.commerce,
        pricing: w.m.pricing,
        media: w.m.media,
      }),
    },
  };
}
