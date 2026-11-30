// How a consignment's freight is shown once explained (docs/design/supplier-fulfilment.md F2,
// F3): on the cart before payment, and on the buyer's order as it was frozen.
import { Paise } from '@platform/http';
import { z } from 'zod';
import { VEHICLE_CLASSES } from '../logistics';
import { DELIVERY_MODES } from './checkout-rules';
import { UNLOADING_STATES, type FrozenFreight } from './fulfilment-rules';
import { VehicleCheckDto } from './handover-dto';

export const FreightExplainedDto = z.object({
  deliveryMode: z.enum(DELIVERY_MODES),
  /** The carriage before GST. */
  carriagePaise: Paise,
  /** Unloading before GST; 0 unless `unloading` is `included`. */
  unloadingPaise: Paise,
  gstRateBps: z.number().int(),
  /** GST on both. */
  gstPaise: Paise,
  totalPaise: Paise,
  /** Whether unloading is in the freight, and if not, why. */
  unloading: z.enum(UNLOADING_STATES),
  weightGrams: z.number().nullable(),
  /** The storeys the goods are carried by hand, when unloading is included. */
  floorsCarried: z.number().int(),
  vehicleClass: z.enum(VEHICLE_CLASSES).nullable(),
  /** Whether that vehicle reaches the site; null when the site has not said. */
  vehicleFits: z.boolean().nullable(),
  /** handover.md V7 (TD-19): whether a vehicle carries it and reaches the site; null unchecked. */
  vehicle: VehicleCheckDto.nullable(),
});

export const freightOut = (freight: FrozenFreight): z.infer<typeof FreightExplainedDto> => ({
  deliveryMode: freight.deliveryMode,
  carriagePaise: freight.carriagePaise,
  unloadingPaise: freight.unloadingPaise,
  gstRateBps: freight.gstRateBps,
  gstPaise: freight.gstPaise,
  totalPaise: freight.totalPaise,
  unloading: freight.unloading,
  weightGrams: freight.weightGrams,
  floorsCarried: freight.floorsCarried,
  vehicleClass: freight.vehicleClass,
  vehicleFits: freight.vehicleFits,
  vehicle: freight.vehicle ?? null,
});
