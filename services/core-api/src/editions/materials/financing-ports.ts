// Materials' side of financing (trade-credit.md, lender-financing.md; src/financing-wiring.ts puts
// the sides together): a trade buyer's paid checkouts, and a supplier's orders for discounting.
import type { Wiring } from '../../module-bag';
import type { MaterialsLinks } from '../links';
import { invoiceReceivablesPort } from './invoice-receivables';

export function materialsFinancing({ deps, m }: Wiring): MaterialsLinks['financing'] {
  return {
    // Commerce's paid checkouts bought for the business: the history its owner shares (TC1).
    tradeHistory: async (orgId, since) => ({
      purchasesPaise: await m.commerce.checkouts.tradeSpend(orgId, since),
      completedPaise: await m.commerce.checkouts.releasedTradeSpend(orgId, since),
    }),
    invoiceReceivables: invoiceReceivablesPort({ db: deps.db, network: m.network }),
  };
}
