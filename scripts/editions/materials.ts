// Materials' parts of the shared scripts (docs/design/editions.md §7, §8): the smoke's seller,
// materials and marketplace steps, the shop's catalogue Wave 1's materials orders buy from, and the
// shop's load fixtures (R2, R3 and procurement). A Projects tree cuts this file and the scripts it
// names, and `./index.ts` reads `./materials-off` instead.
import { prepareProcurement } from '../load-product-procurement';
import { prepareR2 } from '../load-r2';
import { prepareR3 } from '../load-r3';
import type { LoadContext, LoadPart } from '../load-kit';

export { smokeMarketplace } from '../smoke-marketplace';
export { anchorSeller, catalogue, smokeMaterials } from '../smoke-materials';

/** The shop's load fixtures: R2's and R3's hot paths, and a trade business buying for its site. */
export async function shopLoad(ctx: LoadContext): Promise<LoadPart> {
  const sellerToken = await ctx.session('seller@example.com');
  const seller = ctx.coreApi(sellerToken);
  // R2's hot paths (R2-70, scripts/load/r2.js): promotions, carts, POS tablets and a photo.
  const r2 = await prepareR2({
    search: ctx.search,
    staff: ctx.staff,
    seller,
    sellerToken,
    sellerOrgId: ctx.sellerOrgId,
    customers: ctx.customers,
    photoPath: ctx.photoPath,
  });
  // R3's hot paths (R3-11, scripts/load/r3.js): sponsored search and clicks, multi-city traffic.
  const r3 = await prepareR3({
    web: ctx.web,
    search: ctx.search,
    staff: ctx.staff,
    seller,
    sellerToken,
    sellerOrgId: ctx.sellerOrgId,
    offerId: r2.cart.offerId,
    locationId: r2.pos.locationId,
    categorySlugs: ctx.categorySlugs,
    packages: ctx.projects,
  });
  // Procurement (FG-30, scripts/load/product.js): a trade business buying for its site.
  const procurement = await prepareProcurement({
    identity: ctx.identity,
    coreApi: ctx.coreApi,
    session: ctx.session,
    staff: ctx.staff,
    sellerToken,
    sellerOrgId: ctx.sellerOrgId,
    tiles: r2.cart,
    payments: ctx.payments,
    mockSecret: ctx.mockSecret,
  });
  return {
    fixtures: { r2, r3 },
    product: { procurement },
    summary:
      `R2: ${r2.pos.devices.length} POS tablets, coupon ${r2.coupon}; ` +
      `R3: ads on "${r3.keyword}" and "${r3.probeKeyword}", ${r3.cities.length} cities; ` +
      `business ${procurement.orgId} with ${procurement.purchaserTokens.length} purchasers, ` +
      `purchase order ${procurement.purchaseOrderId}`,
  };
}
