// What the POS reads and asks of other modules (docs/design/seller-pos.md §6): Commerce's
// locations, offers and stock, Catalogue's variant facts, Pricing's GST rates and Network's tax
// facts (through Commerce's port). Wired in app.ts, so the pos module imports no internals.
import type { CatalogueService } from '../../modules/catalogue';
import { describeLine, onSale, type Commerce, type CommercePorts } from '../../modules/commerce';
import { gstStates, type PricingService } from '../../modules/pricing';
import type { SettingsReader } from '../../modules/settings';
import type { PosItem, PosPorts } from '../../modules/pos';

export function posPorts(deps: {
  commerce: Commerce;
  commercePorts: CommercePorts;
  catalogue: CatalogueService;
  pricing: PricingService;
  settings: SettingsReader;
}): PosPorts {
  const { commerce, commercePorts, catalogue, pricing, settings } = deps;
  const rateOf = async (hsn: string, at: Date) => (await pricing.hsnRate(hsn, at))?.rateBps;

  return {
    async location(sellerOrgId, locationId) {
      const found = (await commerce.locations.byIds([locationId])).get(locationId);
      if (!found || found.sellerOrgId !== sellerOrgId) return undefined;
      return {
        id: found.id,
        sellerOrgId: found.sellerOrgId,
        code: found.code,
        name: found.name,
        line1: found.line1,
        line2: found.line2,
        city: found.city,
        pincode: found.pincode,
        stateCode: found.stateCode,
        status: found.status,
      };
    },

    async items(sellerOrgId, locationId, at) {
      const offers = await commerce.offers.list({ sellerOrgId, locationId });
      const facts = new Map(
        (await catalogue.variantFacts([...new Set(offers.map((o) => o.variantId))])).map((v) => [
          v.id,
          v,
        ]),
      );
      const rates = new Map<string, number | undefined>();
      for (const hsn of new Set([...facts.values()].map((v) => v.hsn)))
        rates.set(hsn, await rateOf(hsn, at));
      // R3-16: the counter does not charge levies besides GST yet, so an item one falls on is not
      // sold there (and a bill with it is refused, bills.ts). None in force: every item as before.
      const levied = new Set<string>();
      for (const key of new Set(
        offers.flatMap((o) => {
          const v = facts.get(o.variantId);
          return v ? [`${v.hsn}|${o.unit}`] : [];
        }),
      )) {
        const [hsn = '', unit = ''] = key.split('|');
        const charges = await pricing.levyCharges('goods', hsn, unit, at);
        if (charges === undefined || charges.length > 0) levied.add(key);
      }
      return offers.flatMap((offer): PosItem[] => {
        const v = facts.get(offer.variantId);
        if (!v) return [];
        return [
          {
            offerId: offer.id,
            locationId,
            variantId: v.id,
            sku: v.sku,
            gtin: v.gtin ?? null,
            title: v.title,
            description: describeLine(v.title, v.sku, v.attributes),
            hsn: v.hsn,
            unit: offer.unit,
            pricePaise: offer.pricePaise,
            mrpPaise: offer.mrpPaise ?? v.mrpPaise ?? null,
            gstRateBps: rates.get(v.hsn) ?? null,
            onSale: onSale(offer) && !levied.has(`${v.hsn}|${offer.unit}`),
            stockTracked: offer.stockTracked,
            available: offer.stockTracked ? offer.stockOnHand - offer.stockReserved : null,
          },
        ];
      });
    },

    gstRateBps: rateOf,
    levyCharges: (hsn, uqc, at) => pricing.levyCharges('goods', hsn, uqc, at),

    async seller(orgId) {
      const seller = await commercePorts.seller(orgId);
      if (!seller || seller.kind !== 'seller' || !seller.gstin) return undefined;
      return {
        legalName: seller.legalName,
        gstin: seller.gstin,
        gstStateCode: seller.gstStateCode,
        registeredAddress: seller.registeredAddress,
      };
    },

    gstStateCode: (stateCode) => gstStates(settings).gstCode(stateCode),

    stock: {
      sell: async (tx, line, actor) => {
        const { shortBy } = await commerce.stock.counterSaleIn(tx, line, actor);
        return { shortBy };
      },
      restock: (tx, line, actor) => commerce.stock.counterReturnIn(tx, line, actor),
    },

    // offers.md §3.1: the counter's runs, beside the API's, Tally's and the file's.
    syncs: {
      record: (sellerOrgId, failure) => commerce.stockSyncs.record(sellerOrgId, 'pos', failure),
    },
  };
}
