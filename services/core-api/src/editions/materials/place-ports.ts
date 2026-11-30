// Where Materials' work is (cities.md C7; src/cities-wiring.ts guards Ops' routes by it): orders,
// checkouts, RFQs and shipments. A shipment is where the order it carries is; a return's pickup and
// its replacement are where the returned order is.
import type { Db } from '@platform/outbox';
import { commercePlaces } from '../../modules/commerce';
import { shipmentPlaces } from '../../modules/logistics';
import type { MaterialsReaders } from '../readers';

export function materialsPlaces(db: Db): MaterialsReaders['places'] {
  const commerce = commercePlaces(db);
  const logistics = shipmentPlaces(db);
  return {
    order: commerce.order,
    checkout: commerce.checkout,
    rfq: commerce.rfq,
    async shipment(id) {
      const found = await logistics.shipment(id);
      if (!found) return null;
      const carried =
        found.referenceKind === 'seller_order_return' ||
        found.referenceKind === 'seller_order_replacement'
          ? await commerce.returned(found.referenceId)
          : await commerce.order(found.referenceId);
      return carried ?? { city: '', pincode: found.sitePincode };
    },
  };
}
